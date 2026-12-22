import {uuid} from "expo";
import type {SQLiteDatabase} from "expo-sqlite";
import type {LocalTracker} from "@/common/ProgressSources";
import {hasCurrentSchema, initializeDatabase, removeLegacyFile, replaceDatabase, saveDatabase, type LocalPhotoChanges, type LocalPhotoWrite} from "@/services/localDatabase";
import type {Game} from "@/common/Game";
import type {GameGroup, Group} from "@/common/groups";
import {PLATFORM_ICON_KEYS} from "@/constants/platformIcons";

export const LOCAL_PLATFORMS = Object.keys(PLATFORM_ICON_KEYS).filter(name =>
    !["PlayStation", "Xbox", "Nintendo"].includes(name),
);
export const LOCAL_USER_ID = "local";

export type LocalProfile = {name: string; profileUrl: string};
export type LocalGame = Game & {db_id: string; legacy_status?: string};
export type LocalGroup = Omit<Group, "user_id">;
export type LocalGameGroup = Pick<GameGroup, "id" | "game_id" | "group_id">;
export type MirrorEntry = {id: string; version: string};
export type LocalMirror = {
    lastSync?: {at: number; manual: boolean};
    enabled: boolean;
    games: Record<string, MirrorEntry>;
    groups: Record<string, MirrorEntry>;
    links: Record<string, MirrorEntry>;
};
export type LocalDocument = {
    schemaVersion: 1;
    profile: LocalProfile;
    platforms: string[];
    games: LocalGame[];
    groups: LocalGroup[];
    game_groups: LocalGameGroup[];
    platformColors?: Record<string, string>;
    mirrors?: Record<string, LocalMirror>;
    trackers?: LocalTracker[];
};

type LocalState = {
    document: LocalDocument | null;
    size: number;
    posters?: Set<string>;
    avatar?: Uint8Array | null;
    error: boolean;
    issue?: "open" | "version" | "data";
    legacyRemaining?: boolean;
    resetRevision: number;
};
let state: LocalState = {document: null, size: 0, error: false, resetRevision: 0};
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

let database: SQLiteDatabase | null = null;

function localDatabase() {
    if (!database) throw new Error("localOpen");
    return database;
}

export function localUuid() {
    return globalThis.crypto?.randomUUID?.() ?? uuid.v4();
}

export function httpUrl(value: string | undefined) {
    if (!value || !/^https?:\/\/[^\s/]+/i.test(value)) return undefined;
    try {
        const url = new URL(value);
        return url.hostname && !url.username && !url.password ? url : undefined;
    } catch {
        return undefined;
    }
}

export function localImageUrl(value: string | undefined) {
    const url = httpUrl(value);
    if (!url || /(^|\.)gamenote\.eu\.?$/i.test(url.hostname)) return undefined;
    return url.href;
}

export function localGameFields(game: Game): Game {
    return {
        title: game.title,
        created_at: game.created_at,
        catalog_id: game.catalog_id,
        game_id: game.game_id,
        platform: game.platform,
        genre: game.genre,
        status: game.status,
        rating: game.rating,
        metacriticScore: game.metacriticScore,
        esrbRating: game.esrbRating,
        releaseDate: game.releaseDate,
        webPage: game.webPage,
        about: game.about,
        series: game.series?.map(({id, name, released, background_image}) => ({
            id, name, released, background_image: httpUrl(background_image)?.href ?? "",
        })),
        notes: game.notes,
        publisher: game.publisher,
        image_url: httpUrl(game.image_url)?.href,
        background_image: httpUrl(game.background_image)?.href,
        screenshot_urls: game.screenshot_urls?.flatMap(value => httpUrl(value)?.href ?? []),
        play_time: game.play_time,
        start_date: game.start_date,
        end_date: game.end_date,
        progress_value: game.progress_value,
        progress_total: game.progress_total,
        progress_unit: game.progress_unit,
        progress_source: game.progress_source,
        progress_mode: game.progress_mode,
    };
}

export function getLocalState() {
    return state;
}

