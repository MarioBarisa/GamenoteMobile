import {useCallback, useMemo, useState} from "react";
import {RefreshControl, View, Text, TouchableOpacity, Pressable} from "react-native";
import {Stack} from "expo-router";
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

type FilterKey = 'top_rated' | 'completed' | 'playing' | 'paused' | 'dropped' | 'backlog' | 'wishlist';

const FILTER_ITEMS: { key: FilterKey; icon: string; label: string; color: string }[] = [ // vrsta switchera
    {key: 'top_rated', icon: 'star.fill', label: '5/5', color: '#FFD700'},
    {key: 'completed', icon: 'rosette', label: '100%', color: '#30D158'},
    {key: 'playing', icon: 'play.circle', label: 'Playing', color: '#0A84FF'},
    {key: 'paused', icon: 'pause.circle', label: 'Paused', color: '#FF9F0A'},

    {key: 'dropped', icon: 'multiply.circle', label: 'Dropped', color: '#FF453A'},
    {key: 'backlog', icon: 'tray.full', label: 'Backlog', color: '#b364da'},
    {key: 'wishlist', icon: 'heart', label: 'Wishlist', color: '#00ddf1'},
];

export default function FavoritesScreen() {
    const {t: tr} = useTranslation();
    const [sortBy, setSortBy] = useState<'rating' | 'playtime'>('rating');
    const [selectedPlatform, setPlatformFilter] = useState<string | null>(null);
    const [statusFilter, setStatusFilter] = useState<FilterKey | null>(null);

    const {themeColors: t} = useTheme();
    const {compactCards} = useSettings();

    const {games, deleteGame, refresh} = useUserGames();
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
    const filteredGames = useMemo(() => {
        let results = [...games];
        if (platformFilter) {
            results = results.filter(g => g.platform === platformFilter);
        }
        if (statusFilter === 'top_rated') {
            results = results.filter(g => g.rating === 5);
        } else if (statusFilter) {
            results = results.filter(g => g.status === statusFilter);
        }
        if (sortBy === 'rating') {
            results.sort((a, b) => (b.rating || 0) - (a.rating || 0));
        } else if (sortBy === 'playtime') {
            results.sort((a, b) => (b.play_time || 0) - (a.play_time || 0));
        }
        return results;
    }, [games, sortBy, platformFilter, statusFilter]);

    const onDelete = useCallback((id: string) => deleteGame(id), [deleteGame]);

    function toggleSort() {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); // nije potrbeno jace, samo light tap da korisnik dobije feedback
        setSortBy(prev => prev === 'rating' ? 'playtime' : 'rating');
    }

    return (
        <>
            <Stack.Screen
                options={{
                    headerRight: () => (
                        <TouchableOpacity
                            accessibilityLabel={tr("favorites.sortLabel")}
                            onPress={toggleSort}
                        >
                            <SymbolView
                                name={sortBy === 'rating' ? 'star.fill' : 'clock.fill'}
                                style={{width: 28, height: 28}}
                                tintColor={sortBy === 'rating' ? '#FFD700' : t.accent}
                            />
                        </TouchableOpacity>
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
            <GameLibraryList tab="favorites"
                compact={compactCards}
                games={filteredGames}
                onDelete={onDelete}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} />}
                ListHeaderComponent={
                    <View style={{
                        flexDirection: "row", justifyContent: "space-evenly", alignItems: "center",
                        backgroundColor: t.card, borderRadius: 12, marginBottom: 10, paddingVertical: 10,
                        overflow: 'hidden'
                    }}>
                        {FILTER_ITEMS.map(item => {
                            const active = statusFilter === item.key;
                            return (
                                <Pressable
                                    key={item.key}
                                    onPress={() => {
                                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
                                        setStatusFilter(prev => prev === item.key ? null : item.key);
                                    }}
                                    style={{
                                        alignItems: 'center', padding: 4, borderRadius: 10,
                                        backgroundColor: active ? `${item.color}30` : 'transparent',
                                        opacity: statusFilter && !active ? 0.35 : 1
                                    }}
                                >
                                    <SymbolView name={item.icon as any} style={{width: 28, height: 28}}
                                                tintColor={item.color} />
                                    <Text style={{fontSize: 10, color: t.secondaryText, marginTop: 4, fontWeight: "bold"}}>
                                        {item.label}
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


