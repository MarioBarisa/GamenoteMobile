import SortMenu from "@/components/SortMenu";
import {normalizeTitle, sortedGames, sortKeys, type SortKey} from "@/utils/library";
import {useGamePresentation} from "@/context/localMode";
import {screenContent} from "@/constants/layout";
import {ScreenFlatList, ScreenViewport} from "@/components/ScreenViewport";
import {useLocalSearchParams, Stack, Link, useRouter} from "expo-router";
import {useTheme} from "@/context/theme";
import {useGroups} from "@/context/GroupsContext";
import GroupPoster from "@/components/GroupPoster";
import {ActivityIndicator, Text, TextInput, View, StyleSheet, Pressable} from "react-native";
import {useUserGames} from "@/hooks/useUserGames";
import {useMemo, useState} from "react";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";

// Boja metacritic bedža kao u searchu
function metacriticColor(score: number) {
    if (score >= 90) return '#00CE7A';
    if (score >= 75) return '#66CC33';
    if (score >= 50) return '#FFCC33';
    return '#FF0000';
}


export default function GroupDetail(){
    const { t: tr, i18n } = useTranslation();
    const { id } = useLocalSearchParams<{ id: string }>();
    const {theme, themeColors: t} = useTheme();
    const {platformStyle} = useGamePresentation();
    const {groups, getGamesInGroup } = useGroups();
    const router = useRouter();
    const {games: allGames, isLoading, error, refresh} = useUserGames();
    const gamesMap = useMemo(() => new Map(allGames.map(g => [g.db_id ?? g.game_id, g])), [allGames]);

    const [sort, setSort] = useState<SortKey | "original">("original");
    const [search, setSearch] = useState("");
    const group = groups.find((g)=>g.id === id); // AKO grupa NIJE PRONAĐENA
    if(!group){
        return (
            <ScreenViewport backgroundColor={t.background} style={{justifyContent: "center", alignItems: "center"}}>
                <Text style={{color: t.text}}>{tr("groups.notFound")}</Text>
            </ScreenViewport>
        );
    }

    const gameIds = getGamesInGroup(group.id);
    const games = gameIds
        .map((gameId) => gamesMap.get(gameId))
        .filter((game): game is NonNullable<typeof game> => Boolean(game));

    const query = normalizeTitle(search);
    const filtered = query ? games.filter(game => normalizeTitle(game.title).includes(query)) : games;
    const visible = sort === "original" ? filtered : sortedGames(filtered, sort, i18n.language);
    const completed = games.filter(game => game.status === "completed").length;
    const percent = games.length ? Math.round(completed / games.length * 100) : 0;

    // Prosjek ocjena igara u grupi
    let ratingSum = 0;
    let ratingCount = 0;
    let totalPlaytime = 0;
    for (const game of games) {
        if (typeof game.rating === 'number') {
            ratingSum += game.rating;
            ratingCount += 1;
        }
        totalPlaytime += game.play_time ?? 0;
    }
    const avgRating = ratingCount > 0 ? ratingSum / ratingCount : null;

    return (
        <>
            <Stack.Screen
                options={{
                    title: group.name,
                    headerBackTitle: tr("common.back"),
                     headerRight: () => (
                        <Link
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
                        </Link>
                    ),
                }}
            />
            <ScreenFlatList
                backgroundColor={t.background}
                contentContainerStyle={[screenContent.detail, {paddingBottom: 16}]}
                keyboardDismissMode="interactive"
                keyboardShouldPersistTaps="handled"
                data={visible}
                ListEmptyComponent={isLoading ? <ActivityIndicator color={t.accent}/> : error ? (
                    <Pressable onPress={refresh} style={{padding: 16}} accessibilityRole="button">
                        <Text style={{color: t.accent}}>{tr("ui.retry")}</Text>
                    </Pressable>
                ) : games.length ? <Pressable style={{alignItems: "center", padding: 14}} accessibilityRole="button"
                    onPress={() => setSearch("")}>
                    <Text style={{color: t.secondaryText}}>{tr("search.rawgNoResults")}</Text>
                    <Text style={{color: t.accent}}>{tr("ui.reset")}</Text>
                </Pressable> : <Pressable style={{padding: 18}} accessibilityRole="button" onPress={() =>
                    router.push({pathname: "/(modals)/modalEditGroups", params: {group: JSON.stringify(group)}})}>
                    <Text style={{color: t.accent}}>{tr("ui.pick")}</Text>
                </Pressable>}
                keyExtractor={game => game.db_id ?? game.game_id}
                ListHeaderComponent={
                    <>
                        {games.length > 0 && <View style={{flexDirection: "row", alignItems: "center", gap: 8,
                            marginHorizontal: 12, marginTop: 8, paddingHorizontal: 12, borderRadius: 22,
                            backgroundColor: theme === "dark" ? "#2C2C2E" : t.card}}>
                            <SymbolView name="magnifyingglass" size={18} tintColor={t.secondaryText}/>
                            <TextInput value={search} onChangeText={setSearch} autoCorrect={false} returnKeyType="search"
                                clearButtonMode="while-editing" keyboardAppearance={theme}
                                accessibilityLabel={tr("search.placeholderMyGames")} placeholder={tr("search.placeholderMyGames")}
                                placeholderTextColor={t.secondaryText} selectionColor={t.accent}
                                style={{flex: 1, minHeight: 44, fontSize: 17, color: t.text}}/>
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
                renderItem={({item: game}) => {
                    const platform = platformStyle(game.platform);
                    return (
                        <Pressable onPress={() => router.push({ //KADA KORISNIK KLIKNE NA NEKU IGRU OTVORI DETALJE IGRE
                            pathname: "/(tabs)/groups/details",
                            params: { game: JSON.stringify(game) },
                        })}>
                            <View style={[styles.gameCard, {backgroundColor: t.card}]}>
                                <GroupPoster game={game} style={styles.gameImage} iconSize={24}/>
                                <View style={styles.gameInfo}>
                                    <Text style={{color: t.text, fontWeight: "600", fontSize: 15}}>{game?.title}</Text>
                                    {game?.genre && (
                                        <Text style={{color: t.secondaryText, fontSize: 12, marginTop: 2}}>{game.genre}</Text>
                                    )}
                                </View>
                                <View style={styles.gameSecondaryInfo}>
                                    {typeof game?.rating === 'number' && (
                                        <View style={styles.starsRow}>
                                            {[1, 2, 3, 4, 5].map(star => (
                                                <SymbolView
                                                    key={star}
                                                    name={star <= game.rating! ? 'star.fill' : 'star'}
                                                    size={14}
                                                    tintColor={star <= game.rating! ? '#FF9F0A' : t.secondaryText}
                                                    style={{marginLeft: 2}} />
                                            ))}
                                        </View>
                                    )}
                                    {typeof game?.metacriticScore === 'number' && game.metacriticScore > 0 && (
                                        <View style={[styles.metaBadge, {backgroundColor: metacriticColor(game.metacriticScore)}]}>
                                            <Text style={styles.metaText}>{game.metacriticScore}</Text>
                                        </View>
                                    )}
                                    {platform && (
                                        <View style={[styles.platformBadge, {backgroundColor: theme === 'dark' ? '#2C2C2E' : '#F2F2F7'}]}>
                                            <Text style={[styles.platformText, {color: platform.text}]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                                                {typeof game.play_time === 'number'
                                                    ? `${game.play_time.toLocaleString(i18n.language)} h · ${platform.label}`
                                                    : `via ${platform.label}`}
                                            </Text>
                                        </View>
                                    )}
                                </View>
                            </View>
                        </Pressable>
                    );
                }}
            />
        </>
    );
}


const styles = StyleSheet.create({
    header: {
        padding: 20,
        margin: 12,
        borderRadius: 12,
    },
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
    gameCard: {
        flexDirection: "row",
        margin: 12,
        marginTop: 0,
        borderRadius: 10,
        overflow: "hidden",
    },
    gameImage: {
        width: 100,
    },
    gameInfo: {
        flex: 1,
        padding: 12,
        justifyContent: "center",
    },
    gameSecondaryInfo: {
        flex: 1,
        padding: 10,
        alignItems: "flex-end",
        justifyContent: "space-between",
    },
    starsRow: {
        flexDirection: "row",
        alignItems: "center",
    },
    metaBadge: {
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 4,
        marginTop: 4,
    },
    metaText: {
        color: "#fff",
        fontSize: 13,
        fontWeight: "700",
    },
    platformBadge: {
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 16,
        marginTop: 4,
        maxWidth: "100%",
    },
    platformText: {
        fontSize: 12,
        fontWeight: "700",
    },
});