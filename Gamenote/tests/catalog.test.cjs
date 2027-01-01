const assert = require("node:assert/strict");
const test = require("node:test");
const load = require("./loadGameModule.cjs");
const {catalogGame, catalogGallery, gameplayImages, savedCatalogId, formatHours, additionalInfo} = load("utils/catalog.ts", {});
const {gameToSupabaseRow, supabaseRowToGame} = load("services/userGameRows.ts", {});
const {platformOptions} = load("common/ProgressSources.tsx", {});
const hosted = () => load("services/gamesApi.ts", {"@/constants/env": {}});
const [cover, hero, one, two] = ["cover", "art", "1", "2"].map(name => "https://images.example/" + name);
const game = {id: 42, name: "Game", background_image: cover, background_image_additional: hero};
const display = {profile: {modes: [{name: "Solo"}], type: "Main Game"}, time_to_beat: null, unavailable: []};

test("Web gallery survives cloud serialization and separates gameplay from hero", () => {
    for (const [additional, poster, raw, expected, shown] of [
        [hero, cover, [one, hero, two], [hero, one, two], [one, two]],
        [hero, cover, [], [hero], []],
        [null, cover, [one], [cover, one], [one]],
        [null, null, [one, two], [one, one, two], [one, two]],
        [null, cover, [], undefined, []],
        ["file:///invalid", null, ["javascript:alert(1)"], undefined, []],
    ]) {
        const input = {...game, background_image: poster, background_image_additional: additional};
        const saved = catalogGame(input, input, raw);
        assert.deepEqual(saved.screenshot_urls, expected);
        const row = gameToSupabaseRow(saved);
        const restored = supabaseRowToGame(row);
        assert.deepEqual(restored.screenshot_urls, expected);
        assert.deepEqual(gameplayImages(restored), shown);
        assert.equal(restored.image_url, poster ?? undefined);
    }
    assert.deepEqual(gameplayImages({background_image: hero, image_url: cover, screenshot_urls: [one, two]}), [one, two]);
    assert.deepEqual(gameplayImages({background_image: cover, image_url: cover, screenshot_urls: [hero, one]}), [one]);
});

test("The gallery starts with the stored hero and shows each image only once", () => {
    const show = screenshot_urls => catalogGallery({screenshot_urls}, url => url);
    assert.deepEqual(show([hero, one, two]), [hero, one, two]);
    assert.deepEqual(show([hero]), [hero]);
    assert.deepEqual(show([one, one, two]), [one, two]);
    assert.deepEqual(show([cover, one]), [cover, one]);
    assert.deepEqual(show(["file:///invalid", one]), [one]);
    assert.deepEqual(show([]), []);
});

test("Catalog IDs require the correct source and a saved record", () => {
    const saved = {db_id: "74", title: "Game", game_id: "42"};
    assert.equal(savedCatalogId(saved, false), "42");
    assert.equal(savedCatalogId(saved, true), undefined);
    assert.equal(savedCatalogId(saved, true, true), "igdb-42");
    assert.equal(savedCatalogId({...saved, game_id: "igdb-42"}, true), "igdb-42");
    for (const game_id of ["local-42", "igdb-0", "0", "42x", "99999999999", ""]) {
        for (const local of [false, true]) assert.equal(savedCatalogId({...saved, game_id}, local, true), undefined);
    }
    assert.equal(savedCatalogId({game_id: "1"}, false), undefined);
});

test("Catalog platforms respect configured options and manual choices", () => {
    const available = ["PC", "PlayStation 5", "Custom", "Other", "Xbox One"];
    const {supported} = catalogGame(game, {platforms: [{platform: {id: 6}}, "PC (Microsoft Windows)", {id: 167}, "PS5"]}, []);
    assert.deepEqual(platformOptions(available, supported), {options: ["PC", "PlayStation 5", "Other"], initial: undefined});
    assert.deepEqual(platformOptions(available, ["PC", "pc", "Other"]), {options: ["PC", "Other"], initial: "PC"});
    assert.deepEqual(platformOptions(available, ["Dreamcast"]), {options: ["Other"], initial: undefined});
    assert.deepEqual(platformOptions(available, ["Custom"]).options, ["Custom", "Other"]);
    assert.deepEqual(platformOptions(available).options, available);
    assert.deepEqual(platformOptions(available, []).options, ["PC", "PlayStation 5", "Custom", "Xbox One", "Other"]);
});

