import {useTheme} from "@/context/theme";

export function useNavigationTheme() {

    const {themeColors} = useTheme();
    const t = themeColors;

    return {
        headerLargeTitle: true,
        headerTransparent: true,
       // headerBlurEffect: "systemUltraThinMaterial", // loš pre-iOS26 look
        headerStyle: { backgroundColor: "transparent" },
        headerLargeStyle: { backgroundColor: "transparent" },
        headerTitleStyle: { color: t.text },
        headerLargeTitleStyle: { color: t.text },
        headerTintColor: t.accent,
        headerShadowVisible: false,
        contentStyle: { backgroundColor: t.background },
    };

}

export function useGameDetailsOptions() {
    const {theme, themeColors} = useTheme();
    return {
        headerLargeTitleEnabled: false,
        headerTitle: "",
        headerUserInterfaceStyle: theme,
        headerTintColor: themeColors.text,
    };
}
