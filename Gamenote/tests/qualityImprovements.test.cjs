const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const ts = require("typescript");

function load(path, imports = {}) {
    const source = readFileSync(join(__dirname, "..", path), "utf8");
    const {outputText} = ts.transpileModule(source, {compilerOptions: {
        module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
    }});
    const module = {exports: {}};
    new Function("require", "module", "exports", outputText)(name => {
        assert.ok(name in imports, `Unexpected import: ${name}`);
        return imports[name];
    }, module, module.exports);
    return module.exports;
}

function findNode(node, matches) {
    if (!node || typeof node !== "object") return undefined;
    if (Array.isArray(node)) return node.map(child => findNode(child, matches)).find(Boolean);
    if (matches(node)) return node;
    return findNode(node.props?.children, matches);
}

const status = load("common/StatusCommons.tsx", {});
const progress = load("common/ProgressSources.tsx", {});
const forms = load("utils/gameForm.ts", {
    "@/common/StatusCommons": status,
    "@/common/ProgressSources": progress,
});
const platforms = load("utils/platforms.ts", {"@/common/ProgressSources": progress});
const library = load("utils/gameLibrary.ts", {});
const rows = load("services/userGameRows.ts", {});
const recent = load("hooks/useRecentSearches.ts", {
    react: {},
    "@react-native-async-storage/async-storage": {},
});
const totp = load("utils/totpCode.ts", {});
const format = load("utils/format.ts", {"@/common/StatusCommons": status});
const recap = load("services/recap/model.ts", {});
const recapOwner = load("services/recap/owner.ts", {});
const placeholders = load("constants/PLACEHOLDER_GAMES.ts", {});

const dateState = (start_date, end_date, startOrigin = "empty", endOrigin = "empty") => ({
    start_date, end_date, startOrigin, endOrigin,
});
const game = (title, values = {}) => ({
    title, game_id: title, metacriticScore: 0, releaseDate: "", webPage: "", about: "", ...values,
});

test("New-game date matrix and waiting transitions follow the shared status rules", () => {
    const today = status.localISODate();
    for (const name of ["playing", "paused", "completed", "dropped"]) {
        const result = status.datesForStatus(undefined, name, dateState(undefined, undefined), true);
        assert.equal(result.start_date, today, name);
        assert.equal(result.end_date, name === "completed" || name === "dropped" ? today : undefined, name);
    }
    for (const name of ["wishlist", "backlog"]) {
        const result = status.datesForStatus(undefined, name, dateState(undefined, undefined), true);
        assert.equal(result.start_date, undefined);
        assert.equal(result.end_date, undefined);
    }
    for (const previous of ["wishlist", "backlog"]) {
        assert.equal(status.datesForStatus(previous, "playing", dateState(undefined, undefined)).start_date, today);
        for (const next of ["paused", "completed", "dropped"]) {
            const result = status.datesForStatus(previous, next, dateState(undefined, undefined));
            assert.equal(result.start_date, undefined);
            assert.equal(result.end_date, next === "paused" ? undefined : today);
        }
        assert.equal(status.datesForStatus(previous, previous === "wishlist" ? "backlog" : "wishlist", dateState(undefined, undefined)).start_date, undefined);
    }
});

test("Saved, manual and automatic date origins survive repeated status changes", () => {
    const today = status.localISODate();
    let current = status.datesForStatus(undefined, "playing", dateState(undefined, undefined), true);
    current = status.datesForStatus("playing", "completed", current);
    current = status.datesForStatus("completed", "wishlist", current);
    assert.equal(current.start_date, undefined);
    assert.equal(current.end_date, today);
    current = status.datesForStatus("wishlist", "playing", current);
    assert.equal(current.start_date, today);
    assert.equal(current.end_date, today);

    const saved = dateState("2020-01-01", "2020-01-02", "saved", "saved");
    assert.deepEqual(status.datesForStatus("completed", "playing", saved), saved);
    const manual = dateState("2024-01-01", undefined, "manual", "empty");
    assert.equal(status.datesForStatus("playing", "backlog", manual).start_date, "2024-01-01");
    const removed = dateState(undefined, undefined, "manual", "empty");
    assert.equal(status.datesForStatus("wishlist", "playing", removed).start_date, undefined);
    assert.equal(status.endsBeforeStart("2024-01-01", "2024-01-01"), false);
    assert.equal(status.endsBeforeStart("2024-01-02", "2024-01-01"), true);
    assert.equal(status.endsBeforeStart(undefined, "2024-01-01"), false);
});

