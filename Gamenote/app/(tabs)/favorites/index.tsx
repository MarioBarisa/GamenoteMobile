import {useCallback, useEffect, useMemo, useState, type SetStateAction} from "react";
import {RefreshControl, View, Text, Pressable, ScrollView} from "react-native";
import {Stack, useLocalSearchParams, useRouter} from "expo-router";
import {useTheme} from "@/context/theme";
import {useSettings} from "@/context/settings";
import {useUserGames} from "@/hooks/useUserGames";
import {STATUS_CONFIG, STATUS_PLATFORM} from "@/common/StatusCommons";
import GameLibraryList from "@/components/GameLibraryList";
import {SymbolView} from "expo-symbols";
import * as Haptics from 'expo-haptics';
import {useTranslation} from "react-i18next";
import SelectMenu from "@/components/SelectMenu";
import PlatformIcon from "@/components/PlatformIcon";
import {filterLibrary, libraryCounts, parseLibraryFilter, SORT_OPTIONS, sortGames, type LibraryFilter, type SortOption} from "@/utils/gameLibrary";
import {usePersistentSort} from "@/hooks/usePersistentSort";
import {useAuth} from "@/context/auth";
import {useLocalMode} from "@/context/localMode";

const FILTER_ITEMS: {key: LibraryFilter; icon: string; color: string}[] = [
    {key: 'top_rated', icon: 'star.fill', color: '#FFD700'},
    {key: 'high_rated', icon: 'star.leadinghalf.filled', color: '#FF9F0A'},
    {key: 'completed', icon: 'rosette', color: '#30D158'},
    {key: 'playing', icon: 'play.circle', color: '#0A84FF'},
    {key: 'paused', icon: 'pause.circle', color: '#FF9F0A'},
    {key: 'dropped', icon: 'multiply.circle', color: '#FF453A'},
    {key: 'backlog', icon: 'tray.full', color: '#b364da'},
    {key: 'wishlist', icon: 'heart', color: '#00ddf1'},
];

const SORT_ICONS: Record<SortOption, string> = {
    recent: "calendar", oldest: "calendar", title_asc: "textformat", title_desc: "textformat",
    rating_desc: "star.fill", rating_asc: "star", playtime_desc: "clock.fill", playtime_asc: "clock",
};