export function subscribeLocalData(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

function publish(next: LocalState) {
    if (next.document !== state.document) checkedDocument = null;
    state = next;
    for (const listener of listeners) listener();
}

function serialize<T>(task: () => Promise<T>) {
    const result = queue.then(task);
    queue = result.catch(() => undefined);
    return result;
}

function emptyDocument(): LocalDocument {
    return {
        schemaVersion: 1,
        profile: {name: "", profileUrl: ""},
        platforms: [...LOCAL_PLATFORMS],
        games: [], groups: [], game_groups: [],
    };
}

async function initializeDocument(db: SQLiteDatabase) {
    try {
        const loaded = await initializeDatabase(db, emptyDocument());
        publish({...loaded, error: false, resetRevision: state.resetRevision});
        return loaded.document;
    } catch (error) {
        const unsupported = error instanceof Error && error.message === "localVersion";
        publish({document: null, size: 0, resetRevision: state.resetRevision, error: true, issue: unsupported ? "version" : "data"});
        throw error;
    }
}

async function readDocument() {
    return state.document ?? await initializeDocument(localDatabase());
}

export function initializeLocalData(db: SQLiteDatabase | null, defer = false) {
    return serialize(async () => {
        database = db;
        if (!db) {
            if (state.issue !== "open") publish({document: null, size: 0, resetRevision: state.resetRevision, error: true, issue: "open"});
            return;
        }
        // Migracija se izvršava i bez lokalnog moda.
        if (defer && !state.document && !state.error && await hasCurrentSchema(db).catch(() => false)) return;
        // Pogrešku prikazuju postavke lokalnog moda.
        await initializeDocument(db).catch(() => undefined);
    });
}

export function loadLocalData() {
    return serialize(readDocument);
}

async function replaceDocument(document: LocalDocument, source?: SQLiteDatabase, afterCommit?: () => Promise<void>) {
    const saved = await replaceDatabase(localDatabase(), document, state.document, source);
    try {
        await afterCommit?.();
    } finally {
        photoVersions.clear();
        publish({...saved, document, error: false, resetRevision: state.resetRevision + 1});
    }
}

export function deleteLegacyFile() {
    return serialize(async () => {
        if (!state.document || !state.legacyRemaining) return;
        await removeLegacyFile();
        publish({...state, legacyRemaining: false});
    });
}

export function deleteLocalProfile(clearPreferences?: () => Promise<void>) {
    return serialize(() => replaceDocument(emptyDocument(), undefined, clearPreferences));
}

export function restoreLocalBackup(document: LocalDocument, source?: SQLiteDatabase, afterCommit?: () => Promise<void>) {
    return serialize(() => replaceDocument(document, source, afterCommit));
}

export function readLocalPoster(gameId: string, signal: AbortSignal) {
    return serialize(async () => {
        if (signal.aborted || !state.posters?.has(gameId)) return;
        const row = await localDatabase().getFirstAsync<{data: Uint8Array}>("SELECT data FROM posters WHERE game_id=?", [gameId]);
        return row?.data;
    });
}

const photoVersions = new Map<string, number>();
export function photoVersion(id: string) {
    return state.resetRevision + "." + (photoVersions.get(id) ?? 0);
}

export function screenshotIds(gameId: string) {
    return serialize(() => localDatabase().getAllAsync<{id: number}>(
        "SELECT id FROM screenshots WHERE game_id=? ORDER BY id", [gameId]));
}

export function readScreenshot(gameId: string, id: number, version: string, signal: AbortSignal) {
    return serialize(async () => {
        if (signal.aborted || version !== photoVersion(gameId)) return;
        const row = await localDatabase().getFirstAsync<{data: Uint8Array}>(
            "SELECT data FROM screenshots WHERE game_id=? AND id=?", [gameId, id]);
        return row?.data;
    });
}

export function createLocalBackup(path: string) {
    return serialize(async () => {
        await readDocument();
        const db = localDatabase();
        // VACUUM zahtijeva zatvorenu transakciju.
        await db.runAsync("VACUUM INTO ?", path);
        const result = await db.getFirstAsync<{busy: number}>("PRAGMA wal_checkpoint(TRUNCATE)");
        if (result?.busy !== 0) throw new Error("localCheckpoint");
    });
}

export function editLocalDocument<T>(edit: (document: LocalDocument) => T) {
    return updateDocument(edit, {copyAll: true});
}

let checkedDocument: LocalDocument | null = null;

export function checkLocalDatabase(force = true) {
    return serialize(async () => {
        const db = localDatabase();
        if (!state.document || state.error) return false;
        if (!force && checkedDocument === state.document) return true;
        checkedDocument = null;
        if (!await hasCurrentSchema(db)) return false;
        const check = await db.getFirstAsync<{quick_check: string}>("PRAGMA quick_check(1)");
        const valid = check?.quick_check === "ok" && !await db.getFirstAsync("PRAGMA foreign_key_check");
        if (valid) checkedDocument = state.document;
        return valid;
    });
}

export function updateLocalMirror(userId: string, apply: (document: LocalDocument, mirror: LocalMirror) => void) {
    return updateDocument(document => {
        const previous = document.mirrors?.[userId];
        const mirror: LocalMirror = {
            ...previous,
            enabled: previous?.enabled ?? false,
            games: {...previous?.games}, groups: {...previous?.groups}, links: {...previous?.links},
        };
        const {games, groups, game_groups} = document;
        apply(document, mirror);
        if (mirror.lastSync !== previous?.lastSync || mirror.enabled !== (previous?.enabled ?? false) || games !== document.games ||
            groups !== document.groups || game_groups !== document.game_groups) {
            document.mirrors = {...document.mirrors, [userId]: mirror};
        }
    });
}

type EditOptions = {copyAll?: boolean; photos?: LocalPhotoWrite; avatar?: Uint8Array | null};
let avatarRevision = 0;

// Interni upisi zamjenjuju samo izmijenjene zapise.
function updateDocument<T>(edit: (document: LocalDocument) => T, options: EditOptions = {}) {
    const {copyAll, photos, avatar} = options;
    return serialize(async () => {
        const previous = await readDocument();
        const original = copyAll ? JSON.stringify(previous) : undefined;
        const document: LocalDocument = original ? JSON.parse(original) : {...previous};
        const result = edit(document);
        const changed = original ? JSON.stringify(document) !== original :
            (Object.keys(document) as (keyof LocalDocument)[]).some(key => document[key] !== previous[key]);
        if (changed) {
            const saved = await saveDatabase(localDatabase(), document, previous, {photos, posters: state.posters, avatar});
            if (avatar !== undefined) avatarRevision++;
            if (photos && (photos.changes.added.length || photos.changes.removed.length || photos.changes.poster !== undefined)) {
                photoVersions.set(photos.gameId, (photoVersions.get(photos.gameId) ?? 0) + 1);
            }
            publish({...state, document, ...saved, avatar: avatar === undefined ? state.avatar : avatar, error: false});
        }
        return result;
    });
}

export function addLocalTracker(name: string, color?: string) {
    return updateDocument(document => {
        const tracker: LocalTracker = {key: `local_${localUuid()}`, label: name.trim(), ...(color && {color})};
        document.trackers = [...document.trackers ?? [], tracker];
    });
}

export function setLocalTrackerColor(key: string, color: string) {
    return updateDocument(document => {
        const tracker = document.trackers?.find(item => item.key === key);
        if (!tracker || tracker.color === color) return;
        document.trackers = document.trackers?.map(item => item === tracker ? {...item, color} : item);
    });
}

export function removeLocalTracker(key: string) {
    return updateDocument(document => {
        if (document.games.some(game => game.progress_mode === key)) throw new Error("trackerInUse");
        document.trackers = document.trackers?.filter(tracker => tracker.key !== key);
    });
}

export async function getLocalProfile() {
    return (await loadLocalData()).profile;
}

export function setLocalProfile(profile: LocalProfile, avatar?: Uint8Array | null) {
    return updateDocument(document => {
        const profileUrl = avatar === undefined ? httpUrl(profile.profileUrl)?.href ?? "" : "";
        document.profile = {name: profile.name.trim(), profileUrl};
    }, {avatar});
}

export async function copyInitialAvatar(download: () => Promise<Uint8Array>) {
    const {profile} = await loadLocalData();
    if (profile.profileUrl || state.avatar) return;
    const revision = state.resetRevision;
    const previousAvatar = avatarRevision;
    const bytes = await download();
    return updateDocument(document => {
        if (state.resetRevision !== revision || previousAvatar !== avatarRevision || document.profile.profileUrl || state.avatar) return;
        document.profile = {...document.profile};
    }, {avatar: bytes});
}

export async function getLocalPlatforms() {
    return (await loadLocalData()).platforms;
}

export function setLocalPlatforms(change: (platforms: string[]) => string[], color?: {name: string; value: string}) {
    return updateDocument(document => {
        document.platforms = [...new Set(change([...document.platforms]))];
        if (color) document.platformColors = {...document.platformColors, [color.name]: color.value};
    });
}

export async function listLocalGames() {
    return (await loadLocalData()).games;
}

function linkGames(document: LocalDocument, gameIds: string[], groupIds: string[]) {
    if (!gameIds.length || !groupIds.length) return;
    const games = new Set(document.games.map(game => game.db_id));
    const groups = new Set(document.groups.map(group => group.id));
    const links = [...document.game_groups];
    const targets = new Set(groupIds);
    for (const game_id of new Set(gameIds)) {
        if (!games.has(game_id)) throw new Error("localGroupLink");
        for (const group_id of targets) {
            if (!groups.has(group_id)) throw new Error("localGroupLink");
            links.push({id: localUuid(), game_id, group_id});
        }
    }
    document.game_groups = links;
}

export function addLocalGame(game: Game, groupIds: string[] = [], photos?: LocalPhotoChanges) {
    const db_id = localUuid();
    return updateDocument(document => {
        const record = {...localGameFields(game), db_id, created_at: new Date().toISOString(), game_id: game.game_id || `local-${db_id}`};
        document.games = [...document.games, record];
        linkGames(document, [db_id], groupIds);
        return record;
    }, {photos: photos && {gameId: db_id, changes: photos}});
}

export function updateLocalGame(id: string, changes: Partial<Game>, groupChanges?: {add: string[]; remove: string[]}, photos?: LocalPhotoChanges, original?: Game) {
    return updateDocument(document => {
        const index = document.games.findIndex(game => game.db_id === id);
        if (index < 0) throw new Error("localGame");
        document.games = [...document.games];
        const previous = document.games[index];
        if (original) {
            for (const key of Object.keys(changes) as (keyof Game)[]) {
                if (previous[key] !== original[key] && previous[key] !== changes[key]) throw new Error("localConflict");
            }
        }
        const game: LocalGame = {...localGameFields({...previous, ...changes}), db_id: id};
        if (!game.status && previous.legacy_status != null) game.legacy_status = previous.legacy_status;
        document.games[index] = game;
        if (groupChanges?.remove.length) {
            const removed = new Set(groupChanges.remove);
            document.game_groups = document.game_groups.filter(link => link.game_id !== id || !removed.has(link.group_id));
        }
        if (groupChanges?.add.length) {
            const existing = new Set(document.game_groups.filter(link => link.game_id === id).map(link => link.group_id));
            linkGames(document, [id], groupChanges.add.filter(groupId => !existing.has(groupId)));
        }
    }, {photos: photos && {gameId: id, changes: photos}});
}

export function deleteLocalGame(id: string) {
    return updateDocument(document => {
        document.games = document.games.filter(game => game.db_id !== id);
        document.game_groups = document.game_groups.filter(link => link.game_id !== id);
    });
}

export async function listLocalGroups() {
    return (await loadLocalData()).groups;
}

export async function getLocalGroup(id: string) {
    return (await listLocalGroups()).find(group => group.id === id);
}

export function createLocalGroup(group: Pick<LocalGroup, "name" | "type" | "rating">, gameIds: string[] = []) {
    return updateDocument(document => {
        const created = {...group, type: group.type?.toLowerCase() ?? "collection", id: localUuid(), created_at: new Date().toISOString()};
        document.groups = [created, ...document.groups];
        linkGames(document, gameIds, [created.id]);
        return created;
    });
}

export function updateLocalGroup(id: string, changes: Partial<LocalGroup>, membership?: {add: string[]; remove: string[]}) {
    return updateDocument(document => {
        const index = document.groups.findIndex(item => item.id === id);
        if (index < 0) throw new Error("localGroup");
        const group = {...document.groups[index]};
        document.groups = [...document.groups];
        document.groups[index] = group;
        if (membership) {
            const removed = new Set(membership.remove);
            document.game_groups = document.game_groups.filter(link => link.group_id !== id || !removed.has(link.game_id));
            const existing = new Set(document.game_groups.filter(link => link.group_id === id).map(link => link.game_id));
            linkGames(document, membership.add.filter(game => !existing.has(game)), [id]);
        }
        if (changes.name !== undefined) group.name = changes.name;
        if (changes.type !== undefined) group.type = changes.type?.toLowerCase() ?? null;
        if (changes.rating !== undefined) group.rating = changes.rating;
        if (changes.user_notes !== undefined) group.user_notes = changes.user_notes;
        return group;
    });
}

export function deleteLocalGroup(id: string) {
    return updateDocument(document => {
        document.groups = document.groups.filter(group => group.id !== id);
        document.game_groups = document.game_groups.filter(link => link.group_id !== id);
    });
}

export async function listLocalGroupGames(groupId: string) {
    return (await loadLocalData()).game_groups.filter(link => link.group_id === groupId);
}

export async function listLocalGameGroups(gameId: string) {
    return (await loadLocalData()).game_groups.filter(link => link.game_id === gameId);
}

export function addLocalGameToGroup(gameId: string, groupId: string) {
    return updateDocument(document => {
        if (document.game_groups.some(link => link.game_id === gameId && link.group_id === groupId)) return;
        linkGames(document, [gameId], [groupId]);
    });
}

export function removeLocalGameFromGroup(gameId: string, groupId: string) {
    return updateDocument(document => {
        document.game_groups = document.game_groups.filter(link => link.game_id !== gameId || link.group_id !== groupId);
    });
}
