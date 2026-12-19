import {Image} from "expo-image";
import {SymbolView} from "expo-symbols";
import {useState, type ReactNode} from "react";
import {Pressable, StyleSheet, Text, View} from "react-native";
import {useTranslation} from "react-i18next";
import Animated, {FadeInDown, ZoomIn, interpolate, useAnimatedStyle} from "react-native-reanimated";
import Svg, {Defs, LinearGradient, Pattern, Rect, Stop, Circle} from "react-native-svg";
import {router} from "expo-router";
import {useLocalPoster} from "@/hooks/useLocalScreenshots";
import {useUserGames} from "@/hooks/useUserGames";
import {getLocalState, httpUrl, localImageUrl} from "@/services/localData";
import {recapSurprises, type Favorite, type Milestone, type Review} from "@/services/recap/model";
import {formatters, type Palette} from "@/services/recap/style";
import {Logo} from "./Logo";
import {useProgress} from "./Arcade";

type Props = {review: Review; local: boolean; colors: Palette; reduced: boolean; page: string};
type CoverProps = {game: Milestone; local: boolean; colors: Palette; reduced: boolean; ratio: number};

function Cover({game, local, colors, reduced, ratio}: CoverProps) {
    const localUri = useLocalPoster(local ? game.id : null);
    const source = game.image ?? undefined;
    const uri = local
        ? localUri ?? (getLocalState().posters?.has(game.id) ? undefined : localImageUrl(source))
        : httpUrl(source)?.href;
    const [failedUri, setFailedUri] = useState<string>();
    const cachePolicy = local ? "memory" : "memory-disk";
    const reveal = useProgress(1380, reduced);
    const motion = useAnimatedStyle(() => ({transform: [{scale: 1 + .13 * (1 - reveal.get()) ** 4}]}));
    return <>
        {uri && uri !== failedUri && <Image source={{uri}} cachePolicy={cachePolicy} blurRadius={24} style={[StyleSheet.absoluteFill, {opacity: colors.dark ? .21 : .08}]}/>}
        <View style={{aspectRatio: ratio, width: "100%", overflow: "hidden", backgroundColor: colors.line}}>
            {uri && uri !== failedUri ? <Animated.View style={[StyleSheet.absoluteFill, motion]}>
                <Image source={{uri}} cachePolicy={cachePolicy} style={StyleSheet.absoluteFill} onError={() => setFailedUri(uri)} contentFit="cover"/>
            </Animated.View> : <>
                <Svg width="100%" height="100%">
                    <Defs>
                        <LinearGradient id="placeholder" x2="100%" y2="100%">
                            <Stop offset="0" stopColor={colors.ink[1]}/><Stop offset="1" stopColor={colors.ink[3]}/>
                        </LinearGradient>
                        <Pattern id="dots" width={12} height={12} patternUnits="userSpaceOnUse">
                            <Circle cx={6} cy={6} r={.8} fill={colors.base} opacity={.3}/>
                        </Pattern>
                    </Defs>
                    <Rect fill="url(#placeholder)" width="100%" height="100%"/>
                    <Rect fill="url(#dots)" width="100%" height="100%"/>
                </Svg>
                <View style={[StyleSheet.absoluteFill, {alignItems: "center", justifyContent: "center", transform: [{rotate: "-8deg"}]}]}>
                    <Svg width={48} height={48}><Logo color={colors.base} width={48} height={48}/></Svg>
                </View>
            </>}
        </View>
    </>;
}

function Award({reduced}: {reduced: boolean}) {
    const rays = useProgress(660, reduced, 620);
    const style = useAnimatedStyle(() => ({
        opacity: interpolate(rays.get(), [0, .3, 1], [0, 1, 0]), transform: [{scale: .5 + rays.get()}],
    }));
    return <Animated.View entering={reduced ? undefined : ZoomIn.delay(290).duration(650)}
        style={{position: "absolute", left: 14, top: 14, alignItems: "center", justifyContent: "center",
            backgroundColor: "#ffbf3b", borderRadius: 22, height: 44, width: 44, borderColor: "#fff5b1", borderWidth: 2}}>
        <Animated.View style={[StyleSheet.absoluteFill, style]}>
            {Array.from({length: 9}, (_, i) => <View key={i} style={{position: "absolute", left: 18, top: 14,
                width: 4, height: 12, borderRadius: 2, backgroundColor: "#ffce49", transform: [{rotate: i*40 + "deg"}, {translateY: -30}]}}/>)}
        </Animated.View>
        <SymbolView name="crown.fill" size={24} tintColor="#582907" style={{transform: [{rotate: "-10deg"}]}}/>
    </Animated.View>;
}

function GameLink({game, color, size, preview}: {game: Milestone; color: string; size: number; preview?: boolean}) {
    const {games} = useUserGames();
    const record = !preview && games.find(item => item.db_id === game.id);
    const title = <Text style={{fontWeight: "900", fontSize: size, color}}>{game.title}</Text>;
    if (!record) return title;
    return <Pressable accessibilityRole="link" onPress={() => router.replace({
        pathname: "/home/details", params: {game: JSON.stringify(record)},
    })} style={({pressed}) => ({opacity: pressed ? .55 : 1})}>{title}</Pressable>;
}

