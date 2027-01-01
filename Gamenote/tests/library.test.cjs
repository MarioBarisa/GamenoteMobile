const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const ts = require("typescript");

function load(path, imports = {}) {
    const source = readFileSync(join(__dirname, "..", path), "utf8");
    const {outputText} = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}});
    const exports = {};
    new Function("require", "exports", outputText)(name => {
        if (name === "@/utils/catalog") return load("utils/catalog.ts", {});
        assert.ok(name in imports, name);
        return imports[name];
    }, exports);
    return exports;
}

const library = load("utils/library.ts");
const {filterCounts, sortKeys, sortedGames, matchesFilter, normalizeTitle, catalogIndex, recentQueries} = library;
const {filterGroupGames} = load("hooks/useGroupGamePicker.ts", {react: {}, "@/utils/library": library});
const {GAME_STATUSES} = load("common/StatusCommons.tsx");
const progress = load("common/ProgressSources.tsx");

for (const size of [0, 1, 10, 100, 1000]) {
    test("Sorting, platform counts and filters on " + size + " rows", () => {
        const games = Object.freeze(Array.from({length: size}, (_, i) => Object.freeze({
            title: "Game " + i, status: GAME_STATUSES[i % 6], db_id: String(i), platform: i % 2 ? "PC" : "iOS",
            rating: i % 6, play_time: i, created_at: new Date(i * 1000).toISOString(),
        })));
        const subset = games.filter(g => g.platform === "PC");
        const counts = filterCounts(subset);
        for (const key of GAME_STATUSES) {
            assert.equal(counts[key] ?? 0, subset.filter(g => g.status === key).length);
            assert.equal(subset.filter(g => matchesFilter(g, key)).length, games.filter(g => g.platform === "PC" && g.status === key).length);
        }
        assert.equal(games.filter(g => matchesFilter(g, "four")).length, games.filter(g => g.rating >= 4).length);
        assert.equal(games.filter(g => matchesFilter(g, "top_rated")).length, games.filter(g => g.rating === 5).length);
        for (const key of sortKeys) {
            const result = sortedGames(games, key, "hr");
            assert.notEqual(result, games);
            assert.equal(result.length, size);
            if (size < 2) continue;
            if (key === "rating" || key === "lowest") {
                assert.equal(result.at(-1).rating, 0);
                assert.equal(result[0].rating, key === "rating" ? 5 : 1);
            } else {
                assert.equal(result[0].play_time, ["az", "shortest", "oldest"].includes(key) ? 0 : size - 1);
            }
        }
    });
}

test("Absent values sort last, zero hours count, ties stay stable", () => {
    const games = [{title: "A"}, {title: "B", play_time: 0}, {title: "B", play_time: 0}];
    assert.deepEqual(sortedGames(games, "shortest", "en"), [games[1], games[2], games[0]]);
    assert.equal(matchesFilter({rating: 6}, "four"), false);
});

test("Group picker combines multi-term search, filters and sorting with missing values last", () => {
    const games = [
        {game_id: "pending", title: "Zelda", platform: "Nintendo Switch", status: "completed"},
        {db_id: "a", title: "Zelda: Tears", platform: "Nintendo Switch", status: "playing", rating: 4, play_time: 20, created_at: "2025-01-01"},
        {db_id: "b", title: "Zelda: Old", platform: "Nintendo Switch", status: "completed", rating: 5, play_time: 5, created_at: "2024-01-01"},
        {db_id: "c", title: "Pokémon", platform: "PC", status: "playing"},
        {db_id: "d", title: "Hades", platform: "PC", status: "wishlist", rating: 3, play_time: 50, created_at: "2026-01-01"},
        {db_id: "e", title: "Celeste", platform: "PC", status: "playing", rating: 1, play_time: 0, created_at: "2023-01-01"},
    ];
    const ids = result => result.map(game => game.db_id);
    assert.deepEqual(ids(filterGroupGames(games, "zelda switch", null, null, "az", "en")), ["b", "a"]);
    assert.deepEqual(ids(filterGroupGames(games, "pokémon pc", null, null, "az", "en")), ["c"]);
    assert.deepEqual(ids(filterGroupGames(games, "zelda", "Nintendo Switch", "completed", "rating", "en")), ["b"]);
    assert.deepEqual(ids(filterGroupGames(games, "", "PC", null, "az", "en")), ["e", "d", "c"]);
    assert.deepEqual(ids(filterGroupGames(games, "", "PC", null, "rating", "en")), ["d", "e", "c"]);
    assert.deepEqual(ids(filterGroupGames(games, "", "PC", null, "lowest", "en")), ["e", "d", "c"]);
    assert.deepEqual(ids(filterGroupGames(games, "", "PC", null, "playtime", "en")), ["d", "e", "c"]);
    assert.deepEqual(ids(filterGroupGames(games, "", "PC", null, "shortest", "en")), ["e", "d", "c"]);
    assert.deepEqual(ids(filterGroupGames(games, "", "PC", null, "newest", "en")), ["d", "e", "c"]);
    assert.deepEqual(ids(filterGroupGames(games, "", "PC", null, "oldest", "en")), ["e", "d", "c"]);
});

