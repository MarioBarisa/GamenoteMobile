import {useCallback} from "react";
import * as Haptics from "expo-haptics";
import {useSettings} from "@/context/settings";

export function useImpact() {
    const {vibrationsEnabled} = useSettings();
    return useCallback((strength: "light" | "medium" | "soft" | "selection") => {
        if (!vibrationsEnabled) return;
        if (strength === "selection") {
            void Haptics.selectionAsync().catch(() => {});
            return;
        }
        const styles = Haptics.ImpactFeedbackStyle;
        const style = strength === "soft" ? styles.Soft : strength === "light" ? styles.Light : styles.Medium;
        void Haptics.impactAsync(style).catch(() => {});
    }, [vibrationsEnabled]);
}
