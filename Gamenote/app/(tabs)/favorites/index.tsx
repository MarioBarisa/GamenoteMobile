import {useCallback, useEffect, useMemo, useState} from "react";
import {RefreshControl, View, Text, Pressable} from "react-native";
import {useLibraryPreference} from "@/hooks/useLibraryPreference";
import {useLocalMode} from "@/context/localMode";
import SortMenu from "@/components/SortMenu";
import {filterCounts, matchesFilter, sortedGames, sortKeys} from "@/utils/library";
import {Stack, useLocalSearchParams, router} from "expo-router";
import {useTheme} from "@/context/theme";
import {useSettings} from "@/context/settings";
import {useUserGames} from "@/hooks/useUserGames";
import {STATUS_PLATFORM} from "@/common/StatusCommons";
import GameLibraryList from "@/components/GameLibraryList";
import {SymbolView} from "expo-symbols";
import * as Haptics from 'expo-haptics';
import {useTranslation} from "react-i18next";
import SelectMenu from "@/components/SelectMenu";
import PlatformIcon from "@/components/PlatformIcon";

type FilterKey = 'four' | 'top_rated' | 'completed' | 'playing' | 'paused' | 'dropped' | 'backlog' | 'wishlist';

const FILTER_ITEMS: { key: FilterKey; icon: string; label: string; color: string }[] = [ // vrsta switchera
    {key: 'top_rated', icon: 'star.fill', label: '5/5', color: '#FFD700'},
    {key: 'completed', icon: 'rosette', label: 'Completed', color: '#30D158'},
    {key: 'playing', icon: 'play.circle', label: 'Playing', color: '#0A84FF'},
    {key: 'paused', icon: 'pause.circle', label: 'Paused', color: '#FF9F0A'},

    {key: 'dropped', icon: 'multiply.circle', label: 'Dropped', color: '#FF453A'},
    {key: 'backlog', icon: 'tray.full', label: 'Backlog', color: '#b364da'},
    {key: 'wishlist', icon: 'heart', label: 'Wishlist', color: '#00ddf1'},
];

export default function FavoritesScreen() {
    const preference = useLibraryPreference("sort");
    return <Library key={preference.scope} preference={preference}/>;
}

