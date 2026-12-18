import {createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode} from "react";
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
    const [demoGames, setDemoGames] = useState(PLACEHOLDER_GAMES);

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
        });
        const foreground = AppState.addEventListener("change", state => {
            if (state === "active" && needsForegroundRefresh(userId)) void refreshCloud(true, true);
        });
        return () => {
            foreground.remove();
            unsubscribe(!isCloudSourceAvailable());
        };
    }, [isLocal, phase, userId, refreshCloud]);

    const refresh = useCallback(async () => {
        if (isLocal) await loadLocalData().catch(() => {});
        else if (userId) await refreshCloud(true);
        else setDemoGames(PLACEHOLDER_GAMES);
    }, [isLocal, userId, refreshCloud]);

    const addGame = useCallback(async (game: Game, groupIds?: string[], photos?: LocalPhotoChanges): Promise<Game> => {
        if (isLocal) return addLocalGame(game, groupIds, photos);
        if (!userId) {
            const record = {...game, db_id: game.db_id ?? `demo-${Date.now()}`};
            setDemoGames(games => [...games, record]);
            return record;
        }

        const row = gameToSupabaseRow({...game, user_id: userId});
        let inserted: Game | undefined;
        await writeGames(userId, games => [...games, game], async signal => {
            const {data, error} = await supabase.from('games').insert(row)
                .select(USER_GAME_COLUMNS).abortSignal(signal).single();
            if (error) {
                console.error('Failed to add game:', error);
                throw error;
            }
            inserted = supabaseRowToGame(data);
            return games => games.some(item => item.db_id === inserted!.db_id)
                ? games.map(item => item.db_id === inserted!.db_id ? inserted! : item)
                : [...games, inserted!];
        });
        if (!inserted) throw new Error("Game not inserted");
        requestMirrorRefresh();
        return inserted;
    }, [isLocal, userId, requestMirrorRefresh]);

    const updateGame = useCallback(async (gameId: string, updates: Partial<Game>, groupChanges?: {add: string[]; remove: string[]}, photos?: LocalPhotoChanges): Promise<void> => {
        if (isLocal) return updateLocalGame(gameId, updates, groupChanges, photos);
        if (!userId) {
            setDemoGames(games => games.map(game => game.db_id === gameId || (!game.db_id && game.game_id === gameId)
                ? {...game, ...updates, db_id: game.db_id ?? `demo-${game.game_id}`} : game));
            return;
        }

        const row = partialGameToSupabaseRow(updates);
        await writeGames(userId, games => games.map(game => game.db_id === gameId ? {...game, ...updates} : game), async signal => {
            const {data, error: updateError} = await supabase.from('games').update(row)
                .eq('user_id', userId).eq('id', gameId)
                .select(USER_GAME_COLUMNS).abortSignal(signal);
            if (updateError) {
                console.error('Failed to update game:', updateError);
                throw updateError;
            }
            if (data?.length !== 1) throw new GameNotFoundError("Game not found");
            const updated = new Map(data.map(row => [row.id, supabaseRowToGame(row)]));
            return games => games.map(game => game.db_id ? updated.get(game.db_id) ?? game : game);
        });
        requestMirrorRefresh();
    }, [isLocal, userId, requestMirrorRefresh]);

    const deleteGame = useCallback(async (gameId: string): Promise<void> => {
        if (isLocal) return deleteLocalGame(gameId);
        if (!userId) {
            setDemoGames(games => games.filter(game => game.db_id !== gameId && game.game_id !== gameId));
            return;
        }

        await writeGames(userId, games => games.filter(game => game.db_id !== gameId), async signal => {
            const {data, error} = await supabase.from('games').delete()
                .eq('user_id', userId).eq('id', gameId).select('id').abortSignal(signal);
            if (error || data?.length !== 1) {
                const failure = error ?? new Error('Game not deleted');
                console.error('Failed to delete game:', failure);
                throw failure;
            }
            return games => games.filter(game => game.db_id !== gameId);
        });
        requestMirrorRefresh();
    }, [isLocal, userId, requestMirrorRefresh]);

    let games = demoGames;
    if (isLocal) games = document?.games ?? EMPTY_GAMES;
    else if (userId) games = snapshot?.error && !snapshot.hasLoaded ? PLACEHOLDER_GAMES : snapshot?.games ?? EMPTY_GAMES;

    const isLoading = isLocal ? !document && !storageError : Boolean(userId && (snapshot?.isLoading ?? true));
    const error = isLocal ? (storageError ? "screens.localMode.storageError" : null) : snapshot?.error ?? null;
    return useMemo(() => ({
        games, isLoading, error, addGame, updateGame, deleteGame, refresh,
    }), [games, isLoading, error, addGame, updateGame, deleteGame, refresh]);
}

const UserGamesContext = createContext<ReturnType<typeof useLibrary> | null>(null);

export function UserGamesProvider({children}: {children: ReactNode}) {
    return <UserGamesContext.Provider value={useLibrary()}>{children}</UserGamesContext.Provider>;
}

export function useUserGames() {
    const library = useContext(UserGamesContext);
    if (!library) throw new Error('UserGamesProvider is missing');
    return library;
}
