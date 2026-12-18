import {useLocalScreenshots} from "@/hooks/useLocalScreenshots";
import {screenContent} from "@/constants/layout";
import {ScreenScrollView, ScreenViewport} from "@/components/ScreenViewport";
import ScreenshotCarousel from "@/components/ScreenshotCarousel";
import {useGamePresentation} from "@/context/localMode";
import {useLocalSearchParams, Stack, useRouter, useSegments} from "expo-router";
import {useEffect, useRef, useState} from "react";
import {Image} from "expo-image";
import {AccessibilityInfo, StyleSheet, Text, View, Pressable, Share} from "react-native";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import ImageGallery from "@/components/ImageGallery";
import {Game} from "@/common/Game";
import {SeriesGame} from "@/common/GameSeries";
import {useTheme} from "@/context/theme";
import {colors} from "@/constants/theme";
import {SymbolView} from "expo-symbols";
import {STATUS_CONFIG} from "@/common/StatusCommons";
import {formatCalendarDate, formatPlaytime} from "@/utils/format";
import {selectDetailsGame, validRating} from "@/utils/gameLibrary";
import {isProgressModeKey, PROGRESS_MODE_MAP, progressLabel, progressColor} from "@/common/ProgressSources";
import {useTranslation} from "react-i18next";
import {useUserGames} from "@/hooks/useUserGames";
import {useGroups} from "@/context/GroupsContext";
import OwnedGameChooser from "@/components/OwnedGameChooser";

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

