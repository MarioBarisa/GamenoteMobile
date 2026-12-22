import {catalogScoreColor, seriesDestination} from "@/utils/catalog";
import {useSettings} from "@/context/settings";
import GameShareButton from "@/components/GameShareButton";
import {useCopy} from "@/hooks/useCopy";
import {useLocalScreenshots, type GalleryItem} from "@/hooks/useLocalScreenshots";
import {screenContent} from "@/constants/layout";
import {ScreenScrollView, ScreenViewport} from "@/components/ScreenViewport";
import ScreenshotCarousel from "@/components/ScreenshotCarousel";
import {useGamePresentation} from "@/context/localMode";
import {useLocalSearchParams, Stack, useRouter, useSegments} from "expo-router";
import {useState} from "react";
import GameSeries from "@/components/GameSeries";
import GameMetadata from "@/components/GameMetadata";
import {ActionSheetIOS, StyleSheet, Text, View, Pressable} from "react-native";
import {Game} from "@/common/Game";
import {SeriesGame} from "@/common/GameSeries";
import {useTheme} from "@/context/theme";
import {SymbolView} from "expo-symbols";
import {gameDate, STATUS_CONFIG} from "@/common/StatusCommons";
import {isProgressModeKey, PROGRESS_MODE_MAP, progressLabel, progressColor} from "@/common/ProgressSources";
import {useTranslation} from "react-i18next";
import {useUserGames} from "@/hooks/useUserGames";
import {useGroups} from "@/context/GroupsContext";

function GameNotes({notes, edit}: {notes: string; edit?: () => void}) {
    const {t} = useTranslation();
    const {themeColors: colors} = useTheme();
    const {copy} = useCopy();
    const [expanded, setExpanded] = useState(false);
    const [long, setLong] = useState(false);
    const style = {fontStyle: "italic" as const, fontSize: 14, color: colors.text};
    return <View>
        <Text style={{fontSize: 20, fontWeight: "600", color: colors.text, marginBottom: 8}}>{t("gameDetails.notesLabel")}</Text>
        <Text style={[style, {position: "absolute", width: "100%", opacity: 0}]} pointerEvents="none"
            accessibilityElementsHidden onTextLayout={e => setLong(e.nativeEvent.lines.length > 4)}>{notes}</Text>
        <Text onPress={edit} onLongPress={() => copy("notes", notes)} style={style} numberOfLines={expanded ? undefined : 4}>{notes}</Text>
        {long && <Pressable accessibilityRole="button" accessibilityState={{expanded}} style={{paddingVertical: 12}}
            onPress={() => setExpanded(!expanded)}>
            <Text style={{color: colors.accent}}>{t(expanded ? "ui.less" : "ui.more")}</Text>
        </Pressable>}
    </View>;
}

