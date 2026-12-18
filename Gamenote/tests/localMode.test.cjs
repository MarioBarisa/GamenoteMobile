const assert = require("node:assert/strict");
const {createHash, randomUUID} = require("node:crypto");
const {DatabaseSync} = require("node:sqlite");
const {tmpdir} = require("node:os");
const {fileURLToPath, pathToFileURL} = require("node:url");
const {readFileSync, mkdtempSync, rmSync, copyFileSync, mkdirSync, existsSync} = require("node:fs");
const {join} = require("node:path");
const {test, after} = require("node:test");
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

const expo = {uuid: {v4: randomUUID, v5: text => createHash("sha1").update(text).digest("hex"), namespace: {url: "url"}}};
const game = (title, metadata = {}) => ({title, game_id: "igdb-71", metacriticScore: 0, releaseDate: "", webPage: "", about: "", ...metadata});

const progress = load("common/ProgressSources.tsx", {});
const status = load("common/StatusCommons.tsx", {});
const rows = load("services/userGameRows.ts", {});
const validation = load("services/localValidation.ts", {
    "@/common/ProgressSources": progress,
    "@/common/StatusCommons": status,
});

function sqlite(path) {
    const db = new DatabaseSync(path);
    const writes = [];
    let transactions = 0;
    let inTransaction = false;
    let failAt = -1;
    return {
        db, writes,
        transactionCount: () => transactions,
        inTransaction: () => inTransaction,
        failNext: (offset = 1) => { failAt = writes.length + offset; },
        execAsync: async sql => db.exec(sql),
        getFirstAsync: async (sql, params = []) => {
            const row = db.prepare(sql).get(...params);
            return row ? {...row} : null;
        },
        getAllAsync: async sql => db.prepare(sql).all().map(row => ({...row})),
        async *getEachAsync(sql, params = []) {
            yield* db.prepare(sql).iterate(...params);
        },
        runAsync: async (sql, values) => {
            assert.equal(inTransaction, !sql.startsWith("VACUUM"));
            const params = Array.isArray(values) ? values : [values];
            writes.push({sql, params});
            if (writes.length === failAt) throw new Error("disk");
            return db.prepare(sql).run(...params);
        },
        withTransactionAsync: async task => {
            transactions++;
            db.exec("BEGIN");
            inTransaction = true;
            try {
                await task();
                db.exec("COMMIT");
            } catch (error) {
                db.exec("ROLLBACK");
                throw error;
            } finally {
                inTransaction = false;
            }
        },
        closeAsync: async () => db.close(),
    };
}

function fixture(legacy, failAt, defer = false) {
    const directory = mkdtempSync(join(tmpdir(), "gamenote-"));
    const path = join(directory, "gamenote.db");
    const preferences = new Map();
    const asyncStorage = {
        getItem: async key => preferences.get(key) ?? null,
        setItem: async (key, value) => { preferences.set(key, value); },
    };
    const db = sqlite(path);
    if (failAt) db.failNext(failAt);
    after(() => {
        db.db.close();
        rmSync(directory, {force: true, recursive: true});
    });
    const fileSystem = {
        documentDirectory: "file:///local/Documents/",
        cacheDirectory: pathToFileURL(directory).href + "/",
        makeDirectoryAsync: async uri => mkdirSync(fileURLToPath(uri)),
        copyAsync: async ({from, to}) => copyFileSync(fileURLToPath(from), fileURLToPath(to)),
        getInfoAsync: async () => ({exists: legacy !== undefined}),
        readAsStringAsync: async () => legacy,
        deleteAsync: async uri => {
            if (uri === "file:///local/Documents/gamenote-local.json") {
                assert.equal(db.inTransaction(), false);
                assert.equal(db.db.prepare("PRAGMA user_version").get().user_version, 4);
                legacy = undefined;
            } else {
                assert.ok(fileURLToPath(uri).startsWith(directory + "/"));
                rmSync(fileURLToPath(uri), {force: true, recursive: true});
            }
        },
    };
    const storage = load("services/localDatabase.ts", {
        "expo-file-system/legacy": fileSystem,
        "@/services/localValidation": validation,
    });
    const reopen = (initialize = true) => {
        const data = load("services/localData.ts", {
            expo,
            "@react-native-async-storage/async-storage": {__esModule: true, default: asyncStorage},
            "@/services/localDatabase": storage,
            "@/constants/platformIcons": {PLATFORM_ICON_KEYS: {PC: "pc", Other: "other"}},
        });
        if (initialize) data.initializeLocalData(db, defer);
        return data;
    };
    const saved = async () => {
        const connection = sqlite(path);
        try {
            return await storage.readBackup(connection);
        } finally {
            await connection.closeAsync();
        }
    };
    return {data: reopen(), reopen, failNext: db.failNext, saved, db, directory, fileSystem, storage, preferences, legacy: () => legacy};
}

function mirrorFixture(data, readPage, recent = null) {
    const supabase = {from: table => ({select: () => ({eq: (column, user) => {
        assert.equal(column, "user_id");
        assert.equal(user, "my-account");
        return {order: key => {
            assert.equal(key, "id");
            return {limit: size => ({
                then: (resolve, reject) => readPage(table, "", size).then(resolve, reject),
                gt: (key, cursor) => {
                    assert.equal(key, "id");
                    return readPage(table, cursor, size);
                },
            })};
        }};
    }})})};
    return load("services/localMirror.ts", {
        expo,
        "@/services/localValidation": validation,
        "@/services/gamesCache": {getMirrorGames: () => recent, isLoadingGames: () => false},
        "@/services/localData": data,
        "@/services/supabase": {supabase},
        "@/services/userGameRows": rows,
        "@/common/StatusCommons": status,
    });
}

test("Offline library survives reopening and updates games by local record ID", async () => {
    const {data, reopen, saved} = fixture();
    await data.setLocalProfile({name: " Iva ", profileUrl: "https://images.example/avatar.png"});
    await data.setLocalPlatforms(platforms => [...platforms, "Steam Deck"], {name: "Steam Deck", value: "#20985C"});
    const group = await data.createLocalGroup({name: "Backlog", rating: null, type: "Collection"});
    const [first, second] = await Promise.all([
        data.addLocalGame(game("First", {image_url: "https://images.example/cover.jpg", screenshot_urls: ["data:image/png;base64,fail"]}), [group.id]),
        data.addLocalGame(game("Second")),
    ]);
    assert.notEqual(first.db_id, second.db_id);
    assert.ok(Number.isFinite(Date.parse(first.created_at)));
    assert.equal((await saved()).games[0].created_at, first.created_at);
    const restarted = reopen();
    assert.equal((await restarted.getLocalProfile()).name, "Iva");
    assert.ok((await restarted.getLocalPlatforms()).includes("Steam Deck"));
    assert.equal((await saved()).platformColors["Steam Deck"], "#20985C");
    assert.deepEqual((await saved()).games[0].screenshot_urls, []);
    assert.ok((await restarted.listLocalGroupGames(group.id)).some(link => link.game_id === first.db_id));
    await restarted.updateLocalGame(second.db_id, {rating: 5}, {add: [group.id], remove: []});
    await restarted.updateLocalGroup(group.id, {name: "Favorites"});
    assert.deepEqual((await restarted.listLocalGames()).map(entry => entry.rating), [undefined, 5]);
    await restarted.deleteLocalGame(first.db_id);
    assert.equal((await restarted.listLocalGameGroups(first.db_id)).length, 0);
    assert.equal((await restarted.getLocalGroup(group.id)).name, "Favorites");
    await restarted.deleteLocalGroup(group.id);
    assert.equal((await saved()).game_groups.length, 0);
    assert.equal((await saved()).games.length, 1);
    assert.equal(data.localImageUrl("https://api.gamenote.eu/cover"), undefined);
    assert.equal(data.localImageUrl("https://images.igdb.com/cover.jpg"), "https://images.igdb.com/cover.jpg");
});

test("A failed write or group link keeps the previous full local document", async () => {
    const {data, saved, failNext} = fixture();
    const original = await data.loadLocalData();
    failNext();
    await assert.rejects(data.addLocalGame(game("Failure")), /disk/);
    await assert.rejects(data.addLocalGame(game("Missing group"), ["missing"]), /localGroupLink/);
    assert.deepEqual(await saved(), original);
    assert.equal(data.getLocalState().document, original);
    assert.ok((await data.addLocalGame(game("Offline manual entry", {game_id: ""}))).game_id.startsWith("local-"));
    assert.equal((await saved()).games.length, 1);
});

test("Opening a cloud account without mirroring preserves the offline library", async () => {
    const {data, saved} = fixture();
    const local = await data.addLocalGame(game("Offline game"));
    await data.setLocalProfile({name: "Local profile", profileUrl: "https://images.example/avatar.png"});
    await data.createLocalGroup({name: "Local group", rating: null, type: "collection"}, [local.db_id]);
    await data.setLocalPlatforms(platforms => [...platforms, "Steam Deck"]);
    let reads = 0;
    const mirror = mirrorFixture(data, async () => {
        reads++;
        return {data: [], error: null};
    });

    const original = await saved();
    await mirror.syncLocalMirror("my-account", () => true);
    assert.equal(reads, 0);
    assert.deepEqual(await saved(), original);

    await mirror.syncLocalMirror("my-account", () => true, {name: "Cloud profile", profileUrl: ""});
    assert.ok(reads > 0);
    const afterOptIn = await saved();
    const previousReads = reads;
    await mirror.syncLocalMirror("different-account", () => true);
    assert.equal(reads, previousReads);
    assert.deepEqual(await saved(), afterOptIn);
});

test("A fresh cloud library avoids a second download and an unchanged mirror skips writing", async () => {
    const {data, db} = fixture();
    const recent = [game("Cached", {db_id: "remote"})];
    const mirror = mirrorFixture(data, async table => {
        assert.notEqual(table, "games");
        return {data: [], error: null};
    }, recent);
    await mirror.syncLocalMirror("my-account", () => true, {name: "", profileUrl: ""});
    const snapshot = data.getLocalState();
    const count = db.transactionCount();
    assert.equal(snapshot.document.games[0].title, "Cached");
    await mirror.syncLocalMirror("my-account", () => true);
    assert.equal(db.transactionCount(), count);
    assert.equal(data.getLocalState(), snapshot);
    recent[0] = {...recent[0], title: "Changed"};
    db.failNext();
    await assert.rejects(mirror.syncLocalMirror("my-account", () => true), /disk/);
    await mirror.syncLocalMirror("my-account", () => true);
    assert.equal(snapshot.document.games[0].title, "Cached");
    assert.equal(data.getLocalState().document.games[0].title, "Changed");
});

test("Local profile storage generations survive restarts and roll back failed replacements", async () => {
    const {data, reopen, preferences, failNext} = fixture();
    await data.loadLocalData();
    assert.equal(data.getLocalState().resetRevision, 0);
    await data.deleteLocalProfile();
    assert.equal(data.getLocalState().resetRevision, 1);
    assert.equal(preferences.get("gamenote.localResetRevision"), "1");
    const restarted = reopen();
    await restarted.loadLocalData();
    assert.equal(restarted.getLocalState().resetRevision, 1);
    await restarted.deleteLocalProfile();
    assert.equal(restarted.getLocalState().resetRevision, 2);
    await restarted.addLocalGame(game("Replace me"));
    failNext();
    await assert.rejects(restarted.deleteLocalProfile(), /disk/);
    assert.equal(restarted.getLocalState().resetRevision, 2);
    assert.equal(preferences.get("gamenote.localResetRevision"), "2");
    const reopened = reopen();
    await reopened.loadLocalData();
    assert.equal(reopened.getLocalState().resetRevision, 2);
});

test("Mirror representation upgrades preserve local edits but real cloud edits still replace records", async () => {
    const {data} = fixture();
    const remote = {
        id: "remote-game", title: "Cloud game", game_api_id: "72", status: "playing", notes: "Cloud notes",
        start_date: "2026-01-02T23:30:00.000Z", progress_source: "PC", progress_unit: "achv",
    };
    const mirror = mirrorFixture(data, async table => ({
        data: table === "games" ? [remote] : [], error: null,
    }));
    await mirror.syncLocalMirror("my-account", () => true, {name: ""});
    const localId = data.getLocalState().document.games[0].db_id;
    await data.updateLocalGame(localId, {notes: "Local draft", status: "paused"});
    const mapped = rows.supabaseRowToGame(remote);
    const legacyRecord = data.localGameFields(rows.legacySupabaseGame(mapped));
    const legacyVersion = expo.uuid.v5(JSON.stringify({...legacyRecord, created_at: undefined, catalog_id: undefined}), expo.uuid.namespace.url);
    await data.editLocalDocument(document => {
        const saved = document.games.find(game => game.db_id === localId);
        saved.start_date = "2026-01-03T23:30:00.000Z";
        saved.progress_source = undefined;
        saved.progress_unit = undefined;
        document.mirrors["my-account"].games["remote-game"].version = legacyVersion;
    });
    await mirror.syncLocalMirror("my-account", () => true);
    const upgraded = data.getLocalState().document;
    assert.equal(upgraded.games[0].notes, "Local draft");
    assert.equal(upgraded.games[0].status, "paused");
    assert.equal(upgraded.games[0].start_date, "2026-01-03");
    assert.equal(upgraded.games[0].progress_source, "PC");
    assert.equal(upgraded.games[0].progress_unit, "achv");
    assert.notEqual(upgraded.mirrors["my-account"].games["remote-game"].version, legacyVersion);
    remote.title = "Changed cloud game";
    remote.notes = "Cloud replacement";
    await mirror.syncLocalMirror("my-account", () => true);
    const replaced = data.getLocalState().document.games[0];
    assert.equal(replaced.title, "Changed cloud game");
    assert.equal(replaced.notes, "Cloud replacement");
    assert.equal(replaced.status, "playing");
});

