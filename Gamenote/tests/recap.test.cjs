const assert = require("node:assert/strict");
const {test} = require("node:test");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const ts = require("typescript");
const {games, expected} = require("./fixtures/recap.json");

function load(name, imports = {}) {
    const path = name.includes(".ts") ? "../components/recap/" + name : "../services/recap/" + name + ".ts";
    const source = readFileSync(join(__dirname, path), "utf8");
    const {outputText} = ts.transpileModule(source, {compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    }});
    const result = {};
    new Function("require", "exports", outputText)(path =>
        imports[path] ? imports[path] : path.endsWith(".json") ? require("../services/recap/" + path) : load(path), result);
    return result;
}

const {localRecap, localAvailability} = load("local");
const {recapPeriod, chapters, recapSurprises} = load("model");
const {editionKey, fetchRecap} = load("source");
const {fitCardText, highlight, platformHours, palette, publicRecapLabel} = load("style");
const year = 2026;
const cloud = {owner: "user", preview: false, year};
const local = {...cloud, localGames: games};
const signal = new AbortController().signal;

test("Kartica prikazuje samo javno korisničko ime službenog profila", () => {
    assert.equal(publicRecapLabel(null), "");
    assert.equal(publicRecapLabel({share_scope: "none", username: "private"}), "");
    assert.equal(publicRecapLabel({share_scope: "all", username: null}), "");
    assert.equal(publicRecapLabel({share_scope: "all", username: "private@example.com"}), "");
    assert.equal(publicRecapLabel({share_scope: "library", username: " player "}), "@player");
    assert.equal(publicRecapLabel({share_scope: "all", username: "player"}), "@player");
});

test("Recap v1 odgovara web SQL fixtureu u cijelosti", () => {
    const actual = localRecap(games, year);
    for (const key of ["opensAt", "expiresAt"]) {
        assert.equal(Date.parse(actual[key]), Date.parse(expected[key]));
        actual[key] = expected[key];
    }
    assert.deepEqual(actual, expected);
    assert.deepEqual(recapSurprises(actual.surprises).map(s => s.kind), ["oldSave", "gem"]);
    assert.equal(highlight(actual).game.title, "Gem");
    assert.equal(platformHours(actual)[0].name, "PC");
});

test("Zagrebačka ponoć i kraj razdoblja podataka", () => {
    for (const [instant, result] of [
        ["2026-12-14T22:59:59Z", null], ["2026-12-14T23:00:00Z", year],
        ["2026-12-31T23:00:00Z", year], ["2027-01-01T22:59:59Z", year], ["2027-01-01T23:00:00Z", null],
    ]) {
        const now = new Date(instant);
        assert.deepEqual(recapPeriod(now), {year: result, preview: false});
        assert.deepEqual(recapPeriod(now, true), {
            year: result ?? (instant.startsWith("2027") ? 2027 : year),
            preview: result === null,
        });
    }
    assert.equal(localAvailability([{created_at: "2025-12-31T23:00:00Z"}], year), true);
    assert.equal(localAvailability([{created_at: "2026-12-14T23:00:00Z", start_date: "2026-12-15"}], year), false);
    assert.equal(localRecap([], year), null);
    assert.equal(localRecap([{status: "completed", start_date: "2027-01-01", end_date: "2026-11-18"}], year), null);
    const added = localRecap([{created_at: "2025-12-31T23:00:00Z"}], year);
    assert.equal(added.first.date, "2026-01-01");
    assert.deepEqual(chapters(added), ["hero", "start", "numbers", "collectible"]);
});

test("Kod izjednačenja odlučuju datum i ID, igra se broji jednom mjesečno", () => {
    const game = {status: "completed", start_date: "2026-02-01", end_date: "2026-02-01", rating: 5, genre: "RPG, Role-playing", platform: "Steam"};
    const r = localRecap([{...game, db_id: "b"}, {...game, db_id: "a", platform: "windows"}], year);
    assert.equal(r.favorites[0].id, "a");
    assert.equal(r.first.id, "a");
    assert.equal(r.finale.id, "a");
    assert.equal(r.months[1].active, 2);
    assert.equal(r.genres[0].count, 2);
    assert.equal(r.platforms[0].count, 2);
    assert.equal(r.totals.added, 0);
    const alternate = games.map(g => g.title === "Old Hollow PC" ? {...g, metacriticScore: 60, rating: 5} : g);
    assert.equal(recapSurprises(localRecap(alternate, year).surprises)[1].title, "Gem");
});

