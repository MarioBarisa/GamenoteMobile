import {useEffect, useRef} from "react";
import {ActivityIndicator, View} from "react-native";
import * as SplashScreen from "expo-splash-screen";
import {Stack} from "expo-router";
import {useTranslation} from "react-i18next";
import {UserGamesProvider} from "@/context/UserGamesContext";
import {GalleryProvider} from "@/context/gallery";
import {RecapProvider} from "@/context/recap";
import {GroupsProvider} from "@/context/GroupsContext";
import {ThemeProvider, useTheme} from "@/context/theme";
import {LocalModeProvider, useLocalMode} from "@/context/localMode";
import {SettingsProvider} from "@/context/settings";
import {TCGMotionProvider} from "@/context/TCGMotion";
import {AuthProvider, useAuth} from "@/context/auth";
import {useGameDetailsOptions, useNavigationTheme} from "@/constants/navigationTheme";
import ErrorBoundary from "@/components/ErrorBoundary";
import "@/utils/i18n";

void SplashScreen.preventAutoHideAsync().catch(() => {});

export const unstable_settings = {anchor: "index"};

const fixedSheet = {
    presentation: "formSheet" as const,
    sheetAllowedDetents: [1],
    sheetExpandsWhenScrolledToEdge: false,
    headerShown: true,
    headerLargeTitle: false,
    headerBackVisible: false,
};