test("Catalog keys retain every owned record and exclude other sources", () => {
    const games = ["42", "igdb-42", "local-42", "42"].map((game_id, index) => ({game_id, db_id: String(index)}));
    assert.deepEqual(catalogIndex(games, true).get("igdb-42"), [games[1]]);
    assert.deepEqual([...catalogIndex(games, false).values()], [[games[0], games[3]]]);
});

test("Search normalizes punctuation, accents and recent duplicates", () => {
    for (const [title, query] of [["Pokémon", "pokemon"], ["Assassin's Creed", "assassins creed"], ["Spider-Man", "spider  man"]]) {
        assert.equal(normalizeTitle(title), normalizeTitle(query));
    }
    const items = ["1", "2", "Pokémon", "3", "4", "5", " pokemon "].reduce(recentQueries, []);
    assert.deepEqual(items, ["pokemon", "5", "4", "3", "2"]);
    assert.equal(recentQueries(items, " "), items);
});

test("Platform defaults, units and exact completion", () => {
    const options = ["Custom", "PC", "iOS", "PlayStation 5"];
    assert.deepEqual(progress.platformOptions(options, ["iOS", "PC"]), {options: ["PC", "iOS", "Other"], initial: undefined});
    assert.equal(progress.platformOptions(options, ["Other", "PC"]).initial, "PC");
    assert.equal(progress.platformOptions(options).initial, undefined);
    for (const name of ["PlayStation 4", "PlayStation 5"]) {
        assert.deepEqual(progress.platformFields(name), {platform: name, progress_mode: "trophies_psn", progress_source: name, progress_unit: "trophies"});
    }
    assert.equal(progress.achievementPercent(999, 1000), 99);
    assert.equal(progress.achievementPercent(1000, 1000), 100);
    assert.equal(progress.achievementPercent(0, 0), 0);
    assert.doesNotMatch(progress.progressLabel("achievements_steam", 999, 1000), /100%/);
});

test("TOTP paste replaces existing text at the beginning, middle, end and over selection", () => {
    const {editedTotpCode} = load("utils/totpCode.ts");
    for (const [start, end] of [[0, 0], [3, 3], [6, 6], [0, 6], [2, 4]]) {
        const previous = "123456";
        for (const pasted of ["012345", "012 345", "012-345"]) {
            assert.equal(editedTotpCode(previous, previous.slice(0, start) + pasted + previous.slice(end), start, end), "012345");
        }
    }
    assert.equal(editedTotpCode("012345", "01234", 6, 6), "01234");
});

test("Group bulk membership changes use one update and preserve saved membership", () => {
    let state, updates = 0;
    const {useMembershipChanges} = load("hooks/useFormSave.ts", {
        "@/context/settings": {useSettings: () => ({vibrationsEnabled: true})},
        react: {
            useRef: current => ({current}),
            useState: initial => {
                if (state === undefined) state = initial;
                return [state, update => {
                    updates++;
                    state = typeof update === "function" ? update(state) : update;
                }];
            },
        },
        "expo-router": {useRouter: () => ({back() {}}), usePreventRemove: () => () => {}},
        "react-native": {Alert: {alert() {}}},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "expo-haptics": {NotificationFeedbackType: {Success: 1}, notificationAsync: async () => {}},
    });
    let membership = useMembershipChanges(["saved"]);
    membership.setMany(["a", "b", "a", "saved"], true);
    assert.equal(updates, 1);
    membership = useMembershipChanges(["saved"]);
    assert.deepEqual(membership.add, ["a", "b"]);
    assert.deepEqual(membership.remove, []);
    assert.equal(membership.isSelected("saved"), true);
    membership.setMany(["a", "saved", "missing"], false);
    assert.equal(updates, 2);
    membership = useMembershipChanges(["saved"]);
    assert.deepEqual(membership.add, ["b"]);
    assert.deepEqual(membership.remove, ["saved"]);
    assert.equal(membership.isSelected("missing"), false);
});

