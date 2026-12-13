import {useState} from "react";
import {Pressable, StyleSheet, Text, View} from "react-native";
import {useTranslation} from "react-i18next";
import Animated, {FadeInDown, ZoomIn, useAnimatedStyle} from "react-native-reanimated";
import {SymbolView, type SFSymbol} from "expo-symbols";
import PlatformIcon from "@/components/PlatformIcon";
import {chapterAccent, formatters, platformHours, type Palette} from "@/services/recap/style";
import type {Rank, Review} from "@/services/recap/model";
import {useProgress} from "./Arcade";

type Props = {review: Review; colors: Palette; reduced: boolean};

const styles = StyleSheet.create({
    row: {flexDirection: "row", alignItems: "center", gap: 7},
    panel: {borderRadius: 16, padding: 14, gap: 10},
    heading: {fontWeight: "700", fontSize: 16, flexShrink: 1},
    group: {flex: 1, alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 15, borderRadius: 13},
});

const genreSymbols: [RegExp, SFSymbol][] = [
    [/shooter|fps|first.person/i, "scope"],
    [/rpg|role.playing|roleplaying/i, "shield.fill"],
    [/adventure/i, "map.fill"],
    [/action/i, "bolt.fill"],
    [/racing/i, "flag.checkered"],
    [/strategy|moba/i, "flag.2.crossed.fill"],
    [/arcade|platform/i, "gamecontroller.fill"],
    [/casual/i, "sun.max.fill"],
    [/gacha|board/i, "dice.fill"],
    [/fighting/i, "figure.boxing"],
    [/sport/i, "sportscourt.fill"],
    [/simulat/i, "gearshape.fill"],
    [/puzzle|logic/i, "puzzlepiece.fill"],
    [/indie/i, "sparkles"],
    [/horror/i, "moon.fill"],
    [/mmo|massively multiplayer/i, "person.3.fill"],
    [/card/i, "suit.spade.fill"],
    [/educational/i, "graduationcap.fill"],
    [/music/i, "music.note"],
    [/party/i, "party.popper.fill"],
    [/trivia/i, "questionmark.circle.fill"],
    [/family/i, "figure.2.and.child.holdinghands"],
];

function genreSymbol(name: string): SFSymbol {
    return genreSymbols.find(([pattern]) => pattern.test(name))?.[1] ?? "gamecontroller.fill";
}

function Digit({digit, size, index, color}: {digit: string; size: number; index: number; color: string}) {
    const progress = useProgress(820, false, index * 54);
    const lineHeight = Math.round(size * 1.2);
    const motion = useAnimatedStyle(() => ({transform: [{translateY: -4 * lineHeight * (1 - (1 - progress.get()) ** 4)}]}));
    return <View style={{height: lineHeight, overflow: "hidden"}}>
        <Animated.View style={motion}>
            {[4, 3, 2, 1, 0].map(offset => <Text key={offset} allowFontScaling={false}
                style={{fontWeight: "900", fontVariant: ["tabular-nums"], color, lineHeight, fontSize: size}}>
                {(Number(digit) + 10 - offset) % 10}
            </Text>)}
        </Animated.View>
    </View>;
}

function Count({value, color, reduced}: {value: string; color: string; reduced: boolean}) {
    const size = Math.min(32, Math.floor(112 / value.length));
    return <View accessible accessibilityLabel={value} style={{flexDirection: "row", alignItems: "center"}}>
        {Array.from(value).map((digit, index) => !reduced && /[0-9]/.test(digit) ?
            <Digit key={index} digit={digit} size={size} index={index} color={color}/> :
            <Text key={index} allowFontScaling={false} style={{fontSize: size, fontWeight: "900", color}}>{digit}</Text>)}
    </View>;
}

function Bar({value, color, index, vertical, reduced}: {
    value: number; color: string; index: number; vertical?: boolean; reduced: boolean;
}) {
    const progress = useProgress(vertical ? 660 : 720, reduced, vertical ? index * 34 : 140 + index * 66);
    const motion = useAnimatedStyle(() => {
        const scale = 1 - (1 - progress.get()) ** 3;
        return {transform: vertical ? [{scaleY: scale}] : [{scaleX: scale}]};
    });
    return <Animated.View style={[motion, {backgroundColor: color, borderRadius: vertical ? 3 : 7},
        vertical ? {height: `${value * 100}%`, width: "36%", transformOrigin: "bottom"} :
            {position: "absolute", left: 0, top: 0, bottom: 0, width: `${value * 100}%`, transformOrigin: "left"}]}/>;
}

