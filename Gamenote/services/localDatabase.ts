import {verifyPhoto} from "@/services/backupPhoto";
import type {SQLiteDatabase, SQLiteBindValue} from "expo-sqlite";
import * as FileSystem from "expo-file-system/legacy";
import type {LocalTracker} from "@/common/ProgressSources";
import type {LocalDocument, LocalGame, LocalGroup, LocalGameGroup, LocalProfile} from "@/services/localData";
import {normalizeLegacyStatus, validateLocalDocument} from "@/services/localValidation";

export const DATABASE_NAME = "gamenote.db";
const DATABASE_VERSION = 4;
const APPLICATION_ID = 1196314452;
const BATCH_SIZE = 500;

const SCREENSHOTS = `
    CREATE TABLE screenshots (
        id INTEGER PRIMARY KEY,
        game_id TEXT NOT NULL REFERENCES games(db_id) ON DELETE CASCADE,
        data BLOB NOT NULL CHECK(typeof(data) = 'blob' AND length(data) > 0)
    );
    CREATE INDEX screenshots_by_game ON screenshots(game_id);
`;

const POSTERS = `
    CREATE TABLE posters (
        game_id TEXT PRIMARY KEY NOT NULL REFERENCES games(db_id) ON DELETE CASCADE,
        data BLOB NOT NULL CHECK(typeof(data) = 'blob' AND length(data) > 0)
    );
`;

export type Photo = {uri: string; bytes: () => Promise<Uint8Array>};
export type LocalPhotoChanges = {
    poster?: Photo | null;
    added: Photo[];
    removed: number[];
};
export type LocalPhotoWrite = {gameId: string; changes: LocalPhotoChanges};

const SCHEMA = `
    CREATE TABLE meta (
        id INTEGER PRIMARY KEY CHECK(id = 1),
        schema_version INTEGER NOT NULL,
        has_colors INTEGER NOT NULL,
        has_mirrors INTEGER NOT NULL,
        has_trackers INTEGER NOT NULL
    );
    CREATE TABLE profile (
        id INTEGER PRIMARY KEY CHECK(id = 1),
        name TEXT NOT NULL,
        profileUrl TEXT NOT NULL,
        avatar BLOB
    );
    CREATE TABLE platforms (name TEXT PRIMARY KEY NOT NULL, position INTEGER, color TEXT);
    CREATE TABLE trackers (key TEXT PRIMARY KEY NOT NULL, position INTEGER NOT NULL, label TEXT NOT NULL COLLATE NOCASE UNIQUE, color TEXT);
    CREATE TABLE games (
        db_id TEXT PRIMARY KEY NOT NULL,
        position INTEGER NOT NULL,
        data TEXT NOT NULL CHECK(db_id IS json_extract(data, '$.db_id')),
        game_id TEXT AS (json_extract(data, '$.game_id')),
        title TEXT AS (json_extract(data, '$.title')) NOT NULL,
        progress_mode TEXT AS (json_extract(data, '$.progress_mode')),
        progress_value INTEGER AS (json_extract(data, '$.progress_value')),
        progress_total INTEGER AS (json_extract(data, '$.progress_total')),
        CHECK (progress_mode NOT GLOB 'local_*' OR (
            typeof(progress_value) = 'integer' AND typeof(progress_total) = 'integer'
            AND progress_total > 0 AND progress_value BETWEEN 0 AND progress_total
        ))
    );
    CREATE TABLE groups (
        id TEXT PRIMARY KEY NOT NULL,
        position INTEGER NOT NULL,
        data TEXT NOT NULL CHECK(id IS json_extract(data, '$.id')),
        name TEXT AS (json_extract(data, '$.name')) NOT NULL
    );
    CREATE TABLE game_groups (
        id TEXT PRIMARY KEY NOT NULL,
        position INTEGER NOT NULL,
        data TEXT NOT NULL CHECK(id IS json_extract(data, '$.id')),
        game_id TEXT AS (json_extract(data, '$.game_id')) NOT NULL REFERENCES games(db_id) DEFERRABLE INITIALLY DEFERRED,
        group_id TEXT AS (json_extract(data, '$.group_id')) NOT NULL REFERENCES groups(id) DEFERRABLE INITIALLY DEFERRED
    );
    CREATE INDEX links_by_game ON game_groups(game_id);
    CREATE INDEX links_by_group ON game_groups(group_id);
    CREATE TABLE mirrors (user_id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)));
    ${SCREENSHOTS}
    ${POSTERS}
    PRAGMA application_id = ${APPLICATION_ID};
    PRAGMA user_version = ${DATABASE_VERSION};
`;