test("Removal guard cancels swipe, repeats only confirmed removal, locks and retries only failed links", async () => {
    let prevent, alert, backs = 0, repeated = 0;
    const {useFormSave} = load("hooks/useFormSave.ts", {
        "@/context/settings": {useSettings: () => ({vibrationsEnabled: true})},
        react: {useRef: current => ({current}), useState: initial => [initial, () => {}]},
        "expo-router": {useRouter: () => ({back: () => backs++}), usePreventRemove: (enabled, handler) => {
            if (enabled) prevent = handler;
            return () => {};
        }},
        "react-native": {Alert: {alert: (...args) => { alert = args; }}},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "expo-haptics": {NotificationFeedbackType: {Success: 1}, notificationAsync: async () => {}},
    });
    useFormSave(false);
    assert.equal(prevent, undefined);
    useFormSave(true);
    prevent({repeat: () => repeated++});
    assert.equal(repeated, 0);
    assert.equal(alert[2][1].style, "destructive");
    alert[2][1].onPress();
    assert.equal(repeated, 1);
    const save = useFormSave(true);
    assert.equal(save.begin(), true);
    assert.equal(save.begin(), false);
    save.unlock();
    assert.equal(save.begin(), true);
    let first = 0, second = 0;
    const work = save.finish([async () => { first++; }, async () => { if (!second++) throw Error("offline"); }]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(alert[0], "ui.partial");
    alert[2][1].onPress();
    await work;
    assert.deepEqual([backs, first, second], [1, 1, 2]);
});

test("Stored sorts and catalog terms remain separate across accounts and local reset", async () => {
    const values = new Map();
    const storage = {
        setItem: async (key, value) => values.set(key, value),
        getItem: async key => values.get(key),
        multiRemove: async keys => keys.forEach(key => values.delete(key)),
    };
    let activeSource = "cloud", id = "first", stored, cleanup, effect, resetRevision = 1;
    const {useLibraryPreference, clearLibraryPreferences} = load("hooks/useLibraryPreference.ts", {
        "@react-native-async-storage/async-storage": {__esModule: true, default: storage},
        "@/context/localMode": {useLocalMode: () => ({activeSource, resetRevision})},
        "@/context/auth": {useAuth: () => ({user: {id}})},
        react: {
            useCallback: fn => fn,
            useState: initial => [stored ?? initial, update => { stored = typeof update === "function" ? update(stored) : update; }],
            useEffect: callback => {effect = callback;},
        },
    });
    const first = useLibraryPreference("sort");
    cleanup = effect();
    first.save("playtime");
    await Promise.resolve();
    assert.equal(useLibraryPreference("sort").value, "playtime");
    cleanup();
    useLibraryPreference("rawg").save("first term");
    id = "second";
    assert.equal(useLibraryPreference("rawg").value, "");
    useLibraryPreference("sort").save("az");
    activeSource = "local";
    useLibraryPreference("sort").save("oldest");
    useLibraryPreference("igdb").save("local term");
    useLibraryPreference("sort").save("playtime");
    await clearLibraryPreferences("local", true);
    assert.equal(values.get("gamenote:local:sort"), "playtime");
    assert.equal(values.has("gamenote:local:igdb"), false);
    await clearLibraryPreferences("local");
    await clearLibraryPreferences("first");
    assert.deepEqual([...values], [["gamenote:second:sort", "az"]]);
    storage.multiRemove = async () => { throw Error("storage"); };
    useLibraryPreference("igdb").save("old profile");
    await assert.rejects(clearLibraryPreferences("local"), /storage/);
    await assert.rejects(clearLibraryPreferences("second"), /storage/);
    storage.multiRemove = async keys => keys.forEach(key => values.delete(key));
    await clearLibraryPreferences("second");
    assert.equal(values.has("gamenote:second:sort"), false);
    assert.equal(values.get("gamenote:local:igdb"), "old profile");
    resetRevision++;
    storage.removeItem = async key => values.delete(key);
    assert.equal(useLibraryPreference("igdb").value, "");
    effect();
    await Promise.resolve();
    assert.equal(useLibraryPreference("igdb").value, "");
    assert.equal(values.has("gamenote:local:igdb"), false);
});

test("TCG effects respond to exact progress and the existing preference", () => {
    const settings = {tcgMode: true, tcgSettingsLoaded: true};
    const {useTCGFoil} = load("hooks/useTCGFoil.ts", {"@/context/settings": {useSettings: () => settings}});
    assert.equal(useTCGFoil(4, progress.achievementPercent(999, 1000)), null);
    assert.equal(useTCGFoil(5, progress.achievementPercent(999, 1000)), "holo");
    assert.equal(useTCGFoil(5, progress.achievementPercent(1000, 1000)), "prism");
    settings.tcgMode = false;
    assert.equal(useTCGFoil(5, 100), null);
});

test("Error feedback never returns the server error body", () => {
    const {saveError} = load("hooks/useFormSave.ts", {
        "@/context/settings": {useSettings: () => ({vibrationsEnabled: true})},
        react: {}, "react-native": {}, "expo-router": {}, "react-i18next": {}, "expo-haptics": {},
    });
    assert.equal(saveError(new Error("Network request failed")), "ui.network");
    assert.equal(saveError({status: 401}), "ui.session");
    assert.equal(saveError({code: "PGRST301"}), "ui.session");
    assert.equal(saveError({message: "private details"}), "editGame.saveError");
    assert.equal(saveError(new Error("private details"), true), "screens.localMode.storageError");
});

test("Cloud sharing uses only the public catalog ID and the same link for copy", async () => {
    const shared = [], copied = [];
    let loggedIn = true;
    const jsx = (type, props) => ({type, props});
    const {default: ShareButton} = load("components/GameShareButton.tsx", {
        "react/jsx-runtime": {jsx},
        "react-native": {Pressable: "button", Share: {share: async payload => shared.push(payload)}},
        "expo-symbols": {SymbolView: "symbol"},
        "react-i18next": {useTranslation: () => ({t: (key, data) => data ? data.gameName + "\n" + data.shareUrl : key})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/context/auth": {useAuth: () => ({loggedIn})},
        "@/hooks/useCopy": {useCopy: () => ({copy: (_, url) => copied.push(url)})},
    });
    const data = {gameId: "123", title: "Test", db_id: "private", notes: "private"};
    const button = ShareButton(data);
    await button.props.onPress();
    button.props.onLongPress();
    assert.deepEqual(shared, [{message: "Test\nhttps://gamenote.eu/shared?id=123"}]);
    assert.deepEqual(copied, ["https://gamenote.eu/shared?id=123"]);
    for (const gameId of ["", "0", "local-1", "igdb-123", "123&x=1"]) {
        assert.equal(ShareButton({...data, gameId}), null);
    }
    loggedIn = false;
    assert.equal(ShareButton(data), null);
});

test("Every sort option has a distinct symbol matching its active menu icon", () => {
    const jsx = (type, props) => ({type, props});
    const {default: SortMenu} = load("components/SortMenu.tsx", {
        "react/jsx-runtime": {jsx},
        "@expo/ui/swift-ui": {},
        "@expo/ui/swift-ui/modifiers": {
            accessibilityLabel: value => value, pickerStyle: value => value, tag: value => value,
            frame: value => value, contentShape: value => value, shapes: {rectangle: () => "rectangle"},
        },
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "react-i18next": {useTranslation: () => ({t: key => key})},
    });
    const options = ["original", ...sortKeys];
    for (const selected of options) {
        const menu = SortMenu({selected, options, onSelect() {}}).props.children;
        const picker = menu.props.children;
        const labels = picker.props.children.filter(Boolean);
        assert.equal(picker.props.selection, selected);
        assert.equal(new Set(labels.map(item => item.props.systemImage)).size, options.length);
        const active = labels.find(item => item.props.modifiers[0] === selected);
        assert.ok(active.props.systemImage);
        assert.equal(active.props.systemImage, menu.props.label.props.systemName);
    }
});

test("Library and catalog cards show separate actions and details", async () => {
    const pushed = [];
    const deleted = [];
    const changes = [];
    let confirmation;
    const jsx = (type, props) => ({type, props});
    let canEditLibrary = false;
    const imports = {
        react: {memo: fn => fn, useRef: current => ({current}), useState: value => [value, () => {}]},
        "react/jsx-runtime": {jsx, jsxs: jsx},
        "react-native": {StyleSheet: {create: styles => styles}, Text: "Text", Alert: {alert: (_, __, actions) => { confirmation = actions; }}},
        "@/hooks/useLocalScreenshots": {useLocalPoster: () => undefined, useLocalScreenshots: () => ({photos: []})},
        "@/components/GalleryPhoto": {__esModule: true, default: "backdrop"},
        "@/hooks/useUserGames": {useUpdateGame: () => async (id, patch) => changes.push([id, patch])},
        "@/hooks/useFormSave": {saveError: () => "editGame.saveError"},
        "@/context/localMode": {useGamePresentation: () => ({canEditLibrary, imageUrl: url => url, platformStyle: label => ({label})})},
        "expo-image": {}, "@/constants/theme": {colors: {dark: {}}}, "@/context/theme": {useTheme: () => ({theme: "dark", themeColors: {card: "#1C1C1E"}})},
        "expo-symbols": {}, "expo-router": {
            Link: {Trigger: "trigger", Preview: "preview", Menu: "menu", MenuAction: "action"},
            router: {push: value => pushed.push(value)},
        }, "@/common/StatusCommons": load("common/StatusCommons.tsx"),
        "@/common/ProgressSources": progress, "@/hooks/useImpact": {useImpact: () => () => {}},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "hr"}})},
        "@/components/TCGFoilOverlay": {}, "@/hooks/useTCGFoil": {useTCGFoil: () => null},
    };
    imports["@/components/GameContextMenu"] = load("components/GameContextMenu.tsx", imports);
    imports["@/components/CatalogPreview"] = load("components/CatalogPreview.tsx", {
        ...imports, react: {...imports.react, useEffect: effect => effect()},
        "@/components/GameMetadata": {platformNames: names => names}, "@/services/gamesApi": {getGameDetails: async () => null},
    });
    const {CatalogGameCard} = load("components/CatalogGameCard.tsx", imports);
    const {default: GameCard} = load("components/GameCard.tsx", imports);
    function texts(node) {
        if (Array.isArray(node)) return node.flatMap(texts);
        if (!node?.props) return [];
        return node.type === "Text" ? [node.props] : texts(node.props.children);
    }
    const item = {id: 42, name: "Sample", released: "2020-06-02", metacritic: 91, status: "playing", play_time: 36,
        description_raw: "Story", publishers: [{name: "Studio"}], genres: [{name: "Racing"}], platforms: [{platform: {name: "PC"}}]};
    const catalog = CatalogGameCard({item, owned: true, local: false, onOpen() {}});
    const [trigger, preview, menu] = catalog.props.children;
    assert.equal(catalog.props.href.pathname, "/catalog");
    const badge = trigger.props.children.props.children.props.children[0].props.children[1];
    assert.equal(badge.props.style.bottom, 8);
    assert.equal(badge.props.style.top, undefined);
    assert.ok(texts(trigger).some(text => text.children === "search.inLibrary"));
    const frame = trigger.props.children.props.children.props.style;
    assert.equal(frame[1].backgroundColor, "#1C1C1E");
    assert.equal(frame[1].borderColor, "#2C2C2E");
    assert.ok(frame[0].borderRadius > 0);
    const content = preview.props.children;
    assert.equal(menu.props.children.props.children, "addGame.addButton");
    assert.equal(content.type(content.props).props.style[0].height, preview.props.style.height);
    const shown = texts(content.type(content.props)).flatMap(text => text.children);
    for (const value of ["Metacritic", "Studio", "PC", "Racing", "Story"]) assert.ok(shown.includes(value));
    assert.doesNotMatch(JSON.stringify([texts(catalog), shown]), /playing|36 h/i);
    menu.props.children.props.onPress();
    assert.deepEqual(pushed, [{pathname: "/(modals)/addGameModal", params: {catalogId: "42"}}]);
    for (const data of [{}, {metacritic: 60}, {released: "2020-06-02"}, item]) {
        const card = CatalogGameCard({item: {id: 42, name: "Game", ...data}, owned: false, local: false});
        const fields = texts(card.props.children[0]);
        assert.deepEqual(fields.map(field => field.style[0].height), [46, 20, 20]);
        if (data.metacritic === 60) assert.equal(fields[1].style[1].color, "#FFCC33");
    }
    for (const compact of [true, false]) {
        const game = {title: "Cadence of Hyrule: Crypt of the NecroDancer Featuring The Legend of Zelda",
            screenshot_urls: ["https://example.test/first.jpg", "https://example.test/second.jpg"],
            status: "playing", db_id: "row", platform: "Nintendo Switch", rating: 5,
            play_time: 36, progress_mode: "achievements_steam", progress_value: 2, progress_total: 4, notes: "Next level"};
        const render = () => {
            const card = GameCard({game, compact, width: compact ? 150 : 390, tab: "groups", onDelete: id => deleted.push(id)});
            return card.type(card.props).props;
        };
        canEditLibrary = false;
        assert.equal(render().children.props.accessibilityRole, "link");
        canEditLibrary = true;
        const saved = render();
        assert.equal(saved.href.pathname, "/game");
        assert.deepEqual(JSON.parse(saved.href.params.game), {db_id: "row"});
        const [, peek, actions] = saved.children;
        const view = peek.props.children;
        const previewBody = view.type(view.props);
        assert.equal(previewBody.props.style[1].height, peek.props.style.height);
        assert.equal(previewBody.props.style[0].flex, undefined);
        const [backdrop, title] = previewBody.props.children;
        const photo = backdrop.props.children[0];
        assert.equal(photo.props.item, game.screenshot_urls[0]);
        assert.ok(photo.props.blurRadius > 0);
        assert.equal(title.props.children, game.title);
        assert.equal(title.props.style[0].width, "100%");
        const values = texts(previewBody).flatMap(text => text.children).join("");
        for (const value of ["Playing", "Nintendo Switch", "36 h", "5/5", "2/4", "Next level"]) assert.ok(values.includes(value), value);
        const [edit, hours, remove] = actions.props.children;
        edit.props.onPress();
        assert.deepEqual(pushed.at(-1), {pathname: "/(modals)/modalEdit", params: saved.href.params});
        assert.equal(hours.props.inline, true);
        assert.equal(hours.props.elementSize, "medium");
        const [add, subtract] = hours.props.children;
        await Promise.all([add.props.onPress(), add.props.onPress()]);
        await subtract.props.onPress();
        assert.deepEqual(changes.splice(0), [["row", {play_time: 37}], ["row", {play_time: 35}]]);
        const minus = () => render().children[2].props.children[1].props.children[1].props;
        game.play_time = 0.5;
        await minus().onPress();
        assert.deepEqual(changes.splice(0), [["row", {play_time: 0}]]);
        game.play_time = 0;
        assert.equal(minus().disabled, true);
        await minus().onPress();
        assert.deepEqual(changes, []);
        remove.props.onPress();
        assert.equal(confirmation[0].style, "cancel");
        assert.deepEqual(deleted, []);
        await confirmation[1].onPress();
        assert.deepEqual(deleted.splice(0), ["row"]);
        delete game.db_id;
        assert.equal(render().children.props.accessibilityRole, "link");
    }
    for (const compact of [true, false]) {
        const dimensions = [];
        for (const status of [...GAME_STATUSES, undefined]) {
            const game = {title: "Monster Hunter: World", status, platform: "Nintendo Switch 2", play_time: 36.5,
                rating: status ? 4 : undefined, db_id: "row"};
            const card = GameCard({game, compact, width: compact ? 150 : 390, tab: "home"});
            const body = card.props.children.props.children[1];
            const rows = body.props.children;
            dimensions.push(rows.map(row => Object.assign({}, ...[row.props.style].flat()).height));
            assert.equal(texts(card).find(text => text.children === game.title).numberOfLines, compact ? 1 : 2);
            assert.equal(rows[1].props.style[0].flexWrap, "nowrap");
            for (const rating of [undefined, null, 0]) {
                const unrated = GameCard({game: {...game, rating}, compact, width: compact ? 150 : 390, tab: "home"});
                const row = unrated.props.children.props.children[1].props.children[1];
                assert.deepEqual(row.props.children[1].props.children.map(star => star.props.name), Array(5).fill("star"));
            }
            if (status) {
                assert.equal(texts(rows[1])[0].numberOfLines, 1);
                assert.equal(rows[1].props.children[1].props.children.length, 5);
            }
            const peek = card.type(card.props).props.children[1];
            const content = peek.props.children;
            assert.equal(content.type(content.props).props.style[1].height, peek.props.style.height);
        }
        assert.ok(dimensions[0].every(height => height > 0));
        for (const heights of dimensions) assert.deepEqual(heights, dimensions[0]);
    }
});