function Rankings({items, colors, total, reduced, year}: {year: number; items: Rank[]; colors: Palette; total?: number; reduced: boolean}) {
    const {t, i18n} = useTranslation();
    const {number} = formatters(i18n.language, year);
    const hours = (value: number) => t("recap.hoursShort", {hours: number(value)});
    const maximum = Math.max(0, ...items.map(item => item.hours || 0));
    return <View style={[styles.panel, {backgroundColor: colors.surface}]}>
        <View style={[styles.row, {justifyContent: "space-between"}]}>
            <Text style={[styles.heading, {color: colors.text}]}>{t(total ? "recap.hoursByPlatform" : "recap.topGenres")}</Text>
            {!!total && <Text style={{color: colors.text, backgroundColor: colors.info + "25", padding: 5, borderRadius: 7}}>{hours(total)}</Text>}
        </View>
        {items.map((item, i) => {
            const color = ["#eab043", "#9fb3cf", "#ca824f"][i] ?? colors.ink[0];
            return <View key={item.name} style={{borderRadius: 7, overflow: "hidden", backgroundColor: colors.dark ? colors.base : "#ffffff"}}>
                <Bar value={maximum ? (item.hours || 0) / maximum : 0} color={color + "30"} index={i} reduced={reduced}/>
                <View style={[styles.row, {padding: 7, minHeight: 34}]}>
                    <Animated.View entering={reduced ? undefined : ZoomIn.delay(430 + i * 40).duration(480)}
                        style={{borderRadius: 7, minWidth: 22, padding: 3, backgroundColor: color + "65"}}>
                        <Text style={{textAlign: "center", fontSize: 12, fontWeight: "800", color: colors.text}}>{i+1}</Text>
                    </Animated.View>
                    {total ? <PlatformIcon platform={item.name} size={18} colorOverride={colors.text} fallback/> :
                        <SymbolView name={genreSymbol(item.name)} size={18} tintColor={colors.text}/>}
                    <Text style={{color: colors.text, flex: 1, fontWeight: "600"}}>{item.name}</Text>
                    {item.hours != null && <Text style={{color: colors.text, fontWeight: "700"}}>{hours(item.hours)}</Text>}
                </View>
            </View>;
        })}
    </View>;
}

export function Numbers({review, colors, reduced}: Props) {
    const {t, i18n} = useTranslation();
    const {number, date} = formatters(i18n.language, review.year);
    const {totals, genres} = review;
    const platforms = platformHours(review);
    const last = new Date(Date.parse(review.rangeEndExclusive) - 86400000).toISOString().slice(0, 10);
    return <>
        <View style={styles.row}>
            {(["added", "started", "finished"] as const).map((key, i) => {
                return <View key={key} style={[styles.group, {backgroundColor: colors.totalTiles[i]}]}>
                    <Text style={{color: colors.text, fontSize: 12}}>{t("recap." + key)}</Text>
                    <Count value={number(totals[key])} color={colors.totals[i]} reduced={reduced}/>
                </View>;
            })}
        </View>
        {totals.started >= 5 && <Text style={{color: colors.text}}>{t("recap.completion", {
            started: number(totals.started), finished: number(totals.finishedStarted), date: date(last, false),
        })}</Text>}
        {!!platforms.length && <Rankings year={review.year} items={platforms} total={totals.hours} colors={colors} reduced={reduced}/>}
        {!!genres.length && <Rankings year={review.year} items={genres} colors={colors} reduced={reduced}/>}
        {!!totals.hours && <Text style={{color: colors.text, opacity: .75, fontSize: 12}}>{t("recap.savedHoursHint")}</Text>}
    </>;
}

