import {useEffect, useRef, useState} from "react";
import {ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import {router, useLocalSearchParams} from "expo-router";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import Animated, {FadeInDown, FadeInUp, ZoomIn} from "react-native-reanimated";
import {useAuth} from "@/context/auth";
import {useTheme} from "@/context/theme";
import {useLocalMode} from "@/context/localMode";
import {loadRecap, useRecap} from "@/context/recap";
import {loadShareSettings} from "@/services/libraryShare";
import {chapters, type Review} from "@/services/recap/model";
import type {Source} from "@/services/recap/source";
import {chapterAccent, palette, publicRecapLabel, type Palette} from "@/services/recap/style";
import {useRecapMotion} from "@/components/recap/useRecapMotion";
import {Intro, Sky} from "@/components/recap/Arcade";
import {Collectible} from "@/components/recap/Collectible";
import {Games} from "@/components/recap/Games";
import {Months, Numbers, Taste} from "@/components/recap/Statistics";

const icons = {
    start: "flag.fill", numbers: "bolt.fill", months: "flame.fill", taste: "bookmark.fill",
    surprises: "medal.fill", favorite: "trophy.fill", finale: "trophy.fill", collectible: "crown.fill",
} as const;

function close() {
    if (router.canGoBack()) router.back();
    else router.replace("/home");
}

export default function RecapModal() {
    const {edition} = useLocalSearchParams<{edition?: string}>();
    const recap = useRecap();
    const {theme, themeColors} = useTheme();
    const {t} = useTranslation();
    const source = recap?.edition === edition ? recap?.source : null;
    const colors = palette(source?.year ?? 2026, theme === "dark");
    const reduced = useRecapMotion();
    return <SafeAreaView style={{flex: 1, backgroundColor: themeColors.background}} onAccessibilityEscape={close}>
        {source ? <LoadReview key={edition} source={source} colors={colors} reduced={reduced}/> :
            <Text style={[styles.message, {color: colors.text}]}>{t("recap.unavailable")}</Text>}
    </SafeAreaView>;
}

function LoadReview({source, colors, reduced}: {source: Source; colors: Palette; reduced: boolean}) {
    const {t} = useTranslation();
    const {avatarUrl} = useAuth();
    const {document, avatar} = useLocalMode();
    const [result, setResult] = useState<{review: Review; publicLabel: string; version: number}>();
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    const local = !!source.localGames;
    const localAvatar = local ? avatar : undefined;
    useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        const timer = setTimeout(() => {
            const account = local || source.preview ? null : loadShareSettings(source.owner, signal).catch(() => null);
            void Promise.all([loadRecap(source, "full", signal), account]).then(([review, settings]) => {
                if (signal.aborted) return;
                if (review && review !== true) {
                    setResult(previous => ({review, publicLabel: publicRecapLabel(settings), version: (previous?.version ?? 0) + 1}));
                } else {
                    setResult(undefined);
                    setError("recap.unavailable");
                }
            }).catch(() => {
                if (!signal.aborted) { setResult(undefined); setError("recap.failed"); }
            });
        }, 250);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [attempt, source, local, localAvatar]);
    if (!result) return <View style={{flex: 1, alignItems: "center", justifyContent: "center"}}>
        {!error && <ActivityIndicator color={colors.ink[0]}/>}
        <Text style={[styles.message, {color: colors.text}]}>{t(error || "recap.loading")}</Text>
        {error === "recap.failed" && <Pressable onPress={() => { setError(""); setAttempt(n => n + 1); }} accessibilityRole="button">
            <Text style={{color: colors.ink[0], fontSize: 17, fontWeight: "600"}}>{t("recap.retry")}</Text>
        </Pressable>}
    </View>;
    const label = local ? document?.profile.name || t("screens.localMode.localProfile") : result.publicLabel;
    return <Experience review={result.review} reduced={reduced} colors={colors} local={local} version={result.version}
        account={source.preview ? "@preview" : label} avatar={source.preview ? undefined : local ? avatar : avatarUrl}/>;
}

