import {RecapEntry} from "@/components/recap/Entry";
import {useLocalPoster} from "@/hooks/useLocalScreenshots";
import {useGamePresentation, useLocalMode} from "@/context/localMode";
import {Image} from "expo-image";
import {useVerticalBarEdgeIOS} from "expo-status-bar";
import {Platform, Pressable, RefreshControl, StyleSheet, Text, View, useWindowDimensions} from "react-native";
import {useTheme} from "@/context/theme";
import GameLibraryList from "@/components/GameLibraryList";
import {useSettings} from "@/context/settings";
import {useCallback, useMemo, useState} from "react";
import {useUserGames} from "@/hooks/useUserGames";
import * as Haptics from "expo-haptics";
import {SymbolView} from "expo-symbols";
import {STATUS_CONFIG} from "@/common/StatusCommons";
import {router} from "expo-router";
import {useTranslation} from "react-i18next";
import {formatPlaytime} from "@/utils/format";
import {useGameStatus} from "@/hooks/useGameStatus";
import type {Game} from "@/common/Game";

const POSTER_ASPECT_RATIO = 15 / 16;
const ADAPTIVE_CARD_WIDTH = 320;
const ADAPTIVE_CARD_PADDING = 12;

function StatsButton({label, value, color, onPress, accessibilityLabel}: {
    label: string; value: string; color: string; onPress: () => void; accessibilityLabel: string;
}) {
    const {themeColors} = useTheme();
    return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityValue={{text: value}} onPress={onPress}
                      style={({pressed}) => [{flex: 1, alignItems: "center", minHeight: 44, justifyContent: "center", opacity: pressed ? 0.6 : 1}]}>
        <Text style={[styles.name, {color: themeColors.text}]}>{label}</Text>
        <Text style={{textAlign: "center", color, fontSize: 16, fontWeight: "bold"}}>{value}</Text>
    </Pressable>;
}