type Row = SQLiteBindValue[];
const columns = {
    meta: ["id", "schema_version", "has_colors", "has_mirrors", "has_trackers"],
    profile: ["id", "name", "profileUrl"],
    platforms: ["name", "position", "color"],
    trackers: ["key", "position", "label", "color"],
    games: ["db_id", "position", "data"],
    groups: ["id", "position", "data"],
    game_groups: ["id", "position", "data"],
    mirrors: ["user_id", "data"],
};

type Table = keyof typeof columns;

const positions = new WeakMap<object[], number[]>();

function recordRows<T extends object>(records: T[], other: T[] | undefined, id: (item: T) => string) {
    const result: Row[] = [];
    const order = positions.get(records) ?? records.map((_, index) => index);
    const unchanged = new Set(other);
    const previousOrder = other && positions.get(other);
    for (const [index, record] of records.entries()) {
        if (unchanged.has(record) && previousOrder) continue;
        result.push([id(record), order[index], JSON.stringify(record)]);
    }
    return result;
}

function prepareOrder<T extends object>(records: T[], previous: T[], id: (item: T) => string) {
    if (records === previous) return true;
    const old = positions.get(previous) ?? previous.map((_, i) => i);
    positions.set(previous, old);
    const byId = new Map(previous.map((item, index) => [id(item), old[index]]));
    const order = records.map(item => byId.get(id(item)));
    const first = order.findIndex(value => value !== undefined);
    // Novi zapisi na početku ili kraju.
    let next = first < 0 ? 0 : order[first]! - first;
    const values: number[] = [];
    for (const position of order) {
        const value = position ?? next;
        if (!Number.isSafeInteger(value) || value < next) {
            positions.set(records, records.map((_, i) => i));
            return false;
        }
        values.push(value);
        next = value + 1;
    }
    positions.set(records, values);
    return true;
}

function rows(table: Table, doc: LocalDocument, other?: LocalDocument): Row[] {
    switch (table) {
        case "meta": return [[1, doc.schemaVersion, Number(!!doc.platformColors), Number(!!doc.mirrors), Number(!!doc.trackers)]];
        case "profile": return [[1, doc.profile.name, doc.profile.profileUrl]];
        case "platforms": {
            const colors = new Map(Object.entries(doc.platformColors ?? {}));
            const list: Row[] = [];
            for (const [index, name] of doc.platforms.entries()) {
                list.push([name, index, colors.get(name) ?? null]);
                colors.delete(name);
            }
            // Sačuvaj boje uklonjenih platformi.
            for (const [name, color] of colors) list.push([name, null, color]);
            return list;
        }
        case "trackers": return (doc.trackers ?? []).map(({key, label, color}, index) => [key, index, label, color ?? null]);
        case "games": return recordRows(doc.games, other?.games, game => game.db_id);
        case "groups": return recordRows(doc.groups, other?.groups, group => group.id);
        case "game_groups": return recordRows(doc.game_groups, other?.game_groups, link => link.id);
        case "mirrors": return Object.entries(doc.mirrors ?? {}).map(([user, mirror]) => [user, JSON.stringify(mirror)]);
    }
}

async function writeRows(db: SQLiteDatabase, doc: LocalDocument, previous?: LocalDocument) {
    for (const table of Object.keys(columns) as Table[]) {
        if (previous && table !== "meta" && table !== "platforms" && doc[table] === previous[table]) continue;
        const [id, ...fields] = columns[table];
        let stable = true;
        if (previous) {
            if (table === "games") stable = prepareOrder(doc.games, previous.games, game => game.db_id);
            if (table === "groups") stable = prepareOrder(doc.groups, previous.groups, group => group.id);
            if (table === "game_groups") stable = prepareOrder(doc.game_groups, previous.game_groups, link => link.id);
        }
        const old = new Map<SQLiteBindValue, Row>();
        if (previous) {
            for (const row of rows(table, previous, stable ? doc : undefined)) old.set(row[0], row);
        }
        const changes = [];
        for (const row of rows(table, doc, stable ? previous : undefined)) {
            const before = old.get(row[0]);
            if (!before || row.some((value, i) => value !== before[i])) changes.push(row);
            old.delete(row[0]);
        }

        const removed = [...old.keys()];
        for (let i = 0; i < removed.length; i += BATCH_SIZE) {
            const batch = removed.slice(i, i + BATCH_SIZE);
            await db.runAsync(`DELETE FROM ${table} WHERE ${id} IN (${batch.map(() => "?").join(",")})`, batch);
        }
        const placeholders = `(${columns[table].map(() => "?").join(",")})`;
        const update = fields.map(field => `${field}=excluded.${field}`).join(",");
        for (let i = 0; i < changes.length; i += BATCH_SIZE) {
            const batch = changes.slice(i, i + BATCH_SIZE);
            await db.runAsync(`INSERT INTO ${table} (${columns[table].join(",")}) VALUES ${batch.map(() => placeholders).join(",")}
                ON CONFLICT(${id}) DO UPDATE SET ${update}`, batch.flat());
        }
    }
}

