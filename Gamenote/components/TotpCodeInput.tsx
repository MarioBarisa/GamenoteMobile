import {useState, useRef, useEffect, type ComponentRef, type Ref} from "react";
import {ClipboardPasteButton, isPasteButtonAvailable} from "expo-clipboard";
import {StyleSheet, TextInput, View} from "react-native";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";
import {editedTotpCode, normalizeTotpCode} from "@/utils/totpCode";

export default function TotpCodeInput({value, onChange, invalid, disabled, autoFocus, fieldRef, onFocusChange}: {
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
    invalid?: boolean;
    autoFocus?: boolean;
    fieldRef?: Ref<ComponentRef<typeof View>>;
    onFocusChange?: (focused: boolean) => void;
}) {
    const {t} = useTranslation();
    const {themeColors} = useTheme();
    const [focused, setFocused] = useState(false);
    const input = useRef<ComponentRef<typeof TextInput>>(null);
    const selection = useRef({start: 0, end: 0});
    useEffect(() => {
        if (invalid && !disabled) input.current?.focus();
    }, [invalid, disabled]);
    const updateFocus = (nextFocus: boolean) => {
        setFocused(nextFocus);
        onFocusChange?.(nextFocus);
    };

    return (
        <View ref={fieldRef} collapsable={false} style={styles.row}>
            <View style={styles.field}>
                <TextInput ref={input}
                    onSelectionChange={e => {selection.current = e.nativeEvent.selection;}}
                    accessibilityLabel={t("mfa.code")}
                    accessibilityHint={t("mfa.codeHint")}
                    style={[styles.input, {backgroundColor: themeColors.background, color: themeColors.text,
                        borderColor: invalid ? themeColors.destructive : focused ? themeColors.accent : themeColors.secondaryText}]}
                    textContentType="oneTimeCode"
                    autoComplete="one-time-code"
                    keyboardType="number-pad"
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    contextMenuHidden={false}
                    selectTextOnFocus
                    autoFocus={autoFocus}
                    editable={!disabled}
                    value={value}
                    onChangeText={text => onChange(editedTotpCode(value, text, selection.current.start, selection.current.end))}
                    onFocus={() => updateFocus(true)}
                    onBlur={() => updateFocus(false)}
                />
            </View>
            {isPasteButtonAvailable && (
                <ClipboardPasteButton
                    accessibilityLabel={t("mfa.pasteCode")}
                    acceptedContentTypes={["plain-text"]}
                    displayMode="iconOnly"
                    style={styles.paste}
                    pointerEvents={disabled ? "none" : "auto"}
                    accessibilityState={{disabled: Boolean(disabled)}}
                    onPress={data => {
                        if (disabled || data.type !== "text") return;
                        const pasted = normalizeTotpCode(data.text);
                        if (pasted) onChange(pasted);
                    }}
                />
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    row: {alignSelf: "center", width: "100%", maxWidth: 372, flexDirection: "row", alignItems: "center", gap: 8},
    field: {flex: 1},
    paste: {width: 44, height: 44},
    input: {minHeight: 52, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, fontSize: 23,
        letterSpacing: 4, fontVariant: ["tabular-nums"], textAlign: "center"},
});
