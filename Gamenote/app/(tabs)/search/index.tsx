import {catalogIndex, normalizeTitle, recentQueries} from "@/utils/library";
import {useLibraryPreference} from "@/hooks/useLibraryPreference";
import type {SearchBarCommands} from "react-native-screens";
import {useLocalMode} from "@/context/localMode";
import {ScreenFlatList} from "@/components/ScreenViewport";
import {screenContent} from "@/constants/layout";
import {IgdbCredentialsMissing, searchIgdbGames} from "@/services/igdbApi";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useFocusEffect} from "expo-router/react-navigation";
import type {CatalogResult} from "@/components/CatalogPreview";
import {CatalogGameCard} from "@/components/CatalogGameCard";
import {TouchableOpacity, Alert, View, Text, Pressable, Linking} from "react-native";
import { Stack, useLocalSearchParams, useIsFocused, useRouter } from "expo-router";
import { useTheme } from "@/context/theme";
import { useSettings } from "@/context/settings";
import GameLibraryList from "@/components/GameLibraryList";
import {useImpact} from "@/hooks/useImpact";
import {useUserGames} from "@/hooks/useUserGames";
import {useAuth} from "@/context/auth";
import { SymbolView } from "expo-symbols";
import {useTranslation} from "react-i18next";
import {CatalogUnavailable} from "@/services/catalogRequests";
import {searchGames} from "@/services/gamesApi";