async function records<T>(db: SQLiteDatabase, table: "games" | "groups" | "game_groups"): Promise<T[]> {
    const result = await db.getAllAsync<{data: string; position: number}>(`SELECT data, position FROM ${table} ORDER BY position`);
    const records = result.map(row => JSON.parse(row.data));
    positions.set(records, result.map(row => row.position));
    return records;
}

async function readRows(db: SQLiteDatabase, current = DATABASE_VERSION): Promise<LocalDocument> {
    const fields = current === 1 ? "key, label" : "key, label, color";
    const queries = [
        db.getFirstAsync<{schema_version: number; has_colors: number; has_mirrors: number; has_trackers: number}>(
            "SELECT * FROM meta WHERE id=1"),
        db.getFirstAsync<LocalProfile>("SELECT name, profileUrl FROM profile WHERE id=1"),
        db.getAllAsync<{name: string; color: string | null; position: number | null}>(
            "SELECT name, color, position FROM platforms ORDER BY position"),
        db.getAllAsync<{user_id: string; data: string}>("SELECT user_id, data FROM mirrors"),
        records<LocalGame>(db, "games"),
        records<LocalGroup>(db, "groups"),
        records<LocalGameGroup>(db, "game_groups"),
        db.getAllAsync<LocalTracker>(`SELECT ${fields} FROM trackers ORDER BY position`),
    ] as const;
    const [meta, profile, platforms, mirrors, games, groups, links, trackers] = await Promise.all(queries).catch(async error => {
        // Dovrši čitanja prije zatvaranja baze.
        await Promise.allSettled(queries);
        throw error;
    });
    if (meta?.schema_version !== 1 || !profile) throw new Error("localDocument");
    const doc: LocalDocument = {
        schemaVersion: 1,
        profile,
        platforms: platforms.filter(p => p.position !== null).map(p => p.name),
        games, groups, game_groups: links,
    };
    const colors = platforms.flatMap(p => p.color === null ? [] : [[p.name, p.color]]);
    for (const tracker of trackers) {
        if (tracker.color === null) delete tracker.color;
    }
    if ((!meta.has_colors && colors.length) || (!meta.has_mirrors && mirrors.length) || (!meta.has_trackers && trackers.length)) {
        throw new Error("localDocument");
    }
    if (meta.has_colors) doc.platformColors = Object.fromEntries(colors);
    if (meta.has_mirrors) doc.mirrors = Object.fromEntries(mirrors.map(m => [m.user_id, JSON.parse(m.data)]));
    if (meta.has_trackers) doc.trackers = trackers;
    validateLocalDocument(doc);
    return doc;
}

function equivalent(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
    if (Object.keys(a).length !== Object.keys(b).length) return false;
    return Object.entries(a).every(([key, value]) => Object.hasOwn(b, key) && equivalent(value, Reflect.get(b, key)));
}

async function verifyCopy(db: SQLiteDatabase, doc: LocalDocument) {
    if (!equivalent(doc, await readRows(db))) throw new Error("localCopy");
}

async function databaseSize(db: SQLiteDatabase) {
    const row = await db.getFirstAsync<{size: number}>("SELECT page_size * page_count AS size FROM pragma_page_size, pragma_page_count");
    return row?.size ?? 0;
}

async function version(db: SQLiteDatabase) {
    const row = await db.getFirstAsync<{user_version: number}>("PRAGMA user_version");
    return row?.user_version;
}

export async function hasCurrentSchema(db: SQLiteDatabase) {
    return await version(db) === DATABASE_VERSION;
}

async function configureDatabase(db: SQLiteDatabase) {
    const current = await version(db);
    if (current !== 0 && current !== 1 && current !== 2 && current !== 3 && current !== DATABASE_VERSION) throw new Error("localVersion");
    const app = await db.getFirstAsync<{application_id: number}>("PRAGMA application_id");
    if (app?.application_id !== (current === 0 ? 0 : APPLICATION_ID)) throw new Error("localVersion");
    if (current === 0 && await db.getFirstAsync("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'")) {
        throw new Error("localVersion");
    }
    const mode = await db.getFirstAsync<{journal_mode: string}>("PRAGMA journal_mode=WAL");
    if (mode?.journal_mode !== "wal") throw new Error("localWAL");
    await db.execAsync("PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;");
    if (current === 1 || current === 2 || current === 3) {
        await db.withTransactionAsync(async () => {
            if (current === 1) await db.execAsync("ALTER TABLE trackers ADD COLUMN color TEXT;");
            if (current < 3) await db.execAsync(SCREENSHOTS);
            await db.execAsync(POSTERS + "ALTER TABLE profile ADD COLUMN avatar BLOB; PRAGMA user_version=4;");
        });
        return DATABASE_VERSION;
    }
    return current;
}