test("Lokalni izvor i pretpregled rade offline i imaju odvojene ključeve", async () => {
    const preview = {...cloud, preview: true};
    assert.equal(await fetchRecap(local, "availability", assert.fail, signal), true);
    assert.equal((await fetchRecap(local, "full", assert.fail, signal)).totals.hours, 275);
    const review = await fetchRecap(preview, "full", assert.fail, signal);
    assert.equal(review.preview, true);
    assert.deepEqual(chapters(review), ["hero", "start", "numbers", "months", "taste", "surprises", "favorite", "collectible"]);
    assert.equal(highlight(review).game.image, null);
    assert.equal(new Set([local, cloud, preview, {...cloud, owner: "other"}, {...cloud, year: 2027}].map(editionKey)).size, 5);
});

test("Službeni profil poziva samo traženi način i odbacuje zastarjele odgovore", async () => {
    const calls = [];
    function rpc(name, {p_mode}) {
        assert.equal(name, "get_gamenote_recap");
        calls.push(p_mode);
        return {abortSignal: async () => ({data: expected})};
    }
    assert.equal(await fetchRecap(cloud, "availability", rpc, signal), true);
    assert.deepEqual(calls, ["availability"]);
    assert.equal(await fetchRecap(cloud, "full", rpc, signal), expected);
    assert.equal(await fetchRecap({...cloud, year: 2027}, "full", rpc, signal), null);
    for (const next of [local, {...cloud, owner: "changed"}, null]) {
        const controller = new AbortController();
        const response = fetchRecap(cloud, "full", rpc, controller.signal);
        if (!next || editionKey(cloud) !== editionKey(next)) controller.abort();
        await assert.rejects(response, {name: "AbortError"});
    }
});

test("Kartica prelama duge naslove i mijenja boju po temi i izdanju", () => {
    const lines = fitCardText("Dugačak naslov ".repeat(20), 384, 34, 2);
    assert.equal(lines.length, 2);
    assert.match(lines[1], /…$/);
    assert.notDeepEqual(palette(year, false).ink, palette(year, true).ink);
    assert.notDeepEqual(palette(year, false).ink, palette(year + 1, false).ink);
});

test("Samo dodana igra bez podataka o ukusu koristi prvu igru", async () => {
    const data = {...expected, first: {...expected.first, kind: "added"}, firstFinished: null, topMonth: null,
        genres: [], platforms: [], favorites: [], surprises: [], tasteShift: null, tasteProfile: null, finale: null};
    const rpc = () => ({abortSignal: async () => ({data})});
    const result = await fetchRecap(cloud, "full", rpc, signal);
    assert.deepEqual(chapters(result), ["hero", "start", "numbers", "collectible"]);
    assert.equal(highlight(result).label, "firstAdded");
    data.version = 2;
    assert.equal(await fetchRecap(cloud, "full", rpc, signal), null);
});

test("Zbrajanje po polugodištima i prilagođeni načini ne dodaju trofeje", () => {
    const rows = Array.from({length: 6}, (_, i) => ({
        db_id: String(i), title: "Game", start_date: i < 3 ? "2026-03-01" : "2026-07-01",
        genre: i < 3 ? "First-person shooter; FPS" : "Massively Multiplayer",
        platform: i % 2 ? " Steam Deck " : "steam deck", progress_mode: "local_cards", progress_value: 10, progress_total: 10,
    }));
    const r = localRecap(rows, year);
    assert.deepEqual(r.tasteShift, {first: "FPS", second: "MMO"});
    assert.equal(localRecap(rows.slice(1), year).tasteShift, null);
    assert.equal(r.topMonth, 3);
    assert.deepEqual(r.platforms, [{name: "Steam Deck", hours: 0, count: 6}]);
    assert.deepEqual(r.favorites, []);
    assert.deepEqual(r.surprises, []);
    assert.deepEqual(chapters(r), ["hero", "start", "numbers", "months", "taste", "collectible"]);
});

