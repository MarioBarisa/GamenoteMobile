import {usePhotoPicker} from "@/hooks/usePhotoPicker";
import {useLocalAvatar} from "@/hooks/useLocalScreenshots";
import type {Photo} from "@/services/localDatabase";
import {useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode} from "react";
import {screenContent} from "@/constants/layout";
import {ScreenScrollView, ScreenViewport} from "@/components/ScreenViewport";
import {ActivityIndicator, Alert, AppState, Pressable, StyleSheet, Switch, Text, View} from "react-native";
import {Image} from "expo-image";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import {ModalButton, ModalInput, ModalText} from "@/components/AccountModal";
import IgdbCredentialsForm from "@/components/IgdbCredentialsForm";
import PlatformIcon from "@/components/PlatformIcon";
import {ColorPicker, Host} from "@expo/ui/swift-ui";
import {accessibilityLabel, labelsHidden} from "@expo/ui/swift-ui/modifiers";
import {exportBackup, importBackup} from "@/services/localBackup";
import {useLocalMode} from "@/context/localMode";
import {useUnsavedChanges} from "@/hooks/useUnsavedChanges";
import {useTheme} from "@/context/theme";
import {addLocalTracker, removeLocalTracker, setLocalTrackerColor, deleteLegacyFile, LOCAL_PLATFORMS, localImageUrl, setLocalPlatforms, setLocalProfile,
    type LocalProfile} from "@/services/localData";

const DEFAULT_COLOR = "#3784E9";

function LocalColor({color, onChange, tracker}: {color: string; tracker?: boolean; onChange: (value: string) => void}) {
    const {t} = useTranslation();
    return <Host alignment="center" style={styles.iconButton}>
        <ColorPicker selection={color} supportsOpacity={false} onSelectionChange={onChange}
                     modifiers={[labelsHidden(), accessibilityLabel(t(tracker ? "screens.localMode.trackerColor" : "screens.localMode.platformColor"))]}/>
    </Host>;
}

function Section({title, children}: {title: string; children: ReactNode}) {
    const {theme, themeColors: c} = useTheme();
    return <View style={[styles.card, {backgroundColor: theme === "dark" ? "rgba(44,44,46,0.8)" : "rgba(255,255,255,0.9)"}]}>
        <Text style={[styles.sectionTitle, {color: c.secondaryText}]}>{title}</Text>
        {children}
    </View>;
}

function Description({children}: {children: ReactNode}) {
    const {themeColors: c} = useTheme();
    return <Text style={{color: c.secondaryText, fontSize: 13}}>{children}</Text>;
}

function ProfileFields({profile}: {profile: LocalProfile}) {
    const {t} = useTranslation();
    const [name, setName] = useState(profile.name);
    const {themeColors: colors} = useTheme();
    const {avatar} = useLocalMode();
    const savedPhoto = useLocalAvatar(avatar);
    const pick = usePhotoPicker();
    const [photo, setPhoto] = useState<Photo | null>();
    const [picking, setPicking] = useState(false);
    const [error, setError] = useState<string>();
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);
    useUnsavedChanges(name !== profile.name || photo !== undefined, saving || picking);
    const preview = photo === undefined ? savedPhoto ?? localImageUrl(profile.profileUrl) : photo?.uri;

    async function chooseAvatar() {
        setPicking(true);
        setError(undefined);
        try {
            const [selected] = await pick("avatar");
            if (selected) setPhoto(selected);
        } catch {
            setError("screens.localMode.screenshotError");
        } finally {
            setPicking(false);
        }
    }

    async function save() {
        if (savingRef.current || picking) return;
        if (!name.trim()) {
            setError("screens.localMode.profileNameError");
            return;
        }
        savingRef.current = true;
        setSaving(true);
        setError(undefined);
        try {
            await setLocalProfile({...profile, name: name.trim()}, photo ? await photo.bytes() : photo);
            setPhoto(undefined);
        } catch {
            setError("screens.localMode.storageError");
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    }

    return <>
        {preview && <Image source={{uri: preview}} style={styles.avatar} contentFit="cover" cachePolicy="memory"/>}
        <Pressable accessibilityRole="button" onPress={chooseAvatar} disabled={picking || saving} style={styles.pickAvatar}>
            {picking ? <ActivityIndicator color={colors.accent}/> :
                <SymbolView name="photo.badge.plus" size={21} tintColor={colors.accent}/>}
            <Text style={{color: colors.accent, fontWeight: "600"}}>
                {t(preview ? "screens.localMode.changeAvatar" : "screens.localMode.chooseAvatar")}
            </Text>
        </Pressable>
        {preview && <Pressable accessibilityRole="button" disabled={picking || saving} onPress={() => setPhoto(null)}
                               style={styles.pickAvatar}>
            <Text style={{color: colors.destructive}}>{t("screens.localMode.removeAvatar")}</Text>
        </Pressable>}
        <ModalInput placeholder={t("screens.localMode.name")} accessibilityLabel={t("screens.localMode.name")}
                    value={name} onChangeText={setName} maxLength={60} editable={!saving}/>
        {error && <ModalText error>{t(error)}</ModalText>}
        <ModalButton label={t("screens.localMode.saveProfile")} busy={saving} onPress={save}
                     disabled={picking || (name.trim() === profile.name && photo === undefined)}/>
    </>;
}

