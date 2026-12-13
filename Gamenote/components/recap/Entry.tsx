import {useCallback} from "react";
import {useFocusEffect} from "expo-router";
import {SymbolView} from "expo-symbols";
import {Pressable, StyleSheet, View} from "react-native";
import {useTranslation} from "react-i18next";
import Animated, {cancelAnimation, Easing, useAnimatedProps, useSharedValue, withRepeat, withTiming} from "react-native-reanimated";
import Svg, {Defs, G, LinearGradient, Mask, Path, Rect, Stop, Text as SvgText} from "react-native-svg";
import {useRecap} from "@/context/recap";
import {useTheme} from "@/context/theme";
import {palette, type Palette} from "@/services/recap/style";
import {Logo} from "./Logo";
import {useRecapMotion} from "./useRecapMotion";

const Ribbon = Animated.createAnimatedComponent(Path);

function ribbon(phase: number, front: boolean) {
    "worklet";
    const turn = phase * Math.PI * 2;
    const level = front ? 29 : 21;
    const offset = front ? 1.15 : 0;
    let path = "M-30 56 V";
    let previous = 0;
    // Svaki sloj ima svoju brzinu vala.
    for (let x = -30; x <= 285; x += 15) {
        const swell = 9 * Math.sin(x / 39 - turn + offset);
        const ripple = 4 * Math.cos(x / 17 - turn * (front ? 3 : 2) - offset);
        const y = Math.round((level + swell + ripple) * 100) / 100;
        path += x === -30 ? String(y) : ` Q${x - 7.5} ${previous} ${x} ${(previous + y) / 2}`;
        previous = y;
    }
    return path + " V56Z";
}

function EditionMark({year, title, colors}: {year: number; title: string; colors: Palette}) {
    const {ink, foil, dark} = colors;
    const reduced = useRecapMotion();
    const phase = useSharedValue(0);
    useFocusEffect(useCallback(() => {
        phase.set(0);
        if (reduced) return;
        phase.set(withRepeat(withTiming(1, {duration: 4200, easing: Easing.linear}), -1, false));
        return () => cancelAnimation(phase);
    }, [phase, reduced]));
    const back = useAnimatedProps(() => ({d: ribbon(phase.get(), false)}));
    const front = useAnimatedProps(() => ({d: ribbon(phase.get(), true)}));
    return <Svg width="100%" height={56} viewBox="0 0 256 50" preserveAspectRatio="xMinYMid meet" pointerEvents="none">
        <Defs>
            <Mask id="edition" maskType="alpha" maskUnits="userSpaceOnUse" x={0} y={0} width={256} height={50}>
                <Logo x={1} y={5} width={48} height={40} color="#fff"/>
                <SvgText x={59} y={37} fontFamily="System" fontWeight="900" fontSize={33}
                    letterSpacing={-1.6} fill="#fff">{String(year)}</SvgText>
                <SvgText x={150} y={37} fontFamily="System" fontWeight="900" fontSize={32}
                    letterSpacing={-1.25} fill="#fff">{title}</SvgText>
            </Mask>
            <LinearGradient id="sky" x1="0%" y1="0%" x2="95%" y2="60%">
                <Stop offset={0} stopColor={ink[2]}/>
                <Stop offset={0.28} stopColor={foil[2]}/>
                <Stop offset={0.58} stopColor={ink[3]}/>
                <Stop offset={0.85} stopColor={foil[1]}/>
                <Stop offset={1} stopColor={ink[0]}/>
            </LinearGradient>
            <LinearGradient id="current" gradientUnits="userSpaceOnUse" x1={0} y1={6} x2={0} y2={44}>
                <Stop offset={0} stopColor={ink[1]}/>
                <Stop offset={0.38} stopColor={foil[0]}/>
                <Stop offset={1} stopColor={foil[1]}/>
            </LinearGradient>
            <LinearGradient id="depth" gradientUnits="userSpaceOnUse" x1={0} y1={7} x2={0} y2={44}>
                <Stop offset={0} stopColor={foil[1]}/>
                <Stop offset={0.58} stopColor={ink[0]}/>
                <Stop offset={1} stopColor={foil[2]}/>
            </LinearGradient>
        </Defs>
        <G mask="url(#edition)">
            <Rect width={256} height={50} fill="url(#sky)"/>
            <Ribbon animatedProps={back} fill="url(#current)" stroke={dark ? "#eaffff" : foil[0]} strokeWidth={0.85}/>
            <Ribbon animatedProps={front} fill="url(#depth)" stroke={ink[1]} strokeWidth={0.65}/>
        </G>
    </Svg>;
}

export function RecapEntry({home = false}: {home?: boolean}) {
    const recap = useRecap();
    const {t} = useTranslation();
    const {theme, themeColors} = useTheme();
    if (!recap || (home && recap.completed)) return null;
    const {year, preview} = recap.source;
    const colors = palette(year, theme === "dark");
    const action = t(preview ? "recap.openPreview" : "recap.open");
    return <Pressable accessibilityRole="button" accessibilityLabel={`${action} ${year}`}
        onPress={recap.open} style={({pressed}) => [styles.banner, {
            backgroundColor: themeColors.backgroundModal, opacity: pressed ? 0.65 : 1,
        }]}>
        <View style={styles.heading}>
            <EditionMark year={year} title={t("recap.banner")} colors={colors}/>
        </View>
        <SymbolView name="arrow.right.circle.fill" size={28} tintColor={colors.ink[0]}/>
    </Pressable>;
}

const styles = StyleSheet.create({
    banner: {
        flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12,
        paddingHorizontal: 16, paddingVertical: 9, borderRadius: 16, marginBottom: 12,
    },
    heading: {flex: 1, maxWidth: 286},
});