for (const [theme, text] of [["dark", "#FFFFFF"], ["light", "#000000"]]) {
    test("Game details use a single title and native back button in " + theme + " mode", () => {
        const {useGameDetailsOptions} = load("constants/navigationTheme.ts", {
            "@/context/theme": {useTheme: () => ({theme, themeColors: {text, accent: "#FF0033"}})},
        });
        const options = useGameDetailsOptions();
        assert.equal(options.headerLargeTitleEnabled, false);
        assert.equal(options.headerTitle, "");
        assert.equal(options.headerUserInterfaceStyle, theme);
        assert.equal(options.headerTintColor, text);
    });
}

test("Korisnički odabir haptike i neuspješna vibracija ne blokiraju radnju", async () => {
    let calls = 0;
    let vibrationsEnabled = false;
    const {useImpact} = load("hooks/useImpact.ts", {
        react: {useCallback: callback => callback},
        "@/context/settings": {useSettings: () => ({vibrationsEnabled})},
        "expo-haptics": {ImpactFeedbackStyle: {Light: 1}, impactAsync: async () => { calls++; throw Error("unavailable"); }},
    });
    useImpact()("light");
    assert.equal(calls, 0);
    vibrationsEnabled = true;
    assert.equal(useImpact()("light"), undefined);
    await Promise.resolve();
    assert.equal(calls, 1);
});

