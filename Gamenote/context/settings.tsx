import {createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {changeLanguage, getCurrentLanguage} from "@/utils/i18n";
import {preloadFoilTextures} from "@/services/foilTextures";

const VIBRATIONS_KEY = "vibrationsEnabled";
const COMPACT_KEY = "compactCards";
const LANGUAGE_KEY = "appLanguage";
const TCG_KEY = "tcgMode";
const LOCAL_MODE_KEY = "localModeEnabled";
const SOURCE_KEY = "activeSource";
const LOCAL_ONBOARDING_KEY = "localModeOnboardingSeen";

export type AccountSource = "cloud" | "local";
type SourceSettings = {enabled: boolean; source: AccountSource; onboardingSeen: boolean};
let cloudAvailable = false;

export function isCloudSourceAvailable() {
    return cloudAvailable;
}

const displayDefaults = {collapseDetails: false, genreText: false, showGroupSearch: true};
type DisplayOption = keyof typeof displayDefaults;

type SettingsContextValue = {
    display: typeof displayDefaults;
    setDisplayOption: (key: DisplayOption, value: boolean) => void;
    vibrationsEnabled: boolean;
    setVibrationsEnabled: (value: boolean) => void;
    compactCards: boolean;
    setCompactCards: (value: boolean) => void;
    tcgMode: boolean;
    tcgSettingsLoaded: boolean;
    setTCGMode: (value: boolean) => void;
    localModeEnabled: boolean;
    localSettingsLoaded: boolean;
    activeSource: AccountSource;
    setLocalModeEnabled: (value: boolean) => Promise<boolean>;
    activateLocalMode: () => Promise<void>;
    claimLocalModeOnboarding: () => boolean;
    setActiveSource: (source: AccountSource) => Promise<void>;
    language: string;
    setLanguage: (value: string) => void;
};

const SettingsContext = createContext<SettingsContextValue | undefined>(undefined);

export function SettingsProvider({children}: { children: ReactNode }) {
    const [vibrationsEnabled, setVibrationsEnabled] = useState(true);
    const [compactCards, setCompactCards] = useState(true);
    const [display, setDisplay] = useState(displayDefaults);
    const setDisplayOption = useCallback((key: DisplayOption, enabled: boolean) => {
        setDisplay(current => ({...current, [key]: enabled}));
        void AsyncStorage.setItem(key, String(enabled)).catch(() => {});
    }, []);
    const [tcgMode, setTCGMode] = useState(false);
    const [tcgSettingsLoaded, setTCGSettingsLoaded] = useState(false);
    const tcgChanged = useRef(false);
    const [sourceSettings, setSourceSettings] = useState<SourceSettings | null>(null);
    const currentSource = useRef<SourceSettings | null>(null);
    const [failed, setFailed] = useState(false);
    const [language, setLanguageState] = useState(getCurrentLanguage());

    const applySourceSettings = useCallback((next: SourceSettings) => {
        currentSource.current = next;
        cloudAvailable = next.source === "cloud";
        setSourceSettings(next);
    }, []);

    useEffect(() => {
        let active = true;
        const timeout = setTimeout(() => {
            if (active && !currentSource.current) setFailed(true);
        }, 10000);
        AsyncStorage.multiGet([
            LOCAL_MODE_KEY, SOURCE_KEY, LOCAL_ONBOARDING_KEY, VIBRATIONS_KEY, COMPACT_KEY, LANGUAGE_KEY, TCG_KEY, ...Object.keys(displayDefaults),
        ]).then(rows => {
            clearTimeout(timeout);
            if (!active) return;
            const settings = Object.fromEntries(rows);
            const enabled = settings[LOCAL_MODE_KEY] === "true";
            applySourceSettings({
                enabled,
                source: enabled && settings[SOURCE_KEY] === "local" ? "local" : "cloud",
                onboardingSeen: settings[LOCAL_ONBOARDING_KEY] === "true",
            });
            if (settings[VIBRATIONS_KEY] !== null) setVibrationsEnabled(settings[VIBRATIONS_KEY] === "true");
            if (settings[COMPACT_KEY] !== null) setCompactCards(settings[COMPACT_KEY] === "true");
            setDisplay({
                collapseDetails: settings.collapseDetails === "true",
                genreText: settings.genreText === "true",
                showGroupSearch: settings.showGroupSearch !== "false",
            });
            const savedLanguage = settings[LANGUAGE_KEY];
            if (savedLanguage && savedLanguage !== getCurrentLanguage()) {
                setLanguageState(savedLanguage);
                changeLanguage(savedLanguage);
            }
            if (!tcgChanged.current && settings[TCG_KEY] === "true") {
                setTCGMode(true);
                void preloadFoilTextures();
            }
            setTCGSettingsLoaded(true);
        }).catch(() => {
            clearTimeout(timeout);
            if (!active) return;
            setTCGSettingsLoaded(true);
            if (!currentSource.current) setFailed(true);
        });
        return () => { active = false; clearTimeout(timeout); };
    }, [applySourceSettings]);

    const setLocalModeEnabled = useCallback(async (enabled: boolean) => {
        const previous = currentSource.current;
        if (!previous || previous.enabled === enabled) return false;
        const next: SourceSettings = {
            enabled, source: enabled ? previous.source : "cloud", onboardingSeen: previous.onboardingSeen || enabled,
        };
        await AsyncStorage.multiSet([
            [LOCAL_MODE_KEY, String(next.enabled)], [SOURCE_KEY, next.source],
            [LOCAL_ONBOARDING_KEY, String(next.onboardingSeen)],
        ]);
        applySourceSettings(next);
        return enabled && !previous.onboardingSeen;
    }, [applySourceSettings]);

    const activateLocalMode = useCallback(async () => {
        const previous = currentSource.current;
        if (!previous || previous.source === "local") return;
        await AsyncStorage.multiSet([[LOCAL_MODE_KEY, "true"], [SOURCE_KEY, "local"]]);
        applySourceSettings({...previous, enabled: true, source: "local"});
    }, [applySourceSettings]);

    const claimLocalModeOnboarding = useCallback(() => {
        const previous = currentSource.current;
        if (!previous || previous.source !== "local" || previous.onboardingSeen) return false;
        applySourceSettings({...previous, onboardingSeen: true});
        void AsyncStorage.setItem(LOCAL_ONBOARDING_KEY, "true").catch(() => {});
        return true;
    }, [applySourceSettings]);

    const setActiveSource = useCallback(async (source: AccountSource) => {
        const previous = currentSource.current;
        if (!previous?.enabled || previous.source === source) return;
        await AsyncStorage.setItem(SOURCE_KEY, source);
        applySourceSettings({...previous, source});
    }, [applySourceSettings]);

    const setAndPersistVibrations = (value: boolean) => {
        setVibrationsEnabled(value);
        void AsyncStorage.setItem(VIBRATIONS_KEY, String(value)).catch(() => {});
    };

    const setAndPersistCompact = (value: boolean) => {
        setCompactCards(value);
        void AsyncStorage.setItem(COMPACT_KEY, String(value)).catch(() => {});
    };

    const setAndPersistTCG = useCallback((value: boolean) => {
        tcgChanged.current = true;
        if (value) void preloadFoilTextures();
        setTCGMode(value);
        void AsyncStorage.setItem(TCG_KEY, String(value)).catch(() => {});
    }, []);

    const setAndPersistLanguage = useCallback((value: string) => {
        setLanguageState(value);
        changeLanguage(value);
        void AsyncStorage.setItem(LANGUAGE_KEY, value).catch(() => {});
    }, []);

    const value = useMemo(
        () => ({
            display, setDisplayOption, vibrationsEnabled,
            setVibrationsEnabled: setAndPersistVibrations,
            compactCards,
            setCompactCards: setAndPersistCompact,
            tcgMode,
            tcgSettingsLoaded,
            setTCGMode: setAndPersistTCG,
            localModeEnabled: sourceSettings?.enabled ?? false,
            localSettingsLoaded: sourceSettings !== null,
            activeSource: sourceSettings?.source ?? "cloud",
            setLocalModeEnabled,
            activateLocalMode,
            claimLocalModeOnboarding,
            setActiveSource,
            language,
            setLanguage: setAndPersistLanguage,
        }),
        [display, setDisplayOption, vibrationsEnabled, compactCards, tcgMode, tcgSettingsLoaded, setAndPersistTCG, sourceSettings, setLocalModeEnabled, activateLocalMode, claimLocalModeOnboarding, setActiveSource, language, setAndPersistLanguage]
    );

    if (failed) throw new Error("settingsUnavailable");
    return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
    const ctx = useContext(SettingsContext);
    if (!ctx) throw new Error("useSettings must be inside a SettingsProvider");
    return ctx;
}
