import type {Ref} from "react";
import {useTranslation} from "react-i18next";
import Svg, {Circle, ClipPath, Defs, G, Image, LinearGradient, Path, Rect, Stop, Text} from "react-native-svg";
import type {Favorite, Review} from "@/services/recap/model";
import {fitCardText, formatters, highlight, platformHours, type Palette} from "@/services/recap/style";
import {bookmark, trophy} from "./shapes";
import genres from "./genres.json";
import {Logo} from "./Logo";

function Genre({name, color}: {name: string; color: string}) {
    const icon = genres.find(item => item.keys.some(key => name.toLowerCase().includes(key))) ?? genres[6];
    return <G transform={`scale(${30 / icon.size})`} fill={color} fillRule={icon.evenOdd ? "evenodd" : "nonzero"}>
        {icon.paths.map((d, index) => <Path key={index} d={d}/>)}
    </G>;
}

type Props = {
    review: Review; colors: Palette; account: string; size: number; svg: Ref<Svg>;
    avatar?: string; poster?: string; loaded: (slot: "avatar" | "poster") => void;
};

export function Card({review, colors, account, size, svg, avatar, poster, loaded}: Props) {
    const {t, i18n} = useTranslation();
    const {number, month} = formatters(i18n.language, review.year);
    const accent = colors.ink[0];
    const initial = Array.from(account.replace(/^@/, "").trim() || "?")[0].toLocaleUpperCase();
    const feature = highlight(review);
    const game: Favorite | undefined = feature?.game;
    const hours = (value: number) => t("recap.hoursShort", {hours: number(value)});
    const details = [game?.platform, game?.hours == null ? null : hours(game.hours)].filter(Boolean).join(" · ");
    const title = game?.title ?? "";
    let lines = fitCardText(title, 384, 40, 2);
    const fontSize = lines.at(-1)?.endsWith("…") ? 34 : 40;
    if (fontSize === 34) lines = fitCardText(title, 384, 34, 2);
    const platform = platformHours(review)[0]?.name || review.platforms[0]?.name;
    const numbers = [
        {label: "playtime", value: hours(review.totals.hours)},
        {label: "started", value: number(review.totals.started)},
        {label: "finished", value: number(review.totals.finished)},
    ];
    const highlights = [
        {label: "favoriteGenre", value: review.genres[0]?.name, x: 40, width: 172},
        {label: "busiestMonth", value: review.topMonth ? month(review.topMonth) : "", x: 505, width: 176},
    ];
    return <Svg ref={svg} width={size} height={size} viewBox="0 0 720 720">
        <Defs>
            <ClipPath id="frame"><Rect width="720" height="720" rx="33"/></ClipPath>
            <ClipPath id="avatar"><Circle cx="76" cy="74" r="36"/></ClipPath>
            <ClipPath id="poster"><Rect x="464" y="302" width="202" height="198" rx="15"/></ClipPath>
            <LinearGradient id="year" x1="0%" y1="0%" x2="95%" y2="100%">
                {colors.ink.map((ink, i) => <Stop key={i} offset={i / 3} stopColor={ink}/>)}
            </LinearGradient>
        </Defs>
        <G clipPath="url(#frame)" fontFamily="Arial" fill={colors.text}>
            <Rect width="720" height="720" fill={colors.base}/>
            <Logo x={124} y={170} width={472} height={380} color={accent} opacity={.11}/>
            <Circle cx="76" cy="74" r="36" fill={accent} fillOpacity={.14}/>
            {avatar ? <Image href={avatar} onLoad={() => loaded("avatar")} x="40" y="38" width="72" height="72"
                clipPath="url(#avatar)" preserveAspectRatio="xMidYMid slice"/> :
                <Text x="76" y="85" textAnchor="middle" fontSize="31" fontWeight="800">{initial}</Text>}
            <Text x="126" y={account ? 70 : 83} fontSize="33" fontWeight="800">{t("recap.title")}</Text>
            {!!account && <Text x="126" y="100" fontSize="22" fillOpacity={.85}>{fitCardText(account, 370, 22, 1, false)[0]}</Text>}
            <Text x="680" y="93" textAnchor="end" fontSize="68" fontFamily="System" fontWeight="1000"
                letterSpacing={-3.74} fill="url(#year)">{String(review.year)}</Text>
            {numbers.map(({label, value}, i) => <G key={label} transform={`translate(${40 + i * 224} 165)`}>
                <Text y="54" fontSize={value.length > 6 ? 42 : 62} fontWeight="900" letterSpacing={-2} fill={accent}>{value}</Text>
                <Text y="87" fontSize="25" fontWeight="600">{t("recap." + label)}</Text>
            </G>)}
            {feature && <G>
                <Rect x="40" y="283" width="640" height="235" rx="22" fill={colors.panel} fillOpacity={.66}/>
                <G clipPath="url(#poster)">
                    <Rect x="464" y="302" width="202" height="198" fill={colors.line}/>
                    {poster ? <Image x="464" y="302" width="202" height="198" href={poster} onLoad={() => loaded("poster")}
                        preserveAspectRatio="xMidYMid slice"/> : <G>
                        <Circle cx="565" cy="401" r="63" fill={accent} fillOpacity={.14}/>
                        <Path transform="translate(531 367) scale(0.265625)" fill={accent} d={review.favorites.length ? trophy : bookmark}/>
                    </G>}
                </G>
                <G transform="translate(62 340)">
                    <Text fontSize="24" fontWeight="600" fillOpacity={.86}>{t("recap." + feature.label)}</Text>
                    {lines.map((line, i) => <Text key={i} y={52 + i * 40} fontSize={fontSize} fontWeight="800">{line}</Text>)}
                    {!!details && <Text y={lines.length > 1 ? 132 : 94} fontSize="23" fillOpacity={.84}>{fitCardText(details, 384, 23, 1, false)[0]}</Text>}
                </G>
            </G>}
            <Path d="M40 550H680" stroke={colors.line} strokeWidth={1.5}/>
            {highlights.map(({label, value, x, width}) => <G key={label} transform={`translate(${x} 587)`}>
                <Text fontSize="20" fontWeight="600" fillOpacity={.86}>{t("recap." + label)}</Text>
                {x === 40 && !!value && <G transform="translate(0 15)"><Genre name={value} color={accent}/></G>}
                {fitCardText(value || "—", width, 28, 2).map((line, i) =>
                    <Text key={i} x={value && x === 40 ? 40 : 0} y={40 + i * 29} fontSize="28" fontWeight="800">{line}</Text>)}
            </G>)}
            {!!platform && <G>
                <Text x="368" y="587" textAnchor="middle" fontSize="20" fontWeight="600" fillOpacity={.86}>{t("recap.favoritePlatform")}</Text>
                {fitCardText(platform, 220, 24, 2).map((line, i) => <Text key={i} x="368" y={628 + i * 26}
                    textAnchor="middle" fontSize="24" fontWeight="800">{line}</Text>)}
            </G>}
            {review.preview && <Text x="40" y="692" fontSize="20" fillOpacity={.8}>{t("recap.preview")}</Text>}
            <G transform="translate(548 677)" opacity={.8}>
                <Logo y={2} width={18} height={15} color={colors.text}/>
                <Text x="25" y="15" fontSize="18" fontWeight="600">gamenote.eu</Text>
            </G>
            <Rect x={0.75} y={0.75} width="718.5" height="718.5" rx="32.25" fill="none" stroke={colors.line} strokeWidth={1.5}/>
        </G>
    </Svg>;
}
