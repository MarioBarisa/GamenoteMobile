import {screenContent} from "@/constants/layout";
import {ScreenFlatList} from "@/components/ScreenViewport";
import type {Game} from "@/common/Game";
import {getLocalState} from "@/services/localData";
import {useGamePresentation} from "@/context/localMode";
import GroupPoster from "@/components/GroupPoster";
import {ActivityIndicator, Pressable, RefreshControl, Text, View, StyleSheet, TouchableOpacity} from "react-native";
import {useTheme} from "@/context/theme";
import {useGroups} from "@/context/GroupsContext";
import {useUserGames} from "@/hooks/useUserGames";
import {useMemo} from "react";
import {router} from "expo-router";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";

export default function GroupsIndex() {
    const {t: tr} = useTranslation();
    const {theme, themeColors: t} = useTheme();
    const cardColor = theme === "dark" ? "#18181A" : t.card;
    const {isLocal, imageUrl} = useGamePresentation();
    const {groups, getGamesInGroup, refreshGroups, error: groupError, isLoading: isLoadingGroups} = useGroups();

    const {games, error: gamesError, refresh: refreshGames, isLoading: isLoadingGames} = useUserGames();
    const loading = isLoadingGroups || isLoadingGames;
    const failed = groupError || gamesError;
    const message = groups.length ? "ui.stale" : groupError ?? "ui.failed";
    const gamesMap = useMemo(() => new Map(games.map(g => [g.db_id ?? g.game_id, g])), [games]);

    return (
        <ScreenFlatList
            backgroundColor={t.background}
            contentContainerStyle={screenContent.detail}
            refreshControl={
              <RefreshControl
                refreshing={isLoadingGroups || isLoadingGames}
                onRefresh={() => { void refreshGames(); void refreshGroups(); }}
                tintColor={t.accent}
              />
            }
            data={groups}
            keyExtractor={group => group.id}
            ListHeaderComponent={failed ? <Pressable accessibilityRole="button" onPress={() => {
                void refreshGames();
                void refreshGroups();
            }} style={{padding: 16}}>
                <Text style={{color: t.text}}>{tr(message)}</Text>
                <Text style={{color: t.accent}}>{tr("ui.retry")}</Text>
            </Pressable> : undefined}
            ListEmptyComponent={loading ? <ActivityIndicator/> : failed ? undefined :
                <Text style={{color: t.text, fontSize: 26, fontWeight: "bold", textAlign: "center", padding: 32}}>
                    {tr("groups.empty")}
                </Text>
            }
            renderItem={({item: group}) => {
                const groupGames: Game[] = [];
                const posters = isLocal ? getLocalState().posters : undefined;
                let realCount = 0;
                for (const id of getGamesInGroup(group.id)) {
                    const game = gamesMap.get(id);
                    if (!game) continue;
                    realCount++;
                    if (!posters?.has(id) && !imageUrl(game.image_url) && !imageUrl(game.background_image)) continue;
                    const rank = groupGames.findIndex(other => (other.rating ?? -1) < (game.rating ?? -1));
                    if (rank >= 0) groupGames.splice(rank, 0, game);
                    else groupGames.push(game);
                    if (groupGames.length > 4) groupGames.pop();
                }

                const gameCount = tr("screens.localMode.gameCount", {count: realCount});
                return (
                    <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={[tr("groups.openA11y", {name: group.name}), gameCount].join(", ")}
                        style={[styles.card, {backgroundColor: cardColor}]}
                        onPress={() => router.push({
                            pathname: "/(tabs)/groups/group-detail",
                            params: {id: group.id}
                        })}
                        activeOpacity={0.75}
                    >
                        {groupGames.length > 0 && <GroupPoster games={groupGames} cardColor={cardColor}/>}
                        <View style={styles.info}>
                            <View style={styles.row}>
                                <Text style={[styles.name, {color: t.text}]} numberOfLines={2}>{group.name}</Text>
                                {typeof group.rating === "number" && <View style={styles.rating}>
                                    <SymbolView name="star.fill" size={15} tintColor="#FF9F0A"/>
                                    <Text style={{color: t.text, fontWeight: "600"}}>{group.rating}/5</Text>
                                </View>}
                            </View>
                            <View style={[styles.row, {flexWrap: "wrap"}]}>
                                {!!group.type && <Text style={[styles.type, {color: t.text, borderColor: t.secondaryText}]}>{group.type}</Text>}
                                <View style={styles.count}>
                                    <SymbolView name="rectangle.stack" size={14} tintColor={t.secondaryText}/>
                                    <Text style={{color: t.secondaryText, fontSize: 13, fontWeight: "500"}}>{gameCount}</Text>
                                </View>
                            </View>
                        </View>
                    </TouchableOpacity>
                );
            }}
        />
    );
}

const styles = StyleSheet.create({
    card: {marginHorizontal: 12, marginBottom: 14, borderRadius: 16, overflow: "hidden"},
    count: {flexDirection: "row", alignItems: "center", gap: 5},
    info: {paddingHorizontal: 14, paddingVertical: 10, gap: 6},
    row: {flexDirection: "row", alignItems: "center", gap: 10},
    name: {flex: 1, fontWeight: "700", fontSize: 18},
    rating: {flexDirection: "row", alignItems: "center", gap: 4},
    type: {flexShrink: 1, fontSize: 12, fontWeight: "500", borderWidth: 1, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 2},
});
