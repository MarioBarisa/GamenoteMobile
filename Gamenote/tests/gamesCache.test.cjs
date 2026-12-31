const assert = require("node:assert/strict");
const {test} = require("node:test");
const load = require("./loadGameModule.cjs");

/** @type {typeof import("../services/userGameRows")} */
const rows = load("services/userGameRows.ts", {});

function fixture(context) {
    /** @type {typeof import("../services/gamesCache")} */
    const store = load("services/gamesCache.ts", {"@/services/userGameRows": rows});
    const user = "user-id";
    const events = new Map();
    const queries = [];
    let status;
    let removed = false;
    const channel = {
        on: (_, options, callback) => { events.set(options.event, {options, callback}); },
        subscribe: callback => { status = callback; },
    };
    const database = {
        from(table) {
            assert.equal(table, "games");
            return {select(columns, options) {
                assert.equal(columns, rows.USER_GAME_COLUMNS);
                assert.ok(columns.split(",").includes("catalog_id"));
                assert.ok(columns.split(",").includes("created_at"));
                assert.deepEqual(options, {count: "exact"});
                return {eq(column, id) {
                    assert.equal(column, "user_id");
                    assert.equal(id, user);
                    return {in(key, ids) {
                        assert.equal(key, "id");
                        return {abortSignal: signal => new Promise(resolve => queries.push({ids, resolve, signal}))};
                    }, order(key) {
                        assert.equal(key, "id");
                        return {range(from, to) {
                            assert.equal(to - from, 999);
                            return {abortSignal: signal => new Promise(resolve => queries.push({from, resolve, signal}))};
                        }};
                    }};
                }};
            }};
        },
        channel: (_topic, options) => {
            assert.deepEqual(options, {config: {postgres_changes_options: {wait: true}}});
            return channel;
        },
        removeChannel: async current => {
            assert.equal(current, channel);
            removed = true;
        },
    };
    const loadGames = options => store.loadGames(database, user, options);
    const tick = async () => { await Promise.resolve(); };
    const subscribe = () => {
        const cleanup = store.subscribeToGames(database, user, force => { void loadGames({force, silent: force}); });
        context.after(cleanup);
        return cleanup;
    };
    const row = (id, title = id) => ({id, game_api_id: `api-${id}`, title});
    const reply = (query, data, count = data.length) => query.resolve({data, count, error: null});
    return {store, user, events, queries, loadGames, tick, subscribe, setStatus: next => status(next), removed: () => removed, row, reply};
}

test("Games requests share one promise and expire after five minutes", async context => {
    const {store, user, queries, loadGames, tick, row, reply} = fixture(context);
    context.mock.timers.enable({apis: ["Date"], now: 0});
    const first = loadGames();
    assert.equal(loadGames({force: true}), first);
    assert.equal(store.isLoadingGames(user), true);
    await tick();
    assert.equal(queries.length, 1);
    reply(queries[0], [row("1")]);
    assert.equal(await first, true);
    assert.equal(store.isLoadingGames(user), false);

    context.mock.timers.setTime(299_999);
    assert.equal(await loadGames(), false);
    assert.equal(queries.length, 1);
    context.mock.timers.setTime(300_000);
    const expired = loadGames();
    await tick();
    assert.equal(queries.length, 2);
    reply(queries[1], [row("1")]);
    await expired;
});

test("Invalidation during a multi-page request retries and publishes only current results", async context => {
    const {store, user, queries, loadGames, tick, row, reply} = fixture(context);
    const pending = loadGames();
    await tick();
    reply(queries[0], Array.from({length: 1000}, (_, index) => row(String(index))), 1001);
    await tick();
    assert.equal(queries[1].from, 1000);
    assert.equal(store.invalidateGames(user), false);
    reply(queries[1], [], 1000);
    await tick();
    assert.equal(queries[2].from, 0);
    assert.deepEqual(store.getGamesSnapshot(user).games, []);
    reply(queries[2], [row("current")]);
    assert.equal(await pending, true);
    assert.deepEqual(store.getGamesSnapshot(user).games.map(game => game.title), ["current"]);
});

