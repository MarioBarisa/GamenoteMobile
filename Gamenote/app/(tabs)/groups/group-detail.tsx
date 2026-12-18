import {useGamePresentation} from "@/context/localMode";
import {screenContent} from "@/constants/layout";
import {ScreenFlatList, ScreenViewport} from "@/components/ScreenViewport";
import {useLocalSearchParams, Stack, Link, useRouter} from "expo-router";
import {useTheme} from "@/context/theme";
import {colors} from "@/constants/theme";
import {useGroups} from "@/context/GroupsContext";
import GroupPoster from "@/components/GroupPoster";
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from "react-native";
import {useUserGames} from "@/hooks/useUserGames";
import {useMemo, useRef, useState} from "react";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import SelectMenu from "@/components/SelectMenu";
import {gameMatchesTitle, indexGamesById, sortGames, validRating, type SortOption} from "@/utils/gameLibrary";
import type {SearchBarCommands} from "react-native-screens";
import {formatPlaytime, formatTimestamp} from "@/utils/format";
import {STATUS_CONFIG} from "@/common/StatusCommons";
import type {Game} from "@/common/Game";

function metacriticColor(score: number) {
    if (score >= 90) return "#00CE7A";
    if (score >= 75) return "#66CC33";
    if (score >= 50) return "#FFCC33";
    return "#FF0000";
}

type GroupSort = "default" | "title_asc" | "rating_desc" | "playtime_desc";

