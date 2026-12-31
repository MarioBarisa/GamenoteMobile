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
        if (name === "@/components/SimilarGames") return {__esModule: true, default: "similar-games"};
        if (name === "@/components/AdditionalGameInfo") return {__esModule: true, default: "additional-info"};
        if (name === "@/components/GameMetadata" || name === "@/components/CatalogAdd") return {};
        if (name === "@/components/GameSeries") return load("components/GameSeries.tsx", imports);
        if (name === "@/hooks/useImpact") return {useImpact: () => () => {}};
        if (name === "@/services/catalogRequests") return load("services/catalogRequests.ts", {});
        if (name === "@/utils/catalog") return load("utils/catalog.ts", {});
        if (name === "@/hooks/useLibraryPreference") return {
            clearLibraryPreferences: imports[name]?.clearLibraryPreferences ?? (async () => {}),
            useLibraryPreference: () => ({scope: imports["@/context/localMode"].useLocalMode().activeSource, value: ""}),
        };
        if (name === "@/utils/library") return load("utils/library.ts", {});
        if (name === "@/hooks/useFormSave" || name === "@/hooks/useGameForm") {
            return load(name.slice(2) + (name.endsWith("Save") ? ".ts" : ".tsx"), {
                ...imports,
                "expo-router/react-navigation": {useHeaderHeight: () => 96},
                "@/context/settings": {useSettings: () => ({vibrationsEnabled: true})},
                react: {useRef: current => ({current}), ...imports.react},
                "react-native": {Keyboard: {dismiss() {}}, ...imports["react-native"]},
                "expo-router": {...imports["expo-router"], usePreventRemove: imports["expo-router"]?.usePreventRemove ?? (() => () => {}),
                    useRouter: () => ({back() {}, ...imports["expo-router"].useRouter()})},
                "expo-haptics": {NotificationFeedbackType: {Success: 1}, notificationAsync: async () => {}},
            });
        }
        assert.ok(name in imports, `Unexpected import: ${name}`);
        return imports[name];
    }, module, module.exports);
    return module.exports;
}

const expo = {uuid: {v4: randomUUID, v5: text => createHash("sha1").update(text).digest("hex"), namespace: {url: "url"}}};
const game = (title, metadata = {}) => ({title, game_id: "igdb-71", metacriticScore: 0, releaseDate: "", webPage: "", about: "", ...metadata});