test("Jedan SVG za prikaz i PNG, s fotkama ili zamjenama u obje teme i na oba jezika", () => {
    const {createElement} = require("react");
    const {renderToStaticMarkup} = require("react-dom/server");
    const svg = {__esModule: true, default: "svg"};
    for (const tag of ["circle", "clipPath", "defs", "g", "image", "linearGradient", "path", "rect", "stop", "text"]) {
        svg[tag[0].toUpperCase() + tag.slice(1)] = tag;
    }
    const shared = {"react-native-svg": svg, "react/jsx-runtime": require("react/jsx-runtime")};
    const review = load("preview").createRecapPreview(year);
    for (const language of ["en", "hr"]) {
        const {recap} = require("../translations/" + language + ".json");
        const t = (key, vars) => recap[key.slice(6)].replace(/{{(.*?)}}/g, (_, name) => vars[name]);
        const {Card} = load("Card.tsx", {
            ...shared, "react-i18next": {useTranslation: () => ({t, i18n: {language}})},
            "@/services/recap/style": load("style"), "./Logo": load("Logo.tsx", shared),
            "./genres.json": require("../components/recap/genres.json"),
            "./shapes": load("shapes.ts"),
        });
        for (const dark of [true, false]) {
            const colors = palette(year, dark);
            const props = {account: "@preview", review, colors, size: 1440};
            const svg = renderToStaticMarkup(createElement(Card, props));
            for (const item of ['viewBox="0 0 720 720"', 'width="1440" height="1440"', 'letter-spacing="-3.74"',
                colors.base, colors.ink[0], recap.playtime, recap.favoritePlatform, recap.preview,
                "PlayStation 5", "Little Orbit", "gamenote.eu", "@preview", ">P</text>"]) {
                assert.ok(svg.includes(item), item);
            }
            assert.doesNotMatch(svg, /<image|glint|confetti/);
            const photo = "data:image/png;base64,abc";
            const withImages = renderToStaticMarkup(createElement(Card, {...props, avatar: photo, poster: photo}));
            assert.equal(withImages.match(/<image /g).length, 2);
            assert.doesNotMatch(withImages, />P<\/text>/);
        }
    }
});

test("iOS PNG poštuje gustoću zaslona i odbacuje neispravan rezultat", async () => {
    const signature = Buffer.from("89504e470d0a1a0a0000000d49484452000005a0000005a0", "hex");
    class File {
        async write(value, {encoding}) { this.header = Buffer.from(value, encoding); }
    }
    for (const scale of [2, 3]) {
        const png = load("png", {
            "expo-file-system": {File, Paths: {cache: ""}}, "expo-image-manipulator": {},
            "react-native": {PixelRatio: {get: () => scale}},
            "@/services/localData": {localUuid: () => "id", readLocalPoster: async () => undefined, httpUrl: () => undefined},
            "@/services/localPhotos": {removeCachedPhoto() {}},
        });
        const file = await png.preparePng({toDataURL(callback, options) {
            assert.equal(options.width * scale, 1440);
            assert.equal(options.height * scale, 1440);
            callback(signature.toString("base64"));
        }}, year);
        assert.equal(file.header.readUInt32BE(16), 1440);
        assert.equal(file.header.readUInt32BE(20), 1440);
        await assert.rejects(png.preparePng({toDataURL: cb => cb("")}, year), /recap.exportFailed/);
        assert.equal(await png.cardImage("poster", "missing", true, signal), undefined);
        assert.equal(await png.cardImage("avatar", "invalid", false, signal), undefined);
    }
});

