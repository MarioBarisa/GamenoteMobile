import {catalogIndex, normalizeTitle, recentQueries} from "@/utils/library";
import {useLibraryPreference} from "@/hooks/useLibraryPreference";
import type {SearchBarCommands} from "react-native-screens";
import {useLocalMode} from "@/context/localMode";
import {ScreenFlatList} from "@/components/ScreenViewport";
import {screenContent} from "@/constants/layout";
import {IgdbCredentialsMissing, searchIgdbGames} from "@/services/igdbApi";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useFocusEffect} from "expo-router/react-navigation";
import {Image} from "expo-image";
import {StyleSheet, TouchableOpacity, Alert, View, Text, Pressable, Linking} from "react-native";
import { Stack, useLocalSearchParams, useIsFocused, useRouter } from "expo-router";
import { useTheme } from "@/context/theme";
import { useSettings } from "@/context/settings";
import GameLibraryList from "@/components/GameLibraryList";
import * as Haptics from 'expo-haptics';
import {useUserGames} from "@/hooks/useUserGames";
import {useAuth} from "@/context/auth";
import { SymbolView } from "expo-symbols";
import {useTranslation} from "react-i18next";
import {searchGames} from "@/services/gamesApi";

// noinspection JSUnusedGlobalSymbols
export default function SearchIndex() {
  const focused = useIsFocused();
  const [search, setSearch] = useState("");
  const [userGamenotesOnly, setUserGamenotesOnly] = useState(true);
  const [catalog, setCatalog] = useState<{key: string; results: any[]; failed: false | string} | null>(null);
  const {games, deleteGame, refresh, isLoading, error} = useUserGames();

  const {loggedIn} = useAuth();
  const {activeSource, igdbConfigured} = useLocalMode();
  const local = activeSource === "local";
  useFocusEffect(useCallback(() => {
    if (local) void refresh();
  }, [local, refresh]));
  const onDelete = useCallback((id: string) => deleteGame(id), [deleteGame]);
  const missingCredentials = local && igdbConfigured !== true;
  const router = useRouter();
  const bar = useRef<SearchBarCommands>(null);
  const {catalog: requested} = useLocalSearchParams<{catalog?: string}>();
  const history = useLibraryPreference(local ? "igdb" : "rawg");
  const historyItems = useMemo<string[]>(() => {
    try {
      const items = JSON.parse(history.value);
      return Array.isArray(items) ? items.filter(v => typeof v === "string").slice(0, 5) : [];
    } catch { return []; }
  }, [history.value]);
  const submitted = useRef("");
  const [scope, setScope] = useState(history.scope);
  if (scope !== history.scope) {
    setScope(history.scope);
    setCatalog(null);
    setSearch("");
  }
  useEffect(() => {
    submitted.current = "";
    bar.current?.clearText();
  }, [scope]);
  const [lastRequest, setLastRequest] = useState<string>();
  if (requested !== lastRequest) {
    setLastRequest(requested);
    if (requested) {
      setUserGamenotesOnly(false);
      setSearch("");
    }
  }
  useEffect(() => {
    if (!requested) return;
    bar.current?.clearText();
    router.setParams({catalog: undefined});
  }, [requested, router]);

  // Prisili moje igre kad odjavljen
  const showMyGamesOnly = !loggedIn && !local ? true : userGamenotesOnly;

  const sortedGames = useMemo(() => {
    if (!showMyGamesOnly) return [];
    return [...games].sort((a, b) => (b.play_time ?? 0) - (a.play_time ?? 0));
  }, [games, showMyGamesOnly]);

  const titles = useMemo(() => sortedGames.map(game => normalizeTitle(game.title)), [sortedGames]);
  const filteredGames = useMemo(() => {
    const query = normalizeTitle(search);
    if (!query) return sortedGames;
    return sortedGames.filter((_, index) => titles[index].includes(query));
  }, [sortedGames, titles, search]);

  const catalogKey = search.trim() && !showMyGamesOnly && !missingCredentials ? `${history.scope}:${search}` : null;
  const visibleCatalog = catalog?.key === catalogKey ? catalog : null;
  const settled = !!visibleCatalog;
  function remember() {
    if (visibleCatalog?.results.length) history.save(JSON.stringify(recentQueries(historyItems, search)));
  }
  const visibleRawgResults = visibleCatalog?.results ?? [];
  const visibleIsSearching = catalogKey !== null && visibleCatalog === null;

  useEffect(() => {
    if (!focused || !catalogKey || settled) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = local ? await searchIgdbGames(search, controller.signal) : await searchGames(search, 1, controller.signal);
        if (!controller.signal.aborted) setCatalog({key: catalogKey, results: data.results ?? [], failed: false});
      } catch (failure) {
        const message = failure instanceof Error ? failure.message : "";
        const failed = failure instanceof IgdbCredentialsMissing || /igdbCredentials|igdbToken/.test(message) ? "ui.credentials" :
          /network|fetch|timeout/i.test(message) ? "ui.network" : "ui.service";
        if (!controller.signal.aborted) setCatalog({key: catalogKey, results: [], failed});
      }
    }, 400);

    return () => { controller.abort(); clearTimeout(timer); };
  }, [focused, catalogKey, search, local, settled]);

  useEffect(() => {
    if (catalogKey && submitted.current === catalogKey && visibleCatalog?.results.length) {
      submitted.current = "";
      history.save(JSON.stringify(recentQueries(historyItems, search)));
    }
  }, [catalogKey, visibleCatalog, history, historyItems, search]);

  const {t: tr} = useTranslation();

    function searchBarText(vrsta: boolean){
        if(vrsta){
            return tr("search.placeholderMyGames")
        } else{
            return tr(local ? "screens.localMode.igdbSearchPlaceholder" : "search.placeholderDB")
        }
    }

  const {theme, themeColors: t} = useTheme();
  const {compactCards} = useSettings();
  const libraryIds = useMemo(() => showMyGamesOnly ? null : catalogIndex(games, local), [games, local, showMyGamesOnly]);

  return (
    <>
      <Stack.Screen
        options={{
          title: tr("search.title"),
          headerRight: () => (
                <TouchableOpacity
              accessibilityLabel={tr("search.filterA11y") + ", " + searchBarText(showMyGamesOnly)} accessibilityRole="button" accessibilityState={{selected: showMyGamesOnly}}
              onPress={async () => { await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
                  if (!loggedIn && !local) {
                    Alert.alert(tr('search.loginRequired'));
                    return;
                  }
                  setUserGamenotesOnly(prev => !prev)
              }}
              onLongPress={async () => { await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
                  Alert.alert(tr("search.filterTitle"), tr("search.filterMessage"))
              }}
              style={{minWidth: 44, minHeight: 44, justifyContent: "center", alignItems: "center"}}>

              <SymbolView
                key={showMyGamesOnly ? "bookmark.fill" : "bookmark"}
                name={showMyGamesOnly ? "bookmark.fill" : "bookmark"}

                 style={{ width: 36, height: 30 }}
                 tintColor={showMyGamesOnly ? t.accent : t.text}
              />
            </TouchableOpacity>
          ),
          headerSearchBarOptions: {
            ref: bar,
            onSearchButtonPress: () => {
              if (visibleCatalog?.results.length) remember();
              else submitted.current = catalogKey ?? "";
            },
            hideNavigationBar: false,
            placeholder: searchBarText(showMyGamesOnly),
            onChangeText: (event) => setSearch(event.nativeEvent.text),
          },
        }}
      />
      {showMyGamesOnly ? (
        <GameLibraryList tab="search" compact={compactCards} games={filteredGames} onDelete={onDelete} showSkeleton={isLoading && !games.length}
            empty={<Pressable style={{alignItems: "center", padding: 18}} accessibilityRole="button" onPress={() => {
              if (error) void refresh();
              else if (search) { bar.current?.clearText(); setSearch(""); }
              else if (local) router.push("/(modals)/addGameModal");
              else if (!loggedIn) void refresh();
              else setUserGamenotesOnly(false);
            }}>
              {(error || !!search) && <Text style={{color: t.secondaryText}}>{tr(error ? "ui.failed" : "ui.noSearch")}</Text>}
              <Text style={{color: t.accent}}>{tr(error ? "ui.retry" : search ? "ui.reset" : local ? "ui.localEmpty" : loggedIn ? "ui.empty" : "ui.restoreDemo")}</Text>
            </Pressable>}/>
      ) : (
        <ScreenFlatList
          backgroundColor={t.background}
          contentContainerStyle={[screenContent.detail, {padding: 16}]}
          key="catalog"
          data={missingCredentials ? [] : visibleRawgResults}
          keyExtractor={rawg => String(rawg.id)}
          ListHeaderComponent={missingCredentials ? (
            <View style={{alignItems: "center", paddingVertical: 36, gap: 8}}>
              <Text style={{color: t.secondaryText, textAlign: "center"}}>{tr("screens.localMode.searchCredentialsHint")}</Text>
              <Pressable accessibilityRole="button" style={{minHeight: 44, justifyContent: "center"}}
                         onPress={() => router.push("/(modals)/localModeOnboarding")}>
                <Text style={{color: t.accent, fontWeight: "600"}}>{tr("screens.localMode.addCredentials")}</Text>
              </Pressable>
            </View>
          ) : (
            <>
              {!visibleIsSearching && !search.trim() && visibleRawgResults.length === 0 && (
                <Pressable
                  accessibilityRole="button" onPress={() => bar.current?.focus()}
                  style={{alignItems: 'center', justifyContent: 'center', paddingVertical: 48, gap: 8}}
                >
                  <SymbolView name="magnifyingglass" style={{width: 32, height: 32}} tintColor={t.secondaryText} />
                  <Text style={{color: t.secondaryText, fontSize: 15, textAlign: 'center'}}>
                    {tr(local ? 'screens.localMode.igdbSearchPrompt' : 'search.rawgPrompt')}
                  </Text>
                </Pressable>
              )}

              {!search.trim() && !!historyItems.length && <>
                <View style={{flexDirection: "row", alignItems: "center", justifyContent: "space-between"}}>
                  <Text style={{color: t.secondaryText}}>{tr("ui.recent")}</Text>
                  <Pressable accessibilityRole="button" style={{padding: 12}} onPress={() => history.save("[]")}>
                    <Text style={{color: t.accent}}>{tr("ui.clear")}</Text>
                  </Pressable>
                </View>
                {historyItems.map(item => <View key={item} style={{flexDirection: "row", alignItems: "center"}}>
                  <Pressable style={{flex: 1, paddingVertical: 12}} accessibilityRole="button"
                    onPress={() => {bar.current?.setText(item); setSearch(item); submitted.current = history.scope + ":" + item;}}>
                    <Text style={{color: t.text}}>{item}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={tr("ui.remove") + " " + item} style={{padding: 12}}
                    onPress={() => history.save(JSON.stringify(historyItems.filter(term => term !== item)))}>
                    <SymbolView name="minus.circle" tintColor={t.secondaryText} size={20}/>
                  </Pressable>
                </View>)}
              </>}
              {visibleIsSearching && (
                <Text style={{color: t.secondaryText, textAlign: 'center', padding: 16}}>
                  {tr('search.rawgSearching')}
                </Text>
              )}

              {!visibleIsSearching && !!search.trim() && visibleRawgResults.length === 0 && (
                <Text style={{color: t.secondaryText, textAlign: 'center', padding: 16}}>
                  {tr(visibleCatalog?.failed || 'search.rawgNoResults')}
                </Text>
              )}

              {!!visibleCatalog?.failed && <Pressable accessibilityRole="button" style={{padding: 14, alignItems: "center"}}
                onPress={() => setCatalog(null)}><Text style={{color: t.accent}}>{tr("ui.retry")}</Text></Pressable>}
              {visibleRawgResults.length > 0 && (
                <Pressable
                  onPress={() => Linking.openURL(local ? "https://www.igdb.com" : "https://rawg.io")}
                  style={{marginBottom: 8, alignSelf: 'flex-start'}}
                >
                  <Text style={{
                    color: t.secondaryText,
                    fontSize: 13,
                    fontWeight: '600',
                    textTransform: 'uppercase',
                    letterSpacing: 0.5,
                  }}>
                    {tr(local ? 'screens.localMode.igdb' : 'search.rawgSectionTitle')}
                  </Text>
                </Pressable>
              )}
            </>
          )}
          renderItem={({item: rawg}) => {
            const inLibrary = libraryIds?.get(String(rawg.id));
            const score = local ? rawg.igdb_rating : rawg.metacritic;
            return (
              <Pressable
                onPress={() => {
                  remember();
                  router.push({
                    pathname: '/search/rawg-details',
                    params: {game: JSON.stringify(rawg)},
                  });
                }}
                style={({pressed}) => [{opacity: pressed ? 0.8 : 1}]}
              >
                <View style={[{
                  flexDirection: 'row',
                  borderRadius: 10,
                  overflow: 'hidden',
                  marginBottom: 12,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA',
                  backgroundColor: t.card,
                  shadowColor: '#000',
                  shadowOpacity: 0.08,
                  shadowRadius: 8,
                  shadowOffset: {width: 0, height: 3},
                  elevation: 2,
                }]}>
                  {rawg.background_image ? (
                    <Image
                      source={{uri: rawg.background_image}}
                      style={{width: 100, minHeight: 100 * 9 / 16, alignSelf: 'stretch'}}
                      contentFit="cover"
                      cachePolicy={local ? "memory" : "memory-disk"}
                      transition={{duration: 200, effect: "cross-dissolve"}}
                    />
                  ) : (
                    <View style={{
                      width: 100,
                      minHeight: 100 * 9 / 16,
                      alignSelf: 'stretch',
                      backgroundColor: t.background,
                      justifyContent: 'center',
                      alignItems: 'center',
                    }}>
                      <Text style={{color: t.secondaryText, fontSize: 11}}>{tr('common.noImage')}</Text>
                    </View>
                  )}
                  <View style={{flex: 1, padding: 10, justifyContent: 'center'}}>
                    <Text style={{color: t.text, fontSize: 16, fontWeight: '700'}} numberOfLines={2}>
                      {rawg.name}
                    </Text>
                    {inLibrary ? (
                      <View style={{flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2}}>
                        <SymbolView name="checkmark.circle.fill" style={{width: 14, height: 14}} tintColor="#4cd964"/>
                        <Text style={{color: '#4cd964', fontSize: 12, fontWeight: '600'}}>
                          {[tr('search.inLibrary'), ...new Set(inLibrary.map(g => g.platform).filter(Boolean))].join(' · ')}
                        </Text>
                      </View>
                    ) : null}
                    <View style={{flexDirection: 'row', gap: 8, marginTop: 4}}>
                      {rawg.released ? (
                        <Text style={{color: t.secondaryText, fontSize: 12}}>
                          {rawg.released.split('-')[0]}
                        </Text>
                      ) : null}
                      {score != null ? (
                        <View style={{
                          backgroundColor: (() => {
                            if (score >= 90) return '#00CE7A';
                            if (score >= 75) return '#66CC33';
                            if (score >= 50) return '#FFCC33';
                            return '#FF0000';
                          })(),
                          paddingHorizontal: 6,
                          paddingVertical: 1,
                          borderRadius: 4,
                        }}>
                          <Text style={{color: '#fff', fontSize: 11, fontWeight: '700'}}>
                            {local ? `${tr("screens.localMode.igdb")} ${score}` : score}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                </View>
              </Pressable>
            );
          }}
        />
      )}
    </>
  );
}
