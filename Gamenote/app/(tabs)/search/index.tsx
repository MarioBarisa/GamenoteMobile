import {useLocalMode} from "@/context/localMode";
import {ScreenFlatList} from "@/components/ScreenViewport";
import {screenContent} from "@/constants/layout";
import {searchIgdbGames} from "@/services/igdbApi";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useFocusEffect} from "expo-router/react-navigation";
import {Image} from "expo-image";
import {Alert, Linking, Pressable, StyleSheet, Text, TouchableOpacity, View} from "react-native";
import {Stack, useIsFocused, useRouter} from "expo-router";
import {useTheme} from "@/context/theme";
import {useSettings} from "@/context/settings";
import {colors} from "@/constants/theme";
import GameLibraryList from "@/components/GameLibraryList";
import * as Haptics from "expo-haptics";
import {useUserGames} from "@/hooks/useUserGames";
import {useAuth} from "@/context/auth";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import {searchGames} from "@/services/gamesApi";
import type {SearchBarCommands} from "react-native-screens";
import {useRecentSearches} from "@/hooks/useRecentSearches";
import {gameMatchesTitle, groupGamesByCatalog, normalizeGameTitle, sortGames} from "@/utils/gameLibrary";
import type {Game} from "@/common/Game";
import OwnedGameChooser from "@/components/OwnedGameChooser";

function CatalogRow({game, local, dark, colors: c, platforms, onPress}: {
    game: any; local: boolean; dark: boolean; colors: typeof colors.light; platforms: string[]; onPress: () => void;
}) {
    const {t} = useTranslation();
    const score = local ? game.igdb_rating : game.metacritic;
    return <Pressable accessibilityRole="button" accessibilityLabel={game.name} onPress={onPress} style={({pressed}) => [{opacity: pressed ? 0.8 : 1}]}>
        <View style={[styles.catalogCard, {borderColor: dark ? "#2C2C2E" : "#E5E5EA", backgroundColor: c.card}]}>
            {game.background_image ? <Image source={{uri: game.background_image}} style={styles.catalogImage}
                contentFit="cover" cachePolicy={local ? "memory" : "memory-disk"} transition={{duration: 200, effect: "cross-dissolve"}}/> : <View style={[styles.catalogImage, styles.noImage, {backgroundColor: c.background}]}>
                <Text style={{color: c.secondaryText, fontSize: 11}}>{t("common.noImage")}</Text>
            </View>}
            <View style={{flex: 1, padding: 10, justifyContent: "center"}}>
                <Text style={{color: c.text, fontSize: 16, fontWeight: "700"}} numberOfLines={2}>{game.name}</Text>
                {platforms.length > 0 && <View style={{flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2}}>
                    <SymbolView name="checkmark.circle.fill" style={{width: 14, height: 14}} tintColor="#4cd964"/>
                    <Text style={{color: "#4cd964", fontSize: 12, fontWeight: "600", flex: 1}} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                        {t("search.collectionPlatforms", {platforms: platforms.join(" · ")})}
                    </Text>
                </View>}
                <View style={{flexDirection: "row", gap: 8, marginTop: 4}}>
                    {game.released ? <Text style={{color: c.secondaryText, fontSize: 12}}>{game.released.split("-")[0]}</Text> : null}
                    {score != null ? <View style={{backgroundColor: score >= 90 ? "#00CE7A" : score >= 75 ? "#66CC33" : score >= 50 ? "#FFCC33" : "#FF0000",
                        paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4}}>
                        <Text style={{color: "#fff", fontSize: 11, fontWeight: "700"}}>{local ? `${t("screens.localMode.igdb")} ${score}` : score}</Text>
                    </View> : null}
                </View>
            </View>
        </View>
    </Pressable>;
}

