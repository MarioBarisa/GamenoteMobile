import {InputAccessoryView, Keyboard, Pressable, StyleSheet, Text} from "react-native";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";

export default function NumericInputAccessory() {
    const {t} = useTranslation();
    const {themeColors} = useTheme();
    return <InputAccessoryView nativeID="game-numeric-done" backgroundColor={themeColors.card}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("form.done")} onPress={Keyboard.dismiss}
                   style={[styles.button, {borderColor: themeColors.secondaryText}]}>
            <Text style={{color: themeColors.accent, fontWeight: "700"}}>{t("form.done")}</Text>
        </Pressable>
    </InputAccessoryView>;
}

const styles = StyleSheet.create({
    button: {alignSelf: "flex-end", minWidth: 44, minHeight: 44, paddingHorizontal: 16,
        alignItems: "center", justifyContent: "center"},
});