export default function GameDetailsScreen() {
    const {t: tr, i18n} = useTranslation();
    const {theme, themeColors: t} = useTheme();
    const [contentWidth, setContentWidth] = useState(0);
    const isLargeScreen = contentWidth >= 400;
    const {display} = useSettings();
    const [showDetails, setShowDetails] = useState(!display.collapseDetails);
    const {game: gameParam} = useLocalSearchParams<{ game: string }>()
    const {games: userGames} = useUserGames();
    const {isLocal, canEditLibrary, imageUrl, platformStyle, trackers} = useGamePresentation();
    const {getGroupsForGame} = useGroups();
    const router = useRouter();
    const segments = useSegments();
    const tab = segments[1] as 'home' | 'favorites' | 'search' | 'groups';

    const parsed: Game | null = (() => {
        try {
            return gameParam ? JSON.parse(gameParam) : null
        } catch {
            return null;
        }
    })();
    const game = parsed?.db_id ? userGames.find(entry => entry.db_id === parsed.db_id)
        : !isLocal && parsed?.game_id ? userGames.find(entry => !entry.db_id && entry.game_id === parsed.game_id) : undefined;
    const {copy, copied} = useCopy();
    const {photos, failed} = useLocalScreenshots(isLocal ? game ?? undefined : undefined);
    if (!game) {
        return (
            <ScreenViewport backgroundColor={t.background}>
                <Text style={{color: t.text, padding: 16}}>{tr('gameDetails.notFound')}</Text>
            </ScreenViewport>
        )
    }

    const canEdit = canEditLibrary && !!game.db_id;
    function editAction(target?: string) {
        if (!canEdit) return undefined;
        return () => router.push({pathname: "/(modals)/modalEdit", params: {game: JSON.stringify(game), target}});
    }
    const navigateToReferencedGame = (seriesItem: SeriesGame) => {
      const {id, records} = seriesDestination(userGames, seriesItem.id, isLocal);
      if (records.length > 1) {
          ActionSheetIOS.showActionSheetWithOptions({options: [...records.map(g => g.platform || g.title), tr("common.cancel")],
              cancelButtonIndex: records.length}, index => {
              if (records[index]) router.push({pathname: segments[0] === "game" ? "/game" : `/(tabs)/${tab}/details`, params: {game: JSON.stringify(records[index])}});
          });
          return;
      }
      const matched = records[0];
      if (matched) {
        router.push({
          pathname: segments[0] === "game" ? "/game" : `/(tabs)/${tab}/details`,
          params: {game: JSON.stringify(matched)},
        });
      } else {
        router.push({
          pathname: segments[0] === "game" ? "/catalog" : "/(tabs)/search/rawg-details",
          params: {game: JSON.stringify({id, name: seriesItem.name, background_image: seriesItem.background_image})},
        });
      }
    };


    const galleryImages: GalleryItem[] = [...new Set((game.screenshot_urls ?? []).flatMap(url => imageUrl(url) || []))];
    for (const photo of photos) galleryImages.push(photo);
    const platform = platformStyle(game.platform);
    const tracker = trackers?.find(item => item.key === game.progress_mode);
    const prColor = tracker?.color ?? progressColor(game.progress_value, game.progress_total);

    const mode = game.progress_mode && isProgressModeKey(game.progress_mode)
        ? PROGRESS_MODE_MAP[game.progress_mode]
        : tracker;

    const hasProgressValue = typeof game.progress_value === 'number' && (game.progress_value > 0 || mode?.key.startsWith("local_"));
    const label = hasProgressValue ? progressLabel(game.progress_mode, game.progress_value, game.progress_total) : null;

    return (
        <>
            <Stack.Screen
                options={{
                    title: game.title,
                    headerBackTitle: tr("common.back"),
                    headerRight: canEdit ? () => (<View style={{flexDirection: 'row', alignItems: 'center', gap: 4}}>
                            <Pressable accessibilityRole="button" accessibilityLabel={tr("gameDetails.editA11y")}
                                       accessibilityHint={tr("gameDetails.copyTitleHint")} onPress={editAction()}
                                       onLongPress={() => copy("title", game.title)}
                                       style={{width: 44, height: 44, alignItems: "center", justifyContent: "center"}}>
                                <SymbolView name={copied === "title" ? "checkmark" : "square.and.pencil"} size={28} tintColor={t.text}/>
                            </Pressable>
                            {!isLocal && <GameShareButton gameId={game.game_id} title={game.title}/>}
                        </View>
                    ) : undefined,
                }}
            />
            <ScreenScrollView contentContainerStyle={[screenContent.detail, {gap: 10, padding: 8}]}
                        backgroundColor={t.background}
                        automaticallyAdjustContentInsets={true}>
                <Text accessibilityRole="header" selectable style={[screenContent.gameTitle, {color: t.text}]}>
                    {game.title}
                </Text>
                <View onLayout={event => setContentWidth(event.nativeEvent.layout.width)} style={[styles.card,
                    {
                        backgroundColor: t.card,
                        borderColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA',
                    },
                ]}>

                    {failed && <Text style={{color: t.destructive}}>{tr("screens.localMode.screenshotError")}</Text>}
                    <ScreenshotCarousel images={galleryImages} isLocal={isLocal}/>
                    <View style={{
                        padding: 8,
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                    }}>
                        {game.status ? (
                            <Pressable accessibilityRole={canEdit ? "button" : undefined} disabled={!canEdit} onPress={editAction("status")}
                                style={[
                                    styles.badge,
                                    {
                                        backgroundColor: STATUS_CONFIG[game.status]?.bg,
                                        marginBottom: 0,
                                    },
                                ]}
                            >
                                <Text style={{color: STATUS_CONFIG[game.status]?.text, fontWeight: '700', fontSize: isLargeScreen ? 15 : 13}}>
                                    {STATUS_CONFIG[game.status] && STATUS_CONFIG[game.status].label}
                                </Text>
                            </Pressable>
                        ) : null}

                        {game.platform ? (
                            <Pressable accessibilityRole={canEdit ? "button" : undefined} disabled={!canEdit} onPress={editAction("play_time")} style={[
                                styles.badge,
                                {
                                    backgroundColor: theme === 'dark' ? '#2C2C2E' : '#F2F2F7',
                                    flexDirection: "row", alignItems: "center", gap: 5,
                                }
                            ]}>
                                <Text style={[styles.boldFont, {color: platform?.text ?? t.text, textAlign: "center", flexShrink: 1,
                                    fontSize: isLargeScreen ? 15 : 13}]}>
                                    {typeof game.play_time === "number" ? game.play_time.toLocaleString(i18n.language) + " h · " : ""}
                                    {game.platform}
                                </Text>
                            </Pressable>
                        ) : null}
                    </View>
                    <View style={{paddingHorizontal: 12, paddingVertical: 8, gap: 16}}>


                        <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}}>
                            {label ? (
                                <Pressable accessibilityRole={canEdit ? "button" : undefined} disabled={!canEdit} onPress={editAction("progress")} style={{gap: 2, flexShrink: 1}}>
                                    <Text style={{
                                        fontSize: 12,
                                        color: t.secondaryText,
                                        fontWeight: '700',
                                    }}>{mode?.label ?? tr("gameDetails.progressLabel")}</Text>
                                    <Text style={{fontSize: 18, fontWeight: '800', color: prColor}}>
                                        {label}
                                    </Text>
                                </Pressable>
                            ) : (
                                <Text onPress={editAction("progress")} style={{fontSize: 16, fontWeight: '600', color: t.secondaryText}}>{tr("gameDetails.noProgress")}</Text>)}

                            {typeof game.rating === 'number' && (
                                <Pressable accessibilityRole={canEdit ? "button" : undefined} disabled={!canEdit} onPress={editAction("rating")} accessibilityLabel={game.rating + "/5"} style={{flexDirection: 'row', gap: 4}}>
                                    {[1, 2, 3, 4, 5].map(star => (
                                        <SymbolView
                                            key={star}
                                            name={star <= game.rating! ? 'star.fill' : 'star'}
                                            style={{width: 24, height: 24}}
                                            tintColor={star <= game.rating! ? '#FF9F0A' : t.secondaryText}
                                        />
                                    ))}
                                </Pressable>
                            )}

                        </View>

                        {!!(game.start_date || game.end_date) && (
                            <View style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 6,
                                backgroundColor: theme === 'dark' ? '#2C2C2E' : '#F2F2F7',
                                paddingVertical: isLargeScreen ? 8 : 6,
                                paddingHorizontal: isLargeScreen ? 16 : 12,
                                borderRadius: 8,
                                alignSelf: 'center'
                            }}>
                                {game.start_date ? (
                                    <Text onPress={editAction("start_date")} style={{color: '#51d834', fontWeight: '700', fontSize: isLargeScreen ? 15 : 13}}
                                          numberOfLines={1}
                                          adjustsFontSizeToFit
                                          minimumFontScale={0.8}>
                                        {tr("gameDetails.startLabel")}{gameDate(game.start_date)?.toLocaleDateString(i18n.language)}
                                    </Text>
                                ) : <Text style={{color: t.secondaryText, fontSize: isLargeScreen ? 15 : 13}}>?</Text>}

                                <SymbolView
                                    name="arrow.right"
                                    style={{width: isLargeScreen ? 16 : 14, height: isLargeScreen ? 16 : 14}}
                                    tintColor={t.secondaryText}
                                />

                                {game.end_date ? (
                                    <Text onPress={editAction("end_date")} style={{color: '#607de8', fontWeight: '700', fontSize: isLargeScreen ? 15 : 13}}
                                          numberOfLines={1}
                                          adjustsFontSizeToFit
                                          minimumFontScale={0.8}>
                                        {tr("gameDetails.endLabel")}{gameDate(game.end_date)?.toLocaleDateString(i18n.language)}
                                    </Text>
                                ) : <Text style={{color: t.secondaryText, fontSize: isLargeScreen ? 15 : 13}}>{tr("gameDetails.now")}</Text>}
                            </View>
                        )}

                        {game.notes && <GameNotes key={game.db_id + game.notes} notes={game.notes} edit={editAction("notes")}/>}

                        {(() => {
                            const gameGroups = getGroupsForGame(game.db_id ?? game.game_id);
                            if (gameGroups.length === 0) return null;
                            return (
                                <>
                                    <Text style={{color: t.text, fontSize: 20, fontWeight: '600', marginTop: 12}}>{tr("gameDetails.groupsSection")}</Text>
                                    {gameGroups.map((g) => (
                                        <Pressable
                                            key={g.id}
                                            onPress={() => router.push({pathname: "/(tabs)/groups/group-detail", params: {id: g.id}})}
                                            style={{
                                                flexDirection: 'row',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                paddingVertical: 8,
                                                paddingHorizontal: 12,
                                                borderRadius: 10,
                                                backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA',
                                                marginTop: 4,
                                            }}
                                        >
                                            <Text style={{color: t.text, fontSize: 14, fontWeight: '600', flex: 1}}>{g.name}</Text>
                                            <SymbolView name="chevron.right" style={{width: 14, height: 14}} tintColor={t.secondaryText} />
                                        </Pressable>
                                    ))}
                                </>
                            );
                        })()}

                    </View>
                </View>
                <View style={[styles.card, {
                    backgroundColor: t.card,
                    borderColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA',
                }]}>
                    <Pressable
                        accessibilityRole="button" accessibilityState={{expanded: showDetails}}
                        onPress={() => setShowDetails(prev => !prev)}
                        style={{
                            flexDirection: 'row',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            padding: 16,
                        }}
                    >
                        <Text style={{color: t.text, fontSize: 18, fontWeight: '700'}}>
                            {tr("gameDetails.detailsSection")}
                        </Text>
                        <SymbolView
                            name={showDetails ? 'chevron.up' : 'chevron.down'}
                            style={{width: 18, height: 18}}
                            tintColor={t.secondaryText}
                        />
                    </Pressable>

                    {showDetails && (
                        <View style={{
                            paddingHorizontal: 16,
                            paddingTop: 12,
                            gap: 12,
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderTopColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA',
                        }}>
                            <GameMetadata genre={game.genre}/>

                            {game.publisher ? (
                                <View style={{flexDirection: 'row', justifyContent: 'space-between'}}>
                                    <Text style={{color: t.secondaryText, fontSize: 14}}>{tr("gameDetails.developer")}</Text>
                                    <Text
                                        style={{color: t.text, fontSize: 14, fontWeight: '600', flex: 1, textAlign: 'right'}}>{game.publisher}</Text>
                                </View>
                            ) : null}

                            {game.releaseDate ? (
                                <View style={{flexDirection: 'row', justifyContent: 'space-between'}}>
                                    <Text style={{color: t.secondaryText, fontSize: 14}}>{tr("gameDetails.releaseYear")}</Text>
                                    <Text style={{
                                        color: t.text,
                                        fontSize: 14,
                                        fontWeight: '600'
                                    }}>{gameDate(game.releaseDate)?.toLocaleDateString(i18n.language) ?? game.releaseDate}</Text>
                                </View>
                            ) : null}

                            {game.metacriticScore ? (
                                <View style={{
                                    flexDirection: 'row',
                                    justifyContent: 'space-between',
                                    alignItems: 'center'
                                }}>
                                    <Text style={{color: t.secondaryText, fontSize: 14}}>
                                        {tr(String(game.game_id).startsWith("igdb-") ? "gameDetails.igdbScore" : "gameDetails.metacritic")}
                                    </Text>
                                    <View style={{
                                        backgroundColor: catalogScoreColor(game.metacriticScore),
                                        width: 36,
                                        height: 36,
                                        borderRadius: 4,
                                        justifyContent: 'center',
                                        alignItems: 'center',
                                        borderColor: 'rgba(0,0,0,0.1)'
                                    }}>
                                        <Text style={{
                                            color: '#000000',
                                            fontSize: 16,
                                            fontWeight: 'bold'
                                        }}>
                                            {game.metacriticScore}
                                        </Text>
                                    </View>
                                </View>
                            ) : null}

                            <GameSeries title={game.title} series={game.series} release={game.releaseDate} id={game.game_id}
                                        onOpen={navigateToReferencedGame}/>

                            {game.about ? (
                                <View style={{gap: 4}}>
                                    <Text style={{color: t.secondaryText, fontSize: 14}}>{tr("gameDetails.descriptionSection")}</Text>
                                    <Text style={{color: t.text, fontSize: 14, lineHeight: 20}}>{game.about}</Text>
                                </View>
                            ) : null}

                        </View>
                    )}
                </View>

            </ScreenScrollView>
        </>

    );
}


const styles = StyleSheet.create({
    badge: {
        alignSelf: 'flex-start', maxWidth: "100%", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, marginBottom: 8
    },
    meta: {
        fontSize: 13, marginTop: 4
    },
    notesBox: {
        padding: 12, borderRadius: 10, marginTop: 12
    },
    card: {
        borderRadius: 12,
        overflow: 'hidden',
        marginBottom: 12,
        borderWidth: StyleSheet.hairlineWidth,
        shadowColor: '#000',
        shadowOpacity: 0.08,
        shadowRadius: 8,
        shadowOffset: {width: 0, height: 3},
        elevation: 2,
    },
    image: {
        width: '100%',
        height: '100%',
    },
    imagePlaceholder: {
        width: '100%',
        height: '100%',
        justifyContent: 'center',
        alignItems: 'center',
    },
    boldFont: {
        fontWeight: '700'
    },
})