function AppContent() {
    const {phase, loggedIn} = useAuth();
    const {localModeEnabled, activeSource, canEditLibrary, switchingToCloud, changingSource} = useLocalMode();
    // Zadrži lokalni prikaz tijekom provjere sesije.
    const showLocal = switchingToCloud && activeSource === "local" && phase === "starting";
    const isLoading = phase === "starting" && !showLocal;
    const canShowTabs = phase === "ready" || phase === "guest" || showLocal;
    const canEdit = canShowTabs && !switchingToCloud && !changingSource;
    const navTheme = useNavigationTheme();
    const gameOptions = useGameDetailsOptions();
    const {t} = useTranslation();
    const {themeColors} = useTheme();
    const tc = themeColors;
    const splashHidden = useRef(false);

    useEffect(() => {
        if (isLoading || splashHidden.current) return;
        splashHidden.current = true;
        void SplashScreen.hideAsync().catch(() => {});
    }, [isLoading]);

    if (isLoading) {
        return (
            <View style={{flex: 1, backgroundColor: tc.background, justifyContent: 'center', alignItems: 'center'}}>
                <ActivityIndicator size="large" color={tc.accent}/>
            </View>
        );
    }

    return (
        <GroupsProvider>
            <Stack screenOptions={navTheme}>
                <Stack.Screen name="index" options={{headerShown: false}}/>
                <Stack.Protected guard={canShowTabs}>
                    <Stack.Screen name="(tabs)"
                                  options={{
                                      headerShown: false,
                                      title: t("tabs.home"),
                                      animation: localModeEnabled ? "fade" : "default",
                                      animationDuration: localModeEnabled ? 180 : undefined,
                                  }}/>
                </Stack.Protected>
                <Stack.Protected guard={canEdit && canEditLibrary}>
                    <Stack.Screen
                        name="(modals)/modalEditGroups"
                        options={{
                            presentation: 'modal', title: t("screens.editGroupTitle"),
                        }}
                    />
                    <Stack.Screen
                        name="(modals)/addGroupModal"
                        options={{
                            presentation: 'modal', title: t("screens.addGroupTitle"),
                        }}
                    />
                    <Stack.Screen
                        name="(modals)/modalEdit"
                        options={{
                            presentation: 'modal',
                            title: t("screens.editGameTitle"),
                        }}
                    />
                    <Stack.Screen
                        name="(modals)/addGameModal"
                        options={{
                            presentation: 'modal',
                            title: t("screens.addGameTitle"),
                        }}
                    />
                </Stack.Protected>
                <Stack.Protected guard={canEdit}>
                    <Stack.Screen name="game" options={gameOptions}/>
                    <Stack.Screen name="catalog" options={gameOptions}/>
                    <Stack.Screen name="gallery" options={{headerShown: false, contentStyle: {backgroundColor: "#000"}}}/>
                    <Stack.Screen name="(modals)/recap" options={{presentation: "modal", headerShown: false}}/>
                    <Stack.Screen name="settings/appearance" options={{headerShown: true, title: t("settings.more"), headerBackButtonDisplayMode: "minimal"}}/>
                    <Stack.Screen name="settings/about" options={{headerShown: true, title: t("about.title"), headerBackButtonDisplayMode: "minimal"}}/>
                    <Stack.Screen name="settings/privacy" options={{headerShown: true, title: t("register.privacyLink"), headerBackButtonDisplayMode: "minimal"}}/>
                    <Stack.Screen name="settings/terms" options={{headerShown: true, title: t("about.terms"), headerBackButtonDisplayMode: "minimal"}}/>
                    <Stack.Screen name="settings"
                                  options={{
                                      headerShown: true,
                                      title: t("screens.settingsTitle"),
                                      headerBackButtonDisplayMode: "minimal",
                                  }}/>
                </Stack.Protected>
                <Stack.Protected guard={canEdit && !loggedIn && activeSource === "cloud"}>
                    <Stack.Screen
                        name="(modals)/registerModal"
                        options={{
                            presentation: 'modal',
                            headerShown: true,
                            title: t("screens.registerTitle"),
                        }}
                    />
                </Stack.Protected>
                <Stack.Protected guard={canEdit && activeSource === "cloud"}>
                    <Stack.Screen
                        name="(modals)/onboardingModal"
                        options={{
                            presentation: 'modal',
                            headerShown: false,
                        }}
                    />
                </Stack.Protected>
                <Stack.Protected guard={canEdit && localModeEnabled}>
                    <Stack.Screen name="settings/local-mode"
                                  options={{headerShown: true, title: t("screens.localMode.title"), headerBackButtonDisplayMode: "minimal"}}/>
                    <Stack.Screen name="(modals)/localModeOnboarding"
                                  options={{...fixedSheet, title: t("onboarding.localMode.title")}}/>
                </Stack.Protected>
                <Stack.Protected guard={canEdit && loggedIn && activeSource === "cloud"}>
                    <Stack.Screen
                        name="(modals)/manageAccountModal"
                        options={{
                            presentation: 'modal',
                            headerShown: true,
                            title: t("screens.manageAccountTitle"),
                        }}
                    />
                    <Stack.Screen name="(modals)/totpSettingsModal"
                                  options={{...fixedSheet, title: t("mfa.settings")}}/>
                    <Stack.Screen name="(modals)/shareProfileModal"
                                  options={{...fixedSheet, headerShown: false, title: t("libraryShare.title")}}/>
                </Stack.Protected>
                <Stack.Protected guard={!canShowTabs}>
                    <Stack.Screen name="(modals)/mfaSignInModal"
                                  options={{presentation: 'modal', headerShown: true, title: t("mfa.signInTitle"),
                                      gestureEnabled: false, headerBackVisible: false}}/>
                </Stack.Protected>
            </Stack>
        </GroupsProvider>
    );
}

function RootNavigator() {
    return (
        <AuthProvider>
            <LocalModeProvider>
                <UserGamesProvider>
                    <RecapProvider><GalleryProvider><AppContent/></GalleryProvider></RecapProvider>
                </UserGamesProvider>
            </LocalModeProvider>
        </AuthProvider>
    );
}


export default function RootLayout() {
    return (
        <ErrorBoundary>
            <ThemeProvider>
                <SettingsProvider>
                    <TCGMotionProvider>
                        <RootNavigator/>
                    </TCGMotionProvider>
                </SettingsProvider>
            </ThemeProvider>
        </ErrorBoundary>
    );
}