function legacyPath() {
    if (!FileSystem.documentDirectory) throw new Error("localStorage");
    return FileSystem.documentDirectory + "gamenote-local.json";
}

export async function removeLegacyFile() {
    await FileSystem.deleteAsync(legacyPath(), {idempotent: true});
}

async function readAvatar(db: SQLiteDatabase) {
    const row = await db.getFirstAsync<{avatar: Uint8Array | null}>("SELECT avatar FROM profile WHERE id=1");
    return row?.avatar ?? null;
}

async function posterGames(db: SQLiteDatabase) {
    const rows = await db.getAllAsync<{game_id: string}>("SELECT game_id FROM posters");
    return new Set(rows.map(row => row.game_id));
}

async function writePhotos(db: SQLiteDatabase, {gameId, changes}: LocalPhotoWrite) {
    if (changes.poster === null) {
        await db.runAsync("DELETE FROM posters WHERE game_id=?", [gameId]);
    } else if (changes.poster) {
        await db.runAsync("INSERT OR REPLACE INTO posters(game_id, data) VALUES (?, ?)", [gameId, await changes.poster.bytes()]);
    }
    for (const id of changes.removed) {
        await db.runAsync("DELETE FROM screenshots WHERE game_id=? AND id=?", [gameId, id]);
    }
    for (const photo of changes.added) {
        const bytes = await photo.bytes();
        await db.runAsync("INSERT INTO screenshots(game_id, data) VALUES (?, ?)", [gameId, bytes]);
    }
}

async function restorePhotos(db: SQLiteDatabase, source?: SQLiteDatabase) {
    if (!source) return null;
    const current = await version(source);
    if (!current || current < 3) return null;
    const tables = current === 3 ? ["screenshots"] : ["screenshots", "posters"];
    // Prenesi jednu po jednu sliku.
    for (const table of tables) {
        const order = table === "screenshots" ? " ORDER BY id" : "";
        const photos = source.getEachAsync<{game_id: string; data: Uint8Array}>(`SELECT game_id, data FROM ${table}${order}`);
        for await (const photo of photos) {
            if (!(photo.data instanceof Uint8Array) || photo.data[0] !== 255 || photo.data[1] !== 216) throw new Error("localBackup");
            await db.runAsync(`INSERT INTO ${table}(game_id, data) VALUES (?, ?)`, [photo.game_id, photo.data]);
        }
    }
    const avatar = current >= 4 ? await readAvatar(source) : null;
    if (avatar && (!(avatar instanceof Uint8Array) || avatar[0] !== 255 || avatar[1] !== 216)) throw new Error("localBackup");
    if (avatar) await db.runAsync("UPDATE profile SET avatar=? WHERE id=1", [avatar]);
    return avatar;
}

async function writeFullDocument(db: SQLiteDatabase, document: LocalDocument, current: number, source?: SQLiteDatabase) {
    validateLocalDocument(document);
    let size = 0;
    let posters = new Set<string>();
    let avatar: Uint8Array | null = null;
    await db.withTransactionAsync(async () => {
        if (current === DATABASE_VERSION) {
            // Samo pri potvrđenom oporavku oštećene baze.
            await db.execAsync(`
                DROP TABLE IF EXISTS posters;
                DROP TABLE IF EXISTS screenshots;
                DROP TABLE IF EXISTS game_groups;
                DROP TABLE IF EXISTS games;
                DROP TABLE IF EXISTS groups;
                DROP TABLE IF EXISTS mirrors;
                DROP TABLE IF EXISTS trackers;
                DROP TABLE IF EXISTS platforms;
                DROP TABLE IF EXISTS profile;
                DROP TABLE IF EXISTS meta;
            `);
        }
        await db.execAsync(SCHEMA);
        await writeRows(db, document);
        avatar = await restorePhotos(db, source);
        await verifyCopy(db, document);
        posters = await posterGames(db);
        size = await databaseSize(db);
    });
    return {size, posters, avatar};
}