export default function LocalModeSettings() {
    const {t, i18n} = useTranslation();
    const {themeColors: c} = useTheme();
    const {document, storageError, storageIssue, retryStorage, legacyRemaining, storageSize, mirrorEnabled, mirrorBusy, mirrorError, knownCloudUserId,
        canChangeMirror, setMirrorEnabled, igdbConfigured, eraseLocalProfile, resetRevision} = useLocalMode();
    const [platform, setPlatform] = useState("");
    const [color, setColor] = useState(DEFAULT_COLOR);
    const [tracker, setTracker] = useState("");
    const [trackerColor, setTrackerColor] = useState(DEFAULT_COLOR);
    const [trackerError, setTrackerError] = useState<string>();
    const [backup, setBackup] = useState<"export" | "import" | null>(null);
    const [platformError, setPlatformError] = useState<string>();
    const [showCredentials, setShowCredentials] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const platformRef = useRef(platform);
    const colorRef = useRef(color);
    const trackerRef = useRef(tracker);
    const trackerColorRef = useRef(trackerColor);
    useLayoutEffect(() => {
        platformRef.current = platform;
        colorRef.current = color;
        trackerRef.current = tracker;
        trackerColorRef.current = trackerColor;
    }, [platform, color, tracker, trackerColor]);
    const pendingColor = useRef<{tracker: boolean; name: string; value: string; timer: ReturnType<typeof setTimeout>} | null>(null);
    useUnsavedChanges(Boolean(platform.trim() || tracker.trim() || color !== DEFAULT_COLOR || trackerColor !== DEFAULT_COLOR), deleting || !!backup);

    async function updateTracker(removeKey?: string) {
        const draft = tracker;
        const selectedColor = trackerColor;
        setTrackerError(undefined);
        try {
            if (removeKey) await removeLocalTracker(removeKey);
            else {
                await addLocalTracker(draft, selectedColor);
                if (trackerColorRef.current === selectedColor) setTrackerColor(DEFAULT_COLOR);
                if (trackerRef.current === draft) setTracker("");
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : "";
            setTrackerError(message === "trackerName" || message === "trackerInUse"
                ? `screens.localMode.${message}` : "screens.localMode.storageError");
        }
    }

    async function runBackup(action: "export" | "import") {
        const drafts = {platform, color, tracker, trackerColor};
        setBackup(action);
        try {
            if (await flushColor() === false) return;
            if (action === "export") await exportBackup();
            else if (await importBackup(confirmImport)) {
                if (platformRef.current === drafts.platform) setPlatform("");
                if (trackerRef.current === drafts.tracker) setTracker("");
                if (colorRef.current === drafts.color) setColor(DEFAULT_COLOR);
                if (trackerColorRef.current === drafts.trackerColor) setTrackerColor(DEFAULT_COLOR);
                setPlatformError(undefined);
                setTrackerError(undefined);
                Alert.alert(t("screens.localMode.importSuccess"));
            }
        } catch {
            Alert.alert(t(action === "export" ? "screens.localMode.exportError" : "screens.localMode.importError"));
        } finally {
            setBackup(null);
        }
    }

    function confirmImport(name: string, count: number) {
        const games = t("screens.localMode.gameCount", {count});
        const message = t(document && !legacyRemaining ? "screens.localMode.importConfirmation" : "screens.localMode.recoverConfirmation");
        return new Promise<boolean>(resolve => {
            Alert.alert(t("screens.localMode.importBackup"), `${name} · ${games}\n\n${message}`, [
                {text: t("common.cancel"), style: "cancel", onPress: () => resolve(false)},
                {text: t("screens.localMode.importBackup"), style: "destructive", onPress: () => resolve(true)},
            ]);
        });
    }

    const updatePlatforms = useCallback((change: (platforms: string[]) => string[], custom?: {name: string; value: string}) => {
        setPlatformError(undefined);
        return setLocalPlatforms(change, custom).then(() => true).catch(error => {
            setPlatformError(error instanceof Error && error.message === "platformExists"
                ? "screens.localMode.platformExists" : "screens.localMode.storageError");
            return false;
        });
    }, []);

    const flushColor = useCallback(() => {
        const pending = pendingColor.current;
        if (!pending) return;
        clearTimeout(pending.timer);
        pendingColor.current = null;
        if (pending.tracker) {
            setTrackerError(undefined);
            return setLocalTrackerColor(pending.name, pending.value).then(() => true).catch(() => {
                setTrackerError("screens.localMode.storageError");
                return false;
            });
        }
        return updatePlatforms(list => list, {name: pending.name, value: pending.value});
    }, [updatePlatforms]);

    useEffect(() => {
        const listener = AppState.addEventListener("change", state => {
            if (state !== "active") void flushColor();
        });
        return () => {
            listener.remove();
            void flushColor();
        };
    }, [flushColor]);

    function changeColor(name: string, value: string, tracker = false) {
        const pending = pendingColor.current;
        if (pending?.name === name && pending.tracker === tracker) clearTimeout(pending.timer);
        else void flushColor();
        pendingColor.current = {tracker, name, value, timer: setTimeout(flushColor, 300)};
    }

    function addPlatform() {
        const draft = platform;
        const selectedColor = color;
        const name = draft.trim();
        if (!name) return;
        void updatePlatforms(platforms => {
            if ([...LOCAL_PLATFORMS, ...platforms].some(entry => entry.toLowerCase() === name.toLowerCase())) {
                throw new Error("platformExists");
            }
            return [...platforms, name];
        }, {name, value: selectedColor}).then(result => {
            if (!result) return;
            if (platformRef.current === draft) setPlatform("");
            if (colorRef.current === selectedColor) setColor(DEFAULT_COLOR);
        });
    }

    async function eraseProfile() {
        const drafts = {platform, color, tracker, trackerColor};
        setDeleting(true);
        try {
            void flushColor();
            await eraseLocalProfile();
            if (platformRef.current === drafts.platform) setPlatform("");
            if (trackerRef.current === drafts.tracker) setTracker("");
            if (colorRef.current === drafts.color) setColor(DEFAULT_COLOR);
            if (trackerColorRef.current === drafts.trackerColor) setTrackerColor(DEFAULT_COLOR);
            setTrackerError(undefined);
            setPlatformError(undefined);
        } catch {
            Alert.alert(t("screens.localMode.deleteProfileError"));
        } finally {
            setDeleting(false);
        }
    }

    function confirmDelete() {
        Alert.alert(t("screens.localMode.deleteProfile"), t("screens.localMode.deleteProfileConfirmation"), [
            {text: t("common.cancel"), style: "cancel"},
            {text: t("common.delete"), style: "destructive", onPress: eraseProfile},
        ]);
    }

    function confirmLegacyDelete() {
        Alert.alert(t("screens.localMode.deleteLegacy"), t("screens.localMode.deleteLegacyConfirmation"), [
            {text: t("common.cancel"), style: "cancel"},
            {text: t("common.delete"), style: "destructive", onPress: () => {
                deleteLegacyFile().catch(() => Alert.alert(t("screens.localMode.legacyRemaining")));
            }},
        ]);
    }

    const importButton = <ModalButton secondary label={t("screens.localMode.importBackup")} onPress={() => runBackup("import")}
                                      disabled={deleting || !!backup || mirrorBusy} busy={backup === "import"}/>;
    const deleteButton = <ModalButton label={t("screens.localMode.deleteProfile")} secondary destructive
                                      busy={deleting} disabled={mirrorBusy || !!backup} onPress={confirmDelete}/>;

    if (!document) return <ScreenViewport style={styles.center} backgroundColor={c.background}>
        {storageError ? <>
            <ModalText error>{t(storageIssue === "version" ? "screens.localMode.unsupportedDatabase" : "screens.localMode.storageError")}</ModalText>
            <ModalButton label={t("screens.localMode.retry")} disabled={deleting || !!backup} onPress={retryStorage}/>
            {storageIssue === "data" && importButton}
            {storageIssue === "data" && deleteButton}
        </> : <ActivityIndicator color={c.accent}/>}
    </ScreenViewport>;

    const size = new Intl.NumberFormat(i18n.language, {maximumFractionDigits: 1}).format(storageSize / 1024);
    return <ScreenScrollView backgroundColor={c.background} contentContainerStyle={[screenContent.form, styles.container]} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
        <Section title={t("screens.localMode.profile")}>
            <ProfileFields key={JSON.stringify([resetRevision, document.profile])} profile={document.profile}/>
        </Section>
        <Section title={t("screens.localMode.platforms")}>
            {LOCAL_PLATFORMS.map(name => <View key={name} style={styles.row}>
                <PlatformIcon platform={name} size={21}/>
                <Text style={[styles.label, {color: c.text}]}>{name === "Other" ? t("screens.localMode.otherPlatform") : name}</Text>
                <Switch accessibilityLabel={name === "Other" ? t("screens.localMode.otherPlatform") : name}
                        value={document.platforms.includes(name)} trackColor={{true: c.accent}}
                        onValueChange={value => { void updatePlatforms(list => value ? [...list, name] : list.filter(entry => entry !== name)); }}/>
            </View>)}
            {document.platforms.filter(name => !LOCAL_PLATFORMS.includes(name)).map(name => {
                const selected = document.platformColors?.[name] ?? DEFAULT_COLOR;
                return <View key={name} style={styles.row}>
                    <PlatformIcon platform={name} colorOverride={document.platformColors?.[name]} fallback size={21}/>
                    <Text style={[styles.label, {color: c.text}]}>{name}</Text>
                    <LocalColor color={selected} onChange={value => changeColor(name, value)}/>
                    <Pressable accessibilityRole="button" accessibilityLabel={t("screens.localMode.removePlatform", {name})}
                               style={styles.iconButton} onPress={() => {
                                   void flushColor();
                                   void updatePlatforms(list => list.filter(entry => entry !== name));
                               }}>
                        <SymbolView name="trash" size={18} tintColor={c.destructive}/>
                    </Pressable>
                </View>;
            })}
            <View style={styles.row}>
                <ModalInput placeholder={t("screens.localMode.customPlatform")} accessibilityLabel={t("screens.localMode.customPlatform")}
                            value={platform} onChangeText={setPlatform} maxLength={40}
                            style={[styles.customInput, {color: c.text, backgroundColor: c.background}]}/>
                <LocalColor color={color} onChange={setColor}/>
            </View>
            {platformError && <ModalText error>{t(platformError)}</ModalText>}
            <ModalButton secondary label={t("screens.localMode.addPlatform")} onPress={addPlatform} disabled={!platform.trim()}/>
        </Section>
        <Section title={t("screens.localMode.trackers")}>
            <Description>{t("screens.localMode.trackerHint")}</Description>
            {document.trackers?.map(item => <View key={item.key} style={styles.row}>
                <Text style={[styles.label, {color: c.text}]}>{item.label}</Text>
                <LocalColor tracker color={item.color ?? DEFAULT_COLOR} onChange={value => changeColor(item.key, value, true)}/>
                <Pressable accessibilityRole="button" accessibilityLabel={t("screens.localMode.removeTracker", {name: item.label})}
                           style={styles.iconButton} onPress={() => updateTracker(item.key)}>
                    <SymbolView name="trash" size={18} tintColor={c.destructive}/>
                </Pressable>
            </View>)}
            <View style={styles.row}>
                <ModalInput placeholder={t("screens.localMode.newTracker")} accessibilityLabel={t("screens.localMode.newTracker")}
                            value={tracker} onChangeText={setTracker} maxLength={40}
                            style={[styles.customInput, {color: c.text, backgroundColor: c.background}]}/>
                <LocalColor tracker color={trackerColor} onChange={setTrackerColor}/>
            </View>
            {trackerError && <ModalText error>{t(trackerError)}</ModalText>}
            <ModalButton secondary label={t("screens.localMode.addTracker")} onPress={() => updateTracker()} disabled={!tracker.trim()}/>
        </Section>
        {knownCloudUserId && <Section title={t("screens.localMode.mirror")}>
            <View style={styles.row}>
                <Text style={[styles.label, {color: c.text}]}>{t("screens.localMode.mirrorSwitch")}</Text>
                <Switch accessibilityLabel={t("screens.localMode.mirrorSwitch")} value={mirrorEnabled}
                        disabled={deleting || mirrorBusy || !canChangeMirror} trackColor={{true: c.accent}} onValueChange={setMirrorEnabled}/>
            </View>
            <Description>{t(canChangeMirror ? "screens.localMode.mirrorDescription" : "screens.localMode.mirrorPaused")}</Description>
            {mirrorBusy && <ActivityIndicator color={c.accent}/>}
            {mirrorError && <ModalText error>{t("screens.localMode.mirrorError")}</ModalText>}
        </Section>}
        <Section title={t("screens.localMode.igdb")}>
            {igdbConfigured === null ? <ActivityIndicator color={c.accent}/> :
                <Description>{t(igdbConfigured ? "screens.localMode.configured" : "screens.localMode.unconfigured")}</Description>}
            {showCredentials ? <IgdbCredentialsForm onSaved={() => setShowCredentials(false)}/> :
                <ModalButton secondary label={t(igdbConfigured ? "screens.localMode.editCredentials" : "screens.localMode.addCredentials")}
                             onPress={() => setShowCredentials(true)}/>}
        </Section>
        <Section title={t("screens.localMode.storage")}>
            <Description>{t("screens.localMode.gameCount", {count: document.games.length})}</Description>
            <Description>{t("screens.localMode.storageSize", {size})}</Description>
            <Description>{t("screens.localMode.backup")}</Description>
            <ModalButton label={t("screens.localMode.exportBackup")} onPress={() => runBackup("export")}
                         disabled={deleting || !!backup || mirrorBusy} busy={backup === "export"}/>
            {importButton}
            {legacyRemaining && <>
                <ModalText error>{t("screens.localMode.legacyRemaining")}</ModalText>
                <ModalButton secondary destructive label={t("screens.localMode.deleteLegacy")}
                             disabled={deleting || !!backup} onPress={confirmLegacyDelete}/>
            </>}
            {deleteButton}
        </Section>
    </ScreenScrollView>;
}

const styles = StyleSheet.create({
    container: {padding: 16, gap: 24},
    center: {flex: 1, justifyContent: "center", padding: 24, gap: 16},
    card: {borderRadius: 24, padding: 16, gap: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(120,120,128,0.2)"},
    sectionTitle: {fontSize: 13, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 4},
    row: {minHeight: 44, flexDirection: "row", gap: 10, alignItems: "center"},
    label: {flex: 1, fontSize: 16},
    pickAvatar: {flexDirection: "row", justifyContent: "center", alignItems: "center", minHeight: 44, gap: 8},
    avatar: {width: 64, height: 64, borderRadius: 32, alignSelf: "center"},
    iconButton: {width: 44, height: 44, alignItems: "center", justifyContent: "center"},
    customInput: {flex: 1, minHeight: 44, padding: 12, borderRadius: 10, fontSize: 16},
});
