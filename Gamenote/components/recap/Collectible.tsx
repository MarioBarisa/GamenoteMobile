import {useEffect, useRef, useState} from "react";
import {ActivityIndicator, Pressable, Share, StyleSheet, Text, View} from "react-native";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import type Svg from "react-native-svg";
import type {File} from "expo-file-system";
import type {Review} from "@/services/recap/model";
import {formatters, highlight, type Palette} from "@/services/recap/style";
import {cardImage, cardSize, preparePng, savePng} from "@/services/recap/png";
import {removeCachedPhoto} from "@/services/localPhotos";
import {Arrival} from "./Arrival";
import {Card} from "./Card";

type Props = {
    review: Review; colors: Palette; account: string; reduced: boolean;
    avatar?: Uint8Array | string | null; local: boolean;
};

function useImage(slot: "poster" | "avatar", source: Props["avatar"], local: boolean) {
    const [image, setImage] = useState<string>();
    const [ready, setReady] = useState(!source);
    useEffect(() => {
        if (!source || ready) return;
        const controller = new AbortController();
        const {signal} = controller;
        function fallback() {
            if (signal.aborted) return;
            controller.abort();
            setImage(undefined);
            setReady(true);
        }
        const timeout = setTimeout(fallback, slot === "avatar" ? 5000 : 4500);
        void cardImage(slot, source, local, signal).then(uri => {
            if (!uri) fallback();
            else if (!signal.aborted) setImage(uri);
        }).catch(fallback);
        return () => { controller.abort(); clearTimeout(timeout); };
    }, [slot, source, local, ready]);
    return {image, ready, loaded: () => setReady(true)};
}

export function Collectible({review, colors, account, reduced, avatar, local}: Props) {
    const {t, i18n} = useTranslation();
    const {number} = formatters(i18n.language, review.year);
    const [width, setWidth] = useState(0);
    const [file, setFile] = useState<File>();
    const [error, setError] = useState("");
    const [busy, setBusy] = useState<"download" | "share" | null>(null);
    const [attempt, setAttempt] = useState(0);
    const svg = useRef<Svg>(null);
    const game = highlight(review)?.game;
    const profile = useImage("avatar", avatar, local);
    const cover = useImage("poster", review.preview ? null : local ? game?.id : game?.image, local);
    const ready = profile.ready && cover.ready && width > 0;
    useEffect(() => {
        if (!ready) return;
        let active = true;
        let prepared: File | undefined;
        const frame = requestAnimationFrame(() => {
            if (!svg.current) return;
            void preparePng(svg.current, review.year).then(result => {
                if (!active) return removeCachedPhoto(result);
                prepared = result;
                setFile(result);
            }).catch(() => { if (active) setError("recap.exportFailed"); });
        });
        return () => {
            active = false;
            cancelAnimationFrame(frame);
            if (prepared) removeCachedPhoto(prepared);
        };
    }, [ready, review.year, attempt]);

    async function send(share: boolean) {
        setError("");
        if (!file) {
            setAttempt(n => n + 1);
            return;
        }
        setBusy(share ? "share" : "download");
        try {
            if (share) await Share.share({url: file.uri});
            else await savePng(file, review.year);
        } catch (reason) {
            if (!/cancel/i.test(String(reason))) setError(share ? "recap.shareFailed" : "recap.exportFailed");
        } finally { setBusy(null); }
    }

    const actions = ["download", "share"] as const;
    return <View style={styles.container}>
        <View style={{width: "100%", aspectRatio: 1}} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
            {width > 0 && <Arrival width={width} reduced={reduced} base={colors.base}>
                <View accessible collapsable={false} accessibilityLabel={[t("recap.collectible"), review.year, account,
                    game?.title, t("recap.playtime"), t("recap.hoursShort", {hours: number(review.totals.hours)}),
                    t("recap.started"), review.totals.started,
                    t("recap.finished"), review.totals.finished].join(" · ")}
                    style={{width: cardSize, height: cardSize, transform: [{scale: width / cardSize}]}}>
                    <Card svg={svg} review={review} account={account} size={cardSize} colors={colors}
                        avatar={profile.image} poster={cover.image} loaded={slot => (slot === "avatar" ? profile : cover).loaded()}/>
                </View>
            </Arrival>}
        </View>
        <View style={{flexDirection: width >= 480 ? "row" : "column", gap: 10}}>
            {actions.map(action => {
                const share = action === "share";
                const retry = !file && !!error && !share;
                const disabled = !!busy || (!file && !retry);
                const loading = busy === action || (!file && !error && !share);
                const label = t(retry ? "recap.retry" : "recap." + action);
                const color = share ? colors.ink[0] : "#ffffff";
                return <Pressable key={action} accessibilityRole="button" disabled={disabled}
                    accessibilityState={{busy: loading, disabled}} accessibilityLabel={label} onPress={() => send(share)}
                    style={({pressed}) => [styles.action, width >= 480 && {flex: 1}, {
                        opacity: pressed || (disabled && !loading) ? 0.55 : 1,
                        backgroundColor: share ? colors.ink[0] + "1c" : colors.primary,
                    }]}>
                    {loading ? <ActivityIndicator size="small" color={color}/> :
                        <SymbolView name={retry ? "arrow.clockwise" : share ? "square.and.arrow.up" : "arrow.down.to.line"}
                            tintColor={color} size={18} weight="semibold"/>}
                    <Text style={{color, fontSize: 16, fontWeight: "600", flexShrink: 1, textAlign: "center"}}>{label}</Text>
                </Pressable>;
            })}
        </View>
        {!!error && <Text accessibilityRole="alert" style={{textAlign: "center", color: colors.text}}>{t(error)}</Text>}
    </View>;
}

const styles = StyleSheet.create({
    container: {width: "100%", maxWidth: 576, alignSelf: "center", gap: 24},
    action: {flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8,
        minHeight: 48, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 16},
});
