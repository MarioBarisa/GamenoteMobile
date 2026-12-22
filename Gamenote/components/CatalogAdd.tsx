import {useEffect, useState, type ReactNode} from "react";
import {ActivityIndicator, Pressable, Text, View} from "react-native";
import {useTranslation} from "react-i18next";
import {useGamePresentation} from "@/context/localMode";
import {useTheme} from "@/context/theme";
import {getGameDetails, getGameScreenshots, getGameSeries} from "@/services/gamesApi";
import {getIgdbGame, getIgdbSeries} from "@/services/igdbApi";
import {catalogGame, catalogId, catalogItem, screenshots, seriesItems} from "@/utils/catalog";

export async function fetchCatalogGame(id: string, local: boolean, signal: AbortSignal) {
    if (!catalogId(id, local)) throw new Error("catalogRestricted");
    const [details, shots, series] = await Promise.all([
        local ? getIgdbGame(id, signal) : getGameDetails(id, signal, true),
        local ? [] : getGameScreenshots(id, signal),
        local ? getIgdbSeries(id, signal).catch(() => []) : getGameSeries(id, signal).then(data => data.results),
    ]);
    signal.throwIfAborted();
    const item = catalogItem(details, local);
    if (!item || String(item.id) !== id) throw new Error("catalogRestricted");
    const urls = screenshots(local ? item.short_screenshots : shots).map(shot => shot.image);
    return catalogGame(item, item, urls, seriesItems(series));
}

export default function CatalogAdd({id, render}: {id: string; render: (value: string) => ReactNode}) {
    const {isLocal, canEditLibrary} = useGamePresentation();
    const {themeColors: c} = useTheme();
    const {t} = useTranslation();
    const [game, setGame] = useState<string>();
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    const valid = canEditLibrary && catalogId(id, isLocal);

    useEffect(() => {
        if (!valid) return;
        const controller = new AbortController();
        const timer = setTimeout(() => {
            controller.abort();
            setError("ui.network");
        }, 15000);
        fetchCatalogGame(id, isLocal, controller.signal).then(result => {
            if (!controller.signal.aborted) setGame(JSON.stringify(result));
        }).catch(reason => {
            if (!controller.signal.aborted) setError(reason?.message === "catalogRestricted" ? "gameDetails.notFound" : "ui.service");
        }).finally(() => clearTimeout(timer));
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [valid, isLocal, id, attempt]);

    if (valid && game) return render(game);
    const message = valid ? error : "gameDetails.notFound";
    return (
        <View style={{flex: 1, justifyContent: "center", alignItems: "center", padding: 24, backgroundColor: c.backgroundModal}}>
            {message ? <Text style={{color: c.text, textAlign: "center"}}>{t(message)}</Text> : <ActivityIndicator color={c.accent}/>}
            {message && message !== "gameDetails.notFound" ? (
                <Pressable accessibilityRole="button" onPress={() => {setError(""); setAttempt(value => value + 1);}}>
                    <Text style={{color: c.accent, fontWeight: "600", padding: 16}}>{t("ui.retry")}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}
