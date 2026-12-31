import {useEffect, useState} from "react";
import {ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Text, View, useWindowDimensions} from "react-native";
import {useIsFocused, useRouter} from "expo-router";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";
import {useLocalMode} from "@/context/localMode";
import type {Game} from "@/common/Game";
import {getGameProfile} from "@/services/gamesApi";
import {getIgdbProfile, hasIgdbCredentials, IgdbCredentialsMissing} from "@/services/igdbApi";
import {formatHours, matchesSavedGame, savedCatalogId, type AdditionalInfo} from "@/utils/catalog";
import {CatalogIcon} from "@/components/GameMetadata";

const durations = [
    ["story", "game-icons:open-book"], ["extras", "mdi:puzzle-outline"], ["complete", "mdi:trophy-outline"],
] as const;
const fields = [
    ["modes", "mdi:account-group"], ["perspectives", "eye"], ["themes", "game-icons:open-book"],
    ["type", "game-icons:gamepad"], ["developers", "mdi:strategy"], ["engines", "mdi:cube-outline"],
] as const;

type Props = {active: boolean; local: boolean; saved?: Game; id?: string; initial?: AdditionalInfo};
type Result = {info?: AdditionalInfo; error?: string; setup?: boolean; retrying?: boolean};

export default function AdditionalGameInfo({active, local, saved, id, initial}: Props) {
    const focused = useIsFocused();
    const router = useRouter();
    const {document} = useLocalMode();
    const {themeColors: c, theme} = useTheme();
    const {t, i18n} = useTranslation();
    const [result, setResult] = useState<Result>({info: initial});
    const {fontScale, width} = useWindowDimensions();
    const space = (width - 50) / fontScale;
    const mirrored = active && local && saved?.db_id && !String(saved.game_id).startsWith("igdb-") &&
        Object.values(document?.mirrors ?? {}).some(mirror => Object.values(mirror.games).some(row => row.id === saved.db_id));
    const gameId = saved ? savedCatalogId(saved, local, !!mirrored) : id;

    const settled = !result.retrying && !result.setup && !!(result.info || result.error);
    const previous = result.info;
    useEffect(() => {
        if (!focused || !active || !gameId || settled) return;
        const controller = new AbortController();
        const {signal} = controller;
        const timer = setTimeout(() => {
            controller.abort();
            setResult({info: previous, error: "ui.network"});
        }, 15000);
        async function load(target: string) {
            if (local && !await hasIgdbCredentials()) throw new IgdbCredentialsMissing();
            signal.throwIfAborted();
            return local ? getIgdbProfile(target, signal) : getGameProfile(target, signal);
        }
        load(gameId).then(info => {
            if (!signal.aborted) setResult({info});
        }).catch(error => {
            if (signal.aborted) return;
            if (error instanceof IgdbCredentialsMissing) setResult({error: "catalog.credentials", setup: true});
            else if (local && /igdbCredentials|igdbToken/.test(error?.message)) setResult({error: "ui.credentials", setup: true});
            else if (/catalogRestricted|catalogNotFound/.test(error?.message)) setResult({error: "gameDetails.notFound"});
            else setResult({info: previous, error: /network|fetch|offline|timeout/i.test(error?.message) ? "ui.network" : "ui.service"});
        }).finally(() => clearTimeout(timer));
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [active, focused, gameId, local, settled, previous]);

    if (!active) return null;
    const {error, setup, retrying} = result;
    const mismatch = saved && result.info && !matchesSavedGame(saved, result.info);
    const info = mismatch ? undefined : result.info;
    const website = info?.website;
    const empty = mismatch || !gameId || (info && !info.partial && !website && !info.seconds.some(Boolean) && !Object.values(info.fields).some(Boolean));
    const message = retrying ? undefined : error ?? (info?.partial ? "catalog.partial" : empty ? "catalog.empty" : undefined);
    const retry = message && message !== "catalog.empty" && message !== "gameDetails.notFound";
    const secondary = theme === "light" ? "#62626B" : c.secondaryText;
    const label = [styles.label, {color: secondary}];
    return (
        <View style={styles.content}>
            {gameId && !empty && (retrying || (!info && !error)) && <ActivityIndicator accessibilityLabel={t("catalog.loading")} color={c.accent}/>}
            {info && <>
                {info.seconds.some(Boolean) && <>
                    <View style={styles.row} accessibilityRole="header" accessible>
                        <CatalogIcon name="clock" color={c.text}/>
                        <Text style={[styles.value, {color: c.text}]}>{t("catalog.duration")}</Text>
                    </View>
                    <View style={{flexDirection: space >= 285 ? "row" : "column", gap: 8}}>
                        {durations.map(([key, icon], index) => {
                            const seconds = info.seconds[index];
                            if (!seconds) return null;
                            return <View accessible key={key} style={[styles.cell, space >= 285 && styles.duration]}>
                                <View style={styles.row}>
                                    <CatalogIcon name={icon} color={secondary} size={16}/>
                                    <Text style={label}>{t("catalog." + key)}</Text>
                                </View>
                                <Text style={[styles.time, {color: c.text}]}>
                                    {t("catalog.hours", {hours: formatHours(seconds, i18n.language)})}
                                </Text>
                            </View>;
                        })}
                    </View>
                </>}
                <View style={styles.grid}>
                    {fields.map(([key, icon]) => {
                        const value = info.fields[key] || (key === "engines" && t("catalog.noEngine"));
                        if (!value) return null;
                        return <View accessible key={key} style={[styles.cell, {width: space >= 300 ? "48%" : "100%"}]}>
                            <View style={styles.row}>
                                <CatalogIcon name={icon} color={secondary}/>
                                <Text style={label}>{t("catalog." + key)}</Text>
                            </View>
                            <Text selectable style={[styles.value, {color: c.text}]}>{value}</Text>
                        </View>;
                    })}
                </View>
                {website && <Pressable accessibilityRole="link" style={[styles.row, styles.action]}
                    onPress={() => Linking.openURL(website).catch(() => Alert.alert(t("settings.privacySupport.openError")))}>
                    <CatalogIcon name="globe" color={c.accent}/>
                    <Text style={[styles.value, {color: c.accent}]}>{t("catalog.website")}</Text>
                    <CatalogIcon name="arrow" color={c.accent} size={16}/>
                </Pressable>}
            </>}
            {message && <View>
                <Text accessibilityRole="alert" style={label}>{t(message)}</Text>
                {retry && <Pressable accessibilityRole="button" style={styles.action} onPress={() => {
                    if (setup) router.push({pathname: "/settings/local-mode", params: {igdb: "1"}});
                    else setResult({info, retrying: true});
                }}>
                    <Text style={[styles.value, {color: c.accent}]}>{t(setup ? "catalog.setup" : "ui.retry")}</Text>
                </Pressable>}
            </View>}
        </View>
    );
}

const styles = StyleSheet.create({
    content: {gap: 14},
    grid: {flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 16},
    row: {flexDirection: "row", alignItems: "center", gap: 5},
    action: {alignSelf: "flex-start", maxWidth: "100%", justifyContent: "center", minHeight: 44},
    cell: {minWidth: 0, gap: 5},
    duration: {flex: 1, justifyContent: "space-between"},
    label: {fontSize: 13, flexShrink: 1},
    value: {fontSize: 15, fontWeight: "600", flexShrink: 1},
    time: {fontSize: 19, fontWeight: "700", fontVariant: ["tabular-nums"]},
});
