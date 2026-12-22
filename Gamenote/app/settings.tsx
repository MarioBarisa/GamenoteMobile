import {useEffect, useState} from "react";
import {screenContent} from "@/constants/layout";
import {ScreenScrollView} from "@/components/ScreenViewport";
import {useRouter} from "expo-router";
import {SymbolView} from "expo-symbols";
import {Alert, Linking, Pressable, View, Text, StyleSheet, Switch} from "react-native";
import {useTheme} from "@/context/theme";
import {useAuth} from "@/context/auth";
import {importCloudAvatar} from "@/services/localPhotos";
import {useSettings} from "@/context/settings";
import {useTranslation} from "react-i18next";
import AccentColorPicker from "@/components/AccentColorPicker";
import SelectMenu from "@/components/SelectMenu";
import {useCopy} from "@/hooks/useCopy";

const CONTACT_EMAIL = "contact@barisa.me";

export default function SettingsScreen() {
    const {avatarUrl} = useAuth();
    const {theme, setPreference, themeColors} = useTheme();
    const {vibrationsEnabled, setVibrationsEnabled, language, setLanguage, localModeEnabled, setLocalModeEnabled} = useSettings();
    const {t} = useTranslation();
    const c = themeColors;
    const router = useRouter();
    const [changingMode, setChangingMode] = useState(false);
    const [openOnboarding, setOpenOnboarding] = useState(false);
    const {copy, copied} = useCopy();

    function copyEmail() {
        return copy("contact", CONTACT_EMAIL);
    }

    async function contactDeveloper() {
        try {
            await Linking.openURL(`mailto:${CONTACT_EMAIL}`);
        } catch {
            Alert.alert(t("settings.privacySupport.contact"), CONTACT_EMAIL, [
                {text: t("common.cancel"), style: "cancel"},
                {text: t("settings.privacySupport.copyEmail"), onPress: copyEmail},
            ]);
        }
    }

    useEffect(() => {
        if (!localModeEnabled || !openOnboarding) return;
        router.push("/(modals)/localModeOnboarding");
    }, [localModeEnabled, openOnboarding, router]);

    async function toggleLocalMode(value: boolean) {
        setChangingMode(true);
        try {
            const first = await setLocalModeEnabled(value);
            setOpenOnboarding(first);
            if (first && typeof avatarUrl === "string" && avatarUrl.trim()) {
                void importCloudAvatar(avatarUrl).catch(() => Alert.alert(t("screens.localMode.avatarImportError")));
            }
        } catch {
            Alert.alert(t("screens.localMode.storageError"));
        } finally {
            setChangingMode(false);
        }
    }

    const isDarkForced = theme === "dark";

    return (
        <ScreenScrollView
            backgroundColor={c.background}
            contentContainerStyle={[screenContent.form, styles.container]}
        >
            <View
                style={[
                    styles.card,
                    {
                        backgroundColor:
                            theme === "dark"
                                ? "rgba(44,44,46,0.8)"
                                : "rgba(255,255,255,0.9)",
                    },
                ]}
            >
                <Text style={[styles.sectionTitle, {color: c.secondaryText}]}>
                    {t("settings.appearance")}
                </Text>

                <View style={styles.row}>
                    <View style={{flex: 1, marginRight: 12}}>
                        <Text style={[styles.title, {color: c.text}]}>{t("settings.darkMode")}</Text>
                        <Text style={[styles.subtitle, {color: c.secondaryText}]}>
                            {t("settings.darkModeDesc")}
                        </Text>
                    </View>
                    <Switch
                        value={isDarkForced}
                        onValueChange={(value) =>
                            setPreference(value ? "dark" : "light")
                        }
                        trackColor={{
                            false: "rgba(120,120,128,0.32)",
                            true: "#34C759",
                        }}
                        thumbColor={theme === "dark" ? "#FFFFFF" : "#000000"}
                    />
                </View>

                <View>
                    <Text style={[styles.title, {color: c.text}]}>{t("settings.accentColor")}</Text>
                    <Text style={[styles.subtitle, {color: c.secondaryText}]}>
                        {t("settings.accentColorDesc")}
                    </Text>
                </View>
                <AccentColorPicker />
                <Pressable accessibilityRole="button" style={styles.action} onPress={() => router.push("/settings/appearance")}>
                    <SymbolView name="paintbrush.fill" size={20} tintColor={c.accent}/>
                    <Text style={[styles.title, {flex: 1, color: c.accent}]}>{t("settings.more")}</Text>
                    <SymbolView name="chevron.right" size={14} tintColor={c.secondaryText}/>
                </Pressable>
            </View>

            <View
                style={[
                    styles.card,
                    {
                        marginTop: 24,
                        backgroundColor:
                            theme === "dark"
                                ? "rgba(44,44,46,0.8)"
                                : "rgba(255,255,255,0.9)",
                    },
                ]}
            >
                <Text style={[styles.sectionTitle, {color: c.secondaryText}]}>
                    {t("settings.other")}
                </Text>

                <View style={styles.row}>
                    <View style={{flex: 1, marginRight: 12}}>
                        <Text style={[styles.title, {color: c.text}]}>{t("settings.language")}</Text>
                        <Text style={[styles.subtitle, {color: c.secondaryText}]}>{t("settings.languageDesc")}</Text>
                    </View>
                    <SelectMenu
                        label={language === "en" ? "English" : "Hrvatski"}
                        options={[
                            {label: "Hrvatski", value: "hr"},
                            {label: "English", value: "en"},
                        ]}
                        selected={language}
                        onSelect={value => setLanguage(value)}
                    />
                </View>

                <View style={styles.row}>
                    <View style={{flex: 1, marginRight: 12}}>
                    <Text style={[styles.title, {color: c.text}]}>{t("settings.vibration")}</Text>
                    <Text style={[styles.subtitle, { color: c.secondaryText}]}>{t("settings.vibrationDesc")}</Text>
                    </View>
                    <Switch
                        value={vibrationsEnabled}
                        onValueChange={setVibrationsEnabled}
                        trackColor={{
                            false: "rgba(120,120,128,0.32)",
                            true: "#34C759",
                        }}
                    />
                </View>
            </View>
            <View style={[styles.card, {marginTop: 24, backgroundColor: theme === "dark"
                ? "rgba(44,44,46,0.8)" : "rgba(255,255,255,0.9)"}]}>
                <Text style={[styles.sectionTitle, {color: c.secondaryText}]}>{t("settings.localMode.title")}</Text>
                <View style={styles.row}>
                    <View style={{flex: 1, marginRight: 12}}>
                        <Text style={[styles.title, {color: c.text}]}>{t("settings.localMode.enable")}</Text>
                        <Text style={[styles.subtitle, {color: c.secondaryText}]}>{t("settings.localMode.description")}</Text>
                    </View>
                    <Switch accessibilityLabel={t("settings.localMode.enable")} value={localModeEnabled}
                            disabled={changingMode} trackColor={{true: c.accent}} onValueChange={toggleLocalMode}/>
                </View>
                {localModeEnabled && <Pressable accessibilityRole="button" style={[styles.row, {minHeight: 44}]}
                                               onPress={() => router.push("/settings/local-mode")}>
                    <Text style={{fontSize: 15, color: c.accent, fontWeight: "600"}}>{t("settings.localMode.settings")}</Text>
                    <SymbolView name="chevron.right" size={14} tintColor={c.accent}/>
                </Pressable>}
            </View>
            <View style={[styles.card, {marginTop: 24, backgroundColor: theme === "dark"
                ? "rgba(44,44,46,0.8)" : "rgba(255,255,255,0.9)"}]}>
                <Text accessibilityRole="header" style={[styles.sectionTitle, {color: c.secondaryText}]}>
                    {t("settings.privacySupport.title")}
                </Text>
                <Pressable accessibilityRole="link" accessibilityLabel={t("register.privacyLink")}
                           accessibilityHint={t("settings.privacySupport.privacyDesc")}
                           style={styles.action} onPress={() => router.push("/settings/privacy")}>
                    <SymbolView name="hand.raised.fill" size={22} tintColor={c.accent}/>
                    <View style={{flex: 1}}>
                        <Text style={[styles.title, {color: c.text}]}>{t("register.privacyLink")}</Text>
                        <Text style={[styles.subtitle, {color: c.secondaryText}]}>{t("settings.privacySupport.privacyDesc")}</Text>
                    </View>
                    <SymbolView name="chevron.right" size={14} tintColor={c.secondaryText}/>
                </Pressable>
                <View style={styles.row}>
                    <Pressable accessibilityRole="link" accessibilityLabel={t("settings.privacySupport.contact")}
                               accessibilityValue={{text: CONTACT_EMAIL}} style={[styles.action, {flex: 1}]} onPress={contactDeveloper}>
                        <SymbolView name="envelope.fill" size={22} tintColor={c.accent}/>
                        <View style={{flex: 1}}>
                            <Text style={[styles.title, {color: c.text}]}>{t("settings.privacySupport.contact")}</Text>
                            <Text style={[styles.subtitle, {color: c.accent}]}>{CONTACT_EMAIL}</Text>
                        </View>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={t("settings.privacySupport.copyEmail")}
                               onPress={copyEmail} style={{width: 44, height: 44, alignItems: "center", justifyContent: "center"}}>
                        <SymbolView name={copied === "contact" ? "checkmark" : "doc.on.doc"} size={20} tintColor={c.accent}/>
                    </Pressable>
                </View>
            </View>
            <Pressable style={[styles.card, styles.action, {marginTop: 16, backgroundColor: c.card}]}
                       accessibilityRole="button" onPress={() => router.push("/settings/about")}>
                <SymbolView name="info.circle.fill" size={22} tintColor={c.accent}/>
                <Text style={[styles.title, {flex: 1, color: c.text}]}>{t("about.title")}</Text>
                <SymbolView name="chevron.right" size={14} tintColor={c.secondaryText}/>
            </Pressable>
        </ScreenScrollView>
    );
}

const styles = StyleSheet.create({
    container: {
        padding: 16,
    },
    card: {
        borderRadius: 24,
        padding: 16,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: "rgba(120,120,128,0.2)",
        gap: 16,
    },
    sectionTitle: {
        fontSize: 13,
        textTransform: "uppercase",
        letterSpacing: 0.4,
        marginBottom: 4,
    },
    row: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
    },
    action: {
        flexDirection: "row",
        alignItems: "center",
        minHeight: 44,
        gap: 12,
    },
    title: {
        fontSize: 17,
        fontWeight: "500",
    },
    subtitle: {
        fontSize: 13,
        marginTop: 2,
    },
});