test("Calendar date parsing preserves date-only and ISO calendar days", () => {
    assert.equal(status.calendarDate("2026-01-02"), "2026-01-02");
    assert.equal(status.calendarDate("2026-01-02T23:30:00.000Z"), "2026-01-02");
    assert.equal(status.calendarDate("not-a-date"), undefined);
    assert.equal(status.gameDate(undefined), undefined);
    assert.equal(status.localISODate(status.gameDate("2026-01-02T00:00:00.000Z")), "2026-01-02");
});

test("Local calendar dates stay correct across timezones and DST", () => {
    const previous = process.env.TZ;
    const cases = [
        ["UTC", "2026-01-02T00:30:00Z", "2026-01-02"],
        ["Europe/Zagreb", "2026-01-02T00:30:00Z", "2026-01-02"],
        ["America/Los_Angeles", "2026-01-02T00:30:00Z", "2026-01-01"],
        ["Europe/Zagreb", "2026-07-02T03:30:00Z", "2026-07-02"],
        ["America/Los_Angeles", "2026-07-02T03:30:00Z", "2026-07-01"],
        ["Europe/Zagreb", "2026-03-29T01:30:00Z", "2026-03-29"],
        ["America/Los_Angeles", "2026-11-01T08:30:00Z", "2026-11-01"],
    ];
    try {
        for (const [zone, instant, expected] of cases) {
            process.env.TZ = zone;
            assert.equal(status.localISODate(new Date(instant)), expected, `${zone} ${instant}`);
            assert.equal(status.localISODate(status.gameDate("2026-01-02")), "2026-01-02", zone);
        }
    } finally {
        if (previous === undefined) delete process.env.TZ;
        else process.env.TZ = previous;
    }
});

test("Library normalization, counters and stable sorting handle missing values", () => {
    const games = [
        game("Pokémon", {db_id: "1", platform: "PC", rating: 5, play_time: 0, created_at: "2026-01-01"}),
        game("Assassin's Creed", {db_id: "2", platform: "PC", rating: 4, play_time: 10, created_at: "2026-02-01"}),
        game("Spider-Man", {db_id: "3", platform: "PS5", rating: undefined, play_time: undefined, created_at: undefined}),
        game("pokémon", {db_id: "4", platform: "PC", rating: null, play_time: null, created_at: "2026-01-01"}),
    ];
    assert.equal(library.normalizeGameTitle("  Assassins   Creed "), "assassins creed");
    assert.equal(library.gameMatchesTitle(games[0], "pokemon"), true);
    assert.equal(library.gameMatchesTitle(games[1], "assassins creed"), true);
    assert.equal(library.gameMatchesTitle(games[2], "spider man"), true);
    assert.deepEqual(library.libraryCounts(games, "PC"), {
        top_rated: 1, high_rated: 2, completed: 0, playing: 0, paused: 0, dropped: 0, backlog: 0, wishlist: 0,
    });
    assert.deepEqual(library.filterLibrary(games, "PC", "high_rated").map(item => item.db_id), ["1", "2"]);
    const rated = library.sortGames(games, "rating_asc", "en");
    assert.deepEqual(rated.slice(-2).map(item => item.db_id).sort(), ["3", "4"]);
    const recentFirst = library.sortGames(games, "recent", "en");
    assert.equal(recentFirst.at(-1).db_id, "3");
    const oldest = library.sortGames(games, "oldest", "en");
    assert.equal(oldest.at(-1).db_id, "3");
    const indexed = library.groupGamesByCatalog([games[0], games[1], game("Manual", {game_id: "local-1"})], "local");
    assert.equal(indexed.get("Pokémon").length, 1);
    assert.equal(indexed.has("local-1"), false);
    const first = game("First", {db_id: "db-1", game_id: "shared"});
    const second = game("Second", {db_id: "db-2", game_id: "shared"});
    const byId = library.indexGamesById([first, second]);
    assert.equal(byId.get("db-1"), first);
    assert.equal(byId.get("db-2"), second);
    assert.equal(byId.has("shared"), false);
    assert.equal(library.indexGamesById([first]).get("shared"), first);
});

test("Zero and invalid ratings remain unrated in filters and sorting", () => {
    const games = [
        game("Zero", {db_id: "zero", rating: 0}),
        game("Rated", {db_id: "rated", rating: 2}),
        game("Empty", {db_id: "empty", rating: null}),
        game("Invalid", {db_id: "invalid", rating: 6}),
    ];
    assert.equal(library.validRating(0), false);
    assert.deepEqual(library.filterLibrary(games, null, "high_rated"), []);
    assert.deepEqual(library.sortGames(games, "rating_desc", "en").slice(0, 1).map(item => item.db_id), ["rated"]);
    assert.deepEqual(library.sortGames(games, "rating_desc", "en").slice(1).map(item => item.db_id).sort(), ["empty", "invalid", "zero"]);
});

