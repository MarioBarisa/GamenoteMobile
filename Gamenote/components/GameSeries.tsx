import {Pressable, StyleSheet, Text, View} from "react-native";
import {Image} from "expo-image";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import type {SeriesGame} from "@/common/GameSeries";
import {useGamePresentation} from "@/context/localMode";
import {useTheme} from "@/context/theme";

type Props = {
    series?: SeriesGame[];
    release?: string;
    id: string | number;
    title: string;
    onOpen: (game: SeriesGame) => void;
};

export function adjacentGames(series: SeriesGame[], id: string | number, release?: string) {
    const currentId = String(id).replace(/^igdb-/, "");
    const currentRelease = release || series.find(game => String(game.id) === currentId)?.released;
    const current = Date.parse(currentRelease || "");
    let earlier: SeriesGame | undefined;
    let later: SeriesGame | undefined;
    let before = -Infinity;
    let after = Infinity;
    for (const game of series) {
        if (String(game.id) === currentId || !game.released) continue;
        const date = Date.parse(game.released);
        if (date < current && date > before) {
            earlier = game;
            before = date;
        }
        if (date > current && date < after) {
            later = game;
            after = date;
        }
    }
    return {earlier, later, currentRelease};
}

export default function GameSeries({series, id, title, release, onOpen}: Props) {
    const {t} = useTranslation();
    const {themeColors: c} = useTheme();
    const {imageUrl, isLocal} = useGamePresentation();
    if (!series?.length) return null;
    const {earlier, later, currentRelease} = adjacentGames(series, id, release);
    if (!earlier && !later) return null;

    function row(game: SeriesGame, previous: boolean) {
        const uri = imageUrl(game.background_image);
        return (
            <Pressable onPress={() => onOpen(game)} accessibilityRole="button"
                       style={({pressed}) => [styles.item, {backgroundColor: c.backgroundModal, opacity: pressed ? 0.7 : 1}]}>
                {uri && <Image source={{uri}} style={styles.poster} contentFit="contain" cachePolicy={isLocal ? "memory" : "memory-disk"}/>}
                <View style={{flex: 1, gap: 5}}>
                    <Text style={[styles.caption, {color: c.accent}]}>
                        {t(previous ? "gameDetails.earlier" : "gameDetails.later")} · {game.released?.slice(0, 4)}
                    </Text>
                    <Text style={[styles.title, {color: c.text}]}>{game.name}</Text>
                </View>
                <SymbolView name="chevron.right" size={14} tintColor={c.secondaryText}/>
            </Pressable>
        );
    }

    return (
        <View style={{gap: 8, marginTop: 8}}>
            <Text accessibilityRole="header" style={{fontSize: 14, color: c.secondaryText}}>{t("gameDetails.seriesSection")}</Text>
            {earlier && row(earlier, true)}
            <View style={styles.anchor}>
                <SymbolView name="circle.inset.filled" size={12} tintColor={c.accent}/>
                <Text style={[styles.caption, {flex: 1, color: c.secondaryText}]}>
                    {title}{currentRelease ? " · " + currentRelease.slice(0, 4) : ""}
                </Text>
            </View>
            {later && row(later, false)}
        </View>
    );
}

const styles = StyleSheet.create({
    item: {flexDirection: "row", alignItems: "center", gap: 12, padding: 10, borderRadius: 14, minHeight: 64},
    poster: {width: 48, height: 64, borderRadius: 6},
    title: {fontSize: 15, fontWeight: "600"},
    caption: {fontSize: 13, fontWeight: "600"},
    anchor: {flexDirection: "row", alignItems: "center", paddingLeft: 12, gap: 8},
});