function Library({preference}: {preference: ReturnType<typeof useLibraryPreference>}) {
    const {t: tr, i18n} = useTranslation();
    const local = useLocalMode().activeSource === "local";
    const {destination, visit} = useLocalSearchParams<{destination?: string; visit?: string}>();
    const [temporary, setTemporary] = useState(false);
    const saved = sortKeys.find(key => key === preference.value) ?? "rating";
    const sortBy = temporary ? "playtime" : saved;
    const [selectedPlatform, setPlatformFilter] = useState<string | null>(null);
    const [statusFilter, setStatusFilter] = useState<FilterKey | null>(null);

    const {themeColors: t} = useTheme();
    const {compactCards} = useSettings();

    const {games, deleteGame, refresh, isLoading, error} = useUserGames();
    const [refreshing, setRefreshing] = useState(false);

    // Odvojeno stanje za pull-to-refresh
    const onRefresh = useCallback(async () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        setRefreshing(true);
        try {
            await refresh();
        } finally {
            setRefreshing(false);
        }
    }, [refresh]);

    const platforms = useMemo(
        () => [...new Set(games.map(g => g.platform).filter(Boolean))] as string[],
        [games]
    );

    const platformFilter = selectedPlatform && platforms.includes(selectedPlatform) ? selectedPlatform : null;
    const subset = useMemo(() => platformFilter ? games.filter(g => g.platform === platformFilter) : games, [platformFilter, games]);
    const counts = useMemo(() => filterCounts(subset), [subset]);
    const filteredGames = useMemo(() => sortedGames(subset.filter(g => matchesFilter(g, statusFilter)), sortBy, i18n.language),
        [subset, sortBy, statusFilter, i18n.language]);
    const onDelete = useCallback((id: string) => deleteGame(id), [deleteGame]);
    const active = statusFilter || platformFilter;
    function reset() {
        setPlatformFilter(null);
        setStatusFilter(null);
        setTemporary(false);
    }
    const [lastVisit, setLastVisit] = useState<string>();
    if (destination && lastVisit !== visit) {
        setLastVisit(visit);
        setPlatformFilter(null);
        setStatusFilter(FILTER_ITEMS.find(item => item.key === destination)?.key ?? null);
        setTemporary(destination === "playtime");
    }
    useEffect(() => {
        if (destination) router.setParams({destination: undefined});
    }, [destination, visit]);
    const failed = !!error && !games.length;

    return (
        <>
            <Stack.Screen
                options={{
                    headerRight: () => (
                        <SortMenu selected={sortBy} options={sortKeys}
                            onSelect={value => {
                                void Haptics.selectionAsync();
                                setTemporary(false);
                                preference.save(value);
                            }}/>
                    ),
                    headerLeft: () => (
                        <SelectMenu
                            trigger={platformFilter ? <PlatformIcon platform={platformFilter} size={28}/> : undefined}
                            systemImage="gamecontroller.fill"
                            iconColor={t.text}
                            options={[
                                {label: tr("favorites.allGames"), value: "all", systemImage: "gamecontroller.fill"},
                                ...platforms.map(p => ({label: STATUS_PLATFORM[p]?.label ?? p, value: `platform:${p}`})),
                            ]}
                            selected={platformFilter === null ? "all" : `platform:${platformFilter}`}
                            onSelect={(value) => {
                                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                                // Isti odabir ponovno gasi filter
                                if (value === "all") setPlatformFilter(null);
                                else {
                                    const platform = value.slice("platform:".length);
                                    setPlatformFilter(prev => prev === platform ? null : platform);
                                }
                            }}
                        />
                    )
                }}
            />
            <GameLibraryList tab="favorites" key={visit}
                showSkeleton={isLoading && !games.length}
                empty={<View style={{alignItems: "center", padding: 20}}>
                    {(failed || active) && <Text style={{color: t.secondaryText}}>{tr(failed ? "ui.failed" : "ui.noMatch")}</Text>}
                    <Pressable accessibilityRole="button" style={{padding: 14}} onPress={failed ? onRefresh : active ? reset :
                        () => router.push(local ? "/(modals)/addGameModal" : {pathname: "/search", params: {catalog: "yes"}})}>
                        <Text style={{color: t.accent}}>{tr(failed ? "ui.retry" : active ? "ui.reset" : local ? "ui.localEmpty" : "ui.empty")}</Text>
                    </Pressable>
                </View>}
                compact={compactCards}
                games={filteredGames}
                onDelete={onDelete}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} />}
                ListHeaderComponent={
                    <View style={{
                        flexDirection: "row", justifyContent: "space-evenly", alignItems: "center",
                        backgroundColor: t.card, borderRadius: 12, marginBottom: 10, paddingVertical: 10,
                        overflow: "hidden"
                    }}>
                        {FILTER_ITEMS.map(item => {
                            const star = item.key === "top_rated";
                            const key = star && statusFilter === "four" ? "four" : item.key;
                            const label = key === "four" ? "4/5+" : item.label;
                            const active = statusFilter === key;
                            return (
                                <Pressable
                                    key={item.key} accessibilityRole="button" accessibilityState={{selected: active}}
                                    accessibilityLabel={label + ", " + (counts[key] ?? 0)}
                                    onLongPress={star ? () => {
                                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
                                        setStatusFilter(active && key === "four" ? null : "four");
                                    } : undefined}
                                    onPress={() => {
                                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
                                        setStatusFilter(active ? null : item.key);
                                    }}
                                    style={{
                                        alignItems: "center", padding: 4, borderRadius: 10, flexShrink: 1,
                                        backgroundColor: active ? `${item.color}30` : "transparent",
                                        opacity: statusFilter && !active ? 0.35 : 1
                                    }}
                                >
                                    <SymbolView name={item.icon as any} style={{width: 28, height: 28}} tintColor={item.color}/>
                                    <Text numberOfLines={1} adjustsFontSizeToFit style={{fontSize: 10, color: t.secondaryText, marginTop: 4, fontWeight: "bold"}}>
                                        {label}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </View>
                }
            />
        </>
    );
}