// noinspection JSUnusedGlobalSymbols
export default function SearchIndex() {
  const focused = useIsFocused();
  const [search, setSearch] = useState("");
  const [userGamenotesOnly, setUserGamenotesOnly] = useState(true);
  const [catalog, setCatalog] = useState<{key: string; results: CatalogResult[]; failed: false | string; retryAfter?: number} | null>(null);
  const [previous, setPrevious] = useState<{query: string; results: CatalogResult[]} | null>(null);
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
    setPrevious(null);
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
  const saveHistory = history.save;
  const remember = useCallback(() => {
    if (visibleCatalog?.results.length) saveHistory(JSON.stringify(recentQueries(historyItems, search)));
  }, [visibleCatalog, saveHistory, historyItems, search]);
  const retained = visibleCatalog?.failed ? previous : null;
  const visibleRawgResults = retained?.results ?? visibleCatalog?.results ?? [];
  if (!catalogKey && previous) setPrevious(null);

  useEffect(() => {
    if (!catalog?.retryAfter) return;
    const timer = setTimeout(() => {
      setCatalog(current => current === catalog ? {...catalog, retryAfter: undefined} : current);
    }, Math.min(catalog.retryAfter * 1000, 2147483647));
    return () => clearTimeout(timer);
  }, [catalog]);
  const visibleIsSearching = catalogKey !== null && visibleCatalog === null;

  useEffect(() => {
    if (!focused || !catalogKey || settled) return;

    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setCatalog({key: catalogKey, results: [], failed: "ui.network"});
    }, 15000);
    const timer = setTimeout(async () => {
      try {
        const data = local ? await searchIgdbGames(search, controller.signal) : await searchGames(search, 1, controller.signal);
        if (!controller.signal.aborted) {
          const results = data.results ?? [];
          setPrevious(results.length ? {query: search, results} : null);
          setCatalog({key: catalogKey, results, failed: false});
        }
      } catch (failure) {
        const message = failure instanceof Error ? failure.message : "";
        const failed = failure instanceof IgdbCredentialsMissing || /igdbCredentials|igdbToken/.test(message) ? "ui.credentials" :
          /network|fetch|timeout/i.test(message) ? "ui.network" : "ui.service";
        const retryAfter = failure instanceof CatalogUnavailable ? failure.retryAfter : undefined;
        if (!controller.signal.aborted) setCatalog({key: catalogKey, results: [], failed, retryAfter});
      } finally {
        clearTimeout(timeout);
      }
    }, 400);

    return () => { controller.abort(); clearTimeout(timer); clearTimeout(timeout); };
  }, [focused, catalogKey, search, local, settled]);

  useEffect(() => {
    if (catalogKey && submitted.current === catalogKey && visibleCatalog?.results.length) {
      submitted.current = "";
      remember();
    }
  }, [catalogKey, visibleCatalog, remember]);

  const impact = useImpact();
  const {t: tr} = useTranslation();

    function searchBarText(vrsta: boolean){
        if(vrsta){
            return tr("search.placeholderMyGames")
        } else{
            return tr(local ? "screens.localMode.igdbSearchPlaceholder" : "search.placeholderDB")
        }
    }

  const [listWidth, setListWidth] = useState(390);
  const contentWidth = Math.max(0, Math.min(800, listWidth) - 32);
  const columns = Math.max(1, Math.min(4, Math.floor((contentWidth + 12) / 152)));
  const cardWidth = (contentWidth - (columns - 1) * 12) / columns;
  const {themeColors: t} = useTheme();
  const {compactCards} = useSettings();
  const libraryIds = useMemo(() => showMyGamesOnly ? null : catalogIndex(games, local), [games, local, showMyGamesOnly]);
  const renderCatalogCard = useCallback(({item}: {item: CatalogResult}) => (
    <View style={{width: cardWidth, marginBottom: 12}}>
      <CatalogGameCard item={item} owned={libraryIds?.has(String(item.id)) ?? false} local={local} onOpen={remember}/>
    </View>
  ), [cardWidth, libraryIds, local, remember]);

  return (
    <>
      <Stack.Screen
        options={{
          title: tr("search.title"),
          headerRight: () => (
                <TouchableOpacity
              accessibilityLabel={tr("search.filterA11y") + ", " + searchBarText(showMyGamesOnly)} accessibilityRole="button" accessibilityState={{selected: showMyGamesOnly}}
              onPress={() => { impact("light");
                  if (!loggedIn && !local) {
                    Alert.alert(tr('search.loginRequired'));
                    return;
                  }
                  setUserGamenotesOnly(prev => !prev)
              }}
              onLongPress={() => { impact("medium");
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
            empty={!error && !!search.trim() && (loggedIn || local) ? (
              <View style={{alignItems: "center", padding: 18, gap: 8}}>
                <Text style={{color: t.secondaryText, textAlign: "center"}}>{tr("ui.noSearch")}</Text>
                <Pressable accessibilityRole="button" onPress={() => setUserGamenotesOnly(false)}
                           style={{flexDirection: "row", alignItems: "center", gap: 10, padding: 12, minHeight: 44}}>
                  <SymbolView name="bookmark.fill" size={18} tintColor={t.accent}/>
                  <Text style={{color: t.accent, flexShrink: 1, fontWeight: "600"}}>{tr("search.hint")}</Text>
                </Pressable>
              </View>
            ) : <Pressable style={{alignItems: "center", padding: 18}} accessibilityRole="button" onPress={() => {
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
          key={"catalog-" + columns}
          onLayout={event => setListWidth(event.nativeEvent.layout.width)}
          numColumns={columns}
          columnWrapperStyle={columns > 1 ? {gap: 12} : undefined}
          initialNumToRender={4}
          windowSize={5}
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

              {!visibleIsSearching && !!search.trim() && (visibleRawgResults.length === 0 || !!visibleCatalog?.failed) && (
                <Text style={{color: t.secondaryText, textAlign: 'center', padding: 16}}>
                  {tr(visibleCatalog?.failed || 'search.rawgNoResults')}
                </Text>
              )}

              {!!visibleCatalog?.failed && <Pressable accessibilityRole="button" disabled={!!visibleCatalog.retryAfter}
                style={{opacity: visibleCatalog.retryAfter ? 0.5 : 1, padding: 14, alignItems: "center"}}
                onPress={() => setCatalog(null)}><Text style={{color: t.accent}}>{tr("ui.retry")}</Text></Pressable>}
              {retained && <Text style={{color: t.secondaryText}}>{tr("catalog.previous", {query: retained.query})}</Text>}
              {visibleRawgResults.length > 0 && (
                <Pressable
                  accessibilityRole="link"
                  onPress={() => Linking.openURL("https://www.igdb.com").catch(() =>
                    Alert.alert(tr("settings.privacySupport.openError")))}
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
          renderItem={renderCatalogCard}
        />
      )}
    </>
  );
}
