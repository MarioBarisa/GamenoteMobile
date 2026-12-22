import {useCallback, useEffect, useState} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {useAuth} from "@/context/auth";
import {useLocalMode} from "@/context/localMode";

export function libraryKey(owner: string, setting: string) {
    return "gamenote:" + owner + ":" + setting;
}

const pendingRemoval = new Set<string>();

export async function clearLibraryPreferences(owner: string, searchOnly = false) {
    const settings = searchOnly ? ["igdb", "rawg"] : ["sort", "igdb", "rawg"];
    const keys = settings.map(name => libraryKey(owner, name));
    try {
        await AsyncStorage.multiRemove(keys);
        for (const key of keys) pendingRemoval.delete(key);
    } catch (error) {
        for (const key of keys) pendingRemoval.add(key);
        throw error;
    }
}

export function useLibraryPreference(setting: string) {
    const {user} = useAuth();
    const {activeSource, resetRevision} = useLocalMode();
    const owner = activeSource === "local" ? "local" : user?.id ?? "demo";
    const key = libraryKey(owner, setting);
    const scope = owner === "local" ? key + resetRevision : key;
    const [stored, setStored] = useState({scope: "", value: ""});
    useEffect(() => {
        if (pendingRemoval.has(key)) {
            void AsyncStorage.removeItem(key).then(() => pendingRemoval.delete(key)).catch(() => {});
            return;
        }
        let active = true;
        AsyncStorage.getItem(key).then(value => {
            if (active) setStored(prev => prev.scope === scope ? prev : {scope, value: value ?? ""});
        }).catch(() => {});
        return () => {active = false;};
    }, [key, scope]);
    const save = useCallback((value: string) => {
        pendingRemoval.delete(key);
        setStored({scope, value});
        void AsyncStorage.setItem(key, value).catch(() => {});
    }, [key, scope]);
    return {scope, value: stored.scope === scope ? stored.value : "", save};
}
