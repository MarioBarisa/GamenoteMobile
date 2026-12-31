const assert = require("node:assert/strict");
const {test} = require("node:test");
const load = require("./loadGameModule.cjs");

const state = {handler: () => ({data: null, error: null})};
const calls = [];
const supabase = {
    from: table => {
        const call = {table, op: null, filters: []};
        calls.push(call);
        const builder = {
            insert: row => {
                call.op = "insert";
                call.row = row;
                return builder;
            },
            single: () => builder,
            update: row => {
                call.op = "update";
                call.row = row;
                return builder;
            },
            delete: () => {
                call.op = "delete";
                return builder;
            },
            eq: (column, value) => {
                call.filters.push([column, value]);
                return builder;
            },
            select: columns => {
                call.select = columns;
                return builder;
            },
            abortSignal: () => builder,
            then: (resolve, reject) => Promise.resolve().then(() => state.handler(call)).then(resolve, reject),
        };
        return builder;
    },
};

let library;
const react = {
    createContext: value => ({Provider: "provider", defaultValue: value}),
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useContext: () => null,
    useEffect: () => {},
    useState: initial => [typeof initial === "function" ? initial() : initial, () => {}],
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
};
const jsxRuntime = {
    Fragment: "fragment",
    jsx: (_type, props) => {
        library = props.value;
        return null;
    },
    jsxs: (_type, props) => {
        library = props.value;
        return null;
    },
};

const auth = {phase: "ready", session: {user: {id: "user-1"}}};
const patches = [];
const mod = load("context/UserGamesContext.tsx", {
    "react": react,
    "react/jsx-runtime": jsxRuntime,
    "react-native": {AppState: {addEventListener: () => ({remove: () => {}})}},
    "@/context/settings": {isCloudSourceAvailable: () => true},
    "@/context/auth": {useAuth: () => auth},
    "@/context/localMode": {useLocalMode: () => ({activeSource: "cloud", document: null, storageError: null, requestMirrorRefresh: () => {}})},
    "@/services/localData": {
        addLocalGame: async () => {},
        deleteLocalGame: async () => {},
        loadLocalData: async () => {},
        updateLocalGame: async () => {},
    },
    "@/services/supabase": {supabase},
    "@/constants/PLACEHOLDER_GAMES": {PLACEHOLDER_GAMES: [{game_id: "0"}]},
    "@/services/userGameRows": {
        USER_GAME_COLUMNS: "id,game_api_id",
        gameToSupabaseRow: game => game,
        partialGameToSupabaseRow: updates => updates,
        supabaseRowToGame: row => ({title: row.title ?? "", game_id: row.game_api_id ?? "", db_id: row.id}),
    },
    "@/services/gamesCache": {
        getGamesSnapshot: () => ({games: [], isLoading: false, error: null, hasLoaded: true}),
        loadGames: async () => false,
        needsForegroundRefresh: () => false,
        onGamesChanged: () => () => {},
        subscribeToGames: () => () => {},
        writeGames: async (_userId, optimistic, write) => {
            const patch = {optimistic};
            patches.push(patch);
            patch.commit = await write(new AbortController().signal);
        },
    },
});

mod.UserGamesProvider({children: null});
assert.ok(library, "library value not captured");

function reset(handler) {
    calls.length = 0;
    patches.length = 0;
    state.handler = handler;
}

test("update filters by row id, not game_api_id, when two rows share the same game_api_id", async () => {
    reset(call => {
        assert.equal(call.op, "update");
        return {data: [{id: "row-1", game_api_id: "api-1", title: "Renamed"}], error: null};
    });
    await library.updateGame("row-1", {title: "Renamed"});
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].filters, [["user_id", "user-1"], ["id", "row-1"]]);
    assert.ok(!calls[0].filters.some(([column]) => column === "game_api_id"));
});

