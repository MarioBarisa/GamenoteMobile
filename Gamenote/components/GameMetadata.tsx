import {useState} from "react";
import {Pressable, StyleSheet, Text, View} from "react-native";
import {SvgXml} from "react-native-svg";
import {useTranslation} from "react-i18next";
import {useSettings} from "@/context/settings";
import {useTheme} from "@/context/theme";
import catalogIcons from "@/constants/catalogIcons.json";
import {genres, icons} from "@/constants/genres.json";

const svgIcons = {...icons, ...catalogIcons};
type IconName = keyof typeof svgIcons;

const platformsByName: Record<string, IconName> = {
    "pc (microsoft windows)": "mdi:desktop-classic", "xbox series x|s": "simple-icons:xbox",
    "ios/tvos": "simple-icons:apple", apple: "simple-icons:apple", "mac os": "simple-icons:apple", "os x": "simple-icons:apple",
    pc: "mdi:desktop-classic", "playstation 5": "simple-icons:playstation5", "playstation 4": "simple-icons:playstation4",
    playstation: "simple-icons:playstation", "xbox series x/s": "simple-icons:xbox", "xbox one": "simple-icons:xbox",
    xbox: "simple-icons:xbox", "nintendo switch 2": "gamenote:switch2", "nintendo switch": "simple-icons:nintendoswitch",
    steam: "simple-icons:steam", steamos: "simple-icons:steam", ios: "simple-icons:apple", mac: "simple-icons:apple",
    macos: "simple-icons:apple", android: "simple-icons:android", linux: "simple-icons:linux",
};

export function platformNames(platforms: string[]) {
    return [...new Set(platforms.map(name => name.trim()).filter(Boolean))];
}

export function CatalogIcon({name, color, size = 18}: {name: IconName; color: string; size?: number}) {
    const icon = svgIcons[name];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + icon.width + ' ' + icon.height + '">' +
        icon.body.replaceAll("currentColor", color) + '</svg>';
    return <SvgXml xml={svg} width={size} height={size} accessible={false}/>;
}

function iconName(name: string, platform: boolean): IconName {
    const lower = name.toLowerCase();
    if (platform) return Object.hasOwn(platformsByName, lower) ? platformsByName[lower] : "game-icons:gamepad";
    const match = genres.find(entry => entry.keys.some(key => lower.includes(key)));
    return (match?.icon ?? "game-icons:gamepad") as IconName;
}

export default function GameMetadata({platforms, genre}: {platforms?: string[]; genre?: string}) {
    const {display} = useSettings();
    const {t} = useTranslation();
    const {themeColors: c} = useTheme();
    const items = platforms ? platformNames(platforms) : [...new Set(genre?.split(",").map(value => value.trim()).filter(Boolean))];
    if (!items.length) return null;
    const text = items.join(", ");
    const showIcons = !!platforms || !display.genreText;
    return (
        <View style={[styles.row, showIcons && {alignItems: "flex-start"}]}>
            <View style={showIcons && styles.label}>
                <Text style={{color: c.secondaryText, fontSize: 14}}>
                    {t(platforms ? "screens.localMode.platforms" : "gameDetails.genre")}
                </Text>
            </View>
            {showIcons ? <MetadataButtons key={text} items={items} platform={!!platforms}/> : <Text style={[styles.text, {color: c.text}]}>{text}</Text>}
        </View>
    );
}

export function PublisherMetadata({publisher}: {publisher?: string}) {
    const {t} = useTranslation();
    const {themeColors: c} = useTheme();
    const value = publisher?.trim();
    if (!value) return null;
    return (
        <View style={styles.publisherRow}>
            <Text style={[styles.publisherLabel, {color: c.secondaryText}]}>{t("gameDetails.publisher")}</Text>
            <Text style={[styles.publisherValue, {color: c.text}]}>{value}</Text>
        </View>
    );
}

function MetadataButtons({items, platform}: {items: string[]; platform: boolean}) {
    const {themeColors: c} = useTheme();
    const [selected, setSelected] = useState("");
    const buttons = new Map<string, {icon: IconName; name: string}>();
    for (const name of items) {
        const icon = iconName(name, platform);
        const key = platform ? icon : name;
        const existing = buttons.get(key);
        if (existing) existing.name += ", " + name;
        else buttons.set(key, {icon, name});
    }
    return (
        <View style={{flex: 1, alignItems: "flex-end"}}>
            <View style={styles.wrap}>
                {[...buttons.values()].map(({name, icon}) => (
                    <Pressable key={name} accessibilityRole="button" accessibilityLabel={name}
                               accessibilityState={{selected: selected === name}} style={styles.icon}
                               onPress={() => setSelected(selected === name ? "" : name)}>
                        <CatalogIcon name={icon} size={25} color={selected === name ? c.accent : c.text}/>
                    </Pressable>
                ))}
            </View>
            <Text accessible={!!selected}
                  style={[styles.hint, {color: c.accent}]}>{selected}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    row: {flexDirection: "row", alignItems: "center", gap: 12},
    publisherRow: {flexDirection: "row", alignItems: "flex-start", gap: 12},
    publisherLabel: {fontSize: 14, flexShrink: 0},
    publisherValue: {flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, fontWeight: "600", textAlign: "right"},
    label: {maxWidth: "45%", minHeight: 44, justifyContent: "center"},
    text: {flex: 1, fontSize: 14, fontWeight: "600", textAlign: "right"},
    wrap: {flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end"},
    icon: {height: 44, width: 44, alignItems: "center", justifyContent: "center"},
    hint: {width: "100%", minHeight: 22, lineHeight: 16, fontSize: 13, fontWeight: "600", textAlign: "right", paddingRight: 8},
});
