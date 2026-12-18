import AsyncStorage from "@react-native-async-storage/async-storage";
import {router} from "expo-router";
import {createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from "react";
import {AppState} from "react-native";
import {useAuth} from "./auth";
import {useLocalMode} from "./localMode";
import {useUserGames} from "./UserGamesContext";
import {recapCompleted, markRecapCompleted} from "@/services/recap/notice";
import {activeRecapYear} from "@/services/recap/model";
import {editionKey, fetchRecap, type Source} from "@/services/recap/source";
import {supabase} from "@/services/supabase";
import {localUuid} from "@/services/localData";
import {resolveLocalOwner, type LocalOwner} from "@/services/recap/owner";

const preview = __DEV__ && process.env.EXPO_PUBLIC_RECAP_DEV_PREVIEW === "true";
const RecapContext = createContext<{
    source: Source;
    edition: string;
    completed: boolean;
    complete: () => void;
    open: () => void;
} | null>(null);

export const useRecap = () => useContext(RecapContext);

export function loadRecap(source: Source, mode: "availability" | "full", signal: AbortSignal) {
    return fetchRecap(source, mode, (name, args) => supabase.rpc(name, args), signal);
}

function useEditionYear() {
    const [year, setYear] = useState(() => activeRecapYear(new Date(), preview));
    const [refresh, setRefresh] = useState(0);
    useEffect(() => {
        let checked = Date.now();
        let timer: ReturnType<typeof setTimeout>;
        function tick() {
            clearTimeout(timer);
            setYear(activeRecapYear(new Date(), preview));
            timer = setTimeout(tick, 60000 - Date.now() % 60000);
        }
        tick();
        const listener = AppState.addEventListener("change", state => {
            if (state !== "active") return;
            tick();
            if (!preview && Date.now() - checked >= 60000) {
                checked = Date.now();
                setRefresh(value => value + 1);
            }
        });
        return () => { clearTimeout(timer); listener.remove(); };
    }, []);
    return {year, refresh};
}

function useLocalOwner(revision: number) {
    const [owner, setOwner] = useState<LocalOwner>();
    useEffect(() => {
        const key = "gamenote.recap.localOwner";
        let active = true;
        AsyncStorage.getItem(key).then(saved => {
            if (!active) return;
            const resolved = resolveLocalOwner(saved, revision, localUuid);
            if (!resolved.persist) {
                setOwner(resolved.owner);
                return;
            }
            void AsyncStorage.setItem(key, JSON.stringify(resolved.owner)).catch(() => {}).then(() => {
                if (active) setOwner(resolved.owner);
            });
        }).catch(() => {
            if (active) setOwner({revision, id: revision ? localUuid() : "local"});
        });
        return () => { active = false; };
    }, [revision]);
    return owner?.revision === revision ? owner.id : null;
}

export function RecapProvider({children}: {children: ReactNode}) {
    const {user} = useAuth();
    const {activeSource, document, resetRevision, switchingToCloud} = useLocalMode();
    const {games} = useUserGames();
    const {year, refresh} = useEditionYear();
    const localOwner = useLocalOwner(resetRevision);
    const local = activeSource === "local";
    const owner = local ? localOwner : user?.id;
    const localGames = local ? document?.games : undefined;
    const source = useMemo(() => {
        if (!year || !owner || switchingToCloud || (local && !localGames)) return null;
        return {owner, year, preview, localGames, games, refresh};
    }, [year, owner, switchingToCloud, local, localGames, games, refresh]);
    const edition = source && editionKey(source);
    const session = useMemo(() => ({edition}), [edition]);
    const [ready, setReady] = useState<typeof session | null>(null);
    const [completed, setCompleted] = useState<string | null>(null);
    const current = useRef<typeof session | null>(null);
    const available = edition && ready === session;
    useLayoutEffect(() => {
        current.current = available ? session : null;
        return () => { current.current = null; };
    }, [available, session]);

    useEffect(() => {
        if (!source || !edition) return;
        const controller = new AbortController();
        const {signal} = controller;
        async function check(source: Source, key: string) {
            const result = await loadRecap(source, "availability", signal);
            if (!result) {
                if (!signal.aborted) setReady(null);
                return;
            }
            const flag = await recapCompleted(key);
            if (signal.aborted) return;
            setCompleted(flag ? key : null);
            setReady(session);
        }
        void check(source, edition).catch(() => { if (!signal.aborted) setReady(null); });
        return () => controller.abort();
    }, [source, edition, session]);

    const open = useCallback(() => {
        if (!edition || current.current !== session || activeRecapYear(new Date(), preview) !== year) return;
        router.push({pathname: "/(modals)/recap", params: {edition}});
    }, [edition, session, year]);

    const complete = useCallback(() => {
        if (!edition || current.current !== session || activeRecapYear(new Date(), preview) !== year) return;
        markRecapCompleted(edition);
        setCompleted(edition);
    }, [edition, session, year]);

    const value = available && edition && source ? {source, edition, completed: completed === edition, complete, open} : null;
    return <RecapContext.Provider value={value}>{children}</RecapContext.Provider>;
}