const progress = load("common/ProgressSources.tsx", {});
const validation = load("services/localValidation.ts", {
    "@/common/ProgressSources": progress,
    "@/common/StatusCommons": load("common/StatusCommons.tsx", {}),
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
        getAllAsync: async (sql, params = []) => db.prepare(sql).all(...params).map(row => ({...row})),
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

function fixture(legacy = undefined, failAt = 0, defer = false) {
    const directory = mkdtempSync(join(tmpdir(), "gamenote-"));
    const path = join(directory, "gamenote.db");
    const db = sqlite(path);
    if (failAt) db.failNext(failAt);
    after(() => {
        db.db.close();
        rmSync(directory, {force: true, recursive: true});
    });
    const fileSystem = {
        documentDirectory: "file:///local/Documents/",
        cacheDirectory: pathToFileURL(directory).href + "/",
        getFreeDiskStorageAsync: async () => 1e10,
        makeDirectoryAsync: async uri => mkdirSync(fileURLToPath(uri)),
        copyAsync: async ({from, to}) => copyFileSync(fileURLToPath(from), fileURLToPath(to)),
        getInfoAsync: async uri => uri.endsWith(".db")
            ? {exists: existsSync(fileURLToPath(uri)), size: readFileSync(fileURLToPath(uri)).length}
            : {exists: legacy !== undefined},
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
        "@/services/backupPhoto": {verifyPhoto: async data => {
            if (data[0] !== 255 || data[1] !== 216 || data.at(-2) !== 255 || data.at(-1) !== 217) throw Error("localBackup");
        }},
        "expo-file-system/legacy": fileSystem,
        "@/services/localValidation": validation,
    });
    /** @returns {typeof import("../services/localData")} */
    const reopen = (initialize = true) => {
        const data = load("services/localData.ts", {
            expo,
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
    return {data: reopen(), reopen, failNext: db.failNext, saved, db, directory, fileSystem, storage, legacy: () => legacy};
}

const mirrorRows = load("services/userGameRows.ts", {});

function mirrorFixture(data, readPage, recent = null) {
    const supabase = {from: table => ({select: (fields, options) => ({eq: (column, user) => {
        assert.equal(column, "user_id");
        assert.equal(user, "my-account");
        assert.equal(options.count, "exact");
        if (options.head) {
            assert.equal(fields, "id");
            return {in: async (key, ids) => {
                assert.equal(key, "id");
                assert.ok(ids.length > 0 && ids.length <= 50);
                const result = await readPage(table, "", Infinity);
                if (result.error) return result;
                return {count: result.data.filter(row => ids.includes(row.id)).length, error: null};
            }};
        }
        async function page(cursor, size) {
            const result = await readPage(table, cursor, size);
            return {count: result.data?.length, ...result};
        }
        return {order: key => {
            assert.equal(key, "id");
            return {limit: size => ({
                then: (resolve, reject) => page("", size).then(resolve, reject),
                gt: (key, cursor) => {
                    assert.equal(key, "id");
                    return page(cursor, size);
                },
            })};
        }};
    }})})};
    return load("services/localMirror.ts", {
        expo,
        "@/services/localValidation": validation,
        "@/services/gamesCache": {getMirrorGames: () => recent, invalidateGames: () => { recent = null; }, isLoadingGames: () => false},
        "@/services/localData": data,
        "@/services/supabase": {supabase},
        "@/services/userGameRows": mirrorRows,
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

test("A fresh cloud library avoids a second download and an unchanged mirror skips writing", async context => {
    context.mock.timers.enable({apis: ["Date"], now: Date.UTC(2026, 11, 19)});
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
        const remaining = games.filter(game => game.id > cursor);
        const page = remaining.slice(0, size);
        if (!cursor && deleteDuringRead) games = games.slice(1);
        return {data: page, count: remaining.length, error: null};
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

function localSettings(mode, data = {}, backup = {}, preferences = {}, language = "en", params = {}) {
    const {storageSize} = require(`../translations/${language}.json`).screens.localMode;
    const translate = (key, options) => key === "screens.localMode.storageSize" ? storageSize.replace("{{size}}", options.size) : key;
    const element = (type, props, key) => ({type, props, key});
    const ModalButton = Symbol("ModalButton");
    let actions, background, unmount, alertTitle;
    const {default: LocalModeSettings} = load("app/settings/local-mode.tsx", {
        "expo-router": {useLocalSearchParams: () => params},
        "@/hooks/useLibraryPreference": preferences,
        "@/hooks/usePhotoPicker": {}, "@/hooks/useLocalScreenshots": {},
        "@/components/ScreenViewport": {ScreenViewport: "viewport", ScreenScrollView: "scroll"},
        "@/constants/layout": {screenContent: {}},
        react: {
            useState: value => [value, () => {}], useCallback: callback => callback,
            useRef: current => ({current}), useEffect: effect => { unmount = effect(); },
        },
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {
            Alert: {alert: (title, _message, buttons) => { alertTitle = title; actions = buttons; }},
            AppState: {addEventListener: (_, listener) => { background = listener; return {remove() {}}; }},
            StyleSheet: {create: value => value},
        },
        "expo-image": {},
        "expo-symbols": {},
        "react-i18next": {useTranslation: () => ({t: translate, i18n: {language}})},
        "@/components/AccountModal": {ModalButton},
        "@/services/igdbApi": {removeIgdbCredentials: async () => {}},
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
    return {tree, button, background, unmount, actions: () => actions, alert: () => alertTitle};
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

test("Local database size is displayed in megabytes with localized units", () => {
    const mode = {document: {profile: {}, games: [], platforms: []}, storageSize: 1536 * 1024};
    for (const [language, expected] of [["hr", "Veličina baze: 1,5 MB"], ["en", "Database size: 1.5 MB"]]) {
        const screen = localSettings(mode, {}, {}, {}, language);
        assert.ok(findElement(screen.tree, node => node.props?.children === expected));
    }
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
            id: 71, name: "Catalog Game", screenshots: [{image_id: "sc12"}], cover: {image_id: "ab12"}, aggregated_rating: 85.5,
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
    assert.match(response.results[0].background_image_additional, /sc12.jpg$/);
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

function modalHooks() {
    const hooks = [];
    let index = 0;
    const react = {
        useState: initial => {
            const slot = index++;
            const hook = hooks[slot] ?? (hooks[slot] = {value: initial});
            return [hook.value, update => { hook.value = typeof update === "function" ? update(hook.value) : update; }];
        },
        useRef: initial => {
            const slot = index++;
            return hooks[slot] ?? (hooks[slot] = {current: initial});
        },
    };
    return {react, render: component => { index = 0; return component(); }};
}

function renderEditor(Editor) {
    const node = Editor();
    return typeof node.type === "function" ? node.type(node.props) : node;
}

function gameModal(data, original, activeSource = "local", language = "en") {
    const hooks = modalHooks();
    const alerts = [];
    const params = original ? {game: JSON.stringify(original)} : {};
    const element = (type, props) => ({type, props});
    const {default: Modal} = load(original ? "app/(modals)/modalEdit.tsx" : "app/(modals)/addGameModal.tsx", {
        react: hooks.react,
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {ActivityIndicator: "spinner", ScrollView: "scroll", InputAccessoryView: "toolbar", Alert: {alert: (...args) => alerts.push(args)}, Platform: {OS: "test"}, StyleSheet: {create: value => value}},
        "expo-router": {useLocalSearchParams: () => params, useRouter: () => ({})},
        "expo-symbols": {},
        "@/components/LocalGamePhotos": {__esModule: true, default: "photos"},
        "expo-haptics": {},
        "@react-native-community/datetimepicker": {},
        "react-i18next": {useTranslation: () => ({i18n: {language}, t: (key, options) => options?.number ? `${key} ${options.number}` : key})},
        "@/constants/layout": load("constants/layout.ts", {"react-native": {StyleSheet: {create: value => value}}}),
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/context/localMode": {useLocalMode: () => ({activeSource, document: {platforms: ["PC"]}})},
        "@/context/GroupsContext": {useGroups: () => ({groups: [], getGroupsForGame: () => []})},
        "@/components/AccountModal": {ModalInput: "field"},
        "@/components/SelectMenu": {__esModule: true, default: "menu"},
        "@/hooks/useUserGames": {useUserGames: () => ({games: data.games ?? (original ? [original] : []), isLoading: data.isLoading, addGame: data.addLocalGame, updateGame: data.updateLocalGame})},
        "@/services/localData": data,
        "@/common/StatusCommons": statusCommons,
        "@/common/ProgressSources": progress,
    });
    const render = () => hooks.render(() => renderEditor(Modal));
    const field = key => findElement(render(), node => node.type === "field" && node.props.accessibilityLabel === key);
    const action = label => findElement(render(), node => node.props?.accessibilityLabel === label).props.onPress;
    const select = (label, value) => findElement(render(), node => node.type === "menu" && node.props.label === label).props.onSelect(value);
    const submit = () => action(original ? "editGame.saveA11y" : "addGame.addButton")();
    const setDate = (key, date) => findElement(render(), node =>
        node.props?.accessibilityLabel === `editGame.${key}DateLabel`).props.onValueChange({}, date);
    return {render, field, select, submit, params, alerts, setDate};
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
    assert.ok(findElement(add.render(), node => node.props?.children === "editGame.dateOrderError"));
    assert.equal(add.alerts.length, 0);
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
    assert.ok(findElement(edit.render(), node => node.props?.children === "editGame.dateOrderError"));
    assert.equal(edit.alerts.length, 0);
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

    await data.updateLocalGame(record.db_id, {start_date: "2023-02-01", end_date: undefined});
    const edit = gameModal(data, (await data.loadLocalData()).games[0]);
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
                const hook = hooks[slot] ?? (hooks[slot] = {value: typeof initial === "function" ? initial() : initial});
                return [hook.value, value => { hook.value = value; }];
            },
            useRef: initial => {
                const slot = index++;
                return hooks[slot] ?? (hooks[slot] = {current: initial});
            },
            useCallback: callback => callback,
            useLayoutEffect: run => run(),
        },
        "react/jsx-runtime": {jsx: element, jsxs: element, Fragment: "fragment"},
        "react-native": {
            FlatList: "list", View: "view", StyleSheet: {create: value => value},
            useWindowDimensions: () => ({width: 460}),
        },
        "react-native-screens/experimental": {SafeAreaView: "safe-area"},
        "react-native-safe-area-context": {useSafeAreaInsets: () => ({left: 0, right: 60})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/components/GameCard": {__esModule: true, default: "full-card"},
        "@/utils/cardVisibility": load("utils/cardVisibility.ts", {}),
        "@/components/GameCardSkeleton": {},
    });
    const games = Array.from({length: 30}, (_, i) => game(String(i), {db_id: String(i)}));
    const render = () => { index = 0; return GameLibraryList({games, compact: true, onDelete: async () => {}}); };
    const list = node => findElement(node, item => item.type === "list").props;
    const first = render();
    assert.equal(list(first).numColumns, 2);
    assert.equal(list(first).renderItem({item: games[0]}).props.style.width, "50%");
    const firstList = list(first);
    const visibility = firstList.renderItem({item: games[0]}).props.children.props.visibility;
    assert.equal(firstList.extraData, undefined);
    firstList.CellRendererComponent({index: 0}).props.onLayout({nativeEvent: {layout: {y: 110, height: 350}}});
    assert.deepEqual(list(render()).getItemLayout(games, 3), {index: 3, length: 350, offset: 1160});
    const seen = [];
    const stop = visibility.subscribe("11", () => seen.push(visibility.isVisible("11")));
    const scroll = (...ids) => firstList.onViewableItemsChanged({viewableItems: ids.map(key => ({key}))});
    scroll("10", "11");
    scroll("11", "12");
    scroll("12");
    stop();
    scroll("11");
    assert.deepEqual(seen, [true, false]);
    first.props.children.props.onLayout({nativeEvent: {layout: {width: 800}}});
    const wide = list(render());
    assert.equal(wide.numColumns, 4);
    assert.equal(wide.getItemLayout, undefined);
    assert.equal(wide.initialScrollIndex, 2);
    const cell = wide.renderItem({item: games[0]}).props;
    assert.equal(cell.style.width, "25%");
    assert.equal(cell.style.paddingHorizontal, 6);
    assert.deepEqual(first.props.edges, {left: true, right: true});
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
    let canEditLibrary = false;
    const visited = [];
    let stateIndex = 0;
    const states = [];
    const element = (type, props) => ({type, props});
    const {default: Home} = load("app/(tabs)/home/index.tsx", {
        "@/components/GameContextMenu": {__esModule: true, default: "gameLink"},
        "@/components/recap/Entry": {RecapEntry: "recap"},
        "@/hooks/useLocalScreenshots": {useLocalPoster: () => undefined},
        react: {
            useRef: current => ({current}),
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
        "expo-router": {router: {navigate: route => visited.push(route)}},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        "@/components/GameLibraryList": {__esModule: true, default: "library"}, "@/components/CatalogGameCard": {},
        "@/context/localMode": {useGamePresentation: () => ({canEditLibrary, imageUrl: value => value})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/context/settings": {useSettings: () => ({compactCards: false})},
        "@/hooks/useUserGames": {useUserGames: () => ({games: [{db_id: "record", status: "paused", image_url: "cover"}]})},
        "@/common/StatusCommons": {STATUS_CONFIG: {paused: {label: "Paused"}}},
    });
    function render() {
        stateIndex = 0;
        const {ListFooterComponent: card, ListHeaderComponent: header} = Home().props;
        return {card, header, image: findElement(card, item => item.type === "poster").props};
    }
    const guest = render();
    const hasText = key => node => node.props?.children === key;
    assert.ok(findElement(guest.header, hasText("home.sample")));
    const action = findElement(guest.header, node => node.props?.onPress && findElement(node, hasText("home.openProfile")));
    action.props.onPress();
    assert.deepEqual(visited, ["/profile"]);
    assert.equal(findElement(guest.card, hasText("home.playToday")), undefined);
    assert.equal(findElement(guest.card, node => node.props?.onLongPress), undefined);

    canEditLibrary = true;
    const original = render();
    assert.equal(findElement(original.header, hasText("home.sample")), undefined);
    assert.ok(findElement(original.card, hasText("home.playToday")));
    const link = findElement(original.card, node => node.type === "gameLink");
    assert.equal(link.props.tab, "home");
    assert.equal(link.props.game.db_id, "record");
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
    const hooks = modalHooks();
    const offsets = [];
    let gallery;
    const element = (type, props) => ({type, props});
    const {default: Carousel} = load("components/ScreenshotCarousel.tsx", {
        "@/components/GalleryPhoto": {}, "@/hooks/useLocalScreenshots": {imageKey: value => value},
        "@/context/gallery": {useGallery: () => ({setGallery: value => { gallery = value; }})},
        "expo-router": {Link: {AppleZoom: "zoom"}},
        react: hooks.react, "react/jsx-runtime": {jsx: element},
        "react-native": {FlatList: "list", View: "view", StyleSheet: {create: value => value}},
        "react-i18next": {useTranslation: () => ({t: key => key})},
    });
    let images = ["first", "second", "third"];
    const render = () => hooks.render(() => Carousel({images, isLocal: true}));
    const list = () => findElement(render(), node => node.type === "list").props;
    const layout = width => findElement(render(), node => node.type === "view").props.onLayout({nativeEvent: {layout: {width}}});
    list().ref.current = {scrollToOffset: options => offsets.push(options)};
    layout(384);
    list().onContentSizeChange(3 * 392 - 8);
    list().onMomentumScrollEnd({nativeEvent: {layoutMeasurement: {width: 384}, contentOffset: {x: 784}}});
    layout(584);
    list().onContentSizeChange(3 * 392 - 8);
    assert.equal(offsets.length, 1);
    list().onContentSizeChange(3 * 592 - 8);
    assert.deepEqual(offsets.at(-1), {offset: 1184, animated: false});
    const frame = findElement(render(), node => node.type === "zoom").props.children.props;
    assert.equal(frame.style.aspectRatio, 16 / 9);
    assert.equal(list().getItemLayout(null, 2).offset, 1184);
    assert.equal(render().props.href, "/gallery");
    render().props.onPress();
    assert.equal(gallery.initialIndex, 2);
    gallery.onSelect(1);
    assert.deepEqual(offsets.at(-1), {offset: 592, animated: false});
    render().props.onPress();
    assert.equal(gallery.initialIndex, 1);
    images = [];
    assert.equal(render(), null);
    images = ["third", "first", "second"];
    list().ref.current = {scrollToOffset: options => offsets.push(options)};
    list().onContentSizeChange(3 * 592 - 8);
    assert.deepEqual(offsets.at(-1), {offset: 1184, animated: false});
    render().props.onPress();
    assert.equal(gallery.initialIndex, 2);
    images = ["first", "second"];
    list().ref.current = {scrollToOffset: options => offsets.push(options)};
    list().onContentSizeChange(2 * 592 - 8);
    render().props.onPress();
    assert.equal(gallery.initialIndex, 1);
    assert.equal(offsets.at(-1).offset, 592);
});

test("Native gallery keeps paging, dismissal and saving in sync with zoom", async context => {
    context.mock.timers.enable({apis: ["setTimeout"]});
    const hooks = modalHooks();
    const calls = [];
    const element = (type, props) => ({type, props});
    const {default: Gallery} = load("components/ImageGallery.tsx", {
        react: {...hooks.react, memo: fn => fn, useCallback: fn => fn, useEffect() {}, useLayoutEffect() {}},
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "expo-router": {Link: {AppleZoomTarget: "target"}, Stack: {Screen: "screen"}, router: {back: () => calls.push("back")}},
        "react-native": {StyleSheet: {create: value => value}, FlatList: "list", ScrollView: "scroll",
            useAnimatedValue: value => value, Animated: {View: "view", timing: () => ({start() {}})},
            useWindowDimensions: () => ({width: 390, height: 800})},
        "react-native-safe-area-context": {useSafeAreaInsets: () => ({left: 0, top: 0, bottom: 0, right: 0})},
        "react-i18next": {useTranslation: () => ({t: key => key})}, "expo-symbols": {}, "expo-status-bar": {},
        "@/context/localMode": {useGamePresentation: () => ({isLocal: true})}, "@/components/GalleryPhoto": {},
        "@/context/theme": {useTheme: () => ({accent: "blue"})}, "@/hooks/useLocalScreenshots": {imageKey: value => value},
        "@/services/galleryExport": {exportPhoto: async item => calls.push(item)},
    });
    const render = (images = ["first", "next"]) => hooks.render(() => Gallery({images, initialIndex: 0, onSelect: i => calls.push(i)}));
    assert.ok(!findElement(render(["first"]), node => node.props?.testID === "image-gallery-footer"));
    assert.ok(!findElement(render(["first"]), node => node.props?.testID === "image-gallery-position"));
    const pages = () => findElement(render(), node => node.props?.pagingEnabled).props;
    const canDismiss = () => findElement(render(), node => node.type === "screen").props.options.gestureEnabled;
    assert.ok(findElement(render(), node => node.type === "target"));
    const page = pages().renderItem({item: "first", index: 0});
    const view = page.type(page.props).props;
    assert.equal(view.maximumZoomScale, 5);
    const zoom = [];
    view.ref.current = {scrollResponderZoomTo: rect => zoom.push(rect)};
    const tap = () => view.children.props.onPress({nativeEvent: {locationX: 195, locationY: 100}});
    tap();
    tap();
    context.mock.timers.tick(300);
    assert.equal(zoom[0].width, 130);
    const footer = () => findElement(render(), node => node.props?.testID === "image-gallery-footer").props;
    assert.equal(footer().accessibilityElementsHidden, false);
    tap();
    context.mock.timers.tick(300);
    assert.equal(footer().accessibilityElementsHidden, true);
    pages().renderItem({item: "first", index: 0}).props.onTap();
    view.onScroll({nativeEvent: {zoomScale: 2}});
    assert.equal(pages().scrollEnabled, false);
    assert.equal(canDismiss(), false);
    view.onScroll({nativeEvent: {zoomScale: 1}});
    assert.equal(pages().scrollEnabled, true);
    assert.equal(canDismiss(), true);
    pages().onMomentumScrollEnd({nativeEvent: {contentOffset: {x: 390}}});
    await findElement(render(), node => node.props?.accessibilityLabel === "gallery.save").props.onPress({nativeEvent: {}});
    findElement(render(), node => node.props?.accessibilityLabel === "gallery.close").props.onPress();
    assert.deepEqual(calls, [1, "next", "back"]);
});

test("Search hides results from the previous profile before the new catalog responds", async context => {
    const urls = [];
    const alerts = [];
    let activeSource = "cloud";
    let loggedIn = false;
    let refreshes = 0;
    let focused = true;
    let effect;
    let hookIndex = 0;
    const hooks = [];
    const element = (type, props) => ({type, props});
    const {default: Search} = load("app/(tabs)/search/index.tsx", {
        react: {
            useRef: current => ({current}),
            useState: value => {
                const index = hookIndex++;
                const slot = hooks[index] ?? (hooks[index] = {value});
                return [slot.value, update => { slot.value = typeof update === "function" ? update(slot.value) : update; }];
            },
            useEffect: callback => { if (callback.toString().includes("AbortController")) effect = callback; },
            useCallback: callback => callback,
            useMemo: callback => callback(),
        },
        "react/jsx-runtime": {Fragment: "fragment", jsx: element, jsxs: element},
        "react-native": {
            Linking: {openURL: async url => {
                urls.push(url);
                if (activeSource === "local") throw new Error("offline");
            }},
            Alert: {alert: key => alerts.push(key)},
            TouchableOpacity: "button", StyleSheet: {create: value => value}},
        "expo-image": {},
        "expo-symbols": {},
        "expo-haptics": {ImpactFeedbackStyle: {Light: "light"}, impactAsync: async () => {}},
        "expo-router": {Stack: {Screen: "header"}, useRouter: () => ({}), useIsFocused: () => focused, useLocalSearchParams: () => ({})},
        "expo-router/react-navigation": {useFocusEffect() {}},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        "@/components/ScreenViewport": {ScreenFlatList: "catalog"},
        "@/components/GameLibraryList": {__esModule: true, default: "library"}, "@/components/CatalogGameCard": {},
        "@/constants/layout": {screenContent: {}},
        "@/constants/theme": {colors: {light: {}}},
        "@/context/localMode": {useLocalMode: () => ({activeSource, igdbConfigured: true})},
        "@/context/auth": {useAuth: () => ({loggedIn})},
        "@/context/theme": {useTheme: () => ({theme: "light", themeColors: {}})},
        "@/context/settings": {useSettings: () => ({compactCards: false})},
        "@/hooks/useUserGames": {useUserGames: () => ({games: [], refresh: () => refreshes++})},
        "@/services/gamesApi": {searchGames: async term => {
            if (term === "failed") throw new Error("offline");
            return {results: [{id: 42}]};
        }},
        "@/services/igdbApi": {IgdbCredentialsMissing: class extends Error {}, searchIgdbGames: async () => ({results: [{id: "igdb-42"}]})},
    });
    const render = () => { hookIndex = 0; return Search(); };
    const empty = findElement(render(), item => item.type === "library").props.empty;
    assert.ok(findElement(empty, item => item.props?.children === "ui.restoreDemo"));
    empty.props.onPress();
    assert.equal(refreshes, 1);
    loggedIn = true;
    render();
    const catalog = () => findElement(render(), item => item.type === "catalog").props.data;
    const openSource = async () => {
        const list = findElement(render(), node => node.type === "catalog");
        const link = findElement(list.props.ListHeaderComponent, node => node.props?.accessibilityRole === "link");
        await link.props.onPress();
    };
    const header = findElement(render(), item => item.type === "header").props.options;
    header.headerSearchBarOptions.onChangeText({nativeEvent: {text: "game"}});
    const hint = findElement(render(), node => node.type === "library").props.empty;
    assert.equal(findElement(hint, node => node.props?.children === "ui.reset"), undefined);
    findElement(hint, node => node.props?.onPress && findElement(node, child => child.props?.children === "search.hint")).props.onPress();
    context.mock.timers.enable({apis: ["setTimeout"]});
    render();
    const stopCloud = effect();
    context.mock.timers.tick(400);
    await Promise.resolve();
    assert.deepEqual(catalog(), [{id: 42}]);
    await openSource();
    assert.deepEqual(alerts, []);
    header.headerSearchBarOptions.onChangeText({nativeEvent: {text: "failed"}});
    render();
    const stopFailed = effect();
    context.mock.timers.tick(400);
    await Promise.resolve();
    assert.deepEqual(catalog(), [{id: 42}]);
    const failedList = findElement(render(), node => node.type === "catalog");
    assert.ok(findElement(failedList.props.ListHeaderComponent, node => node.props?.children === "catalog.previous"));
    stopFailed();

    activeSource = "local";
    assert.deepEqual(catalog(), []);
    stopCloud();
    const localHeader = findElement(render(), item => item.type === "header").props.options;
    assert.equal(effect(), undefined);
    localHeader.headerSearchBarOptions.onChangeText({nativeEvent: {text: "game"}});
    focused = false;
    render();
    assert.equal(effect(), undefined);
    focused = true;
    render();
    const stopLocal = effect();
    context.mock.timers.tick(400);
    await Promise.resolve();
    assert.deepEqual(catalog(), [{id: "igdb-42"}]);
    await openSource();
    assert.deepEqual(urls, ["https://www.igdb.com", "https://www.igdb.com"]);
    assert.deepEqual(alerts, ["settings.privacySupport.openError"]);
    stopLocal();
    assert.equal(effect(), undefined);
});

test("Sample groups and game details allow navigation without edit actions", context => {
    const originalFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = callback => callback();
    context.after(() => {
        if (originalFrame) globalThis.requestAnimationFrame = originalFrame;
        else delete globalThis.requestAnimationFrame;
    });
    const hooks = modalHooks();
    const jsx = (type, props) => ({type, props});
    const {PLACEHOLDER_GAMES: games} = load("constants/PLACEHOLDER_GAMES.ts", {});
    const groupFixture = {id: "group", name: "Sample", rating: null};
    let canEditLibrary = false;
    const routes = [];
    const imports = {
        react: {...hooks.react, useMemo: fn => fn()},
        "react/jsx-runtime": {jsx, jsxs: jsx},
        "react-native": {Pressable: "button", TextInput: "input", StyleSheet: {create: styles => styles}},
        "react-native-screens/experimental": {SafeAreaView: "viewport"},
        "expo-router": {
            Stack: {Screen: "header"}, useRouter: () => ({push: value => routes.push(value)}),
            useLocalSearchParams: () => ({game: JSON.stringify(games[0]), id: "group"}),
            useSegments: () => ["(tabs)", "groups"],
        },
        "expo-image": {}, "expo-symbols": {},
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        "@/context/localMode": {useLocalMode: () => ({}), useGamePresentation: () => ({
            canEditLibrary, isLocal: false, imageUrl: value => value, platformStyle: label => ({label}),
        })},
        "@/hooks/useCopy": {useCopy: () => ({})},
        "@/hooks/useLocalScreenshots": {useLocalScreenshots: () => ({photos: []})},
        "@/hooks/useUserGames": {useUserGames: () => ({games})},
        "@/context/GroupsContext": {useGroups: () => ({
            getGroupsForGame: () => [], groups: [groupFixture], getGamesInGroup: () => [],
        })},
        "@/context/theme": {useTheme: () => ({theme: "light", themeColors: {secondaryText: "secondary"}})},
        "@/common/StatusCommons": statusCommons, "@/common/ProgressSources": progress,
        "@/constants/layout": {screenContent: {}}, "@/constants/theme": {colors: {light: {}}},
        "@/constants/navigationTheme": {useNavigationTheme: () => ({}), useGameDetailsOptions: () => ({})},
        "@/components/ScreenViewport": {ScreenFlatList: "list"}, "@/components/ScreenshotCarousel": {},
        "@/components/SortMenu": {}, "@/components/GroupShareButton": {__esModule: true, default: "share"},
        "@/components/GameLibraryList": {__esModule: true, default: "list"}, "@/context/settings": {useSettings: () => ({compactCards: true, display: {genreText: false}})},
        "@/components/GameDetailsSegmentedControl": {__esModule: true, default: "segmented"},
        "@/components/GameShareButton": {}, "@/components/ImageGallery": {},
    };
    const {default: Groups} = load("app/(tabs)/groups/_layout.tsx", imports);
    const groupHooks = modalHooks();
    const transitions = [];
    const display = {showGroupSearch: true};
    let reducedMotion = false;
    const {default: Group} = load("app/(tabs)/groups/group-detail.tsx", {
        ...imports, react: {...groupHooks.react, useMemo: fn => fn(), useCallback: fn => fn, useLayoutEffect: run => run()},
        "react-native": {...imports["react-native"], LayoutAnimation: {
            create: (...args) => args, configureNext: config => transitions.push(config),
        }},
        "react-native-reanimated": {useReducedMotion: () => reducedMotion},
        "@/context/settings": {useSettings: () => ({compactCards: true, display})},
    });
    const renderGroup = () => {
        groupHooks.render(Group);
        return groupHooks.render(Group);
    };
    const groupStars = tree => {
        const stars = [];
        const visit = node => {
            if (!node || typeof node !== "object") return;
            if (Array.isArray(node)) {
                node.forEach(visit);
                return;
            }
            if (node.props?.name === "star" || node.props?.name === "star.fill") stars.push({name: node.props.name, tintColor: node.props.tintColor});
            visit(node.props?.children);
        };
        visit(tree);
        return stars;
    };
    const {default: Details} = load("components/GameDetailsScreen.tsx", imports);
    const action = tree => findElement(tree, node => node.type === "header").props.options.headerRight;
    const empty = tree => findElement(tree, node => node.type === "list").props.empty;
    assert.equal(action(Groups()), undefined);
    const group = renderGroup();
    const list = findElement(group, node => node.type === "list").props;
    assert.deepEqual(groupStars(list.ListHeaderComponent), Array(5).fill({name: "star", tintColor: "secondary"}));
    groupFixture.rating = 3;
    const ratedList = findElement(renderGroup(), node => node.type === "list").props;
    assert.deepEqual(groupStars(ratedList.ListHeaderComponent), [
        {name: "star.fill", tintColor: "#FF9F0A"},
        {name: "star.fill", tintColor: "#FF9F0A"},
        {name: "star.fill", tintColor: "#FF9F0A"},
        {name: "star", tintColor: "secondary"},
        {name: "star", tintColor: "secondary"},
    ]);
    groupFixture.rating = null;
    assert.equal(list.tab, "groups");
    assert.equal(list.compact, true);
    assert.deepEqual(list.games, []);
    assert.equal(action(group), undefined);
    assert.equal(empty(group), undefined);
    const sample = hooks.render(Details);
    assert.equal(action(sample), undefined);
    assert.equal(findElement(sample, node => node.props?.notes).props.edit, undefined);
    assert.equal(findElement(sample, node => node.props?.disabled && node.props.onPress), undefined);
    const button = (tree, title) => findElement(tree, node => node.type === "button" &&
        findElement(node, child => child.props?.children === title));
    assert.equal(findElement(sample, node => node.type === "additional-info").props.active, false);
    const segmented = findElement(sample, node => node.type === "segmented");
    assert.equal(segmented.props.value, "details");
    assert.equal(segmented.props.showSimilar, false);
    assert.equal(button(sample, "gameDetails.detailsSection"), undefined);
    const series = findElement(sample, node => node.props?.series);
    const timeline = series.type({...series.props, id: Number(series.props.id)});
    const {seriesDestination} = load("utils/catalog.ts", {});
    assert.deepEqual(seriesDestination([], 143613, true), {id: "igdb-143613", records: []});
    const mirrored = {game_id: 143613, db_id: "mirror"};
    const direct = {game_id: "igdb-143613", db_id: "direct"};
    assert.deepEqual(seriesDestination([mirrored, direct], 143613, true).records, [mirrored, direct]);
    assert.deepEqual(seriesDestination([mirrored, direct], 143613, false).records, [mirrored]);
    assert.ok(findElement(timeline, node => node.props?.children?.includes?.("gameDetails.earlier")));
    assert.ok(findElement(timeline, node => node.props?.children?.join?.("") === "Splatoon 2 · 2017"));
    segmented.props.onChange("additional");
    const additional = hooks.render(Details);
    assert.equal(findElement(additional, node => node.type === "additional-info").props.active, true);
    assert.equal(findElement(additional, node => node.type === "segmented").props.value, "additional");
    assert.equal(findElement(additional, node => node.props?.series), undefined);
    findElement(additional, node => node.type === "segmented").props.onChange("details");
    button(timeline, "Splatoon 3").props.onPress();
    assert.equal(routes[0].pathname, "/(tabs)/search/rawg-details");
    assert.equal(JSON.parse(routes[0].params.game).id, "143613");
    canEditLibrary = true;
    assert.equal(typeof action(Groups()), "function");
    const actions = action(renderGroup())();
    assert.ok(findElement(actions, node => node.type === "share"));
    const edit = findElement(actions, node => node.props?.accessibilityLabel === "groups.editA11y");
    assert.equal(edit.props.style.width, 44);
    assert.equal(edit.props.style.height, 44);
    assert.equal(edit.props.children.props.size, 24);
    assert.equal(typeof empty(renderGroup()).props.onPress, "function");
    assert.equal(action(hooks.render(Details)), undefined);
    games[0].db_id = "saved";
    const saved = hooks.render(Details);
    assert.equal(typeof action(saved), "function");
    findElement(saved, node => node.props?.notes).props.edit();
    assert.equal(routes[1].pathname, "/(modals)/modalEdit");
    assert.equal(routes[1].params.target, "notes");
    const originalRating = games[0].rating;
    games[0].rating = undefined;
    const unrated = hooks.render(Details);
    assert.deepEqual(groupStars(unrated), Array(5).fill({name: "star", tintColor: "secondary"}));
    findElement(unrated, node => node.props?.accessibilityLabel === "editGame.ratingLabel").props.onPress();
    assert.equal(routes[2].params.target, "rating");
    assert.equal(JSON.parse(routes[2].params.game).rating, undefined);
    for (const rating of [null, 0]) {
        games[0].rating = rating;
        assert.deepEqual(groupStars(hooks.render(Details)), groupStars(unrated));
    }
    games[0].rating = 3;
    assert.deepEqual(groupStars(hooks.render(Details)), groupStars(ratedList.ListHeaderComponent));
    games[0].rating = originalRating;
    imports["@/context/GroupsContext"].useGroups = () => ({
        groups: [{id: "group"}], getGamesInGroup: () => games.map(game => game.db_id ?? game.game_id),
    });
    const measure = height => findElement(renderGroup(), node => node.type === "viewport").props.children.props.onLayout({nativeEvent: {layout: {height}}});
    const gamesList = () => findElement(renderGroup(), node => node.type === "list").props;
    const search = () => findElement(gamesList().ListHeaderComponent, node => node.type === "input");
    measure(510);
    gamesList().onGridLayout({columns: gamesList().games.length, top: 275, height: 300});
    assert.equal(search(), undefined);
    gamesList().onGridLayout({columns: 2, top: 230, height: 152});
    measure(600);
    assert.equal(search(), undefined);
    measure(510);
    assert.ok(search());
    gamesList().onGridLayout({columns: 2, top: 282, height: 152});
    search().props.onChangeText("no match");
    assert.equal(gamesList().games.length, 0);
    assert.equal(search().props.value, "no match");
    search().props.onChangeText("");
    assert.ok(search());
    const previousTransitions = transitions.length;
    measure(700);
    assert.equal(search(), undefined);
    assert.equal(transitions.length, previousTransitions + 1);
    assert.equal(transitions.at(-1)[2], "opacity");
    reducedMotion = true;
    measure(510);
    search().props.onChangeText("no match");
    display.showGroupSearch = false;
    assert.equal(search(), undefined);
    assert.equal(gamesList().games.length, games.length);
    display.showGroupSearch = true;
    assert.equal(search().props.value, "");
    assert.equal(transitions.length, previousTransitions + 1);
    gamesList().onGridLayout({columns: 2, top: 282, height: 360});
    search().props.onChangeText("s");
    measure(830);
    assert.ok(gamesList().games.length > 0);
    gamesList().onGridLayout({columns: 4, top: 282, height: 360});
    assert.equal(search().props.value, "s");
    search().props.onChangeText("");
    assert.equal(search(), undefined);
    for (const error of ["groups.loadError", "screens.localMode.storageError"]) {
        imports["@/context/GroupsContext"].useGroups = () => ({groups: [], getGamesInGroup: () => [], error});
        assert.ok(findElement(renderGroup(), node => node.props?.children === error));
    }
});

test("A referenced IGDB game can only be added after its details load successfully", async () => {
    const mount = (type, props) => ({type, props});
    const hooks = [];
    let index = 0;
    const requests = [];
    const pushed = [];
    let canEditLibrary = true;
    let local = true;
    let cloudId = "42";
    let gallery = Promise.withResolvers();
    const title = "Hyrule Warriors: Age of Calamity";
    const {default: Details} = load("app/(tabs)/search/rawg-details.tsx", {
        "@/components/GameDetailsSegmentedControl": {__esModule: true, default: "segmented"},
        "@/components/GameShareButton": {},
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
            useLocalSearchParams: () => ({game: JSON.stringify({id: local ? "igdb-72" : cloudId, name: title})}),
        },
        "expo-image": {},
        "expo-symbols": {},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/localMode": {useGamePresentation: () => ({isLocal: local, canEditLibrary, imageUrl: value => value})},
        "@/context/theme": {useTheme: () => ({themeColors: {text: "#FFFFFF"}})},
        "@/components/ImageGallery": {},
        "@/services/gamesApi": {
            getGameOverview: async id => {
                if (id !== "42") throw Error("catalogRestricted");
                return {game: {id: 42, name: "Loaded first"}, shots: await gallery.promise};
            },
            getGameSeries: async () => { throw Error("offline"); },
        },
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
        id: "igdb-72", name: title, released: "2018-02-03", publishers: [{name: "Studio"}, {name: "Bandai Namco"}],
        short_screenshots: [{image: "https://images.example/shot.jpg"}], igdb_rating: 86,
    });
    await Promise.resolve();
    canEditLibrary = false;
    assert.equal(button(render(), "addGame.title"), undefined);
    canEditLibrary = true;
    const loaded = render();
    const similar = findElement(loaded, node => node.type === "similar-games");
    assert.equal(similar.props.id, "igdb-72");
    assert.equal(similar.props.active, false);
    findElement(loaded, node => node.type === "segmented").props.onChange("similar");
    assert.equal(findElement(render(), node => node.type === "similar-games").props.active, true);
    const heading = findElement(loaded, node => node.props?.accessibilityRole === "header");
    assert.equal(heading.props.children, title);
    assert.equal(heading.props.numberOfLines, undefined);
    assert.equal(heading.props.adjustsFontSizeToFit, undefined);
    button(loaded, "addGame.title").props.onPress();
    const game = JSON.parse(pushed[0].params.game);
    assert.equal(game.metacriticScore, 86);
    assert.equal(game.releaseDate, "2018-02-03");
    assert.equal(game.publisher, "Studio, Bandai Namco");
    assert.deepEqual(game.screenshot_urls, Array(2).fill("https://images.example/shot.jpg"));

    local = false;
    render();
    await new Promise(resolve => setImmediate(resolve));
    const waiting = render();
    assert.equal(findElement(waiting, node => node.props?.accessibilityRole === "header").props.children, title);
    assert.equal(button(waiting, "addGame.title"), undefined);
    gallery.resolve([{image: "https://images.example/cloud.jpg"}]);
    await new Promise(resolve => setImmediate(resolve));
    button(render(), "addGame.title").props.onPress();
    assert.deepEqual(JSON.parse(pushed.at(-1).params.game).screenshot_urls, Array(2).fill("https://images.example/cloud.jpg"));
    for (cloudId of ["43", "44"]) {
        if (cloudId === "44") gallery = Promise.withResolvers();
        render();
        await new Promise(resolve => setImmediate(resolve));
        gallery.resolve([{image: "https://images.example/late.jpg"}]);
        await new Promise(resolve => setImmediate(resolve));
        const blocked = render();
        assert.equal(blocked.type, "viewport");
        assert.equal(blocked.props.children.props.children, "gameDetails.notFound");
        assert.equal(findElement(blocked, node => node.props?.images || node.props?.options), undefined);
    }
    cloudId = "42";
    render();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(button(render(), "addGame.title"));
});

test("A local game edit saves by database ID when the catalog ID is empty", async () => {
    const element = (type, props, key) => ({type, props, key});
    const hooks = modalHooks();
    const memberships = [{id: "old-group"}];
    const updates = [];
    const alerts = [];
    const {default: ModalEdit} = load("app/(modals)/modalEdit.tsx", {
        "@/components/LocalGamePhotos": {__esModule: true, default: "photos"},
        "@/constants/layout": load("constants/layout.ts", {"react-native": {StyleSheet: {create: value => value}}}),
        react: hooks.react,
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {Alert: {alert: title => alerts.push(title)}, Platform: {OS: "test"}, StyleSheet: {create: value => value}},
        "expo-router": {
            useLocalSearchParams: () => ({game: JSON.stringify({db_id: "local-id", game_id: "", title: "Mirrored game", status: "unknown"})}),
            useRouter: () => ({}),
        },
        "expo-symbols": {},
        "expo-haptics": {},
        "@react-native-community/datetimepicker": {},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/localMode": {useLocalMode: () => ({activeSource: "local", document: {platforms: []}})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/components/AccountModal": {},
        "@/components/SelectMenu": {},
        "@/hooks/useUserGames": {useUserGames: () => ({games: [{db_id: "local-id", game_id: "", title: "Mirrored game"}], updateGame: async (...args) => updates.push(args)})},
        "@/context/GroupsContext": {useGroups: () => ({groups: [{id: "old-group"}, {id: "new-group"}], getGroupsForGame: () => memberships})},
        "@/common/StatusCommons": statusCommons,
        "@/common/ProgressSources": {PROGRESS_MODES: []},
    });
    for (const id of ["old-group", "new-group"]) {
        findElement(hooks.render(() => renderEditor(ModalEdit)), node => node.key === id).props.onPress();
    }
    memberships.push({id: "late-group"});
    await findElement(hooks.render(() => renderEditor(ModalEdit)), node => node.props?.accessibilityLabel === "editGame.saveA11y").props.onPress();
    await Promise.resolve();
    assert.equal(updates[0][0], "local-id");
    assert.equal(updates[0][1].status, undefined);
    assert.deepEqual(updates[0][2], {add: ["new-group"], remove: ["old-group"]});
    assert.deepEqual(alerts, []);
});

test("Editing a deleted cloud game explains the failure without updating groups", async () => {
    const element = (type, props) => ({type, props});
    class GameNotFoundError extends Error {}
    const alerts = [];
    let closed = false;
    const {default: ModalEdit} = load("app/(modals)/modalEdit.tsx", {
        "@/components/LocalGamePhotos": {__esModule: true, default: "photos"},
        "@/constants/layout": load("constants/layout.ts", {"react-native": {StyleSheet: {create: value => value}}}),
        react: {useState: value => [value === null ? [] : value?.title === "Game" && !value.db_id ? {...value, notes: "edited"} : value, () => {}]},
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {Alert: {alert: (...args) => alerts.push(args)}, Platform: {OS: "test"}, StyleSheet: {create: value => value}},
        "expo-router": {
            useLocalSearchParams: () => ({game: JSON.stringify({db_id: "deleted", game_id: "42", title: "Game"})}),
            useRouter: () => ({back: () => { closed = true; }}),
        },
        "expo-symbols": {}, "expo-haptics": {}, "@react-native-community/datetimepicker": {},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/localMode": {useLocalMode: () => ({activeSource: "cloud"})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/components/AccountModal": {}, "@/components/SelectMenu": {},
        "@/hooks/useUserGames": {GameNotFoundError, useUserGames: () => ({games: [{db_id: "deleted", title: "Game"}], updateGame: async () => { throw new GameNotFoundError(); }})},
        "@/context/GroupsContext": {useGroups: () => ({
            groups: [], getGroupsForGame: () => [{id: "old-group"}],
            removeGameFromGroup: () => assert.fail("Changed groups for a deleted game"),
        })},
        "@/common/StatusCommons": statusCommons,
        "@/common/ProgressSources": {PROGRESS_MODES: []},
    });
    await findElement(renderEditor(ModalEdit), node => node.props?.accessibilityLabel === "editGame.saveA11y").props.onPress();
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
        "./sessionStorage": {},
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
            useEffect() {}, useLayoutEffect: effect => effect(), useRef: current => nextHook({current}),
            useCallback: (callback, deps) => {
                const slot = nextHook({});
                if (!slot.deps || deps.some((dep, i) => dep !== slot.deps[i])) Object.assign(slot, {callback, deps});
                return slot.callback;
            },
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

test("Only a local profile or an authenticated cloud session enables library edits", () => {
    const {data, storage} = fixture();
    const settings = {activeSource: "cloud", localModeEnabled: true};
    const auth = {phase: "guest", knownCloudUserId: "previous"};
    const render = mountLocalMode(data, storage, settings, auth);
    assert.equal(render().mode.canEditLibrary, false);
    settings.activeSource = "local";
    assert.equal(render().mode.canEditLibrary, true);
    settings.activeSource = "cloud";
    auth.phase = "ready";
    auth.session = {user: {id: "current"}};
    assert.equal(render().mode.canEditLibrary, true);
    auth.session = null;
    assert.equal(render().mode.canEditLibrary, false);
});

test("Sample games use IGDB images and keep their group memberships in both languages", () => {
    const {PLACEHOLDER_GAMES: games} = load("constants/PLACEHOLDER_GAMES.ts", {});
    const {MOCK_GAME_GROUPS: links} = load("constants/PLACEHOLDER_GROUPS.TSX.ts", {});
    for (const link of links) assert.ok(games.some(item => item.game_id === link.game_id));
    for (const item of games) {
        assert.equal(item.db_id, undefined);
        assert.ok(item.screenshot_urls.length > 0);
        const seriesImages = (item.series ?? []).map(entry => entry.background_image);
        for (const url of [item.image_url, ...item.screenshot_urls, ...seriesImages]) {
            assert.equal(new URL(url).origin, "https://images.igdb.com");
        }
    }
    const splatoon = games.find(item => item.title === "Splatoon 2");
    assert.deepEqual(splatoon.series.map(entry => entry.id), [143613, 7335]);
    assert.ok(Date.parse(splatoon.releaseDate) > Date.parse(splatoon.series[1].released));
    assert.ok(Date.parse(splatoon.releaseDate) < Date.parse(splatoon.series[0].released));
    for (const labels of [require("../translations/hr.json"), require("../translations/en.json")]) {
        assert.equal(labels.search.placeholderDB, labels.screens.localMode.igdbSearchPlaceholder);
        assert.match(labels.search.placeholderDB, /IGDB/);
        assert.match(labels.home.sample, /Gamenote.*Gamenote/);
        assert.ok(labels.home.openProfile);
    }
});

test("Account deletion blocks pending and new mirror writes without deleting local copies", async () => {
    const {data, storage} = fixture();
    await data.addLocalGame(game("Local"));
    await data.addLocalGame(game("Copy"));
    const {editLocalDocument} = data;
    await editLocalDocument(doc => {
        doc.mirrors = {user: {enabled: true, games: {source: {id: doc.games[1].db_id, version: "v1"}}, groups: {}, links: {}}};
    });
    let requests = 0;
    let isCurrent;
    const mode = mountLocalMode(data, storage, {activeSource: "cloud", localModeEnabled: true},
        {phase: "ready", session: {user: {id: "user"}}}, {
            syncLocalMirror: async (_, check) => { requests++; isCurrent = check; },
        })().mode;
    await mode.syncNow();
    assert.equal(isCurrent(), true);
    const resume = mode.pauseMirrorForDeletion("user");
    assert.equal(isCurrent(), false);
    await mode.syncNow();
    assert.equal(requests, 1);
    assert.deepEqual(data.getLocalState().document.games.map(item => item.title), ["Local", "Copy"]);
    resume();
    await mode.syncNow();
    assert.equal(requests, 2);
    assert.equal(isCurrent(), true);
});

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
        "@/hooks/useCopy": {useCopy: () => ({})},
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
    findElement(Settings(), node => node.type === "pressable" && findElement(node, item => item.props?.children === "settings.localMode.settings")).props.onPress();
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
    assert.deepEqual(accountFree.render().display, {genreText: false, showGroupSearch: true});
    accountFree.render().setDisplayOption("showGroupSearch", false);
    accountFree.render().setDisplayOption("genreText", true);
    assert.deepEqual((await mount()).render().display, {genreText: true, showGroupSearch: false});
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
            return {canceled: false, assets: [{uri: pathToFileURL(copy).href, name: "Files.db", size: readFileSync(copy).length}]};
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
    const signal = new AbortController().signal;
    for (const {id} of await data.screenshotIds(gameId)) {
        const bytes = await data.readScreenshot(gameId, id, data.photoVersion(gameId), signal);
        assert.ok(bytes instanceof Uint8Array);
        photos.push(bytes[2]);
    }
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

test("Removing both automatic dates survives status changes, save and unrelated edits", async () => {
    const {data} = fixture();
    const add = gameModal(data);
    add.field("screens.localMode.gameTitle").props.onChangeText("Undated");
    add.select("editGame.platformDefault", "PC");
    add.select("editGame.statusDefault", "completed");
    for (const key of ["start", "end"]) {
        findElement(add.render(), node => node.props?.accessibilityLabel === "ui.remove editGame." + key + "DateLabel").props.onPress();
    }
    add.select("Completed", "dropped");
    const save = findElement(add.render(), node => node.props?.accessibilityLabel === "addGame.addButton").props.onPress;
    await Promise.all([save(), save()]);
    const {games} = await data.loadLocalData();
    assert.equal(games.length, 1);
    const edit = gameModal(data, games[0]);
    edit.field("screens.localMode.gameTitle").props.onChangeText("Edited");
    await edit.submit();
    const [saved] = (await data.loadLocalData()).games;
    assert.equal(saved.title, "Edited");
    assert.equal(saved.start_date, undefined);
    assert.equal(saved.end_date, undefined);
});

test("Group changes and local membership changes commit or fail together", async () => {
    const {data, reopen} = fixture();
    const one = await data.addLocalGame(game("One"));
    const two = await data.addLocalGame(game("Two"));
    const three = await data.addLocalGame(game("Three"));
    const group = await data.createLocalGroup({name: "Old", rating: 3}, [one.db_id, three.db_id]);
    await assert.rejects(data.updateLocalGroup(group.id, {name: "Invalid"}, {remove: [one.db_id], add: ["missing"]}));
    const original = await data.loadLocalData();
    assert.equal(original.groups[0].name, "Old");
    assert.deepEqual(original.game_groups.map(link => link.game_id).sort(), [one.db_id, three.db_id].sort());
    await data.updateLocalGroup(group.id, {name: "New", rating: null}, {remove: [one.db_id], add: [two.db_id]});
    const updated = await reopen().loadLocalData();
    assert.equal(updated.groups[0].name, "New");
    assert.equal(updated.groups[0].rating, null);
    assert.deepEqual(updated.game_groups.map(link => link.game_id).sort(), [two.db_id, three.db_id].sort());
});

test("Numeric shortcuts modify only the form and preserve decimal playtime and status", async () => {
    const {data} = fixture();
    const add = gameModal(data);
    add.field("screens.localMode.gameTitle").props.onChangeText("Test");
    add.select("editGame.platformDefault", "PC");
    add.select("editGame.statusDefault", "playing");
    const number = label => findElement(add.render(), node => node.props?.accessibilityLabel === label);
    number("editGame.playtimeLabel").props.onChangeText("1000,25");
    number("ui.total").props.onChangeText("3");
    function shortcut(label) {
        return findElement(add.render(), node => node.props?.onPress && node.props.children?.props?.children === label);
    }
    shortcut("+5 h").props.onPress();
    for (const label of ["+1", "+5", "100%"]) assert.equal(shortcut(label), undefined);
    number("editGame.achievementsLabel").props.onChangeText("3");
    assert.equal(number("editGame.achievementsLabel").props.value, "3");
    assert.equal(number("editGame.playtimeLabel").props.value, "1005.25");
    number("ui.total").props.onChangeText("");
    assert.equal(shortcut("100%"), undefined);
    number("ui.total").props.onChangeText("8");
    assert.equal(shortcut("100%"), undefined);
    number("editGame.achievementsLabel").props.onChangeText("8");
    assert.equal((await data.loadLocalData()).games.length, 0);
    await add.submit();
    const [saved] = (await data.loadLocalData()).games;
    assert.equal(saved.play_time, 1005.25);
    assert.equal(saved.status, "playing");
    assert.equal(saved.progress_value, 8);
    assert.equal(saved.progress_source, "PC");
    assert.equal(saved.progress_unit, "achv");
});

test("A migrated mirror keeps local edits once and then detects cleared cloud defaults", async () => {
    const {data, reopen, db} = fixture();
    const remote = game("Cloud", {db_id: "remote", play_time: 0, progress_value: 0, progress_total: 100, start_date: "2025-06-01"});
    const read = async () => ({data: [], error: null});
    const mirror = mirrorFixture(data, read, [remote]);
    await mirror.syncLocalMirror("my-account", () => true, {name: "Cloud"});
    const old = expo.uuid.v5(JSON.stringify({...data.localGameFields(remote), start_date: "2025-06-01T00:00:00.000Z"}));
    await data.editLocalDocument(doc => {
        doc.mirrors["my-account"].games.remote.version = old;
        doc.games[0].notes = "Local draft";
    });
    await mirror.syncLocalMirror("my-account", () => true);
    const restarted = reopen();
    const migrated = await restarted.loadLocalData();
    assert.equal(migrated.games[0].notes, "Local draft");
    assert.notEqual(migrated.mirrors["my-account"].games.remote.version, old);
    const refreshed = mirrorFixture(restarted, read, [remote]);
    const before = db.transactionCount();
    await refreshed.syncLocalMirror("my-account", () => true);
    assert.equal(db.transactionCount(), before);
    for (const key of ["play_time", "progress_value", "progress_total"]) {
        delete remote[key];
        await refreshed.syncLocalMirror("my-account", () => true);
        const copy = (await restarted.loadLocalData()).games[0];
        assert.equal(copy.db_id, migrated.games[0].db_id);
        assert.equal(copy[key], undefined);
    }
});

test("Ratio progress needs a total only when a value is entered", async () => {
    for (const platform of ["PC", "Xbox", "iOS"]) {
        const {data} = fixture();
        const add = gameModal(data);
        add.field("screens.localMode.gameTitle").props.onChangeText("Test");
        add.select("editGame.platformDefault", platform);
        add.select("editGame.statusDefault", "playing");
        const enter = (modal, label, value) => findElement(modal.render(), node =>
            node.props?.accessibilityLabel === label).props.onChangeText(value);
        for (const count of ["0", "3"]) {
            enter(add, "editGame.achievementsLabel", count);
            await add.submit();
            assert.equal((await data.loadLocalData()).games.length, 0);
        }
        enter(add, "editGame.achievementsLabel", "");
        await add.submit();
        const [saved] = (await data.loadLocalData()).games;
        assert.equal(saved.progress_total, undefined);
        const edit = gameModal(data, saved);
        enter(edit, "editGame.achievementsLabel", "3");
        await edit.submit();
        assert.equal((await data.loadLocalData()).games[0].progress_value, undefined);
        enter(edit, "ui.total", "8");
        await edit.submit();
        assert.equal((await data.loadLocalData()).games[0].progress_value, 3);
    }
});

test("Local reset waits for preference removal before publishing a fresh profile", async () => {
    const pending = Promise.withResolvers();
    const {data, failNext} = fixture();
    await data.addLocalGame(game("Original"));
    const revision = data.getLocalState().resetRevision;
    const started = Promise.withResolvers();
    const events = [];
    const screen = localSettings({...data.getLocalState(), storageSize: 0, eraseLocalProfile: data.deleteLocalProfile},
        data, {}, {clearLibraryPreferences: async owner => {
            events.push(owner);
            started.resolve();
            await pending.promise;
        }});
    failNext();
    screen.button("deleteProfile").props.onPress();
    await screen.actions()[1].onPress();
    assert.deepEqual(events, []);
    assert.equal(data.getLocalState().document.games.length, 1);
    const unsubscribe = data.subscribeLocalData(() => events.push("reset"));
    screen.button("deleteProfile").props.onPress();
    const reset = screen.actions()[1].onPress();
    await started.promise;
    assert.equal(data.getLocalState().resetRevision, revision);
    assert.deepEqual(events, ["local"]);
    pending.resolve();
    await reset;
    unsubscribe();
    assert.equal(data.getLocalState().resetRevision, revision + 1);
    assert.deepEqual(events, ["local", "reset"]);
});

test("A fresh mirror detects clearing all zero and default values together", async () => {
    const {data} = fixture();
    const row = {id: "remote", title: "Test", play_time: 0, progress_value: 0, progress_total: 100};
    const mirror = mirrorFixture(data, async table => ({data: table === "games" ? [row] : [], error: null}));
    await mirror.syncLocalMirror("my-account", () => true, {name: "Cloud"});
    Object.assign(row, {play_time: null, progress_value: null, progress_total: null});
    await mirror.syncLocalMirror("my-account", () => true);
    const [copy] = (await data.loadLocalData()).games;
    assert.deepEqual([copy.play_time, copy.progress_value, copy.progress_total], [undefined, undefined, undefined]);
});

test("Add date shows Today on both forms and keeps the compact picker editable", async () => {
    const {data} = fixture();
    const record = await data.addLocalGame(game("Dates", {status: "backlog", platform: "PC"}));
    for (const modal of [gameModal(data), gameModal(data, record)]) {
        const action = label => findElement(modal.render(), node => node.props?.accessibilityLabel === label);
        const today = () => findElement(modal.render(), node => node.props?.children === "editGame.today");
        for (const key of ["start", "end"]) {
            const label = "editGame." + key + "DateLabel";
            action("editGame.addDate " + label).props.onPress();
            assert.ok(today());
            assert.equal(statusCommons.localISODate(action(label).props.value), statusCommons.localISODate());
            modal.setDate(key, new Date(2024, 0, 3));
            assert.equal(today(), undefined);
            assert.equal(statusCommons.localISODate(action(label).props.value), "2024-01-03");
            action("ui.remove " + label).props.onPress();
            assert.ok(action("editGame.addDate " + label));
        }
    }
});

test("Manual mirror bypasses cached games and persists only successful syncs per account", async context => {
    const start = Date.UTC(2026, 11, 19, 20, 0);
    context.mock.timers.enable({apis: ["Date"], now: start});
    const {data, saved, reopen, failNext} = fixture();
    const id = "my-account";
    let offline = false;
    const mirror = mirrorFixture(data, async table => {
        if (offline) throw new Error("offline");
        return {data: table === "games" ? [{id: "remote", game_api_id: "72", title: "Fresh"}] : [], error: null};
    }, [game("Cached", {db_id: "remote"})]);
    await mirror.syncLocalMirror(id, () => true, {name: "Cloud"});
    assert.deepEqual((await saved()).mirrors[id].lastSync, {at: start, manual: false});
    context.mock.timers.tick(60000);
    const manual = () => mirror.syncLocalMirror(id, () => true, undefined, true);
    await manual();
    const stamp = {at: start + 60000, manual: true};
    assert.equal((await saved()).games[0].title, "Fresh");
    assert.deepEqual((await reopen().loadLocalData()).mirrors[id].lastSync, stamp);
    context.mock.timers.tick(60000);
    offline = true;
    await assert.rejects(manual(), /offline/);
    offline = false;
    failNext();
    await assert.rejects(manual(), /disk/);
    assert.deepEqual((await saved()).mirrors[id].lastSync, stamp);
    await mirror.syncLocalMirror(id, () => true);
    assert.deepEqual((await saved()).mirrors[id].lastSync, {at: start + 120000, manual: false});
    await data.deleteLocalProfile();
    assert.equal((await saved()).mirrors?.[id], undefined);
});

test("Manual sync ignores rapid taps and is unavailable while using the offline profile", async () => {
    const {data, storage} = fixture();
    await data.editLocalDocument(doc => {
        doc.mirrors = {user: {enabled: true, games: {}, groups: {}, links: {}, lastSync: {at: 60000, manual: true}}};
    });
    const settings = {activeSource: "cloud", localModeEnabled: true};
    const auth = {phase: "ready", session: {user: {id: "user"}}, knownCloudUserId: "user"};
    let calls = 0;
    const render = mountLocalMode(data, storage, settings, auth, {
        syncLocalMirror: async (id, current, profile, manual) => {
            assert.equal(id, "user");
            assert.equal(current(), true);
            assert.equal(profile, undefined);
            assert.equal(manual, true);
            calls++;
            if (calls === 1) throw new Error("offline");
        },
    });
    const cloud = render().mode;
    const button = localSettings(cloud, data).button("syncNow");
    const first = button.props.onPress();
    cloud.syncNow();
    assert.equal(render().mode.mirrorBusy, true);
    await first;
    assert.equal(calls, 1);
    assert.equal(render().mode.mirrorError, true);
    await cloud.syncNow();
    assert.equal(calls, 2);
    assert.equal(render().mode.mirrorError, false);
    settings.activeSource = "local";
    const local = render().mode;
    assert.equal(localSettings(local, data).button("syncNow").props.disabled, true);
    await local.syncNow();
    assert.equal(calls, 2);
    assert.equal(local.lastSync.at, 60000);
    auth.knownCloudUserId = "other";
    assert.equal(render().mode.lastSync, undefined);
});

test("Local health check catches broken foreign keys without changing the database", async () => {
    const {data, db} = fixture();
    await data.loadLocalData();
    const writes = db.transactionCount();
    assert.equal(await data.checkLocalDatabase(), true);
    assert.equal(db.transactionCount(), writes);
    db.db.exec("PRAGMA foreign_keys=OFF");
    db.db.exec("INSERT INTO posters(game_id, data) VALUES ('missing', x'01')");
    db.db.exec("PRAGMA foreign_keys=ON");
    assert.equal(await data.checkLocalDatabase(), false);
    assert.equal(db.transactionCount(), writes);
});

test("Cloud add and edit share a centered form and native numeric keyboard actions", () => {
    const title = "Hyrule Warriors: Age of Calamity";
    const add = gameModal({}, undefined, "cloud");
    add.params.game = JSON.stringify({title, game_id: "42"});
    const edit = gameModal({}, {title, db_id: "cloud-id"}, "cloud");
    for (const modal of [add, edit]) {
        const tree = modal.render();
        const scroll = findElement(tree, node => node.type === "scroll");
        assert.ok(findElement(scroll, node => node.props?.children === title));
        assert.equal(findElement(tree, node => node.type === "toolbar"), undefined);
        assert.equal(scroll.props.contentInsetAdjustmentBehavior, "automatic");
        const layout = Object.assign({}, ...scroll.props.contentContainerStyle);
        assert.equal(layout.width, "100%");
        assert.equal(layout.maxWidth, 640);
        assert.equal(layout.alignSelf, "center");
        const section = findElement(scroll, node => node.props?.pointerEvents === "auto");
        const labels = section.props.children.flat().map(row => row?.props?.children?.[0]?.props?.children);
        assert.deepEqual(labels.filter(label => typeof label === "string"), [
            "editGame.ratingLabel", "editGame.statusLabel", "editGame.startDateLabel", "editGame.endDateLabel",
            "editGame.platformLabel", "editGame.progressLabel", "editGame.achievementsLabel", "editGame.playtimeLabel",
            ...(modal === add ? ["addGame.includeDescription"] : []),
        ]);
        const offsets = [];
        scroll.props.ref({scrollTo: ({y}) => offsets.push(y)});
        section.props.onLayout({nativeEvent: {layout: {y: 100}}});
        const hours = findElement(scroll, node => node.props?.keyboardType === "decimal-pad");
        const row = section.props.children.find(child => child?.props?.children?.[0]?.props?.children === "editGame.playtimeLabel");
        row.props.onLayout({nativeEvent: {layout: {y: 300}}});
        hours.props.onFocus();
        assert.deepEqual(offsets, [100 + 300 - 12 - 96]);
        const achievements = section.props.children.find(child => child?.props?.children?.[0]?.props?.children === "editGame.achievementsLabel");
        const pair = achievements.props.children[1];
        for (const part of [achievements, pair]) {
            assert.equal(part.props.style.flexDirection, "row");
            assert.notEqual(part.props.style.flexWrap, "wrap");
        }
        const progress = findElement(pair, node => node.props?.accessibilityLabel === "editGame.achievementsLabel");
        const total = findElement(pair, node => node.props?.accessibilityLabel === "ui.total");
        const focused = [];
        total.props.ref({focus: () => focused.push("total")});
        hours.props.ref({focus: () => focused.push("hours")});
        for (const field of [progress, total]) {
            assert.equal(field.props.inputAccessoryViewID, undefined);
            assert.equal(field.props.inputAccessoryViewButtonLabel, "ui.next");
            assert.equal(field.props.submitBehavior, "submit");
            field.props.onSubmitEditing();
        }
        assert.deepEqual(focused, ["total", "hours"]);
        assert.equal(hours.props.returnKeyType, "done");
        assert.equal(hours.props.inputAccessoryViewButtonLabel, "ui.done");
    }
});

test("Renaming the cloud profile keeps refresh subscriptions and uses the latest mirror name", async () => {
    const {data, storage} = fixture();
    await data.loadLocalData();
    const auth = {username: "Old", session: {user: {id: "cloud"}}};
    let copied;
    const render = mountLocalMode(data, storage, {activeSource: "cloud", localModeEnabled: true}, auth, {
        syncLocalMirror: async (_, __, profile) => { copied = profile.name; },
    });
    const first = render().mode;
    auth.username = "New";
    const renamed = render().mode;
    assert.equal(renamed.requestMirrorRefresh, first.requestMirrorRefresh);
    await renamed.setMirrorEnabled(true);
    assert.equal(copied, "New");
});

function enterProgress(modal, value, total) {
    for (const [label, text] of [["editGame.achievementsLabel", value], ["ui.total", total]]) {
        findElement(modal.render(), node => node.props?.accessibilityLabel === label).props.onChangeText(text);
    }
}

test("Choosing the first platform preserves manual progress and later incompatible changes reset it", async () => {
    const {data} = fixture();
    const add = gameModal(data);
    add.field("screens.localMode.gameTitle").props.onChangeText("Test");
    add.select("editGame.statusDefault", "playing");
    enterProgress(add, "3", "10");
    await add.submit();
    assert.equal((await data.loadLocalData()).games.length, 0);
    add.select("editGame.platformDefault", "PC");
    await add.submit();
    const [saved] = (await data.loadLocalData()).games;
    assert.deepEqual([saved.progress_value, saved.progress_total, saved.progress_mode], [3, 10, "achievements_steam"]);
    const edit = gameModal(data, saved);
    edit.select("PC", "Xbox");
    await edit.submit();
    const [updated] = (await data.loadLocalData()).games;
    assert.deepEqual([updated.progress_value, updated.progress_total], [undefined, undefined]);
});

test("Percent trackers reject missing totals and allow empty progress", async () => {
    for (const platform of ["Other", "Nintendo Switch"]) {
        const {data} = fixture();
        const add = gameModal(data);
        add.field("screens.localMode.gameTitle").props.onChangeText("Test");
        add.select("editGame.platformDefault", platform);
        add.select("editGame.statusDefault", "playing");
        enterProgress(add, "50", "");
        await add.submit();
        assert.equal((await data.loadLocalData()).games.length, 0);
        enterProgress(add, "50", "100");
        await add.submit();
        const [saved] = (await data.loadLocalData()).games;
        assert.ok(progress.progressLabel(saved.progress_mode, saved.progress_value, saved.progress_total));
        const edit = gameModal(data, saved);
        enterProgress(edit, "0", "");
        await edit.submit();
        assert.equal((await data.loadLocalData()).games[0].progress_total, 100);
        enterProgress(edit, "", "");
        await edit.submit();
        assert.equal((await data.loadLocalData()).games[0].progress_total, undefined);
    }
});

test("Hour shortcuts preserve the decimal part through save", async () => {
    const {data} = fixture();
    const add = gameModal(data);
    add.field("screens.localMode.gameTitle").props.onChangeText("Test");
    add.select("editGame.statusDefault", "playing");
    add.select("editGame.platformDefault", "PC");
    const hours = () => findElement(add.render(), node => node.props?.keyboardType === "decimal-pad").props;
    hours().onChangeText("0,14");
    for (const [step, expected] of [[1, "1.14"], [5, "6.14"], [10, "16.14"]]) {
        findElement(add.render(), node => node.props?.children?.props?.children === "+" + step + " h").props.onPress();
        assert.equal(hours().value, expected);
    }
    await add.submit();
    const [saved] = (await data.loadLocalData()).games;
    assert.equal(saved.play_time, 16.14);
    const edit = gameModal(data, saved, "local", "hr");
    findElement(edit.render(), node => node.props?.children?.props?.children === "+1 h").props.onPress();
    assert.equal(findElement(edit.render(), node => node.props?.keyboardType === "decimal-pad").props.value, "17,14");
});

test("Add group bulk selection stays unique and survives save errors", async () => {
    const hooks = modalHooks();
    const jsx = (type, props) => ({type, props});
    let games = ["a", "b", "gone"].map(db_id => ({db_id, title: db_id, game_id: "same-title"}));
    const alerts = [];
    let fail = true;
    let created;
    let membership;
    let saved = false;
    const {default: AddGroup} = load("app/(modals)/addGroupModal.tsx", {
        react: hooks.react, "react/jsx-runtime": {jsx, jsxs: jsx},
        "react-native": {StyleSheet: {create: value => value}, Platform: {OS: "test"}, FlatList: "list", View: "view",
            Alert: {alert: (...args) => alerts.push(args)}},
        "react-native-safe-area-context": {useSafeAreaInsets: () => ({bottom: 0})},
        "expo-router": {useRouter: () => ({back() {}}), Stack: {Screen: "screen"}},
        "expo-symbols": {}, "@/components/SelectMenu": {}, "@/constants/layout": {screenContent: {}},
        "@/components/GroupGameControls": {__esModule: true, default: "controls"},
        "@/hooks/useGroupGamePicker": load("hooks/useGroupGamePicker.ts", {react: {...hooks.react, useMemo: fn => fn()}}),
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        "@/context/localMode": {useLocalMode: () => ({activeSource: "cloud"})},
        "@/context/theme": {useTheme: () => ({theme: "light", themeColors: {text: "text", accent: "accent", secondaryText: "secondary"}})},
        "@/context/auth": {useAuth: () => ({user: {id: "player"}})},
        "@/hooks/useUserGames": {useUserGames: () => ({games: [...games, {game_id: "pending", title: "New"}], confirmedGames: games})},
        "@/context/GroupsContext": {useGroups: () => ({
            addGroup: async data => {
                if (fail) throw new Error("offline");
                created = data;
                return {id: "g", ...data};
            },
            membershipOperations: (field, id, add) => {
                membership = {field, id, add};
                return [async () => { saved = true; }];
            },
        })},
    });
    const render = () => hooks.render(AddGroup);
    const list = tree => findElement(tree, node => node.type === "list");
    const controls = tree => findElement(list(tree).props.ListHeaderComponent, node => node.type === "controls").props;
    const saveButton = tree => findElement(list(tree).props.ListFooterComponent, node => node.props?.accessibilityLabel === "addGroup.saveA11y");
    const headerSave = tree => findElement(tree, node => node.type === "screen").props.options.headerRight();
    const save = tree => saveButton(tree).props.onPress();

    let tree = render();
    assert.ok(saveButton(tree));
    assert.equal(headerSave(tree).props.accessibilityLabel, "addGroup.saveA11y");
    controls(tree).onSelectedChange(["a", "b", "a", "gone"], true);
    controls(tree).picker.setQuery("b");
    games = games.filter(game => game.db_id !== "gone");
    tree = render();
    assert.deepEqual(controls(tree).selectedIds, ["a", "b"]);
    assert.deepEqual(list(tree).props.data.map(game => game.db_id), ["b"]);
    controls(tree).picker.reset();
    assert.deepEqual(list(render()).props.data.map(game => game.db_id), ["a", "b"]);
    controls(tree).onSelectedChange(["a"], false);
    tree = render();
    assert.deepEqual(controls(tree).selectedIds, ["b"]);
    controls(tree).onSelectedChange(["a"], true);
    tree = render();
    findElement(list(tree).props.ListHeaderComponent, node => node.props?.onChangeText).props.onChangeText(" My group ");
    tree = render();
    await save(tree);
    assert.equal(alerts.length, 1);
    assert.deepEqual(controls(render()).selectedIds, ["b", "a"]);

    fail = false;
    tree = render();
    await headerSave(tree).props.onPress();
    assert.equal(created.name, "My group");
    assert.deepEqual(membership, {field: "group_id", id: "g", add: ["b", "a"]});
    assert.equal(saved, true);
});

async function checkGroupEdit(activeSource, rename = false) {
    const hooks = modalHooks();
    const jsx = (type, props) => ({type, props});
    let ids = ["a", "removed"];
    let games = ["a", "b", "c", "gone"].map(db_id => ({db_id, title: db_id}));
    let groups = [];
    let metadata;
    let changes;
    const {default: Group} = load("app/(modals)/modalEditGroups.tsx", {
        react: hooks.react, "react/jsx-runtime": {jsx, jsxs: jsx},
        "react-native": {StyleSheet: {create: styles => styles}, Platform: {OS: "test"}, FlatList: "list", View: "view"},
        "react-native-safe-area-context": {useSafeAreaInsets: () => ({bottom: 0})},
        "expo-router": {useRouter: () => ({}), useLocalSearchParams: () => ({group: JSON.stringify({id: "g", name: "Test"})}), Stack: {Screen: "screen"}},
        "expo-symbols": {}, "expo-haptics": {}, "@/components/SelectMenu": {}, "@/constants/layout": {screenContent: {}},
        "@/components/GroupGameControls": {__esModule: true, default: "controls"},
        "@/hooks/useGroupGamePicker": load("hooks/useGroupGamePicker.ts", {react: {...hooks.react, useMemo: fn => fn()}}),
        "react-i18next": {useTranslation: () => ({t: key => key, i18n: {language: "en"}})},
        "@/context/localMode": {useLocalMode: () => ({activeSource})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/hooks/useUserGames": {useUserGames: () => ({games, confirmedGames: games})},
        "@/context/GroupsContext": {useGroups: () => ({
            groups, isLoading: !groups.length, getGamesInGroup: () => ids,
            updateGroup: async (_, patch, delta) => { metadata = patch; changes = delta; },
            membershipOperations: (field, id, add, remove) => {
                assert.equal(field, "group_id");
                assert.equal(id, "g");
                return [async () => { changes = {add, remove}; }];
            },
        })},
    });
    const render = () => hooks.render(() => renderEditor(Group));
    const list = tree => findElement(tree, node => node.type === "list");
    assert.equal(list(render()), undefined);
    groups = [{id: "g", name: "Current", type: "collection", rating: 2}];
    const name = () => findElement(list(render()).props.ListHeaderComponent, node => node.props?.onChangeText).props;
    assert.equal(name().value, "Current");
    const row = id => list(render()).props.renderItem({item: {db_id: id, title: id}});
    row("b").props.onPress();
    row("gone").props.onPress();
    games = games.filter(game => game.db_id !== "gone");
    row("a").props.onPress();
    row("a").props.onPress();
    ids = ["a", "c"];
    assert.ok(findElement(row("c"), node => node.props?.name === "checkmark"));
    if (rename) name().onChangeText(" My group ");
    groups = [{id: "g", name: "Renamed", type: "trilogy", rating: 4}];
    assert.equal(name().value, rename ? " My group " : "Renamed");
    const tree = render();
    const footer = list(tree).props.ListFooterComponent;
    const saveButton = findElement(footer, node => node.props?.accessibilityLabel === "editGroup.saveA11y");
    const deleteButton = findElement(footer, node => node.props?.accessibilityLabel === "editGroup.deleteA11y");
    assert.ok(saveButton && deleteButton);
    const headerSave = findElement(tree, node => node.type === "screen").props.options.headerRight();
    assert.equal(headerSave.props.accessibilityLabel, "editGroup.saveA11y");
    assert.equal(headerSave.props.disabled, false);
    await (rename ? headerSave : saveButton).props.onPress();
    if (rename) assert.deepEqual(metadata, {name: "My group"});
    else if (activeSource === "cloud") assert.equal(metadata, undefined);
    else assert.deepEqual(metadata, {});
    assert.deepEqual(changes, {add: ["b"], remove: []});
}

test("A delayed group refresh preserves untouched additions and removals during editing", () => checkGroupEdit("local"));
test("Promjena članstva u cloudu preskače upis grupe", () => checkGroupEdit("cloud"));
test("Preimenovanje grupe ne vraća zastarjelu ocjenu i vrstu", () => checkGroupEdit("cloud", true));

test("Group picker bulk actions use visible IDs and retain the total selected count", () => {
    const jsx = (type, props) => ({type, props});
    const calls = [];
    const statusCalls = [];
    const picker = {
        query: "", setQuery() {}, platform: "Nintendo Switch", setPlatform() {},
        status: "playing", setStatus: update => statusCalls.push(update), sort: "az", setSort() {},
        platforms: ["Nintendo Switch", "PC"],
        visibleGames: [{db_id: "a", title: "A"}, {db_id: "b", title: "B"}],
        filtersActive: true, reset() {},
    };
    const {default: Controls} = load("components/GroupGameControls.tsx", {
        react: {}, "react/jsx-runtime": {jsx, jsxs: jsx},
        "react-native": {Pressable: "button", TextInput: "input", Text: "text", View: "view", StyleSheet: {create: value => value},
            useWindowDimensions: () => ({width: 390, height: 844})},
        "expo-symbols": {},
        "react-i18next": {useTranslation: () => ({t: (key, options) => options?.count === undefined ? key : `${key}:${options.count}`})},
        "@/common/StatusCommons": statusCommons,
        "@/context/theme": {useTheme: () => ({themeColors: {card: "card", secondaryText: "secondary", text: "text", accent: "accent"}})},
        "@/hooks/useImpact": {useImpact: () => () => {}},
        "@/hooks/useGroupGamePicker": {groupGameId: game => game.db_id ?? game.game_id, useGroupGamePicker() {}},
        "@/utils/library": {sortKeys: ["az"]},
        "@/components/SelectMenu": {__esModule: true, default: "select"},
        "@/components/SortMenu": {__esModule: true, default: "sort"},
        "@/components/PlatformIcon": {__esModule: true, default: "platformIcon", usePlatformColor: () => "platformColor"},
    });
    const render = selectedIds => Controls({picker, selectedIds,
        onSelectedChange: (ids, selected) => calls.push({ids, selected})});
    let tree = render(["hidden", "a"]);
    findElement(tree, node => node.props?.accessibilityLabel === "groups.selectFiltered").props.onPress();
    assert.deepEqual(calls[0], {ids: ["a", "b"], selected: true});
    assert.ok(findElement(tree, node => node.props?.children === "groups.selectedCount:2"));
    const statusMenu = findElement(tree, node => node.props?.accessibilityLabel === "groups.filterStatusA11y");
    assert.equal(statusMenu.props.selected, "playing");
    assert.equal(statusMenu.props.trigger.props.name, "play.circle");
    assert.equal(statusMenu.props.trigger.props.tintColor, statusCommons.STATUS_CONFIG.playing.bg);
    assert.equal(statusMenu.props.trigger.props.size, 22);
    assert.deepEqual(statusMenu.props.options.map(option => option.value),
        ["all", "playing", "paused", "completed", "dropped", "backlog", "wishlist"]);
    statusMenu.props.onSelect("playing");
    assert.equal(statusCalls[0]("playing"), null);
    statusMenu.props.onSelect("paused");
    assert.equal(statusCalls[1]("playing"), "paused");
    statusMenu.props.onSelect("all");
    assert.equal(statusCalls[2], null);
    const idleTree = Controls({picker: {...picker, status: null, platform: null}, selectedIds: [], onSelectedChange() {}});
    const idleMenu = findElement(idleTree, node => node.props?.accessibilityLabel === "groups.filterStatusA11y");
    assert.equal(idleMenu.props.selected, "all");
    assert.equal(idleMenu.props.trigger.props.name, "line.3.horizontal.decrease.circle");
    const statusLabel = statusMenu.props.triggerLabel;
    assert.equal(statusLabel.props.children, "Playing");
    assert.ok(statusLabel.props.style.some(style => style?.fontWeight === "700"));
    assert.ok(statusLabel.props.style.some(style => style?.color === statusCommons.STATUS_CONFIG.playing.bg));
    assert.equal(statusMenu.props.triggerStyle.backgroundColor, "card");
    assert.equal(idleMenu.props.triggerLabel.props.children, "groups.allStatuses");
    const platformMenu = findElement(tree, node => node.props?.accessibilityLabel === "groups.filterPlatformA11y");
    assert.equal(platformMenu.props.trigger.props.size, 22);
    assert.equal(platformMenu.props.triggerLabel.props.children, "Nintendo Switch");
    assert.equal(platformMenu.props.triggerLabel.props.adjustsFontSizeToFit, true);
    assert.ok(platformMenu.props.triggerLabel.props.style.some(style => style?.fontWeight === "700"));
    assert.ok(platformMenu.props.triggerLabel.props.style.some(style => style?.color === "platformColor"));
    assert.equal(platformMenu.props.triggerStyle.backgroundColor, "card");
    const idlePlatformMenu = findElement(idleTree, node => node.props?.accessibilityLabel === "groups.filterPlatformA11y");
    assert.equal(idlePlatformMenu.props.triggerLabel.props.children, "favorites.allGames");
    assert.equal(idlePlatformMenu.props.trigger.props.name, "gamecontroller.fill");
    tree = render(["hidden", "a", "b"]);
    assert.ok(findElement(tree, node => node.props?.children === "groups.selectedCount:3"));
    findElement(tree, node => node.props?.accessibilityLabel === "groups.clearFiltered").props.onPress();
    assert.deepEqual(calls[1], {ids: ["a", "b"], selected: false});
});

test("Group picker defaults to newest added first", () => {
    const hooks = modalHooks();
    const {useGroupGamePicker} = load("hooks/useGroupGamePicker.ts", {
        react: {...hooks.react, useMemo: fn => fn()},
        "@/utils/library": load("utils/library.ts", {}),
    });
    let picker;
    hooks.render(() => {
        picker = useGroupGamePicker([
            {db_id: "a", title: "A", created_at: "2024-01-01T00:00:00Z"},
            {db_id: "b", title: "B", created_at: "2024-06-01T00:00:00Z"},
        ], "en");
    });
    assert.equal(picker.sort, "newest");
    assert.deepEqual(picker.visibleGames.map(game => game.db_id), ["b", "a"]);
});

test("Group share enforces cloud ownership, scope, retry and native cancellation", async () => {
    const hooks = modalHooks();
    const jsx = (type, props) => ({type, props});
    let focus, cleanup;
    let user = {id: "player"};
    let local = false;
    let settings = {username: "player-a", share_scope: "library"};
    let shareError = false;
    const pending = [], shareCalls = [], copyCalls = [], alerts = [], routes = [];
    const library = load("services/libraryShare.ts", {
        "./supabase": {supabase: {}, requireSession: async () => {}},
    });
    const {default: Button} = load("components/GroupShareButton.tsx", {
        react: {...hooks.react, useCallback: callback => callback},
        "react/jsx-runtime": {jsx, jsxs: jsx},
        "react-native": {
            ActivityIndicator: "spinner", Pressable: "button", StyleSheet: {create: value => value},
            Share: {share: async content => {
                shareCalls.push(content);
                if (shareError) throw new Error("offline");
                return {action: "dismissedAction"};
            }},
            Alert: {alert: (...args) => alerts.push(args)},
        },
        "expo-router": {useFocusEffect: callback => { focus = callback; }, useRouter: () => ({push: route => routes.push(route)})},
        "expo-symbols": {},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/auth": {useAuth: () => ({user})},
        "@/context/localMode": {useLocalMode: () => ({activeSource: local ? "local" : "cloud"})},
        "@/context/theme": {useTheme: () => ({themeColors: {accent: "accent", text: "text", secondaryText: "secondary"}})},
        "@/hooks/useCopy": {useCopy: () => ({copy: async (key, value) => { copyCalls.push([key, value]); }, copied: ""})},
        "@/services/libraryShare": {...library, loadShareSettings: () => new Promise((resolve, reject) => pending.push({resolve, reject}))},
    });
    const group = {id: "95d7ffe5-ae1c-4c48-a715-1a71c1bd3fde", user_id: "player", name: "Group", type: null, rating: null, created_at: null};
    let currentGroup = group;
    const render = () => hooks.render(() => {
        const wrapper = Button({group: currentGroup});
        if (!wrapper) return null;
        return typeof wrapper.type === "function" ? wrapper.type(wrapper.props) : wrapper;
    });
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const reload = () => {
        cleanup?.();
        cleanup = focus();
    };
    const resolveLoad = async () => {
        pending.shift().resolve(settings);
        await flush();
    };
    const shareButton = tree => findElement(tree, node => node.props?.accessibilityLabel === "groups.shareA11y");
    const url = `https://gamenote.eu/player-a?tab=groups&group=${group.id}`;

    assert.equal(render().type, "spinner");
    cleanup = focus();
    const stale = pending.shift();
    reload();
    stale.resolve(settings);
    await flush();
    assert.equal(render().type, "spinner");
    await resolveLoad();
    const button = shareButton(render());
    assert.equal(button.props.style.width, 44);
    assert.equal(button.props.style.height, 44);
    assert.equal(button.props.children.props.size, 24);
    button.props.onPress();
    button.props.onPress();
    await flush();
    assert.deepEqual(shareCalls, [{url}]);
    assert.equal(alerts.length, 0);
    shareButton(render()).props.onLongPress();
    await flush();
    assert.deepEqual(copyCalls, [["group", url]]);

    shareError = true;
    shareButton(render()).props.onPress();
    await flush();
    assert.equal(alerts.at(-1)[0], "libraryShare.shareError");
    shareError = false;

    settings = {username: "player-a", share_scope: "none"};
    reload();
    await resolveLoad();
    const disabled = shareButton(render());
    const sharesBefore = shareCalls.length;
    disabled.props.onPress();
    disabled.props.onLongPress();
    assert.equal(shareCalls.length, sharesBefore);
    assert.equal(copyCalls.length, 1);
    const disabledAlert = alerts.at(-1);
    assert.equal(disabledAlert[0], "groups.shareA11y");
    assert.equal(disabledAlert[1], "groups.shareDisabled");
    disabledAlert[2][1].onPress();
    assert.deepEqual(routes, ["/(modals)/shareProfileModal"]);

    settings = {username: "player-a", share_scope: "all"};
    reload();
    pending.shift().reject(new Error("offline"));
    await flush();
    findElement(render(), node => node.props?.accessibilityLabel === "ui.retry").props.onPress();
    const loadAlert = alerts.at(-1);
    assert.equal(loadAlert[0], "libraryShare.loadError");
    loadAlert[2][1].onPress();
    await resolveLoad();
    assert.ok(shareButton(render()));

    local = true;
    assert.equal(render(), null);
    local = false;
    user = null;
    assert.equal(render(), null);
    user = {id: "other"};
    assert.equal(render(), null);
    user = {id: "player"};
    currentGroup = {...group, id: "local-id"};
    assert.equal(render(), null);
    currentGroup = {...group, user_id: "other"};
    assert.equal(render(), null);
});

test("Reverting sharing to none disables both Save and the dirty guard after entering a name", async () => {
    const hooks = modalHooks();
    const jsx = (type, props, key) => ({type, props, key});
    let dirty;
    let mounted = false;
    let userId = "user";
    const {default: Modal} = load("app/(modals)/shareProfileModal.tsx", {
        react: {...hooks.react, useEffect: effect => { if (!mounted) effect(); }},
        "react/jsx-runtime": {jsx, jsxs: jsx},
        "react-native": {StyleSheet: {create: styles => styles}, Keyboard: {dismiss() {}}},
        "expo-router": {Stack: {}, useRouter: () => ({}), usePreventRemove: value => { dirty = value; }},
        "expo-symbols": {}, "expo-haptics": {}, "expo-clipboard": {},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/auth": {useAuth: () => ({user: {id: userId}})},
        "@/context/settings": {useSettings: () => ({})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/common/StatusCommons": statusCommons, "@/components/AccountModal": {ModalInput: "input"},
        "@/services/libraryShare": {SHARE_SCOPES: ["none", "library"], publicProfileUrl: () => "",
            loadShareSettings: async () => ({share_scope: "none", username: ""})},
    });
    const Sharing = () => {
        const form = Modal();
        return form.type(form.props);
    };
    hooks.render(Sharing);
    mounted = true;
    await Promise.resolve();
    const option = name => findElement(hooks.render(Sharing), node => node.props?.accessibilityLabel === "libraryShare." + name);
    option("library").props.onPress();
    option("username").props.onChangeText("Demo");
    const none = option("none");
    assert.equal(dirty, true);
    none.props.onPress();
    const view = hooks.render(Sharing);
    assert.equal(dirty, false);
    assert.equal(findElement(view, node => node.props?.label === "common.saveChanges").props.disabled, true);
    assert.equal(findElement(view, node => node.type === "input"), undefined);
    assert.ok(findElement(view, node => node.props?.children === "libraryShare.scopeHint"));
    assert.ok(findElement(view, node => node.props?.children === "libraryShare.statsCategory"));
    const firstKey = Modal().key;
    userId = "other";
    assert.notEqual(Modal().key, firstKey);
});

test("A preference failure after SQLite reset reports partial success and publishes the empty profile", async () => {
    const {data} = fixture();
    await data.addLocalGame(game("Original"));
    const screen = localSettings({...data.getLocalState(), storageSize: 0, eraseLocalProfile: data.deleteLocalProfile},
        data, {}, {clearLibraryPreferences: async () => { throw Error("storage"); }});
    screen.button("deleteProfile").props.onPress();
    await screen.actions()[1].onPress();
    assert.equal(screen.alert(), "screens.localMode.preferencesError");
    assert.equal(data.getLocalState().document.games.length, 0);
    assert.equal((await data.loadLocalData()).games.length, 0);
});

test("Mirror follows shortened pages for all tables and preserves local photos, edits and links", async () => {
    const {data, reopen} = fixture();
    const local = await data.addLocalGame(game("Independent"));
    const ids = Array.from({length: 600}, (_, i) => String(i).padStart(3, "0"));
    const rows = {
        games: ids.map(id => ({id, title: "Game " + id, game_api_id: id})),
        groups: ids.map(id => ({id, name: "Group " + id})),
        game_groups: ids.map(id => ({id, game_id: id, group_id: id})),
    };
    let limit = 500;
    const mirror = mirrorFixture(data, async (table, cursor, size) => {
        const remaining = rows[table].filter(row => row.id > cursor);
        const cap = cursor && limit === 250 ? 125 : limit;
        return {data: remaining.slice(0, Math.min(cap, size)), count: remaining.length, error: null};
    });
    await mirror.syncLocalMirror("my-account", () => true, {name: "Cloud"});
    const before = await data.loadLocalData();
    const last = before.mirrors["my-account"].games["599"].id;
    await data.updateLocalGame(last, {notes: "My notes"}, undefined, {poster: photo(8), added: [photo(9)], removed: []});
    for (limit of [250, 500]) {
        await mirror.syncLocalMirror("my-account", () => true);
        const restarted = reopen();
        const doc = await restarted.loadLocalData();
        assert.equal(doc.games.length, 601);
        assert.equal(doc.groups.length, 600);
        assert.equal(doc.game_groups.length, 600);
        assert.equal(doc.games[0].db_id, local.db_id);
        assert.equal(doc.games.find(g => g.db_id === last).notes, "My notes");
        assert.ok(doc.game_groups.some(link => link.game_id === last && link.group_id === doc.mirrors["my-account"].groups["599"].id));
        assert.deepEqual(await posterFor(restarted, last), await photo(8).bytes());
        assert.deepEqual(await photosFor(restarted, last), [9]);
    }
});

test("Mirror rejects incomplete or inconsistent results without committing any table", async () => {
    const {data, db, saved} = fixture();
    const games = [{id: "a", title: "First"}, {id: "b", title: "Last"}];
    let fault;
    const mirror = mirrorFixture(data, async (table, cursor, size) => {
        if (table === "groups") return {data: [{id: "group", name: fault || "Original"}]};
        if (table === "game_groups") return {data: fault === "link" ? [{id: "link", game_id: "missing", group_id: "group"}] : []};
        if (size === Infinity) {
            if (fault === "confirmation failed") return {error: new Error("offline")};
            return {data: games};
        }
        if (fault === "empty") return {data: [], count: 0};
        if (fault === "missing count") return {data: games, count: null};
        if (fault === "short" || fault === "confirmation failed") return {data: [games[0]], count: 1};
        if (!cursor) return {data: [games[0]], count: 2};
        if (fault === "offline") return {error: new Error("offline")};
        if (fault === "duplicate") return {data: [games[0]], count: 1};
        if (fault === "stalled") return {data: [], count: 1};
        if (fault === "changed count") return {data: [games[1]], count: 2};
        return {data: [games[1]], count: 1};
    });
    await mirror.syncLocalMirror("my-account", () => true, {name: "Cloud"});
    const previous = await saved();
    const writes = db.transactionCount();
    for (fault of ["empty", "missing count", "short", "offline", "duplicate", "stalled", "changed count", "link", "confirmation failed"]) {
        await assert.rejects(mirror.syncLocalMirror("my-account", () => true, undefined, true), /mirrorIncomplete|offline/, fault);
        assert.equal(db.transactionCount(), writes);
        assert.deepEqual(await saved(), previous);
    }
});

test("Mirror checks missing cached IDs against the server and applies confirmed deletions only", async () => {
    const {data, saved} = fixture();
    const cached = [game("Cached", {db_id: "original"})];
    let remote = [{id: "original"}];
    const mirror = mirrorFixture(data, async table => ({data: table === "games" ? remote : []}), cached);
    await mirror.syncLocalMirror("my-account", () => true, {name: "Cloud"});
    cached.length = 0;
    await assert.rejects(mirror.syncLocalMirror("my-account", () => true), /mirrorIncomplete/);
    assert.equal((await saved()).games.length, 1);
    remote = [];
    await mirror.syncLocalMirror("my-account", () => true);
    assert.equal((await saved()).games.length, 0);
});

test("Mirror handles exact page boundaries and confirmed bulk deletions", async () => {
    const {data, saved} = fixture();
    const rows = Array.from({length: 600}, (_, i) => ({id: String(i).padStart(3, "0"), title: "Game " + i}));
    let count = 0;
    const mirror = mirrorFixture(data, async (table, cursor, size) => {
        if (table !== "games") return {data: []};
        const remaining = rows.slice(0, count).filter(row => row.id > cursor);
        return {data: remaining.slice(0, size), count: remaining.length};
    });
    await mirror.syncLocalMirror("my-account", () => true, {name: "Cloud"});
    for (count of [1, 249, 250, 499, 500, 501, 600, 0]) {
        await mirror.syncLocalMirror("my-account", () => true);
        assert.equal((await saved()).games.length, count);
    }
});

test("Zrcaljenje čuva različita polja i odbija sukob na istom polju", async () => {
    const {data, reopen} = fixture();
    const original = await data.addLocalGame(game("Version", {rating: 2, notes: "old"}));
    await data.updateLocalGame(original.db_id, {rating: 4});
    await data.updateLocalGame(original.db_id, {notes: "new"}, undefined, undefined, original);
    await assert.rejects(data.updateLocalGame(original.db_id, {rating: 1}, undefined, undefined, original), /localConflict/);
    const [saved] = (await reopen().loadLocalData()).games;
    assert.equal(saved.rating, 4);
    assert.equal(saved.notes, "new");
});

test("Brisanje prve od 5000 igara i dodavanje grupe mijenjaju po jedan redak", async () => {
    const doc = legacyDocument();
    doc.games = Array.from({length: 5000}, (_, i) => game("Game " + i, {db_id: String(i), notes: "x".repeat(500)}));
    const {data, db, reopen} = fixture(JSON.stringify(doc));
    await data.loadLocalData();
    const total = () => db.db.prepare("SELECT total_changes() AS n").get().n;
    const before = total();
    await data.deleteLocalGame("0");
    assert.equal(total() - before, 1);
    const created = await data.createLocalGroup({name: "New", rating: null, type: "collection"});
    assert.equal(total() - before, 2);
    const again = reopen();
    const added = await again.addLocalGame(game("End"));
    const saved = await reopen().loadLocalData();
    assert.deepEqual(saved.games.map(item => item.db_id), [...doc.games.slice(1).map(item => item.db_id), added.db_id]);
    assert.deepEqual(saved.groups.map(item => item.id), [created.id, "group"]);
});

test("Neispravne IGDB vjerodajnice ne zamjenjuju spremljene, uklanjanje prekida zahtjev", async context => {
    let saved = JSON.stringify({clientId: "old", clientSecret: "saved"});
    const api = load("services/igdbApi.ts", {"expo-secure-store": {
        getItemAsync: async () => saved,
        setItemAsync: async (_, value) => { saved = value; },
        deleteItemAsync: async () => { saved = null; },
    }});
    const ready = Promise.withResolvers();
    context.mock.method(globalThis, "fetch", async (url, init) => {
        if (url.includes("twitch")) {
            if (init.body.includes("wrong")) return new Response(null, {status: 401});
            return Response.json({access_token: "token", expires_in: 600});
        }
        ready.resolve();
        return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(Error("cancel"))));
    });
    await assert.rejects(api.saveIgdbCredentials("wrong", "pair"), /igdbCredentials/);
    assert.equal(JSON.parse(saved).clientId, "old");
    const result = assert.rejects(api.searchIgdbGames("game"), /cancel/);
    await ready.promise;
    await api.removeIgdbCredentials();
    await result;
    assert.equal(saved, null);
    assert.equal(await api.hasIgdbCredentials(), false);
});

test("Nedostatak prostora za izvoz ne otvara dijeljenje", async () => {
    const {data, fileSystem} = fixture();
    const backup = load("services/localBackup.ts", {
        "@/services/localData": data, "@/services/localDatabase": {}, "expo-sqlite": {},
        "expo-document-picker": {}, "react-native": {Share: {share: assert.fail}},
        "expo-file-system/legacy": {...fileSystem, getFreeDiskStorageAsync: async () => 0},
    });
    await assert.rejects(backup.exportBackup(), /space/);
});

test("Dekoder odbija nečitljiv JPEG i uklanja privremenu sliku", async () => {
    let deleted = 0;
    const {verifyPhoto} = load("services/backupPhoto.ts", {
        expo,
        "expo-file-system": {Paths: {cache: ""}, File: class {
            exists = true;
            async write() {}
            delete() { deleted++; }
        }},
        "expo-image-manipulator": {ImageManipulator: {manipulate: () => ({
            renderAsync: async () => { throw Error("decode"); }, release() {},
        })}},
    });
    await assert.rejects(verifyPhoto(Uint8Array.of(255, 216)), /localBackup/);
    await assert.rejects(verifyPhoto(await photo(3).bytes()), /decode/);
    assert.equal(deleted, 1);
});

function galleryFixture(data, write) {
    let removed = 0;
    let hooks;
    const {default: GalleryPhoto} = load("components/GalleryPhoto.tsx", {
        react: {
            useRef: value => hooks.react.useRef(value),
            useState: initial => hooks.react.useState(initial),
            useEffect(effect, deps) {
                const state = hooks.react.useRef({}).current;
                if (state.deps && deps.every((value, i) => value === state.deps[i])) return;
                state.cleanup?.();
                state.deps = deps;
                state.cleanup = effect();
                hooks.cleanups.add(state);
            },
        },
        "react/jsx-runtime": {jsx: (type, props) => ({type, props})},
        "react-native": {Pressable: "button", View: "view", StyleSheet: {create: styles => styles}},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "expo-symbols": {}, "expo-image": {Image: "image"},
        "expo-file-system": {Paths: {cache: ""}, File: class {
            uri = "file:///test.jpg";
            write = write;
        }},
        "@/services/localData": data, "@/services/localPhotos": {removeCachedPhoto: () => removed++},
    });
    function mount(props) {
        const instance = {...modalHooks(), cleanups: new Set()};
        const render = () => {
            hooks = instance;
            return hooks.render(() => GalleryPhoto(props));
        };
        render();
        return {render, unmount: () => { for (const state of instance.cleanups) state.cleanup?.(); }};
    }
    return {mount, removed: () => removed};
}

test("Galerija od 100 slika dijeli vidljivi JPEG i dopušta upis tijekom pripreme", {timeout: 5000}, async () => {
    const {data} = fixture();
    const record = await data.addLocalGame(game("Gallery"), [], {added: Array.from({length: 100}, (_, i) => photo(i)), removed: []});
    const ids = await data.screenshotIds(record.db_id);
    assert.equal(ids.length, 100);
    const item = {id: ids[1].id, gameId: record.db_id, version: data.photoVersion(record.db_id), key: "shared"};
    const writes = [];
    const ready = Promise.withResolvers();
    const gallery = galleryFixture(data, async bytes => {
        writes.push(bytes[2]);
        await ready.promise;
    });
    const first = gallery.mount({item});
    const second = gallery.mount({item});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(writes, [1]);
    await data.updateLocalGame(record.db_id, {rating: 4});
    assert.equal((await data.loadLocalData()).games[0].rating, 4);
    ready.resolve(undefined);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(first.render().props.source.uri, "file:///test.jpg");
    first.unmount();
    assert.equal(gallery.removed(), 0);
    second.unmount();
    await Promise.resolve();
    assert.equal(gallery.removed(), 1);
    await data.deleteLocalProfile();
    assert.equal(await data.readScreenshot(item.gameId, item.id, item.version, new AbortController().signal), undefined);
});

test("Galerija ponavlja neuspjeli JPEG samo za odabranu sliku", async () => {
    const {data} = fixture();
    const record = await data.addLocalGame(game("Retry"), [], {added: [photo(7)], removed: []});
    const [{id}] = await data.screenshotIds(record.db_id);
    const item = {id, gameId: record.db_id, version: data.photoVersion(record.db_id), key: "failed"};
    let attempts = 0;
    const gallery = galleryFixture(data, async () => {
        if (++attempts === 1) throw Error("disk");
    });
    let failures = 0;
    const full = gallery.mount({item, onFailure: () => failures++});
    const editor = gallery.mount({item});
    const thumbnail = gallery.mount({item, button: {onPress: assert.fail}});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(failures, 1);
    assert.equal(full.render().type, "image");
    assert.equal(editor.render().props.accessibilityLabel, "gallery.retry");
    const retry = thumbnail.render();
    assert.equal(retry.props.accessibilityLabel, "gallery.retry");
    retry.props.onPress();
    thumbnail.render();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(thumbnail.render().props.children.props.source.uri, "file:///test.jpg");
    assert.equal(editor.render().props.accessibilityLabel, "gallery.retry");
    assert.equal(attempts, 2);
    const url = "https://example.org/photo.jpg";
    const remote = gallery.mount({item: url});
    remote.render().props.onError();
    remote.render().props.onPress();
    assert.equal(remote.render().props.source.uri, url);
    remote.unmount();
    full.unmount();
    editor.unmount();
    thumbnail.unmount();
    await Promise.resolve();
    assert.equal(gallery.removed(), 2);
});

test("Dijagnostika koristi provjerenu reviziju i ponovno provjerava nakon upisa", async () => {
    const {data, db} = fixture();
    await data.loadLocalData();
    const read = db.getFirstAsync;
    let checks = 0;
    db.getFirstAsync = (sql, params) => {
        if (sql.includes("quick_check")) checks++;
        return read(sql, params);
    };
    await data.checkLocalDatabase(false);
    await data.checkLocalDatabase(false);
    assert.equal(checks, 1);
    await data.addLocalGame(game("New"));
    await data.checkLocalDatabase(false);
    await data.checkLocalDatabase();
    assert.equal(checks, 3);
});

test("Registracija zaključava dvostruki dodir i dopušta ponavljanje nakon prekida", async () => {
    const hooks = modalHooks();
    const links = [];
    const calls = [];
    const alert = [];
    const pending = Promise.withResolvers();
    const element = (type, props) => ({type, props});
    const {default: Register} = load("app/(modals)/registerModal.tsx", {
        react: hooks.react, "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {StyleSheet: {create: styles => styles}, Alert: {alert: (...args) => alert.push(args)}},
        "expo-router": {useRouter: () => ({push: path => links.push(path)})}, "expo-symbols": {},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})}, "@/constants/layout": {screenContent: {}},
        "@/components/LocalModeEntry": {}, "@/components/PasswordInput": {},
        "@/context/auth": {useAuth: () => ({signUp: (...args) => {
            calls.push(args);
            if (calls.length === 1) return pending.promise;
            if (calls.length === 2) return Promise.resolve({success: false, error: "accountErrors.registration"});
            return Promise.resolve({success: true});
        }})},
    });
    const field = key => findElement(hooks.render(Register), item => item.props?.placeholder === "register." + key);
    assert.equal(field("usernamePlaceholder").props.textContentType, "nickname");
    assert.equal(field("emailPlaceholder").props.textContentType, "username");
    for (const key of ["passwordPlaceholder", "confirmPlaceholder"]) {
        assert.equal(field(key).props.textContentType, "newPassword");
        assert.equal(field(key).props.passwordRules, "minlength: 8; required: digit;");
    }
    for (const [key, value] of [["usernamePlaceholder", "Player"], ["emailPlaceholder", "a@example.test"],
        ["passwordPlaceholder", "Password1"], ["confirmPlaceholder", "Password1"]]) field(key).props.onChangeText(value);
    const button = key => findElement(hooks.render(Register), item => item.props?.accessibilityLabel === "register." + key);
    for (const key of ["termsLink", "privacyInline"]) {
        findElement(hooks.render(Register), item => item.props?.children === "register." + key).props.onPress();
    }
    assert.deepEqual(links, ["/settings/terms", "/settings/privacy"]);
    assert.equal(button("tosA11y").props.accessibilityState.checked, false);
    button("tosA11y").props.onPress();
    const submit = button("registerButton").props.onPress;
    const first = submit();
    await submit();
    assert.equal(calls.length, 1);
    pending.reject(Error("offline"));
    await first;
    assert.deepEqual(alert[0], ["register.errorTitle", "accountErrors.registration"]);
    assert.equal(button("registerButton").props.disabled, false);
    await button("registerButton").props.onPress();
    assert.deepEqual(alert[1], alert[0]);
    await button("registerButton").props.onPress();
    assert.deepEqual(alert[2], ["register.accountCreated", "register.welcomeMsg"]);
    assert.equal(alert.length, 3);
});

test("Grupe razlikuju učitavanje, grešku i prazan popis te skrivaju obrisane igre", () => {
    const calls = [];
    const group = {id: "group", name: "RPG"};
    const groups = {
        groups: [], isLoading: true, error: null,
        getGamesInGroup: () => ["deleted", "kept"],
        refreshGroups: () => calls.push("groups"),
    };
    const game = {db_id: "kept", image_url: "https://example.test/cover.jpg"};
    const library = {games: [game], refresh: () => calls.push("games")};
    const element = (type, props) => ({type, props});
    const {default: Groups} = load("app/(tabs)/groups/index.tsx", {
        react: {useMemo: fn => fn()}, "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {StyleSheet: {create: styles => styles}, ActivityIndicator: "spinner", Text: "text"},
        "@/constants/layout": {screenContent: {}}, "@/components/ScreenViewport": {ScreenFlatList: "list"},
        "@/services/localData": {}, "@/context/localMode": {useGamePresentation: () => ({imageUrl: value => value})},
        "@/components/GroupPoster": {__esModule: true, default: "poster"}, "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/context/GroupsContext": {useGroups: () => groups}, "@/hooks/useUserGames": {useUserGames: () => library},
        "expo-router": {}, "expo-symbols": {},
        "react-i18next": {useTranslation: () => ({t: (key, options) => key === "screens.localMode.gameCount" ? String(options.count) : key})},
    });
    const hasText = (node, text) => !!findElement(node, item => item.props?.children === text);
    assert.equal(Groups().props.ListEmptyComponent.type, "spinner");
    groups.isLoading = false;
    groups.error = "groups.loadError";
    const failed = Groups().props;
    assert.equal(failed.ListEmptyComponent, undefined);
    assert.ok(hasText(failed.ListHeaderComponent, "groups.loadError"));
    failed.ListHeaderComponent.props.onPress();
    assert.deepEqual(calls, ["games", "groups"]);
    groups.error = "screens.localMode.storageError";
    assert.ok(hasText(Groups().props.ListHeaderComponent, "screens.localMode.storageError"));
    groups.error = null;
    library.error = "Failed to fetch";
    assert.ok(hasText(Groups().props.ListHeaderComponent, "ui.failed"));
    library.error = null;
    assert.ok(hasText(Groups().props.ListEmptyComponent, "groups.empty"));
    groups.groups = [group];
    groups.error = "groups.loadError";
    assert.ok(hasText(Groups().props.ListHeaderComponent, "ui.stale"));
    const renderGroup = () => Groups().props.renderItem({item: group});
    assert.ok(hasText(renderGroup(), "1"));
    const banner = card => findElement(card, item => item.type === "poster")?.props;
    assert.deepEqual(banner(renderGroup()).games, [game]);
    library.games = [];
    assert.ok(hasText(renderGroup(), "0"));
    const rated = [2, 4, 5, 3, 5, 1].map((rating, i) => ({...game, rating, db_id: String(i)}));
    library.games = [...rated, {db_id: "missing", rating: 5}];
    groups.getGamesInGroup = () => library.games.map(row => row.db_id);
    const card = renderGroup();
    assert.deepEqual(banner(card).games.map(game => game.db_id), ["2", "4", "1", "3"]);
    assert.ok(hasText(card, "7"));
    const {default: Fan} = load("components/GroupPoster.tsx", {
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {StyleSheet: {create: styles => styles}}, "expo-blur": {BlurView: "blur"}, "expo-image": {Image: "cover"},
        "@/context/theme": {useTheme: () => ({theme: "dark"})},
        "@/context/localMode": {useGamePresentation: () => ({isLocal: true, imageUrl: value => value})},
        "@/hooks/useLocalScreenshots": {useLocalPoster: game => game?.db_id === "2" ? "file:///local.jpg" : null},
    });
    const fan = Fan(banner(card));
    assert.ok(findElement(fan, node => node.type === "blur"));
    const covers = fan.props.children.at(-1);
    assert.equal(covers.length, 4);
    assert.equal(covers[0].props.children[0].props.source.uri, "file:///local.jpg");
    for (const cover of covers) assert.equal(cover.props.children[0].props.contentFit, "contain");
    const angles = covers.map(cover => parseFloat(cover.props.style[1].transform[1].rotate));
    assert.ok(angles[0] < 0 && angles[0] === -angles[3] && angles[1] === -angles[2]);
});

for (const cached of [false, true]) {
    test("Promjena formata serijala čuva bilješke do stvarne izmjene " + (cached ? "iz predmemorije" : "s poslužitelja"), async () => {
        const {data, reopen} = fixture();
        const series = [{id: 42, name: "Game"}, {id: "43", name: "Next"}];
        const row = {id: "source", game_api_id: "10", title: "Existing", notes: "Cloud", series_games: JSON.stringify(series)};
        const read = async table => ({data: table === "games" ? [row] : []});
        const game = mirrorRows.supabaseRowToGame(row);
        const mirror = mirrorFixture(data, read, cached ? [game] : null);
        await mirror.syncLocalMirror("my-account", () => true, {name: "Cloud"});
        const old = "v2:" + expo.uuid.v5(JSON.stringify(data.localGameFields({...game, series})));
        await data.editLocalDocument(doc => {
            doc.mirrors["my-account"].games.source.version = old;
            doc.games[0].notes = "Local draft";
        });
        await mirror.syncLocalMirror("my-account", () => true);
        const restarted = reopen();
        const doc = await restarted.loadLocalData();
        assert.equal(doc.games[0].notes, "Local draft");
        assert.notEqual(doc.mirrors["my-account"].games.source.version, old);
        row.notes = "Changed";
        await mirrorFixture(restarted, read).syncLocalMirror("my-account", () => true);
        assert.equal((await restarted.loadLocalData()).games[0].notes, "Changed");
    });
}

test("Uređivanje igre čeka zapis i čuva nacrt nakon osvježavanja", () => {
    const library = {games: [], isLoading: true};
    const editor = gameModal(library, {db_id: "g", title: "Old", notes: "Old"}, "cloud");
    assert.equal(editor.render().type, "spinner");
    library.games = [{db_id: "g", title: "Game", notes: "Current"}];
    library.isLoading = false;
    const notes = () => findElement(editor.render(), node => node.props?.accessibilityLabel === "editGame.notesLabel").props;
    assert.equal(notes().value, "Current");
    notes().onChangeText("Draft");
    library.games = [{db_id: "g", title: "Game", notes: "Server"}];
    assert.equal(notes().value, "Draft");
    library.games = [];
    assert.equal(editor.render().props.children, "gameDetails.notFound");
});

test("Gallery exports local and remote photos and cleans up on cancellation and revision changes", async () => {
    const shared = [];
    const removed = [];
    const controller = new AbortController();
    const item = {id: 5, gameId: "game", version: "v1"};
    let version = item.version;
    const bytes = Uint8Array.of(1, 2, 3);
    class File {
        constructor(...path) { this.uri = path.join("/"); }
        async write(content) { assert.deepEqual(content, bytes); }
    }
    const image = {release() {}, saveAsync: async () => ({uri: "file:///cache/web.png"})};
    const {exportPhoto} = load("services/galleryExport.ts", {
        "expo-file-system": {File, Paths: {cache: "file:///cache"}},
        "expo-image": {Image: {loadAsync: async () => image}},
        "expo-image-manipulator": {ImageManipulator: {manipulate: () => ({renderAsync: async () => image, release() {}})}, SaveFormat: {PNG: "png"}},
        "@/services/localData": {photoVersion: () => version, localUuid: () => "local", readScreenshot: async () => bytes},
        "@/services/localPhotos": {removeCachedPhoto: file => removed.push(file.uri)},
        "react-native": {Share: {share: async ({url}) => shared.push(url)}},
    });
    await exportPhoto(item, controller.signal);
    await exportPhoto("https://images.example.test/photo.png", controller.signal);
    assert.deepEqual(shared, ["file:///cache/local.jpg", "file:///cache/web.png"]);
    assert.deepEqual(removed, shared);
    version = "v2";
    await assert.rejects(exportPhoto(item, controller.signal), /localPhoto/);
    await assert.rejects(exportPhoto("file:///private", controller.signal), /galleryUrl/);
    controller.abort();
    await assert.rejects(exportPhoto(item, controller.signal));
    assert.equal(shared.length, 2);
    assert.deepEqual(removed, [...shared, shared[0]]);
});

test("Cloud gallery survives SQLite reopen and a new mirrored hero preserves gameplay and attachments", async () => {
    const {data, reopen, saved} = fixture();
    const images = ["art", "one", "two"].map(key => "https://images.example/" + key);
    const row = {id: "cloud", game_api_id: "71", title: "Game", screenshot_urls: JSON.stringify(images)};
    const mirror = mirrorFixture(data, async table => ({data: table === "games" ? [row] : [], error: null}));
    await mirror.syncLocalMirror("my-account", () => true, {name: "Player", profileUrl: ""});
    const [item] = (await saved()).games;
    assert.deepEqual(item.screenshot_urls, images);
    await data.updateLocalGame(item.db_id, {}, undefined, {added: [photo(7)], removed: []});
    const next = "https://images.example/new";
    row.screenshot_urls = JSON.stringify([next]);
    await mirror.syncLocalMirror("my-account", () => true);
    const restarted = reopen();
    const [record] = (await restarted.loadLocalData()).games;
    assert.equal(record.game_id, "71");
    assert.deepEqual(record.screenshot_urls, [next, images[1], images[2]]);
    assert.deepEqual(await photosFor(restarted, record.db_id), [7]);
});

test("Only a new catalog game suggests the achievement total and respects manual corrections", () => {
    const {catalogGame} = load("utils/catalog.ts", {});
    const item = {id: 42, name: "Game", platforms: [{platform: {id: 6}}], achievements_count: 53};
    const modal = gameModal({}, undefined, "cloud");
    modal.params.game = JSON.stringify(catalogGame(item, item, []));
    const total = () => findElement(modal.render(), node => node.props?.accessibilityLabel === "ui.total").props;
    assert.equal(total().value, "53");
    total().onChangeText("60");
    modal.select("Steam Achievements", "completion_standard");
    assert.equal(total().value, "100");
    modal.select("Completion %", "trophies_psn");
    assert.equal(total().value, "60");
    const choose = gameModal({}, undefined, "cloud");
    choose.params.game = JSON.stringify(catalogGame(item, {...item, platforms: [{id: 6}, {id: 167}]}, []));
    choose.select("editGame.platformDefault", "PlayStation 5");
    assert.equal(findElement(choose.render(), node => node.props?.accessibilityLabel === "ui.total").props.value, "53");
    const noCount = {...item, achievements_count: 0};
    assert.equal(catalogGame(noCount, noCount, []).progress_total, undefined);
    assert.equal(catalogGame(item, noCount, []).progress_total, 53);
    assert.equal(catalogGame(item, {...noCount, parent_achievements: [{}, {}]}, []).progress_total, 2);
    const edit = gameModal({}, {...game("Old"), db_id: "saved", platform: "Dreamcast", progress_total: 12}, "cloud");
    assert.equal(findElement(edit.render(), node => node.props?.accessibilityLabel === "ui.total").props.value, "12");
});


test("IGDB setup from game details starts at the credentials section", () => {
    const mode = {document: {profile: {}, games: [], groups: [], platforms: [], trackers: [], mirrors: {}}, storageSize: 0};
    const {tree} = localSettings(mode, {}, {}, {}, "en", {igdb: "1"});
    assert.equal(tree.props.children[0].props.title, "screens.localMode.igdb");
});
