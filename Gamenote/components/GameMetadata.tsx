import {useState} from "react";
import {Pressable, StyleSheet, Text, View} from "react-native";
import {SvgXml} from "react-native-svg";
import {useTranslation} from "react-i18next";
import {useSettings} from "@/context/settings";
import {useTheme} from "@/context/theme";
import {PLATFORM_ICON_KEYS} from "@/constants/platformIcons";
import {genres, icons} from "@/constants/genres.json";

export function platformNames(platforms: string[]) {
    const names = new Set<string>();
    for (const raw of platforms) {
        const name = raw.trim();
        if (name) names.add(Object.hasOwn(PLATFORM_ICON_KEYS, name) ? name : "Other");
    }
    return [...names];
}

function GenreIcon({name, color}: {name: string; color: string}) {
    const lower = name.toLowerCase();
    const match = genres.find(entry => entry.keys.some(key => lower.includes(key)));
    const icon = icons[(match?.icon ?? "game-icons:gamepad") as keyof typeof icons];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + icon.width + ' ' + icon.height + '">' +
        icon.body.replaceAll("currentColor", color) + '</svg>';
    return <SvgXml xml={svg} width={27} height={27}/>;
}

export default function GameMetadata({platforms, genre}: {platforms?: string[]; genre?: string}) {
    const {display} = useSettings();
    const {t} = useTranslation();
    const {themeColors: c} = useTheme();
    const items = platforms ? platformNames(platforms) : [...new Set(genre?.split(",").map(value => value.trim()).filter(Boolean))];
    if (!items.length) return null;
    const text = items.join(", ");
    const showIcons = !platforms && !display.genreText;
    return (
        <View style={[styles.row, showIcons && {alignItems: "flex-start"}]}>
            <View style={showIcons && styles.label}>
                <Text style={{color: c.secondaryText, fontSize: 14}}>
                    {t(platforms ? "screens.localMode.platforms" : "gameDetails.genre")}
                </Text>
            </View>
            {showIcons ? <GenreButtons key={text} items={items}/> : <Text style={[styles.text, {color: c.text}]}>{text}</Text>}
        </View>
    );
}

function GenreButtons({items}: {items: string[]}) {
    const {themeColors: c} = useTheme();
    const [selected, setSelected] = useState("");
    return (
        <View style={{flex: 1, alignItems: "flex-end"}}>
            <View style={styles.wrap}>
                {items.map(name => (
                    <Pressable key={name} accessibilityRole="button" accessibilityLabel={name}
                               accessibilityState={{selected: selected === name}} style={styles.icon}
                               onPress={() => setSelected(selected === name ? "" : name)}>
                        <GenreIcon name={name} color={selected === name ? c.accent : c.text}/>
                    </Pressable>
                ))}
            </View>
            <Text accessible={!!selected} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3}
                  style={[styles.hint, {color: c.accent}]}>{selected}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    row: {flexDirection: "row", alignItems: "center", gap: 12},
    label: {minHeight: 44, justifyContent: "center"},
    text: {flex: 1, fontSize: 14, fontWeight: "600", textAlign: "right"},
    wrap: {flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end"},
    icon: {height: 44, width: 44, alignItems: "center", justifyContent: "center"},
    hint: {width: "100%", height: 22, lineHeight: 16, fontSize: 13, fontWeight: "600", textAlign: "right", paddingRight: 8},
});