test("update cache patch and commit map by db_id only", async () => {
    reset(() => ({data: [{id: "row-1", game_api_id: "api-1", title: "Renamed"}], error: null}));
    await library.updateGame("row-1", {title: "Renamed"});
    const games = [
        {db_id: "row-1", game_id: "api-1", title: "Old"},
        {db_id: "row-2", game_id: "api-1", title: "Other platform"},
    ];
    const {optimistic, commit} = patches[0];
    assert.equal(commit.id, "row-1");
    for (const apply of [optimistic, commit.apply]) {
        const updated = apply(games);
        assert.equal(updated[0].title, "Renamed");
        assert.equal(updated[1], games[1]);
    }
});

test("update throws GameNotFoundError unless exactly one row is updated", async () => {
    reset(() => ({data: [], error: null}));
    await assert.rejects(library.updateGame("row-1", {title: "X"}), mod.GameNotFoundError);
    reset(() => ({data: [{id: "row-1"}, {id: "row-2"}], error: null}));
    await assert.rejects(library.updateGame("row-1", {title: "X"}), mod.GameNotFoundError);
});

test("manual game without game_api_id can be updated by db_id", async () => {
    reset(call => {
        assert.equal(call.op, "update");
        return {data: [{id: "row-manual", game_api_id: null, title: "Manual"}], error: null};
    });
    await library.updateGame("row-manual", {title: "Manual"});
    assert.deepEqual(calls[0].filters, [["user_id", "user-1"], ["id", "row-manual"]]);
});

test("delete uses only the row id path and issues a single delete", async () => {
    reset(call => {
        assert.equal(call.op, "delete");
        return {data: [{id: "row-2"}], error: null};
    });
    await library.deleteGame("row-2");
    assert.equal(patches[0].commit.id, "row-2");
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].filters, [["user_id", "user-1"], ["id", "row-2"]]);
    assert.ok(!calls[0].filters.some(([column]) => column === "game_api_id"));
});

test("delete throws when not exactly one row is deleted", async context => {
    context.mock.method(console, "error", () => {});
    reset(() => ({data: [], error: null}));
    await assert.rejects(library.deleteGame("row-missing"), /Game not deleted/);
    reset(() => ({data: [{id: "row-1"}, {id: "row-2"}], error: null}));
    await assert.rejects(library.deleteGame("row-1"), /Game not deleted/);
    reset(() => ({data: null, error: new Error("db down")}));
    await assert.rejects(library.deleteGame("row-1"), /db down/);
});

test("Group memberships use ordered account pages, without fetching full games or continuing after abort", async () => {
    const pages = [];
    const links = Array.from({length: 1001}, (_, i) => ({user_id: "owner", id: i + 1, game_id: "g" + i, group_id: "group" + i % 40}));
    const {listMemberships} = load("services/groupsApi.ts", {"./supabase": {supabase: {
        from(table) {
            assert.equal(table, "game_groups");
            let cursor = 0;
            return {
                select(fields) { assert.equal(fields, "*"); return this; },
                eq(field, id) { assert.deepEqual([field, id], ["user_id", "owner"]); return this; },
                order(field) { assert.equal(field, "id"); return this; },
                limit(size) { assert.equal(size, 500); return this; },
                gt(field, value) { assert.equal(field, "id"); cursor = value; return this; },
                async abortSignal(signal) {
                    signal.throwIfAborted();
                    pages.push(cursor);
                    return {count: links.length - cursor, data: links.slice(cursor, cursor + 500)};
                },
            };
        },
    }}});
    const controller = new AbortController();
    assert.deepEqual(await listMemberships("owner", controller.signal), links);
    assert.deepEqual(pages, [0, 500, 1000]);
    const pending = listMemberships("owner", controller.signal);
    controller.abort();
    await assert.rejects(pending, {name: "AbortError"});
    assert.deepEqual(pages, [0, 500, 1000, 0]);
});

