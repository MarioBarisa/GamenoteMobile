import {memo, useEffect, useState, type ReactNode} from "react";
import {StyleSheet, View} from "react-native";
import Animated, {cancelAnimation, Easing, interpolate, useAnimatedStyle, useSharedValue, withTiming, type SharedValue} from "react-native-reanimated";
import {scheduleOnRN} from "react-native-worklets";
import Svg, {Defs, LinearGradient, Path, Rect, Stop} from "react-native-svg";
import {star} from "./shapes";

const colors = ["#ff587d", "#47ead4", "#ffca45", "#ac87ff", "#58baff", "#ff9756", "#fff1ab"];
const landing = 640;
const duration = 3000;
const sparksPerEdge = 10;

function between(min: number, max: number) {
    return min + Math.random() * (max - min);
}

function sparks() {
    return Array.from({length: sparksPerEdge * 4}, (_, i) => {
        const edge = i % 4;
        const origin = 7 + (Math.floor(i / 4) + 0.5) / sparksPerEdge * 86;
        const side = edge === 1 || edge === 3;
        const x = side ? between(-24, 21) : between(8, 39) * (origin < 50 ? -1 : 1);
        const y = edge === 0 ? -between(12, 31) : edge === 2 ? between(9, 23) : -between(26, 72);
        return {
            x, y, left: [origin, 98, origin, 2][edge], top: [1, origin, 99, origin][edge],
            fall: side ? between(40, 90) : between(7, 28), size: Math.round(between(7, 12)),
            delay: landing + between(0, 95) + (i % 3 === 0 ? 190 : 0), duration: between(1350, 2040),
            rotation: between(-360, 360), color: colors[i % colors.length], i,
        };
    });
}

const Spark = memo(function Spark({item, clock}: {item: ReturnType<typeof sparks>[number]; clock: SharedValue<number>}) {
    const {size, i, color} = item;
    const dot = i % 5 === 4;
    const style = useAnimatedStyle(() => {
        const t = Math.max(0, Math.min(1, (clock.get() - item.delay) / item.duration));
        const rise = 1 - (1 - Math.min(1, t / 0.46)) ** 3;
        const fall = (Math.max(0, t - 0.46) / 0.54) ** 2;
        const drift = t * (2 - t);
        return {opacity: interpolate(t, [0, 0.1, 0.67, 1], [0, 1, 1, 0]), transform: [
            {translateX: item.x * drift}, {translateY: item.y * rise + item.fall * fall},
            {rotateZ: item.rotation * drift + "deg"}, {rotateX: 240 * fall + "deg"},
            {scale: (0.25 + 0.9 * rise - 0.5 * fall) * (dot ? 0.58 : 1)},
        ]};
    });
    const shaped = !dot && i % 3 === 0;
    return <Animated.View style={[style, {position: "absolute", left: `${item.left}%`, top: `${item.top}%`,
        margin: -size / 2, width: size, height: dot || shaped ? size : size * 0.5, borderRadius: dot ? size : 1,
        backgroundColor: shaped ? "transparent" : color}]}>
        {shaped && <Svg width={size} height={size} viewBox="0 0 32 32"><Path d={star} fill={color}/></Svg>}
    </Animated.View>;
});

type Props = {children: ReactNode; width: number; base: string};

export function Arrival({reduced, ...props}: Props & {reduced: boolean}) {
    const surface = {borderRadius: props.width * 33 / 720, backgroundColor: props.base};
    if (reduced) return <View style={[styles.card, surface]}>{props.children}</View>;
    return <AnimatedArrival width={props.width} surface={surface}>{props.children}</AnimatedArrival>;
}

function smoothStep(value: number) {
    "worklet";
    const t = Math.max(0, Math.min(1, value));
    return t * t * (3 - 2 * t);
}

function AnimatedArrival({children, width, surface}: {
    children: ReactNode; width: number; surface: {borderRadius: number; backgroundColor: string};
}) {
    const clock = useSharedValue(0);
    const [particles] = useState(sparks);
    const [finished, setFinished] = useState(false);
    useEffect(() => {
        // Prvo iscrtaj karticu u punoj veličini.
        const frame = requestAnimationFrame(() => {
            clock.set(withTiming(duration, {duration, easing: Easing.linear}, complete => {
                if (complete) scheduleOnRN(setFinished, true);
            }));
        });
        return () => {
            cancelAnimationFrame(frame);
            cancelAnimation(clock);
        };
    }, [clock]);

    const arrival = useAnimatedStyle(() => {
        const time = clock.get();
        const remaining = Math.max(0, 1 - time / landing) ** 3;
        const tilt = smoothStep(time / landing) * (1 - smoothStep((time - landing) / 320));
        return {
            opacity: smoothStep(time / 240),
            transform: [
                {perspective: 1040},
                {translateY: width * 0.05 * remaining},
                {rotateY: (-22 * remaining + 1.6 * tilt) + "deg"},
                {rotateZ: (-4 * remaining) + "deg"},
                {scale: 1 - 0.16 * remaining + 0.012 * tilt},
            ],
        };
    });
    const glint = useAnimatedStyle(() => {
        const t = smoothStep((clock.get() - (landing - 520)) / 1040);
        return {
            opacity: 4 * t * (1 - t),
            transform: [{translateX: width * (2 * t - 1)}],
        };
    });
    return <View style={StyleSheet.absoluteFill}>
        <Animated.View style={[styles.card, surface, arrival]}>
            {children}
            {!finished && <View pointerEvents="none" style={[styles.clip, {borderRadius: surface.borderRadius}]}>
                <Animated.View style={[StyleSheet.absoluteFill, glint]}>
                    <Svg width="100%" height="100%" viewBox="0 0 100 100">
                        <Defs>
                            <LinearGradient id="glint" x1="8%" y1="32%" x2="92%" y2="68%">
                                <Stop offset={0.27} stopColor="#71fff3" stopOpacity={0}/>
                                <Stop offset={0.39} stopColor="#71fff3" stopOpacity={0.07}/>
                                <Stop offset={0.47} stopColor="#dcfffc" stopOpacity={0.18}/>
                                <Stop offset={0.5} stopColor="#ffffff" stopOpacity={0.36}/>
                                <Stop offset={0.53} stopColor="#fff5ff" stopOpacity={0.15}/>
                                <Stop offset={0.59} stopColor="#ec98ff" stopOpacity={0.04}/>
                                <Stop offset={0.61} stopColor="#fff4ff" stopOpacity={0.1}/>
                                <Stop offset={0.69} stopColor="#ec98ff" stopOpacity={0}/>
                            </LinearGradient>
                        </Defs>
                        <Rect width="100" height="100" fill="url(#glint)"/>
                    </Svg>
                </Animated.View>
            </View>}
        </Animated.View>
        {!finished && <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {particles.map(item => <Spark key={item.i} item={item} clock={clock}/>)}
        </View>}
    </View>;
}

const styles = StyleSheet.create({
    card: {
        ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center",
        shadowOpacity: 0.16, shadowRadius: 12, shadowOffset: {width: 0, height: 6},
    },
    clip: {...StyleSheet.absoluteFill, overflow: "hidden"},
});