test("Cloud mirror copies the name once and keeps profile photos and independent records local", async () => {
    const {data, saved, reopen, failNext} = fixture();
    const independent = await data.addLocalGame(game("Only local"));
    await data.setLocalPlatforms(platforms => [...platforms, "Steam Deck"], {name: "Steam Deck", value: "#20985C"});
    const cloudProfile = {name: "Cloud name", profileUrl: "https://images.example/cloud.png"};
    const editedProfile = {name: "Local name", profileUrl: "https://images.example/local.png"};
    const rows = {
        games: [{id: "remote-game", title: "Cloud game", game_api_id: "72"}],
        groups: [{id: "remote-group", name: "Cloud group", type: "collection", rating: null, created_at: "2025-05-04"}],
        game_groups: [{id: "remote-link", game_id: "remote-game", group_id: "remote-group"}],
    };
    let pendingRead = Promise.resolve();
    const mirror = mirrorFixture(data, async table => {
        await pendingRead;
        return {data: rows[table], error: null};
    });
    await mirror.syncLocalMirror("my-account", () => true, cloudProfile);
    assert.deepEqual((await saved()).profile, {name: cloudProfile.name, profileUrl: ""});
    const gameId = (await saved()).games[1].db_id;
    const groupId = (await saved()).groups[0].id;
    assert.notEqual(gameId, "remote-game");
    assert.equal((await saved()).game_groups[0].game_id, gameId);
    assert.equal((await saved()).game_groups[0].group_id, groupId);
    await data.updateLocalGame(gameId, {notes: "Local draft"});
    await data.setLocalProfile(editedProfile);
    await mirror.syncLocalMirror("my-account", () => true);
    assert.equal((await saved()).games[1].notes, "Local draft");
    rows.games[0].title = "Updated cloud game";
    rows.groups[0].name = "Updated cloud group";
    rows.games.push({id: "new-remote-game", title: "New cloud game", game_api_id: "73"});
    await mirror.syncLocalMirror("my-account", () => true);
    assert.equal((await saved()).games[1].title, "Updated cloud game");
    assert.equal((await saved()).games[1].db_id, gameId);
    assert.equal((await saved()).games[2].title, "New cloud game");
    assert.equal((await saved()).groups[0].name, "Updated cloud group");
    rows.games = [];
    rows.groups = [];
    rows.game_groups = [];
    await mirror.syncLocalMirror("my-account", () => false);
    assert.equal((await saved()).games.length, 3);
    await mirror.syncLocalMirror("my-account", () => true);
    assert.deepEqual((await saved()).games.map(entry => entry.db_id), [independent.db_id]);
    assert.equal((await saved()).groups.length, 0);
    assert.equal((await saved()).game_groups.length, 0);
    await mirror.disableLocalMirror("my-account");
    assert.equal((await saved()).mirrors["my-account"].enabled, false);
    await mirror.syncLocalMirror("my-account", () => true, cloudProfile);
    assert.deepEqual((await saved()).profile, editedProfile);
    await data.createLocalGroup({name: "Only local", rating: null, type: "collection"}, [independent.db_id]);

    failNext();
    await assert.rejects(data.deleteLocalProfile(), /disk/);
    assert.deepEqual((await saved()).profile, editedProfile);
    assert.equal((await saved()).games.length, 1);
    assert.equal((await saved()).game_groups.length, 1);

    rows.games = [{id: "late-cloud-game", title: "Late cloud game", game_api_id: "91"}];
    let finishRead;
    pendingRead = new Promise(resolve => { finishRead = resolve; });
    const inFlight = mirror.syncLocalMirror("my-account", () => true, cloudProfile);
    await data.deleteLocalProfile();
    finishRead();
    await inFlight;
    const restarted = reopen();
    assert.deepEqual(await restarted.loadLocalData(), {
        schemaVersion: 1,
        profile: {name: "", profileUrl: ""},
        platforms: ["PC", "Other"],
        games: [],
        groups: [],
        game_groups: [],
    });
});

test("A deletion on the first cloud page preserves the local edits and links of the first game on page two", async () => {
    const {data, saved} = fixture();
    let games = Array.from({length: 501}, (_, index) => ({
        id: String(index).padStart(3, "0"), title: `Game ${index}`, game_api_id: String(index),
    }));
    let deleteDuringRead = false;
    const mirror = mirrorFixture(data, async (table, cursor, size) => {
        if (table !== "games") return {data: [], error: null};
        const page = games.filter(game => game.id > cursor).slice(0, size);
        if (!cursor && deleteDuringRead) games = games.slice(1);
        return {data: page, error: null};
    });
    await mirror.syncLocalMirror("my-account", () => true, {name: "", profileUrl: ""});
    const lastGame = (await saved()).games.find(game => game.game_id === "500");
    const group = await data.createLocalGroup({name: "Local group", rating: null, type: "collection"}, [lastGame.db_id]);
    await data.updateLocalGame(lastGame.db_id, {notes: "Local notes"});
    deleteDuringRead = true;
    await mirror.syncLocalMirror("my-account", () => true);
    assert.equal((await saved()).games.find(game => game.db_id === lastGame.db_id)?.notes, "Local notes");
    assert.ok((await saved()).game_groups.some(link => link.game_id === lastGame.db_id && link.group_id === group.id));
});

function localSettings(mode, data = {}, backup = {}) {
    const element = (type, props, key) => ({type, props, key});
    const ModalButton = Symbol("ModalButton");
    let actions, background, unmount;
    const {default: LocalModeSettings} = load("app/settings/local-mode.tsx", {
        "@/hooks/usePhotoPicker": {}, "@/hooks/useLocalScreenshots": {},
        "@/hooks/useUnsavedChanges": {useUnsavedChanges: () => () => {}},
        "@/components/ScreenViewport": {ScreenViewport: "viewport", ScreenScrollView: "scroll"},
        "@/constants/layout": {screenContent: {}},
        react: {
            useState: value => [value, () => {}], useCallback: callback => callback,
            useRef: current => ({current}), useEffect: effect => { unmount = effect(); }, useLayoutEffect: effect => { effect(); },
        },
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {
            Alert: {alert: (_title, _message, buttons) => { actions = buttons; }},
            AppState: {addEventListener: (_, listener) => { background = listener; return {remove() {}}; }},
            StyleSheet: {create: value => value},
        },
        "expo-image": {},
        "expo-symbols": {},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        "@/components/AccountModal": {ModalButton},
        "@/components/IgdbCredentialsForm": {},
        "@/components/PlatformIcon": {},
        "@/components/SelectMenu": {},
        "@/context/localMode": {useLocalMode: () => mode},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/services/localData": {LOCAL_PLATFORMS: [], ...data},
        "@/services/localBackup": backup,
        "@expo/ui/swift-ui": {},
        "@expo/ui/swift-ui/modifiers": {},
    });
    const tree = LocalModeSettings();
    const button = name => findElement(tree, node => node.type === ModalButton && node.props.label === "screens.localMode." + name);
    return {tree, button, background, unmount, actions: () => actions};
}

test("The iOS alert requires explicit confirmation before deleting the local profile", async () => {
    let deletions = 0;
    const screen = localSettings({
        document: {profile: {}, games: [], platforms: []}, storageSize: 0,
        eraseLocalProfile: async () => { deletions++; },
    });
    screen.button("deleteProfile").props.onPress();
    const buttons = screen.actions();
    assert.equal(deletions, 0);
    assert.equal(buttons[0].style, "cancel");
    buttons[0].onPress?.();
    assert.equal(deletions, 0);
    assert.equal(buttons[1].style, "destructive");
    await buttons[1].onPress();
    assert.equal(deletions, 1);
});

test("Only a readable database with damaged data offers confirmed recovery in local settings", async () => {
    for (const storageIssue of ["open", "version", "data"]) {
        let retries = 0;
        const screen = localSettings({document: null, storageError: true, storageIssue, retryStorage: () => { retries++; }}, {}, {
            importBackup: confirm => confirm("Saved.db", 7),
        });
        screen.button("retry").props.onPress();
        assert.equal(retries, 1);
        assert.equal(Boolean(screen.button("importBackup")), storageIssue === "data");
        assert.equal(Boolean(screen.button("deleteProfile")), storageIssue === "data");
        assert.equal(screen.button("exportBackup"), undefined);
        if (storageIssue === "data") {
            const importing = screen.button("importBackup").props.onPress();
            await Promise.resolve();
            assert.equal(screen.actions()[1].style, "destructive");
            screen.actions()[0].onPress();
            await importing;
        }
    }
});

test("Color changes coalesce and the last value is saved before backup, backgrounding and leaving", async context => {
    context.mock.timers.enable({apis: ["setTimeout"]});
    const {data, db} = fixture();
    await data.setLocalPlatforms(() => ["Deck", "Retro"]);
    const mode = {...data.getLocalState(), eraseLocalProfile: data.deleteLocalProfile};
    let exported;
    const screen = localSettings(mode, data, {exportBackup: async () => { exported = (await data.loadLocalData()).platformColors; }});
    const [deck, retro] = mode.document.platforms.map(name => {
        const row = findElement(screen.tree, node => node.key === name);
        return findElement(row, node => node.props?.onChange)?.props.onChange;
    });
    const before = db.transactionCount();
    for (let i = 0; i < 50; i++) deck("#1234" + i.toString().padStart(2, "0"));
    context.mock.timers.tick(299);
    await data.loadLocalData();
    assert.equal(db.transactionCount(), before);
    context.mock.timers.tick(1);
    assert.equal((await data.loadLocalData()).platformColors.Deck, "#123449");
    assert.equal(db.transactionCount(), before + 1);
    deck("#234567");
    retro("#abcdef");
    await screen.button("exportBackup").props.onPress();
    assert.deepEqual(exported, {Deck: "#234567", Retro: "#abcdef"});
    retro("#333333");
    screen.background("inactive");
    assert.equal((await data.loadLocalData()).platformColors.Retro, "#333333");
    deck("#444444");
    screen.unmount();
    assert.equal((await data.loadLocalData()).platformColors.Deck, "#444444");
    const again = localSettings(mode, data);
    findElement(again.tree, node => node.props?.onChange).props.onChange("#555555");
    again.button("deleteProfile").props.onPress();
    await again.actions()[1].onPress();
    context.mock.timers.tick(1000);
    assert.equal((await data.loadLocalData()).platformColors, undefined);
});

test("IGDB uses SecureStore and reuses the Twitch token for direct catalog requests", async context => {
    let keychain = null;
    const saved = [];
    const api = load("services/igdbApi.ts", {"expo-secure-store": {
        AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 4,
        getItemAsync: async () => keychain,
        setItemAsync: async (key, value, options) => { keychain = value; saved.push({key, options}); },
    }});
    const requests = [];
    context.mock.method(globalThis, "fetch", async (url, init) => {
        requests.push({url, init});
        if (url === "https://id.twitch.tv/oauth2/token") return Response.json({access_token: "fake-token", expires_in: 3600});
        return Response.json([{
            id: 71, name: "Catalog Game", cover: {image_id: "ab12"}, aggregated_rating: 85.5,
            age_ratings: [
                {organization: {id: 1, name: "PEGI"}, rating_category: {id: 3, rating: "18"}},
                {organization: {id: 24, name: "ESRB"}, rating_category: {id: 103, rating: "Everyone 10+"}},
            ],
        }]);
    });
    await assert.rejects(api.searchIgdbGames("test"), api.IgdbCredentialsMissing);
    assert.equal(requests.length, 0);
    await api.saveIgdbCredentials(" test-id ", " test-secret ");
    assert.equal(saved[0].options.keychainAccessible, 4);
    assert.equal(await api.hasIgdbCredentials(), true);
    const response = await api.searchIgdbGames('A "game"');
    await api.searchIgdbGames("Another");
    assert.equal(response.results[0].id, "igdb-71");
    assert.equal(response.results[0].igdb_rating, 86);
    assert.ok(!("metacritic" in response.results[0]));
    assert.equal(response.results[0].esrb_rating.name, "Everyone 10+");
    assert.equal(response.results[0].background_image, "https://images.igdb.com/igdb/image/upload/t_cover_big/ab12.jpg");
    assert.equal(requests.length, 3);
    assert.equal(requests[0].url, "https://id.twitch.tv/oauth2/token");
    assert.equal(new URLSearchParams(requests[0].init.body).get("client_secret"), "test-secret");
    for (const request of requests.slice(1)) {
        assert.equal(request.url, "https://api.igdb.com/v4/games");
        assert.equal(request.init.headers.Authorization, "Bearer fake-token");
        assert.match(request.init.body, /age_ratings\.organization\.name/);
        assert.match(request.init.body, /age_ratings\.rating_category\.rating/);
        assert.ok(!request.init.body.includes("test-secret"));
    }
    assert.ok(requests[1].init.body.startsWith('search "A \\"game\\"";'));
});

