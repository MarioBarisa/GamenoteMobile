import {screenContent} from "@/constants/layout";
import {ScreenFlatList} from "@/components/ScreenViewport";
import GroupPoster from "@/components/GroupPoster";
import {ActivityIndicator, Pressable, RefreshControl, Text, View, StyleSheet, TouchableOpacity} from "react-native";
import {useTheme} from "@/context/theme";
import {useGroups} from "@/context/GroupsContext";
import {useUserGames} from "@/hooks/useUserGames";
import {useMemo} from "react";
import {router} from "expo-router";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import {indexGamesById, validRating} from "@/utils/gameLibrary";



export default function GroupsIndex() {
    const {t: tr} = useTranslation();
    const {themeColors: t} = useTheme();
    const {groups, getGamesInGroup, refreshGroups, isLoading: isLoadingGroups, error: groupsError} = useGroups();

    const getGameCountLabel = (n: number) => {
        if (n === 1) return `${n} ${tr("groups.gameCountSingle")}`;
        if (n >= 2 && n <= 4) return `${n} ${tr("groups.gameCountFew")}`;
        return `${n} ${tr("groups.gameCountLabel")}`;
    };
    const {games, refresh: refreshGames, isLoading: isLoadingGames, error: gamesError} = useUserGames();
    const gamesMap = useMemo(() => indexGamesById(games), [games]);
    const loadError = groupsError === "groups.membershipError" ? gamesError : groupsError || gamesError;
    const retry = () => {
        void Promise.allSettled([refreshGames(), refreshGroups()]);
    };

    const getGroupGameImages = (gameIds: string[]) => {
        const found = gameIds
            .slice(0, 4)
            .map(gameId => gamesMap.get(gameId))
            .filter(Boolean);
        return Array.from({length: 4}, (_, i) => found[i] ?? null);
    };

    return (
        <ScreenFlatList
            backgroundColor={t.background}
            contentContainerStyle={screenContent.detail}
            refreshControl={
              <RefreshControl
                refreshing={isLoadingGroups || isLoadingGames}
                onRefresh={retry}
                tintColor={t.accent}
              />
            }
            data={groups}
            keyExtractor={group => group.id}
            ListHeaderComponent={groups.length > 0 && loadError ? <View style={{alignItems: "center", padding: 16, gap: 8}}>
                <Text accessibilityRole="alert" style={{color: t.destructive, textAlign: "center"}}>{tr("groups.loadError")}</Text>
                <Pressable accessibilityRole="button" onPress={retry} style={{minHeight: 44, justifyContent: "center"}}>
                    <Text style={{color: t.accent, fontWeight: "700"}}>{tr("groups.retry")}</Text>
                </Pressable>
            </View> : undefined}
            ListEmptyComponent={<View style={{alignItems: "center", justifyContent: "center", padding: 32, gap: 12, flexGrow: 1}}>
                {isLoadingGroups || isLoadingGames ? <ActivityIndicator color={t.accent}/> : loadError ? <>
                    <Text accessibilityRole="alert" style={{color: t.destructive, textAlign: "center"}}>{tr("groups.loadError")}</Text>
                    <Pressable accessibilityRole="button" onPress={retry} style={{minHeight: 44, justifyContent: "center"}}>
                        <Text style={{color: t.accent, fontWeight: "700"}}>{tr("groups.retry")}</Text>
                    </Pressable>
                </> : <Text style={{color: t.text, fontSize: 26, fontWeight: "bold", textAlign: "center"}}>
                    {tr("groups.empty")}
                </Text>}
            </View>}
            renderItem={({item: group}) => {
                const gameIds = getGamesInGroup(group.id);
                const groupGames = getGroupGameImages(gameIds);
                const realCount = gameIds.length;

                return (
                    <TouchableOpacity
                        accessibilityLabel={tr("groups.openA11y", {name: group.name})}
                        style={[styles.card, {backgroundColor: t.card}]}
                        onPress={() => router.push({
                            pathname: "/(tabs)/groups/group-detail",
                            params: {id: group.id}
                        })}
                        activeOpacity={0.75}
                    >
                        <View style={styles.headerRow}>
                            <View style={styles.titleSection}>
                                <Text style={{color: t.text, fontWeight: "700", fontSize: 18}}>{group.name}</Text>
                                {group.type && (
                                    <Text style={{
                                        color: t.secondaryText,
                                        fontSize: 12,
                                        marginTop: 2
                                    }}>{group.type}</Text>
                                )}
                            </View>
                            {validRating(group.rating) ? (
                                <View style={styles.ratingRow} accessible accessibilityLabel={tr("editGame.ratingValue", {rating: group.rating})}>
                                    {[1, 2, 3, 4, 5].map(star => (
                                        <SymbolView
                                            accessible={false}
                                            key={star}
                                            name={star <= group.rating! ? 'star.fill' : 'star'}
                                            style={{width: 22, height: 22}}
                                            tintColor={star <= group.rating! ? '#FF9F0A' : t.secondaryText}
                                        />
                                    ))}
                                </View>
                            ) : null}
                        </View>

                        <View style={styles.gamesPreview}>
                            <View style={styles.gameImagesRow}>
                                {groupGames.map((game, index) => (
                                    <View key={index} style={styles.gameImageWrapper}>
                                        <GroupPoster game={game} style={styles.gameImage} iconSize={18}/>
                                    </View>
                                ))}
                            </View>
                            <Text style={{color: t.secondaryText, fontSize: 11, marginTop: 4}}>
                                {getGameCountLabel(realCount)}
                            </Text>
                        </View>
                    </TouchableOpacity>
                );
            }}
        />
    );
}

const styles = StyleSheet.create({
    card: {
        margin: 12,
        padding: 12,
        borderRadius: 10,
    },
    headerRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        marginBottom: 8,
    },
    titleSection: {
        flex: 1,
    },
    ratingRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginLeft: 8,
    },
    gamesPreview: {
        marginTop: 10,
    },
    gameImagesRow: {
        flexDirection: 'row',
        gap: 6,
    },
    gameImageWrapper: {
        flex: 1,
    },
    gameImage: {
        width: '100%',
        height: 90,
        borderRadius: 6,
    },
});