test("Broj igara, statusi i kontrast znački u HR i EN", async () => {
    const i18n = require("i18next").createInstance();
    const {STATUS_CONFIG} = load("common/StatusCommons.tsx");
    await i18n.init({lng: "hr", resources: {hr: {translation: require("../translations/hr.json")},
        en: {translation: require("../translations/en.json")}}});
    for (const [count, word] of [[0,"igara"],[1,"igra"],[2,"igre"],[5,"igara"],[11,"igara"],[12,"igara"],[21,"igra"],[22,"igre"],[112,"igara"]]) {
        assert.equal(i18n.t("screens.localMode.gameCount", {count}), count + " " + word);
    }
    for (const [key, {bg, label, text}] of Object.entries(STATUS_CONFIG)) {
        const channels = bg.slice(1).match(/../g).map(hex => parseInt(hex, 16) / 255);
        const [r, g, b] = channels.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        assert.equal(text, "#000000");
        assert.ok((0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) / 0.05 >= 4.5);
        assert.equal(label, key[0].toUpperCase() + key.slice(1));
    }
    await i18n.changeLanguage("en");
    assert.equal(i18n.t("screens.localMode.gameCount", {count: 21}), "21 games");
});

test("Quick add checks the selected game, filters media and respects cancellation", async () => {
    const item = {id: 42, name: "Racing", platforms: ["PC", "Other", "Other"].map(name => ({platform: {name}}))};
    const shot = "https://images.example.test/photo.png";
    const {fetchCatalogGame} = load("components/CatalogAdd.tsx", {
        react: {}, "react/jsx-runtime": {}, "react-native": {}, "react-i18next": {}, "@/context/localMode": {}, "@/context/theme": {},
        "@/services/gamesApi": {
            getGameOverview: async () => ({game: item, shots: [{image: shot}, {image: "file:///private.jpg"}]}),
            getGameSeries: async () => ({results: [{id: 3, name: "Three"}, {id: 8, name: "Eight", adult: true}]}),
        },
        "@/services/igdbApi": {
            getIgdbGame: async id => ({...item, id, igdb_rating: 87, short_screenshots: [{image: shot}]}),
            getIgdbSeries: async () => { throw Error("offline"); },
        },
    });
    const {signal} = new AbortController();
    const game = await fetchCatalogGame("42", false, signal);
    assert.deepEqual(game.supported, ["PC", "Other"]);
    assert.deepEqual(game.screenshot_urls, [shot, shot]);
    assert.deepEqual(game.series.map(entry => entry.id), [3]);
    const local = await fetchCatalogGame("igdb-42", true, signal);
    assert.equal(local.metacriticScore, 87);
    assert.deepEqual(local.screenshot_urls, [shot, shot]);
    assert.deepEqual(local.series, []);
    await assert.rejects(fetchCatalogGame("42", true, signal), /catalogRestricted/);
    await assert.rejects(fetchCatalogGame("43", false, signal), /catalogRestricted/);
    await assert.rejects(fetchCatalogGame("42", false, AbortSignal.abort()), {name: "AbortError"});
    item.adult = true;
    await assert.rejects(fetchCatalogGame("42", false, signal), /catalogRestricted/);
});