test("Catalog requests preserve special characters and pass through cancellation", async context => {
    const catalog = load("services/gamesApi.ts", {"@/constants/env": {GAMENOTE_API_KEY: "test"}});
    const controller = new AbortController();
    const urls = [];
    context.mock.method(globalThis, "fetch", async (url, options) => {
        assert.ok(options.signal instanceof AbortSignal);
        assert.ok(options.headers.Authorization.startsWith("Bearer "));
        assert.equal(new URL(url).searchParams.has("key"), false);
        if (urls.length === 4) return new Response(null, {status: 503});
        urls.push(new URL(url));
        return Response.json({results: []});
    });
    await catalog.searchGames(" A & B #2 ", 1, controller.signal);
    await catalog.getGameDetails("42", controller.signal);
    await assert.rejects(catalog.getGameOverview("42", controller.signal), /catalogDetails/);
    await catalog.getGameSeries("42", controller.signal);
    await assert.rejects(catalog.searchGames("retry", 1, controller.signal), /catalogSearch/);
    assert.equal(urls.length, 4);
    assert.deepEqual(urls.map(url => url.pathname), ["/api/games", "/api/games/42", "/api/games/42/overview", "/api/games/42/game-series"]);
    assert.equal(urls[0].searchParams.get("search"), "A & B #2");
});

test("Cloud columns round trip calendar values, hours and progress metadata, including explicit clears", () => {
    const rows = load("services/userGameRows.ts", {});
    for (const play_time of [0, 1, 24, 100, 1000, 10000, 10000.25]) {
        const game = {user_id: "fixture", game_id: "42", status: "playing", play_time,
            start_date: "2026-10-25T23:59:00-08:00", progress_source: "PlayStation 5", progress_unit: "trophies"};
        const row = rows.gameToSupabaseRow(game);
        assert.equal(row.currently_playing, true);
        assert.equal(row.end_date, null);
        const patch = rows.partialGameToSupabaseRow({start_date: undefined, end_date: undefined, status: "completed"});
        assert.deepEqual(patch, {start_date: null, end_date: null, currently_playing: false, status: "completed"});
        const saved = rows.supabaseRowToGame({...row, id: "db"});
        for (const key of ["start_date", "play_time", "progress_source", "progress_unit"]) assert.equal(saved[key], game[key]);
        assert.equal(rows.supabaseRowToGame({...row, ...patch}).start_date, undefined);
    }
});

test("Insert returns the generated row ID even when the catalog ID is already in use", async () => {
    reset(() => ({data: {id: "inserted", game_api_id: "42"}, error: null}));
    assert.equal(await library.addGame({game_id: "42", title: "Game"}), "inserted");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].op, "insert");
    assert.equal(patches[0].commit.id, "inserted");
    assert.equal(calls[0].row.user_id, "user-1");
});

test("Guests can refresh sample games but cannot add, update or delete records", async () => {
    const session = auth.session;
    const writes = patches.length;
    try {
        auth.phase = "guest";
        auth.session = null;
        mod.UserGamesProvider({children: null});
        await assert.rejects(library.addGame({title: "new"}), /session/);
        await assert.rejects(library.updateGame("0", {rating: 1}), /session/);
        await assert.rejects(library.deleteGame("0"), /session/);
        await library.refresh();
        assert.deepEqual(library.games, [{game_id: "0"}]);
        assert.equal(patches.length, writes);
    } finally {
        auth.phase = "ready";
        auth.session = session;
        mod.UserGamesProvider({children: null});
    }
});

test("Grupama je dostupna zadnja stranica uz limit od 250 i prekid na neusklađenom broju", async () => {
    const groups = Array.from({length: 1001}, (_, i) => ({id: String(i + 1).padStart(4, "0"), user_id: "one"}));
    let bad = false;
    const api = load("services/groupsApi.ts", {"./supabase": {supabase: {from: () => {
        let start = 0;
        return {
            select() { return this; }, eq() { return this; }, order() { return this; }, limit() { return this; },
            gt(_, id) { start = Number(id); return this; },
            async abortSignal() {
                return {data: groups.slice(start, start + 250), count: bad && start ? null : groups.length - start};
            },
        };
    }}}});
    const result = await api.listGroups("one");
    assert.equal(result.length, 1001);
    assert.equal(result.at(-1).id, "1001");
    bad = true;
    await assert.rejects(api.listGroups("one"), /incomplete/);
});