test("Dovršetak Recapa vrijedi samo za isti profil, izvor i izdanje", async () => {
    const map = new Map();
    const imports = {"@react-native-async-storage/async-storage": {
        getItem: async key => map.get(key), setItem: async (key, value) => map.set(key, value),
    }};
    const notice = load("notice", imports);
    const key = editionKey(cloud);
    map.set(key + ".dismissed", "1");
    assert.equal(await notice.recapCompleted(key), false);
    notice.markRecapCompleted(key);
    const restarted = load("notice", imports);
    assert.equal(await restarted.recapCompleted(key), true);
    for (const other of [local, {...cloud, preview: true}, {...cloud, owner: "other"}, {...cloud, year: 2027}]) {
        assert.equal(await restarted.recapCompleted(editionKey(other)), false);
    }
    assert.equal(map.get(key + ".completed"), "1");
});

test("Brisanje računa čisti samo njegova cloud izdanja Recapa", async () => {
    const values = new Map();
    const {markRecapCompleted, clearCloudRecap, recapCompleted} = load("notice", {"@react-native-async-storage/async-storage": {
        getItem: async key => values.get(key),
        setItem: async (key, value) => values.set(key, value),
        getAllKeys: async () => [...values.keys()],
        multiRemove: async keys => keys.forEach(key => values.delete(key)),
    }});
    const preview = {...cloud, preview: true};
    const other = {...cloud, owner: "user2"};
    for (const profile of [cloud, preview, local, other]) markRecapCompleted(editionKey(profile));
    await clearCloudRecap(cloud.owner);
    for (const profile of [cloud, preview]) assert.equal(await recapCompleted(editionKey(profile)), false);
    for (const profile of [local, other]) assert.equal(await recapCompleted(editionKey(profile)), true);
});

test("Banner koristi boje izdanja i isti naslov u pretpregledu, a Profil ostaje dostupan", () => {
    const React = require("react");
    const {renderToStaticMarkup} = require("react-dom/server");
    const div = ({children}) => React.createElement("div", null, children);
    const svg = {__esModule: true, default: "svg", Mask: "mask", G: "g", Text: "text", Path: "path",
        Defs: "defs", LinearGradient: "linearGradient", Rect: "rect", Stop: "stop"};
    const shared = {"react-native-svg": svg, "react/jsx-runtime": require("react/jsx-runtime")};
    const recap = {source: {...cloud}, completed: false};
    let phase = 0;
    let language = "hr";
    let reduced = false;
    const {RecapEntry} = load("Entry.tsx", {
        ...shared, react: React, "expo-router": {useFocusEffect() {}}, "expo-symbols": {SymbolView: ({name}) => React.createElement("i", null, name)},
        "react-native": {Pressable: div, View: div, Text: div, StyleSheet: {create: value => value}},
        "react-native-reanimated": {
            createAnimatedComponent: () => ({animatedProps, ...props}) => React.createElement("path", {...props, ...animatedProps}),
            useSharedValue: () => ({get: () => phase}), useAnimatedProps: props => props(),
        },
        "react-i18next": {useTranslation: () => ({t: key => require("../translations/" + language + ".json").recap[key.slice(6)]})},
        "@/context/recap": {useRecap: () => recap}, "@/context/theme": {useTheme: () => ({theme: "light", themeColors: {}})},
        "@/services/recap/style": load("style"), "./Logo": load("Logo.tsx", shared), "./useRecapMotion": {useRecapMotion: () => reduced},
    });
    const render = home => renderToStaticMarkup(React.createElement(RecapEntry, {home}));
    for (language of ["hr", "en"]) {
        const labels = require("../translations/" + language + ".json").recap;
        for (const preview of [true, false]) {
            recap.source.preview = preview;
            recap.completed = false;
            phase = 0;
            const first = render(true);
            assert.ok(first.includes(`>${labels.banner}</text>`) && first.includes(">2026</text>"));
            assert.ok(!first.includes("reflection"));
            assert.ok(first.includes("arrow.right.circle.fill"));
            assert.ok(!first.includes('id="tint"'));
            assert.ok(!first.includes(preview ? labels.openPreview : labels.open));
            for (const color of palette(year, false).ink) assert.ok(first.includes(color));
            phase = 0.4;
            assert.notEqual(render(true), first);
            reduced = true;
            assert.ok(render(true).includes(labels.banner));
            reduced = false;
            recap.completed = true;
            assert.equal(render(true), "");
            assert.ok(render(false).includes(labels.banner));
        }
    }
});