export default function SearchIndex() {
    const focused = useIsFocused();
    const [search, setSearch] = useState("");
    const [userGamenotesOnly, setUserGamenotesOnly] = useState(true);
    const [catalog, setCatalog] = useState<{key: string; attempt: number; results: any[]; failed: boolean} | null>(null);
    const [retryAttempt, setRetryAttempt] = useState(0);
    const [ownedChoices, setOwnedChoices] = useState<Game[] | null>(null);
    const {games, deleteGame, refresh, isLoading, error} = useUserGames();
    const {loggedIn, user} = useAuth();
    const {activeSource, igdbConfigured, resetRevision} = useLocalMode();
    const local = activeSource === "local";
    const searchBarRef = useRef<SearchBarCommands | null>(null);
    const submittedSearch = useRef<{key: string; attempt: number; query: string} | null>(null);
    const recent = useRecentSearches(`${activeSource}:${user?.id ?? "guest"}:${local ? "igdb" : "rawg"}:${local ? resetRevision : 0}`);
    const saveRecent = recent.save;
    const router = useRouter();
    const {t: tr, i18n} = useTranslation();
    const {theme} = useTheme();
    const t = colors[theme];
    const {compactCards} = useSettings();
    const missingCredentials = local && igdbConfigured !== true;
    const showMyGamesOnly = !loggedIn && !local ? true : userGamenotesOnly;

    useFocusEffect(useCallback(() => {
        if (local) void refresh();
    }, [local, refresh]));
    const onDelete = useCallback((id: string) => deleteGame(id), [deleteGame]);
    const onRefresh = useCallback(async () => {
        setRetryAttempt(0);
        await refresh();
    }, [refresh]);

    const sortedGames = useMemo(() => showMyGamesOnly ? sortGames(games, "playtime_desc", i18n.language) : [], [games, showMyGamesOnly, i18n.language]);
    const filteredGames = useMemo(() => {
        const query = normalizeGameTitle(search);
        if (!query) return sortedGames;
        return sortedGames.filter(game => gameMatchesTitle(game, query));
    }, [sortedGames, search]);
    const libraryIndex = useMemo(() => groupGamesByCatalog(games, activeSource), [games, activeSource]);

    const hasQuery = Boolean(search.trim());
    const catalogKey = hasQuery && !showMyGamesOnly && !missingCredentials
        ? `${activeSource}:${user?.id ?? "guest"}:${local ? resetRevision : 0}:${search.trim()}` : null;
    const visibleCatalog = catalog?.key === catalogKey && catalog.attempt === retryAttempt ? catalog : null;
    const visibleRawgResults = visibleCatalog?.results ?? [];
    const visibleIsSearching = catalogKey !== null && visibleCatalog === null;
    const hasSuccessfulSearch = visibleCatalog?.failed === false;

    useEffect(() => {
        if (!focused || !catalogKey || hasSuccessfulSearch) return;
        if (submittedSearch.current && submittedSearch.current.key !== catalogKey) submittedSearch.current = null;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const data = local ? await searchIgdbGames(search, controller.signal) : await searchGames(search, 1, controller.signal);
                if (!controller.signal.aborted) {
                    const results = data.results ?? [];
                    const submitted = submittedSearch.current;
                    if (submitted?.key === catalogKey && submitted.attempt === retryAttempt && submitted.query === search) {
                        if (results.length > 0) saveRecent(submitted.query);
                        submittedSearch.current = null;
                    }
                    setCatalog({key: catalogKey, attempt: retryAttempt, results, failed: false});
                }
            } catch {
                if (!controller.signal.aborted) setCatalog({key: catalogKey, attempt: retryAttempt, results: [], failed: true});
            }
        }, 400);
        return () => { controller.abort(); clearTimeout(timer); };
    }, [focused, catalogKey, search, local, hasSuccessfulSearch, retryAttempt, saveRecent]);

    const changeSearch = useCallback((value: string) => {
        submittedSearch.current = null;
        setSearch(value);
        setRetryAttempt(0);
    }, []);
    const retrySearch = useCallback(() => {
        if (visibleIsSearching) return;
        if (submittedSearch.current) {
            submittedSearch.current = {...submittedSearch.current, attempt: retryAttempt + 1};
        }
        setRetryAttempt(attempt => attempt + 1);
    }, [retryAttempt, visibleIsSearching]);
    const openRecord = useCallback((record: Game) => {
        router.push({pathname: "/(tabs)/search/details", params: {game: JSON.stringify(record)}});
    }, [router]);
    const openCatalogGame = useCallback((rawg: any) => {
        if (search.trim() && hasSuccessfulSearch && visibleRawgResults.length > 0) saveRecent(search);
        const matches = libraryIndex.get(String(rawg.id)) ?? [];
        if (matches.length > 1) {
            setOwnedChoices(matches);
            return;
        }
        if (matches.length === 1) {
            openRecord(matches[0]);
            return;
        }
        router.push({pathname: "/search/rawg-details", params: {game: JSON.stringify(rawg)}});
    }, [hasSuccessfulSearch, libraryIndex, openRecord, saveRecent, router, search, visibleRawgResults.length]);

    const clearSearch = useCallback(() => {
        changeSearch("");
        searchBarRef.current?.clearText();
    }, [changeSearch]);
    const searchBarText = (mine: boolean) => mine ? tr("search.placeholderMyGames") : tr(local ? "screens.localMode.igdbSearchPlaceholder" : "search.placeholderDB");

    const recentSearches = !showMyGamesOnly && !search.trim() && !missingCredentials && recent.items.length > 0 ? <View style={styles.recent}>
        <View style={styles.recentHeader}>
            <Text style={{color: t.secondaryText, fontWeight: "700"}}>{tr("search.recent")}</Text>
            <Pressable accessibilityRole="button" onPress={recent.clear} style={styles.recentAction}>
                <Text style={{color: t.accent, fontSize: 13}}>{tr("search.clearRecent")}</Text>
            </Pressable>
        </View>
        {recent.items.map(query => <View key={query} style={styles.recentRow}>
            <Pressable accessibilityRole="button" style={styles.recentQuery} onPress={() => {
                changeSearch(query);
                searchBarRef.current?.setText(query);
                searchBarRef.current?.focus();
            }}>
                <SymbolView name="clock.arrow.circlepath" style={{width: 18, height: 18}} tintColor={t.secondaryText}/>
                <Text style={{color: t.text, flex: 1}} numberOfLines={1}>{query}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={tr("search.removeRecent", {query})} onPress={() => recent.remove(query)}
                       style={styles.recentRemove}><SymbolView name="xmark" style={{width: 16, height: 16}} tintColor={t.secondaryText}/></Pressable>
        </View>)}
    </View> : null;

    return (
        <>
            <Stack.Screen options={{
                title: tr("search.title"),
                headerRight: () => <TouchableOpacity accessibilityLabel={tr("search.filterA11y")} accessibilityHint={tr("search.searchHint")}
                    accessibilityState={{selected: showMyGamesOnly}} onPress={async () => {
                        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        if (!loggedIn && !local) {
                            Alert.alert(tr("search.loginRequired"));
                            return;
                        }
                        setCatalog(null);
                        setRetryAttempt(0);
                        setUserGamenotesOnly(previous => !previous);
                    }} onLongPress={async () => {
                        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                        Alert.alert(tr("search.filterTitle"), tr("search.filterMessage"));
                    }} style={{justifyContent: "center", alignItems: "center", minWidth: 44, minHeight: 44}}>
                    <SymbolView key={showMyGamesOnly ? "bookmark.fill" : "bookmark"} name={showMyGamesOnly ? "bookmark.fill" : "bookmark"}
                                style={{width: 36, height: 30}} tintColor={t.text}/>
                </TouchableOpacity>,
                headerSearchBarOptions: {
                    ref: searchBarRef,
                    hideNavigationBar: false,
                    placeholder: searchBarText(showMyGamesOnly),
                    onChangeText: event => changeSearch(event.nativeEvent.text),
                    onSearchButtonPress: () => {
                        if (hasSuccessfulSearch && visibleRawgResults.length > 0) {
                            saveRecent(search);
                            submittedSearch.current = null;
                        } else if (catalogKey) {
                            submittedSearch.current = {key: catalogKey, attempt: retryAttempt, query: search};
                        }
                    },
                },
            }}/>
            {showMyGamesOnly ? <GameLibraryList tab="search" compact={compactCards} games={filteredGames} onDelete={onDelete}
                showSkeleton={isLoading && games.length === 0} error={error} onRetry={onRefresh}
                emptyTitle={tr(search.trim() ? "library.noResultsTitle" : "library.emptyTitle")}
                emptyMessage={tr(search.trim() ? "library.noSearchResults" : "library.emptyMessage")}
                onResetFilters={search.trim() ? clearSearch : undefined}/> : <ScreenFlatList
                backgroundColor={t.background} contentContainerStyle={[screenContent.detail, {padding: 16}]} key="catalog"
                data={missingCredentials ? [] : visibleRawgResults} keyExtractor={rawg => String(rawg.id)}
                keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
                ListHeaderComponent={missingCredentials ? <View style={{alignItems: "center", paddingVertical: 36, gap: 8}}>
                    <Text style={{color: t.secondaryText, textAlign: "center"}}>{tr("screens.localMode.searchCredentialsHint")}</Text>
                    <Pressable accessibilityRole="button" style={{minHeight: 44, justifyContent: "center"}}
                               onPress={() => router.push("/(modals)/localModeOnboarding")}>
                        <Text style={{color: t.accent, fontWeight: "600"}}>{tr("screens.localMode.addCredentials")}</Text>
                    </Pressable>
                </View> : <>
                    {recentSearches}
                    {!visibleIsSearching && !hasQuery && visibleRawgResults.length === 0 && !recentSearches && <Pressable
                        accessibilityRole="button" onPress={() => searchBarRef.current?.focus()}
                        style={{alignItems: "center", justifyContent: "center", paddingVertical: 48, gap: 8, minHeight: 44}}>
                        <SymbolView name="magnifyingglass" style={{width: 32, height: 32}} tintColor={t.secondaryText}/>
                        <Text style={{color: t.secondaryText, fontSize: 15, textAlign: "center"}}>
                            {tr(local ? "screens.localMode.igdbSearchPrompt" : "search.rawgPrompt")}
                        </Text>
                    </Pressable>}
                    {visibleIsSearching && <Text style={{color: t.secondaryText, textAlign: "center", padding: 16}}>{tr("search.rawgSearching")}</Text>}
                    {!visibleIsSearching && hasQuery && visibleCatalog?.failed && <View style={styles.searchMessage}>
                        <Text accessibilityRole="alert" style={{color: t.destructive, textAlign: "center"}}>{tr("search.error")}</Text>
                        <Pressable accessibilityRole="button" onPress={retrySearch} style={styles.retryButton}>
                            <SymbolView name="arrow.clockwise" style={{width: 18, height: 18}} tintColor={t.accent}/>
                            <Text style={{color: t.accent, fontWeight: "700"}}>{tr("search.retry")}</Text>
                        </Pressable>
                    </View>}
                    {!visibleIsSearching && hasQuery && hasSuccessfulSearch && visibleRawgResults.length === 0 && <Text style={{color: t.secondaryText, textAlign: "center", padding: 16}}>
                        {tr("search.rawgNoResults")}
                    </Text>}
                    {visibleRawgResults.length > 0 && <Pressable onPress={() => Linking.openURL(local ? "https://www.igdb.com" : "https://rawg.io")}
                        style={{marginBottom: 8, alignSelf: "flex-start", minHeight: 44, justifyContent: "center"}}>
                        <Text style={{color: t.secondaryText, fontSize: 13, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.5}}>
                            {tr(local ? "screens.localMode.igdb" : "search.rawgSectionTitle")}
                        </Text>
                    </Pressable>}
                </>}
                renderItem={({item: rawg}) => {
                    const platforms = [...new Set((libraryIndex.get(String(rawg.id)) ?? []).map(game => game.platform).filter((platform): platform is string => Boolean(platform)))];
                    return <CatalogRow game={rawg} local={local} dark={theme === "dark"} colors={t} platforms={platforms}
                                       onPress={() => openCatalogGame(rawg)}/>;
                }}
            />}
            {ownedChoices && <OwnedGameChooser games={ownedChoices} onClose={() => setOwnedChoices(null)} onSelect={record => {
                setOwnedChoices(null);
                openRecord(record);
            }}/>}
        </>
    );
}

const styles = StyleSheet.create({
    catalogCard: {flexDirection: "row", borderRadius: 10, overflow: "hidden", marginBottom: 12, borderWidth: StyleSheet.hairlineWidth,
        shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: {width: 0, height: 3}, elevation: 2},
    catalogImage: {width: 100, minHeight: 100 * 9 / 16, alignSelf: "stretch"},
    noImage: {justifyContent: "center", alignItems: "center"},
    recent: {marginBottom: 12, gap: 4},
    recentHeader: {flexDirection: "row", alignItems: "center", justifyContent: "space-between"},
    recentAction: {minHeight: 44, justifyContent: "center", paddingHorizontal: 8},
    recentRow: {flexDirection: "row", alignItems: "center", minHeight: 44},
    recentQuery: {flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44},
    recentRemove: {width: 44, height: 44, alignItems: "center", justifyContent: "center"},
    searchMessage: {alignItems: "center", padding: 16, gap: 8},
    retryButton: {minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12},
});
