import {SafeAreaView} from "react-native-screens/experimental";
import SortMenu from "@/components/SortMenu";
import GroupShareButton from "@/components/GroupShareButton";
import {normalizeTitle, sortedGames, sortKeys, type SortKey} from "@/utils/library";
import {useGamePresentation} from "@/context/localMode";
import {useSettings} from "@/context/settings";
import {ScreenViewport} from "@/components/ScreenViewport";
import {useLocalSearchParams, Stack, Link, useRouter} from "expo-router";
import {useTheme} from "@/context/theme";
import {useGroups} from "@/context/GroupsContext";
import GameLibraryList from "@/components/GameLibraryList";
import {ActivityIndicator, LayoutAnimation, Text, TextInput, View, StyleSheet, Pressable} from "react-native";
import {useUserGames} from "@/hooks/useUserGames";
import {useCallback, useLayoutEffect, useMemo, useState} from "react";
import {useReducedMotion} from "react-native-reanimated";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";

const SEARCH_HEIGHT = 44;
const SEARCH_MARGIN = 8;

export default function GroupDetail(){
    const { t: tr, i18n } = useTranslation();
    const { id } = useLocalSearchParams<{ id: string }>();
    const {theme, themeColors: t} = useTheme();
    const {canEditLibrary} = useGamePresentation();
    const {compactCards, display: {showGroupSearch}} = useSettings();
    const reducedMotion = useReducedMotion();
    const {groups, getGamesInGroup, error: groupError, isLoading: loadingGroups, refreshGroups} = useGroups();
    const router = useRouter();
    const {games: allGames, isLoading, error, refresh, deleteGame} = useUserGames();
    const gamesMap = useMemo(() => new Map(allGames.map(g => [g.db_id ?? g.game_id, g])), [allGames]);

    const [sort, setSort] = useState<SortKey | "original">("original");
    const [search, setSearch] = useState("");
    const [availableHeight, setAvailableHeight] = useState(0);
    const [grid, setGrid] = useState({columns: 1, top: 0, height: 0, withSearch: false});
    const group = groups.find(entry => entry.id === id);
    const summary = useMemo(() => {
        const games = [];
        let completed = 0;
        let ratingSum = 0;
        let ratingCount = 0;
        let totalPlaytime = 0;
        for (const gameId of getGamesInGroup(id)) {
            const game = gamesMap.get(gameId);
            if (!game) continue;
            games.push(game);
            if (game.status === "completed") completed++;
            if (typeof game.rating === "number") {
                ratingSum += game.rating;
                ratingCount++;
            }
            totalPlaytime += game.play_time ?? 0;
        }
        return {games, completed, totalPlaytime, avgRating: ratingCount ? ratingSum / ratingCount : null};
    }, [getGamesInGroup, gamesMap, id]);
    const {games, completed, avgRating, totalPlaytime} = summary;
    const percent = games.length ? Math.round(completed / games.length * 100) : 0;
    const ordered = useMemo(() => {
        const list = sort === "original" ? games : sortedGames(games, sort, i18n.language);
        return list.map(game => ({game, title: normalizeTitle(game.title)}));
    }, [games, sort, i18n.language]);
    // Dovoljno je vidjeti početak posljednjeg reda.
    const rows = Math.ceil(games.length / grid.columns);
    const lastRowTop = grid.top + (rows - 1) * grid.height - (grid.withSearch ? SEARCH_HEIGHT + SEARCH_MARGIN : 0);
    const overflow = rows > 1 && grid.height > 0 && availableHeight > 0 && lastRowTop + 44 > availableHeight;
    const shouldShowSearch = showGroupSearch && games.length > 0 && (search.length > 0 || overflow);
    const [showSearch, setShowSearch] = useState(false);
    useLayoutEffect(() => {
        if (showSearch === shouldShowSearch && (showGroupSearch || !search)) return;
        // Pričekaj završetak mjerenja prije animacije.
        const frame = requestAnimationFrame(() => {
            if (!showGroupSearch) setSearch("");
            if (!reducedMotion) {
                LayoutAnimation.configureNext(LayoutAnimation.create(220, "easeInEaseOut", "opacity"));
            }
            setShowSearch(shouldShowSearch);
        });
        return () => cancelAnimationFrame(frame);
    }, [showGroupSearch, search, shouldShowSearch, showSearch, reducedMotion]);

    const measureGrid = useCallback((layout: {columns: number; top: number; height: number}) => {
        setGrid({...layout, withSearch: showSearch});
    }, [showSearch]);
    const query = showGroupSearch ? normalizeTitle(search) : "";
    const visible = useMemo(() => ordered.filter(item => item.title.includes(query)).map(item => item.game), [ordered, query]);
    const retry = <Pressable accessibilityRole="button" style={{padding: 16}} onPress={() => {
        void refreshGroups();
        void refresh();
    }}>
        <Text style={{color: t.text}}>{tr(group ? "ui.stale" : groupError ?? "groups.loadError")}</Text>
        <Text style={{color: t.accent}}>{tr("ui.retry")}</Text>
    </Pressable>;
    if (!group) {
        return <ScreenViewport backgroundColor={t.background} style={{justifyContent: "center", alignItems: "center"}}>
            {loadingGroups ? <ActivityIndicator/> : groupError ? retry :
                <Text style={{color: t.text}}>{tr("groups.notFound")}</Text>}
        </ScreenViewport>;
    }

    return (
        <>
            <Stack.Screen
                options={{
                    title: group.name,
                    headerBackTitle: tr("common.back"),
                    headerRight: () => (
                        <View style={styles.headerActions}>
                            <GroupShareButton group={group}/>
                            {canEditLibrary && <Link
                                href={{
                                    pathname: "/(modals)/modalEditGroups",
                                    params: {group: JSON.stringify(group)},
                                }}
                                asChild
                            >
                                <Pressable accessibilityLabel={tr("groups.editA11y")} hitSlop={10}>
                                    <SymbolView
                                        name="square.and.pencil"
                                        style={{width: 32, height: 32, justifyContent: 'center'}}
                                        tintColor={t.text}
                                    />
                                </Pressable>
                            </Link>}
                        </View>
                    ),
                }}
            />
            <GameLibraryList
                tab="groups"
                compact={compactCards}
                onDelete={deleteGame}
                keyboardDismissMode="interactive"
                keyboardShouldPersistTaps="handled"
                games={visible}
                onGridLayout={measureGrid}
                empty={isLoading || loadingGroups ? <ActivityIndicator color={t.accent}/> : error || groupError ? undefined : games.length ? <Pressable style={{alignItems: "center", padding: 14}} accessibilityRole="button"
                    onPress={() => setSearch("")}>
                    <Text style={{color: t.secondaryText}}>{tr("search.rawgNoResults")}</Text>
                    <Text style={{color: t.accent}}>{tr("ui.reset")}</Text>
                </Pressable> : canEditLibrary ? <Pressable style={{padding: 18}} accessibilityRole="button" onPress={() =>
                    router.push({pathname: "/(modals)/modalEditGroups", params: {group: JSON.stringify(group)}})}>
                    <Text style={{color: t.accent}}>{tr("ui.pick")}</Text>
                </Pressable> : undefined}
                ListHeaderComponent={
                    <>
                        {(groupError || error) && retry}
                        {showSearch && <View style={{flexDirection: "row", alignItems: "center", gap: 8,
                            marginHorizontal: 12, marginTop: SEARCH_MARGIN, height: SEARCH_HEIGHT, paddingHorizontal: 12, borderRadius: 22,
                            backgroundColor: theme === "dark" ? "#2C2C2E" : t.card}}>
                            <SymbolView name="magnifyingglass" size={18} tintColor={t.secondaryText}/>
                            <TextInput value={search} onChangeText={setSearch} autoCorrect={false} returnKeyType="search"
                                clearButtonMode="while-editing" keyboardAppearance={theme}
                                accessibilityLabel={tr("search.placeholderMyGames")} placeholder={tr("search.placeholderMyGames")}
                                placeholderTextColor={t.secondaryText} selectionColor={t.accent}
                                style={{flex: 1, height: SEARCH_HEIGHT, fontSize: 17, color: t.text}}/>
                        </View>}
                        <View style={styles.ratingRow}>
                            {group.type && (
                                <Text style={{
                                    color: t.text,
                                    fontSize: 18,
                                    marginTop: 14,
                                    fontWeight: "700"
                                }}><Text style={{color: t.secondaryText}}>{tr("groups.typeLabel")}</Text>{group.type}</Text>
                            )}
                            {group.created_at && (
                                <Text style={{
                                    color: t.text,
                                    fontSize: 14,
                                    marginTop: 14,
                                    fontWeight: "700"
                                }}><Text style={{color: t.secondaryText}}>{tr("groups.createdLabel")}</Text>{new Date(group.created_at).toLocaleDateString(i18n.language)}</Text>
                            )}
                            {group.user_notes && ( // NIJE TRENUTNO IMPLEMNTIRANO U BAZI PODATAKA
                                <Text style={{color: t.text, fontSize: 16, marginTop: 14, fontStyle: "italic"}}>{group.user_notes}</Text>
                            )}
                        </View>
                        {(games.length > 0 || typeof group.rating === "number") && (
                            <View style={styles.groupRatingRow}>
                                {typeof group.rating === "number" && (
                                    <View style={styles.ratingRowStars}>
                                        {[1, 2, 3, 4, 5].map(star => (
                                            <SymbolView
                                                key={star}
                                                name={star <= group.rating! ? 'star.fill' : 'star'}
                                                style={{width: 34, height: 34}}
                                                tintColor={star <= group.rating! ? '#FF9F0A' : t.secondaryText}
                                            />
                                        ))}
                                    </View>
                                )}
                                {avgRating !== null && (
                                    <View style={styles.avgBadge}>
                                        <SymbolView
                                            name="star.fill"
                                            style={{width: 20, height: 20}}
                                            tintColor="#FF9F0A"
                                        />
                                        <Text style={[styles.avgText, {color: t.secondaryText}]}>
                                            {`Ø ${avgRating.toFixed(1)}`}
                                        </Text>
                                    </View>
                                )}
                                {games.length > 0 && (
                                    <View style={styles.avgBadge}>
                                        <SymbolView
                                            name="clock.fill"
                                            style={{width: 20, height: 20}}
                                            tintColor={t.secondaryText}
                                        />
                                        <Text style={[styles.avgText, {color: t.secondaryText}]}>
                                            {`${totalPlaytime.toLocaleString(i18n.language)} h`}
                                        </Text>
                                    </View>
                                )}
                            </View>
                        )}
                        <Text style={{color: t.secondaryText, fontSize: 13, margin: 16, marginBottom: 8}}>
                            {games.length > 0 ? `${games.length} ${games.length === 1 ? tr("groups.gameCountSingle") : tr("groups.gameCountLabel", {count: games.length})}` : ""}
                        </Text>
                        {!!games.length && <View style={{marginHorizontal: 16, marginBottom: 12, gap: 6}}>
                            <View style={{flexDirection: "row", alignItems: "center", justifyContent: "space-between"}}>
                                <Text style={{color: t.text}}>Completed · {completed}/{games.length} · {percent}%</Text>
                                <SortMenu selected={sort} options={["original", ...sortKeys.slice(2)]} onSelect={setSort}/>
                            </View>
                            <View style={{height: 5, borderRadius: 3, backgroundColor: t.card}}>
                                <View style={{height: 5, borderRadius: 3, width: `${percent}%`, backgroundColor: t.accent}}/>
                            </View>
                        </View>}
                    </>
                }
            />
            <SafeAreaView pointerEvents="none" edges={{top: true, bottom: true}} style={StyleSheet.absoluteFill}>
                <View style={{flex: 1}} onLayout={event => setAvailableHeight(event.nativeEvent.layout.height)}/>
            </SafeAreaView>
        </>
    );
}


const styles = StyleSheet.create({
    headerActions: {flexDirection: "row", alignItems: "center", gap: 4},
    ratingRow: {
        flexDirection: "column",
        //marginTop: 4,
        padding: 4,
    },
    ratingRowStars: {
        flexDirection: "row",
        alignItems: "center",
        padding: 8,
    },
    groupRatingRow: {
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
    },
    avgBadge: {
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
    },
    avgText: {
        fontSize: 18,
        fontWeight: "700",
    },
});