test("Odsjaj ostaje na kartici bez zasebne obojene podloge", () => {
    const React = require("react");
    const {renderToStaticMarkup} = require("react-dom/server");
    const base = palette(year, true).base;
    let time = 0;
    const layers = [];
    function View({style, children}) {
        layers.push(Object.assign({}, ...[style].flat()));
        return React.createElement("div", null, children);
    }
    const {Arrival} = load("Arrival.tsx", {
        react: React, "react/jsx-runtime": require("react/jsx-runtime"),
        "react-native": {View, StyleSheet: {create: styles => styles, absoluteFill: {position: "absolute"}}},
        "react-native-reanimated": {
            View, useSharedValue: () => ({get: () => time}), useAnimatedStyle: fn => fn(), interpolate: () => 0,
        },
        "react-native-worklets": {}, "./shapes": load("shapes.ts"),
        "react-native-svg": {__esModule: true, default: "svg", Defs: "defs", LinearGradient: "linearGradient",
            Path: "path", Stop: "stop", Rect: "rect"},
    });
    function render(ms, reduced = false) {
        time = ms;
        layers.length = 0;
        return renderToStaticMarkup(React.createElement(Arrival, {width: 320, reduced, base}, "card"));
    }
    let previous = -Infinity;
    for (const ms of [0, 440, 640, 840, 1160]) {
        render(ms);
        const surfaces = layers.filter(layer => layer.position === "absolute" && layer.backgroundColor && !layer.width);
        assert.equal(surfaces.length, 1);
        assert.equal(surfaces[0].backgroundColor, base);
        const clip = layers.find(layer => layer.overflow === "hidden");
        assert.equal(clip.borderRadius, surfaces[0].borderRadius);
        const glint = layers.find(layer => layer.transform?.[0].translateX != null);
        const x = glint.transform[0].translateX;
        assert.ok(x > previous);
        previous = x;
        if (ms === 640) assert.equal(x, 0);
        if (ms === 1160) {
            assert.equal(glint.opacity, 0);
            const transform = Object.assign({}, ...surfaces[0].transform);
            assert.equal(transform.scale, 1);
            assert.equal(transform.rotateY, "0deg");
            assert.equal(transform.rotateZ, "0deg");
        }
    }
    assert.equal(render(0, true), "<div>card</div>");
    assert.equal(layers[0].backgroundColor, base);
});

test("Mreža putuje prema horizontu bez skoka i dijeli čestice na svim poglavljima", () => {
    const React = require("react");
    const {renderToStaticMarkup} = require("react-dom/server");
    const View = ({children}) => React.createElement("div", null, children);
    const fade = {duration() {}};
    let phase = 0;
    const {Sky} = load("Arcade.tsx", {
        react: React, "react/jsx-runtime": require("react/jsx-runtime"),
        "./shapes": load("shapes.ts"), "react-i18next": {}, "@/services/recap/style": load("style"),
        "react-native": {View, StyleSheet: {}},
        "react-native-svg": {__esModule: true, default: "svg", G: "g", Path: "path", Defs: "defs", Rect: "rect",
            LinearGradient: "linearGradient", RadialGradient: "radialGradient", Stop: "stop"},
        "react-native-reanimated": {
            View, FadeIn: fade, FadeOut: fade, useSharedValue: () => ({get: () => phase}),
            useAnimatedProps: fn => fn(), useAnimatedStyle: () => ({}),
            createAnimatedComponent: type => ({animatedProps}) => React.createElement(type, animatedProps),
        },
    });
    function rows(page, progress) {
        phase = progress;
        const svg = renderToStaticMarkup(React.createElement(Sky, {page, colors: palette(year, true), reduced: false}));
        assert.equal(svg.match(/<svg width="17"/g).length, 8);
        assert.equal(svg.match(/<radialGradient/g).length, 1);
        return Array.from(svg.matchAll(/M0 ([\d.]+)H800/g), match => Number(match[1]));
    }
    const start = rows("hero", 0);
    const middle = rows("numbers", 0.5);
    const end = rows("collectible", 1);
    assert.equal(start.length, 7);
    for (let i = 0; i < start.length; i++) {
        assert.ok(start[i] > middle[i] && middle[i] > end[i]);
        if (i > 0) assert.ok(start[i - 1] - middle[i - 1] > start[i] - middle[i]);
    }
    assert.deepEqual(end.slice(0, -1), start.slice(1));
    for (const page of chapters(expected)) assert.deepEqual(rows(page, 0.5), middle);
});