export default function GameDetailsScreen() {
    const {t: tr, i18n} = useTranslation();
    const {theme} = useTheme();
    const t = colors[theme];
    const [contentWidth, setContentWidth] = useState(0);
    const isLargeScreen = contentWidth >= 400;
    const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
    const [ownedChoices, setOwnedChoices] = useState<Game[] | null>(null);
    const [showDetails, setShowDetails] = useState<boolean>(false);
    const [expandedNotesFor, setExpandedNotesFor] = useState<string | null>(null);
    const [truncatedNotesFor, setTruncatedNotesFor] = useState<string | null>(null);
    const [copiedField, setCopiedField] = useState<string | null>(null);
    const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
        if (copyTimer.current) clearTimeout(copyTimer.current);
    }, []);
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
    const game = selectDetailsGame(userGames, parsed, isLocal);
    const {photos, failed} = useLocalScreenshots(isLocal ? game ?? undefined : undefined);
    if (!game) {
        return (
            <ScreenViewport backgroundColor={t.background}>
                <Text style={{color: t.text, padding: 16}}>{tr('gameDetails.notFound')}</Text>
            </ScreenViewport>
        )
    }

    const gameKey = game.db_id ?? game.game_id;
    const notesExpanded = expandedNotesFor === gameKey;
    const notesTruncated = truncatedNotesFor === gameKey;
    const editField = (focus?: string) => router.push({
        pathname: "/(modals)/modalEdit",
        params: {game: JSON.stringify(game), ...(focus ? {focus} : {})},
    });
    const copyValue = async (field: string, value: string) => {
        try {
            await Clipboard.setStringAsync(value);
            setCopiedField(field);
            if (copyTimer.current) clearTimeout(copyTimer.current);
            copyTimer.current = setTimeout(() => setCopiedField(null), 1600);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            AccessibilityInfo.announceForAccessibility(tr("gameDetails.copied"));
        } catch {
            setCopiedField(null);
            AccessibilityInfo.announceForAccessibility(tr("gameDetails.copyError"));
        }
    };

    const openOwnedGames = (matches: Game[]) => {
      if (matches.length > 1) {
        setOwnedChoices(matches);
        return;
      }
      if (matches[0]) router.push({pathname: `/(tabs)/${tab}/details`, params: {game: JSON.stringify(matches[0])}});
    };
    const navigateToReferencedGame = (seriesItem: SeriesGame) => {
      const id = isLocal && String(game.game_id).startsWith("igdb-") ? `igdb-${seriesItem.id}` : String(seriesItem.id);
      const matched = userGames.filter(g => g.game_id === id);
      if (matched.length) {
        openOwnedGames(matched);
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
    const platformValue = platform ? (typeof game.play_time === 'number'
        ? tr('gameCard.playtimeOnPlatform', {hours: formatPlaytime(game.play_time, i18n.language), platform: platform.label})
        : tr('gameCard.onPlatform', {platform: platform.label})) : "";
    const datesValue = [
        game.start_date ? `${tr("gameDetails.startLabel")}${formatCalendarDate(game.start_date, i18n.language)}` : "",
        game.end_date ? `${tr("gameDetails.endLabel")}${formatCalendarDate(game.end_date, i18n.language)}` : tr("gameDetails.now"),
    ].filter(Boolean).join(" · ");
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
                            <Pressable accessibilityLabel={tr("gameDetails.editA11y")} hitSlop={10}
                                       onPress={() => editField()} style={{marginRight: 6, marginLeft: 4, minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center"}}>
                                <SymbolView name="square.and.pencil" style={{width: 32, height: 32}} tintColor={t.text}/>
                            </Pressable>

                            {!isLocal && <Pressable
                                accessibilityLabel={tr("gameDetails.shareA11y")}
                                accessibilityHint={tr("gameDetails.copyLink")}
                                hitSlop={10}
                                onPress={() => {
                                    const shareUrl = `https://gamenote.eu/shared?id=${game.game_id}`;
                                    const message = tr('gameDetails.shareText', {gameName: game.title, shareUrl});
                                    Share.share({message});
                                }}
                                onLongPress={() => void copyValue("share", `https://gamenote.eu/shared?id=${game.game_id}`)}
                                style={{marginRight: 6, marginLeft: 4, minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center"}}
                            >
                                <SymbolView
                                    name={copiedField === "share" ? "checkmark" : "square.and.arrow.up"}
                                    style={{width: 32, height: 32}}
                                    tintColor={t.text}
                                />
                            </Pressable>}
                        </View>
                    ),
                }}
            />
            <ScreenScrollView contentContainerStyle={[screenContent.detail, {gap: 10, padding: 8}]}
                        backgroundColor={t.background}
                        automaticallyAdjustContentInsets={true}>
                <View onLayout={event => setContentWidth(event.nativeEvent.layout.width)} style={[styles.card,
                    {
                        backgroundColor: t.card,
                        borderColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA',
                    },
                ]}>

                    {failed && <Text style={{color: t.destructive}}>{tr("screens.localMode.screenshotError")}</Text>}
                    <ScreenshotCarousel images={galleryImages} isLocal={isLocal} onOpen={setSelectedIndex}/>
                    <View style={{paddingHorizontal: 12, paddingTop: 8, flexDirection: "row", alignItems: "center", gap: 8}}>
                        <Text selectable onLongPress={() => void copyValue("title", game.title)}
                              accessibilityLabel={game.title} accessibilityHint={tr("gameDetails.copyTitle")} style={{color: t.text, fontSize: 22, fontWeight: "800", flex: 1}}>
                            {game.title}
                        </Text>
                        {copiedField === "title" && <SymbolView name="checkmark" style={{width: 18, height: 18}} tintColor={t.accent}/>}
                    </View>
                    <View style={{
                        padding: 8,
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                    }}>
                        {game.status ? (
                            <Pressable accessibilityRole="button" accessibilityLabel={`${tr("gameDetails.editStatus")}: ${STATUS_CONFIG[game.status]?.label ?? ""}`}
                                onPress={() => editField("status")}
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
                            <Pressable accessibilityRole="button" accessibilityLabel={`${tr("gameDetails.editPlaytime")}: ${platformValue}`}
                                       onPress={() => editField("playtime")} style={[
                                styles.badge,
                                {
                                    backgroundColor: theme === 'dark' ? '#2C2C2E' : '#F2F2F7',
                                }
                            ]}>
                                <Text style={[styles.boldFont, {color: platform.text, fontSize: isLargeScreen ? 15 : 13}]}
                                      numberOfLines={1}
                                      adjustsFontSizeToFit
                                      minimumFontScale={0.8}>
                                    {platformValue}
                                </Text>
                            </Pressable>
                        ) : null}
                    </View>
                    <View style={{paddingHorizontal: 12, paddingVertical: 8, gap: 16}}>


                        <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}}>
                            {label ? (
                                <Pressable accessibilityRole="button" accessibilityLabel={`${tr("gameDetails.editProgress")}: ${mode?.label ?? tr("gameDetails.progressLabel")} ${label}`}
                                           onPress={() => editField("progress")} style={{gap: 2, flexShrink: 1, minHeight: 44, justifyContent: "center"}}>
                                    <Text style={{fontSize: 12, color: t.secondaryText, fontWeight: "700"}}>{mode?.label ?? tr("gameDetails.progressLabel")}</Text>
                                    <Text style={{fontSize: 18, fontWeight: "800", color: prColor}}>{label}</Text>
                                </Pressable>
                            ) : <Pressable accessibilityRole="button" accessibilityLabel={`${tr("gameDetails.editProgress")}: ${tr("gameDetails.noProgress")}`} onPress={() => editField("progress")} style={{minHeight: 44, justifyContent: "center"}}>
                                <Text style={{fontSize: 16, fontWeight: "600", color: t.secondaryText}}>{tr("gameDetails.noProgress")}</Text>
                            </Pressable>}

                            {validRating(game.rating) && (
                                <Pressable accessibilityRole="button" accessibilityLabel={tr("editGame.ratingValue", {rating: game.rating})}
                                           accessibilityHint={tr("gameDetails.editRating")} onPress={() => editField("rating")} style={{flexDirection: "row", gap: 4, minHeight: 44, alignItems: "center"}}>
                                    {[1, 2, 3, 4, 5].map(star => (
                                        <SymbolView
                                            accessible={false}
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
                            <Pressable accessibilityRole="button" accessibilityLabel={`${tr("gameDetails.editDates")}: ${datesValue}`}
                                       onPress={() => editField("dates")} style={{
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
                                    <Text style={{color: '#51d834', fontWeight: '700', fontSize: isLargeScreen ? 15 : 13}}
                                          numberOfLines={1}
                                          adjustsFontSizeToFit
                                          minimumFontScale={0.8}>
                                        {tr("gameDetails.startLabel")}{formatCalendarDate(game.start_date, i18n.language)}
                                    </Text>
                                ) : <Text style={{color: t.secondaryText, fontSize: isLargeScreen ? 15 : 13}}>?</Text>}

                                <SymbolView
                                    name="arrow.right"
                                    style={{width: isLargeScreen ? 16 : 14, height: isLargeScreen ? 16 : 14}}
                                    tintColor={t.secondaryText}
                                />

                                {game.end_date ? (
                                    <Text style={{color: '#607de8', fontWeight: '700', fontSize: isLargeScreen ? 15 : 13}}
                                          numberOfLines={1}
                                          adjustsFontSizeToFit
                                          minimumFontScale={0.8}>
                                        {tr("gameDetails.endLabel")}{formatCalendarDate(game.end_date, i18n.language)}
                                    </Text>
                                ) : <Text style={{color: t.secondaryText, fontSize: isLargeScreen ? 15 : 13}}>{tr("gameDetails.now")}</Text>}
                            </Pressable>
                        )}

                        {game.notes ? (
                            <View style={{gap: 6}}>
                                <View style={{flexDirection: "row", alignItems: "center", gap: 8}}>
                                    <Text style={{color: t.text, fontSize: 20, fontWeight: "600", flex: 1}}>{tr("gameDetails.notesLabel")}</Text>
                                    {copiedField === "notes" && <SymbolView name="checkmark" style={{width: 18, height: 18}} tintColor={t.accent}/>}
                                </View>
                                <Pressable onPress={() => editField("notes")} onLongPress={() => void copyValue("notes", game.notes ?? "")}
                                           accessibilityLabel={`${tr("gameDetails.editNotes")}: ${game.notes}`} accessibilityHint={tr("gameDetails.copyNotes")}>
                                    <Text selectable numberOfLines={notesExpanded ? undefined : 4}
                                          style={{fontStyle: "italic", fontSize: 14, color: t.text, lineHeight: 20}}>{game.notes}</Text>
                                </Pressable>
                                {!notesExpanded && <Text pointerEvents="none" accessible={false} accessibilityElementsHidden
                                      importantForAccessibility="no-hide-descendants"
                                      onTextLayout={event => setTruncatedNotesFor(event.nativeEvent.lines.length > 4 ? gameKey : null)}
                                      style={[styles.notesMeasurement, {color: t.text}]}>{game.notes}</Text>}
                                {(notesTruncated || notesExpanded) && <Pressable accessibilityRole="button"
                                      onPress={() => setExpandedNotesFor(notesExpanded ? null : gameKey)} style={{minHeight: 44, justifyContent: "center", alignSelf: "flex-start"}}>
                                    <Text style={{color: t.accent, fontWeight: "700"}}>{tr(notesExpanded ? "gameDetails.showLess" : "gameDetails.showMore")}</Text>
                                </Pressable>}
                            </View>
                        ) : null}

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
                                    }}>{formatCalendarDate(game.releaseDate, i18n.language)}</Text>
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
            {ownedChoices && <OwnedGameChooser games={ownedChoices} onClose={() => setOwnedChoices(null)} onSelect={record => {
                setOwnedChoices(null);
                router.push({pathname: `/(tabs)/${tab}/details`, params: {game: JSON.stringify(record)}});
            }}/>}
        </>

    );
}


const styles = StyleSheet.create({
    title: {
        fontSize: 24, fontWeight: '800', marginBottom: 8
    },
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
    notesMeasurement: {
        position: 'absolute', left: 0, right: 0, top: 0, opacity: 0,
        fontStyle: 'italic', fontSize: 14, lineHeight: 20,
    },
    boldFont: {
        fontWeight: '700'
    },
})
