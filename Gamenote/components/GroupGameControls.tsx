import {Pressable, StyleSheet, Text, TextInput, View} from "react-native";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import {GAME_STATUSES, STATUS_CONFIG, STATUS_PLATFORM, type GameStatus} from "@/common/StatusCommons";
import {useTheme} from "@/context/theme";
import {useImpact} from "@/hooks/useImpact";
import {groupGameId, useGroupGamePicker} from "@/hooks/useGroupGamePicker";
import {sortKeys} from "@/utils/library";
import SelectMenu from "@/components/SelectMenu";
import SortMenu from "@/components/SortMenu";

const STATUS_ICONS: Record<GameStatus, string> = {
    playing: "play.circle",
    paused: "pause.circle",
    completed: "rosette",
    dropped: "multiply.circle",
    backlog: "tray.full",
    wishlist: "heart",
};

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
    const selected = new Set(selectedIds);
    const visibleIds = [...new Set(picker.visibleGames.map(groupGameId))];
    const allSelected = visibleIds.length > 0 && visibleIds.every(id => selected.has(id));
    const platformOptions = [
        {label: tr("favorites.allGames"), value: "all", systemImage: "gamecontroller.fill"},
        ...picker.platforms.map(platform => ({
            label: STATUS_PLATFORM[platform]?.label ?? platform,
            value: `platform:${platform}`,
            systemImage: "gamecontroller.fill",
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
            <View style={styles.platformFilter}>
                <SelectMenu label={null} systemImage="line.3.horizontal.decrease.circle"
                    iconColor={picker.platform ? t.accent : t.text} options={platformOptions}
                    selected={picker.platform ? `platform:${picker.platform}` : "all"}
                    onSelect={value => {
                        impact("light");
                        if (value === "all") picker.setPlatform(null);
                        else {
                            const platform = value.slice("platform:".length);
                            picker.setPlatform(current => current === platform ? null : platform);
                        }
                    }}/>
                {picker.platform && <Text numberOfLines={1} ellipsizeMode="tail"
                    style={[styles.platformLabel, {color: t.text}]}>
                    {STATUS_PLATFORM[picker.platform]?.label ?? picker.platform}
                </Text>}
            </View>
            <SortMenu selected={picker.sort} options={sortKeys} onSelect={value => {
                impact("selection");
                picker.setSort(value);
            }}/>
            {picker.filtersActive && <Pressable accessibilityRole="button" accessibilityLabel={tr("ui.reset")}
                onPress={() => {
                    impact("soft");
                    picker.reset();
                }} style={styles.resetButton}>
                <SymbolView name="arrow.uturn.backward" size={20} tintColor={t.accent}/>
            </Pressable>}
        </View>
        <View style={[styles.statusRow, {backgroundColor: t.card}]}>
            {GAME_STATUSES.map(status => {
                const config = STATUS_CONFIG[status];
                const active = picker.status === status;
                return <Pressable key={status} accessibilityRole="button" accessibilityLabel={config.label}
                    accessibilityState={{selected: active}} onPress={() => {
                        impact("soft");
                        picker.setStatus(active ? null : status);
                    }} style={[styles.statusButton, {
                        backgroundColor: active ? `${config.bg}30` : "transparent",
                        opacity: picker.status && !active ? 0.35 : 1,
                    }]}>
                    <SymbolView name={STATUS_ICONS[status] as any} style={styles.statusIcon} tintColor={config.bg}/>
                    <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.statusLabel, {
                        color: active ? config.bg : t.secondaryText,
                    }]}>{config.label}</Text>
                </Pressable>;
            })}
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
    menuRow: {minHeight: 44, flexDirection: "row", alignItems: "center", gap: 4},
    platformFilter: {flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center"},
    platformLabel: {flexShrink: 1, fontSize: 14, marginLeft: 4},
    resetButton: {width: 44, height: 44, alignItems: "center", justifyContent: "center"},
    statusRow: {flexDirection: "row", flexWrap: "wrap", justifyContent: "space-evenly", borderRadius: 12, paddingVertical: 8},
    statusButton: {minWidth: 44, flexShrink: 1, alignItems: "center", padding: 4, borderRadius: 10},
    statusIcon: {width: 26, height: 26},
    statusLabel: {fontSize: 10, fontWeight: "700", marginTop: 4},
    selectionRow: {minHeight: 44, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 4},
    selectedCount: {fontSize: 13, flexShrink: 1},
    bulkButton: {minHeight: 44, flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 8, flexShrink: 1},
    bulkLabel: {fontSize: 14, fontWeight: "600", flexShrink: 1},
});
