import GameShareButton from "@/components/GameShareButton";
import {useCopy} from "@/hooks/useCopy";
import {useLocalScreenshots} from "@/hooks/useLocalScreenshots";
import {screenContent} from "@/constants/layout";
import {ScreenScrollView, ScreenViewport} from "@/components/ScreenViewport";
import ScreenshotCarousel from "@/components/ScreenshotCarousel";
import {useGamePresentation} from "@/context/localMode";
import {useLocalSearchParams, Stack, useRouter, useSegments} from "expo-router";
import {useState} from "react";
import {Image} from "expo-image";
import {ActionSheetIOS, StyleSheet, Text, View, Pressable} from "react-native";
import ImageGallery from "@/components/ImageGallery";
import {Game} from "@/common/Game";
import {SeriesGame} from "@/common/GameSeries";
import {useTheme} from "@/context/theme";
import {SymbolView} from "expo-symbols";
import {gameDate, STATUS_CONFIG} from "@/common/StatusCommons";
import {isProgressModeKey, PROGRESS_MODE_MAP, progressLabel, progressColor} from "@/common/ProgressSources";
import {useTranslation} from "react-i18next";
import {useUserGames} from "@/hooks/useUserGames";
import {useGroups} from "@/context/GroupsContext";

function getPrequelAndSequel(series: SeriesGame[], currentReleaseDate: string): { prequel?: SeriesGame; sequel?: SeriesGame } {
  const sorted = [...series].sort((a, b) => {
    if (!a.released) return 1;
    if (!b.released) return -1; // NE SVE IGRE SAMO IGRU PRIJE I IGRU POSLJE
    return new Date(a.released).getTime() - new Date(b.released).getTime();
  });

  const currentIndex = sorted.findIndex(s => s.released === currentReleaseDate);

  if (currentIndex === -1) {
    if (!currentReleaseDate) return {};
    const currentDate = new Date(currentReleaseDate).getTime();
    let closestBefore: SeriesGame | undefined;
    let closestAfter: SeriesGame | undefined;
    let minBeforeDiff = Infinity;
    let minAfterDiff = Infinity;

    for (const s of sorted) {
      if (!s.released) continue;
      const diff = new Date(s.released).getTime() - currentDate;
      if (diff < 0 && Math.abs(diff) < minBeforeDiff) {
        minBeforeDiff = Math.abs(diff);
        closestBefore = s;
      } else if (diff > 0 && diff < minAfterDiff) {
        minAfterDiff = diff;
        closestAfter = s;
      }
    }
    return { prequel: closestBefore, sequel: closestAfter };
  }

  return {
    prequel: currentIndex > 0 ? sorted[currentIndex - 1] : undefined,
    sequel: currentIndex < sorted.length - 1 ? sorted[currentIndex + 1] : undefined,
  };
}

