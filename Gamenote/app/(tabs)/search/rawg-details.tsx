import {catalogScoreColor, seriesDestination, catalogGame, catalogItem, parseParam, screenshots as validShots, seriesItems} from "@/utils/catalog";
import GameShareButton from "@/components/GameShareButton";
import {screenContent} from "@/constants/layout";
import {ScreenScrollView, ScreenViewport} from "@/components/ScreenViewport";
import ScreenshotCarousel from "@/components/ScreenshotCarousel";
import {useGamePresentation} from "@/context/localMode";
import {getIgdbGame, getIgdbSeries} from "@/services/igdbApi";
import {useEffect, useState} from "react";
import {useLocalSearchParams, Stack, useRouter, useSegments} from "expo-router";
import GameSeries from "@/components/GameSeries";
import GameMetadata from "@/components/GameMetadata";
import {ActionSheetIOS, ActivityIndicator, StyleSheet, Text, View, Pressable} from "react-native";
import {useTheme} from "@/context/theme";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import {Game} from "@/common/Game";
import {SeriesGame} from "@/common/GameSeries";
import {getGameDetails, getGameScreenshots, getGameSeries} from "@/services/gamesApi";
import {useUserGames} from "@/hooks/useUserGames";

export default function RAWGDetailsScreen() {
  const {t: tr, i18n} = useTranslation();
  const {theme, themeColors: t} = useTheme();
  const {game: rawgParam} = useLocalSearchParams<{ game: string }>();
  const router = useRouter();
  const {games: userGames} = useUserGames();
  const {isLocal, canEditLibrary, imageUrl} = useGamePresentation();
  const segments = useSegments();
  const tab = segments[1] as 'home' | 'favorites' | 'search';

  const rawgData = catalogItem(parseParam(rawgParam), isLocal);

  const [enrichedData, setEnrichedData] = useState<any>(null);
  const [screenshots, setScreenshots] = useState<string[]>([]);
  const [seriesData, setSeriesData] = useState<SeriesGame[] | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(!isLocal && !!rawgData?.id);
  const [extrasPending, setExtrasPending] = useState(!isLocal);
  const [detailError, setDetailError] = useState("ui.service");
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [igdbDetails, setIgdbDetails] = useState<{
    id: string; attempt: number; game: Awaited<ReturnType<typeof getIgdbGame>>;
  }>();
  const id = String(rawgData?.id ?? "");
  const hasDetails = typeof rawgData?.description_raw === "string";
  const [previousId, setPreviousId] = useState(id);
  if (previousId !== id) {
    setPreviousId(id);
    setExtrasPending(!isLocal);
    setIsLoading(!isLocal);
    setEnrichedData(null);
    setDetailError("ui.service");
    setScreenshots([]);
    setSeriesData(undefined);
  }
  const fromIgdb = id.startsWith("igdb-");
  const needsLocalDetails = isLocal && !hasDetails;
  const detailResult = igdbDetails?.id === id && igdbDetails.attempt === detailAttempt ? igdbDetails : undefined;
  const loadingLocalDetails = needsLocalDetails && fromIgdb && !detailResult;
  const unavailableLocalDetails = needsLocalDetails && !loadingLocalDetails && !detailResult?.game;

  useEffect(() => {
    if (!needsLocalDetails || !fromIgdb) return;
    const controller = new AbortController();
    const complete = (game: Awaited<ReturnType<typeof getIgdbGame>>) => {
      if (!controller.signal.aborted) setIgdbDetails({id, attempt: detailAttempt, game});
    };
    getIgdbGame(id, controller.signal).then(complete, error => {
      if (controller.signal.aborted) return;
      setDetailError(/igdbCredentials|igdbToken/.test(error?.message) ? "ui.credentials" :
          /network|fetch|offline|timeout/i.test(error?.message) ? "ui.network" : "screens.localMode.igdbDetailsError");
      complete(null);
    });
    return () => controller.abort();
  }, [detailAttempt, fromIgdb, id, needsLocalDetails]);

  useEffect(() => {
    if (!id) return;
    if (isLocal) {
      const controller = new AbortController();
      getIgdbSeries(id, controller.signal).then(series => {
        if (!controller.signal.aborted) setSeriesData(series);
      }).catch(() => {});
      return () => controller.abort();
    }

    const controller = new AbortController();

    const {signal} = controller;
    const timeout = setTimeout(() => {
      controller.abort();
      setIsLoading(false);
      setExtrasPending(false);
    }, 12000);

    const main = getGameDetails(id, signal, true).then(details => {
      if (!signal.aborted) setEnrichedData(details);
    }).catch(error => {
      if (signal.aborted) return;
      setEnrichedData(null);
      if (error?.message === "catalogRestricted") {
        controller.abort();
        clearTimeout(timeout);
        setDetailError("gameDetails.notFound");
        setScreenshots([]);
        setSeriesData(undefined);
        setIsLoading(false);
        setExtrasPending(false);
        return;
      }
      setDetailError(/network|fetch|offline|timeout/i.test(error?.message) ? "ui.network" : "ui.service");
    }).finally(() => {
      if (!signal.aborted) setIsLoading(false);
    });
    const gallery = getGameScreenshots(id, signal).then(shots => {
      if (!signal.aborted) setScreenshots(validShots(shots).map(shot => shot.image));
    });
    const series = getGameSeries(id, signal).then(response => {
      if (!signal.aborted) setSeriesData(seriesItems(response.results));
    });
    void Promise.allSettled([gallery, series]).then(() => {
      if (!signal.aborted) setExtrasPending(false);
    });
    void Promise.allSettled([main, gallery, series]).then(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [id, isLocal, detailAttempt]);

  if (!rawgData || detailError === "gameDetails.notFound") {
    return (
        <ScreenViewport backgroundColor={t.background}>
            <Text style={{color: t.text, padding: 16}}>{tr('gameDetails.notFound')}</Text>
        </ScreenViewport>
    );
  }

  const data = (isLocal ? detailResult?.game : enrichedData) ?? rawgData;
  const showMedia = isLocal ? !unavailableLocalDetails && !loadingLocalDetails : !!enrichedData;
  const owned = userGames.filter(g => !!g.db_id && String(g.game_id) === String(rawgData.id));
  const ownedGame = owned.length > 0;
  function openRecord(records: Game[]) {
    const open = (record: Game) => router.push({pathname: segments[0] === "catalog" ? "/game" : `/(tabs)/${tab}/details`, params: {game: JSON.stringify(record)}});
    if (records.length === 1) return open(records[0]);
    ActionSheetIOS.showActionSheetWithOptions({options: [...records.map(g => g.platform || g.title), tr("common.cancel")],
      cancelButtonIndex: records.length}, index => { if (records[index]) open(records[index]); });
  }

  const navigateToReferencedGame = (seriesItem: SeriesGame) => {
    const {id: seriesId, records: matched} = seriesDestination(userGames, seriesItem.id, isLocal);
    if (matched.length) {
      openRecord(matched);
    } else {
      router.push({
        pathname: segments[0] === "catalog" ? "/catalog" : "/(tabs)/search/rawg-details",
        params: {game: JSON.stringify({id: seriesId, name: seriesItem.name, background_image: seriesItem.background_image})},
      });
    }
  };

  const localScreenshots = isLocal ? (data.short_screenshots ?? []).flatMap((shot: {image: string}) => imageUrl(shot.image) || []) as string[] : [];
  const gameScreenshots = isLocal ? localScreenshots : screenshots;
  const game = catalogGame(rawgData, data, gameScreenshots, seriesData);
  const score = game.metacriticScore;

  const galleryImages: string[] = (() => {
    const urls: string[] = [];
    if (gameScreenshots.length > 0) {
      urls.push(...gameScreenshots);
    } else if (rawgData.background_image) {
      urls.push(rawgData.background_image);
      if (rawgData.short_screenshots && Array.isArray(rawgData.short_screenshots)) {
        rawgData.short_screenshots.forEach((ss: any) => {
          if (ss.image) urls.push(ss.image);
        });
      }
    }
    return [...new Set(urls.flatMap(url => imageUrl(url) || []))];
  })();

  const esrbRating = data.esrb_rating?.name ?? rawgData.esrb_rating?.name ?? 'N/A';

  return (
    <>
      <Stack.Screen
        options={{
          title: game.title,
          headerRight: isLocal || !enrichedData ? undefined : () => <GameShareButton gameId={game.game_id} title={game.title}/>,
          headerBackTitle: tr("common.back"),
        }}
      />
      <ScreenScrollView contentContainerStyle={[screenContent.detail, {gap: 10, padding: 8}]}
                  backgroundColor={t.background}
                  automaticallyAdjustContentInsets={true}>
        <Text accessibilityRole="header" selectable style={[screenContent.gameTitle, {color: t.text}]}>
            {game.title}
        </Text>
        <View style={[styles.card, {
          backgroundColor: t.card,
          borderColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA',
        }]}>
          {isLoading || loadingLocalDetails ? (
            <View style={{padding: 32, alignItems: 'center'}}>
              <ActivityIndicator size="large" color={t.accent}/>
            </View>
          ) : (
            <>
              {showMedia &&
                <ScreenshotCarousel images={galleryImages} isLocal={isLocal}/>}

              {ownedGame ? (
                <Pressable
                  onPress={() => openRecord(owned)}
                  style={[styles.addButton, {backgroundColor: '#4cd964', margin: 12}]}
                >
                  <Text style={{color: '#fff', fontWeight: '700', fontSize: 16, flexShrink: 1, textAlign: 'center'}}>
                    {tr('search.viewInLibrary')}
                  </Text>
                  <SymbolView name="arrow.right" size={20} tintColor="#fff"/>
                </Pressable>
              ) : unavailableLocalDetails || (!isLocal && !enrichedData) ? (
                <View style={{padding: 16, gap: 8}}>
                  <Text accessibilityRole="alert" style={{color: t.secondaryText}}>
                    {tr(!isLocal || fromIgdb ? detailError : "gameDetails.notFound")}
                  </Text>
                  {(!isLocal || fromIgdb) && <Pressable accessibilityRole="button"
                    onPress={() => {setExtrasPending(!isLocal); setIsLoading(!isLocal); setDetailAttempt(attempt => attempt + 1);}}
                    style={[styles.addButton, {backgroundColor: t.accent}]}>
                    <Text style={{color: "#fff", fontWeight: "700"}}>{tr("screens.localMode.retry")}</Text>
                  </Pressable>}
                </View>
              ) : canEditLibrary && extrasPending ? <ActivityIndicator/> : canEditLibrary ? (
                <Pressable
                  onPress={() => router.push({
                    pathname: '/(modals)/addGameModal',
                    params: {game: JSON.stringify(game)},
                  })}
                  style={[styles.addButton, {backgroundColor: t.accent, margin: 12}]}
                >
                  <SymbolView name="plus" style={{width: 20, height: 20}} tintColor="#fff"/>
                  <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>
                    {tr('addGame.title')}
                  </Text>
                </Pressable>
              ) : null}

              <View style={{padding: 16, gap: 12}}>
                <GameMetadata platforms={game.supported}/>
                <GameMetadata genre={game.genre}/>

                {game.publisher ? (
                  <View style={{flexDirection: 'row', justifyContent: 'space-between'}}>
                    <Text style={{color: t.secondaryText, fontSize: 14}}>{tr("gameDetails.developer")}</Text>
                    <Text style={{color: t.text, fontSize: 14, fontWeight: '600'}}>{game.publisher}</Text>
                  </View>
                ) : null}

                {game.releaseDate ? (
                  <View style={{flexDirection: 'row', justifyContent: 'space-between'}}>
                    <Text style={{color: t.secondaryText, fontSize: 14}}>{tr("gameDetails.releaseYear")}</Text>
                    <Text style={{color: t.text, fontSize: 14, fontWeight: '600'}}>{/^\d{4}-\d{2}-\d{2}/.test(game.releaseDate) ? new Date(game.releaseDate.slice(0, 10) + "T12:00:00").toLocaleDateString(i18n?.language) : game.releaseDate}</Text>
                  </View>
                ) : null}

                <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}}>
                  <Text style={{color: t.secondaryText, fontSize: 14}}>
                    {tr(fromIgdb ? "gameDetails.igdbScore" : "gameDetails.metacritic")}
                  </Text>
                  {score ? (
                    <View style={{
                      backgroundColor: catalogScoreColor(score),
                      width: 36,
                      height: 36,
                      borderRadius: 4,
                      justifyContent: 'center',
                      alignItems: 'center',
                      borderColor: 'rgba(0,0,0,0.1)',
                    }}>
                      <Text style={{color: '#000000', fontSize: 16, fontWeight: 'bold'}}>
                        {score}
                      </Text>
                    </View>
                  ) : (
                    <Text style={{color: t.secondaryText, fontSize: 14, fontWeight: '500'}}>N/A</Text>
                  )}
                </View>

                <View style={{flexDirection: 'row', justifyContent: 'space-between'}}>
                  <Text style={{color: t.secondaryText, fontSize: 14}}>ESRB</Text>
                  <Text style={{color: t.text, fontSize: 14, fontWeight: '600'}}>{esrbRating}</Text>
                </View>

                {game.about ? (
                  <View style={{gap: 4, marginTop: 4}}>
                    <Text style={{color: t.secondaryText, fontSize: 14}}>{tr("gameDetails.descriptionSection")}</Text>
                    <Text style={{color: t.text, fontSize: 14, lineHeight: 20}}>{game.about}</Text>
                  </View>
                ) : null}

                {showMedia && <GameSeries title={game.title} series={seriesData} release={game.releaseDate} id={id} onOpen={navigateToReferencedGame}/>}
              </View>
            </>
          )}
        </View>
      </ScreenScrollView>

    </>
  );
}

const styles = StyleSheet.create({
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
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 16,
    borderRadius: 24,
  },
});
