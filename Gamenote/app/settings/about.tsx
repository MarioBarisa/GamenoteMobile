import {appBuild, appVersion} from "@/constants/appInfo";
import {Image} from "expo-image";
import {SymbolView} from "expo-symbols";
import {useRouter} from "expo-router";
import {Alert, Linking, Pressable, StyleSheet, Text, View} from "react-native";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";
import {screenContent} from "@/constants/layout";
import {ScreenScrollView} from "@/components/ScreenViewport";

export default function About() {
    const {t} = useTranslation();
    const {theme, themeColors: c} = useTheme();
    const router = useRouter();
    const banner = theme === "dark" ? require("../../assets/gamenote/banners/GamenoteBannerDarkMode.png")
        : require("../../assets/gamenote/banners/GamenoteBannerLightMode.png");
    const open = (domain: string) => Linking.openURL("https://" + domain).catch(() => Alert.alert(t("settings.privacySupport.openError")));

    return (
        <ScreenScrollView backgroundColor={c.background} contentContainerStyle={[screenContent.form, styles.page]}>
            <View style={styles.hero}>
                <Image accessibilityLabel="Gamenote" source={banner} style={styles.banner} contentFit="contain"/>
                <Pressable accessibilityRole="link" style={styles.link} onPress={() => open("gamenote.eu")}>
                    <Text style={[styles.title, {color: c.accent}]}>gamenote.eu</Text>
                    <SymbolView name="arrow.up.right" size={14} tintColor={c.accent}/>
                </Pressable>
            </View>
            <View style={[styles.card, {backgroundColor: c.card}]}>
                <Pressable accessibilityRole="link" style={styles.link} onPress={() => open("barisa.me")}>
                    <Image source={require("../../assets/gamenote/marioprofile.png")} style={{width: 50, height: 50, borderRadius: 25}} contentFit="cover"/>
                    <View style={{flex: 1, gap: 3}}>
                        <Text style={{color: c.secondaryText, fontSize: 13}}>{t("about.developer")}</Text>
                        <Text style={[styles.title, {color: c.text}]}>Mario Bariša</Text>
                    </View>
                    <Text style={{color: c.accent}}>barisa.me</Text>
                    <SymbolView name="arrow.up.right" size={14} tintColor={c.accent}/>
                </Pressable>
                <View style={[styles.versions, {borderColor: c.secondaryText}]}>
                    <Text selectable style={{color: c.secondaryText}}>{t("about.version")} {appVersion}</Text>
                    <Text selectable style={{color: c.secondaryText}}>{t("about.build")} {appBuild}</Text>
                </View>
            </View>
            <View style={[styles.card, {backgroundColor: c.card}]}>
                <Pressable accessibilityRole="link" style={styles.link} onPress={() => router.push("/settings/privacy")}>
                    <SymbolView name="hand.raised.fill" size={21} tintColor={c.accent}/>
                    <Text style={[styles.title, {color: c.text, flex: 1}]}>{t("register.privacyLink")}</Text>
                    <SymbolView name="chevron.right" size={14} tintColor={c.secondaryText}/>
                </Pressable>
                <Pressable accessibilityRole="link" style={styles.link} onPress={() => router.push("/settings/terms")}>
                    <SymbolView name="doc.text.fill" size={21} tintColor={c.accent}/>
                    <Text style={[styles.title, {color: c.text, flex: 1}]}>{t("about.terms")}</Text>
                    <SymbolView name="chevron.right" size={14} tintColor={c.secondaryText}/>
                </Pressable>
            </View>
            <View style={{gap: 6, paddingHorizontal: 8}}>
                <Text accessibilityRole="header" style={[styles.title, {color: c.text}]}>{t("about.rights")}</Text>
                <Text style={{fontSize: 14, lineHeight: 21, color: c.secondaryText}}>{t("about.notice")}</Text>
            </View>
            <View style={[styles.link, {justifyContent: "center", gap: 5}]}>
                <Text style={{color: c.secondaryText}}>Made with</Text>
                <SymbolView name="heart.fill" size={16} tintColor="#FF375F"/>
                <Text style={{color: c.secondaryText}}>in Croatia</Text>
            </View>
        </ScreenScrollView>
    );
}

const styles = StyleSheet.create({
    page: {padding: 18, gap: 18, paddingBottom: 36},
    hero: {alignItems: "center", paddingTop: 28, gap: 6},
    banner: {width: "76%", maxWidth: 310, aspectRatio: 3697 / 722},
    title: {fontSize: 16, fontWeight: "600"},
    link: {flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44},
    card: {paddingVertical: 12, paddingHorizontal: 18, borderRadius: 22, gap: 8},
    versions: {flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 10, paddingVertical: 6,
        paddingTop: 14, marginTop: 6, borderTopWidth: StyleSheet.hairlineWidth},
});