test("Trake platformi i žanrova koriste cijeli redak i točan omjer sati", () => {
    const React = require("react");
    const {renderToStaticMarkup} = require("react-dom/server");
    const bars = [];
    const symbols = [];
    function View({style, children}) {
        const props = Object.assign({}, ...[style].flat());
        if (props.transformOrigin === "left") bars.push(props);
        return React.createElement("div", null, children);
    }
    const {Numbers} = load("Statistics.tsx", {
        react: React, "react/jsx-runtime": require("react/jsx-runtime"),
        "react-native": {View, Text: View, StyleSheet: {create: styles => styles}},
        "react-native-reanimated": {View, useAnimatedStyle: fn => fn()},
        "expo-symbols": {SymbolView: ({name}) => { symbols.push(name); return null; }},
        "@/components/PlatformIcon": View,
        "./Arcade": {useProgress: () => ({get: () => 1})},
        "@/services/recap/style": load("style"),
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "hr"}})},
    });
    const ranks = values => values.map((hours, i) => ({name: String(i), hours}));
    const genres = [{name: "Adventure", hours: 0.8}, {name: "RPG", hours: 0.4}, {name: "Other", hours: 0}];
    const review = {...expected, platforms: ranks([56, 54, 16]), genres};
    renderToStaticMarkup(React.createElement(Numbers, {review, colors: palette(year, true), reduced: true}));
    assert.deepEqual(symbols, ["map.fill", "shield.fill", "gamecontroller.fill"]);
    assert.deepEqual(bars.map(bar => parseFloat(bar.width)), [100, 54/56*100, 16/56*100, 100, 50, 0]);
    for (const bar of bars) assert.deepEqual([bar.left, bar.top, bar.bottom], [0, 0, 0]);
});

