import {Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View} from "react-native";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import {GAME_STATUSES, STATUS_CONFIG, STATUS_PLATFORM, type GameStatus} from "@/common/StatusCommons";
import {useTheme} from "@/context/theme";
import {useImpact} from "@/hooks/useImpact";
import {groupGameId, useGroupGamePicker} from "@/hooks/useGroupGamePicker";
import {sortKeys} from "@/utils/library";
import SelectMenu from "@/components/SelectMenu";
import SortMenu from "@/components/SortMenu";
import PlatformIcon, {usePlatformColor} from "@/components/PlatformIcon";

const STATUS_ICONS = {
    playing: "play.circle",
    paused: "pause.circle",
    completed: "rosette",
    dropped: "multiply.circle",
    backlog: "tray.full",
    wishlist: "heart",
} as const satisfies Record<GameStatus, string>;

type Props = {
    picker: ReturnType<typeof useGroupGamePicker>;
    selectedIds: readonly string[];
    onSelectedChange: (ids: string[], selected: boolean) => void;
    saving?: boolean;
};

export default function GroupGameControls({picker, selectedIds, onSelectedChange, saving = false}: Props) {
    const {t: tr} = useTranslation();
    const {themeColors: t} = useTheme();
    const impact = useImpact();
    const {width} = useWindowDimensions();
    // Veličina ikona prati širinu ekrana
    const iconSize = Math.round(Math.min(28, Math.max(20, width * 0.056)));
    const filterPill = {backgroundColor: t.card, borderRadius: 22, paddingRight: 12};
    const platformColor = usePlatformColor(picker.platform ?? "");
    const selected = new Set(selectedIds);
    const visibleIds = [...new Set(picker.visibleGames.map(groupGameId))];
    const allSelected = visibleIds.length > 0 && visibleIds.every(id => selected.has(id));
    const platformOptions = [
        {label: tr("favorites.allGames"), value: "all", systemImage: "gamecontroller.fill"},
        ...picker.platforms.map(platform => ({
            label: STATUS_PLATFORM[platform]?.label ?? platform,
            value: `platform:${platform}`,
        })),
    ];
    const statusOptions = [
        {label: tr("groups.allStatuses"), value: "all", systemImage: "line.3.horizontal.decrease.circle"},
        ...GAME_STATUSES.map(status => ({
            label: STATUS_CONFIG[status].label,
            value: status,
            systemImage: STATUS_ICONS[status],
        })),
    ];

    return <View style={styles.container}>
        <View style={[styles.search, {backgroundColor: t.card}]}>
            <SymbolView name="magnifyingglass" size={17} tintColor={t.secondaryText}/>
            <TextInput value={picker.query} onChangeText={picker.setQuery} autoCorrect={false} returnKeyType="search"
                clearButtonMode="while-editing" accessibilityLabel={tr("groups.searchGames")}
                placeholder={tr("groups.searchGames")} placeholderTextColor={t.secondaryText}
                style={[styles.searchInput, {color: t.text}]}/>
        </View>
        <View style={styles.menuRow}>
            <View style={styles.filterGroup}>
                <SelectMenu trigger={<SymbolView size={iconSize} name={picker.status ? STATUS_ICONS[picker.status] : "line.3.horizontal.decrease.circle"}
                    tintColor={picker.status ? STATUS_CONFIG[picker.status].bg : t.text}/>}
                    triggerLabel={<Text numberOfLines={1} ellipsizeMode="tail"
                        style={[styles.filterLabel, styles.filterLabelBold,
                            {color: picker.status ? STATUS_CONFIG[picker.status].bg : t.text}]}>
                        {picker.status ? STATUS_CONFIG[picker.status].label : tr("groups.allStatuses")}
                    </Text>}
                    triggerStyle={filterPill}
                    options={statusOptions} selected={picker.status ?? "all"}
                    accessibilityLabel={tr("groups.filterStatusA11y")}
                    onSelect={value => {
                        impact("soft");
                        if (value === "all") picker.setStatus(null);
                        else picker.setStatus(current => current === value ? null : value as GameStatus);
                    }}/>
            </View>
            <View style={[styles.filterGroup, styles.platformFilterGroup]}>
                <SelectMenu trigger={picker.platform
                    ? <PlatformIcon platform={picker.platform} size={iconSize}/>
                    : <SymbolView name="gamecontroller.fill" size={iconSize} tintColor={t.text}/>}
                    triggerLabel={<Text numberOfLines={1} ellipsizeMode="tail" adjustsFontSizeToFit minimumFontScale={0.6}
                        style={[styles.filterLabel, styles.filterLabelBold, {color: platformColor}]}>
                        {picker.platform ? STATUS_PLATFORM[picker.platform]?.label ?? picker.platform : tr("favorites.allGames")}
                    </Text>}
                    triggerStyle={filterPill}
                    options={platformOptions}
                    selected={picker.platform ? `platform:${picker.platform}` : "all"}
                    accessibilityLabel={tr("groups.filterPlatformA11y")}
                    onSelect={value => {
                        impact("light");
                        if (value === "all") picker.setPlatform(null);
                        else {
                            const platform = value.slice("platform:".length);
                            picker.setPlatform(current => current === platform ? null : platform);
                        }
                    }}/>
            </View>
            <SortMenu selected={picker.sort} options={sortKeys} onSelect={value => {
                impact("selection");
                picker.setSort(value);
            }}/>
        </View>
        <View style={styles.selectionRow}>
            <Text style={[styles.selectedCount, {color: t.secondaryText}]}>
                {tr("groups.selectedCount", {count: selected.size})}
            </Text>
            {visibleIds.length > 0 && <Pressable accessibilityRole="button" disabled={saving}
                accessibilityLabel={tr(allSelected ? "groups.clearFiltered" : "groups.selectFiltered")}
                accessibilityState={{selected: allSelected, disabled: saving}}
                onPress={() => {
                    impact("light");
                    onSelectedChange(visibleIds, !allSelected);
                }} style={styles.bulkButton}>
                <SymbolView name={allSelected ? "minus.circle" : "checkmark.circle"} size={20} tintColor={t.accent}/>
                <Text style={[styles.bulkLabel, {color: t.accent}]}>
                    {tr(allSelected ? "groups.clearFiltered" : "groups.selectFiltered")}
                </Text>
            </Pressable>}
        </View>
    </View>;
}

const styles = StyleSheet.create({
    container: {gap: 8, marginBottom: 8},
    search: {height: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, borderRadius: 22},
    searchInput: {flex: 1, height: 44, fontSize: 16, paddingVertical: 0},
    menuRow: {minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8},
    filterGroup: {flexDirection: "row", alignItems: "center", flexShrink: 1, minWidth: 0},
    platformFilterGroup: {flex: 1},
    filterLabel: {flexShrink: 1, minWidth: 0, fontSize: 14, marginLeft: 4},
    filterLabelBold: {fontWeight: "700"},
    selectionRow: {minHeight: 44, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 4},
    selectedCount: {fontSize: 13, flexShrink: 1},
    bulkButton: {minHeight: 44, flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 8, flexShrink: 1},
    bulkLabel: {fontSize: 14, fontWeight: "600", flexShrink: 1},
});