test("Realtime gates freshness and reconnects silently; unknown deletes leave an idle cache alone", async context => {
    const {store, user, queries, events, loadGames, tick, subscribe, setStatus, row, reply} = fixture(context);
    context.mock.timers.enable({apis: ["Date"], now: 0});
    subscribe();
    setStatus("SUBSCRIBED");
    const initial = loadGames();
    await tick();
    assert.equal(queries.length, 1);
    reply(queries[0], [row("1")]);
    await initial;
    assert.equal(events.get("INSERT").options.filter, "user_id=eq.user-id");
    assert.equal(events.get("UPDATE").options.filter, "user_id=eq.user-id");
    assert.ok(store.getFreshGames(user));
    assert.equal(store.getMirrorGames(user), store.getGamesSnapshot(user).games);
    context.mock.timers.setTime(5000);
    assert.equal(store.getMirrorGames(user), null);
    context.mock.timers.setTime(60_000);
    assert.equal(store.needsForegroundRefresh(user), false);
    setStatus("CHANNEL_ERROR");
    assert.equal(store.getFreshGames(user), null);
    assert.equal(store.needsForegroundRefresh(user), true);
    setStatus("SUBSCRIBED");
    const reconnect = loadGames();
    await tick();
    assert.equal(queries.length, 2);
    assert.equal(store.getGamesSnapshot(user).isLoading, false);
    reply(queries[1], [row("1")]);
    await reconnect;

    const {callback: deleted} = events.get("DELETE");
    deleted({old: {id: "other-users-game"}});
    await tick();
    assert.equal(queries.length, 2);
    deleted({old: {id: "1"}});
    const changed = loadGames();
    await tick();
    assert.equal(queries.length, 3);
    reply(queries[2], []);
    await changed;
});

test("A delete invalidates the first read before the deleted row reaches the cache", async context => {
    const {store, user, queries, events, loadGames, tick, subscribe, setStatus, row, reply} = fixture(context);
    subscribe();
    setStatus("SUBSCRIBED");
    const initial = loadGames();
    await tick();
    events.get("DELETE").callback({old: {id: "removed"}});
    reply(queries[0], [row("removed")]);
    await tick();
    assert.equal(queries.length, 2);
    assert.equal(store.getGamesSnapshot(user).hasLoaded, false);
    reply(queries[1], []);
    assert.equal(await initial, true);
    assert.deepEqual(store.getGamesSnapshot(user).games, []);
});

test("Unrelated deletes do not restart a pending library read", async context => {
    const {store, user, queries, events, loadGames, tick, subscribe, setStatus, row, reply} = fixture(context);
    subscribe();
    setStatus("SUBSCRIBED");
    const initial = loadGames();
    await tick();
    events.get("DELETE").callback({old: {id: "other-account"}});
    reply(queries[0], [row("mine")]);
    await tick();
    assert.equal(queries.length, 1);
    assert.equal(await initial, true);
    assert.deepEqual(store.getGamesSnapshot(user).games.map(game => game.db_id), ["mine"]);
});

test("The fallback read is revalidated once Postgres changes are ready", async context => {
    const {store, user, queries, loadGames, tick, subscribe, setStatus, row, reply} = fixture(context);
    context.mock.timers.enable({apis: ["setTimeout"]});
    subscribe();
    context.mock.timers.tick(600);
    const fallback = loadGames();
    await tick();
    reply(queries[0], []);
    await fallback;
    assert.equal(store.getFreshGames(user), null);

    setStatus("SUBSCRIBED");
    const revalidation = loadGames();
    await tick();
    assert.equal(queries.length, 2);
    reply(queries[1], [row("new")]);
    await revalidation;
    assert.equal(store.getFreshGames(user)[0].db_id, "new");
});

test("Foregrounding retries a failed first read even while Realtime is connected", async context => {
    const {store, user, queries, loadGames, tick, subscribe, setStatus, reply} = fixture(context);
    context.mock.method(console, "error", () => {});
    subscribe();
    setStatus("SUBSCRIBED");
    const initial = loadGames();
    assert.equal(store.needsForegroundRefresh(user), false);
    await tick();
    queries[0].resolve({data: null, count: null, error: {message: "unavailable"}});
    assert.equal(await initial, false);
    assert.equal(store.needsForegroundRefresh(user), true);

    const retry = loadGames({force: true, silent: true});
    await tick();
    reply(queries[1], []);
    assert.equal(await retry, true);
    assert.equal(store.needsForegroundRefresh(user), false);
});

test("Foregrounding retries an invalidated snapshot whose refresh failed", async context => {
    const {store, user, events, queries, loadGames, tick, subscribe, setStatus, row, reply} = fixture(context);
    context.mock.method(console, "error", () => {});
    subscribe();
    setStatus("SUBSCRIBED");
    const initial = loadGames();
    await tick();
    reply(queries[0], [row("mine")]);
    await initial;

    events.get("DELETE").callback({old: {id: "mine"}});
    const refresh = loadGames();
    await tick();
    queries[1].resolve({data: null, count: null, error: {message: "unavailable"}});
    assert.equal(await refresh, false);
    assert.equal(store.getGamesSnapshot(user).hasLoaded, true);
    assert.equal(store.needsForegroundRefresh(user), true);
});

