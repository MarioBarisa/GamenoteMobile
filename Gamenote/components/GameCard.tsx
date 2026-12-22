import {memo} from "react";
import {StyleSheet, Text, View} from "react-native";
import {Image} from "expo-image";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";
import {useGamePresentation} from "@/context/localMode";
import {useLocalPoster} from "@/hooks/useLocalScreenshots";
import {useTCGFoil} from "@/hooks/useTCGFoil";
import type {Game} from "@/common/Game";
import type {CardVisibility} from "@/utils/cardVisibility";
import {STATUS_CONFIG} from "@/common/StatusCommons";
import {achievementPercent, progressColor} from "@/common/ProgressSources";
import GameContextMenu from "@/components/GameContextMenu";
import TCGFoilOverlay from "@/components/TCGFoilOverlay";

type Props = {
    game: Game;
    tab: "home" | "favorites" | "search" | "groups";
    width: number;
    compact: boolean;
    visibility: CardVisibility;
    onDelete: (id: string) => Promise<void>;
};

const stars = [1, 2, 3, 4, 5];

export default memo(function GameCard({game, tab, width, compact, visibility, onDelete}: Props) {
    const {t, i18n} = useTranslation();
    const {theme, themeColors: c} = useTheme();
    const {isLocal, imageUrl, platformStyle, trackers} = useGamePresentation();
    const poster = useLocalPoster(isLocal ? game : null) || imageUrl(game.image_url) || imageUrl(game.background_image);
    const platform = platformStyle(game.platform);
    const status = game.status && STATUS_CONFIG[game.status];
    const rating = game.rating;
    const value = game.progress_value;
    const total = game.progress_total;
    const percent = achievementPercent(value, total);
    const variant = useTCGFoil(rating, percent);
    const gameKey = game.db_id ?? game.game_id;
    const hasProgress = typeof value === "number" && value > 0 && typeof total === "number" && total > 0;
    const fill = trackers?.find(item => item.key === game.progress_mode)?.color ?? progressColor(value, total);
    const large = !compact && width >= 368;
    const starSize = compact ? 11 : large ? 16 : 14;
    const secondarySize = compact ? 10 : large ? 13 : 11;
    const borderColor = theme === "dark" ? "#2C2C2E" : "#E5E5EA";

    return (
        <GameContextMenu game={game} tab={tab} imageUri={poster} onDelete={onDelete}>
            <View style={[styles.card, {backgroundColor: c.card, borderColor}]}>
                <View style={styles.cover}>
                    {poster ? (
                        <Image source={{uri: poster}} recyclingKey={poster} style={StyleSheet.absoluteFill}
                               contentFit={tab === "groups" ? "contain" : "cover"}
                               cachePolicy={isLocal ? "memory" : "memory-disk"} transition={160}/>
                    ) : (
                        <Text style={{color: c.secondaryText, fontSize: compact ? 12 : 14}}>{t("common.noImage")}</Text>
                    )}
                    {variant && <TCGFoilOverlay variant={variant} surface="cover" visibility={visibility} gameKey={gameKey}/>}
                </View>

                <View style={compact ? styles.compactBody : styles.body}>
                    <View style={{height: compact ? 20 : 46, justifyContent: "center"}}>
                        <Text numberOfLines={compact ? 1 : 2} maxFontSizeMultiplier={1.1}
                              style={{color: c.text, fontSize: compact ? 13 : large ? 18 : 16, fontWeight: "700"}}>
                            {game.title}
                        </Text>
                    </View>
                    <View style={[styles.statusRow, {height: compact ? 18 : 24}]}>
                        {status && <View style={[styles.badge, {backgroundColor: status.bg, alignSelf: "center"}]}>
                            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} maxFontSizeMultiplier={1.1}
                                  style={{color: status.text, fontSize: compact ? 9 : secondarySize - 1, fontWeight: "700"}}>
                                {status.label}
                            </Text>
                        </View>}
                        {typeof rating === "number" && <View style={styles.stars}>
                            {stars.map(star => (
                                <SymbolView key={star} name={star <= rating ? "star.fill" : "star"} size={starSize}
                                            tintColor={star <= rating ? "#FF9F0A" : c.secondaryText}/>
                            ))}
                        </View>}
                    </View>
                    <View style={{height: compact ? 24 : 30, justifyContent: "center"}}>
                        {platform && <View style={[styles.badge, {backgroundColor: theme === "dark" ? "#2C2C2E" : "#F2F2F7"}]}>
                            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.72} maxFontSizeMultiplier={1.1}
                                  style={{fontSize: secondarySize, fontWeight: "700", color: platform.text}}>
                                {typeof game.play_time === "number"
                                    ? game.play_time.toLocaleString(i18n.language) + " h · " + platform.label
                                    : "via " + platform.label}
                            </Text>
                        </View>}
                    </View>
                    <View style={[styles.track, {backgroundColor: borderColor}]}>
                        {hasProgress
                            ? <View style={{height: 4, width: `${percent}%`, backgroundColor: fill}}/>
                            : <View style={[styles.stripes, {backgroundImage: `linear-gradient(110deg, transparent 10%, ${c.secondaryText} 10% 55%, transparent 55%)`}]}/>}
                    </View>
                    <View style={[styles.labels, {height: compact ? 14 : 18}]}>
                        <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.15}
                              style={[styles.value, {color: hasProgress ? c.text : c.secondaryText, fontSize: secondarySize - 1}]}>
                            {hasProgress ? Math.min(value, total) + "/" + total : t("gameDetails.noProgress")}
                        </Text>
                        {hasProgress && <Text numberOfLines={1} maxFontSizeMultiplier={1.15}
                                              style={{fontSize: secondarySize - 1, color: c.secondaryText}}>{percent}%</Text>}
                    </View>
                </View>
                {variant && <TCGFoilOverlay variant={variant} surface="card" visibility={visibility} gameKey={gameKey}/>}
            </View>
        </GameContextMenu>
    );
});

const styles = StyleSheet.create({
    card: {isolation: "isolate", borderRadius: 10, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth},
    cover: {isolation: "isolate", overflow: "hidden", width: "100%", aspectRatio: 3 / 4, alignItems: "center", justifyContent: "center"},
    compactBody: {paddingVertical: 9, paddingHorizontal: 12, gap: 3},
    body: {paddingVertical: 12, paddingHorizontal: 18, gap: 5},
    statusRow: {flexDirection: "row", flexWrap: "nowrap", alignItems: "center", gap: 5},
    stars: {flexDirection: "row", gap: 1, flexShrink: 0},
    badge: {flexShrink: 1, alignSelf: "flex-start", maxWidth: "100%", paddingVertical: 2, paddingHorizontal: 5, borderRadius: 16},
    track: {height: 4, borderRadius: 2, overflow: "hidden"},
    stripes: {height: 4, backgroundSize: "8px 4px", backgroundRepeat: "repeat-x", opacity: 0.5},
    labels: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4},
    value: {flexShrink: 1, fontWeight: "600"},
});
