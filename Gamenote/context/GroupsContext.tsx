import {GameGroup, Group} from "@/common/groups";
import {createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState, type SetStateAction} from "react";
import {MOCK_GAME_GROUPS, MOCK_GROUPS} from "@/constants/PLACEHOLDER_GROUPS.TSX";
import {useAuth} from "@/context/auth";
import {supabase} from "@/services/supabase";
import {useLocalMode} from "@/context/localMode";
import {addLocalGameToGroup, createLocalGroup, deleteLocalGroup, loadLocalData, LOCAL_USER_ID,
    removeLocalGameFromGroup, updateLocalGroup, localUuid} from "@/services/localData";
import * as groupsApi from "@/services/groupsApi";


type GroupsContextType = {
    groups: Group[];
    gameGroups: GameGroup[];
    isLoading: boolean;
    error: string | null;
    mutationError: string | null;
    addGroup: (group: Omit<Group, "id" | "created_at"> & Partial<Pick<Group, "id" | "created_at">>, gameIds?: string[]) => Promise<Group | undefined>;
    updateGroup: (groupId: string, payload: Partial<Group>, gameIds?: string[]) => Promise<void>;
    removeGroup: (groupId: string) => Promise<void>;
    addGameToGroup: (gameId: string, groupId: string) => Promise<void>;
    removeGameFromGroup: (gameId: string, groupId: string) => Promise<void>;
    getGroupsForGame: (gameId: string) => Group[];
    getGamesInGroup: (groupId: string) => string[];
    refreshGroups: () => Promise<void>;
};

const GroupsContext = createContext<GroupsContextType | null>(null);

function initialGroupState(owner: string | null, isCloud: boolean, revision = 0) {
    return {
        owner,
        isCloud,
        revision,
        groups: owner ? [] as Group[] : MOCK_GROUPS,
        gameGroups: owner ? [] as GameGroup[] : MOCK_GAME_GROUPS,
        isLoading: Boolean(owner && isCloud),
        error: null as string | null,
        mutationError: null as string | null,
    };
}

export function GroupsProvider({children}: { children: ReactNode }) {
    const {activeSource} = useLocalMode();
    const local = useLocalGroups();
    const cloud = useCloudGroups(activeSource === "cloud");
    return <GroupsContext.Provider value={activeSource === "local" ? local : cloud}>{children}</GroupsContext.Provider>;
}

function useMemberships(groups: Group[], links: GameGroup[]) {
    return useMemo(() => {
        const gamesByGroup = new Map<string, string[]>();
        const groupsByGame = new Map<string, Set<string>>();
        for (const link of links) {
            const games = gamesByGroup.get(link.group_id) ?? [];
            games.push(link.game_id);
            gamesByGroup.set(link.group_id, games);
            const ids = groupsByGame.get(link.game_id) ?? new Set<string>();
            ids.add(link.group_id);
            groupsByGame.set(link.game_id, ids);
        }
        return {
            getGamesInGroup: (id: string) => gamesByGroup.get(id) ?? [],
            getGroupsForGame: (id: string) => {
                const ids = groupsByGame.get(id);
                return ids ? groups.filter(group => ids.has(group.id)) : [];
            },
        };
    }, [groups, links]);
}

function useLocalGroups(): GroupsContextType {
    const {activeSource, document, storageError} = useLocalMode();
    const local = activeSource === "local" ? document : null;
    const groups = useMemo(() => local?.groups.map(group => ({...group, user_id: LOCAL_USER_ID})) ?? [], [local?.groups]);
    const gameGroups = useMemo(() => local?.game_groups.map(link => ({...link, user_id: LOCAL_USER_ID})) ?? [], [local?.game_groups]);
    const memberships = useMemberships(groups, gameGroups);
    const refreshGroups = useCallback(async () => { await loadLocalData().catch(() => {}); }, []);
    return {
        groups, gameGroups, isLoading: !document && !storageError,
        error: storageError ? "screens.localMode.storageError" : null,
        mutationError: null,
        addGroup: async (group, gameIds) => ({...await createLocalGroup({name: group.name, type: group.type, rating: group.rating}, gameIds), user_id: LOCAL_USER_ID}),
        updateGroup: async (id, changes, gameIds) => { await updateLocalGroup(id, changes, gameIds); },
        removeGroup: deleteLocalGroup,
        addGameToGroup: addLocalGameToGroup,
        removeGameFromGroup: removeLocalGameFromGroup,
        ...memberships,
        refreshGroups,
    };
}