test("Only expanded overview requests include optional groups, with an independent cache", async t => {
    const api = hosted();
    const calls = [];
    t.mock.method(global, "fetch", async url => {
        const {origin, pathname, search} = new URL(url);
        assert.equal(origin, "https://api.gamenote.eu");
        calls.push(pathname + search);
        return Response.json({game, screenshots: {results: [{image: one}]}, display});
    });
    const [base, same, full] = await Promise.all([api.getGameOverview("42"), api.getGameOverview("42"), api.getGameOverview("42", undefined, true)]);
    assert.equal(base, same);
    assert.equal(base.info, undefined);
    assert.equal(full.info.fields.modes, "Solo");
    assert.equal(full.shots[0].image, one);
    assert.deepEqual(calls, ["/api/games/42/overview", "/api/games/42/overview?include=profile,time-to-beat"]);
});

test("Transient failures pause new traffic and never establish absence", async t => {
    t.mock.timers.enable({apis: ["Date"], now: 1000});
    for (const status of [429, 503, 200, 404]) {
        const api = hosted();
        const headers = {"Retry-After": "3"};
        if (status === 200 || status === 404) headers["X-Gamenote-Fallback"] = "1";
        let count = 0;
        const mock = t.mock.method(global, "fetch", async () => ++count === 1 ?
            Response.json({results: []}, {status, headers}) : Response.json({results: [game]}));
        await assert.rejects(api.searchGames("Game"), error => error.retryAfter === 3);
        await assert.rejects(api.searchGames("Game"), error => error.retryAfter === 3);
        assert.equal(count, 1);
        t.mock.timers.tick(3000);
        assert.equal((await api.searchGames("Game")).results[0].id, 42);
        mock.mock.restore();
    }
});

test("Partial data can recover and missing estimates do not hide the rest", async t => {
    const api = hosted();
    const signal = new AbortController().signal;
    let count = 0;
    t.mock.method(global, "fetch", async () => Response.json({...game, website: "javascript:alert(1)",
        developers: [{name: "Studio"}, "Publisher", null], display: {...display, unavailable: ++count === 1 ? ["time-to-beat"] : []}}));
    const first = await api.getGameProfile("42", signal);
    assert.ok(first.partial);
    assert.equal(first.website, undefined);
    assert.equal(first.fields.developers, "Studio, Publisher");
    assert.equal((await api.getGameProfile("42", signal)).partial, false);
    assert.equal(formatHours(5400, "hr"), "1,5");
    assert.equal(formatHours(5400, "en"), "1.5");
    assert.equal(formatHours(30, "en"), "< 0.1");
    const mismatch = additionalInfo(game, {...display, time_to_beat: {id: 43, main_seconds: 3600}});
    assert.ok(mismatch.partial);
    assert.deepEqual(mismatch.seconds, [null, null, null]);
    assert.equal(mismatch.fields.modes, "Solo");
    assert.throws(() => additionalInfo({}, {profile: {themes: ["Erotic"]}}), /catalogRestricted/);
});

function panel(api, igdb, component = "AdditionalGameInfo") {
    const slots = [];
    let index, focused = true;
    const jsx = (type, props) => ({type, props});
    const {default: Screen} = load(`components/${component}.tsx`, {
        "@/components/CatalogGameCard": {CatalogGameCard: "card"}, "@/utils/library": {catalogIndex: () => new Map([["7", []]])},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/components/GameMetadata": {}, "@/services/gamesApi": api, "@/services/igdbApi": {IgdbCredentialsMissing: class extends Error {}, ...igdb},
        "react/jsx-runtime": {jsx, jsxs: jsx}, "react-native": {StyleSheet: {create: x => x}, useWindowDimensions: () => ({width: 375, fontScale: 1})},
        "expo-router": {useIsFocused: () => focused, useRouter: () => ({})},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        react: {
            useMemo: fn => fn(),
            useState(value) {
                const slot = index++;
                slots[slot] ??= value;
                return [slots[slot], next => { slots[slot] = next; }];
            },
            useEffect(effect, deps) {
                const slot = index++;
                if (slots[slot]?.deps.every((v, i) => v === deps[i])) return;
                slots[slot]?.cleanup?.();
                slots[slot] = {deps, cleanup: effect()};
            },
        },
    });
    return async (props, focus = true, retry = false) => {
        if (props.saved) props = {...props, id: savedCatalogId(props.saved, props.local, props.mirrored)};
        focused = focus;
        index = 0;
        const tree = Screen(props);
        if (retry) {
            tree.props.children.at(-1).props.children[1].props.onPress();
            index = 0;
            Screen(props);
        }
        await new Promise(resolve => setImmediate(resolve));
        index = 0;
        const output = Screen(props);
        if (!output?.props.onLayout) return JSON.stringify(output);
        output.props.onLayout({nativeEvent: {layout: {width: 350}}});
        index = 0;
        return JSON.stringify(Screen(props));
    };
}

