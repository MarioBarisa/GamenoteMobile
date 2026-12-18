import {useCallback, useEffect, useRef, useState} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

export function normalizeRecentQuery(value: string) {
    return value.trim().replace(/\s+/g, " ");
}

export function addRecentQuery(current: string[], value: string) {
    const query = normalizeRecentQuery(value);
    if (!query) return current;
    return [query, ...current.filter(item => item.toLowerCase() !== query.toLowerCase())].slice(0, 5);
}

export function readQueries(value: string | null) {
    if (!value) return [];
    try {
        const parsed: unknown = JSON.parse(value);
        return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string").slice(0, 5) : [];
    } catch {
        return [];
    }
}

export type QueryChange = (current: string[]) => string[];
type PendingChange = {owner: string; change: QueryChange};

export function replayQueries(value: string | null, changes: QueryChange[]) {
    let items = readQueries(value);
    for (const change of changes) items = change(items);
    return items;
}

export function useRecentSearches(owner: string) {
    const key = `gamenote.recentSearches.${owner}`;
    const [state, setState] = useState<{owner: string; items: string[]}>({owner, items: []});
    const stateRef = useRef(state);
    const pending = useRef<PendingChange[]>([]);
    const loadedOwner = useRef<string | null>(null);
    const hydrations = useRef(new Map<string, Promise<void>>());
    const writes = useRef<Promise<void>>(Promise.resolve());
    const activeOwner = useRef(owner);
    const mounted = useRef(false);
    activeOwner.current = owner;
    stateRef.current = state;
    const items = state.owner === owner ? state.items : [];

    const persist = useCallback((storageKey: string, value: string[], remove = false) => {
        writes.current = writes.current.catch(() => {}).then(() => remove
            ? AsyncStorage.removeItem(storageKey)
            : AsyncStorage.setItem(storageKey, JSON.stringify(value)));
        return writes.current;
    }, []);

    const hydrate = useCallback((currentOwner: string, storageKey: string) => {
        const existing = hydrations.current.get(currentOwner);
        if (existing) return existing;
        const read = writes.current.catch(() => {}).then(() => AsyncStorage.getItem(storageKey));
        const request: Promise<void> = read.then(saved => {
            const changes = pending.current.filter(item => item.owner === currentOwner);
            const nextItems = replayQueries(saved, changes.map(item => item.change));
            pending.current = pending.current.filter(item => item.owner !== currentOwner);
            if (activeOwner.current === currentOwner) {
                loadedOwner.current = currentOwner;
                if (mounted.current) {
                    const next = {owner: currentOwner, items: nextItems};
                    stateRef.current = next;
                    setState(next);
                }
            }
            if (changes.length) void persist(storageKey, nextItems).catch(() => {});
        }, error => {
            if (activeOwner.current === currentOwner) loadedOwner.current = null;
            throw error;
        }).finally(() => {
            if (hydrations.current.get(currentOwner) === request) hydrations.current.delete(currentOwner);
        });
        hydrations.current.set(currentOwner, request);
        return request;
    }, [persist]);

    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    useEffect(() => {
        loadedOwner.current = null;
        void hydrate(owner, key).catch(() => {});
    }, [hydrate, key, owner]);

    const update = useCallback((change: QueryChange) => {
        const loaded = loadedOwner.current === owner && activeOwner.current === owner;
        if (!loaded) {
            pending.current.push({owner, change});
            void hydrate(owner, key).catch(() => {});
        }
        const previous = stateRef.current;
        const current = previous.owner === owner ? previous.items : [];
        const next = {owner, items: change(current)};
        stateRef.current = next;
        setState(next);
        if (loaded) void persist(key, next.items).catch(() => {});
    }, [hydrate, key, owner, persist]);

    const save = useCallback((value: string) => {
        update(current => addRecentQuery(current, value));
    }, [update]);
    const remove = useCallback((value: string) => {
        update(current => current.filter(item => item !== value));
    }, [update]);
    const clear = useCallback(() => {
        const loaded = loadedOwner.current === owner && activeOwner.current === owner;
        if (!loaded) {
            pending.current.push({owner, change: () => []});
            void hydrate(owner, key).catch(() => {});
        }
        const next = {owner, items: []};
        stateRef.current = next;
        setState(next);
        void persist(key, [], true).catch(() => {});
    }, [hydrate, key, owner, persist]);

    return {items, save, remove, clear};
}