export function Games({review, colors, reduced, local, page}: Props) {
    const {t, i18n} = useTranslation();
    const {number, date} = formatters(i18n.language, review.year);
    const ink = {color: colors.text};
    const muted = {...ink, opacity: .8};
    const hours = (value: number) => t("recap.hoursShort", {hours: number(value)});
    const achievements = (g: Favorite) => t(g.achievementKind === "trophies_psn" ? "recap.savedTrophies" : "recap.savedAchievements");
    const winner = page === "favorite";
    const reveal = useProgress(720, reduced);
    const shine = useProgress(1020, reduced || !winner, 440);
    const shineStyle = useAnimatedStyle(() => ({
        opacity: interpolate(shine.get(), [0, .35, .63, 1], [0, .26, .26, 0]),
        transform: [{translateX: (shine.get() - .5) * 1450}, {rotateZ: "18deg"}],
    }));
    const award = useAnimatedStyle(() => ({
        opacity: Math.min(1, reveal.get() * 3),
        transform: [{perspective: 720}, {rotateX: 10 * (1 - reveal.get()) ** 3 + "deg"},
            {scale: interpolate(reveal.get(), [0, .72, 1], [.87, 1.015, 1])}],
    }));
    function panel(game: Milestone, key: string, ratio: number, children: ReactNode, index = 0) {
        const main = key === "main";
        const small = key === "runner";
        return <Animated.View key={key + game.id} entering={main || reduced ? undefined :
            FadeInDown.delay(small ? 500 : index * 90).duration(page === "surprises" ? 660 : 550)}
            style={[{backgroundColor: colors.surface, borderRadius: 16, overflow: "hidden"}, small && {flex: 1},
                main && award, main && winner && {borderWidth: 2, borderColor: colors.dark ? "#eab043aa" : "#cb8d24"}]}>
            <Cover colors={colors} game={game} local={local && !review.preview} ratio={ratio} reduced={reduced}/>
            {main && winner && <Award reduced={reduced}/>}
            <View style={{padding: small ? 12 : 16, gap: 8}}>
                {main && winner && <View style={{position: "absolute", right: 6, bottom: 4, opacity: .09}}>
                    <SymbolView name="trophy.fill" size={120} tintColor="#eab043"/>
                </View>}
                {children}
            </View>
            {main && winner && !reduced && <Animated.View pointerEvents="none" style={[shineStyle,
                {position: "absolute", top: "-30%", height: "160%", left: "35%", width: "30%"}]}>
                <Svg width="100%" height="100%">
                    <Defs><LinearGradient id="shine">
                        <Stop offset="0" stopColor="#ffffff" stopOpacity="0"/>
                        <Stop offset={0.5} stopColor="#fff5b1"/>
                        <Stop offset="1" stopColor="#ffffff" stopOpacity="0"/>
                    </LinearGradient></Defs>
                    <Rect width="100%" height="100%" fill="url(#shine)"/>
                </Svg>
            </Animated.View>}
        </Animated.View>;
    }
    function title(game: Milestone, size = 20) {
        return <GameLink game={game} color={colors.text} size={size} preview={review.preview}/>;
    }
    function badge(text: string, color: string) {
        return <Text style={[ink, {backgroundColor: color + "2a", paddingVertical: 5, paddingHorizontal: 9,
            alignSelf: "flex-start", fontWeight: "600", borderRadius: 9}]}>{text}</Text>;
    }
    if (page === "start") return <>{[review.first, review.firstFinished].map((game, i) => game && panel(game, "first" + i, 2.5, <>
        {badge(t(i ? "recap.firstFinished" : review.first?.kind === "started" ? "recap.firstStarted" : "recap.firstAdded"),
            i ? colors.success : colors.info)}
        {title(game)}
        <Text style={muted}>{[date(game.date), game.platform].filter(Boolean).join(" · ")}</Text>
    </>, i))}</>;
    if (page === "surprises") return <>{recapSurprises(review.surprises).map((story, i) => panel(story, story.kind, 2, <>
        <Text style={[ink, {fontSize: 16, fontWeight: "700"}]}>{t("recap." + story.kind + "Title")}</Text>
        {title(story)}
        <Text style={muted}>{t(story.kind === "unlocked" && story.detail === "trophies_psn" ?
            "recap.unlockedTrophies" : "recap." + story.kind + "Detail", {
            date: date(story.date), value: story.value == null ? "" : number(story.value), detail: story.detail,
        })}</Text>
    </>, i))}</>;

    const game = review.favorites[0] || review.finale;
    if (!game) return null;
    function field(label: string, value: string) {
        return <View style={{gap: 3, maxWidth: "100%"}}>
            <Text style={muted}>{label}</Text><Text style={[ink, {fontWeight: "700"}]}>{value}</Text>
        </View>;
    }
    return <>
        {winner && <Text style={muted}>{t("recap.favoriteSubtitle")}</Text>}
        {panel(game, "main", 2, <>
            {title(game, 24)}
            {!!game.rating && badge(t("recap.rating", {rating: number(game.rating)}), "#eab043")}
            {!winner && <Text style={ink}>{date(game.date)}</Text>}
            <View style={{flexDirection: "row", flexWrap: "wrap", columnGap: 24, rowGap: 8}}>
                {!!game.platform && field(t("recap.platform"), game.platform)}
                {game.hours != null && field(t("recap.savedPlaytime"), hours(game.hours))}
                {game.achievements != null && field(achievements(game), number(game.achievements))}
            </View>
        </>)}
        {review.favorites.length > 1 && <>
            <Text style={[ink, {fontSize: 16, fontWeight: "700"}]}>{t("recap.moreFavorites")}</Text>
            <View style={{flexDirection: "row", gap: 12}}>
                {review.favorites.slice(1).map(g => panel(g, "runner", 1.5, <>
                    {title(g, 15)}
                    <Text style={muted}>{g.rating ? t("recap.rating", {rating: number(g.rating)}) :
                        g.hours && g.hours > 0 ? hours(g.hours) : g.achievements != null ? achievements(g) + " · " + number(g.achievements) : ""}</Text>
                </>))}
            </View>
        </>}
    </>;
}