export default function FavoritesScreen() {
    const {t: tr, i18n} = useTranslation();
    const router = useRouter();
    const params = useLocalSearchParams<{status?: string; sort?: string; platform?: string}>();
    const {themeColors: t} = useTheme();
    const {compactCards} = useSettings();
    const {user} = useAuth();
    const {activeSource, resetRevision} = useLocalMode();
    const {games, deleteGame, refresh, isLoading, error} = useUserGames();
    const [refreshing, setRefreshing] = useState(false);
    const owner = `${activeSource}:${user?.id ?? "guest"}:${activeSource === "local" ? resetRevision : 0}`;
    const [filterState, setFilterState] = useState<{owner: string; platform: string | null; status: LibraryFilter | null}>(
        {owner, platform: null, status: null},
    );
    const selectedPlatform = filterState.owner === owner ? filterState.platform : null;
    const statusFilter = filterState.owner === owner ? filterState.status : null;
    const setPlatformFilter = useCallback((next: SetStateAction<string | null>) => {
        setFilterState(previous => {
            const current = previous.owner === owner ? previous : {owner, platform: null, status: null};
            return {...current, owner, platform: typeof next === "function" ? next(current.platform) : next};
        });
    }, [owner]);
    const setStatusFilter = useCallback((next: SetStateAction<LibraryFilter | null>) => {
        setFilterState(previous => {
            const current = previous.owner === owner ? previous : {owner, platform: null, status: null};
            return {...current, owner, status: typeof next === "function" ? next(current.status) : next};
        });
    }, [owner]);
    const {sort, selectSort} = usePersistentSort(owner);

    useEffect(() => {
        if (params.status === undefined && params.sort === undefined && params.platform === undefined) return;
        const timer = setTimeout(() => {
            if (params.status !== undefined) {
                const status = parseLibraryFilter(params.status);
                if (status !== undefined) setStatusFilter(status);
            }
            if (typeof params.platform === "string") setPlatformFilter(params.platform === "all" ? null : params.platform);
            if (params.sort !== undefined && SORT_OPTIONS.includes(params.sort as SortOption)) {
                selectSort(params.sort as SortOption, false);
            }
            router.setParams({status: undefined, sort: undefined, platform: undefined});
        }, 0);
        return () => clearTimeout(timer);
    }, [params.status, params.sort, params.platform, router, selectSort, setPlatformFilter, setStatusFilter]);

    const onRefresh = useCallback(async () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        setRefreshing(true);
        try {
            await refresh();
        } finally {
            setRefreshing(false);
        }
    }, [refresh]);

    const platforms = useMemo(() => [...new Set(games.map(g => g.platform).filter(Boolean))] as string[], [games]);
    const platformFilter = selectedPlatform && platforms.includes(selectedPlatform) ? selectedPlatform : null;
    const counts = useMemo(() => libraryCounts(games, platformFilter), [games, platformFilter]);
    const filteredGames = useMemo(() => sortGames(
        filterLibrary(games, platformFilter, statusFilter), sort, i18n.language,
    ), [games, platformFilter, statusFilter, sort, i18n.language]);
    const onDelete = useCallback((id: string) => deleteGame(id), [deleteGame]);
    const resetFilters = useCallback(() => {
        setFilterState({owner, platform: null, status: null});
        router.setParams({status: undefined, platform: undefined, sort: undefined});
    }, [owner, router]);
    const activeFilterName = statusFilter ? statusFilter === "top_rated" || statusFilter === "high_rated"
        ? tr(`favorites.filter.${statusFilter}`) : STATUS_CONFIG[statusFilter].label : "";
    const filterDescription = [activeFilterName, platformFilter].filter(Boolean).join(" · ");
    const hasFilters = Boolean(statusFilter || platformFilter);

    return (
        <>
            <Stack.Screen options={{
                headerRight: () => (
                    <SelectMenu
                        trigger={<View accessible accessibilityRole="button" accessibilityLabel={tr("favorites.sortLabel")}>
                            <SymbolView name={SORT_ICONS[sort] as any} style={{width: 28, height: 28}} tintColor={t.accent}/>
                        </View>}
                        options={SORT_OPTIONS.map(option => ({label: tr(`favorites.sort.${option}`), value: option, systemImage: SORT_ICONS[option]}))}
                        selected={sort}
                        onSelect={value => {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            selectSort(value as SortOption);
                        }}
                    />
                ),
                headerLeft: () => (
                    <SelectMenu
                        trigger={platformFilter ? <PlatformIcon platform={platformFilter} size={28}/> : undefined}
                        systemImage="gamecontroller.fill" iconColor={t.text}
                        options={[{label: tr("favorites.allGames"), value: "all", systemImage: "gamecontroller.fill"},
                            ...platforms.map(p => ({label: STATUS_PLATFORM[p]?.label ?? p, value: `platform:${p}`}))]}
                        selected={platformFilter === null ? "all" : `platform:${platformFilter}`}
                        onSelect={value => {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            if (value === "all") setPlatformFilter(null);
                            else {
                                const platform = value.slice("platform:".length);
                                setPlatformFilter(prev => prev === platform ? null : platform);
                            }
                        }}
                    />
                )
            }}/>
            <GameLibraryList tab="favorites" compact={compactCards} games={filteredGames} onDelete={onDelete}
                showSkeleton={isLoading && games.length === 0} error={error} onRetry={onRefresh}
                emptyTitle={tr(games.length === 0 ? "library.emptyTitle" : "library.noResultsTitle")}
                emptyMessage={hasFilters ? tr("library.noResultsFiltered", {filters: filterDescription}) : tr("library.emptyMessage")}
                onResetFilters={hasFilters ? resetFilters : undefined}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent}/>}
                ListHeaderComponent={<View style={{gap: 8}}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{
                        gap: 4, backgroundColor: t.card, borderRadius: 12, marginBottom: 2, paddingVertical: 8, paddingHorizontal: 6,
                    }}>
                        {FILTER_ITEMS.map(item => {
                            const active = statusFilter === item.key;
                            const label = item.key === "top_rated" ? "5/5" : item.key === "high_rated" ? "4/5+" :
                                STATUS_CONFIG[item.key as keyof typeof STATUS_CONFIG].label;
                            return <Pressable key={item.key} accessibilityRole="button" accessibilityState={{selected: active}}
                                accessibilityLabel={`${label}, ${counts[item.key]}`}
                                onPress={() => {
                                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
                                    setStatusFilter(prev => prev === item.key ? null : item.key);
                                }}
                                style={{alignItems: 'center', justifyContent: "center", minWidth: 64, minHeight: 56, padding: 5, borderRadius: 10,
                                    backgroundColor: active ? `${item.color}30` : 'transparent', opacity: statusFilter && !active ? 0.65 : 1}}>
                                <SymbolView name={item.icon as any} style={{width: 25, height: 25}} tintColor={item.color}/>
                                <Text style={{fontSize: 10, color: t.text, marginTop: 3, fontWeight: "bold"}} numberOfLines={1}>{label}</Text>
                                <Text style={{fontSize: 10, color: t.secondaryText}}>{counts[item.key]}</Text>
                            </Pressable>;
                        })}
                    </ScrollView>
                    {hasFilters && <View style={{flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4}}>
                        <Text style={{color: t.secondaryText, flex: 1, fontSize: 13}} numberOfLines={2}>
                            {tr("library.activeFilters", {filters: filterDescription, count: filteredGames.length})}
                        </Text>
                        <Pressable accessibilityRole="button" onPress={resetFilters} hitSlop={8} style={{minHeight: 44, justifyContent: "center"}}>
                            <Text style={{color: t.accent, fontWeight: "700"}}>{tr("library.resetFilters")}</Text>
                        </Pressable>
                    </View>}
                </View>}
            />
        </>
    );
}
