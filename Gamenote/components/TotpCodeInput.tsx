import {useState, type ComponentRef, type Ref} from "react";
import {ClipboardPasteButton, isPasteButtonAvailable} from "expo-clipboard";
import {StyleSheet, TextInput, View} from "react-native";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";
import {normalizeTotpCode} from "@/utils/totpCode";

export default function TotpCodeInput({value, onChange, disabled, autoFocus, fieldRef, inputRef, onFocusChange, error = false}: {
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
    autoFocus?: boolean;
    fieldRef?: Ref<ComponentRef<typeof View>>;
    inputRef?: Ref<ComponentRef<typeof TextInput>>;
    onFocusChange?: (focused: boolean) => void;
    error?: boolean;
}) {
    const {t} = useTranslation();
    const {themeColors} = useTheme();
    const [focused, setFocused] = useState(false);
    const updateFocus = (nextFocus: boolean) => {
        setFocused(nextFocus);
        onFocusChange?.(nextFocus);
    };
    const borderColor = error ? themeColors.destructive : focused ? themeColors.accent : themeColors.secondaryText;

    return <View ref={fieldRef} collapsable={false} style={styles.row}>
        <TextInput ref={inputRef} accessibilityLabel={t("mfa.code")} accessibilityHint={t("mfa.codeHint")}
                   accessibilityState={{disabled: Boolean(disabled)}}
                   style={[styles.input, {color: themeColors.text, backgroundColor: themeColors.background, borderColor}]}
                   textContentType="oneTimeCode" autoComplete="one-time-code" keyboardType="number-pad"
                   autoCapitalize="none" autoCorrect={false} spellCheck={false} contextMenuHidden={false}
                   selectTextOnFocus autoFocus={autoFocus} editable={!disabled} value={value}
                   onChangeText={text => onChange(normalizeTotpCode(text))}
                   onFocus={() => updateFocus(true)} onBlur={() => updateFocus(false)}
                   placeholder={t("mfa.codePlaceholder")} placeholderTextColor={themeColors.secondaryText}/>
        {isPasteButtonAvailable && <ClipboardPasteButton accessibilityLabel={t("mfa.pasteCode")}
            acceptedContentTypes={["plain-text"]} displayMode="iconOnly" style={styles.paste}
            pointerEvents={disabled ? "none" : "auto"} accessibilityState={{disabled: Boolean(disabled)}}
            onPress={data => {
                if (disabled || data.type !== "text") return;
                const pasted = normalizeTotpCode(data.text);
                if (pasted) onChange(pasted);
            }}/>}
    </View>;
}

const styles = StyleSheet.create({
    row: {alignSelf: "center", width: "100%", maxWidth: 372, flexDirection: "row", alignItems: "center", gap: 8},
    input: {flex: 1, minHeight: 52, borderWidth: 1, borderRadius: 10, paddingHorizontal: 16,
        fontSize: 24, fontVariant: ["tabular-nums"], letterSpacing: 8, textAlign: "center"},
    paste: {width: 44, height: 44},
});
