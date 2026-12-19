const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const ts = require("typescript");

function load(path, imports) {
    const source = readFileSync(join(__dirname, "..", path), "utf8");
    const {outputText} = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}});
    const module = {exports: {}};
    new Function("require", "module", "exports", outputText)(name => {
        assert.ok(name in imports, `Unexpected import: ${name}`);
        return imports[name];
    }, module, module.exports);
    return module.exports;
}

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

const patches = [];
const mod = load("context/UserGamesContext.tsx", {
    "react": react,
    "react/jsx-runtime": jsxRuntime,
    "react-native": {AppState: {addEventListener: () => ({remove: () => {}})}},
    "@/context/settings": {isCloudSourceAvailable: () => true},
    "@/context/auth": {useAuth: () => ({phase: "ready", session: {user: {id: "user-1"}}})},
    "@/context/localMode": {useLocalMode: () => ({activeSource: "cloud", document: null, storageError: null, requestMirrorRefresh: () => {}})},
    "@/services/localData": {
        addLocalGame: async () => {},
        deleteLocalGame: async () => {},
        loadLocalData: async () => {},
        updateLocalGame: async () => {},
    },
    "@/services/supabase": {supabase},
    "@/constants/PLACEHOLDER_GAMES": {PLACEHOLDER_GAMES: []},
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
            patches.push(optimistic);
            return write(new AbortController().signal);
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
    const optimistic = patches[0](games);
    assert.equal(optimistic[0].title, "Renamed");
    assert.equal(optimistic[1].title, "Other platform");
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
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].filters, [["user_id", "user-1"], ["id", "row-2"]]);
    assert.ok(!calls[0].filters.some(([column]) => column === "game_api_id"));
});

test("manual game without game_api_id can be deleted by db_id", async () => {
    reset(() => ({data: [{id: "row-manual"}], error: null}));
    await library.deleteGame("row-manual");
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].filters, [["user_id", "user-1"], ["id", "row-manual"]]);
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
    const links = Array.from({length: 1001}, (_, i) => ({id: i + 1, game_id: "g" + i, group_id: "group" + i % 40}));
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
                    return {data: links.slice(cursor, cursor + 500)};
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
    const catalog = load("services/gamesApi.ts", {"@/constants/env": {RAWG_API_KEY: "test"}});
    const controller = new AbortController();
    const urls = [];
    context.mock.method(globalThis, "fetch", async (url, options) => {
        assert.equal(options.signal, controller.signal);
        if (urls.length === 4) return new Response(null, {status: 503});
        urls.push(new URL(url));
        return Response.json({results: []});
    });
    await catalog.searchGames(" A & B #2 ", 1, controller.signal);
    await catalog.getGameDetails("42", controller.signal);
    await catalog.getGameScreenshots("42", controller.signal);
    await catalog.getGameSeries("42", controller.signal);
    await assert.rejects(catalog.searchGames("retry", 1, controller.signal), /catalogSearch/);
    assert.equal(urls.length, 4);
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
    assert.equal(calls[0].row.user_id, "user-1");
});