function findElement(node, matches) {
    if (!node || typeof node !== "object") return undefined;
    if (Array.isArray(node)) return node.map(child => findElement(child, matches)).find(Boolean);
    if (matches(node)) return node;
    return findElement(node.props?.children, matches);
}

const statusCommons = load("common/StatusCommons.tsx", {});
const gameForm = load("utils/gameForm.ts", {
    "@/common/StatusCommons": statusCommons,
    "@/common/ProgressSources": progress,
});
const platformUtils = load("utils/platforms.ts", {"@/common/ProgressSources": progress});
const libraryUtils = load("utils/gameLibrary.ts", {});
const modalMocks = {
    "@/components/FormMessage": {__esModule: true, default: "message"},
    "@/components/QuickAmounts": {__esModule: true, default: "quick"},
    "@/components/NumericInputAccessory": {__esModule: true, default: "accessory"},
    "@/hooks/useUnsavedChanges": {useUnsavedChanges: () => () => {}},
    "@/utils/gameForm": gameForm,
    "@/utils/platforms": platformUtils,
};

function gameModal(data, original, initialParams) {
    const hooks = [];
    const alerts = [];
    const dirtyStates = [];
    let index = 0;
    const params = initialParams ?? (original ? {game: JSON.stringify(original)} : {});
    const element = (type, props) => ({type, props});
    const {default: Modal} = load(original ? "app/(modals)/modalEdit.tsx" : "app/(modals)/addGameModal.tsx", {
        react: {
            useState: initial => {
                const slot = index++;
                const hook = hooks[slot] ?? (hooks[slot] = {value: typeof initial === "function" ? initial() : initial});
                return [hook.value, update => { hook.value = typeof update === "function" ? update(hook.value) : update; }];
            },
            useRef: initial => {
                const slot = index++;
                return hooks[slot] ?? (hooks[slot] = {current: initial});
            },
            useEffect: effect => { effect(); },
            useCallback: callback => callback,
        },
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {Alert: {alert: (...args) => alerts.push(args)}, Platform: {OS: "test"}, Keyboard: {dismiss() {}}, StyleSheet: {create: value => value}},
        "expo-router": {useLocalSearchParams: () => params, useRouter: () => ({back() {}, push() {}})},
        "expo-symbols": {},
        "@/components/LocalGamePhotos": {__esModule: true, default: "photos"},
        "expo-haptics": {},
        "@react-native-community/datetimepicker": {},
        "react-i18next": {useTranslation: () => ({t: (key, options) => options?.number ? `${key} ${options.number}` : key})},
        "@/constants/layout": {screenContent: {}},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/context/localMode": {useLocalMode: () => ({activeSource: "local", document: {platforms: ["PC"]}})},
        "@/context/GroupsContext": {useGroups: () => ({groups: [], getGroupsForGame: () => []})},
        "@/components/AccountModal": {ModalInput: "field"},
        "@/components/SelectMenu": {__esModule: true, default: "menu"},
        "@/hooks/useUserGames": {useUserGames: () => ({addGame: data.addLocalGame, updateGame: data.updateLocalGame})},
        "@/services/localData": data,
        "@/common/StatusCommons": statusCommons,
        "@/common/ProgressSources": progress,
        "@/components/FormMessage": {__esModule: true, default: "message"},
        "@/components/QuickAmounts": {__esModule: true, default: "quick"},
        "@/components/NumericInputAccessory": {__esModule: true, default: "accessory"},
        "@/hooks/useUnsavedChanges": {useUnsavedChanges: dirty => { dirtyStates.push(dirty); return () => {}; }},
        "@/utils/gameForm": gameForm,
        "@/utils/platforms": platformUtils,
    });
    const render = () => { index = 0; return Modal(); };
    const field = key => findElement(render(), node => node.type === "field" && node.props.accessibilityLabel === key);
    const action = label => findElement(render(), node => node.props?.accessibilityLabel === label).props.onPress;
    const select = (label, value) => findElement(render(), node => node.type === "menu" && node.props.label === label).props.onSelect(value);
    const submit = () => action(original ? "editGame.saveA11y" : "addGame.addButton")();
    const setDate = (key, date) => findElement(render(), node =>
        node.props?.accessibilityLabel?.startsWith(`editGame.${key}DateLabel`)).props.onValueChange({}, date);
    return {render, field, select, submit, params, alerts, setDate, dirtyStates};
}

for (const status of ["wishlist", "backlog"]) {
    test(`${status} starts only when switched to playing`, async () => {
        const {data} = fixture();
        const label = statusCommons.STATUS_CONFIG[status].label;
        const add = gameModal(data);
        add.field("screens.localMode.gameTitle").props.onChangeText("Waiting");
        add.select("editGame.platformDefault", "PC");
        add.select("editGame.statusDefault", status);
        add.submit();
        const [record] = (await data.loadLocalData()).games;
        assert.equal(record.start_date, undefined);

        const edit = gameModal(data, record);
        edit.select(label, "playing");
        edit.select("Playing", status);
        edit.submit();
        const [waiting] = (await data.loadLocalData()).games;
        assert.equal(waiting.start_date, undefined);

        const play = gameModal(data, waiting);
        play.select(label, "playing");
        play.submit();
        const [playing] = (await data.loadLocalData()).games;
        assert.equal(playing.start_date, statusCommons.localISODate());
        assert.equal(playing.status, "playing");
    });
}

test("Both modals reject reversed dates and preserve the timeline on replay", async () => {
    const {data} = fixture();
    const add = gameModal(data);
    add.field("screens.localMode.gameTitle").props.onChangeText("Replay");
    add.select("editGame.platformDefault", "PC");
    add.select("editGame.statusDefault", "completed");
    add.setDate("start", new Date(2024, 0, 3));
    add.setDate("end", new Date(2024, 0, 2));
    add.submit();
    assert.ok(findElement(add.render(), node => node.type === "message" && node.props.children === "editGame.dateOrderError"));
    assert.equal((await data.loadLocalData()).games.length, 0);

    add.setDate("start", new Date(2024, 0, 2));
    add.select("Completed", "backlog");
    add.submit();
    const [record] = (await data.loadLocalData()).games;
    assert.equal(record.start_date, "2024-01-02");
    const edit = gameModal(data, record);
    edit.select("Backlog", "playing");
    edit.setDate("end", new Date(2024, 0, 1));
    edit.submit();
    assert.ok(findElement(edit.render(), node => node.type === "message" && node.props.children === "editGame.dateOrderError"));
    assert.equal((await data.loadLocalData()).games[0].status, "backlog");

    const replay = gameModal(data, record);
    replay.select("Backlog", "playing");
    replay.submit();
    const [saved] = (await data.loadLocalData()).games;
    assert.equal(saved.status, "playing");
    assert.equal(saved.start_date, "2024-01-02");
    assert.equal(saved.end_date, "2024-01-02");
});

test("Game modals save automatic dates and preserve manual changes", async () => {
    const {data} = fixture();
    const today = statusCommons.localISODate();
    const add = gameModal(data);
    add.field("screens.localMode.gameTitle").props.onChangeText("Dates");
    add.select("editGame.platformDefault", "PC");
    add.select("editGame.statusDefault", "completed");
    add.submit();
    const [record] = (await data.loadLocalData()).games;
    assert.equal(record.start_date, today);
    assert.equal(record.end_date, today);

    const edit = gameModal(data, {...record, start_date: "2023-02-01", end_date: undefined});
    edit.select("Completed", "dropped");
    const picker = label => findElement(edit.render(), node => node.props?.accessibilityLabel === label);
    assert.equal(statusCommons.localISODate(picker("editGame.endDateLabel").props.value), today);
    picker("editGame.startDateLabel").props.onValueChange({}, new Date(2024, 0, 2));
    picker("editGame.endDateLabel").props.onValueChange({}, new Date(2024, 0, 3));
    edit.select("Dropped", "completed");
    edit.submit();
    const [changed] = (await data.loadLocalData()).games;
    assert.equal(changed.start_date, "2024-01-02");
    assert.equal(changed.end_date, "2024-01-03");

    const reopen = gameModal(data, changed);
    reopen.select("Completed", "dropped");
    reopen.submit();
    const [saved] = (await data.loadLocalData()).games;
    assert.equal(saved.status, "dropped");
    assert.equal(saved.start_date, changed.start_date);
    assert.equal(saved.end_date, changed.end_date);
});

test("Late catalog platforms auto-select once without creating dirty state", async () => {
    const {data} = fixture();
    const add = gameModal(data, undefined, {game: JSON.stringify({title: "Catalog", game_id: "igdb-1", catalogPlatforms: []})});
    add.render();
    add.params.game = JSON.stringify({title: "Catalog", game_id: "igdb-1", catalogPlatforms: ["PC"]});
    add.render();
    add.render();
    assert.equal(add.dirtyStates.at(-1), false);
    add.select("editGame.statusDefault", "playing");
    await add.submit();
    const [record] = (await data.loadLocalData()).games;
    assert.equal(record.platform, "PC");
    assert.equal(record.progress_mode, "achievements_steam");
    assert.equal(record.progress_unit, "achv");
    assert.equal(record.progress_source, "PC");
});

test("Selecting the current platform preserves progress in add and edit forms", async () => {
    const {data} = fixture();
    const existing = await data.addLocalGame(game("Existing", {
        platform: "PC", progress_mode: "achievements_steam", progress_unit: "achv", progress_source: "PC",
        progress_value: 40, progress_total: 80,
    }));
    const edit = gameModal(data, existing);
    edit.select("PC", "PC");
    await edit.submit();
    assert.equal((await data.loadLocalData()).games[0].progress_value, 40);
    assert.equal((await data.loadLocalData()).games[0].progress_total, 80);

    const add = gameModal(data, undefined, {game: JSON.stringify({
        title: "Catalog", game_id: "igdb-1", catalogPlatforms: ["PC"],
    })});
    const numeric = () => {
        const inputs = [];
        const visit = node => {
            if (!node || typeof node !== "object") return;
            if (Array.isArray(node)) return node.forEach(visit);
            if (node.props?.placeholder === "editGame.achievementPlaceholder") inputs.push(node);
            visit(node.props?.children);
        };
        visit(add.render());
        return inputs;
    };
    numeric()[0].props.onChangeText("40");
    numeric()[1].props.onChangeText("80");
    add.select("PC", "PC");
    add.select("editGame.statusDefault", "playing");
    await add.submit();
    const added = (await data.loadLocalData()).games.find(item => item.title === "Catalog");
    assert.equal(added.progress_value, 40);
    assert.equal(added.progress_total, 80);
});

test("Rapid repeated add and edit presses perform only one mutation", async () => {
    const {data} = fixture();
    let additions = 0;
    let updates = 0;
    const addLocalGame = data.addLocalGame;
    const updateLocalGame = data.updateLocalGame;
    data.addLocalGame = (...args) => { additions++; return addLocalGame(...args); };
    data.updateLocalGame = (...args) => { updates++; return updateLocalGame(...args); };
    const add = gameModal(data);
    add.field("screens.localMode.gameTitle").props.onChangeText("Once");
    add.select("editGame.platformDefault", "PC");
    add.select("editGame.statusDefault", "playing");
    await Promise.all([add.submit(), add.submit(), add.submit()]);
    assert.equal(additions, 1);
    const [record] = (await data.loadLocalData()).games;
    const edit = gameModal(data, record);
    await Promise.all([edit.submit(), edit.submit(), edit.submit()]);
    assert.equal(updates, 1);
    assert.equal((await data.loadLocalData()).games.length, 1);
});

test("Manual local entry attaches a poster and screenshots without a catalog description", async () => {
    const {data, saved} = fixture();
    const {render, field, select, submit, params} = gameModal(data);

    assert.equal(findElement(render(), node => node.props?.children === "addGame.includeDescription"), undefined);
    field("screens.localMode.gameTitle").props.onChangeText("Local cover test");
    select("editGame.platformDefault", "PC");
    select("editGame.statusDefault", "playing");
    const picker = findElement(render(), node => node.type === "photos");
    picker.props.onChange({poster: photo(6), added: [photo(1), photo(2)], removed: []});
    submit();
    const [record] = (await data.loadLocalData()).games;
    assert.equal(record.image_url, undefined);
    assert.equal(record.start_date, statusCommons.localISODate());
    assert.equal(record.end_date, undefined);
    assert.deepEqual(await posterFor(data, record.db_id), await photo(6).bytes());
    assert.deepEqual(record.screenshot_urls, []);
    assert.deepEqual(await photosFor(data, record.db_id), [1, 2]);
    assert.equal((await saved()).games[0].about, "");

    params.game = JSON.stringify({title: "From IGDB", game_id: "igdb-71"});
    assert.ok(findElement(render(), node => node.type === "photos"));
    assert.ok(findElement(render(), node => node.props?.children === "addGame.includeDescription"));
});