test("Optimistic writes roll back individually and a confirmed write ignores its realtime echo", async context => {
    const {store, user, queries, events, loadGames, tick, subscribe, setStatus, row, reply} = fixture(context);
    subscribe();
    setStatus("SUBSCRIBED");
    const initial = loadGames();
    await tick();
    reply(queries[0], [row("1", "First")]);
    await initial;

    const update = title => games => games.map(game => ({...game, title}));
    let rejectWrite;
    const failed = store.writeGames(user, update("Pending"), () => new Promise((_, reject) => { rejectWrite = reject; }));
    assert.equal(store.getGamesSnapshot(user).games[0].title, "Pending");
    assert.equal(store.getMirrorGames(user), null);
    await tick();
    rejectWrite(new Error("write failed"));
    await assert.rejects(failed, /write failed/);
    assert.equal(store.getGamesSnapshot(user).games[0].title, "First");

    const confirmed = row("1", "Saved");
    const saved = store.writeGames(user, update("Saved"), async () => {
        events.get("UPDATE").callback({new: confirmed});
        return {id: "1", apply: () => [rows.supabaseRowToGame(confirmed)]};
    });
    await saved;
    events.get("UPDATE").callback({new: confirmed});
    assert.equal(store.getGamesSnapshot(user).games[0].title, "Saved");
    assert.equal(queries.length, 1);
});

test("Cleanup clears the user cache and discards an outstanding request", async context => {
    const {store, user, queries, loadGames, tick, subscribe, setStatus, removed, row, reply} = fixture(context);
    const cleanup = subscribe();
    setStatus("SUBSCRIBED");
    const pending = loadGames();
    await tick();
    cleanup();
    assert.equal(queries[0].signal.aborted, true);
    assert.equal(removed(), true);
    reply(queries[0], [row("1")]);
    assert.equal(await pending, false);
    assert.equal(store.getGamesSnapshot(user), undefined);
});

test("Cold start fetches without waiting for Realtime and displays the first page during revalidation", async context => {
    const {store, user, queries, loadGames, tick, subscribe, setStatus, row, reply} = fixture(context);
    subscribe();
    await tick();
    assert.equal(queries.length, 1);
    const pending = loadGames();
    setStatus("SUBSCRIBED");
    reply(queries[0], [row("first")]);
    await tick();
    assert.equal(queries.length, 2);
    assert.equal(store.getGamesSnapshot(user).games[0].db_id, "first");
    assert.equal(store.getGamesSnapshot(user).isLoading, false);
    assert.equal(store.getFreshGames(user), null);
    reply(queries[1], [row("first"), row("second")]);
    await pending;
    assert.equal(store.getFreshGames(user).length, 2);
});

test("Switching profiles keeps only confirmed games for the returning account and refreshes silently", async context => {
    const {store, user, queries, loadGames, tick, subscribe, setStatus, row, reply} = fixture(context);
    const leave = subscribe();
    setStatus("SUBSCRIBED");
    const initial = loadGames();
    await tick();
    reply(queries[0], [row("1", "Saved")]);
    await initial;
    const games = store.getGamesSnapshot(user).games;
    const write = store.writeGames(user, () => [], async () => ({id: "1", apply: () => []}));
    leave(true);
    await assert.rejects(write);
    assert.equal(store.getGamesSnapshot("other"), undefined);
    assert.equal(store.getGamesSnapshot(user).games, games);
    assert.equal(store.getFreshGames(user), null);
    const leaveAgain = subscribe();
    const refreshing = loadGames();
    await tick();
    assert.equal(store.getGamesSnapshot(user).isLoading, false);
    reply(queries[1], [row("1", "Saved")]);
    await refreshing;
    assert.equal(store.getGamesSnapshot(user).games, games);
    leaveAgain(true);
    store.clearPausedLibrary();
    assert.equal(store.getGamesSnapshot(user), undefined);
});

async function connectedGames(context) {
    const cache = fixture(context);
    const {user, queries, events, loadGames, tick, subscribe, setStatus, row, reply} = cache;
    subscribe();
    setStatus("SUBSCRIBED");
    const initial = loadGames();
    await tick();
    reply(queries[0], [row("1")]);
    await initial;
    const fields = Object.fromEntries(rows.USER_GAME_COLUMNS.split(",").map(key => [key, null]));
    const emit = (type, game) => events.get(type).callback({new: {...fields, user_id: user, ...game}});
    return {...cache, emit};
}