export function Months({review, colors, reduced}: Props) {
    const {t, i18n} = useTranslation();
    const {month, number} = formatters(i18n.language, review.year);
    const [expanded, setExpanded] = useState(false);
    const step = Math.max(1, Math.ceil(Math.max(...review.months.flatMap(m => [m.started, m.finished])) / 3));
    const top = review.months.find(m => m.month === review.topMonth);
    if (!top) return null;
    const ink = {color: colors.text};
    return <>
        <View style={[styles.panel, {backgroundColor: colors.dark ? "#19122e" : "#f0eaff"}]}>
            <Text style={{color: chapterAccent("months", colors), fontWeight: "900", fontSize: 32, textTransform: "capitalize"}}>{month(top.month)}</Text>
            <Text style={ink}>{t("recap.activeEntries", {count: top.active})}</Text>
            <Text style={[ink, {fontWeight: "700"}]}>{t("recap.monthCounts", {started: top.started, finished: top.finished})}</Text>
        </View>
        <View style={[styles.panel, {backgroundColor: colors.surface}]}>
            <Text style={[styles.heading, ink]}>{t("recap.timeline")}</Text>
            <View style={styles.row}>
                {["started", "finished"].map((item, i) => <View key={item} style={styles.row}>
                    <View style={{height: 10, width: 10, backgroundColor: i ? colors.text : colors.primary, borderRadius: 2}}/>
                    <Text style={{color: colors.text, fontSize: 12}}>{t("recap." + item)}</Text>
                </View>)}
            </View>
            <Text style={{color: colors.text, fontSize: 12}}>{t("recap.entriesAxis")}</Text>
            <View style={{height: 144, marginTop: 6}}>
                {[3, 2, 1, 0].map(tick => <View key={tick} style={[styles.row, {position: "absolute", top: (3-tick) * 48 - 7, width: "100%"}]}>
                    <Text style={{color: colors.text, fontSize: 10, width: 24, textAlign: "right"}}>{number(tick * step)}</Text>
                    <View style={{height: 1, flex: 1, backgroundColor: colors.text + "21"}}/>
                </View>)}
                <View style={{flexDirection: "row", paddingLeft: 31, height: "100%"}}>
                    {review.months.map((m, i) => <View key={i} style={{flex: 1, flexDirection: "row", justifyContent: "center",
                        gap: 1, alignItems: "flex-end", backgroundColor: m === top ? colors.primary + "21" : undefined}}>
                        <Bar vertical reduced={reduced} color={colors.primary} value={m.started / (step*3)} index={i}/>
                        <Bar vertical reduced={reduced} color={colors.text} value={m.finished / (step*3)} index={i}/>
                    </View>)}
                </View>
            </View>
            <View style={{flexDirection: "row", paddingLeft: 31}}>
                {review.months.map(m => <View key={m.month} style={{flex: 1}}>
                    {[String(m.month), month(m.month, true)].map(label => <Text key={label} numberOfLines={1} adjustsFontSizeToFit
                        style={{color: colors.text, fontSize: 10, textAlign: "center", fontWeight: m === top ? "900" : "400"}}>{label}</Text>)}
                </View>)}
            </View>
            <Pressable onPress={() => setExpanded(!expanded)} accessibilityRole="button" accessibilityState={{expanded}}>
                <Text style={{color: colors.text, textDecorationLine: "underline", paddingVertical: 8}}>{t("recap.monthlyTotals")}</Text>
            </Pressable>
            {expanded && [null, ...review.months].map((m, i) => <View key={i} style={styles.row}>
                {(m ? [month(m.month), number(m.started), number(m.finished)] :
                    [t("recap.monthAxis"), t("recap.started"), t("recap.finished")]).map((v, j) =>
                    <Text key={j} style={{flex: 1, color: colors.text, fontSize: 12, fontWeight: !m || !j ? "700" : "400"}}>{v}</Text>)}
            </View>)}
        </View>
    </>;
}

export function Taste({review, colors, reduced}: Props) {
    const {t, i18n} = useTranslation();
    const {blend, genreCount} = review.tasteProfile;
    const ink = {color: colors.text};
    const panel = [styles.panel, {backgroundColor: colors.surface}];
    function genre(name: string, index: number) {
        const color = index ? colors.ink[3] : chapterAccent("taste", colors);
        return <Animated.View entering={reduced ? undefined : FadeInDown.delay(100).duration(620)}
            style={[styles.row, {flexShrink: 1, padding: 10, backgroundColor: color + "20", borderRadius: 12}]}>
            <SymbolView name={genreSymbol(name)} size={22} tintColor={color}/>
            <Text style={{color, fontWeight: "800", fontSize: 17, flexShrink: 1}}>{name}</Text>
        </Animated.View>;
    }
    return <>
        {(blend || genreCount > 1) && <View style={panel}>
            {blend && <>
                <Text style={[styles.heading, ink]}>{t("recap.genreBlend")}</Text>
                <View style={[styles.row, {flexWrap: "wrap"}]}>
                    {genre(blend.first, 0)}<Text style={ink}>+</Text>{genre(blend.second, 1)}
                </View>
                <Text style={ink}>{t("recap.genreBlendGames", {count: blend.count})}</Text>
            </>}
            {genreCount > 1 && <View style={styles.row}>
                <Count value={formatters(i18n.language, review.year).number(genreCount)} color={chapterAccent("taste", colors)} reduced={reduced}/>
                <Text style={[ink, {flexShrink: 1}]}>{t("recap.genreVariety")}</Text>
            </View>}
        </View>}
        {review.tasteShift && <View style={panel}>
            <Text style={[ink, styles.heading]}>{t("recap.tasteShift")}</Text>
            {(["first", "second"] as const).map((half, i) => <View key={half} style={{gap: 6}}>
                <Text style={ink}>{t("recap." + half + "Half")}</Text>
                {genre(review.tasteShift![half], i)}
            </View>)}
        </View>}
    </>;
}