export default function HomeIndex() {
    const {t: tr, i18n} = useTranslation();
    const {themeColors: t} = useTheme();
    const {width, height} = useWindowDimensions();
    const verticalBarEdge = useVerticalBarEdgeIOS();
    const hasVerticalBar = verticalBarEdge === "leading" || verticalBarEdge === "trailing";
    const adaptivePoster = Platform.OS === "ios" && (Platform.isPad || hasVerticalBar || Math.min(width, height) >= 600);
    const {isLocal, imageUrl} = useGamePresentation();
    const {activeSource, igdbConfigured} = useLocalMode();
    const {compactCards} = useSettings();
    const {games, deleteGame, refresh, isLoading, error} = useUserGames();
    const [refreshing, setRefreshing] = useState(false);
    const [poster, setPoster] = useState<{uri: string; aspectRatio: number} | null>(null);
    const [cardWidth, setCardWidth] = useState(ADAPTIVE_CARD_WIDTH);
    const [recommendationIndex, setRecommendationIndex] = useState(0);

    const onRefresh = useCallback(async () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        setRefreshing(true);
        try {
            await refresh();
        } finally {
            setRefreshing(false);
        }
    }, [refresh]);

    const showGhost = isLoading && games.length === 0;
    const {playtime, finishedGames, playingGames, recommendations, backlogCount} = useMemo(() => {
        let totalHours = 0;
        let finished = 0;
        const playing: Game[] = [];
        const suggested: Game[] = [];
        let backlog = 0;
        for (const game of games) {
            totalHours += game.play_time ?? 0;
            if (game.status === "completed") finished += 1;
            if (game.status === "playing") playing.push(game);
            if (game.status === "paused" || game.status === "backlog") suggested.push(game);
            if (game.status === "backlog") backlog += 1;
        }
        return {playtime: totalHours, finishedGames: finished, playingGames: playing, recommendations: suggested, backlogCount: backlog};
    }, [games]);
    const jumpBackGame = recommendations.length ? recommendations[recommendationIndex % recommendations.length] : null;
    const {changeStatus: changeJumpBackStatus, busy: jumpBackBusy} = useGameStatus(jumpBackGame);
    const posterUri = useLocalPoster(isLocal ? jumpBackGame : null) ?? imageUrl(jumpBackGame?.image_url);
    const posterAspectRatio = poster && poster.uri === posterUri ? poster.aspectRatio : 3 / 4;
    const posterWidth = Math.min(Math.max(0, cardWidth - ADAPTIVE_CARD_PADDING * 2),
        Math.min(320, height * 0.44) * posterAspectRatio);
    const posterStyle = adaptivePoster ? {width: posterWidth, height: posterWidth / posterAspectRatio} : styles.standardPoster;
    const onDelete = useCallback((id: string) => deleteGame(id), [deleteGame]);

    const openLibrary = useCallback((params: {status?: string; sort?: string; platform?: string}) => {
        router.navigate({pathname: "/(tabs)/favorites", params});
    }, []);
    const openDetails = useCallback(() => {
        if (!jumpBackGame) return;
        router.push({pathname: "/home/details", params: {game: JSON.stringify(jumpBackGame)}});
    }, [jumpBackGame]);
    const findFirstGame = useCallback(() => {
        if (activeSource === "local" && !igdbConfigured) router.push("/(modals)/addGameModal");
        else router.navigate("/(tabs)/search");
    }, [activeSource, igdbConfigured]);

    const emptyAction = !showGhost && !error && games.length === 0 ? <Pressable accessibilityRole="button" onPress={findFirstGame}
        style={styles.emptyAction}>
        <SymbolView name={activeSource === "local" && !igdbConfigured ? "plus" : "magnifyingglass"} style={{width: 20, height: 20}} tintColor={t.accent}/>
        <Text style={{color: t.accent, fontWeight: "700"}}>{tr(activeSource === "local" && !igdbConfigured ? "home.addFirst" : "home.findFirst")}</Text>
    </Pressable> : null;

    return (
        <GameLibraryList tab="home" compact={compactCards} games={playingGames} onDelete={onDelete}
            showSkeleton={showGhost} error={error} onRetry={onRefresh}
            emptyTitle={tr(games.length === 0 ? "home.empty" : "home.noPlaying")}
            emptyMessage={games.length === 0 ? tr("library.emptyMessage") : recommendations.length > 0 ? tr("home.noPlaying") : tr("home.allPlayed")}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent}/>}
            ListHeaderComponent={<>
                <RecapEntry home/>
                <View style={{flexDirection: "row", gap: 12, marginBottom: 12, padding: 16, justifyContent: "center",
                    backgroundColor: t.backgroundModal, borderRadius: 12}}>
                    <StatsButton label={tr("home.totalGames")} value={String(games.length)} color="#F43098"
                                 accessibilityLabel={tr("home.statsA11y", {name: tr("home.totalGames")})}
                                 onPress={() => openLibrary({status: "all", platform: "all"})}/>
                    <StatsButton label={tr("home.playtime")} value={formatPlaytime(playtime, i18n.language)} color="#00D3BC"
                                 accessibilityLabel={tr("home.statsA11y", {name: tr("home.playtime")})}
                                 onPress={() => openLibrary({status: "all", platform: "all", sort: "playtime_desc"})}/>
                    <StatsButton label={tr("home.completedGames")} value={String(finishedGames)} color="#00D391"
                                 accessibilityLabel={tr("home.statsA11y", {name: tr("home.completedGames")})}
                                 onPress={() => openLibrary({status: "completed", platform: "all"})}/>
                </View>
            </>}
            ListFooterComponent={showGhost || (error && games.length === 0) ? undefined : jumpBackGame ? (
                <View style={[styles.jumpBack, adaptivePoster && styles.adaptiveJumpBack,
                    adaptivePoster && posterUri ? styles.adaptiveJumpBackWithPoster : null, {backgroundColor: t.backgroundModal}]}
                      onLayout={adaptivePoster && posterUri ? event => setCardWidth(event.nativeEvent.layout.width) : undefined}>
                    <View style={styles.recommendationHeader}>
                        <Text style={[styles.title, {color: "#F43098"}]}>{tr("home.jumpBack")}</Text>
                        {recommendations.length > 1 && <Pressable accessibilityRole="button" accessibilityLabel={tr("home.another")}
                            onPress={() => {
                                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
                                setRecommendationIndex(index => index + 1);
                            }} style={styles.anotherButton}>
                            <SymbolView name="arrow.triangle.2.circlepath" style={{width: 22, height: 22}} tintColor={t.accent}/>
                        </Pressable>}
                    </View>
                    <Pressable onPress={openDetails} accessibilityRole="button">
                        <Text style={[styles.gameTitle, {color: t.text}]}>{jumpBackGame.title}</Text>
                    </Pressable>
                    <View style={{flexDirection: "row", gap: 12, alignItems: "center", justifyContent: "center", flexWrap: "wrap"}}>
                        {jumpBackGame.status ? <Text style={[styles.gameInfo, {color: t.secondaryText}]}>
                            {STATUS_CONFIG[jumpBackGame.status].label}
                        </Text> : null}
                        {jumpBackGame.platform ? <Text style={[styles.gameInfo, {color: t.secondaryText}]}>
                            {jumpBackGame.platform}
                        </Text> : null}
                    </View>
                    {posterUri ? <Pressable onPress={openDetails} accessibilityRole="button" accessibilityLabel={jumpBackGame.title}>
                        <Image source={{uri: posterUri}} style={[styles.image, posterStyle]} contentFit={adaptivePoster ? "contain" : "cover"}
                               onLoad={adaptivePoster ? ({source}) => {
                                   if (source.width > 0 && source.height > 0) setPoster({uri: posterUri, aspectRatio: source.width / source.height});
                               } : undefined} cachePolicy={isLocal ? "memory" : "memory-disk"} transition={{duration: 200, effect: "cross-dissolve"}}/>
                    </Pressable> : null}
                    <Pressable onPress={() => void changeJumpBackStatus("playing")} disabled={jumpBackBusy}
                               accessibilityRole="button" accessibilityState={{disabled: jumpBackBusy, busy: jumpBackBusy}}
                               style={[styles.saveButton, adaptivePoster && styles.adaptiveSaveButton, {backgroundColor: "#605DFF", opacity: jumpBackBusy ? 0.65 : 1}]}>
                        <View style={{flexDirection: "row", alignItems: "center", gap: 6}}>
                            <Text style={{color: "#fff", fontWeight: "700", fontSize: 16}}>{tr("home.playToday")}</Text>
                            <SymbolView name="play.circle.fill" style={{width: 24, height: 24}} tintColor="#fff"/>
                        </View>
                    </Pressable>
                </View>
            ) : <View style={[styles.jumpBack, adaptivePoster && styles.adaptiveJumpBack, {backgroundColor: t.backgroundModal}]}>
                {emptyAction ?? <>
                    <Text style={[styles.name, {color: "#00D391"}]}>{tr(games.length > 0 && backlogCount > 0 ? "home.noPlaying" : "home.allPlayed")}</Text>
                    {games.length > 0 && backlogCount > 0 && <Pressable accessibilityRole="button" onPress={() => openLibrary({status: "backlog", platform: "all"})}
                       style={styles.emptyAction}><Text style={{color: t.accent, fontWeight: "700"}}>{tr("home.showBacklog")}</Text></Pressable>}
                </>}
            </View>}
        />
    );
}