async function readLegacyDocument(path: string) {
    const doc: LocalDocument = JSON.parse(await FileSystem.readAsStringAsync(path));
    for (const game of doc.games) normalizeLegacyStatus(game);
    return doc;
}

export async function initializeDatabase(db: SQLiteDatabase, empty: LocalDocument) {
    const current = await configureDatabase(db);
    let info;
    if (current === 0) {
        const legacy = legacyPath();
        const exists = (await FileSystem.getInfoAsync(legacy)).exists;
        const doc: LocalDocument = exists ? await readLegacyDocument(legacy) : empty;
        info = await writeFullDocument(db, doc, current);
    } else {
        info = {size: await databaseSize(db), posters: await posterGames(db), avatar: await readAvatar(db)};
    }
    const document = await readRows(db);
    let legacyRemaining = false;
    // Brisanje tek nakon potvrđene transakcije.
    try {
        const legacy = legacyPath();
        legacyRemaining = (await FileSystem.getInfoAsync(legacy)).exists;
        if (legacyRemaining) {
            const original = await readLegacyDocument(legacy);
            if (equivalent(original, document)) {
                await removeLegacyFile();
                legacyRemaining = false;
            }
        }
    } catch {
        // Ponovi provjeru pri sljedećem pokretanju.
    }
    return {document, ...info, legacyRemaining};
}

export async function replaceDatabase(db: SQLiteDatabase, document: LocalDocument, previous: LocalDocument | null, source?: SQLiteDatabase) {
    const current = await configureDatabase(db);
    const info = previous && current === DATABASE_VERSION
        ? await saveDatabase(db, document, previous, {replace: true, source})
        : await writeFullDocument(db, document, current, source);
    // Zamjena je već potvrđena u SQLiteu.
    try {
        await removeLegacyFile();
        return {...info, legacyRemaining: false};
    } catch {
        return {...info, legacyRemaining: true};
    }
}

export async function saveDatabase(db: SQLiteDatabase, document: LocalDocument, previous: LocalDocument,
    options: {replace?: boolean; source?: SQLiteDatabase; photos?: LocalPhotoWrite; posters?: Set<string>; avatar?: Uint8Array | null} = {}) {
    validateLocalDocument(document, options.replace ? undefined : previous);
    let size = 0;
    let posters = options.posters ?? new Set<string>();
    let avatar = options.avatar;
    await db.withTransactionAsync(async () => {
        await writeRows(db, document, previous);
        if (options.photos) await writePhotos(db, options.photos);
        if (options.replace) {
            await db.execAsync("DELETE FROM screenshots; DELETE FROM posters; UPDATE profile SET avatar=NULL;");
            avatar = await restorePhotos(db, options.source);
            await verifyCopy(db, document);
        } else if (avatar !== undefined) {
            await db.runAsync("UPDATE profile SET avatar=? WHERE id=1", [avatar]);
        }
        if (options.replace || options.photos?.changes.poster !== undefined || (posters.size && document.games.length !== previous.games.length)) {
            posters = await posterGames(db);
        }
        size = await databaseSize(db);
    });
    return {size, posters, avatar};
}

export async function readBackup(db: SQLiteDatabase) {
    await db.execAsync("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;");
    const app = await db.getFirstAsync<{application_id: number}>("PRAGMA application_id");
    const current = await version(db);
    if (app?.application_id !== APPLICATION_ID || (current !== 1 && current !== 2 && current !== 3 && current !== DATABASE_VERSION)) throw new Error("localVersion");
    const tables = await db.getAllAsync<{name: string}>("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'");
    const expected = new Set(Object.keys(columns));
    if (current >= 3) expected.add("screenshots");
    if (current >= 4) expected.add("posters");
    if (tables.length !== expected.size || tables.some(table => !expected.has(table.name))) {
        throw new Error("localBackup");
    }
    const check = await db.getFirstAsync<{integrity_check: string}>("PRAGMA integrity_check");
    if (check?.integrity_check !== "ok" || await db.getFirstAsync("PRAGMA foreign_key_check")) throw new Error("localBackup");
    if (current >= 3) {
        const columns = ["SELECT data FROM screenshots"];
        if (current >= 4) columns.push("SELECT data FROM posters", "SELECT avatar AS data FROM profile WHERE avatar IS NOT NULL");
        for (const sql of columns) {
            const large = await db.getFirstAsync(`SELECT 1 FROM (${sql}) WHERE length(data) > 12582912 LIMIT 1`);
            if (large) throw new Error("localBackup");
            for await (const row of db.getEachAsync<{data: Uint8Array}>(sql)) await verifyPhoto(row.data);
        }
    }
    return readRows(db, current);
}
