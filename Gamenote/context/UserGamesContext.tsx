import {createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode} from "react";
import {AppState} from "react-native";
import {isCloudSourceAvailable} from "@/context/settings";
import {useAuth} from "@/context/auth";
import {useLocalMode} from "@/context/localMode";
import {addLocalGame, deleteLocalGame, loadLocalData, updateLocalGame} from "@/services/localData";
import {supabase} from "@/services/supabase";
import type {LocalPhotoChanges} from "@/services/localDatabase";
import type {Game} from "@/common/Game";
import {PLACEHOLDER_GAMES} from "@/constants/PLACEHOLDER_GAMES";
import {gameToSupabaseRow, partialGameToSupabaseRow, supabaseRowToGame, USER_GAME_COLUMNS} from "@/services/userGameRows";
import {clearPausedLibrary, getGamesSnapshot, loadGames, needsForegroundRefresh, onGamesChanged, subscribeToGames, writeGames} from "@/services/gamesCache";

const EMPTY_GAMES: Game[] = [];

export class GameNotFoundError extends Error {}

function useLibrary() {
    const {phase, session} = useAuth();
    const {activeSource, document, storageError, requestMirrorRefresh} = useLocalMode();
    const isLocal = activeSource === "local";
    const userId = !isLocal && phase === "ready" ? session?.user.id : undefined;

    const subscribe = useCallback((listener: () => void) => {
        return userId ? onGamesChanged(userId, listener) : () => {};
    }, [userId]);
    const getSnapshot = useCallback(() => userId ? getGamesSnapshot(userId) : undefined, [userId]);
    const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

    const refreshCloud = useCallback(async (force: boolean, silent = false) => {
        if (userId && await loadGames(supabase, userId, {force, silent})) requestMirrorRefresh();
    }, [userId, requestMirrorRefresh]);

    useEffect(() => {
        if (isLocal) return;
        if (!userId) {
            if (phase === "guest") clearPausedLibrary();
            return;
        }
        const unsubscribe = subscribeToGames(supabase, userId, force => {
            void refreshCloud(force, force);
        }, requestMirrorRefresh);
        const foreground = AppState.addEventListener("change", state => {
            if (state === "active" && needsForegroundRefresh(userId)) void refreshCloud(true, true);
        });
        return () => {
            foreground.remove();
            unsubscribe(!isCloudSourceAvailable());
        };
    }, [isLocal, phase, userId, refreshCloud, requestMirrorRefresh]);

    const refresh = useCallback(async () => {
        if (isLocal) await loadLocalData().catch(() => {});
        else if (userId) await refreshCloud(true);
    }, [isLocal, userId, refreshCloud]);

    const addGame = useCallback(async (game: Game, groupIds?: string[], photos?: LocalPhotoChanges) => {
        if (isLocal) return (await addLocalGame(game, groupIds, photos)).db_id;
        let insertedId: string | undefined;
        if (!userId) throw new Error("session");

        const row = gameToSupabaseRow({...game, user_id: userId});
        await writeGames(userId, games => [...games, game], async signal => {
            const {data, error} = await supabase.from('games').insert(row)
                .select(USER_GAME_COLUMNS).abortSignal(signal).single();
            if (error) {
                throw error;
            }
            const inserted = supabaseRowToGame(data);
            if (!inserted.db_id) throw new Error("missingId");
            insertedId = inserted.db_id;
            return {
                id: inserted.db_id,
                apply: games => games.some(item => item.db_id === inserted.db_id)
                    ? games.map(item => item.db_id === inserted.db_id ? inserted : item)
                    : [...games, inserted],
            };
        });
        requestMirrorRefresh();
        return insertedId;
    }, [isLocal, userId, requestMirrorRefresh]);

    const updateGame = useCallback(async (gameId: string, updates: Partial<Game>, groupChanges?: {add: string[]; remove: string[]}, photos?: LocalPhotoChanges, original?: Game): Promise<void> => {
        if (isLocal) return updateLocalGame(gameId, updates, groupChanges, photos, original);
        if (!userId) throw new Error("session");

        const row = partialGameToSupabaseRow(updates);
        await writeGames(userId, games => games.map(game => game.db_id === gameId ? {...game, ...updates} : game), async signal => {
            const {data, error: updateError} = await supabase.from('games').update(row)
                .eq('user_id', userId).eq('id', gameId)
                .select(USER_GAME_COLUMNS).abortSignal(signal);
            if (updateError) {
                throw updateError;
            }
            if (data?.length !== 1) throw new GameNotFoundError("Game not found");
            const updated = supabaseRowToGame(data[0]);
            return {id: gameId, apply: games => games.map(game => game.db_id === gameId ? updated : game)};
        });
        requestMirrorRefresh();
    }, [isLocal, userId, requestMirrorRefresh]);

    const deleteGame = useCallback(async (gameId: string): Promise<void> => {
        if (isLocal) return deleteLocalGame(gameId);
        if (!userId) throw new Error("session");

        await writeGames(userId, games => games.filter(game => game.db_id !== gameId), async signal => {
            const {data, error} = await supabase.from('games').delete()
                .eq('user_id', userId).eq('id', gameId).select('id').abortSignal(signal);
            if (error || data?.length !== 1) {
                throw error ?? new Error('Game not deleted');
            }
            return {id: gameId, apply: games => games.filter(game => game.db_id !== gameId)};
        });
        requestMirrorRefresh();
    }, [isLocal, userId, requestMirrorRefresh]);

    let games = PLACEHOLDER_GAMES;
    if (isLocal) games = document?.games ?? EMPTY_GAMES;
    else if (userId) games = snapshot?.games ?? EMPTY_GAMES;

    const isLoading = isLocal ? !document && !storageError : Boolean(userId && (snapshot?.isLoading ?? true));
    const error = isLocal ? (storageError ? "screens.localMode.storageError" : null) : snapshot?.error ?? null;
    const confirmedGames = snapshot?.confirmed ?? games;
    return useMemo(() => ({
        games, confirmedGames, isLoading, error, addGame, updateGame, deleteGame, refresh,
    }), [games, confirmedGames, isLoading, error, addGame, updateGame, deleteGame, refresh]);
}

const UserGamesContext = createContext<ReturnType<typeof useLibrary> | null>(null);

const UpdateGameContext = createContext<ReturnType<typeof useLibrary>["updateGame"] | null>(null);

export function UserGamesProvider({children}: {children: ReactNode}) {
    const library = useLibrary();
    return (
        <UserGamesContext.Provider value={library}>
            <UpdateGameContext.Provider value={library.updateGame}>{children}</UpdateGameContext.Provider>
        </UserGamesContext.Provider>
    );
}

export function useUpdateGame() {
    const updateGame = useContext(UpdateGameContext);
    if (!updateGame) throw new Error("UserGamesProvider is missing");
    return updateGame;
}

export function useUserGames() {
    const library = useContext(UserGamesContext);
    if (!library) throw new Error('UserGamesProvider is missing');
    return library;
}
