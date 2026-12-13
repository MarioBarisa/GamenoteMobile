import {useEffect} from "react";
import {Image, StyleSheet, Text, View, useWindowDimensions} from "react-native";
import {useTranslation} from "react-i18next";
import Animated, {cancelAnimation, Easing, FadeIn, FadeOut, interpolate, useAnimatedProps, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming, type SharedValue} from "react-native-reanimated";
import Svg, {Defs, G, LinearGradient, Path, RadialGradient, Rect, Stop, Text as SvgText} from "react-native-svg";
import {chapterAccent, type Palette} from "@/services/recap/style";
import {heart, pad, star} from "./shapes";

const margins = [[4, 25], [76, 4], [91, 13], [3, 59], [9, 80], [95, 77], [52, 8], [96, 42]];
const marks = [[13, 22], [79, 15], [90, 26], [7, 59], [10, 80], [91, 77], [31, 11], [69, 84]];
const Stroke = Animated.createAnimatedComponent(Path);
const Gradient = Animated.createAnimatedComponent(LinearGradient);

export function useProgress(duration: number, reduced: boolean, delay = 0, loop = false) {
    const progress = useSharedValue(reduced ? 1 : 0);
    useEffect(() => {
        if (reduced) return;
        const motion = withTiming(1, {duration, easing: Easing.linear});
        progress.set(withDelay(delay, loop ? withRepeat(motion, -1, true) : motion));
        return () => cancelAnimation(progress);
    }, [duration, reduced, delay, loop, progress]);
    return progress;
}

function Mark({index, color, reduced, intro, drift}: {
    index: number; color: string; reduced: boolean; intro: boolean; drift: SharedValue<number>;
}) {
    const [x, y] = (intro ? marks : margins)[index];
    const value = useProgress(1000, reduced, index * 75);
    const style = useAnimatedStyle(() => {
        const progress = value.get();
        const angle = drift.get() * Math.PI + index * 2.4;
        const light = reduced ? 0 : Math.sin(angle);
        return {
            opacity: (intro ? 0.75 : 0.44) * (1 + 0.22 * light) * Math.min(1, progress * 3),
            transform: [
                {translateX: reduced ? 0 : 4 * Math.cos(angle)},
                {translateY: 6 * light},
                {scale: interpolate(progress, [0, .55, 1], [0, 1.25, 1]) * (intro ? 1 : 0.77)},
                {rotateZ: (index % 2 ? 12 : -14) - 45 * (1 - progress) + light * 6 + "deg"},
            ],
        };
    });
    return <Animated.View style={[style, {position: "absolute", left: `${x}%`, top: `${y}%`, margin: -8}]}>
        <Svg width={17} height={17} viewBox="0 0 32 32"><Path fill={color} d={[pad, star, heart, star, heart, pad, star, star][index]}/></Svg>
    </Animated.View>;
}

export function Intro({colors, year, preview, reduced}: {colors: Palette; year: number; preview?: boolean; reduced: boolean}) {
    const {t} = useTranslation();
    const {width, height} = useWindowDimensions();
    const size = Math.min(525, Math.min(width, height) * .71);
    const pop = useProgress(750, reduced, 100);
    const drift = useProgress(3500, reduced, 0, true);
    const first = useProgress(450, reduced, 580);
    const second = useProgress(450, reduced, 800);
    const start = useAnimatedProps(() => ({strokeDashoffset: 400 * (1 - first.get()) ** 2}));
    const end = useAnimatedProps(() => ({strokeDashoffset: 140 * (1 - second.get()) ** 2}));
    const gradient = useAnimatedProps(() => ({x1: -200 + drift.get() * 160, x2: 300 + drift.get() * 160}));
    const stage = useAnimatedStyle(() => ({
        opacity: Math.min(1, pop.get() * 3), transform: [
            {translateY: interpolate(pop.get(), [0, .55, 1], [32, -5, 0])},
            {rotateZ: interpolate(pop.get(), [0, .55, 1], [5, -6, -4]) + "deg"},
            {scale: interpolate(pop.get(), [0, .55, .8, 1], [.6, 1.06, .98, 1])},
        ],
    }));
    return <View style={{flex: 1, minHeight: 340, justifyContent: "center", alignItems: "center", paddingBottom: 42, gap: 14}}>
        <Image source={require("@/assets/gamenote/recap.png")} resizeMode="contain" style={{width: 64, height: 64}}/>
        <Text style={{fontWeight: "900", fontSize: 26, letterSpacing: -.8, color: colors.text}}>{t("recap.title")}</Text>
        <Animated.View style={[stage, {shadowColor: colors.ink[2], shadowOpacity: colors.dark ? .2 : .1, shadowOffset: {width: 0, height: 5}, shadowRadius: 0}]}>
            <Svg width={size} height={size * .49} viewBox="0 0 400 196">
                <Defs><Gradient id="ink" gradientUnits="userSpaceOnUse" y1={0} y2={165} animatedProps={gradient}>
                    {[3, 0, 1, 2].map((i, j) => <Stop key={i} offset={[.05, .42, .72, 1][j]} stopColor={colors.ink[i]}/>)}
                </Gradient></Defs>
                <SvgText x="195" y="134" fontSize="156" fontWeight="1000" letterSpacing={-8.58} textAnchor="middle" fill="url(#ink)">{String(year)}</SvgText>
                <G transform="translate(0 154)" fill="none" stroke={colors.ink[1]} strokeLinecap="round">
                    <Stroke animatedProps={start} strokeDasharray="400 400" d="M8 26Q162 -2 392 12" strokeWidth="7"/>
                    <Stroke animatedProps={end} strokeDasharray="140 140" d="M238 22Q302 16 364 22" strokeWidth="4"/>
                </G>
            </Svg>
        </Animated.View>
        {preview && <Text style={{color: colors.text, textAlign: "center", paddingHorizontal: 26}}>{t("recap.preview")}</Text>}
    </View>;
}

