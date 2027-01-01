import {useEffect, useMemo, useState} from "react";
import {ActivityIndicator, Pressable, Text, View} from "react-native";
import {useIsFocused, useRouter} from "expo-router";
import {useTranslation} from "react-i18next";
import type {Game} from "@/common/Game";
import {CatalogGameCard} from "@/components/CatalogGameCard";
import type {CatalogResult} from "@/components/CatalogPreview";
import {useTheme} from "@/context/theme";
import {getGameProfile, getSimilarGames} from "@/services/gamesApi";
import {getIgdbProfile, getIgdbSimilarGames, IgdbCredentialsMissing} from "@/services/igdbApi";
import {catalogGrid, matchesSavedGame} from "@/utils/catalog";
import {catalogIndex} from "@/utils/library";

type Props = {active: boolean; id: string; local: boolean; saved?: Game; games: Game[]};
type Result = {items: CatalogResult[]} | {error: string; setup: boolean};

async function loadSimilar(id: string, local: boolean, saved: Game | undefined, signal: AbortSignal) {
    if (saved) {
        const profile = await (local ? getIgdbProfile : getGameProfile)(id, signal);
        if (!matchesSavedGame(saved, profile)) return [];
    }
    const {results} = await (local ? getIgdbSimilarGames : getSimilarGames)(id, signal);
    const seen = new Set([id]);
    return results.filter((item: CatalogResult) => {
        const key = String(item.id);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

export default function SimilarGames({active, id, local, saved, games}: Props) {
    const focused = useIsFocused();
    const router = useRouter();
    const {t} = useTranslation();
    const {themeColors: c} = useTheme();
    const [width, setWidth] = useState(0);
    const numericRecord = saved && !String(saved.game_id).startsWith("igdb-") ? saved : undefined;
    const matchKey = JSON.stringify([id, numericRecord?.title, numericRecord?.releaseDate]);
    const [cached, setResult] = useState<Result & {matchKey: string}>();
    const result = cached?.matchKey === matchKey ? cached : undefined;
    const library = useMemo(() => active ? catalogIndex(games, local) : null, [active, games, local]);
    const settled = !!result && ("items" in result || !result.setup);

    useEffect(() => {
        if (!active || !focused || settled) return;
        const controller = new AbortController();
        const {signal} = controller;
        const timer = setTimeout(() => {
            controller.abort();
            setResult({matchKey, error: "ui.network", setup: false});
        }, 15000);
        loadSimilar(id, local, numericRecord, signal).then(items => {
            if (!signal.aborted) setResult({matchKey, items});
        }).catch(error => {
            if (signal.aborted) return;
            const setup = error instanceof IgdbCredentialsMissing || /igdbCredentials|igdbToken/.test(error?.message);
            const message = setup ? "ui.credentials" : /network|fetch|offline|timeout/i.test(error?.message) ? "ui.network" : "ui.service";
            setResult({matchKey, error: message, setup});
        }).finally(() => clearTimeout(timer));
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [active, focused, id, local, matchKey, numericRecord, settled]);

    if (!active) return null;
    if (!result) return <ActivityIndicator accessibilityLabel={t("catalog.loading")} color={c.accent}/>;
    if ("error" in result) return <View>
        <Text accessibilityRole="alert" style={{color: c.secondaryText}}>{t(result.error)}</Text>
        <Pressable accessibilityRole="button" style={{minHeight: 44, justifyContent: "center"}} onPress={() => {
            if (result.setup) router.push({pathname: "/settings/local-mode", params: {igdb: "1"}});
            else setResult(undefined);
        }}>
            <Text style={{color: c.accent}}>{t(result.setup ? "catalog.setup" : "ui.retry")}</Text>
        </Pressable>
    </View>;
    if (!result.items.length) return <Text style={{color: c.secondaryText}}>{t("catalog.noSimilar")}</Text>;

    const {gap, cardWidth} = catalogGrid(width);
    return <View onLayout={event => setWidth(event.nativeEvent.layout.width)} style={{flexDirection: "row", flexWrap: "wrap", gap}}>
        {width > 0 && result.items.map(item => (
            <View key={item.id} style={{width: cardWidth}}>
                <CatalogGameCard push item={item} owned={!!library?.has(String(item.id))} local={local}/>
            </View>
        ))}
    </View>;
}