test("Saved details are lazy, ID-scoped and reuse profile data across switches", async t => {
    const api = hosted();
    const calls = [];
    t.mock.method(global, "fetch", async url => {
        const id = Number(new URL(url).pathname.split("/").pop());
        calls.push(url);
        return Response.json({...game, id, developers: "Studio " + id, display});
    });
    const render = panel(api, {});
    const saved = {db_id: "db", game_id: "42", title: "Game"};
    await render({saved, active: false});
    assert.equal(calls.length, 0);
    const tree = await render({saved, active: true});
    assert.match(tree, /Studio 42/);
    assert.match(tree, /catalog.noEngine/);
    await render({saved, active: false});
    await render({saved, active: true});
    await panel(api, {})({id: "42", active: true, initial: additionalInfo(game, display)});
    assert.deepEqual(calls, ["https://api.gamenote.eu/api/games/42?include=profile,time-to-beat"]);
    const next = await panel(api, {})({saved: {...saved, game_id: "43"}, active: true});
    assert.doesNotMatch(next, /Studio 42/);
    assert.match(next, /Studio 43/);
    assert.equal(calls.length, 2);
});

test("Local setup rechecks access on focus and uses one direct IGDB multiquery", async t => {
    let stored;
    const igdb = load("services/igdbApi.ts", {"expo-secure-store": {
        getItemAsync: async () => stored, setItemAsync: async (_, value) => { stored = value; },
    }});
    const render = panel({}, igdb);
    const props = {active: true, local: true, saved: {db_id: "row", game_id: "igdb-42"}};
    const requests = [];
    t.mock.method(global, "fetch", async (url, init) => {
        requests.push(url);
        if (url.includes("twitch.tv")) return Response.json({access_token: crypto.randomUUID(), expires_in: 3600});
        assert.match(init.body, /game_time_to_beats.*[\s\S]*where game_id = 42/);
        return Response.json([{name: "duration", result: [{game_id: 42, hastily: 5400}]},
            {name: "profile", result: [{id: 42, game_engines: [{name: "Test Engine"}]}]}]);
    });
    assert.match(await render(props), /catalog.credentials/);
    assert.equal(requests.length, 0);
    await render(props, false);
    await igdb.saveIgdbCredentials(crypto.randomUUID(), crypto.randomUUID());
    assert.match(await render(props), /Test Engine/);
    assert.deepEqual(requests, ["https://id.twitch.tv/oauth2/token", "https://api.igdb.com/v4/multiquery"]);
});

test("Numeric legacy IDs never expose mismatched catalog data", async () => {
    const saved = {db_id: "db", game_id: "42", title: "Game", releaseDate: "2020-01-02"};
    for (const local of [false, true]) {
        assert.equal(savedCatalogId({...saved, image_url: "https://media.rawg.io/media/a.jpg"}, local, true), undefined);
    }
    for (const details of [{name: "Different"}, {name: "Game", released: "2021-01-02"}]) {
        const getGameProfile = async () => additionalInfo({...details, developers: "Wrong studio"}, display);
        const tree = await panel({getGameProfile}, {})({saved, active: true});
        assert.match(tree, /catalog.empty/);
        assert.doesNotMatch(tree, /Wrong studio/);
    }
});

test("An expanded overview supplies profile and base reads without more traffic", async t => {
    const api = hosted();
    const fetch = t.mock.method(global, "fetch", async () => Response.json({game, screenshots: {results: []}, display}));
    const full = await api.getGameOverview("42", undefined, true);
    assert.deepEqual(await api.getGameProfile("42", new AbortController().signal), full.info);
    const base = await api.getGameOverview("42");
    assert.equal(base.info, undefined);
    assert.equal(base.game.id, 42);
    assert.equal(fetch.mock.callCount(), 1);
});

test("Only a bare overview 502 can fall back to separate reads", async t => {
    for (const headers of [{}, {"Retry-After": "3"}, {"X-Gamenote-Fallback": "1"}]) {
        const api = hosted();
        const fetch = t.mock.method(global, "fetch", async url => {
            if (url.includes("/overview")) return new Response(null, {status: 502, headers});
            if (url.endsWith("/screenshots")) return Response.json({results: [{image: one}]});
            return Response.json({...game, display});
        });
        const pending = api.getGameOverview("42", undefined, true);
        if (Object.keys(headers).length) {
            await assert.rejects(pending);
            assert.equal(fetch.mock.callCount(), 1);
        } else {
            const result = await pending;
            assert.equal(result.shots[0].image, one);
            assert.equal(result.info.fields.modes, "Solo");
            assert.equal(fetch.mock.callCount(), 3);
        }
        fetch.mock.restore();
    }
});

