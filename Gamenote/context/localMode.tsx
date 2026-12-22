import {createContext, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from "react";
import {SQLiteProvider, type SQLiteDatabase} from "expo-sqlite";
import {DATABASE_NAME} from "@/services/localDatabase";
import {AppState} from "react-native";
import {useAuth} from "@/context/auth";
import {isCloudSourceAvailable, useSettings} from "@/context/settings";
import {initializeLocalData, deleteLocalProfile, getLocalState, loadLocalData, localImageUrl, subscribeLocalData, type LocalDocument} from "@/services/localData";
import {disableLocalMirror, syncLocalMirror} from "@/services/localMirror";
import {hasIgdbCredentials} from "@/services/igdbApi";
import {STATUS_PLATFORM} from "@/common/StatusCommons";
import {useTheme} from "@/context/theme";

function useLocalModeState(reopenDatabase: () => void) {
    const {localModeEnabled, activeSource, activateLocalMode, setActiveSource} = useSettings();
    const {phase, session, knownCloudUserId, username} = useAuth();
    const cloudUserId = activeSource === "cloud" ? session?.user.id : undefined;
    const {document, avatar, size, error, issue, legacyRemaining, resetRevision} = useSyncExternalStore(subscribeLocalData, getLocalState, getLocalState);
    const [changingSource, setChangingSource] = useState(false);
    const [returnToCloudProfile, setReturnToCloudProfile] = useState(false);
    const switchingToCloud = returnToCloudProfile && activeSource === "cloud" && phase === "starting";
    const [igdbConfigured, setIgdbConfigured] = useState<boolean | null>(null);
    const [mirrorBusy, setMirrorBusy] = useState(false);
    const [failedMirror, setFailedMirror] = useState<string | null>(null);
    const mirrorUserId = cloudUserId ?? knownCloudUserId;
    const mirrorEnabled = Boolean(mirrorUserId && document?.mirrors?.[mirrorUserId]?.enabled);
    const current = useRef({cloudUserId, knownCloudUserId, localModeEnabled, mirrorEnabled, username});
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const syncing = useRef<Promise<void> | null>(null);
    const pausedMirror = useRef<string | null>(null);

    const pauseMirrorForDeletion = useCallback((userId: string) => {
        pausedMirror.current = userId;
        clearTimeout(timer.current);
        return () => { pausedMirror.current = null; };
    }, []);

    useLayoutEffect(() => {
        pausedMirror.current = null;
    }, [cloudUserId]);

    useLayoutEffect(() => {
        current.current = {cloudUserId, knownCloudUserId, localModeEnabled, mirrorEnabled, username};
    }, [cloudUserId, knownCloudUserId, localModeEnabled, mirrorEnabled, username]);

    const initializeStorage = useCallback((db: SQLiteDatabase) => initializeLocalData(db, !current.current.localModeEnabled), []);

    const refreshIgdbStatus = useCallback(async () => {
        setIgdbConfigured(await hasIgdbCredentials());
    }, []);

    useEffect(() => {
        if (!localModeEnabled) return;
        if (!getLocalState().document && !getLocalState().error) void loadLocalData().catch(() => {});
        let active = true;
        void hasIgdbCredentials().catch(() => false).then(configured => {
            if (active) setIgdbConfigured(configured);
        });
        return () => { active = false; };
    }, [localModeEnabled]);

    const flushMirror = useCallback((action: "auto" | "manual" | "enable" | "disable" = "auto") => {
        const {cloudUserId: userId, localModeEnabled, mirrorEnabled} = current.current;
        if (!userId || pausedMirror.current === userId || !isCloudSourceAvailable() || !localModeEnabled) return;
        if (action !== "enable" && !mirrorEnabled) return;
        if (action !== "auto" && syncing.current) return;
        clearTimeout(timer.current);
        timer.current = undefined;
        const revision = getLocalState().resetRevision;
        const isCurrent = () => pausedMirror.current !== userId && current.current.localModeEnabled && getLocalState().resetRevision === revision &&
            (isCloudSourceAvailable() ? current.current.cloudUserId === userId : current.current.knownCloudUserId === userId);
        const run = async () => {
            if (!isCurrent() || !isCloudSourceAvailable()) return;
            if (action === "disable") return disableLocalMirror(userId);
            const profile = action === "enable" ? {name: typeof current.current.username === "string" ? current.current.username : ""} : undefined;
            await syncLocalMirror(userId, isCurrent, profile, action === "manual");
        };
        setMirrorBusy(true);
        setFailedMirror(null);
        const work = syncing.current ? syncing.current.then(run) : run();
        const job = work.then(() => {
            if (isCurrent()) setFailedMirror(null);
        }, () => {
            if (isCurrent()) setFailedMirror(userId);
        });
        syncing.current = job;
        return job.finally(() => {
            if (syncing.current === job) {
                syncing.current = null;
                setMirrorBusy(false);
            }
        });
    }, []);

    const requestMirrorRefresh = useCallback(() => {
        if (!current.current.mirrorEnabled || !current.current.cloudUserId || !current.current.localModeEnabled) return;
        clearTimeout(timer.current);
        timer.current = setTimeout(flushMirror, 200);
    }, [flushMirror]);

    useEffect(() => {
        if (!cloudUserId || !mirrorEnabled || !localModeEnabled) return;
        requestMirrorRefresh();
        const listener = AppState.addEventListener("change", state => {
            if (state === "active") requestMirrorRefresh();
        });
        return () => { listener.remove(); clearTimeout(timer.current); timer.current = undefined; };
    }, [cloudUserId, localModeEnabled, mirrorEnabled, requestMirrorRefresh]);

    const setMirrorEnabled = useCallback((enabled: boolean) => flushMirror(enabled ? "enable" : "disable"), [flushMirror]);
    const syncNow = useCallback(() => flushMirror("manual"), [flushMirror]);

    const eraseLocalProfile = useCallback(async (clearPreferences: () => Promise<void>) => {
        await deleteLocalProfile(clearPreferences);
        setFailedMirror(null);
    }, []);

    function retryStorage() {
        if (issue === "open") reopenDatabase();
        else void loadLocalData().catch(() => {});
    }

    const openLocalLibrary = useCallback(async () => {
        await loadLocalData();
        await activateLocalMode();
    }, [activateLocalMode]);

    const switchSource = useCallback(async () => {
        setChangingSource(true);
        try {
            if (activeSource === "cloud") {
                if (!getLocalState().document) await loadLocalData();
                if (current.current.mirrorEnabled && timer.current) flushMirror();
                const pending = syncing.current;
                if (pending) {
                    // Ograniči čekanje pri sporoj vezi.
                    let timeout: ReturnType<typeof setTimeout> | undefined;
                    const limit = new Promise<void>(resolve => { timeout = setTimeout(resolve, 600); });
                    await Promise.race([pending, limit]);
                    clearTimeout(timeout);
                }
            }
            setReturnToCloudProfile(activeSource === "local");
            await setActiveSource(activeSource === "cloud" ? "local" : "cloud");
        } catch (error) {
            setReturnToCloudProfile(false);
            throw error;
        } finally {
            setChangingSource(false);
        }
    }, [activeSource, flushMirror, setActiveSource]);

    return {
        canEditLibrary: activeSource === "local" || Boolean(cloudUserId),
        localModeEnabled, activeSource: switchingToCloud ? "local" as const : activeSource, switchingToCloud, changingSource,
        openLocalLibrary, switchSource, returnToCloudProfile, setReturnToCloudProfile, document, avatar, storageSize: size, storageError: error,
        initializeStorage, storageIssue: issue, retryStorage, legacyRemaining, eraseLocalProfile, resetRevision, mirrorEnabled, mirrorBusy,
        mirrorError: !!mirrorUserId && failedMirror === mirrorUserId, knownCloudUserId: mirrorUserId, canChangeMirror: Boolean(cloudUserId),
        lastSync: mirrorUserId ? document?.mirrors?.[mirrorUserId]?.lastSync : undefined, syncNow,
        setMirrorEnabled, requestMirrorRefresh, pauseMirrorForDeletion, igdbConfigured, refreshIgdbStatus,
    };
}

const LocalModeContext = createContext<ReturnType<typeof useLocalModeState> | null>(null);

type Presentation = {
    isLocal: boolean;
    canEditLibrary: boolean;
    custom: LocalDocument["platformColors"];
    trackers: LocalDocument["trackers"];
};
const PresentationContext = createContext<Presentation | null>(null);

function handleOpenError() {
    void initializeLocalData(null);
}

export function LocalModeProvider({children}: {children: ReactNode}) {
    const [attempt, setAttempt] = useState(0);
    const value = useLocalModeState(() => setAttempt(previous => previous + 1));
    const ready = value.activeSource === "cloud" || value.document || value.storageError;
    const isLocal = value.activeSource === "local";
    const custom = isLocal ? value.document?.platformColors : undefined;
    const trackers = isLocal ? value.document?.trackers : undefined;
    const {canEditLibrary} = value;
    const presentation = useMemo(() => ({isLocal, canEditLibrary, custom, trackers}), [isLocal, canEditLibrary, custom, trackers]);
    return <LocalModeContext.Provider value={value}>
        <SQLiteProvider key={attempt} databaseName={DATABASE_NAME} onInit={value.initializeStorage} onError={handleOpenError}>
            {null}
        </SQLiteProvider>
        <PresentationContext.Provider value={presentation}>{ready && children}</PresentationContext.Provider>
    </LocalModeContext.Provider>;
}

export function useLocalMode() {
    const local = useContext(LocalModeContext);
    if (!local) throw new Error("LocalModeProvider");
    return local;
}

export function useGamePresentation() {
    const presentation = useContext(PresentationContext);
    const {themeColors} = useTheme();
    if (!presentation) throw new Error("LocalModeProvider");
    const {isLocal, custom, trackers} = presentation;
    const imageUrl = isLocal ? localImageUrl : (url?: string) => url;
    const platformStyle = (name?: string) => {
        if (!name) return undefined;
        const standard = Object.hasOwn(STATUS_PLATFORM, name) ? STATUS_PLATFORM[name] : undefined;
        if (!isLocal) return standard;
        const color = custom && Object.hasOwn(custom, name) ? custom[name] : undefined;
        return {label: standard?.label ?? name, text: color ?? standard?.text ?? themeColors.secondaryText};
    };
    return {isLocal, canEditLibrary: presentation.canEditLibrary, imageUrl, platformStyle, trackers};
}
