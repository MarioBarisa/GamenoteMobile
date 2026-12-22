import {GameGroup, Group} from "@/common/groups";
import {createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState, type SetStateAction} from "react";
import {MOCK_GAME_GROUPS, MOCK_GROUPS} from "@/constants/PLACEHOLDER_GROUPS.TSX";
import {useUserGames} from "@/hooks/useUserGames";
import {useAuth} from "@/context/auth";
import {useLocalMode} from "@/context/localMode";
import {addLocalGameToGroup, createLocalGroup, deleteLocalGroup, loadLocalData, LOCAL_USER_ID,
    removeLocalGameFromGroup, updateLocalGroup} from "@/services/localData";
import * as groupsApi from "@/services/groupsApi";


type GroupsContextType = {
    groups: Group[];
    gameGroups: GameGroup[];
    isLoading: boolean;
    error: string | null;
    addGroup: (group: Omit<Group, "id" | "created_at"> & Partial<Pick<Group, "id" | "created_at">>, gameIds?: string[]) => Promise<Group | undefined>;
    updateGroup: (groupId: string, payload: Partial<Group>, membership?: {add: string[]; remove: string[]}) => Promise<void>;
    removeGroup: (groupId: string) => Promise<void>;
    addGameToGroup: (gameId: string, groupId: string) => Promise<void>;
    removeGameFromGroup: (gameId: string, groupId: string) => Promise<void>;
    getGroupsForGame: (gameId: string) => Group[];
    getGamesInGroup: (groupId: string) => string[];
    membershipOperations: (field: groupsApi.MembershipField, id: string, add: string[], remove?: string[]) => (() => Promise<void>)[];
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
        isLoading: !!owner,
        error: null as string | null,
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
        membershipOperations: () => [],
        addGroup: async (group, gameIds) => ({...await createLocalGroup({name: group.name, type: group.type, rating: group.rating}, gameIds), user_id: LOCAL_USER_ID}),
        updateGroup: async (id, changes, membership) => { await updateLocalGroup(id, changes, membership); },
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
    const owner = isCloud && loggedIn ? session?.user.id ?? null : null;
    const [state, setState] = useState(() => initialGroupState(owner, isCloud));
    const current = state.owner === owner && state.isCloud === isCloud
        ? state : initialGroupState(owner, isCloud, state.revision + 1);
    if (current !== state) setState(current);
    const {groups, isLoading, error, revision} = current;
    const {confirmedGames} = useUserGames();
    const gameGroups = useMemo(() => {
        if (!owner) return current.gameGroups;
        const ids = new Set(confirmedGames.map(game => game.db_id));
        return current.gameGroups.filter(link => ids.has(link.game_id));
    }, [owner, confirmedGames, current.gameGroups]);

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

    const memberships = useMemberships(groups, gameGroups);

    const pending = useRef<AbortController | null>(null);
    const deletedDuringRead = useRef({groups: new Set<string>(), game_groups: new Set<string>()});
    const activeOwner = useRef(owner);
    const fetchGroups = useCallback(async (manual: boolean) => {
        if (!owner) return;
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        const deleted = deletedDuringRead.current;
        deleted.groups.clear();
        deleted.game_groups.clear();
        return Promise.all([
            groupsApi.listGroups(owner, controller.signal),
            groupsApi.listMemberships(owner, controller.signal),
        ]).then(([collections, links]) => {
            if (controller.signal.aborted) return;
            setError(null);
            // Brisanje može prethoditi prvom odgovoru.
            setGroups(deleted.groups.size ? collections.filter(group => !deleted.groups.has(group.id)) : collections);
            setGameGroups(deleted.groups.size || deleted.game_groups.size
                ? links.filter(link => !deleted.game_groups.has(link.id) && !deleted.groups.has(link.group_id))
                : links);
            if (manual) requestMirrorRefresh();
        }).catch(() => {
            if (controller.signal.aborted) return;
            setError('groups.loadError');
        }).finally(() => {
            if (pending.current === controller) {
                pending.current = null;
                deleted.groups.clear();
                deleted.game_groups.clear();
            }
            if (!controller.signal.aborted) setIsLoading(false);
        });
    }, [owner, requestMirrorRefresh, setGroups, setGameGroups, setIsLoading, setError]);

    const knownRows = useRef({groups: new Set<string>(), game_groups: new Set<string>()});
    useEffect(() => {
        knownRows.current.groups = new Set(groups.map(group => group.id));
        knownRows.current.game_groups = new Set(current.gameGroups.map(link => link.id));
    }, [groups, current.gameGroups]);

    useEffect(() => {
        activeOwner.current = owner;
        void fetchGroups(false);
        const stop = owner ? groupsApi.watchGroups(owner, () => { void fetchGroups(true); }, (table, id) => {
            if (activeOwner.current !== owner) return false;
            if (pending.current) deletedDuringRead.current[table].add(id);
            return knownRows.current[table].has(id);
        }) : undefined;
        return () => {
            activeOwner.current = null;
            stop?.();
            pending.current?.abort();
        };
    }, [fetchGroups, owner]);

    function afterWrite() {
        if (owner !== activeOwner.current) return;
        if (pending.current && !pending.current.signal.aborted) {
            pending.current.abort();
            void fetchGroups(false);
        }
        requestMirrorRefresh();
    }

    function membershipOperations(field: groupsApi.MembershipField, id: string, add: string[], remove: string[] = []) {
        const operations = [];
        for (const inserting of [false, true]) {
            const values = inserting ? add : remove;
            for (let start = 0; start < values.length; start += 100) {
                const batch = values.slice(start, start + 100);
                operations.push(async () => {
                    if (!owner) throw new Error("session");
                    const saved = await groupsApi.saveMemberships(owner, field, id, batch, inserting);
                    const other = field === "game_id" ? "group_id" : "game_id";
                    const ids = new Set(batch);
                    setGameGroups(previous => [
                        ...previous.filter(link => link[field] !== id || !ids.has(link[other])), ...saved,
                    ]);
                    afterWrite();
                });
            }
        }
        return operations;
    }

    const refreshGroups = useCallback(async () => {
        if (!owner) return;
        setIsLoading(true);
        setError(null);
        await fetchGroups(true);
    }, [owner, fetchGroups, setIsLoading, setError]);

    const addGroup = async (data: Omit<Group, "id" | "created_at"> & Partial<Pick<Group, "id" | "created_at">>) => {
        if (!owner) throw new Error("session");
        try {
            const created = await groupsApi.createGroup({
                user_id: owner,
                name: data.name,
                type: data.type ? data.type.toLowerCase() : 'collection',
                rating: data.rating ?? null,
            });
            setGroups(prev => [created, ...prev.filter(group => group.id !== created.id)]);
            afterWrite();
            return created;
        } catch (err) {
            setError('editGame.saveError');
            throw err;
        }
    };

    const updateGroup = async (groupId: string, payload: Partial<Group>) => {
        const normalized = {...payload};
        if (normalized.type) normalized.type = normalized.type.toLowerCase();

        if (!owner) throw new Error("session");
        try {
            await groupsApi.updateGroup(groupId, owner, normalized);
            afterWrite();
            setGroups((prev) => prev.map((g) => g.id === groupId ? {...g, ...normalized} : g));
        } catch (err) {
            setError('editGame.saveError');
            throw err;
        }
    };

    const removeGroup = async (groupId: string) => {
        if (!owner) throw new Error("session");
        await groupsApi.deleteGroup(groupId, owner);
        afterWrite();
        setGroups(prev => prev.filter(g => g.id !== groupId));
        setGameGroups(prev => prev.filter(g => g.group_id !== groupId));
    };

    const addGameToGroup = async (gameId: string, groupId: string) => {
        if (!gameId || !groupId) throw new Error("missingId");
        if (!owner) throw new Error("session");
        const saved = await groupsApi.addGameToGroup({user_id: owner, game_id: gameId, group_id: groupId});
        setGameGroups(prev => prev.some(g => g.game_id === gameId && g.group_id === groupId) ? prev : [...prev, saved]);
        afterWrite();
    };

    const removeGameFromGroup = async (gameId: string, groupId: string) => {
        if (!owner) throw new Error("session");
        await groupsApi.removeGameFromGroup({user_id: owner, group_id: groupId, game_id: gameId});
        afterWrite();
        setGameGroups(prev => prev.filter(g => g.game_id !== gameId || g.group_id !== groupId));
    };

    return {
        groups, gameGroups, isLoading, error,
        addGroup, updateGroup, removeGroup,
        addGameToGroup, removeGameFromGroup,
        ...memberships, refreshGroups, membershipOperations,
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