export default function GroupDetail() {
    const {t: tr, i18n} = useTranslation();
    const {id} = useLocalSearchParams<{id: string}>();
    const {theme} = useTheme();
    const {platformStyle} = useGamePresentation();
    const t = colors[theme];
    const {groups, getGamesInGroup, isLoading: groupsLoading, error: groupsError, refreshGroups} = useGroups();
    const router = useRouter();
    const {games: allGames, isLoading: gamesLoading, error: gamesError, refresh: refreshGames} = useUserGames();
    const [search, setSearch] = useState("");
    const [sort, setSort] = useState<GroupSort>("default");
    const searchBarRef = useRef<SearchBarCommands | null>(null);
    const group = groups.find(item => item.id === id);
    const gamesMap = useMemo(() => indexGamesById(allGames), [allGames]);
    const groupGames = useMemo(() => {
        if (!group) return [];
        return getGamesInGroup(group.id).map(gameId => gamesMap.get(gameId)).filter((game): game is Game => Boolean(game));
    }, [group, getGamesInGroup, gamesMap]);
    const visibleGames = useMemo(() => {
        const filtered = groupGames.filter(game => gameMatchesTitle(game, search));
        if (sort === "default") return filtered;
        return sortGames(filtered, sort as SortOption, i18n.language);
    }, [groupGames, search, sort, i18n.language]);
    const stats = useMemo(() => {
        let ratingSum = 0;
        let ratingCount = 0;
        let totalPlaytime = 0;
        let completed = 0;
        for (const game of groupGames) {
            if (validRating(game.rating)) {
                ratingSum += game.rating;
                ratingCount += 1;
            }
            totalPlaytime += game.play_time ?? 0;
            if (game.status === "completed") completed += 1;
        }
        return {avgRating: ratingCount ? ratingSum / ratingCount : null, totalPlaytime, completed};
    }, [groupGames]);
    const clearSearch = () => {
        setSearch("");
        searchBarRef.current?.clearText();
    };
    const loading = groupsLoading || gamesLoading;
    const loadError = groupsError === "groups.membershipError" ? gamesError : groupsError || gamesError;
    const retry = () => { void Promise.allSettled([refreshGames(), refreshGroups()]); };
    const errorBanner = loadError ? <View style={{alignItems: "center", padding: 16, gap: 8}}>
        <Text accessibilityRole="alert" style={{color: t.destructive, textAlign: "center"}}>{tr("groups.loadError")}</Text>
        <Pressable accessibilityRole="button" onPress={retry} style={styles.emptyAction}>
            <Text style={{color: t.accent, fontWeight: "700"}}>{tr("groups.retry")}</Text>
        </Pressable>
    </View> : null;

    if (!group) {
        return <ScreenViewport backgroundColor={t.background} style={{justifyContent: "center", alignItems: "center"}}>
            {groupsLoading ? <ActivityIndicator color={t.accent}/> : <>
                <Text style={{color: loadError ? t.destructive : t.text}}>{tr(loadError ? "groups.loadError" : "groups.notFound")}</Text>
                {loadError && <Pressable accessibilityRole="button" onPress={retry} style={styles.emptyAction}>
                    <Text style={{color: t.accent, fontWeight: "700"}}>{tr("groups.retry")}</Text>
                </Pressable>}
            </>}
        </ScreenViewport>;
    }

    const total = groupGames.length;
    const completedPercent = total > 0 ? Math.round(stats.completed / total * 100) : 0;
    const editHref = {pathname: "/(modals)/modalEditGroups" as const, params: {group: JSON.stringify(group)}};
    const sortOptions: {label: string; value: GroupSort; systemImage: string}[] = [
        {label: tr("groups.sortDefault"), value: "default", systemImage: "arrow.up.arrow.down"},
        {label: tr("groups.sortTitle"), value: "title_asc", systemImage: "textformat"},
        {label: tr("groups.sortRating"), value: "rating_desc", systemImage: "star.fill"},
        {label: tr("groups.sortHours"), value: "playtime_desc", systemImage: "clock.fill"},
    ];

    return <>
        <Stack.Screen options={{
            title: group.name,
            headerBackTitle: tr("common.back"),
            headerSearchBarOptions: total > 0 ? {
                ref: searchBarRef,
                placeholder: tr("groups.searchPlaceholder"),
                hideNavigationBar: false,
                onChangeText: event => setSearch(event.nativeEvent.text),
                onCancelButtonPress: clearSearch,
            } : undefined,
            headerRight: () => <View style={{flexDirection: "row", alignItems: "center", gap: 4}}>
                {total > 0 && <SelectMenu trigger={<View accessible accessibilityRole="button" accessibilityLabel={tr("groups.sort")}>
                    <SymbolView name="arrow.up.arrow.down" style={{width: 25, height: 25}} tintColor={t.text}/>
                </View>} options={sortOptions} selected={sort} onSelect={value => setSort(value as GroupSort)}/>}
                <Link href={editHref} asChild>
                    <Pressable accessibilityLabel={tr("groups.editA11y")} hitSlop={10} style={styles.headerButton}>
                        <SymbolView name="square.and.pencil" style={{width: 30, height: 30}} tintColor={t.text}/>
                    </Pressable>
                </Link>
            </View>,
        }}/>
        <ScreenFlatList backgroundColor={t.background} contentContainerStyle={[screenContent.detail, {paddingBottom: 16, flexGrow: 1}]}
            data={visibleGames} keyExtractor={game => game.db_id ?? game.game_id}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
            ListHeaderComponent={<>
                {errorBanner}
                <View style={styles.ratingRow}>
                    {group.type && <Text style={{color: t.text, fontSize: 18, marginTop: 14, fontWeight: "700"}}>
                        <Text style={{color: t.secondaryText}}>{tr("groups.typeLabel")}</Text>{group.type}
                    </Text>}
                    {group.created_at && <Text style={{color: t.text, fontSize: 14, marginTop: 14, fontWeight: "700"}}>
                        <Text style={{color: t.secondaryText}}>{tr("groups.createdLabel")}</Text>{formatTimestamp(group.created_at, i18n.language)}
                    </Text>}
                    {group.user_notes && <Text style={{color: t.text, fontSize: 16, marginTop: 14, fontStyle: "italic"}}>{group.user_notes}</Text>}
                </View>
                {(validRating(group.rating) || stats.avgRating !== null || total > 0) && <View style={styles.groupRatingRow}>
                    {validRating(group.rating) && <View style={styles.ratingRowStars} accessibilityLabel={tr("editGame.ratingValue", {rating: group.rating})}>
                        {[1, 2, 3, 4, 5].map(star => <SymbolView accessible={false} key={star} name={star <= group.rating! ? "star.fill" : "star"}
                            style={{width: 34, height: 34}} tintColor={star <= group.rating! ? "#FF9F0A" : t.secondaryText}/>) }
                    </View>}
                    {stats.avgRating !== null && <View style={styles.avgBadge}>
                        <SymbolView name="star.fill" style={{width: 20, height: 20}} tintColor="#FF9F0A"/>
                        <Text style={[styles.avgText, {color: t.secondaryText}]}>{`Ø ${stats.avgRating.toFixed(1)}`}</Text>
                    </View>}
                    {total > 0 && <View style={styles.avgBadge}>
                        <SymbolView name="clock.fill" style={{width: 20, height: 20}} tintColor={t.secondaryText}/>
                        <Text style={[styles.avgText, {color: t.secondaryText}]}>{formatPlaytime(stats.totalPlaytime, i18n.language)}</Text>
                    </View>}
                </View>}
                {total > 0 && <View style={styles.progressSection}>
                    <View style={styles.progressLabels}>
                        <Text style={{color: t.text, fontWeight: "700"}}>{tr("groups.completedProgress")}</Text>
                        <Text style={{color: t.secondaryText}}>{stats.completed}/{total} · {completedPercent}%</Text>
                    </View>
                    <View style={[styles.progressTrack, {backgroundColor: theme === "dark" ? "#2C2C2E" : "#E5E5EA"}]}
                          accessibilityRole="progressbar" accessibilityValue={{min: 0, max: total, now: stats.completed}}>
                        <View style={[styles.progressFill, {width: `${completedPercent}%`, backgroundColor: STATUS_CONFIG.completed.bg}]}/>
                    </View>
                </View>}
                <Text style={{color: t.secondaryText, fontSize: 13, margin: 16, marginBottom: 8}}>
                    {total > 0 ? `${visibleGames.length}/${total} ${total === 1 ? tr("groups.gameCountSingle") : tr("groups.gameCountLabel", {count: total})}` : ""}
                </Text>
            </>}
            ListEmptyComponent={<View style={styles.empty}>
                {loading ? <ActivityIndicator color={t.accent}/> : loadError ? null : <>
                    <SymbolView name={search ? "magnifyingglass" : "tray"} style={{width: 32, height: 32}} tintColor={t.secondaryText}/>
                    <Text style={{color: t.text, fontSize: 17, fontWeight: "700", textAlign: "center"}}>
                        {tr(search ? "groups.emptyFiltered" : "groups.emptyGames")}
                    </Text>
                    {search ? <Pressable accessibilityRole="button" onPress={clearSearch} style={styles.emptyAction}>
                        <Text style={{color: t.accent, fontWeight: "700"}}>{tr("groups.clearSearch")}</Text>
                    </Pressable> : <Pressable accessibilityRole="button" onPress={() => router.push(editHref)} style={styles.emptyAction}>
                        <Text style={{color: t.accent, fontWeight: "700"}}>{tr("groups.addGames")}</Text>
                    </Pressable>}
                </>}
            </View>}
            renderItem={({item: game}) => {
                const platform = platformStyle(game.platform);
                return <Pressable onPress={() => router.push({pathname: "/(tabs)/groups/details", params: {game: JSON.stringify(game)}})}>
                    <View style={[styles.gameCard, {backgroundColor: t.card}]}>
                        <GroupPoster game={game} style={styles.gameImage} iconSize={24}/>
                        <View style={styles.gameInfo}>
                            <Text style={{color: t.text, fontWeight: "600", fontSize: 15}}>{game.title}</Text>
                            {game.genre && <Text style={{color: t.secondaryText, fontSize: 12, marginTop: 2}}>{game.genre}</Text>}
                        </View>
                        <View style={styles.gameSecondaryInfo}>
                            {validRating(game.rating) && <View style={styles.starsRow} accessibilityLabel={tr("editGame.ratingValue", {rating: game.rating})}>
                                {[1, 2, 3, 4, 5].map(star => <SymbolView accessible={false} key={star} name={star <= game.rating! ? "star.fill" : "star"}
                                    style={{width: 14, height: 14, marginLeft: 2}} tintColor={star <= game.rating! ? "#FF9F0A" : t.secondaryText}/>) }
                            </View>}
                            {typeof game.metacriticScore === "number" && game.metacriticScore > 0 && <View style={[styles.metaBadge, {backgroundColor: metacriticColor(game.metacriticScore)}]}>
                                <Text style={styles.metaText}>{game.metacriticScore}</Text>
                            </View>}
                            {platform && <View style={[styles.platformBadge, {backgroundColor: theme === "dark" ? "#2C2C2E" : "#F2F2F7"}]}>
                                <Text style={[styles.platformText, {color: platform.text}]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                                    {typeof game.play_time === "number"
                                        ? tr('gameCard.playtimeOnPlatform', {hours: formatPlaytime(game.play_time, i18n.language), platform: platform.label})
                                        : tr('gameCard.onPlatform', {platform: platform.label})}
                                </Text>
                            </View>}
                        </View>
                    </View>
                </Pressable>;
            }}
        />
    </>;
}

const styles = StyleSheet.create({
    headerButton: {width: 44, height: 44, alignItems: "center", justifyContent: "center"},
    ratingRow: {flexDirection: "column", padding: 4},
    ratingRowStars: {flexDirection: "row", alignItems: "center", padding: 8},
    groupRatingRow: {flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8},
    avgBadge: {flexDirection: "row", alignItems: "center", gap: 4},
    avgText: {fontSize: 18, fontWeight: "700"},
    progressSection: {marginHorizontal: 16, marginTop: 12, gap: 6},
    progressLabels: {flexDirection: "row", justifyContent: "space-between", gap: 8},
    progressTrack: {height: 8, borderRadius: 4, overflow: "hidden"},
    progressFill: {height: "100%", borderRadius: 4},
    gameCard: {flexDirection: "row", margin: 12, marginTop: 0, borderRadius: 10, overflow: "hidden"},
    gameImage: {width: 100},
    gameInfo: {flex: 1, padding: 12, justifyContent: "center"},
    gameSecondaryInfo: {flex: 1, padding: 10, alignItems: "flex-end", justifyContent: "space-between"},
    starsRow: {flexDirection: "row", alignItems: "center"},
    metaBadge: {paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, marginTop: 4},
    metaText: {color: "#fff", fontSize: 13, fontWeight: "700"},
    platformBadge: {paddingHorizontal: 8, paddingVertical: 4, borderRadius: 16, marginTop: 4, maxWidth: "100%"},
    platformText: {fontSize: 12, fontWeight: "700"},
    empty: {flex: 1, minHeight: 240, alignItems: "center", justifyContent: "center", padding: 28, gap: 12},
    emptyAction: {minHeight: 44, justifyContent: "center", paddingHorizontal: 12},
});