test("Sto članstava koristi jedan insert, a prazna lista nijedan", async () => {
    const writes = [];
    const api = load("services/groupsApi.ts", {"./supabase": {supabase: {from: table => ({
        insert(items) {
            assert.equal(table, "game_groups");
            writes.push(items);
            return {select: async () => ({data: items})};
        },
    })}}});
    const ids = Array.from({length: 100}, (_, i) => String(i));
    for (const list of [[], [...ids, "0"]]) await api.saveMemberships("one", "group_id", "new", list, true);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].length, 100);
    assert.deepEqual(writes[0][99], {user_id: "one", game_id: "99", group_id: "new"});
});

test("Neispravni dodaci, blokirani rezultati i nevaljane rute ne ulaze u katalog", async context => {
    const {supabaseRowToGame} = load("services/userGameRows.ts", {});
    const {catalogItem, addGameParam} = load("utils/catalog.ts", {});
    for (const raw of ["null", "{}", 1, [null, 1, {}]]) {
        const game = supabaseRowToGame({screenshot_urls: raw, series_games: raw});
        assert.deepEqual(game.series ?? [], []);
        assert.deepEqual(game.screenshot_urls ?? [], []);
    }
    const row = supabaseRowToGame({screenshot_urls: '["file:///invalid",null,"https://example.test/1.jpg"]',
        series_games: [null, {id: 42, name: "Game"}, {id: 7, name: {}}]});
    assert.deepEqual(row.screenshot_urls, ["https://example.test/1.jpg"]);
    assert.deepEqual(row.series.map(item => item.id), [42]);
    for (const raw of ["null", "{}", "[]", "false", '{"title":"X","game_id":"../"}']) {
        assert.equal(addGameParam(raw, false), null);
    }
    assert.equal(addGameParam('{"title":"X","game_id":"igdb-2"}', false), null);
    const valid = {id: 2, name: "Game", platforms: [null], short_screenshots: {}};
    assert.deepEqual(catalogItem(valid).platforms, []);
    const restricted = [{esrb_rating: {name: "Adults Only 18+"}}, {themes: [{name: "Erotic"}]}, {nsfw: true}];
    const api = load("services/gamesApi.ts", {"@/constants/env": {GAMENOTE_API_KEY: "test"}});
    context.mock.method(globalThis, "fetch", async () => Response.json({
        results: [valid, null, ...restricted.map(item => ({...valid, ...item}))],
    }));
    assert.equal((await api.searchGames("anything")).results.length, 1);
    await assert.rejects(api.getGameOverview("2"), /catalogDetails/);
    assert.deepEqual((await api.getGameSeries("2")).results.map(item => item.name), ["Game"]);
    await assert.rejects(api.getGameDetails("2", undefined, true), /catalogDetails/);
});

test("Zabranjeni detalji razlikuju se od prekida mreže", async context => {
    const api = load("services/gamesApi.ts", {"@/constants/env": {GAMENOTE_API_KEY: "test"}});
    context.mock.method(globalThis, "fetch", async () => Response.json({id: 2, name: "Game", esrb_rating: {slug: "ao"}}));
    assert.equal(await api.getGameDetails("2"), null);
    await assert.rejects(api.getGameDetails("2", undefined, true), /catalogRestricted/);
});

