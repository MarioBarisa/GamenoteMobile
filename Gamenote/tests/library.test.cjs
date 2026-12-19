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
        assert.ok(name in imports, name);
        return imports[name];
    }, exports);
    return exports;
}

const {filterCounts, sortKeys, sortedGames, matchesFilter, normalizeTitle, catalogIndex, recentQueries} = load("utils/library.ts");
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
    assert.deepEqual(progress.platformOptions(options, ["iOS", "PC"]), {options: ["PC", "iOS", "Custom", "PlayStation 5"], initial: undefined});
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
    await clearLibraryPreferences("local");
    await clearLibraryPreferences("first");
    assert.deepEqual([...values], [["gamenote:second:sort", "az"]]);
    storage.multiRemove = async () => { throw Error("storage"); };
    useLibraryPreference("igdb").save("old profile");
    await assert.rejects(clearLibraryPreferences("local"), /storage/);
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
        const labels = picker.props.children;
        assert.equal(picker.props.selection, selected);
        assert.equal(new Set(labels.map(item => item.props.systemImage)).size, options.length);
        const active = labels.find(item => item.props.modifiers[0] === selected);
        assert.ok(active.props.systemImage);
        assert.equal(active.props.systemImage, menu.props.label.props.systemName);
    }
});

test("Compact cards keep short and long game titles on one line", () => {
    const jsx = (type, props) => ({type, props});
    const {default: Card} = load("components/GameCardCompact.tsx", {
        react: {memo: fn => fn, useRef: current => ({current}), useState: value => [value, () => {}]},
        "react/jsx-runtime": {jsx, jsxs: jsx},
        "react-native": {StyleSheet: {create: styles => styles}, Text: "Text"},
        "@/hooks/useLocalScreenshots": {useLocalPoster: () => undefined},
        "@/context/localMode": {useGamePresentation: () => ({imageUrl: () => undefined, platformStyle: label => ({label})})},
        "expo-image": {}, "@/constants/theme": {colors: {dark: {}}}, "@/context/theme": {useTheme: () => ({theme: "dark"})},
        "expo-symbols": {}, "expo-router": {}, "@/common/StatusCommons": load("common/StatusCommons.tsx"),
        "@/common/ProgressSources": progress, "expo-haptics": {},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "hr"}})},
        "@/components/GameContextMenu": {}, "@/components/TCGFoilOverlay": {}, "@/hooks/useTCGFoil": {useTCGFoil: () => null},
    });
    function texts(node) {
        if (Array.isArray(node)) return node.flatMap(texts);
        if (!node?.props) return [];
        return node.type === "Text" ? [node.props] : texts(node.props.children);
    }
    for (const title of ["Mario Kart World", "Hyrule Warriors: Age of Calamity"]) {
        const game = {title, status: "playing", platform: "Switch", play_time: 35, rating: 5};
        const card = Card({game, width: 160, tab: "home"});
        assert.equal(texts(card).find(text => text.children === title).numberOfLines, 1);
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