test("Generated libraries preserve input across every filter and sort size", () => {
    const statuses = ["completed", "playing", "paused", "dropped", "backlog", "wishlist"];
    const games = Array.from({length: 1000}, (_, index) => game(`Game ${index}`, {
        db_id: `db-${index}`,
        platform: index % 2 ? "PC" : "PlayStation 5",
        rating: index % 6,
        play_time: index % 25,
        status: statuses[index % statuses.length],
        created_at: new Date(2026, 0, 1 + index % 28).toISOString(),
    }));
    for (const size of [0, 1, 10, 100, 1000]) {
        const subset = games.slice(0, size);
        const snapshot = [...subset];
        for (const status of statuses) {
            const filtered = library.filterLibrary(subset, "PC", status);
            assert.equal(filtered.length, library.libraryCounts(subset, "PC")[status]);
            assert.ok(filtered.every(item => item.platform === "PC" && item.status === status));
        }
        for (const option of library.SORT_OPTIONS) {
            const sorted = library.sortGames(subset, option, "en");
            assert.equal(sorted.length, size);
            assert.deepEqual(subset, snapshot);
        }
    }
    assert.equal(library.groupGamesByCatalog(games, "cloud").size, 1000);
    assert.equal(library.indexGamesById(games).size, 2000);
});

test("Numeric validation and quick amounts never coerce invalid input to zero", () => {
    assert.equal(forms.validationLabel("Title", "addGame.requiredField", key => key), "Title, addGame.requiredField");
    assert.equal(forms.validationLabel("Title", undefined, key => key), "Title");
    assert.equal(forms.sameValue({a: 1, b: 2}, {b: 2, a: 1}), true);
    assert.equal(forms.sameValue({a: undefined, b: 2}, {b: 2}), true);
    assert.equal(forms.sameValue({a: 1}, {a: 2}), false);
    assert.equal(forms.sameIds(["a", "b"], ["b", "a"]), true);
    assert.equal(forms.sameIds(["a"], ["a", "b"]), false);
    assert.equal(forms.numericInputValue("1,5"), 1.5);
    assert.equal(forms.numericInputValue("1.5", true), undefined);
    assert.equal(forms.numericInputValue("abc"), undefined);
    assert.equal(forms.numericInputValue("-1"), undefined);
    assert.equal(forms.incrementedInput("", 1), 1);
    assert.equal(forms.incrementedInput("abc", 1), null);
    assert.equal(forms.quickProgressInput("", "100", 5), 5);
    assert.equal(forms.quickProgressInput("99", "100", 5), 100);
    assert.equal(forms.quickProgressInput("99", "100", "100%"), 100);
    assert.equal(forms.quickProgressInput("", "", "100%"), null);
    assert.equal(forms.quickProgressInput("101", "100", 1), null);
    assert.equal(forms.quickProgressInput("abc", "100", 1), null);
    assert.ok(forms.validateGameForm({progress_mode: "achievements_steam", progress_total: undefined}, {manual: false, platformRequired: false, local: false}).progress);
    assert.ok(forms.validateGameForm({progress_mode: "achievements_steam", progress_value: 101, progress_total: 100}, {manual: false, platformRequired: false, local: false}).progress);
    assert.equal(forms.validateGameForm({progress_mode: "achievements_steam", progress_value: 100, progress_total: 100}, {manual: false, platformRequired: false, local: false}).progress, undefined);
});

test("Platform aliases stay distinct and progress source and unit follow the platform", () => {
    assert.equal(platforms.canonicalPlatform("PS4"), "PlayStation 4");
    assert.equal(platforms.canonicalPlatform("PS5"), "PlayStation 5");
    assert.notEqual(platforms.canonicalPlatform("PS4"), platforms.canonicalPlatform("PS5"));
    assert.deepEqual(platforms.orderedPlatforms(["PC", "PlayStation 5", "Custom"], ["PS5", "PC"]), ["PlayStation 5", "PC", "Custom"]);
    const mode = platforms.progressModeForPlatform("PlayStation 5");
    assert.equal(mode, "trophies_psn");
    assert.equal(platforms.progressUnitForMode(mode), "trophies");
    assert.equal(platforms.progressSourceForMode("PlayStation 5", mode), "PlayStation 5");
    assert.equal(platforms.progressModeForPlatform("Custom"), "completion_standard");
});