test("Realtime za grupe ignorira tuđa brisanja i spaja promjene vlastitih redaka", context => {
    context.mock.timers.enable({apis: ["setTimeout"]});
    const listeners = new Map();
    const channel = {
        on: (_, options, callback) => {
            if (options.event !== "DELETE") assert.equal(options.filter, "user_id=eq.me");
            listeners.set(options.table + "." + options.event, callback);
        },
        subscribe: callback => { connected = callback; },
    };
    let connected;
    const api = load("services/groupsApi.ts", {"./supabase": {supabase: {
        channel: (_, options) => {
            assert.equal(options?.config.postgres_changes_options.wait, true);
            return channel;
        },
        removeChannel: value => assert.equal(value, channel),
    }}});
    let refreshes = 0;
    const known = {groups: ["g"], game_groups: ["link"]};
    const stop = api.watchGroups("me", () => refreshes++, (table, id) => known[table].includes(id));
    const remove = (table, id, user_id) => listeners.get(table + ".DELETE")({old: {id, user_id}});
    context.mock.timers.tick(500);
    assert.equal(refreshes, 0);
    connected("SUBSCRIBED");
    context.mock.timers.tick(250);
    assert.equal(refreshes, 1);
    remove("groups", "other");
    remove("groups", "g", "another");
    remove("game_groups", "g");
    remove("groups", "link");
    context.mock.timers.tick(250);
    assert.equal(refreshes, 1);
    remove("groups", "g");
    context.mock.timers.tick(250);
    assert.equal(refreshes, 2);
    known.game_groups.push("new");
    remove("game_groups", "link");
    context.mock.timers.tick(200);
    remove("game_groups", "new");
    context.mock.timers.tick(200);
    assert.equal(refreshes, 2);
    context.mock.timers.tick(50);
    assert.equal(refreshes, 3);
    remove("groups", "g");
    stop();
    connected("SUBSCRIBED");
    remove("game_groups", "link");
    context.mock.timers.tick(500);
    assert.equal(refreshes, 3);
});

test("Pregled i dodavanje dijele uspješne detalje, otkazivanje je odvojeno", async context => {
    context.mock.timers.enable({apis: ["Date"], now: 0});
    const api = load("services/gamesApi.ts", {"@/constants/env": {GAMENOTE_API_KEY: "test"}});
    const calls = [];
    context.mock.method(globalThis, "fetch", (_, {signal}) => {
        const {promise, resolve} = Promise.withResolvers();
        calls.push({signal, resolve});
        return promise;
    });
    const preview = new AbortController();
    const first = api.getGameDetails("42", preview.signal, true);
    const second = api.getGameDetails("42", new AbortController().signal, true);
    preview.abort();
    await assert.rejects(first, {name: "AbortError"});
    assert.equal(calls.length, 1);
    assert.equal(calls[0].signal.aborted, false);
    calls[0].resolve(Response.json({id: 42, name: "Game"}));
    assert.equal((await second).name, "Game");
    assert.equal((await api.getGameDetails("42")).name, "Game");
    assert.equal(calls.length, 1);

    context.mock.timers.setTime(16000);
    const last = new AbortController();
    const retry = api.getGameDetails("42", last.signal);
    last.abort();
    assert.equal(await retry, null);
    assert.equal(calls[1].signal.aborted, true);
    const blocked = api.getGameDetails("42", undefined, true);
    calls[2].resolve(Response.json({id: 42, name: "Blocked", nsfw: true}));
    await assert.rejects(blocked, /catalogRestricted/);
    const fresh = api.getGameDetails("42");
    calls[3].resolve(Response.json({id: 42, name: "Updated"}));
    assert.equal((await fresh).name, "Updated");
});

test("Pred učitavanjem kataloga čeka se prvi fokus, povratak zadržava detalje", () => {
    let focused = false;
    let opened = false;
    const {default: Screen} = load("app/catalog.tsx", {
        "expo-router": {useIsFocused: () => focused},
        "react": {useState: () => [opened, value => { opened = value; }]},
        "react/jsx-runtime": {jsx: type => type},
        "./(tabs)/search/rawg-details": {__esModule: true, default: "details"},
    });
    assert.equal(Screen(), null);
    focused = true;
    assert.equal(Screen(), "details");
    focused = false;
    assert.equal(Screen(), "details");
});
