import AsyncStorage from "@react-native-async-storage/async-storage";
import {router} from "expo-router";
import {createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from "react";
import {AppState} from "react-native";
import {useAuth} from "./auth";
import {useLocalMode} from "./localMode";
import {useUserGames} from "./UserGamesContext";
import {recapCompleted, markRecapCompleted} from "@/services/recap/notice";
import {recapPeriod} from "@/services/recap/model";
import {editionKey, fetchRecap, type Source} from "@/services/recap/source";
import {supabase} from "@/services/supabase";
import {localUuid} from "@/services/localData";

const allowPreview = __DEV__ && process.env.EXPO_PUBLIC_RECAP_DEV_PREVIEW === "true";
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

function currentPeriod() {
    return recapPeriod(new Date(), allowPreview);
}

function useEditionPeriod() {
    const [period, setPeriod] = useState(currentPeriod);
    const [refresh, setRefresh] = useState(0);
    useEffect(() => {
        let checked = Date.now();
        let timer: ReturnType<typeof setTimeout>;
        function tick() {
            clearTimeout(timer);
            const next = currentPeriod();
            setPeriod(previous => previous.year === next.year && previous.preview === next.preview ? previous : next);
            timer = setTimeout(tick, 60000 - Date.now() % 60000);
            return next;
        }
        tick();
        const listener = AppState.addEventListener("change", state => {
            if (state !== "active") return;
            const next = tick();
            if (!next.preview && Date.now() - checked >= 60000) {
                checked = Date.now();
                setRefresh(value => value + 1);
            }
        });
        return () => { clearTimeout(timer); listener.remove(); };
    }, []);
    return {...period, refresh};
}

function useLocalOwner(revision: number) {
    const [owner, setOwner] = useState<{revision: number; id: string}>();
    useEffect(() => {
        const key = "gamenote.recap.localOwner";
        let active = true;
        if (!revision) {
            AsyncStorage.getItem(key).then(id => active && setOwner({revision, id: id ?? "local"}))
                .catch(() => active && setOwner({revision, id: "local"}));
            return () => { active = false; };
        }
        const id = localUuid();
        void AsyncStorage.setItem(key, id).catch(() => {}).then(() => {
            if (active) setOwner({revision, id});
        });
        return () => { active = false; };
    }, [revision]);
    return owner?.revision === revision ? owner.id : null;
}

export function RecapProvider({children}: {children: ReactNode}) {
    const {user} = useAuth();
    const {activeSource, document, resetRevision, switchingToCloud} = useLocalMode();
    const {confirmedGames} = useUserGames();
    const {year, preview, refresh} = useEditionPeriod();
    const localOwner = useLocalOwner(resetRevision);
    const local = activeSource === "local";
    const owner = local ? localOwner : user?.id;
    const localGames = local ? document?.games : undefined;
    const source = useMemo(() => {
        if (!year || !owner || switchingToCloud || (local && !localGames)) return null;
        return {owner, year, preview, localGames, confirmedGames, refresh};
    }, [year, preview, owner, switchingToCloud, local, localGames, confirmedGames, refresh]);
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
        const timer = setTimeout(() => {
            void check(source, edition).catch(() => { if (!signal.aborted) setReady(null); });
        }, 250);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [source, edition, session]);

    const open = useCallback(() => {
        const now = currentPeriod();
        if (!edition || current.current !== session || now.year !== year || now.preview !== preview) return;
        router.push({pathname: "/(modals)/recap", params: {edition}});
    }, [edition, session, year, preview]);

    const complete = useCallback(() => {
        const now = currentPeriod();
        if (!edition || current.current !== session || now.year !== year || now.preview !== preview) return;
        markRecapCompleted(edition);
        setCompleted(edition);
    }, [edition, session, year, preview]);

    const value = available && edition && source ? {source, edition, completed: completed === edition, complete, open} : null;
    return <RecapContext.Provider value={value}>{children}</RecapContext.Provider>;
}