function useCloudGroups(isCloud: boolean): GroupsContextType {
    const {loggedIn, session} = useAuth();
    const {requestMirrorRefresh} = useLocalMode();
    const owner = isCloud ? session?.user.id ?? null : null;
    const [state, setState] = useState(() => initialGroupState(owner, isCloud));
    const current = state.owner === owner && state.isCloud === isCloud
        ? state : initialGroupState(owner, isCloud, state.revision + 1);
    if (current !== state) setState(current);
    const {groups, gameGroups, isLoading, error, mutationError, revision} = current;

    const setGroupState = useCallback(<Key extends keyof Omit<typeof state, "owner" | "isCloud" | "revision">>(
        key: Key, action: SetStateAction<(typeof state)[Key]>,
    ) => {
        setState(previous => {
            if (previous.revision !== revision) return previous;
            const value = typeof action === "function" ? action(previous[key]) : action;
            return {...previous, [key]: value};
        });
    }, [revision]);
    const setGroups = useCallback((action: SetStateAction<Group[]>) => setGroupState("groups", action), [setGroupState]);
    const setGameGroups = useCallback((action: SetStateAction<GameGroup[]>) => setGroupState("gameGroups", action), [setGroupState]);
    const setIsLoading = useCallback((value: boolean) => setGroupState("isLoading", value), [setGroupState]);
    const setError = useCallback((value: string | null) => setGroupState("error", value), [setGroupState]);
    const setMutationError = useCallback((value: string | null) => setGroupState("mutationError", value), [setGroupState]);
    const clearMutationError = useCallback(() => setMutationError(null), [setMutationError]);

    const memberships = useMemberships(groups, gameGroups);

    const pending = useRef<AbortController | null>(null);
    const fetchGroups = useCallback(async (manual: boolean) => {
        if (!owner) return;
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        setIsLoading(true);
        setError(null);
        return Promise.all([
            groupsApi.listGroups(owner, controller.signal),
            groupsApi.listMemberships(owner, controller.signal),
        ]).then(([collections, links]) => {
            if (controller.signal.aborted) return;
            setGroups(collections);
            setGameGroups(links);
            if (manual) requestMirrorRefresh();
        }).catch(err => {
            if (controller.signal.aborted) return;
            console.error('Failed to refresh groups:', err);
            setError('groups.loadError');
        }).finally(() => {
            if (pending.current === controller) pending.current = null;
            if (!controller.signal.aborted) setIsLoading(false);
        });
    }, [owner, requestMirrorRefresh, setGroups, setGameGroups, setIsLoading, setError]);

    useEffect(() => {
        void fetchGroups(false);
        return () => pending.current?.abort();
    }, [fetchGroups]);

    const refreshGroups = useCallback(async () => {
        if (!owner) return;
        setIsLoading(true);
        setError(null);
        await fetchGroups(true);
    }, [owner, fetchGroups, setIsLoading, setError]);

    const addGroup = async (data: Omit<Group, "id" | "created_at"> & Partial<Pick<Group, "id" | "created_at">>) => {
        if (!loggedIn || !session?.user.id) {
            const newGroup: Group = {
                ...data,
                id: (data as any).id ?? Date.now().toString(),
                created_at: (data as any).created_at ?? new Date().toISOString(),
            };
            setGroups((prev) => [...prev, newGroup]);
            clearMutationError();
            return newGroup;
        }

        try {
            const created = await groupsApi.createGroup({
                user_id: session.user.id,
                name: data.name,
                type: data.type ? data.type.toLowerCase() : 'collection',
                rating: data.rating ?? null,
            });
            setGroups((prev) => [...prev, created]);
            clearMutationError();
            requestMirrorRefresh();
            return created;
        } catch (err) {
            console.error('Failed to create group:', err);
            setMutationError('groups.membershipError');
            throw err;
        }
    };

    const updateGroup = async (groupId: string, payload: Partial<Group>) => {
        const normalized = {...payload};
        if (normalized.type) normalized.type = normalized.type.toLowerCase();

        if (!loggedIn || !session?.user.id) {
            setGroups((prev) => prev.map((g) => g.id === groupId ? {...g, ...normalized} : g));
            clearMutationError();
            return;
        }

        try {
            await groupsApi.updateGroup(groupId, session.user.id, normalized);
            clearMutationError();
            requestMirrorRefresh();
            setGroups((prev) => prev.map((g) => g.id === groupId ? {...g, ...normalized} : g));
        } catch (err) {
            console.error('Failed to update group:', err);
            setMutationError('groups.membershipError');
            throw err;
        }
    };

    const removeGroup = async (groupId: string) => {
        const removedGroup = groups.find(group => group.id === groupId);
        const removedLinks = gameGroups.filter(link => link.group_id === groupId);
        setGroups((prev) => prev.filter((g) => g.id !== groupId));
        setGameGroups((prev) => prev.filter((g) => g.group_id !== groupId));

        if (!loggedIn || !session?.user.id) {
            clearMutationError();
            return;
        }

        try {
            await groupsApi.deleteGroup(groupId, session.user.id);
            clearMutationError();
            requestMirrorRefresh();
        } catch (err) {
            if (removedGroup) setGroups(prev => prev.some(group => group.id === groupId) ? prev : [...prev, removedGroup]);
            setGameGroups(prev => {
                const missing = removedLinks.filter(link => !prev.some(item => item.id === link.id ||
                    item.game_id === link.game_id && item.group_id === link.group_id));
                return missing.length ? [...prev, ...missing] : prev;
            });
            console.error('Failed to delete group:', err);
            setMutationError('groups.membershipError');
            throw err;
        }
    };

    async function resolveGameId(gameId: string): Promise<string> {
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (uuidRegex.test(gameId)) return gameId;
        if (!session?.user.id) return gameId;

        const {data, error} = await supabase
            .from('games')
            .select('id')
            .eq('game_api_id', gameId)
            .eq('user_id', session.user.id)
            .limit(2);
        if (error) throw error;
        if (data?.length === 1) return data[0].id;
        if (data && data.length > 1) throw new Error('ambiguousGame');
        throw new Error('gameNotFound');
    }

    const addGameToGroup = async (gameId: string, groupId: string) => {
        const resolvedId = await resolveGameId(gameId);
        const exists = gameGroups.some(g => g.game_id === resolvedId && g.group_id === groupId);
        if (exists) {
            clearMutationError();
            return;
        }

        const temporaryId = `pending-${localUuid()}`;
        const optimistic = {
            id: temporaryId,
            user_id: session?.user.id ?? "user1",
            game_id: resolvedId,
            group_id: groupId,
            created_at: new Date().toISOString(),
        };
        setGameGroups(prev => [...prev, optimistic]);
        if (!loggedIn || !session?.user.id) {
            clearMutationError();
            return;
        }

        try {
            const saved = await groupsApi.addGameToGroup({
                user_id: session.user.id,
                group_id: groupId,
                game_id: resolvedId,
            });
            setGameGroups(prev => {
                const withoutTemporary = prev.filter(link => link.id !== temporaryId);
                return withoutTemporary.some(link => link.game_id === resolvedId && link.group_id === groupId)
                    ? withoutTemporary : [...withoutTemporary, saved];
            });
            clearMutationError();
            requestMirrorRefresh();
        } catch (err) {
            setGameGroups(prev => prev.filter(link => link.id !== temporaryId));
            console.error('Failed to add game to group:', err);
            setMutationError('groups.membershipError');
            throw err;
        }
    };

    const removeGameFromGroup = async (gameId: string, groupId: string) => {
        const resolvedId = await resolveGameId(gameId);
        const removed = gameGroups.filter(g => g.game_id === resolvedId && g.group_id === groupId);
        setGameGroups(prev => prev.filter(g => !(g.game_id === resolvedId && g.group_id === groupId)));
        if (!loggedIn || !session?.user.id) {
            clearMutationError();
            return;
        }

        try {
            await groupsApi.removeGameFromGroup({
                user_id: session.user.id,
                group_id: groupId,
                game_id: resolvedId,
            });
            clearMutationError();
            requestMirrorRefresh();
        } catch (err) {
            setGameGroups(prev => [...prev, ...removed.filter(link => !prev.some(item => item.id === link.id))]);
            console.error('Failed to remove game from group:', err);
            setMutationError('groups.membershipError');
            throw err;
        }
    };

    return {
        groups, gameGroups, isLoading, error, mutationError,
        addGroup, updateGroup, removeGroup,
        addGameToGroup, removeGameFromGroup,
        ...memberships, refreshGroups,
    };
}

//GRUPE MOPGU IMATI TYPE KOJI JE SAMO collection, trilogy ili frnachise!!!

export function useGroups() {
    const context = useContext(GroupsContext);
    if (!context) {
        throw new Error("useGroups mora biti unutar GroupsProvider");
    }
    return context;
}