test("Kartice statistike imaju neprozirnu podlogu i kontrast u obje teme", () => {
    function luminance(hex) {
        assert.match(hex, /^#[0-9a-f]{6}$/i);
        const [r, g, b] = hex.slice(1).match(/../g).map(channel => {
            const c = parseInt(channel, 16) / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    for (const dark of [true, false]) {
        const colors = palette(year, dark);
        for (const [i, tile] of colors.totalTiles.entries()) {
            const background = luminance(tile);
            for (const color of [colors.text, colors.totals[i]]) {
                const text = luminance(color);
                const ratio = (Math.max(background, text) + 0.05) / (Math.min(background, text) + 0.05);
                assert.ok(ratio >= 4.5, color + " / " + tile);
            }
        }
    }
});

test("Igra bez ocjene kataloga ne može potisnuti skriveni dragulj", () => {
    const entry = {db_id: "one", game_id: "local-one", title: "Manual", start_date: "2026-02-01", rating: 5};
    for (const metacriticScore of [undefined, null, 0, -1, 76]) {
        const review = localRecap([{...entry, metacriticScore}], year);
        assert.ok(!review.surprises.some(story => story.kind === "gem"));
    }
    const review = localRecap([{...entry, metacriticScore: 0},
        {...entry, db_id: "two", game_id: "igdb-71", metacriticScore: 75}], year);
    assert.equal(review.surprises.find(story => story.kind === "gem").id, "two");
});

test("IGDB spaja uređaje i sprječava ponavljanje bez miješanja s RAWG i ručnim unosima", () => {
    const pc = {db_id: "p", game_id: "igdb-71", title: "PC", platform: "PC", start_date: "2026-05-01"};
    const ps = {...pc, db_id: "s", platform: "PS5", start_date: "2026-05-02"};
    const review = localRecap([pc, ps], year);
    const devices = review.surprises.find(story => story.kind === "devices");
    assert.equal(devices.apiId, "igdb-71");
    assert.equal(devices.detail, "PlayStation 5 · PC");
    for (const [a, b] of [["71", "igdb-71"], ["local-71", "local-71"], ["igdb-0", "igdb-0"]]) {
        const separate = localRecap([{...pc, game_id: a}, {...ps, game_id: b}], year);
        assert.ok(!separate.surprises.some(story => story.kind === "devices"));
    }
    const duplicate = localRecap([{...pc, metacriticScore: 65, rating: 5}, {...ps, play_time: 12}], year);
    assert.deepEqual(recapSurprises(duplicate.surprises).map(story => story.kind), ["gem"]);
});

test("Local Recap uses allowed catalog art and prefers a stored poster without a network request", () => {
    const jsx = (type, props) => ({type, props});
    const posters = new Set();
    let poster;
    const {Games} = load("Games.tsx", {
        "react/jsx-runtime": {jsx, jsxs: jsx}, react: {useState: () => [undefined, () => {}]},
        "expo-image": {Image: "image"}, "expo-symbols": {}, "react-native": {StyleSheet: {}},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        "react-native-reanimated": {useAnimatedStyle: () => ({})}, "react-native-svg": {}, "expo-router": {},
        "@/hooks/useLocalScreenshots": {useLocalPoster: () => poster}, "@/hooks/useUserGames": {},
        "@/services/localData": {getLocalState: () => ({posters}), localImageUrl: url => url?.startsWith("https://images.igdb.com/") ? url : undefined},
        "@/services/recap/model": load("model"), "@/services/recap/style": load("style"),
        "./Logo": {}, "./Arcade": {useProgress: () => ({})},
    });
    function cover(image) {
        const review = localRecap([{db_id: "local-key", title: "Game", start_date: "2026-03-01", image_url: image}], year);
        const tree = Games({review, colors: {ink: []}, reduced: true, local: true, page: "start"});
        const component = tree.props.children[0].props.children[0];
        return component.type(component.props).props.children[0]?.props?.source.uri;
    }
    const url = "https://images.igdb.com/cover.jpg";
    assert.equal(cover(url), url);
    assert.equal(cover("https://api.gamenote.eu/image"), undefined);
    posters.add("local-key");
    assert.equal(cover(url), undefined);
    poster = "file:///cache/poster.jpg";
    assert.equal(cover(url), poster);
});

test("Collectible export falls back to local-safe URLs only for missing posters", async () => {
    const requests = [], writes = [];
    const url = "https://images.igdb.com/game.jpg";
    class File {
        static async downloadFileAsync(value) { requests.push(value); }
        async write(value) { writes.push(value); }
    }
    const image = {width: 404, height: 396, release() {}, saveAsync: async () => ({base64: "test", uri: "file:///cache/art.jpg"})};
    const context = {crop() {return this;}, resize() {return this;}, renderAsync: async () => image, release() {}};
    const poster = new Uint8Array([1, 2]);
    const {cardImage} = load("png", {
        "expo-file-system": {File, Paths: {cache: ""}},
        "expo-image-manipulator": {ImageManipulator: {manipulate: () => context}, SaveFormat: {}},
        "react-native": {PixelRatio: {get: () => 3}},
        "@/services/localData": {localUuid: () => "id", localImageUrl: value => value === url ? value : undefined,
            readLocalPoster: async id => id === "stored" ? poster : undefined},
        "@/services/localPhotos": {removeCachedPhoto() {}},
    });
    assert.equal(await cardImage("poster", "stored", true, signal, url), "data:image/jpeg;base64,test");
    assert.deepEqual(writes, [poster]);
    assert.deepEqual(requests, []);
    assert.equal(await cardImage("poster", "missing", true, signal, url), "data:image/jpeg;base64,test");
    assert.equal(await cardImage("poster", "missing", true, signal, "https://gamenote.eu/private"), undefined);
    assert.equal(await cardImage("avatar", "missing", true, signal, url), undefined);
    await assert.rejects(cardImage("poster", "missing", true, AbortSignal.abort(), url), {name: "AbortError"});
    assert.deepEqual(requests, [url]);
});