test("Platforms use full names and genre icons reveal their names on tap", () => {
    const display = {genreText: false};
    let selected = "";
    const jsx = (type, props) => ({type, props});
    const {default: Metadata, PublisherMetadata} = load("components/GameMetadata.tsx", {
        react: {useState: () => [selected, value => { selected = value; }]},
        "react/jsx-runtime": {jsx, jsxs: jsx}, "react-native": {StyleSheet: {create: styles => styles}},
        "react-i18next": {useTranslation: () => ({t: key => key})}, "react-native-svg": {},
        "@/context/theme": {useTheme: () => ({themeColors: {text: "#123456"}})},
        "@/context/settings": {useSettings: () => ({display})},
        "@/constants/catalogIcons.json": require("../constants/catalogIcons.json"),
        "@/constants/genres.json": require("../constants/genres.json"),
    });
    const platforms = () => Metadata({platforms: ["PC", "Other", "unknown", "PC", "PlayStation 5"]}).props.children[1].props;
    const genres = () => Metadata({genre: "Racing, Racing, Adventure"}).props.children[1];
    assert.deepEqual(platforms().items, ["PC", "Other", "unknown", "PlayStation 5"]);
    assert.equal(platforms().platform, true);
    const xbox = Metadata({platforms: ["Xbox One", "Xbox Series X/S"]}).props.children[1];
    const buttons = xbox.type(xbox.props).props.children[0].props.children;
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0].props.accessibilityLabel, "Xbox One, Xbox Series X/S");
    const renderIcons = () => genres().type(genres().props).props.children;
    const [row, space] = renderIcons();
    assert.ok(space.props.style[0].minHeight > 0);
    assert.equal(space.props.children, "");
    assert.equal(row.props.style.flexWrap, "wrap");
    assert.equal(row.props.children.length, 2);
    const racing = row.props.children[0].props;
    assert.equal(racing.accessibilityLabel, "Racing");
    const icon = racing.children;
    assert.match(icon.type(icon.props).props.xml, /<svg.*#123456/);
    racing.onPress();
    assert.equal(renderIcons()[1].props.children, "Racing");
    assert.equal(renderIcons()[1].props.style[0].minHeight, space.props.style[0].minHeight);
    renderIcons()[0].props.children[0].props.onPress();
    assert.equal(renderIcons()[1].props.children, "");
    display.genreText = true;
    assert.equal(genres().props.children, "Racing, Adventure");
    const publisher = PublisherMetadata({publisher: "  Studio, Bothtec, Inc.  "});
    assert.equal(publisher.props.style.alignItems, "flex-start");
    assert.equal(publisher.props.children[0].props.children, "gameDetails.publisher");
    assert.equal(publisher.props.children[1].props.children, "Studio, Bothtec, Inc.");
    assert.equal(publisher.props.children[1].props.style[0].flex, 1);
    assert.equal(publisher.props.children[1].props.style[0].textAlign, "right");
    assert.equal(publisher.props.children[1].props.numberOfLines, undefined);
    assert.equal(PublisherMetadata({publisher: " "}), null);
});