const rays = Array.from({length: 23}, (_, i) =>
    `M${400 + (i - 11) * 38} 0 l${(i - 11) * 100} 160`).join(" ");

function gridRows(phase: number) {
    "worklet";
    // Zajednička točka nestajanja svih linija.
    const horizon = 160 * 38 / 100;
    let path = "";
    for (let row = 0; row < 7; row++) {
        const depth = 1 + (row + phase) * 160 / (7 * horizon);
        const y = (160 + horizon) / depth - horizon;
        path += `M0 ${Math.round(y * 100) / 100}H800 `;
    }
    return path;
}

export function Sky({colors, page, reduced}: {colors: Palette; page: string; reduced: boolean}) {
    const travel = useSharedValue(0);
    const drift = useProgress(4600, reduced, 0, true);
    useEffect(() => {
        if (reduced) return;
        const step = withTiming(1, {duration: 1800, easing: Easing.linear});
        travel.set(withRepeat(step, -1, false));
        return () => cancelAnimation(travel);
    }, [reduced, travel]);
    const rows = useAnimatedProps(() => ({d: gridRows(travel.get())}));
    const color = chapterAccent(page, colors);
    const intro = page === "hero";
    return <View style={[StyleSheet.absoluteFill, {overflow: "hidden"}]} pointerEvents="none">
        <Animated.View key={color} entering={reduced ? undefined : FadeIn.duration(420)}
            exiting={reduced ? undefined : FadeOut.duration(320)}
            style={{width: "100%", height: 245, maxWidth: 620}}>
            <Svg width="100%" height="100%">
                <Defs>
                    <RadialGradient id="splash" cx="4%" cy="0%" rx="62%" ry="100%">
                        <Stop offset={0} stopColor={color} stopOpacity={colors.dark ? 0.26 : 0.16}/>
                        <Stop offset={0.46} stopColor={color} stopOpacity={colors.dark ? 0.12 : 0.07}/>
                        <Stop offset={1} stopColor={color} stopOpacity={0}/>
                    </RadialGradient>
                </Defs>
                <Rect width="100%" height="100%" fill="url(#splash)"/>
            </Svg>
        </Animated.View>
        <Animated.View key={intro ? "intro" : "story"} style={StyleSheet.absoluteFill}
            exiting={reduced ? undefined : FadeOut.duration(240)}>
            {marks.map((_, i) => <Mark key={i} index={i} reduced={reduced} intro={intro} drift={drift}
                color={i === 2 || i === 4 ? "#fa567e" : colors.ink[i % 2 ? 3 : 1]}/>)}
        </Animated.View>
        <View style={{position: "absolute", bottom: 0, width: "100%", height: "19%", maxHeight: 150}}>
            <Svg width="100%" height="100%" viewBox="0 0 800 160" preserveAspectRatio="none">
                <Defs>
                    <LinearGradient id="grid" gradientUnits="userSpaceOnUse" x1={0} y1={0} x2={0} y2={160}>
                        <Stop offset={0} stopColor={colors.text} stopOpacity={0}/>
                        <Stop offset={0.24} stopColor={colors.text} stopOpacity={colors.dark ? 0.08 : 0.05}/>
                        <Stop offset={0.8} stopColor={colors.text} stopOpacity={colors.dark ? 0.2 : 0.13}/>
                        <Stop offset={1} stopColor={colors.text} stopOpacity={colors.dark ? 0.12 : 0.07}/>
                    </LinearGradient>
                </Defs>
                <G stroke="url(#grid)" fill="none" strokeWidth={1.5}>
                    <Path d={rays}/>
                    <Stroke animatedProps={rows}/>
                </G>
            </Svg>
        </View>
    </View>;
}
