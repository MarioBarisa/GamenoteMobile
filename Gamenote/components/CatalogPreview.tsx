import {useEffect, useState} from "react";
import {StyleSheet, Text, View} from "react-native";
import {Image} from "expo-image";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";
import {gameDate} from "@/common/StatusCommons";
import {getGameDetails} from "@/services/gamesApi";
import {catalogScoreColor} from "@/utils/catalog";
import {platformNames} from "@/components/GameMetadata";

export type CatalogResult = {
    id: number | string;
    name: string;
    background_image?: string;
    background_image_additional?: string;
    released?: string;
    igdb_rating?: number;
    metacritic?: number;
    genres?: {name: string}[];
    publishers?: {name: string}[];
    platforms?: {platform: {name: string}}[];
    description_raw?: string;
    esrb_rating?: {name: string};
    short_screenshots?: {image: string}[];
};

export const CATALOG_PREVIEW_HEIGHT = 410;

type Props = {item: CatalogResult; owned: boolean; local: boolean};

export default function CatalogPreview({item, local, owned}: Props) {
    const {themeColors: c, theme} = useTheme();
    const {t, i18n} = useTranslation();
    const [details, setDetails] = useState<CatalogResult | null>(null);
    const [restricted, setRestricted] = useState(false);
    const id = String(item.id);

    // Expo montira pregled tek na pritisak
    useEffect(() => {
        if (local) return;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        getGameDetails(id, controller.signal, true).then(result => {
            if (!controller.signal.aborted && result) setDetails(result);
        }).catch(error => {
            if (!controller.signal.aborted && error?.message === "catalogRestricted") setRestricted(true);
        }).finally(() => clearTimeout(timer));
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [id, local]);

    if (restricted) {
        return <View style={[styles.page, {backgroundColor: c.background}]}>
            <Text style={{color: c.text, textAlign: "center"}}>{t("gameDetails.notFound")}</Text>
        </View>;
    }

    const game = details && String(details.id) === id ? {...item, ...details} : item;
    const cover = game.background_image ?? item.background_image_additional;
    const scene = game.background_image_additional ?? game.short_screenshots?.[0]?.image ?? item.short_screenshots?.[0]?.image;
    const score = local ? game.igdb_rating : game.metacritic;
    const date = gameDate(game.released)?.toLocaleDateString(i18n.language);
    const genres = game.genres?.map(value => value.name).join(" · ");
    const platforms = platformNames(game.platforms?.map(value => value.platform.name) ?? []).join(" · ");
    const publisher = game.publishers?.[0]?.name;
    const esrb = game.esrb_rating?.name;
    const cachePolicy = local ? "memory" : "memory-disk";

    return (
        <View style={[styles.page, {backgroundColor: theme === "dark" ? "#1C1C1E" : c.background}]}>
            <View style={[styles.row, {gap: 14}]}>
                {cover && <Image style={styles.cover} source={{uri: cover}} contentFit="contain" cachePolicy={cachePolicy}/>}
                <View style={{flex: 1, minWidth: 0, gap: 5}}>
                    <Text style={{width: "100%", color: c.text, fontSize: 18, fontWeight: "700"}} numberOfLines={4}
                          adjustsFontSizeToFit minimumFontScale={0.82}>{game.name}</Text>
                    {!!publisher && <Text style={{color: c.secondaryText, fontSize: 14}} numberOfLines={1}>{publisher}</Text>}
                    {!!date && <View style={styles.row}>
                        <SymbolView name="calendar" size={14} tintColor={c.secondaryText}/>
                        <Text style={{color: c.text, fontSize: 13}}>{date}</Text>
                    </View>}
                    {!!score && <Text style={[styles.score, {color: catalogScoreColor(score, theme)}]}>
                        {local ? "IGDB" : "Metacritic"} · {score}
                    </Text>}
                </View>
            </View>
            {(owned || !!esrb) && <View style={styles.row}>
                {owned && <>
                    <SymbolView name="checkmark.seal.fill" size={16} tintColor={c.accent}/>
                    <Text style={[styles.caption, {color: c.accent}]}>{t("search.inLibrary")}</Text>
                </>}
                {!!esrb && <Text numberOfLines={1} style={[styles.caption, {marginLeft: "auto", color: c.secondaryText}]}>ESRB · {esrb}</Text>}
            </View>}
            {!!genres && <View style={styles.row}>
                <SymbolView name="tag.fill" size={15} tintColor={c.secondaryText}/>
                <Text style={[styles.caption, {color: c.text}]} numberOfLines={2}>{genres}</Text>
            </View>}
            {!!platforms && <View style={styles.row}>
                <SymbolView name="gamecontroller.fill" size={16} tintColor={c.secondaryText}/>
                <Text style={[styles.caption, {color: c.text}]} numberOfLines={2}>{platforms}</Text>
            </View>}
            {!!game.description_raw && <Text style={{fontSize: 14, lineHeight: 19, color: c.text, flexShrink: 1}}
                                             numberOfLines={scene ? 4 : 7}>{game.description_raw}</Text>}
            {scene && scene !== cover && <Image source={{uri: scene}} style={styles.scene} contentFit="cover" cachePolicy={cachePolicy}/>}
        </View>
    );
}

const styles = StyleSheet.create({
    page: {height: CATALOG_PREVIEW_HEIGHT, maxHeight: "100%", width: 328, maxWidth: "100%", overflow: "hidden", padding: 16, gap: 10, justifyContent: "center"},
    row: {flexDirection: "row", alignItems: "center", gap: 7},
    cover: {width: 96, aspectRatio: 3 / 4, borderRadius: 9},
    score: {fontWeight: "700", fontSize: 14},
    caption: {flexShrink: 1, fontSize: 13, fontWeight: "600"},
    scene: {flex: 1, borderRadius: 10, maxHeight: 160},
});