test("Partial results survive refocus, segment changes and a failed retry", async () => {
    let calls = 0;
    const render = panel({getGameProfile: async () => {
        if (++calls > 1) throw Error("offline");
        return additionalInfo(game, {...display, unavailable: ["time-to-beat"]});
    }}, {});
    const props = {active: true, id: "42"};
    await render(props);
    await render(props, false);
    await render(props);
    await render({...props, active: false});
    await render(props);
    assert.equal(calls, 1);
    const tree = await render(props, true, true);
    assert.equal(calls, 2);
    assert.match(tree, /Solo/);
    assert.match(tree, /ui.network/);
});

test("Local aliases keep the user's platform name and an empty configuration stays optional", () => {
    assert.deepEqual(platformOptions(["PS5", "PC"], ["PlayStation 5"]), {options: ["PS5", "Other"], initial: "PS5"});
    assert.deepEqual(platformOptions([], ["PC"]), {options: [], initial: undefined});
});

test("Similar games load on selection and reuse search cards in catalog order", async t => {
    const api = hosted();
    const urls = [];
    t.mock.method(global, "fetch", async url => {
        urls.push(url);
        return Response.json({results: [game, {id: 7, name: "First", metacritic: 91}, {id: 7, name: "Duplicate"},
            {id: 2, name: "Restricted", adult: true}, {id: 3, name: "Second"}]});
    });
    const render = panel(api, {}, "SimilarGames");
    const props = {active: true, id: "42", local: false};
    await render({...props, active: false});
    await render(props, false);
    assert.deepEqual(urls, []);
    const tree = JSON.parse(await render(props));
    const cards = tree.props.children.map(cell => cell.props.children);
    assert.deepEqual(cards.map(card => [card.type, card.props.item.name, card.props.owned]),
        [["card", "First", true], ["card", "Second", false]]);
    assert.equal(cards[0].props.item.metacritic, 91);
    await render({...props, active: false});
    await render(props);
    assert.deepEqual(urls, ["https://api.gamenote.eu/api/games/42/similar"]);
});

test("Similar games verify saved numeric IDs before requesting recommendations", async () => {
    const api = {getGameProfile: async () => ({name: "Different"})};
    const render = panel(api, {}, "SimilarGames");
    assert.match(await render({saved: {db_id: "db", game_id: "42", title: "Game"}, active: true}), /catalog.noSimilar/);
});

test("Mirrored games recheck recommendations after title or release date edits only", async t => {
    const saved = {db_id: "db", game_id: "42", title: "Game", releaseDate: "2020-01-02"};
    const profile = t.mock.fn(async () => ({name: "Game", released: "2020-01-02"}));
    const render = panel({}, {
        getIgdbProfile: profile,
        getIgdbSimilarGames: async () => ({results: [{id: "igdb-7", name: "Recommendation"}]}),
    }, "SimilarGames");
    const show = changes => render({active: true, local: true, mirrored: true, saved: {...saved, ...changes}});

    assert.match(await show({}), /Recommendation/);
    assert.match(await show({rating: 4}), /Recommendation/);
    assert.equal(profile.mock.callCount(), 1);
    assert.match(await show({title: "Different"}), /catalog.noSimilar/);
    assert.match(await show({}), /Recommendation/);
    assert.match(await show({releaseDate: "2021-01-02"}), /catalog.noSimilar/);
});

test("Local similar games use IGDB search mapping and filter restricted games", async t => {
    const api = load("services/igdbApi.ts", {"expo-secure-store": {
        getItemAsync: async () => JSON.stringify({clientId: "test", clientSecret: "test"}),
    }});
    const requests = [];
    t.mock.method(global, "fetch", async (url, init) => {
        requests.push(url);
        if (url.includes("twitch.tv")) return Response.json({access_token: "test", expires_in: 3600});
        assert.match(init.body, /similar_games.cover.image_id/);
        assert.match(init.body, /where id = 42;/);
        return Response.json([{id: 42, similar_games: [
            {id: 5, name: "Other", cover: {image_id: "abc"}, rating: 81.9},
            {id: 6, name: "Blocked", themes: [{name: "Erotic"}]},
        ]}]);
    });
    const {results} = await api.getIgdbSimilarGames("igdb-42", new AbortController().signal);
    assert.deepEqual(results.map(item => [item.id, item.igdb_rating]), [["igdb-5", 82]]);
    assert.match(results[0].background_image, /cover_big\/abc.jpg/);
    assert.deepEqual(requests, ["https://id.twitch.tv/oauth2/token", "https://api.igdb.com/v4/games"]);
});
