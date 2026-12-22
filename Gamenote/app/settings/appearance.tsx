import {StyleSheet, Switch, Text, View} from "react-native";
import {useTranslation} from "react-i18next";
import {useSettings} from "@/context/settings";
import {useTheme} from "@/context/theme";
import {screenContent} from "@/constants/layout";
import {ScreenScrollView} from "@/components/ScreenViewport";

export default function Appearance() {
    const {t} = useTranslation();
    const {theme, preference, setPreference, themeColors: c} = useTheme();
    const {display, setDisplayOption, compactCards, setCompactCards, tcgMode, setTCGMode} = useSettings();

    function option(key: string, value: boolean, change: (enabled: boolean) => void, description?: string) {
        const label = t("settings." + key);
        return (
            <View style={styles.row}>
                <View style={{flex: 1, gap: 3}}>
                    <Text style={{fontWeight: "500", fontSize: 16, color: c.text}}>{label}</Text>
                    {description && <Text style={{color: c.secondaryText, fontSize: 13}}>{t("settings." + description)}</Text>}
                </View>
                <Switch accessibilityLabel={label} value={value} onValueChange={change} trackColor={{true: c.accent}}/>
            </View>
        );
    }

    return (
        <ScreenScrollView backgroundColor={c.background} contentContainerStyle={[screenContent.form, styles.page]}>
            <View style={[styles.card, {backgroundColor: c.card}]}>
                {option("iosDefault", preference === "system", on => setPreference(on ? "system" : theme), "iosDefaultDesc")}
                {option("compactCards", compactCards, setCompactCards, "compactCardsDesc")}
                {option("showGroupSearch", display.showGroupSearch, on => setDisplayOption("showGroupSearch", on))}
                {option("tcgFoil", tcgMode, setTCGMode, "tcgFoilDesc")}
            </View>
            <View style={[styles.card, {backgroundColor: c.card}]}>
                <Text accessibilityRole="header" style={{color: c.secondaryText, fontSize: 14}}>{t("gameDetails.detailsSection")}</Text>
                {option("collapseDetails", display.collapseDetails, on => setDisplayOption("collapseDetails", on))}
                {option("genreText", display.genreText, on => setDisplayOption("genreText", on))}
            </View>
        </ScreenScrollView>
    );
}

const styles = StyleSheet.create({
    page: {padding: 16, gap: 20},
    card: {borderRadius: 22, padding: 16, gap: 14},
    row: {minHeight: 44, flexDirection: "row", alignItems: "center", gap: 12},
});