test("Game details segmented control uses the native segmented picker", () => {
    const jsx = (type, props) => ({type, props});
    let changed = "";
    const {default: Control} = load("components/GameDetailsSegmentedControl.tsx", {
        react: {},
        "react/jsx-runtime": {jsx, jsxs: jsx},
        "react-native": {StyleSheet: {create: styles => styles}},
        "@expo/ui/swift-ui": {Host: "host", Picker: "picker", Text: "swiftText"},
        "@expo/ui/swift-ui/modifiers": {
            font: options => ({kind: "font", options}),
            lineLimit: limit => ({kind: "lineLimit", limit}),
            minimumScaleFactor: factor => ({kind: "minimumScaleFactor", factor}),
            pickerStyle: style => ({kind: "pickerStyle", style}),
            tag: value => ({kind: "tag", value}),
        },
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/theme": {useTheme: () => ({theme: "dark"})},
    });
    const tree = Control({showSimilar: false, value: "details", onChange: value => { changed = value; }});
    assert.equal(tree.type, "host");
    assert.equal(tree.props.alignment, "center");
    assert.equal(tree.props.colorScheme, "dark");
    assert.equal(tree.props.style.width, "100%");
    const picker = tree.props.children;
    assert.equal(picker.type, "picker");
    assert.equal(picker.props.label, "gameDetails.detailsSection");
    assert.equal(picker.props.selection, "details");
    assert.deepEqual(picker.props.modifiers, [{kind: "pickerStyle", style: "segmented"}]);
    const labels = picker.props.children.filter(Boolean);
    assert.equal(labels.length, 2);
    assert.equal(labels[0].props.children, "gameDetails.detailsSection");
    assert.equal(labels[1].props.children, "gameDetails.additionalInfoSection");
    assert.equal(labels[0].props.modifiers[0].value, "details");
    assert.equal(labels[1].props.modifiers[0].value, "additional");
    assert.equal(labels[1].props.modifiers[2].factor, 0.75);
    assert.equal(labels[1].props.modifiers[3].limit, 1);
    picker.props.onSelectionChange("additional");
    assert.equal(changed, "additional");
    const three = Control({showSimilar: true, value: "details", onChange: picker.props.onSelectionChange}).props.children;
    assert.equal(three.props.children[2].props.children, "catalog.similar");
    assert.equal(three.props.children[2].props.modifiers[0].value, "similar");
    three.props.onSelectionChange("similar");
    assert.equal(changed, "similar");
});

test("Catalog games retain every unique publisher name", () => {
    const {catalogGame} = load("utils/catalog.ts", {});
    const game = catalogGame({id: 42, name: "Sample", publishers: [{name: "Fallback"}]}, {
        name: "Sample",
        publishers: [{name: " CSK Research Institute "}, {name: "Bothtec, Inc."},
            {name: "CSK Research Institute"}, {name: ""}],
    }, []);
    assert.equal(game.publisher, "CSK Research Institute, Bothtec, Inc.");
    const fallback = catalogGame({id: 42, name: "Sample", publishers: [{name: "Fallback"}]},
        {name: "Sample", publishers: []}, []);
    assert.equal(fallback.publisher, "Fallback");
});