test("Supabase mappers preserve calendar days and send only explicit partial fields", () => {
    const payload = rows.partialGameToSupabaseRow({
        status: "playing", start_date: undefined, end_date: "2026-01-02T23:30:00.000Z",
        progress_source: "PC", progress_unit: "achv",
    });
    assert.equal(payload.currently_playing, true);
    assert.equal(payload.start_date, null);
    assert.equal(payload.end_date, "2026-01-02");
    assert.equal(payload.progress_source, "PC");
    assert.equal(payload.progress_unit, "achv");
    assert.equal("title" in payload, false);
    const mapped = rows.supabaseRowToGame({id: "row", game_api_id: "cat", start_date: "2026-01-02T23:30:00.000Z", progress_source: "PC"});
    assert.equal(mapped.start_date, "2026-01-02");
    assert.equal(mapped.progress_source, "PC");
});

test("Recent searches are normalized, deduplicated, limited and isolated data is parseable", () => {
    assert.deepEqual(recent.addRecentQuery(["One", "Two"], " one "), ["one", "Two"]);
    assert.deepEqual(recent.addRecentQuery(["1", "2", "3", "4", "5"], "6"), ["6", "1", "2", "3", "4"]);
    assert.deepEqual(recent.addRecentQuery(["One"], "   "), ["One"]);
    assert.deepEqual(recent.readQueries("not json"), []);
    assert.deepEqual(recent.readQueries(JSON.stringify(["a", 2, "b"])), ["a", "b"]);
    const pending = [
        current => recent.addRecentQuery(current, "Three"),
        current => current.filter(item => item !== "One"),
    ];
    assert.deepEqual(recent.replayQueries(JSON.stringify(["One", "Two"]), pending), ["Three", "Two"]);
    assert.deepEqual(recent.replayQueries(JSON.stringify(["One", "Two"]), [() => []]), []);
});

test("Quick status locks repeated presses and sends only valid changed fields", async () => {
    const calls = [];
    const alerts = [];
    let release;
    const {useGameStatus} = load("hooks/useGameStatus.ts", {
        react: {useRef: value => ({current: value}), useState: value => [value, () => {}]},
        "react-native": {Alert: {alert: (...args) => alerts.push(args)}},
        "expo-router": {useRouter: () => ({push() {}})},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "expo-haptics": {notificationAsync: () => Promise.resolve(), NotificationFeedbackType: {Success: "success"}},
        "@/common/StatusCommons": status,
        "@/hooks/useUserGames": {useUserGames: () => ({updateGame: async (...args) => {
            calls.push(args);
            await new Promise(resolve => { release = resolve; });
        }})},
    });
    const quick = useGameStatus(game("Quick", {db_id: "db", game_id: "catalog", status: "wishlist"}));
    const first = quick.changeStatus("playing");
    const repeated = quick.changeStatus("completed");
    assert.equal(calls.length, 1);
    release();
    await Promise.all([first, repeated]);
    assert.equal(calls[0][0], "db");
    assert.deepEqual(calls[0][1], {status: "playing", start_date: status.localISODate()});

    const invalid = useGameStatus(game("Invalid", {
        db_id: "invalid", status: "playing", start_date: "2026-02-02", end_date: "2026-01-01",
    }));
    await invalid.changeStatus("completed");
    assert.equal(calls.length, 1);
    assert.equal(alerts.length, 1);
});

test("TOTP normalization preserves leading zeros and normalizes before truncating", () => {
    assert.equal(totp.normalizeTotpCode(" 123-456 "), "123456");
    assert.equal(totp.normalizeTotpCode("123 456"), "123456");
    assert.equal(totp.normalizeTotpCode("0012345"), "001234");
    assert.equal(totp.normalizeTotpCode("12a34"), "1234");
});

test("Playtime formatting stays in hours with localized numbers", () => {
    assert.equal(format.formatPlaytime(10000, "en"), "10,000 h");
    assert.equal(format.formatPlaytime(10000, "hr"), "10.000 h");
    assert.equal(format.formatPlaytime(1.25, "en"), "1.25 h");
});

test("Library route filters accept only single supported values", () => {
    assert.equal(library.parseLibraryFilter("completed"), "completed");
    assert.equal(library.parseLibraryFilter("all"), null);
    assert.equal(library.parseLibraryFilter("unknown"), undefined);
    assert.equal(library.parseLibraryFilter(["completed"]), undefined);
    assert.equal(library.parseLibraryFilter(undefined), undefined);
});