test("The game grid uses the measured viewport and keeps the visible game when it reflows", () => {
    const hooks = [];
    let index = 0;
    const element = (type, props) => ({type, props});
    const {default: GameLibraryList} = load("components/GameLibraryList.tsx", {
        react: {
            createElement: (type, props) => element(type, props),
            useState: initial => {
                const slot = index++;
                const hook = hooks[slot] ?? (hooks[slot] = {value: initial});
                return [hook.value, value => { hook.value = value; }];
            },
            useRef: initial => {
                const slot = index++;
                return hooks[slot] ?? (hooks[slot] = {current: initial});
            },
            useCallback: callback => callback,
        },
        "react/jsx-runtime": {jsx: element, jsxs: element, Fragment: "fragment"},
        "react-native": {
            FlatList: "list", View: "view", StyleSheet: {create: value => value},
            useWindowDimensions: () => ({width: 460}),
        },
        "react-native-safe-area-context": {SafeAreaView: "safe-area", useSafeAreaInsets: () => ({left: 0, right: 60})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/components/GameCard": {__esModule: true, default: "full-card"},
        "@/components/GameCardCompact": {__esModule: true, default: "compact-card"},
        "@/components/GameCardSkeleton": {},
        "react-i18next": {useTranslation: () => ({t: key => key})},
    });
    const games = Array.from({length: 30}, (_, i) => game(String(i), {db_id: String(i)}));
    const render = () => { index = 0; return GameLibraryList({games, compact: true, onDelete: async () => {}}); };
    const list = node => findElement(node, item => item.type === "list").props;
    const first = render();
    assert.equal(list(first).numColumns, 2);
    assert.equal(list(first).renderItem({item: games[0]}).props.width, 178);
    list(first).onViewableItemsChanged({viewableItems: [{key: games[11].db_id}]});
    first.props.children.props.onLayout({nativeEvent: {layout: {width: 800}}});
    const wide = list(render());
    assert.equal(wide.numColumns, 4);
    assert.equal(wide.initialScrollIndex, 2);
    assert.equal(wide.renderItem({item: games[0]}).props.width, 183);
    const calls = [];
    wide.ref.current = {scrollToOffset: options => calls.push(options), scrollToIndex: options => calls.push(options)};
    wide.onScrollToIndexFailed({index: 2, averageItemLength: 200});
    wide.CellRendererComponent({index: 1}).props.onLayout({});
    assert.deepEqual(calls, [{offset: 400, animated: false}]);
    wide.CellRendererComponent({index: 2, onLayout: () => calls.push("measured")}).props.onLayout({});
    assert.deepEqual(calls, [{offset: 400, animated: false}, "measured", {index: 2, animated: false}]);
});

test("Jump Back In keeps the original iPhone layout and fits artwork to Duo and iPad", () => {
    const platform = {OS: "ios", isPad: false};
    let dimensions = {width: 440, height: 956};
    let rail;
    let stateIndex = 0;
    const states = [];
    const element = (type, props) => ({type, props});
    const {default: Home} = load("app/(tabs)/home/index.tsx", {
        "@/components/recap/Entry": {RecapEntry: "recap"},
        "@/hooks/useLocalScreenshots": {useLocalPoster: () => undefined},
        react: {
            useState: initial => {
                const slot = stateIndex++;
                const state = states[slot] ?? (states[slot] = {value: initial});
                return [state.value, value => { state.value = value; }];
            },
            useMemo: callback => callback(),
            useCallback: callback => callback,
        },
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {Platform: platform, StyleSheet: {create: value => value}, useWindowDimensions: () => dimensions},
        "expo-image": {Image: "poster"},
        "expo-status-bar": {useVerticalBarEdgeIOS: () => rail},
        "expo-haptics": {},
        "expo-symbols": {},
        "expo-router": {},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        "@/components/GameLibraryList": {__esModule: true, default: "library"},
        "@/context/localMode": {
            useGamePresentation: () => ({imageUrl: value => value, isLocal: false}),
            useLocalMode: () => ({activeSource: "cloud", igdbConfigured: true}),
        },
        "@/utils/format": {formatPlaytime: value => `${value} h`},
        "@/hooks/useGameStatus": {useGameStatus: () => ({changeStatus: async () => {}, busy: false})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/context/settings": {useSettings: () => ({compactCards: false})},
        "@/hooks/useUserGames": {useUserGames: () => ({games: [{status: "paused", image_url: "cover"}]})},
        "@/common/StatusCommons": {STATUS_CONFIG: {paused: {label: "Paused"}}},
    });
    function render() {
        stateIndex = 0;
        const card = Home().props.ListFooterComponent;
        return {card, image: findElement(card, item => item.type === "poster").props};
    }
    const original = render();
    assert.equal(original.image.contentFit, "cover");
    assert.deepEqual(original.image.style[1], {aspectRatio: 15 / 16, maxWidth: 400});
    assert.equal(original.card.props.onLayout, undefined);

    dimensions = {width: 466, height: 678};
    rail = "trailing";
    const duo = render();
    assert.equal(duo.image.contentFit, "contain");
    duo.image.onLoad({source: {width: 600, height: 400}});
    const {width, height} = render().image.style[1];
    assert.equal(width / height, 1.5);

    dimensions = {width: 669, height: 951};
    rail = null;
    assert.equal(render().image.contentFit, "contain");
    platform.isPad = true;
    dimensions = {width: 430, height: 900};
    assert.equal(render().image.contentFit, "contain");
    platform.isPad = false;
    assert.equal(render().image.contentFit, "cover");
});

test("Resizing the screenshot carousel restores the selected page after content layout", () => {
    let width = 0;
    let refIndex = 0;
    const refs = [];
    const offsets = [];
    const element = (type, props) => ({type, props});
    const {default: ScreenshotCarousel} = load("components/ScreenshotCarousel.tsx", {
        react: {
            useState: () => [width, value => { width = value; }],
            useRef: value => {
                const slot = refIndex++;
                return refs[slot] ?? (refs[slot] = {current: value});
            },
        },
        "react/jsx-runtime": {jsx: element},
        "react-native": {ScrollView: "scroll", Pressable: "button", StyleSheet: {create: value => value}},
        "expo-image": {Image: "image"},
        "react-i18next": {useTranslation: () => ({t: key => key})},
    });
    const render = () => {
        refIndex = 0;
        return ScreenshotCarousel({images: ["first", "second", "third"], isLocal: true, onOpen() {}}).props;
    };
    const layout = value => ({nativeEvent: {layout: {width: value}}});
    const carousel = render();
    carousel.ref.current = {scrollTo: options => offsets.push(options)};
    carousel.onLayout(layout(400));
    render().onContentSizeChange(3 * 392 + 8);
    render().onMomentumScrollEnd({nativeEvent: {layoutMeasurement: {width: 400}, contentOffset: {x: 784}}});
    carousel.onLayout(layout(600));
    const resized = render();
    resized.onContentSizeChange(3 * 392 + 8);
    assert.equal(offsets.length, 1);
    resized.onContentSizeChange(3 * 592 + 8);
    assert.deepEqual(offsets.at(-1), {x: 1184, animated: false});
});

test("Search hides results from the previous profile before the new catalog responds", async context => {
    let activeSource = "cloud";
    let focused = true;
    let effect;
    let hookIndex = 0;
    const hooks = [];
    const saves = [];
    let localAttempts = 0;
    const element = (type, props) => ({type, props});
    const {default: Search} = load("app/(tabs)/search/index.tsx", {
        react: {
            useState: value => {
                const index = hookIndex++;
                const slot = hooks[index] ?? (hooks[index] = {value});
                return [slot.value, update => { slot.value = typeof update === "function" ? update(slot.value) : update; }];
            },
            useEffect: callback => { effect = callback; },
            useCallback: callback => callback,
            useMemo: callback => callback(),
            useRef: initial => {
                const index = hookIndex++;
                return hooks[index] ?? (hooks[index] = {current: initial});
            },
        },
        "react/jsx-runtime": {Fragment: "fragment", jsx: element, jsxs: element},
        "react-native": {TouchableOpacity: "button", StyleSheet: {create: value => value}},
        "expo-image": {},
        "expo-symbols": {},
        "expo-haptics": {ImpactFeedbackStyle: {Light: "light"}, impactAsync: async () => {}},
        "expo-router": {Stack: {Screen: "header"}, useRouter: () => ({}), useIsFocused: () => focused},
        "expo-router/react-navigation": {useFocusEffect() {}},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        "@/hooks/useRecentSearches": {useRecentSearches: () => ({items: [], save: value => saves.push(value), remove() {}, clear() {}})},
        "@/utils/gameLibrary": libraryUtils,
        "@/components/ScreenViewport": {ScreenFlatList: "catalog"},
        "@/components/GameLibraryList": {__esModule: true, default: "library"},
        "@/components/OwnedGameChooser": {__esModule: true, default: "owned-chooser"},
        "@/constants/layout": {screenContent: {}},
        "@/constants/theme": {colors: {light: {}}},
        "@/context/localMode": {useLocalMode: () => ({activeSource, igdbConfigured: true})},
        "@/context/auth": {useAuth: () => ({loggedIn: activeSource === "cloud"})},
        "@/context/theme": {useTheme: () => ({theme: "light"})},
        "@/context/settings": {useSettings: () => ({compactCards: false})},
        "@/hooks/useUserGames": {useUserGames: () => ({games: []})},
        "@/services/gamesApi": {searchGames: async () => ({results: [{id: 42}]})},
        "@/services/igdbApi": {searchIgdbGames: async () => {
            localAttempts++;
            if (localAttempts === 1) throw new Error("offline");
            return {results: [{id: "igdb-42"}]};
        }},
    });
    const render = () => { hookIndex = 0; return Search(); };
    const catalog = () => findElement(render(), item => item.type === "catalog").props.data;
    const header = findElement(render(), item => item.type === "header").props.options;
    await header.headerRight().props.onPress();
    header.headerSearchBarOptions.onChangeText({nativeEvent: {text: "game"}});
    context.mock.timers.enable({apis: ["setTimeout"]});
    render();
    const stopCloud = effect();
    findElement(render(), item => item.type === "header").props.options.headerSearchBarOptions.onSearchButtonPress();
    context.mock.timers.tick(400);
    await Promise.resolve();
    assert.deepEqual(catalog(), [{id: 42}]);
    assert.deepEqual(saves, ["game"]);

    activeSource = "local";
    assert.deepEqual(catalog(), []);
    stopCloud();
    focused = false;
    render();
    assert.equal(effect(), undefined);
    focused = true;
    render();
    findElement(render(), item => item.type === "header").props.options.headerSearchBarOptions.onSearchButtonPress();
    const stopLocal = effect();
    context.mock.timers.tick(400);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(catalog(), []);
    stopLocal();
    const listHeader = findElement(render(), item => item.type === "catalog").props.ListHeaderComponent;
    const retry = findElement(listHeader, node => node.props?.onPress && findElement(node, child => child.props?.children === "search.retry"));
    retry.props.onPress();
    render();
    const stopRetry = effect();
    context.mock.timers.tick(400);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(catalog(), [{id: "igdb-42"}]);
    assert.deepEqual(saves, ["game", "game"]);
    stopRetry();
    assert.equal(effect(), undefined);
});

test("A referenced IGDB game can only be added after its details load successfully", async () => {
    const mount = (type, props) => ({type, props});
    const hooks = [];
    let index = 0;
    const requests = [];
    const pushed = [];
    const {default: Details} = load("app/(tabs)/search/rawg-details.tsx", {
        "@/components/ScreenViewport": {ScreenViewport: "viewport", ScreenScrollView: "scroll"},
        "@/constants/layout": {screenContent: {}},
        "@/components/ScreenshotCarousel": {},
        react: {
            useState: initial => {
                const hook = hooks[index++] ??= {value: initial};
                return [hook.value, update => { hook.value = typeof update === "function" ? update(hook.value) : update; }];
            },
            useEffect: (effect, deps) => {
                const slot = index++;
                if (hooks[slot]?.deps.every((value, i) => value === deps[i])) return;
                hooks[slot]?.cleanup?.();
                hooks[slot] = {deps, cleanup: effect()};
            },
        },
        "react/jsx-runtime": {jsx: mount, jsxs: mount, Fragment: "fragment"},
        "react-native": {Pressable: "pressable", StyleSheet: {create: value => value}, useWindowDimensions: () => ({width: 400})},
        "expo-router": {
            Stack: {Screen: "screen"}, useRouter: () => ({push: value => pushed.push(value)}),
            useSegments: () => ["(tabs)", "search"],
            useLocalSearchParams: () => ({game: JSON.stringify({id: "igdb-72", name: "Sequel"})}),
        },
        "expo-image": {},
        "expo-symbols": {},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        "@/utils/format": {formatCalendarDate: () => ""},
        "@/utils/platforms": load("utils/platforms.ts", {"@/common/ProgressSources": progress}),
        "@/components/OwnedGameChooser": {__esModule: true, default: "owned-chooser"},
        "@/context/localMode": {useGamePresentation: () => ({isLocal: true, imageUrl: value => value})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/components/ImageGallery": {},
        "@/services/gamesApi": {},
        "@/services/igdbApi": {
            getIgdbGame: () => new Promise((resolve, reject) => requests.push({resolve, reject})),
            getIgdbSeries: async () => [],
        },
        "@/hooks/useUserGames": {useUserGames: () => ({games: []})},
    });
    const render = () => { index = 0; return Details(); };
    const button = (tree, label) => findElement(tree, node => node.type === "pressable"
        && findElement(node, child => child.props?.children === label));

    const initial = render();
    assert.equal(button(initial, "addGame.title"), undefined);
    requests[0].reject(new Error("offline"));
    await Promise.resolve();
    const failed = render();
    assert.equal(button(failed, "addGame.title"), undefined);
    button(failed, "screens.localMode.retry").props.onPress();
    assert.equal(button(render(), "addGame.title"), undefined);
    requests[1].resolve({
        id: "igdb-72", name: "Sequel", released: "2018-02-03", publishers: [{name: "Studio"}],
        short_screenshots: [{image: "https://images.example/shot.jpg"}], igdb_rating: 86,
    });
    await Promise.resolve();
    button(render(), "addGame.title").props.onPress();
    const game = JSON.parse(pushed[0].params.game);
    assert.equal(game.metacriticScore, 86);
    assert.equal(game.releaseDate, "2018-02-03");
    assert.equal(game.publisher, "Studio");
    assert.deepEqual(game.screenshot_urls, ["https://images.example/shot.jpg"]);
});

test("Cloud details keep Add with a valid fallback and tolerate malformed platforms", async context => {
    const mount = (type, props) => ({type, props});
    const hooks = [];
    let index = 0;
    const pushed = [];
    let payload = {id: 71, name: "Example", platforms: {}};
    const {default: Details} = load("app/(tabs)/search/rawg-details.tsx", {
        "@/components/ScreenViewport": {ScreenViewport: "viewport", ScreenScrollView: "scroll"},
        "@/constants/layout": {screenContent: {}},
        "@/components/ScreenshotCarousel": {},
        react: {
            useState: initial => {
                const hook = hooks[index++] ??= {value: initial};
                return [hook.value, update => { hook.value = typeof update === "function" ? update(hook.value) : update; }];
            },
            useEffect: (effect, deps) => {
                const slot = index++;
                if (hooks[slot]?.deps.every((value, i) => value === deps[i])) return;
                hooks[slot]?.cleanup?.();
                hooks[slot] = {deps, cleanup: effect()};
            },
        },
        "react/jsx-runtime": {jsx: mount, jsxs: mount, Fragment: "fragment"},
        "react-native": {Pressable: "pressable", StyleSheet: {create: value => value}},
        "expo-router": {
            Stack: {Screen: "screen"}, useRouter: () => ({push: value => pushed.push(value)}),
            useSegments: () => ["(tabs)", "search"],
            useLocalSearchParams: () => ({game: JSON.stringify(payload)}),
        },
        "expo-image": {}, "expo-symbols": {},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        "@/utils/format": {formatCalendarDate: () => ""},
        "@/utils/platforms": platformUtils,
        "@/components/OwnedGameChooser": {__esModule: true, default: "owned-chooser"},
        "@/context/localMode": {useGamePresentation: () => ({isLocal: false, imageUrl: value => value})},
        "@/context/theme": {useTheme: () => ({theme: "light", themeColors: {}})},
        "@/components/ImageGallery": {},
        "@/services/gamesApi": {
            getGameDetails: async () => null,
            getGameScreenshots: async () => [],
            getGameSeries: async () => ({results: []}),
        },
        "@/services/igdbApi": {},
        "@/hooks/useUserGames": {useUserGames: () => ({games: []})},
    });
    const render = () => { index = 0; return Details(); };
    const button = (tree, label) => findElement(tree, node => node.type === "pressable"
        && findElement(node, child => child.props?.children === label));
    context.mock.timers.enable({apis: ["setTimeout"]});
    render();
    context.mock.timers.tick(0);
    await new Promise(resolve => setImmediate(resolve));
    const add = button(render(), "addGame.title");
    assert.ok(add);
    add.props.onPress();
    const game = JSON.parse(pushed[0].params.game);
    assert.equal(game.title, "Example");
    assert.deepEqual(game.catalogPlatforms, []);
    payload = {id: 71, platforms: []};
    assert.equal(button(render(), "addGame.title"), undefined);
});

test("A local game edit saves by database ID when the catalog ID is empty", async () => {
    const element = (type, props) => ({type, props});
    const updates = [];
    const alerts = [];
    let arrayStateIndex = 0;
    const {default: ModalEdit} = load("app/(modals)/modalEdit.tsx", {
        ...modalMocks,
        "@/components/LocalGamePhotos": {__esModule: true, default: "photos"},
        "@/constants/layout": {screenContent: {}},
        react: {
            useState: initial => {
                const value = typeof initial === "function" ? initial() : initial;
                if (Array.isArray(value)) {
                    arrayStateIndex += 1;
                    return [arrayStateIndex === 2 ? ["new-group"] : value, () => {}];
                }
                return [value, () => {}];
            },
            useRef: initial => ({current: initial}),
            useEffect: () => {},
            useCallback: callback => callback,
        },
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {Alert: {alert: title => alerts.push(title)}, Platform: {OS: "test"}, Keyboard: {dismiss() {}}, StyleSheet: {create: value => value}},
        "expo-router": {
            useLocalSearchParams: () => ({game: JSON.stringify({db_id: "local-id", game_id: "", title: "Mirrored game", status: "playing"})}),
            useRouter: () => ({back() {}}),
        },
        "expo-symbols": {},
        "expo-haptics": {},
        "@react-native-community/datetimepicker": {},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/localMode": {useLocalMode: () => ({activeSource: "local", document: {platforms: []}})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/components/AccountModal": {},
        "@/components/SelectMenu": {},
        "@/hooks/useUserGames": {useUserGames: () => ({updateGame: async (...args) => updates.push(args)})},
        "@/context/GroupsContext": {useGroups: () => ({groups: [], getGroupsForGame: () => [{id: "old-group"}]})},
        "@/common/StatusCommons": statusCommons,
        "@/common/ProgressSources": {PROGRESS_MODES: []},
    });
    findElement(ModalEdit(), node => node.props?.accessibilityLabel === "editGame.saveA11y").props.onPress();
    await Promise.resolve();
    assert.equal(updates[0][0], "local-id");
    assert.equal(updates[0][1].status, "playing");
    assert.deepEqual(updates[0][2], {add: ["new-group"], remove: ["old-group"]});
    assert.deepEqual(alerts, []);
});

test("Editing a deleted cloud game explains the failure without updating groups", async () => {
    const element = (type, props) => ({type, props});
    class GameNotFoundError extends Error {}
    const alerts = [];
    let closed = false;
    const {default: ModalEdit} = load("app/(modals)/modalEdit.tsx", {
        ...modalMocks,
        "@/components/LocalGamePhotos": {__esModule: true, default: "photos"},
        "@/constants/layout": {screenContent: {}},
        react: {
            useState: value => {
                const initial = typeof value === "function" ? value() : value;
                return [Array.isArray(initial) ? [] : initial, () => {}];
            },
            useRef: initial => ({current: initial}),
            useEffect: () => {},
            useCallback: callback => callback,
        },
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {Alert: {alert: (...args) => alerts.push(args)}, Platform: {OS: "test"}, Keyboard: {dismiss() {}}, StyleSheet: {create: value => value}},
        "expo-router": {
            useLocalSearchParams: () => ({game: JSON.stringify({db_id: "deleted", game_id: "42", title: "Game", status: "playing"})}),
            useRouter: () => ({back: () => { closed = true; }}),
        },
        "expo-symbols": {}, "expo-haptics": {}, "@react-native-community/datetimepicker": {},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/localMode": {useLocalMode: () => ({activeSource: "cloud"})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/components/AccountModal": {}, "@/components/SelectMenu": {},
        "@/hooks/useUserGames": {GameNotFoundError, useUserGames: () => ({updateGame: async () => { throw new GameNotFoundError(); }})},
        "@/context/GroupsContext": {useGroups: () => ({
            groups: [], getGroupsForGame: () => [{id: "old-group"}],
            removeGameFromGroup: () => assert.fail("Changed groups for a deleted game"),
        })},
        "@/common/StatusCommons": statusCommons,
        "@/common/ProgressSources": {PROGRESS_MODES: []},
    });
    await findElement(ModalEdit(), node => node.props?.accessibilityLabel === "editGame.saveA11y").props.onPress();
    assert.equal(alerts.length, 1);
    assert.deepEqual(alerts[0].slice(0, 2), ["gameDetails.notFound", "editGame.gameRemoved"]);
    alerts[0][2][0].onPress();
    assert.equal(closed, true);
});

test("Cloud client starts lazily and its transport is unavailable in local mode", async context => {
    let active = false;
    let created = 0;
    let transport;
    let networkCalls = 0;
    context.mock.method(globalThis, "fetch", async () => { networkCalls++; return Response.json({}); });
    const {supabase} = load("services/supabase.ts", {
        "@supabase/supabase-js": {createClient: (_url, _key, options) => {
            created++;
            transport = options.global.fetch;
            return {from: table => table};
        }},
        "@/context/settings": {isCloudSourceAvailable: () => active},
        "./authSession": {},
        "@react-native-async-storage/async-storage": {},
        "@/constants/env": {SUPABASE_URL: "https://test.invalid", SUPABASE_ANON_KEY: "fake"},
    });
    assert.equal(created, 0);
    assert.throws(() => supabase.from("games"), /cloudUnavailable/);
    assert.equal(created, 0);
    active = true;
    assert.equal(supabase.from("games"), "games");
    assert.equal(supabase.from("groups"), "groups");
    assert.equal(created, 1);
    await transport("https://test.invalid");
    active = false;
    await assert.rejects(transport("https://test.invalid"), /cloudUnavailable/);
    assert.equal(networkCalls, 1);
});

function mountLocalMode(local, storage, settings, auth = {}, mirror = {}) {
    const element = (type, props, key) => ({type, props, key});
    const hooks = [];
    let index = 0;
    function nextHook(initial) {
        if (index === hooks.length) hooks.push(initial);
        return hooks[index++];
    }
    const {LocalModeProvider} = load("context/localMode.tsx", {
        "expo-sqlite": {SQLiteProvider: "sqlite"},
        "@/services/localDatabase": storage, "@/services/localData": local,
        "@/services/localMirror": mirror, "@/services/igdbApi": {}, "@/common/StatusCommons": {},
        "@/context/theme": {}, "@/context/auth": {useAuth: () => auth},
        "@/context/settings": {useSettings: () => settings, isCloudSourceAvailable: () => settings.activeSource === "cloud"},
        "react-native": {},
        "react/jsx-runtime": {jsx: element, jsxs: element},
        react: {
            createContext: () => ({Provider: "local"}), useMemo: callback => callback(), useSyncExternalStore: (_, snapshot) => snapshot(),
            useEffect() {}, useLayoutEffect: effect => effect(), useCallback: callback => callback, useRef: current => nextHook({current}),
            useState: initial => {
                const hook = nextHook({value: initial});
                return [hook.value, update => { hook.value = typeof update === "function" ? update(hook.value) : update; }];
            },
        },
    });
    return () => {
        index = 0;
        const {props} = LocalModeProvider({children: "cloud app"});
        const [provider, app] = props.children;
        return {provider, app: app.props.children, mode: props.value};
    };
}

test("Profile changes let pending mirror reads finish and isolate forms during cloud authentication", async () => {
    const {data, storage} = fixture();
    await data.editLocalDocument(doc => {
        doc.mirrors = {user: {enabled: true, games: {}, groups: {}, links: {}}};
    });
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const settings = {activeSource: "cloud", localModeEnabled: true,
        setActiveSource: async source => { settings.activeSource = source; }};
    const auth = {phase: "ready", session: {user: {id: "user"}}, knownCloudUserId: "user"};
    let syncs = 0;
    const render = mountLocalMode(data, storage, settings, auth, {
        syncLocalMirror: async () => { syncs++; await pending; },
    });
    const cloud = render().mode;
    cloud.requestMirrorRefresh();
    const switching = cloud.switchSource();
    await Promise.resolve();
    assert.equal(syncs, 1);
    assert.equal(settings.activeSource, "cloud");
    assert.equal(render().mode.changingSource, true);
    finish();
    await switching;
    assert.equal(settings.activeSource, "local");
    assert.equal(render().mode.changingSource, false);
    auth.phase = "guest";
    auth.session = null;
    await render().mode.switchSource();
    auth.phase = "starting";
    assert.equal(render().mode.switchingToCloud, true);
    assert.equal(render().mode.activeSource, "local");
    auth.phase = "mfa";
    assert.equal(render().mode.switchingToCloud, false);
    assert.equal(render().mode.returnToCloudProfile, true);
    auth.phase = "ready";
    assert.equal(render().mode.activeSource, "cloud");
});

test("A failed SQLite open keeps the cloud app mounted and retry opens the database again", async () => {
    const {db, data, reopen, storage} = fixture();
    await data.setLocalProfile({name: "Iva", profileUrl: ""});
    const local = reopen(false);
    const render = mountLocalMode(local, storage, {activeSource: "cloud", localModeEnabled: false});
    const first = render();
    assert.equal(first.app, "cloud app");
    first.provider.props.onError(new Error("Cannot open database"));
    assert.equal(local.getLocalState().error, false);
    await new Promise(resolve => setImmediate(resolve));
    const failed = render();
    assert.equal(failed.app, "cloud app");
    assert.equal(failed.mode.storageIssue, "open");
    await assert.rejects(failed.mode.switchSource(), /localOpen/);
    await assert.rejects(local.deleteLocalProfile(), /localOpen/);
    failed.mode.retryStorage();
    const retry = render();
    assert.notEqual(retry.provider.key, first.provider.key);
    assert.equal(retry.app, "cloud app");
    await retry.provider.props.onInit(db);
    assert.equal(render().mode.storageError, false);
    assert.equal(render().mode.document.profile.name, "Iva");
});

test("Enabling local settings gives access to recovery without loading the damaged library", async () => {
    const element = (type, props) => ({type, props});
    const settings = {localModeEnabled: false, setLocalModeEnabled: async enabled => { settings.localModeEnabled = enabled; }};
    let page;
    const {default: Settings} = load("app/settings.tsx", {
        "@/context/auth": {useAuth: () => ({})}, "@/services/localPhotos": {},
        react: {useState: value => [value, () => {}], useEffect() {}},
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {StyleSheet: {create: value => value}, Pressable: "pressable", Alert: {alert: assert.fail}},
        "expo-router": {useRouter: () => ({push: path => { page = path; }})}, "expo-symbols": {},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/components/ScreenViewport": {}, "@/constants/layout": {screenContent: {}},
        "@/components/AccentColorPicker": {}, "@/components/SelectMenu": {},
        "@/context/theme": {useTheme: () => ({themeColors: {}})}, "@/context/settings": {useSettings: () => settings},
        "@/services/localData": {loadLocalData: async () => { throw new Error("localDocument"); }},
    });
    await findElement(Settings(), node => node.props?.accessibilityLabel === "settings.localMode.enable").props.onValueChange(true);
    findElement(Settings(), node => node.type === "pressable").props.onPress();
    assert.equal(page, "/settings/local-mode");
});

test("The local-mode switch opens credential setup once and restores the selected profile", async () => {
    const storage = new Map();
    const asyncStorage = {
        getItem: async key => storage.get(key) ?? null,
        multiGet: async keys => keys.map(key => [key, storage.get(key) ?? null]),
        setItem: async (key, value) => { storage.set(key, value); },
        multiSet: async pairs => { for (const [key, value] of pairs) storage.set(key, value); },
    };
    async function mount() {
        const hooks = [];
        let index = 0;
        const {SettingsProvider, isCloudSourceAvailable} = load("context/settings.tsx", {
            "@react-native-async-storage/async-storage": {__esModule: true, default: asyncStorage},
            "@/utils/i18n": {getCurrentLanguage: () => "en", changeLanguage: () => {}},
            "@/services/foilTextures": {preloadFoilTextures: () => assert.fail("TCG textures loaded while disabled")},
            "react/jsx-runtime": {jsx: (_type, props) => props},
            react: {
                createContext: () => ({Provider: "settings"}),
                useState: initial => {
                    const i = index++;
                    hooks[i] ??= {value: initial};
                    return [hooks[i].value, value => { hooks[i].value = value; }];
                },
                useRef: initial => hooks[index++] ??= {current: initial},
                useEffect: effect => { hooks[index++] ??= {cleanup: effect()}; },
                useCallback: callback => callback,
                useMemo: factory => factory(),
            },
        });
        const render = () => {
            index = 0;
            return SettingsProvider({children: null}).value;
        };
        render();
        await Promise.resolve();
        return {render, isCloudSourceAvailable};
    }
    const accountFree = await mount();
    assert.equal(accountFree.render().claimLocalModeOnboarding(), false);
    await accountFree.render().activateLocalMode();
    assert.equal(accountFree.render().activeSource, "local");
    assert.equal(accountFree.render().claimLocalModeOnboarding(), true);
    assert.equal(accountFree.render().claimLocalModeOnboarding(), false);
    const afterOnboarding = await mount();
    assert.equal(afterOnboarding.render().claimLocalModeOnboarding(), false);
    storage.clear();

    const first = await mount();
    assert.equal(first.render().activeSource, "cloud");
    assert.equal(await first.render().setLocalModeEnabled(true), true);
    await first.render().setActiveSource("local");
    assert.equal(first.render().activeSource, "local");
    assert.equal(first.isCloudSourceAvailable(), false);
    const restarted = await mount();
    assert.equal(restarted.render().localModeEnabled, true);
    assert.equal(restarted.render().activeSource, "local");
    await restarted.render().setLocalModeEnabled(false);
    assert.equal(restarted.render().activeSource, "cloud");
    assert.equal(storage.get("activeSource"), "cloud");
    assert.equal(await restarted.render().setLocalModeEnabled(true), false);
    await restarted.render().setLocalModeEnabled(false);
    await restarted.render().activateLocalMode();
    assert.equal(restarted.render().activeSource, "local");
    assert.equal(restarted.isCloudSourceAvailable(), false);
    const reopened = await mount();
    assert.equal(reopened.render().localModeEnabled, true);
    assert.equal(reopened.render().activeSource, "local");
    await reopened.render().setActiveSource("cloud");
    assert.equal(reopened.render().localModeEnabled, true);
    assert.equal(reopened.isCloudSourceAvailable(), true);
});

function legacyDocument() {
    return {
        schemaVersion: 1,
        profile: {name: "Šime 🎮", profileUrl: "https://example.org/avatar.png"},
        platforms: ["PC", "Steam Deck"],
        platformColors: {Removed: "#123456", "Steam Deck": "#abcdef"},
        games: Array.from({length: 1001}, (_, index) => game("Game " + index, {
            db_id: String(index), notes: "It's fun", progress_mode: "pokedex", progress_value: 1, progress_total: 100,
            screenshot_urls: ["https://example.org/1.jpg"],
        })),
        groups: [{id: "group", name: "Favorites", type: "collection", rating: null, created_at: null}],
        game_groups: [{id: "link", game_id: "1000", group_id: "group"}],
        mirrors: {account: {enabled: true, games: {cloud: {id: "1000", version: "v1"}}, groups: {}, links: {}}},
    };
}

test("Legacy migration commits all tables in batches of 500, verifies the copy and only then removes JSON", async () => {
    const doc = legacyDocument();
    const {db, data, legacy, reopen} = fixture(JSON.stringify(doc));
    assert.deepEqual(await data.loadLocalData(), doc);
    assert.equal(legacy(), undefined);
    assert.equal(db.db.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
    assert.equal(db.db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    assert.equal(db.transactionCount(), 1);
    const batches = db.writes.filter(write => write.sql.startsWith("INSERT INTO games "));
    assert.deepEqual(batches.map(batch => batch.params.length / 3), [500, 500, 1]);
    assert.deepEqual(await reopen().loadLocalData(), doc);
    assert.equal(db.transactionCount(), 1);
    assert.ok(data.getLocalState().size > 0);
});

test("A disk failure in the second batch rolls back schema and rows. A retry migrates the original JSON", async () => {
    const doc = legacyDocument();
    const json = JSON.stringify(doc);
    const {db, data, legacy} = fixture(json, 5);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(data.getLocalState().error, true);
    assert.equal(legacy(), json);
    assert.equal(db.db.prepare("PRAGMA user_version").get().user_version, 0);
    assert.equal(db.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get().n, 0);
    assert.deepEqual(await data.loadLocalData(), doc);
    assert.equal(legacy(), undefined);
});

test("Unreadable or lossy JSON cannot be replaced with a partial or empty database", async () => {
    for (const json of ["{", JSON.stringify({...legacyDocument(), unknownField: 42})]) {
        const {data, legacy, db} = fixture(json);
        await assert.rejects(data.loadLocalData());
        assert.equal(legacy(), json);
        assert.equal(data.getLocalState().document, null);
        assert.equal(db.db.prepare("PRAGMA user_version").get().user_version, 0);
    }
});

test("A confirmed reset or restore can recover from invalid JSON only after a successful commit", async () => {
    for (const reset of [true, false]) {
        const {data, legacy, db, saved} = fixture("{");
        await assert.rejects(data.loadLocalData());
        const before = data.getLocalState();
        assert.equal(before.issue, "data");
        const doc = legacyDocument();
        const replace = () => reset ? data.deleteLocalProfile() : data.restoreLocalBackup(doc);
        db.failNext(2);
        await assert.rejects(replace(), /disk/);
        assert.equal(legacy(), "{");
        assert.equal(data.getLocalState(), before);
        assert.equal(db.db.prepare("PRAGMA user_version").get().user_version, 0);
        await replace();
        const expected = reset ? {
            schemaVersion: 1, profile: {name: "", profileUrl: ""}, platforms: data.LOCAL_PLATFORMS,
            games: [], groups: [], game_groups: [],
        } : doc;
        assert.deepEqual(await saved(), expected);
        assert.deepEqual(await data.loadLocalData(), expected);
        assert.equal(data.getLocalState().resetRevision, 1);
        assert.equal(data.getLocalState().error, false);
        assert.equal(legacy(), undefined);
    }
});

test("Replacing damaged SQLite records rolls back on failure and does not require reading them first", async () => {
    const {db, data, reopen, saved} = fixture();
    await data.addLocalGame(game("Original", {status: "paused"}));
    const valid = await saved();
    db.db.exec("UPDATE games SET data=json_set(data,'$.title',42)");
    const broken = reopen();
    await assert.rejects(broken.loadLocalData(), /localDocument/);
    assert.equal(broken.getLocalState().issue, "data");
    db.failNext();
    await assert.rejects(broken.restoreLocalBackup(valid), /disk/);
    assert.equal(db.db.prepare("SELECT title FROM games").get().title, "42");
    await broken.restoreLocalBackup(valid);
    assert.deepEqual(await reopen().loadLocalData(), valid);
    db.db.exec("DELETE FROM profile");
    const missing = reopen();
    await assert.rejects(missing.loadLocalData());
    await missing.deleteLocalProfile();
    assert.deepEqual((await saved()).games, []);
});

test("A confirmed restore repairs missing tables in a recognized database atomically", async () => {
    const {db, data, reopen, saved} = fixture();
    await data.addLocalGame(game("Survivor", {status: "playing"}));
    const valid = await saved();
    db.db.exec("DROP TABLE profile");
    const damaged = reopen();
    await assert.rejects(damaged.loadLocalData(), /no such table/);
    db.failNext(2);
    await assert.rejects(damaged.restoreLocalBackup(valid), /disk/);
    assert.equal(db.db.prepare("SELECT title FROM games").get().title, "Survivor");
    assert.equal(db.db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='profile'").get().n, 0);
    await damaged.restoreLocalBackup(valid);
    assert.deepEqual(await saved(), valid);
    assert.equal(db.db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
});

test("Tracker colors survive migration, editing and backup without changing other trackers", async () => {
    const {data, db, saved, reopen} = fixture();
    await data.addLocalTracker("Cards");
    db.db.exec("DROP TABLE posters; ALTER TABLE profile DROP COLUMN avatar; DROP TABLE screenshots; ALTER TABLE trackers DROP COLUMN color; PRAGMA user_version=1");
    const old = await saved();
    const restarted = reopen();
    assert.deepEqual(await restarted.loadLocalData(), old);
    assert.equal(db.db.prepare("PRAGMA user_version").get().user_version, 4);
    await restarted.addLocalTracker("Stamps", "#123456");
    const key = old.trackers[0].key;
    await restarted.setLocalTrackerColor(key, "#BADA55");
    await assert.rejects(restarted.setLocalTrackerColor(key, "red"));
    const backup = await saved();
    assert.deepEqual(backup.trackers.map(item => item.color), ["#BADA55", "#123456"]);
    await restarted.restoreLocalBackup(old);
    assert.deepEqual(await saved(), old);
    await restarted.restoreLocalBackup(backup);
    assert.deepEqual(await reopen().loadLocalData(), backup);
});

test("Local achievement trackers support only valid counts, reject duplicate names and protect used trackers", async () => {
    const {data, saved, db} = fixture();
    await data.addLocalTracker(" Cards ");
    const {key, label} = (await saved()).trackers[0];
    assert.equal(label, "Cards");
    await assert.rejects(data.addLocalTracker("cards"), /trackerName/);
    await assert.rejects(data.addLocalTracker("Pokédex"), /trackerName/);
    await assert.rejects(data.addLocalTracker(" "), /trackerName/);
    await assert.rejects(data.editLocalDocument(doc => { doc.trackers[0].kind = "percent"; }));
    for (const [value, total] of [[-1, 100], [101, 100], [0, 0], [1.5, 2], [1, undefined], [undefined, 1]]) {
        await assert.rejects(data.addLocalGame(game("Bad", {progress_mode: key, progress_value: value, progress_total: total})));
    }
    const card = await data.addLocalGame(game("Cards", {progress_mode: key, progress_value: 0, progress_total: 100}));
    await data.updateLocalGame(card.db_id, {progress_value: 1});
    await assert.rejects(data.removeLocalTracker(key), /trackerInUse/);
    assert.equal(progress.progressLabel(key, 1, 100), "1/100 ( 1% )");
    assert.equal((await saved()).games.length, 1);
    const row = db.db.prepare("SELECT progress_value, progress_total, progress_mode FROM games").get();
    assert.deepEqual({...row}, {progress_value: 1, progress_total: 100, progress_mode: key});
    await data.deleteLocalGame(card.db_id);
    await data.removeLocalTracker(key);
    assert.deepEqual((await saved()).trackers, []);
});

test("A standalone VACUUM export is shared by file URL and can restore the full library from Files", async () => {
    const {db, data, fileSystem, directory, saved, storage} = fixture(JSON.stringify(legacyDocument()));
    const file = join(directory, "Files.db");
    let shared;
    let cancel = true;
    const api = load("services/localBackup.ts", {
        "@/services/localDatabase": storage,
        "@/services/localData": data,
        "expo-file-system/legacy": fileSystem,
        "react-native": {Share: {share: async ({url}) => {
            assert.match(url, /^file:.*Gamenote-.*\.db$/);
            assert.equal(db.db.prepare("PRAGMA wal_checkpoint(PASSIVE)").get().log, 0);
            shared = fileURLToPath(url);
            copyFileSync(shared, file);
        }}},
        "expo-document-picker": {getDocumentAsync: async options => {
            assert.equal(options.copyToCacheDirectory, true);
            if (cancel) return {canceled: true};
            const copy = join(directory, "picked.db");
            copyFileSync(file, copy);
            return {canceled: false, assets: [{uri: pathToFileURL(copy).href, name: "Files.db"}]};
        }},
        "expo-sqlite": {openDatabaseAsync: async (name, options, folder) => sqlite(join(fileURLToPath(folder), name))},
    });
    await data.addLocalTracker("Cards");
    await data.setLocalProfile({name: "Owner", profileUrl: ""}, await photo(9).bytes());
    await data.updateLocalGame("1000", {}, undefined, {poster: photo(7), added: [photo(5), photo(8)], removed: []});
    const expected = await saved();
    await api.exportBackup();
    assert.ok(!existsSync(shared));
    await data.deleteLocalProfile();
    assert.equal(await api.importBackup(), false);
    assert.equal((await saved()).games.length, 0);
    cancel = false;
    const before = data.getLocalState();
    assert.equal(await api.importBackup(async (name, count) => {
        assert.equal(name, "Files.db");
        assert.equal(count, 1001);
        return false;
    }), false);
    assert.equal(data.getLocalState(), before);
    db.failNext(3);
    await assert.rejects(api.importBackup(async () => true), /disk/);
    assert.equal(data.getLocalState(), before);
    assert.deepEqual(await saved(), before.document);
    assert.equal(await api.importBackup(async () => true), true);
    assert.deepEqual(await saved(), expected);
    assert.deepEqual(data.getLocalState().document, expected);
    assert.equal(data.getLocalState().resetRevision, before.resetRevision + 1);
    assert.deepEqual(await photosFor(data, "1000"), [5, 8]);
    assert.deepEqual(await posterFor(data, "1000"), await photo(7).bytes());
    assert.deepEqual(data.getLocalState().avatar, await photo(9).bytes());
    assert.ok(existsSync(file));
});

test("An invalid backup cannot change the active library or notify subscribers", async () => {
    const {data, directory, saved, storage} = fixture();
    await data.addLocalGame(game("Original"));
    const path = join(directory, "invalid.db");
    await data.createLocalBackup(path);
    const source = sqlite(path);
    const original = await saved();
    let changes = 0;
    const unsubscribe = data.subscribeLocalData(() => { changes++; });
    try {
        for (const sql of ["PRAGMA user_version=9", "PRAGMA user_version=4; UPDATE games SET data=json_set(data,'$.status','unknown')",
            "UPDATE games SET data=json_set(data,'$.status','playing','$.title',42)",
            "PRAGMA application_id=0; UPDATE games SET data=json_set(data,'$.title','Valid')"]) {
            source.db.exec("PRAGMA query_only=OFF;" + sql);
            await assert.rejects(storage.readBackup(source).then(data.restoreLocalBackup));
            assert.equal(changes, 0);
            assert.deepEqual(await saved(), original);
        }
    } finally {
        unsubscribe();
        await source.closeAsync();
    }
});

test("A leftover JSON after commit is cleaned up without reimporting or overwriting newer SQLite rows", async () => {
    const original = JSON.stringify(legacyDocument());
    const {fileSystem, legacy, reopen, data, db} = fixture(original);
    const remove = fileSystem.deleteAsync;
    fileSystem.deleteAsync = async () => { throw new Error("interrupted"); };
    await data.loadLocalData();
    assert.equal(legacy(), original);
    fileSystem.deleteAsync = remove;
    const restarted = reopen();
    await restarted.loadLocalData();
    assert.equal(legacy(), undefined);
    assert.equal(db.transactionCount(), 1);
    const writes = db.writes.length;
    await restarted.updateLocalGame("501", {notes: "Changed"});
    assert.equal(db.writes.length, writes + 1);
    assert.equal(db.writes.at(-1).params[0], "501");
    fileSystem.getInfoAsync = async () => ({exists: true});
    fileSystem.readAsStringAsync = async () => original;
    let deleted = false;
    fileSystem.deleteAsync = async () => { deleted = true; };
    assert.equal((await reopen().loadLocalData()).games[501].notes, "Changed");
    assert.equal(deleted, false);
});

test("Confirmed profile deletion clears a stale JSON, even after newer SQLite edits", async () => {
    const original = JSON.stringify(legacyDocument());
    const {fileSystem, legacy, reopen, data, db, saved} = fixture(original);
    const remove = fileSystem.deleteAsync;
    fileSystem.deleteAsync = async () => { throw new Error("interrupted"); };
    await data.updateLocalGame("501", {notes: "Newer"});
    assert.equal(data.getLocalState().legacyRemaining, true);
    fileSystem.deleteAsync = remove;
    const restarted = reopen();
    assert.equal((await restarted.loadLocalData()).games[501].notes, "Newer");
    assert.equal(legacy(), original);
    db.failNext();
    await assert.rejects(restarted.deleteLocalProfile(), /disk/);
    assert.equal(legacy(), original);
    assert.equal((await saved()).games[501].notes, "Newer");
    await restarted.deleteLocalProfile();
    assert.equal(legacy(), undefined);
    assert.equal(restarted.getLocalState().legacyRemaining, false);
    assert.equal((await reopen().loadLocalData()).games.length, 0);
});

test("Failure to delete a legacy file after recovery can be retried without resetting the restored profile", async () => {
    const {fileSystem, legacy, data, db, saved} = fixture("{");
    const remove = fileSystem.deleteAsync;
    fileSystem.deleteAsync = async () => { throw new Error("interrupted"); };
    await assert.rejects(data.loadLocalData());
    await data.deleteLegacyFile();
    assert.equal(legacy(), "{");
    const doc = legacyDocument();
    await data.restoreLocalBackup(doc);
    assert.equal(data.getLocalState().legacyRemaining, true);
    assert.deepEqual(await data.loadLocalData(), doc);
    const screen = localSettings(data.getLocalState(), data);
    screen.button("deleteLegacy").props.onPress();
    assert.equal(legacy(), "{");
    fileSystem.deleteAsync = remove;
    screen.actions()[1].onPress();
    await data.loadLocalData();
    assert.equal(legacy(), undefined);
    assert.equal(data.getLocalState().legacyRemaining, false);
    assert.deepEqual(await saved(), doc);
    assert.equal(db.transactionCount(), 1);
});

test("An unsupported schema version cannot be downgraded by local initialization or reset", async () => {
    const {db, data, reopen} = fixture();
    await data.addLocalGame(game("Future game"));
    db.db.exec("PRAGMA user_version=9");
    const restarted = reopen();
    await assert.rejects(restarted.loadLocalData(), /localVersion/);
    assert.equal(restarted.getLocalState().issue, "version");
    await assert.rejects(restarted.deleteLocalProfile(), /localVersion/);
    await assert.rejects(restarted.restoreLocalBackup(legacyDocument()), /localVersion/);
    assert.equal(db.db.prepare("PRAGMA user_version").get().user_version, 9);
    assert.equal(db.db.prepare("SELECT title FROM games").get().title, "Future game");
});

test("A legacy file lookup failure cannot hide a valid SQLite library", async () => {
    const {fileSystem, reopen, data, db} = fixture();
    await data.addLocalGame(game("Visible"));
    const before = db.transactionCount();
    fileSystem.getInfoAsync = async () => { throw new Error("unavailable"); };
    const restarted = reopen();
    assert.equal((await restarted.loadLocalData()).games[0].title, "Visible");
    assert.equal(restarted.getLocalState().error, false);
    assert.equal(db.transactionCount(), before);
});

test("A foreign or unversioned nonempty database cannot be replaced during recovery", async () => {
    const {db, data, reopen} = fixture();
    await data.addLocalGame(game("Preserved"));
    for (const version of [1, 0]) {
        db.db.exec("PRAGMA application_id=0; PRAGMA user_version=" + version);
        const restarted = reopen();
        await assert.rejects(restarted.loadLocalData(), /localVersion/);
        await assert.rejects(restarted.deleteLocalProfile(), /localVersion/);
        await assert.rejects(restarted.restoreLocalBackup(legacyDocument()), /localVersion/);
        assert.equal(db.db.prepare("SELECT title FROM games").get().title, "Preserved");
    }
});

test("Cloud-only startup defers existing SQLite rows but always migrates legacy data", async () => {
    const {db, data, reopen} = fixture();
    await data.addLocalGame(game("Offline"));
    const startup = reopen(false);
    const getAll = db.getAllAsync;
    let reads = 0;
    db.getAllAsync = async sql => { reads++; return getAll(sql); };
    await startup.initializeLocalData(db, true);
    assert.equal(reads, 0);
    assert.equal((await startup.loadLocalData()).games[0].title, "Offline");
    assert.ok(reads > 0);
    const legacy = fixture(JSON.stringify(legacyDocument()), undefined, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(legacy.legacy(), undefined);
    assert.equal(legacy.data.getLocalState().document.games.length, 1001);
});

test("An isolated local edit reuses unrelated records and a failed edit preserves all previous references", async () => {
    const {data, failNext, saved, db} = fixture();
    const first = await data.addLocalGame(game("First"));
    await data.addLocalGame(game("Second"));
    const original = await data.loadLocalData();
    await data.setLocalProfile({name: "Iva", profileUrl: ""});
    const renamed = await data.loadLocalData();
    assert.equal(renamed.games, original.games);
    const writes = db.writes.length;
    await data.updateLocalGame(first.db_id, {notes: "Edited"});
    const edited = await data.loadLocalData();
    assert.equal(db.writes.length, writes + 1);
    assert.equal(renamed.games[0].notes, undefined);
    assert.equal(edited.games[1], original.games[1]);
    assert.equal(edited.groups, original.groups);
    failNext();
    await assert.rejects(data.updateLocalGame(first.db_id, {title: "Failed"}), /disk/);
    assert.equal(await data.loadLocalData(), edited);
    assert.equal((await saved()).games[0].title, "First");
    await assert.rejects(data.editLocalDocument(doc => {
        doc.games[0].notes = "Discard";
        throw new Error("cancel");
    }), /cancel/);
    assert.equal(edited.games[0].notes, "Edited");
});

function photo(value) {
    return {uri: "file:///temporary/" + value, bytes: async () => Uint8Array.of(255, 216, value, 255, 217)};
}

async function photosFor(data, gameId) {
    const photos = [];
    await data.readLocalScreenshots(gameId, async (id, bytes) => {
        assert.ok(bytes instanceof Uint8Array);
        photos.push(bytes[2]);
    }, new AbortController().signal);
    return photos;
}

test("V2 upgrades without changing remote links and new attachments stay out of the startup document", async () => {
    const {db, data, reopen, saved} = fixture();
    const urls = ["https://example.org/one.jpg"];
    const item = await data.addLocalGame(game("Legacy", {screenshot_urls: urls}));
    db.db.exec("DROP TABLE posters; ALTER TABLE profile DROP COLUMN avatar; DROP TABLE screenshots; PRAGMA user_version=2");
    const previous = await saved();
    const upgraded = reopen();
    assert.deepEqual(await upgraded.loadLocalData(), previous);
    assert.equal(db.db.prepare("PRAGMA user_version").get().user_version, 4);
    await upgraded.updateLocalGame(item.db_id, {}, undefined, {added: [photo(7)], removed: []});
    const restarted = reopen();
    assert.deepEqual(await restarted.loadLocalData(), previous);
    assert.deepEqual(await photosFor(restarted, item.db_id), [7]);
});

test("Screenshot edits are atomic, scoped to one game and cascade on deletion", async () => {
    const {data, db} = fixture();
    const record = await data.addLocalGame(game("Local"), [], {added: [photo(1), photo(2)], removed: []});
    const other = await data.addLocalGame(game("Other"), [], {added: [photo(3)], removed: []});
    const missing = {bytes: async () => { throw new Error("unavailable"); }};
    await assert.rejects(data.addLocalGame(game("Failed"), [], {added: [photo(4), missing], removed: []}), /unavailable/);
    await assert.rejects(data.updateLocalGame(record.db_id, {title: "Failed"}, undefined,
        {added: [missing], removed: [1]}), /unavailable/);
    assert.deepEqual((await data.loadLocalData()).games.map(item => item.title), ["Local", "Other"]);
    assert.deepEqual(await photosFor(data, record.db_id), [1, 2]);
    await data.updateLocalGame(record.db_id, {}, undefined, {added: [photo(4)], removed: [1, 3]});
    assert.deepEqual(await photosFor(data, record.db_id), [2, 4]);
    assert.deepEqual(await photosFor(data, other.db_id), [3]);
    await data.deleteLocalGame(record.db_id);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM screenshots").get().n, 1);
    await data.deleteLocalProfile();
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM screenshots").get().n, 0);
});

function posterFor(data, id) {
    return data.readLocalPoster(id, new AbortController().signal);
}

test("V3 retains screenshots and supports an offline poster independent of the catalog image", async () => {
    const {data, db, reopen, saved} = fixture();
    const item = await data.addLocalGame(game("Cover", {image_url: "https://example.org/old.jpg"}), [],
        {added: [photo(1)], removed: []});
    db.db.exec("DROP TABLE posters; ALTER TABLE profile DROP COLUMN avatar; PRAGMA user_version=3");
    const previous = await saved();
    const upgraded = reopen();
    assert.deepEqual(await upgraded.loadLocalData(), previous);
    assert.deepEqual(await photosFor(upgraded, item.db_id), [1]);
    await upgraded.updateLocalGame(item.db_id, {}, undefined, {poster: photo(2), added: [], removed: []});
    const restarted = reopen();
    assert.deepEqual(await restarted.loadLocalData(), previous);
    assert.deepEqual(await posterFor(restarted, item.db_id), await photo(2).bytes());
    await restarted.updateLocalGame(item.db_id, {}, undefined, {poster: photo(3), added: [], removed: []});
    db.failNext();
    await assert.rejects(restarted.updateLocalGame(item.db_id, {}, undefined, {poster: null, added: [], removed: []}), /disk/);
    assert.deepEqual(await posterFor(restarted, item.db_id), await photo(3).bytes());
    await restarted.updateLocalGame(item.db_id, {}, undefined, {poster: null, added: [], removed: []});
    assert.equal(await posterFor(restarted, item.db_id), undefined);
    assert.deepEqual(await photosFor(restarted, item.db_id), [1]);
    assert.deepEqual(await saved(), previous);
    await restarted.updateLocalGame(item.db_id, {}, undefined, {poster: photo(4), added: [], removed: []});
    await restarted.deleteLocalGame(item.db_id);
    assert.equal(db.db.prepare("SELECT count(*) AS n FROM posters").get().n, 0);
});

test("An initial account photo is downloaded once, stored offline and protected from late writes", async () => {
    const {data, reopen, db} = fixture();
    const user = {name: "Iva", profileUrl: ""};
    await data.copyInitialAvatar(photo(1).bytes);
    await data.copyInitialAvatar(() => assert.fail("overwrote the avatar"));
    await data.setLocalProfile(user);
    const restarted = reopen();
    await restarted.loadLocalData();
    assert.deepEqual(restarted.getLocalState().avatar, await photo(1).bytes());
    db.failNext();
    await assert.rejects(restarted.setLocalProfile(user, await photo(2).bytes()), /disk/);
    assert.deepEqual(restarted.getLocalState().avatar, await photo(1).bytes());
    await restarted.setLocalProfile(user, null);
    assert.equal(restarted.getLocalState().avatar, null);
    for (const reset of [false, true]) {
        let finish;
        const pending = restarted.copyInitialAvatar(() => new Promise(resolve => { finish = resolve; }));
        await new Promise(resolve => setImmediate(resolve));
        if (reset) await restarted.deleteLocalProfile();
        else await restarted.setLocalProfile(user, await photo(3).bytes());
        finish(await photo(4).bytes());
        await pending;
        assert.deepEqual(restarted.getLocalState().avatar, reset ? null : await photo(3).bytes());
        await restarted.setLocalProfile(user, null);
    }
});

test("The native picker selects one avatar or poster and multiple ordered screenshots", async () => {
    const {data} = fixture();
    const deleted = [];
    const downloads = [];
    let cancelled = true;
    const sizes = [];
    const options = [];
    const photos = load("services/localPhotos.ts", {
        "@/services/localData": data,
        "expo-file-system": {
            File: class {
                constructor(uri, name) { this.uri = name ? uri.uri + name : uri; this.exists = true; }
                delete() { deleted.push(this.uri); }
                bytes() { return photo(9).bytes(); }
                static async downloadFileAsync(url, file) { downloads.push(url); return file; }
            },
            Paths: {cache: {uri: "file:///cache/"}},
        },
        "expo-image-picker": {
            UIImagePickerPreferredAssetRepresentationMode: {Current: "current"},
            launchImageLibraryAsync: async config => {
                options.push(config);
                const assets = [{uri: "file:///cache/a"}];
                if (config.allowsMultipleSelection) assets.push({uri: "file:///cache/b"});
                return cancelled ? {canceled: true} : {canceled: false, assets};
            },
        },
        "expo-image-manipulator": {
            SaveFormat: {JPEG: "jpeg"},
            ImageManipulator: {manipulate: (uri, config) => {
                assert.equal(config.maxWidth, config.maxHeight);
                sizes.push(config.maxWidth);
                return {release() {}, renderAsync: async () => ({
                    release() {}, saveAsync: async ({format}) => ({uri: uri + "." + format}),
                })};
            }},
        },
    });
    assert.deepEqual(await photos.pickLocalPhotos("poster"), []);
    cancelled = false;
    assert.equal((await photos.pickLocalPhotos("avatar")).length, 1);
    assert.equal((await photos.pickLocalPhotos("poster")).length, 1);
    const shots = await photos.pickLocalPhotos("screenshots");
    assert.deepEqual(shots.map(item => item.uri), ["file:///cache/a.jpeg", "file:///cache/b.jpeg"]);
    assert.deepEqual(options.map(item => item.allowsMultipleSelection), [false, false, false, true]);
    assert.ok(options.every(item => item.mediaTypes.join() === "images"));
    assert.equal(options.at(-1).orderedSelection, true);
    assert.equal(deleted.length, 4);
    await photos.importCloudAvatar("file:///private/file.jpg");
    await photos.importCloudAvatar("https://images.example/avatar");
    await photos.importCloudAvatar("https://images.example/another");
    assert.deepEqual(downloads, ["https://images.example/avatar"]);
    assert.deepEqual(data.getLocalState().avatar, await photo(9).bytes());
    assert.deepEqual(sizes, [512, 1440, 2560, 2560, 512]);
    assert.equal(deleted.length, 6);
});

test("Local group metadata and memberships commit atomically", async () => {
    const {data, saved, failNext} = fixture();
    const first = await data.addLocalGame(game("First"));
    const second = await data.addLocalGame(game("Second"));
    const group = await data.createLocalGroup({name: "Group", rating: null, type: "collection"}, [first.db_id]);
    await data.updateLocalGroup(group.id, {name: "Updated"}, [second.db_id]);
    const updated = await data.loadLocalData();
    assert.equal(updated.groups[0].name, "Updated");
    assert.deepEqual(updated.game_groups.map(link => link.game_id), [second.db_id]);
    const before = await saved();
    failNext();
    await assert.rejects(data.updateLocalGroup(group.id, {name: "Failed"}, [first.db_id]));
    assert.deepEqual(await saved(), before);
});

test("Recap reads the web fixture from SQLite after reopening offline", async () => {
    const {data, reopen} = fixture();
    const {games, expected} = require("./fixtures/recap.json");
    await data.editLocalDocument(doc => {
        doc.games = games.map(g => ({...g, game_id: g.game_id ?? ""}));
    });
    const recap = load("services/recap/local.ts", {
        "./model": load("services/recap/model.ts", {}),
        "./names": load("services/recap/names.ts", {}),
    });
    const rows = await reopen().listLocalGames();
    const review = recap.localRecap(rows, expected.year);
    assert.deepEqual(review.totals, expected.totals);
    assert.deepEqual(review.favorites, expected.favorites);
    assert.deepEqual(review.surprises, expected.surprises);
});

test("Nepoznati status ostaje sačuvan pri migraciji bez slabljenja provjere backupa", async () => {
    const doc = legacyDocument();
    doc.games[0].status = "unknown";
    doc.games[1].status = "paused";
    assert.throws(() => validation.validateLocalDocument(doc), /localDocument/);
    const {data, legacy, reopen} = fixture(JSON.stringify(doc));
    const migrated = await data.loadLocalData();
    assert.equal(migrated.games[0].status, undefined);
    assert.equal(migrated.games[0].legacy_status, "unknown");
    assert.deepEqual(migrated.games.slice(1), doc.games.slice(1));
    assert.deepEqual(await reopen().loadLocalData(), migrated);
    assert.equal(legacy(), undefined);
    await data.updateLocalGame(migrated.games[0].db_id, {notes: "Edited"});
    assert.equal((await reopen().loadLocalData()).games[0].legacy_status, "unknown");
});

test("Zrcaljenje dopunjuje podatke za Recap bez zamjene lokalnih izmjena", async () => {
    const {data, saved, db} = fixture();
    const row = {id: "cloud-id", title: "Game", game_api_id: "42", status: "unknown"};
    const {supabaseRowToGame} = load("services/userGameRows.ts", {});
    const cached = [supabaseRowToGame(row)];
    const mirror = mirrorFixture(data, async table => {
        assert.notEqual(table, "games");
        return {data: [], error: null};
    }, cached);
    await mirror.syncLocalMirror("my-account", () => true, {name: "Cloud"});
    const [copy] = (await saved()).games;
    assert.equal(copy.legacy_status, "unknown");
    assert.equal(copy.status, undefined);
    assert.equal(cached[0].status, "unknown");
    await data.updateLocalGame(copy.db_id, {title: "Local edit", status: "paused", notes: "private"});
    const remote = {...row, created_at: "2026-03-05T13:00:00Z", catalog_id: "catalog-42"};
    const direct = mirrorFixture(data, async table => ({data: table === "games" ? [remote] : [], error: null}));
    await direct.syncLocalMirror("my-account", () => true);
    const [updated] = (await saved()).games;
    assert.equal(updated.db_id, copy.db_id);
    assert.equal(updated.title, "Local edit");
    assert.equal(updated.notes, "private");
    assert.equal(updated.status, "paused");
    assert.equal(updated.legacy_status, undefined);
    assert.equal(updated.created_at, remote.created_at);
    assert.equal(updated.catalog_id, remote.catalog_id);
    const writes = db.transactionCount();
    await direct.syncLocalMirror("my-account", () => true);
    await mirror.syncLocalMirror("my-account", () => true);
    assert.equal(db.transactionCount(), writes);
});

test("Prebacivanje čeka i zrcaljenje u redu, najdulje 600 ms", async context => {
    const {data, storage} = fixture();
    await data.editLocalDocument(doc => {
        doc.mirrors = {user: {enabled: true, games: {}, groups: {}, links: {}}};
    });
    context.mock.timers.enable({apis: ["setTimeout"]});
    const settings = {activeSource: "cloud", localModeEnabled: true,
        setActiveSource: async source => { settings.activeSource = source; }};
    const auth = {phase: "ready", session: {user: {id: "user"}}, knownCloudUserId: "user"};
    const reads = [];
    const render = mountLocalMode(data, storage, settings, auth, {
        syncLocalMirror: () => new Promise(resolve => reads.push(resolve)),
    });
    const cloud = render().mode;
    cloud.requestMirrorRefresh();
    context.mock.timers.tick(200);
    assert.equal(reads.length, 1);
    cloud.requestMirrorRefresh();
    const switching = cloud.switchSource();
    reads[0]();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads.length, 2);
    context.mock.timers.tick(599);
    assert.equal(settings.activeSource, "cloud");
    context.mock.timers.tick(1);
    await switching;
    assert.equal(settings.activeSource, "local");
    reads[1]();
});
