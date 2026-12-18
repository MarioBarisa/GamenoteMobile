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
    stateRef.current = state;
    const items = state.owner === owner ? state.items : [];

    useEffect(() => {
        let active = true;
        loadedOwner.current = null;
        AsyncStorage.getItem(key).then(saved => {
            if (!active) return;
            const changes = pending.current.filter(item => item.owner === owner);
            const items = replayQueries(saved, changes.map(item => item.change));
            pending.current = pending.current.filter(item => item.owner !== owner);
            loadedOwner.current = owner;
            const next = {owner, items};
            stateRef.current = next;
            setState(next);
            if (changes.length) AsyncStorage.setItem(key, JSON.stringify(items)).catch(() => {});
        }).catch(() => {
            if (!active) return;
            pending.current = pending.current.filter(item => item.owner !== owner);
            loadedOwner.current = owner;
            if (stateRef.current.owner === owner) return;
            const next = {owner, items: []};
            stateRef.current = next;
            setState(next);
        });
        return () => {
            active = false;
            if (loadedOwner.current === owner) loadedOwner.current = null;
            pending.current = pending.current.filter(item => item.owner !== owner);
        };
    }, [key, owner]);

    const update = useCallback((change: QueryChange) => {
        if (loadedOwner.current !== owner) pending.current.push({owner, change});
        const previous = stateRef.current;
        const current = previous.owner === owner ? previous.items : [];
        const next = {owner, items: change(current)};
        stateRef.current = next;
        setState(next);
        AsyncStorage.setItem(key, JSON.stringify(next.items)).catch(() => {});
    }, [key, owner]);

    const save = useCallback((value: string) => {
        update(current => addRecentQuery(current, value));
    }, [update]);
    const remove = useCallback((value: string) => {
        update(current => current.filter(item => item !== value));
    }, [update]);
    const clear = useCallback(() => {
        const change = () => [];
        if (loadedOwner.current !== owner) pending.current.push({owner, change});
        const next = {owner, items: []};
        stateRef.current = next;
        setState(next);
        AsyncStorage.removeItem(key).catch(() => {});
    }, [key, owner]);

    return {items, save, remove, clear};
}