test("Primary record IDs survive catalog alias collisions", () => {
    const primary = game("Primary", {db_id: "a", game_id: "primary-catalog"});
    const other = game("Other", {db_id: "b", game_id: "a"});
    const indexed = library.indexGamesById([primary, other]);
    assert.equal(indexed.get("a"), primary);
    assert.equal(indexed.get("b"), other);
    assert.equal(indexed.get("primary-catalog"), primary);
});

test("Details selection distinguishes persisted records from demo placeholders", () => {
    const first = game("First", {game_id: "0"});
    const selected = game("Selected", {game_id: "1"});
    assert.equal(library.selectDetailsGame([first, selected], selected, true), selected);
    const updated = {...selected, db_id: "synthetic"};
    assert.equal(library.selectDetailsGame([first, updated], selected, true), updated);
    const persisted = game("Persisted", {db_id: "db", game_id: "catalog"});
    assert.equal(library.selectDetailsGame([], persisted, true), null);
    assert.equal(library.selectDetailsGame([], persisted, false), persisted);
});

test("Catalog platform payloads are validated before display or add mapping", () => {
    assert.deepEqual(platforms.catalogPlatformNames([
        {platform: {name: "PC"}}, {name: "PlayStation 5"}, null, {}, {platform: null}, {name: " "},
    ]), ["PC", "PlayStation 5"]);
    assert.deepEqual(platforms.catalogPlatformNames({}), []);
    assert.deepEqual(platforms.catalogPlatformNames(undefined), []);
});

test("Supabase rows retain their legacy mirror representation for upgrades", () => {
    const mapped = rows.supabaseRowToGame({
        id: "row", start_date: "2026-01-02T23:30:00.000Z", progress_source: "PC", progress_unit: "achv",
    });
    const legacy = rows.legacySupabaseGame(mapped);
    assert.equal(mapped.start_date, "2026-01-02");
    assert.equal(legacy.start_date, "2026-01-02T23:30:00.000Z");
    assert.equal("progress_source" in legacy, false);
    assert.equal("progress_unit" in legacy, false);
});

test("Unsupported cloud recap stories are ignored instead of requesting removed translations", () => {
    const story = (kind, id) => ({kind, id, title: id, image: null, date: "2026-01-01"});
    const stories = recap.recapSurprises([story("journey", "old"), story("gem", "new")]);
    assert.deepEqual(stories.map(item => item.kind), ["gem"]);
});

test("Recap owner is reused for the same generation and rotated only on replacement", () => {
    const saved = JSON.stringify({revision: 1, id: "owner-a"});
    assert.deepEqual(recapOwner.resolveLocalOwner(saved, 1, () => "new"), {
        owner: {revision: 1, id: "owner-a"}, persist: false,
    });
    assert.deepEqual(recapOwner.resolveLocalOwner(saved, 2, () => "new"), {
        owner: {revision: 2, id: "new"}, persist: true,
    });
    assert.deepEqual(recapOwner.resolveLocalOwner("legacy-owner", 0, () => "new"), {
        owner: {revision: 0, id: "legacy-owner"}, persist: false,
    });
});