test("Deset poruka provjerava samo izmijenjeni redak, ponovno spajanje cijelu kolekciju", async context => {
    const {store, user, queries, emit, loadGames, tick, setStatus, row, reply} = await connectedGames(context);
    for (let i = 1; i <= 10; i++) {
        emit("UPDATE", row("1", "Game " + i));
    }
    await tick();
    assert.equal(queries.length, 2);
    assert.deepEqual(queries[1].ids, ["1"]);
    assert.equal(store.getMirrorGames(user), null);
    const pending = loadGames();
    reply(queries[1], [row("1", "Game 10")]);
    await pending;
    assert.equal(store.getGamesSnapshot(user).games[0].title, "Game 10");
    setStatus("CHANNEL_ERROR");
    setStatus("SUBSCRIBED");
    const refresh = loadGames();
    await tick();
    assert.equal(queries.length, 3);
    reply(queries[2], [row("1", "Server")]);
    await refresh;
    assert.equal(store.getGamesSnapshot(user).games[0].title, "Server");
});

for (const [action, type, late] of [
    ["delete", "UPDATE", false], ["edit", "UPDATE", false],
    ["delete", "UPDATE", true], ["edit", "UPDATE", true], ["delete", "INSERT", true],
]) {
    test(`${type} ${late ? "nakon" : "tijekom"} spremanja ne poništava promjenu igre (${action})`, async context => {
        const {store, user, queries, emit, loadGames, tick, row, reply} = await connectedGames(context);
        const event = () => emit(type, row("1", "Older"));
        const saved = action === "edit" ? [row("1", "Latest")] : [];
        const commit = () => saved.map(rows.supabaseRowToGame);
        await store.writeGames(user, commit, async () => {
            if (!late) event();
            return {id: "1", apply: commit};
        });
        if (late) event();
        await tick();
        assert.deepEqual(store.getGamesSnapshot(user).confirmed, commit());
        assert.equal(store.getMirrorGames(user), null);
        assert.equal(queries.length, 2);
        const pending = loadGames();
        reply(queries[1], saved);
        if (!saved.length) {
            await tick();
            reply(queries[2], saved);
        }
        await pending;
        assert.deepEqual(store.getMirrorGames(user), commit());
        emit("INSERT", row("2"));
        await tick();
        const inserted = loadGames();
        assert.deepEqual(queries.at(-1).ids, ["2"]);
        reply(queries.at(-1), [row("2")]);
        await inserted;
        assert.equal(store.getMirrorGames(user).at(-1).db_id, "2");
    });
}

test("Zakašnjeli Realtime nakon REST osvježavanja ne vraća staru igru u zrcalo", async context => {
    const {store, user, queries, emit, loadGames, tick, row, reply} = await connectedGames(context);
    const fresh = loadGames({force: true});
    await tick();
    reply(queries[1], [row("1", "Newest")]);
    await fresh;
    const confirmed = store.getMirrorGames(user);
    emit("UPDATE", row("1", "Old"));
    assert.equal(store.getGamesSnapshot(user).games, confirmed);
    assert.equal(store.getMirrorGames(user), null);
    const checking = loadGames();
    await tick();
    emit("UPDATE", row("1", "Newest"));
    reply(queries[2], [row("1", "Older")]);
    await tick();
    assert.equal(store.getGamesSnapshot(user).games, confirmed);
    reply(queries[3], [row("1", "Newest")]);
    await checking;
    assert.equal(store.getMirrorGames(user), confirmed);
});

test("Ručno osvježavanje tijekom ciljane provjere čeka cijelu kolekciju", async context => {
    const {store, user, queries, emit, loadGames, tick, row, reply} = await connectedGames(context);
    emit("UPDATE", row("1", "Changed"));
    emit("INSERT", row("2"));
    await tick();
    assert.deepEqual(queries[1].ids, ["1", "2"]);
    const refresh = loadGames({force: true});
    reply(queries[1], [row("1", "Stale"), row("2")]);
    await tick();
    assert.equal(store.getMirrorGames(user), null);
    assert.equal(store.getGamesSnapshot(user).games.length, 1);
    assert.equal(queries[2].from, 0);
    reply(queries[2], [row("1", "Latest"), row("2"), row("3")]);
    await refresh;
    assert.deepEqual(store.getMirrorGames(user).map(game => game.title), ["Latest", "2", "3"]);
});

test("Mirror cache retains reserved slot and duplicate gameplay fallback", async context => {
    const {store, user, queries, loadGames, tick, row, reply} = fixture(context);
    const images = ["https://example.test/a", "https://example.test/a", "https://example.test/b"];
    const pending = loadGames();
    await tick();
    reply(queries[0], [{...row("1"), screenshot_urls: JSON.stringify(images)}]);
    await pending;
    assert.deepEqual(store.getGamesSnapshot(user).games[0].screenshot_urls, images);
});
