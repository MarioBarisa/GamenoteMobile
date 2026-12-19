import {useEffect, useRef, useState} from "react";
import {AccessibilityInfo, Alert} from "react-native";
import {setStringAsync} from "expo-clipboard";
import * as Haptics from "expo-haptics";
import {useTranslation} from "react-i18next";
import {useSettings} from "@/context/settings";

export function useCopy() {
    const {t} = useTranslation();
    const {vibrationsEnabled} = useSettings();
    const [copied, setCopied] = useState("");
    const revision = useRef(0);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => {
        revision.current++;
        clearTimeout(timer.current);
    }, []);

    async function copy(key: string, value: string) {
        const attempt = ++revision.current;
        const success = await setStringAsync(value).catch(() => false);
        if (attempt !== revision.current) return;
        clearTimeout(timer.current);
        setCopied(success ? key : "");
        if (!success) return Alert.alert(t("mfa.copyError"));
        AccessibilityInfo.announceForAccessibility(t("mfa.copied"));
        if (vibrationsEnabled) void Haptics.selectionAsync().catch(() => {});
        timer.current = setTimeout(() => setCopied(""), 1500);
    }
    return {copied, copy};
}