function GameNotes({notes, edit}: {notes: string; edit: () => void}) {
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
    const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
    const [showDetails, setShowDetails] = useState<boolean>(false);
    const {game: gameParam} = useLocalSearchParams<{ game: string }>()
    const {games: userGames} = useUserGames();
    const {isLocal, imageUrl, platformStyle, trackers} = useGamePresentation();
    const {getGroupsForGame} = useGroups();
    const router = useRouter();
    const segments = useSegments();
    const tab = segments[1] as 'home' | 'favorites' | 'search';

    const parsed: Game | null = (() => {
        try {
            return gameParam ? JSON.parse(gameParam) : null
        } catch {
            return null;
        }
    })();
    const game = parsed?.db_id ? userGames.find(entry => entry.db_id === parsed.db_id)
        : !isLocal ? parsed : undefined;
    const {copy, copied} = useCopy();
    const {photos, failed} = useLocalScreenshots(isLocal ? game ?? undefined : undefined);
    if (!game) {
        return (
            <ScreenViewport backgroundColor={t.background}>
                <Text style={{color: t.text, padding: 16}}>{tr('gameDetails.notFound')}</Text>
            </ScreenViewport>
        )
    }

    const edit = (target?: string) => router.push({pathname: "/(modals)/modalEdit", params: {game: JSON.stringify(game), target}});
    const navigateToReferencedGame = (seriesItem: SeriesGame) => {
      const id = isLocal && String(game.game_id).startsWith("igdb-") ? `igdb-${seriesItem.id}` : String(seriesItem.id);
      const records = userGames.filter(g => String(g.game_id) === id && !!g.db_id);
      if (records.length > 1) {
          ActionSheetIOS.showActionSheetWithOptions({options: [...records.map(g => g.platform || g.title), tr("common.cancel")],
              cancelButtonIndex: records.length}, index => {
              if (records[index]) router.push({pathname: `/(tabs)/${tab}/details`, params: {game: JSON.stringify(records[index])}});
          });
          return;
      }
      const matched = records[0];
      if (matched) {
        router.push({
          pathname: `/(tabs)/${tab}/details`,
          params: {game: JSON.stringify(matched)},
        });
      } else {
        router.push({
          pathname: '/(tabs)/search/rawg-details',
          params: {game: JSON.stringify({id, name: seriesItem.name, background_image: seriesItem.background_image})},
        });
      }
    };

    const {prequel, sequel} = getPrequelAndSequel(game?.series ?? [], game?.releaseDate ?? '');

    const galleryImages = [...new Set((game.screenshot_urls ?? []).flatMap(url => imageUrl(url) || []))];
    for (const photo of photos) galleryImages.push(photo.uri);
    const platform = platformStyle(game.platform);
    const tracker = trackers?.find(item => item.key === game.progress_mode);
    const prColor = tracker?.color ?? progressColor(game.progress_value, game.progress_total);

    const mode = game.progress_mode && isProgressModeKey(game.progress_mode)
        ? PROGRESS_MODE_MAP[game.progress_mode]
        : tracker;

    const hasProgressValue = typeof game.progress_value === 'number' && (game.progress_value > 0 || mode?.key.startsWith("local_"));
    const label = hasProgressValue ? progressLabel(game.progress_mode, game.progress_value, game.progress_total) : null;

    const metacriticColor = (() => {
        let meta;
        if (game?.metacriticScore === undefined) {
            meta = 0;
        } else {
            meta = game.metacriticScore;
        }
        const clamped = Math.max(0, Math.min(meta, 100))
        if (clamped >= 90) return '#00CE7A'
        if (clamped >= 75) return '#66CC33'
        if (clamped >= 50) return '#FFCC33'
        return '#FF0000'
    })()

    return (
        <>
            <Stack.Screen
                options={{
                    title: game.title,
                    headerBackTitle: tr("common.back"),
                    headerRight: () => (<View style={{flexDirection: 'row', alignItems: 'center', gap: 4}}>
                            <Pressable accessibilityRole="button" accessibilityLabel={tr("gameDetails.editA11y")}
                                       accessibilityHint={tr("gameDetails.copyTitleHint")} onPress={() => edit()}
                                       onLongPress={() => copy("title", game.title)}
                                       style={{width: 44, height: 44, alignItems: "center", justifyContent: "center"}}>
                                <SymbolView name={copied === "title" ? "checkmark" : "square.and.pencil"} size={28} tintColor={t.text}/>
                            </Pressable>
                            {!isLocal && <GameShareButton gameId={game.game_id} title={game.title}/>}
                        </View>
                    ),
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
                    <ScreenshotCarousel images={galleryImages} isLocal={isLocal} onOpen={setSelectedIndex}/>
                    <View style={{
                        padding: 8,
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                    }}>
                        {game.status ? (
                            <Pressable accessibilityRole="button" onPress={() => edit("status")}
                                style={[
                                    styles.badge,
                                    {
                                        backgroundColor: STATUS_CONFIG[game.status]?.bg,
                                        marginBottom: 0,
                                    },
                                ]}
                            >
                                <Text style={{color: '#fff', fontWeight: '700', fontSize: isLargeScreen ? 15 : 13}}>
                                    {STATUS_CONFIG[game.status]?.label}
                                </Text>
                            </Pressable>
                        ) : null}

                        {platform ? (
                            <Pressable accessibilityRole="button" onPress={() => edit("play_time")} style={[
                                styles.badge,
                                {
                                    backgroundColor: theme === 'dark' ? '#2C2C2E' : '#F2F2F7',
                                }
                            ]}>
                                <Text style={[styles.boldFont, {color: platform.text, fontSize: isLargeScreen ? 15 : 13}]}
                                      numberOfLines={1}
                                      adjustsFontSizeToFit
                                      minimumFontScale={0.8}>
                                    {typeof game.play_time === 'number'
                                        ? `${game.play_time.toLocaleString(i18n.language)} h · ${platform.label}`
                                        : `via ${platform.label}`}
                                </Text>
                            </Pressable>
                        ) : null}
                    </View>
                    <View style={{paddingHorizontal: 12, paddingVertical: 8, gap: 16}}>


                        <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}}>
                            {label ? (
                                <Pressable accessibilityRole="button" onPress={() => edit("progress")} style={{gap: 2, flexShrink: 1}}>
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
                                <Text onPress={() => edit("progress")} style={{fontSize: 16, fontWeight: '600', color: t.secondaryText}}>{tr("gameDetails.noProgress")}</Text>)}

                            {typeof game.rating === 'number' && (
                                <Pressable accessibilityRole="button" onPress={() => edit("rating")} accessibilityLabel={game.rating + "/5"} style={{flexDirection: 'row', gap: 4}}>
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
                                    <Text onPress={() => edit("start_date")} style={{color: '#51d834', fontWeight: '700', fontSize: isLargeScreen ? 15 : 13}}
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
                                    <Text onPress={() => edit("end_date")} style={{color: '#607de8', fontWeight: '700', fontSize: isLargeScreen ? 15 : 13}}
                                          numberOfLines={1}
                                          adjustsFontSizeToFit
                                          minimumFontScale={0.8}>
                                        {tr("gameDetails.endLabel")}{gameDate(game.end_date)?.toLocaleDateString(i18n.language)}
                                    </Text>
                                ) : <Text style={{color: t.secondaryText, fontSize: isLargeScreen ? 15 : 13}}>{tr("gameDetails.now")}</Text>}
                            </View>
                        )}

                        {game.notes && <GameNotes key={game.db_id + game.notes} notes={game.notes} edit={() => edit("notes")}/>}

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
                            {game.genre ? (
                                <View style={{flexDirection: 'row', justifyContent: 'space-between'}}>
                                    <Text style={{color: t.secondaryText, fontSize: 14}}>{tr("gameDetails.genre")}</Text>
                                    <Text style={{color: t.text, fontSize: 14, fontWeight: '600', flex: 1, textAlign: 'right'}}>{game.genre}</Text>
                                </View>
                            ) : null}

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
                                        backgroundColor: metacriticColor,
                                        width: 36,
                                        height: 36,
                                        borderRadius: 4,
                                        justifyContent: 'center',
                                        alignItems: 'center',
                                        borderColor: 'rgba(0,0,0,0.1)'
                                    }}>
                                        <Text style={{
                                            color: '#FFFFFF',
                                            fontSize: 16,
                                            fontWeight: 'bold'
                                        }}>
                                            {game.metacriticScore}
                                        </Text>
                                    </View>
                                </View>
                            ) : null}

                            {game.series && game.series.length > 0 ? (
                                <View style={{gap: 8, marginTop: 8}}>
                                    <Text style={{color: t.secondaryText, fontSize: 14, marginBottom: 4}}>
                                        {tr("gameDetails.seriesSection")}
                                    </Text>
                                    {prequel ? (() => {
                                        const year = prequel.released ? prequel.released.split('-')[0] : '';
                                        return (
                                            <Pressable
                                                key={`prequel-${prequel.id}`}
                                                onPress={() => navigateToReferencedGame(prequel)}
                                                style={{
                                                    flexDirection: 'row',
                                                    alignItems: 'center',
                                                    gap: 12,
                                                    backgroundColor: theme === 'dark' ? '#2C2C2E' : '#F2F2F7',
                                                    padding: 8,
                                                    borderRadius: 8,
                                                }}
                                            >
                                                <Image
                                                    source={{uri: imageUrl(prequel.background_image)}}
                                                    style={{width: 100, aspectRatio: 10 / 7, borderRadius: 4}}
                                                    contentFit="cover"
                                                    cachePolicy={isLocal ? "memory" : "memory-disk"}
                                                    transition={{duration: 200, effect: "cross-dissolve"}}
                                                />
                                                <View style={{flex: 1}}>
                                                    <Text
                                                        style={{color: t.text, fontSize: 14, fontWeight: '600'}}
                                                        numberOfLines={1}
                                                    >
                                                        {prequel.name}
                                                    </Text>
                                                    {year ? (
                                                        <Text style={{color: t.secondaryText, fontSize: 12}}>
                                                            {year}.
                                                        </Text>
                                                    ) : null}
                                                </View>
                                            </Pressable>
                                        );
                                    })() : (
                                        <Text style={{color: t.secondaryText, fontSize: 13, fontStyle: 'italic'}}>
                                            {tr("gameDetails.noPrequel")}
                                        </Text>
                                    )}
                                    {sequel ? (() => {
                                        const year = sequel.released ? sequel.released.split('-')[0] : '';
                                        return (
                                            <Pressable
                                                key={`sequel-${sequel.id}`}
                                                onPress={() => navigateToReferencedGame(sequel)}
                                                style={{
                                                    flexDirection: 'row',
                                                    alignItems: 'center',
                                                    gap: 12,
                                                    backgroundColor: theme === 'dark' ? '#2C2C2E' : '#F2F2F7',
                                                    padding: 8,
                                                    borderRadius: 8,
                                                }}
                                            >
                                                <Image
                                                    source={{uri: imageUrl(sequel.background_image)}}
                                                    style={{width: 100, aspectRatio: 10 / 7, borderRadius: 4}}
                                                    contentFit="cover"
                                                    cachePolicy={isLocal ? "memory" : "memory-disk"}
                                                    transition={{duration: 200, effect: "cross-dissolve"}}
                                                />
                                                <View style={{flex: 1}}>
                                                    <Text
                                                        style={{color: t.text, fontSize: 14, fontWeight: '600'}}
                                                        numberOfLines={1}
                                                    >
                                                        {sequel.name}
                                                    </Text>
                                                    {year ? (
                                                        <Text style={{color: t.secondaryText, fontSize: 12}}>
                                                            {year}.
                                                        </Text>
                                                    ) : null}
                                                </View>
                                            </Pressable>
                                        );
                                    })() : (
                                        <Text style={{color: t.secondaryText, fontSize: 13, fontStyle: 'italic'}}>
                                            {tr("gameDetails.noSequel")}
                                        </Text>
                                    )}
                                </View>
                            ) : null}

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
            {selectedIndex !== null && (
                <ImageGallery
                    images={galleryImages}
                    initialIndex={selectedIndex}
                    onClose={() => setSelectedIndex(null)}
                />
            )}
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