function Experience({review, colors, reduced, local, account, avatar, version}: {
    review: Review; colors: Palette; reduced: boolean; local: boolean; account: string; avatar?: string | Uint8Array | null; version: number;
}) {
    const {t, i18n} = useTranslation();
    const pages = chapters(review);
    const [chapter, setChapter] = useState("hero");
    const [backward, setBackward] = useState(false);
    const index = Math.max(0, pages.indexOf(chapter));
    const page = pages[index];
    const touch = useRef<{x: number; y: number} | null>(null);
    const accent = chapterAccent(page, colors);
    const complete = useRecap()?.complete;
    useEffect(() => {
        if (page === "collectible") complete?.();
    }, [page, complete]);
    const props = {review, colors, reduced};
    function move(step: number) {
        const target = pages[index + step];
        if (!target) return;
        setBackward(step < 0);
        setChapter(target);
    }
    const intro = page === "hero";
    const entering = backward ? FadeInUp : FadeInDown;
    return <>
        <View style={{flex: 1, overflow: "hidden"}}>
            <Sky key={`sky-${reduced}`} colors={colors} reduced={reduced} page={page}/>
            <ScrollView key={`chapter-${page}-${reduced}`} alwaysBounceVertical={false} directionalLockEnabled
                contentContainerStyle={{flexGrow: 1}}
                onTouchStart={({nativeEvent: e}) => { touch.current = e.touches.length === 1 ? {x: e.pageX, y: e.pageY} : null; }}
                onTouchCancel={() => { touch.current = null; }}
                onTouchEnd={({nativeEvent: e}) => {
                    const start = touch.current;
                    touch.current = null;
                    if (!start) return;
                    const dx = e.pageX - start.x, dy = e.pageY - start.y;
                    if (Math.abs(dx) >= 55 && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1);
                }}>
                {intro ? <Intro colors={colors} reduced={reduced} year={review.year} preview={review.preview}/> :
                    <Animated.View entering={reduced || page === "collectible" ? undefined : entering.duration(240)} style={styles.content}>
                        <View style={[styles.row, {marginBottom: 8}]}>
                            <Animated.View entering={reduced ? undefined : ZoomIn.duration(540)}>
                                <View style={[styles.emblem, {backgroundColor: accent + (colors.dark ? "2e" : "1a")}]}>
                                    <SymbolView name={icons[page as keyof typeof icons]} size={20} tintColor={accent}/>
                                </View>
                            </Animated.View>
                            <Text accessibilityRole="header" style={[styles.title, {color: colors.text}]}>{t("recap." + page)}</Text>
                        </View>
                        {page === "numbers" ? <Numbers {...props}/> :
                            page === "months" ? <Months {...props}/> :
                            page === "taste" ? <Taste {...props}/> :
                            page === "collectible" ? <Collectible {...props} account={account} avatar={avatar} local={local}
                                key={[colors.base, i18n.language, version, account, typeof avatar === "string" ? avatar : avatar?.length].join("|")}/> :
                            <Games {...props} page={page} local={local}/>}
                    </Animated.View>}
            </ScrollView>
        </View>
        <View style={{gap: 8, paddingVertical: 10, paddingHorizontal: 16, borderTopWidth: 1, borderColor: colors.divider}}>
            <View style={[styles.row, {gap: 4}]}>
                {pages.map((item, i) => <View key={item} style={{flex: 1, borderRadius: 4, height: 6,
                    backgroundColor: i <= index ? colors.ink[0] : colors.divider, shadowColor: colors.ink[1],
                    shadowOpacity: i === index && colors.dark ? .45 : 0, shadowRadius: 6, shadowOffset: {width: 0, height: 0}}}/>)}
                <Text accessibilityLiveRegion="polite" style={{marginLeft: 6, color: colors.text}}>{index + 1} / {pages.length}</Text>
            </View>
            <View style={[styles.row, {justifyContent: "space-between"}]}>
                {[-1, 1].map(step => {
                    const color = step < 0 ? colors.text : "#ffffff";
                    const finish = step > 0 && page === "collectible";
                    const disabled = !finish && !pages[index + step];
                    const label = step < 0 ? "recap.back" : finish ? "recap.close" : "recap.next";
                    return <Pressable key={step} onPress={finish ? close : () => move(step)} disabled={disabled} accessibilityRole="button"
                        style={({pressed}) => [styles.row, styles.button, {backgroundColor: step < 0 ? "transparent" : colors.primary,
                            opacity: disabled ? .32 : pressed ? .6 : 1}]}>
                        {step < 0 && <SymbolView name="chevron.left" size={14} tintColor={color}/>}
                        <Text style={{color, fontWeight: "700"}}>{t(label)}</Text>
                        {step > 0 && <SymbolView name={finish ? "checkmark" : "chevron.right"} size={14} tintColor={color}/>}
                    </Pressable>;
                })}
            </View>
        </View>
    </>;
}

const styles = StyleSheet.create({
    message: {padding: 20, textAlign: "center"},
    row: {flexDirection: "row", alignItems: "center", gap: 12},
    button: {paddingHorizontal: 14, minHeight: 42, borderRadius: 10, gap: 6},
    content: {
        width: "100%", maxWidth: 680, alignSelf: "center", gap: 12,
        paddingHorizontal: 18, paddingTop: 48, paddingBottom: 32,
    },
    title: {fontSize: 24, fontWeight: "900", letterSpacing: -.6, flex: 1},
    emblem: {width: 36, height: 36, alignItems: "center", justifyContent: "center", borderRadius: 12, transform: [{rotate: "-7deg"}]},
});