const styles = StyleSheet.create({
    name: {fontSize: 14, fontWeight: "bold", textAlign: "center"},
    jumpBack: {borderRadius: 12, margin: 8, padding: 16, gap: 12},
    adaptiveJumpBack: {width: "100%", maxWidth: 440, alignSelf: "center", marginHorizontal: 0},
    adaptiveJumpBackWithPoster: {maxWidth: ADAPTIVE_CARD_WIDTH, padding: ADAPTIVE_CARD_PADDING, gap: 8},
    recommendationHeader: {flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8},
    anotherButton: {width: 44, height: 44, alignItems: "center", justifyContent: "center"},
    image: {alignSelf: "center", width: "100%", borderRadius: 8},
    standardPoster: {maxWidth: 400, aspectRatio: POSTER_ASPECT_RATIO},
    title: {fontSize: 22, fontWeight: "bold", textAlign: "center", flexShrink: 1},
    gameTitle: {fontSize: 24, fontWeight: "bold", textAlign: "center"},
    gameInfo: {fontSize: 16, fontWeight: "bold", textAlign: "center"},
    saveButton: {margin: 8, padding: 10, borderRadius: 24, alignItems: "center", marginBottom: 8, minHeight: 44},
    adaptiveSaveButton: {alignSelf: "center", margin: 0, marginBottom: 0, paddingHorizontal: 20},
    emptyAction: {minHeight: 44, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", paddingHorizontal: 12},
});
