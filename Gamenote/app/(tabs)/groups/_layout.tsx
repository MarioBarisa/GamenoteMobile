import {router, Stack} from "expo-router";
import {useGameDetailsOptions, useNavigationTheme} from "@/constants/navigationTheme";
import {Pressable} from "react-native";
import {SymbolView} from "expo-symbols";
import {useGamePresentation} from "@/context/localMode";
import {useTheme} from "@/context/theme";
import {colors} from "@/constants/theme";
import {useTranslation} from "react-i18next";

// noinspection JSUnusedGlobalSymbols
export default function GroupsLayout() {
    const navTheme = useNavigationTheme();
    const gameOptions = useGameDetailsOptions();
    const {canEditLibrary} = useGamePresentation();
    const {theme} = useTheme();
    const t = colors[theme];
    const {t: tr} = useTranslation();
    return (
        <Stack screenOptions={navTheme}>
            <Stack.Screen
                name="index"
                options={{
                    title: tr("groups.title"),
                    headerRight: canEditLibrary ? () => (
                        <Pressable accessibilityLabel={tr("groups.addA11y")} onPress={() => router.push("/(modals)/addGroupModal")} hitSlop={10}>
                            <SymbolView
                                name={"rectangle.stack.badge.plus"}

                                style={{width: 32, height: 30}}
                                tintColor={t.text}
                            />
                        </Pressable>
                    ) : undefined,
                }}
            />
            <Stack.Screen
                name="group-detail"
                options={{}}
            />
            <Stack.Screen
                name="details"
                options={gameOptions}
            />
        </Stack>
    );
}