test("Recap owner resolves only after durable storage", async () => {
    const writes = [];
    let finishWrite;
    const storage = {
        getItem: async () => null,
        setItem: (key, value) => {
            writes.push({key, value});
            return new Promise(resolve => { finishWrite = resolve; });
        },
    };
    let settled = false;
    const pending = recapOwner.loadDurableLocalOwner(storage, "owner-key", 1, () => "new").then(owner => {
        settled = true;
        return owner;
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    assert.deepEqual(writes, [{key: "owner-key", value: JSON.stringify({revision: 1, id: "new"})}]);
    assert.equal(typeof finishWrite, "function");
    finishWrite();
    assert.deepEqual(await pending, {revision: 1, id: "new"});
    await assert.rejects(recapOwner.loadDurableLocalOwner({
        getItem: async () => null,
        setItem: async () => { throw new Error("write failed"); },
    }, "owner-key", 2, () => "new"), /write failed/);
    await assert.rejects(recapOwner.loadDurableLocalOwner({
        getItem: async () => { throw new Error("read failed"); },
        setItem: async () => {},
    }, "owner-key", 2, () => "new"), /read failed/);
});

test("Demo release dates remain readable with calendar formatting", () => {
    for (const item of placeholders.PLACEHOLDER_GAMES) {
        assert.ok(format.formatCalendarDate(item.releaseDate, "en").includes(item.releaseDate.slice(0, 4)), item.title);
    }
});

function mountRecentHook(storage, initialOwner = "owner") {
    const hooks = [];
    let index = 0;
    let owner = initialOwner;
    const sameDeps = (slot, deps) => slot?.deps && deps.every((value, i) => Object.is(value, slot.deps[i]));
    const {useRecentSearches} = load("hooks/useRecentSearches.ts", {
        react: {
            useState: initial => {
                const i = index++;
                const slot = hooks[i] ??= {value: typeof initial === "function" ? initial() : initial};
                return [slot.value, update => { slot.value = typeof update === "function" ? update(slot.value) : update; }];
            },
            useRef: initial => {
                const i = index++;
                return hooks[i] ??= {current: initial};
            },
            useCallback: (callback, deps) => {
                const i = index++;
                if (sameDeps(hooks[i], deps)) return hooks[i].value;
                hooks[i] = {deps, value: callback};
                return callback;
            },
            useEffect: (effect, deps) => {
                const i = index++;
                if (sameDeps(hooks[i], deps)) return;
                hooks[i]?.cleanup?.();
                hooks[i] = {deps, cleanup: effect()};
            },
        },
        "@react-native-async-storage/async-storage": {__esModule: true, default: storage},
    });
    return {
        render(nextOwner = owner) {
            owner = nextOwner;
            index = 0;
            return useRecentSearches(owner);
        },
        unmount() {
            for (const slot of hooks) slot?.cleanup?.();
        },
    };
}

async function waitForLength(items, count) {
    for (let attempt = 0; attempt < 50 && items.length < count; attempt++) {
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(items.length, count);
}

test("Recent searches merge early changes only after hydration and retry failed reads", async () => {
    const reads = [];
    const writes = [];
    const storage = {
        getItem: key => new Promise((resolve, reject) => reads.push({key, resolve, reject})),
        setItem: async (key, value) => { writes.push({key, value}); },
        removeItem: async key => { writes.push({key, value: null}); },
    };
    const mounted = mountRecentHook(storage);
    const initial = mounted.render();
    initial.save("Doom");
    await waitForLength(reads, 1);
    assert.equal(writes.length, 0);
    reads[0].reject(new Error("offline"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes.length, 0);
    mounted.render().save("Halo");
    await waitForLength(reads, 2);
    assert.equal(writes.length, 0);
    reads[1].resolve(JSON.stringify(["Zelda", "Halo"]));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes.length, 1);
    assert.deepEqual(JSON.parse(writes[0].value), ["Halo", "Doom", "Zelda"]);
    assert.deepEqual(mounted.render().items, ["Halo", "Doom", "Zelda"]);
});

test("Recent searches finish pending owner writes after unmount without partial history", async () => {
    const reads = [];
    const writes = [];
    const storage = {
        getItem: key => new Promise(resolve => reads.push({key, resolve})),
        setItem: async (key, value) => { writes.push({key, value}); },
        removeItem: async () => {},
    };
    const mounted = mountRecentHook(storage, "old-owner");
    mounted.render().save("Doom");
    mounted.unmount();
    assert.equal(writes.length, 0);
    await waitForLength(reads, 1);
    reads[0].resolve(JSON.stringify(["Zelda", "Halo"]));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes.length, 1);
    assert.equal(writes[0].key, "gamenote.recentSearches.old-owner");
    assert.deepEqual(JSON.parse(writes[0].value), ["Doom", "Zelda", "Halo"]);
});

test("Recent searches preserve optimistic changes across an A-B-A owner change", async () => {
    const reads = [];
    const writes = [];
    const storage = {
        getItem: key => new Promise(resolve => reads.push({key, resolve})),
        setItem: async (key, value) => { writes.push({key, value}); },
        removeItem: async () => {},
    };
    const mounted = mountRecentHook(storage, "A");
    mounted.render();
    mounted.render("B");
    mounted.render("A");
    mounted.render().save("Doom");
    assert.equal(writes.length, 0);
    await waitForLength(reads, 2);
    reads[0].resolve(JSON.stringify(["Zelda"]));
    reads[1].resolve(null);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(mounted.render().items, ["Doom", "Zelda"]);
    assert.deepEqual(JSON.parse(writes[0].value), ["Doom", "Zelda"]);
});

test("Recent searches hydrate after earlier owner writes finish", async () => {
    const reads = [];
    const writes = [];
    const storage = {
        getItem: key => new Promise(resolve => reads.push({key, resolve})),
        setItem: (key, value) => new Promise(resolve => writes.push({key, value, resolve})),
        removeItem: async () => {},
    };
    const mounted = mountRecentHook(storage, "A");
    mounted.render();
    await waitForLength(reads, 1);
    reads[0].resolve(JSON.stringify(["Zelda"]));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(mounted.render().items, ["Zelda"]);
    mounted.render().save("Doom");
    mounted.render().save("Halo");
    await waitForLength(writes, 1);
    mounted.render("B");
    mounted.render("A");
    mounted.render().save("Quake");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads.length, 1);
    writes[0].resolve();
    await waitForLength(writes, 2);
    assert.equal(reads.length, 1);
    writes[1].resolve();
    await waitForLength(reads, 3);
    const readB = reads.find(read => read.key === "gamenote.recentSearches.B");
    const readA = reads.find((read, index) => index > 0 && read.key === "gamenote.recentSearches.A");
    readB.resolve(null);
    readA.resolve(JSON.stringify(["Halo", "Doom", "Zelda"]));
    await waitForLength(writes, 3);
    assert.deepEqual(JSON.parse(writes[2].value), ["Quake", "Halo", "Doom", "Zelda"]);
    assert.deepEqual(mounted.render().items, ["Quake", "Halo", "Doom", "Zelda"]);
    writes[2].resolve();
});

function mountGroups(api) {
    const hooks = [];
    const requestMirrorRefresh = () => {};
    let index = 0;
    const sameDeps = (slot, deps) => slot?.deps && deps.every((value, i) => Object.is(value, slot.deps[i]));
    const {GroupsProvider} = load("context/GroupsContext.tsx", {
        react: {
            createContext: () => ({Provider: "groups-provider"}),
            useState: initial => {
                const i = index++;
                const slot = hooks[i] ??= {value: typeof initial === "function" ? initial() : initial};
                return [slot.value, update => { slot.value = typeof update === "function" ? update(slot.value) : update; }];
            },
            useRef: initial => {
                const i = index++;
                return hooks[i] ??= {current: initial};
            },
            useCallback: (callback, deps) => {
                const i = index++;
                if (sameDeps(hooks[i], deps)) return hooks[i].value;
                hooks[i] = {deps, value: callback};
                return callback;
            },
            useMemo: (factory, deps) => {
                const i = index++;
                if (sameDeps(hooks[i], deps)) return hooks[i].value;
                const value = factory();
                hooks[i] = {deps, value};
                return value;
            },
            useEffect: (effect, deps) => {
                const i = index++;
                if (sameDeps(hooks[i], deps)) return;
                hooks[i]?.cleanup?.();
                hooks[i] = {deps, cleanup: effect()};
            },
        },
        "react/jsx-runtime": {jsx: (type, props) => ({type, props}), jsxs: (type, props) => ({type, props})},
        "@/constants/PLACEHOLDER_GROUPS.TSX": {MOCK_GROUPS: [], MOCK_GAME_GROUPS: []},
        "@/context/auth": {useAuth: () => ({loggedIn: true, session: {user: {id: "owner"}}})},
        "@/context/localMode": {useLocalMode: () => ({activeSource: "cloud", document: null, requestMirrorRefresh})},
        "@/services/localData": {LOCAL_USER_ID: "local"},
        "@/services/supabase": {},
        "@/services/groupsApi": api,
    });
    return () => {
        index = 0;
        return GroupsProvider({children: null}).props.value;
    };
}

test("Group rollback preserves refreshed records and successful retries clear only mutation errors", async context => {
    context.mock.method(console, "error", () => {});
    const group = (id, name = id) => ({id, name, type: "collection", rating: null});
    const link = (id, groupId) => ({id, group_id: groupId, game_id: `game-${groupId}`, user_id: "owner"});
    let collections = [group("A", "Old A"), group("B")];
    let links = [link("link-a", "A"), link("link-b", "B")];
    let readError = null;
    let deleteImpl = async () => {};
    let createImpl = async data => ({...data, id: "D", created_at: "2026-01-01"});
    const api = {
        listGroups: async () => { if (readError) throw readError; return collections; },
        listMemberships: async () => { if (readError) throw readError; return links; },
        deleteGroup: (...args) => deleteImpl(...args),
        createGroup: (...args) => createImpl(...args),
    };
    const render = mountGroups(api);
    let value = render();
    await new Promise(resolve => setImmediate(resolve));
    value = render();
    assert.deepEqual(value.groups.map(item => item.id), ["A", "B"]);
    let rejectDeletion;
    deleteImpl = () => new Promise((_, reject) => { rejectDeletion = reject; });
    const deletion = value.removeGroup("A");
    collections = [group("A", "New A"), group("B"), group("C")];
    links = [link("link-b", "B"), link("link-c", "C")];
    await value.refreshGroups();
    rejectDeletion(new Error("delete failed"));
    await assert.rejects(deletion, /delete failed/);
    value = render();
    assert.deepEqual(value.groups.map(item => item.id), ["A", "B", "C"]);
    assert.equal(value.groups[0].name, "New A");
    assert.deepEqual(value.gameGroups.map(item => item.id).sort(), ["link-a", "link-b", "link-c"]);
    assert.equal(value.error, null);
    assert.equal(value.mutationError, "groups.membershipError");
    deleteImpl = async () => {};
    await value.removeGroup("A");
    value = render();
    assert.equal(value.mutationError, null);
    assert.deepEqual(value.groups.map(item => item.id), ["B", "C"]);
    readError = new Error("read failed");
    await value.refreshGroups();
    value = render();
    assert.equal(value.error, "groups.loadError");
    createImpl = async () => { throw new Error("create failed"); };
    await assert.rejects(value.addGroup({name: "D", type: "collection", rating: null}), /create failed/);
    value = render();
    assert.equal(value.error, "groups.loadError");
    assert.equal(value.mutationError, "groups.membershipError");
    readError = null;
    createImpl = async data => ({...data, id: "D", created_at: "2026-01-01"});
    await value.addGroup({name: "D", type: "collection", rating: null});
    value = render();
    assert.equal(value.error, "groups.loadError");
    assert.equal(value.mutationError, null);
});

test("Account partial save reports successes and preserves failed input for retry", async () => {
    const hooks = [];
    const alerts = [];
    let index = 0;
    let closed = false;
    let allowed = false;
    const element = (type, props) => ({type, props});
    const auth = {
        user: {email: "user@example.com"}, username: "old", avatarUrl: null, totpFactors: [],
        updateAvatar: async () => ({success: false}),
        updateUsername: async () => ({success: true}),
        updatePassword: async () => ({success: true}),
    };
    const {default: ManageAccount} = load("app/(modals)/manageAccountModal.tsx", {
        react: {
            useState: initial => {
                const i = index++;
                const slot = hooks[i] ??= {value: initial};
                return [slot.value, update => { slot.value = typeof update === "function" ? update(slot.value) : update; }];
            },
            useRef: initial => {
                const i = index++;
                return hooks[i] ??= {current: initial};
            },
            useEffect() {},
        },
        "react/jsx-runtime": {Fragment: "fragment", jsx: element, jsxs: element},
        "react-native": {
            ActivityIndicator: "busy", Alert: {alert: (...args) => alerts.push(args)}, Keyboard: {dismiss() {}},
            Pressable: "pressable", ScrollView: "scroll", StyleSheet: {create: value => value}, Text: "text",
            TextInput: "input", View: "view",
        },
        "expo-image": {Image: "image"}, "expo-symbols": {SymbolView: "symbol"},
        "expo-haptics": {NotificationFeedbackType: {Success: "success"}, notificationAsync: async () => {}},
        "expo-router": {Stack: {Screen: "stack"}, useRouter: () => ({back() { closed = true; }, push() {}})},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/auth": {useAuth: () => auth},
        "@/context/settings": {useSettings: () => ({vibrationsEnabled: false})},
        "@/context/theme": {useTheme: () => ({theme: "light", themeColors: {}})},
        "@/components/PasswordInput": {__esModule: true, default: "password"},
        "@/components/AccountModal": {ModalText: "message"},
        "@/constants/theme": {ACCOUNT_SECURED_COLOR: "green"},
        "@/constants/layout": {screenContent: {}},
        "@/hooks/useUnsavedChanges": {useUnsavedChanges: () => () => { allowed = true; }},
    });
    const render = () => { index = 0; return ManageAccount(); };
    const input = placeholder => findNode(render(), node => node.props?.placeholder === placeholder);
    input("profile.manageAccountAvatarUrlPlaceholder").props.onChangeText("https://images.example/avatar.png");
    input("profile.manageAccountUsernamePlaceholder").props.onChangeText("new");
    input("profile.manageAccountPasswordPlaceholder").props.onChangeText("new-password");
    input("profile.manageAccountPasswordConfirmLabel").props.onChangeText("new-password");
    input("mfa.currentPassword").props.onChangeText("old-password");
    const save = findNode(render(), node => node.props?.accessibilityLabel === "common.saveChanges");
    await save.props.onPress();
    assert.equal(closed, false);
    assert.equal(allowed, false);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0][1], "profile.manageAccountUsernameSaved\nprofile.manageAccountPasswordSaved");
    assert.equal(input("profile.manageAccountAvatarUrlPlaceholder").props.value, "https://images.example/avatar.png");
    assert.equal(input("profile.manageAccountPasswordPlaceholder").props.value, "");
    assert.ok(findNode(render(), node => node.props?.children === "profile.manageAccountSaveError"));
});
