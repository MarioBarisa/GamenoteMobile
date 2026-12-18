import {uuid} from "expo";
import type {Game} from "@/common/Game";
import type {GameGroup, Group} from "@/common/groups";
import {updateLocalMirror, getLocalState, localGameFields, localUuid, type MirrorEntry} from "@/services/localData";
import {normalizeLegacyStatus} from "@/services/localValidation";
import {supabase} from "@/services/supabase";
import {getMirrorGames, isLoadingGames} from "@/services/gamesCache";
import {legacySupabaseGame, supabaseRowToGame} from "@/services/userGameRows";
import {calendarDate} from "@/common/StatusCommons";

type CloudLibrary = {games: (Game & {db_id: string})[]; groups: Group[]; links: GameGroup[]};

async function readRows(table: string, userId: string) {
    const size = 500;
    const rows = [];
    let cursor: string | undefined;
    for (;;) {
        const page = supabase.from(table).select("*").eq("user_id", userId).order("id").limit(size);
        const {data, error} = await (cursor ? page.gt("id", cursor) : page);
        if (error) throw error;
        rows.push(...data);
        if (data.length < size) return rows;
        cursor = data[data.length - 1].id;
    }
}

async function readCloudLibrary(userId: string): Promise<CloudLibrary> {
    const recent = getMirrorGames(userId);
    const cached = recent?.every((game): game is Game & {db_id: string} => !!game.db_id) ? recent : null;
    const [games, groups, links] = await Promise.all([
        cached ?? readRows("games", userId).then(rows => rows.map(row => supabaseRowToGame(row) as Game & {db_id: string})),
        readRows("groups", userId),
        readRows("game_groups", userId),
    ]);
    return {games, groups, links};
}

function reconcile<T extends object>(
    records: T[], idOf: (record: T) => string, entries: Record<string, MirrorEntry>,
    remote: {id: string; record: Omit<T, "id" | "db_id">; version?: string; legacyVersion?: string}[], create: (id: string, record: Omit<T, "id" | "db_id">) => T,
    backfill?: (saved: T, remote: Omit<T, "id" | "db_id">) => T,
) {
    let changed = false;
    const byId = new Map(records.map(record => [idOf(record), record]));
    const incoming = new Set(remote.map(item => item.id));
    for (const [key, entry] of Object.entries(entries)) {
        if (incoming.has(key)) continue;
        byId.delete(entry.id);
        delete entries[key];
        changed = true;
    }
    for (const item of remote) {
        const entry = entries[item.id];
        const version = item.version ?? uuid.v5(JSON.stringify(item.record), uuid.namespace.url);
        const representationUpgrade = Boolean(entry && entry.version !== version && item.legacyVersion && entry.version === item.legacyVersion);
        if (entry?.version === version || representationUpgrade) {
            if (entry && representationUpgrade) {
                entries[item.id] = {id: entry.id, version};
                changed = true;
            }
            const saved = entry ? byId.get(entry.id) : undefined;
            if (saved && backfill) {
                const updated = backfill(saved, item.record);
                if (updated !== saved) {
                    byId.set(entry.id, updated);
                    changed = true;
                }
            } else if (entry && representationUpgrade) {
                byId.set(entry.id, create(entry.id, item.record));
            }
            continue;
        }
        changed = true;
        const id = entry?.id ?? localUuid();
        entries[item.id] = {id, version};
        byId.set(id, create(id, item.record));
    }
    return changed ? [...byId.values()] : records;
}

function backfillMetadata<T extends Game>(saved: T, remote: Game): T {
    const created_at = saved.created_at ?? remote.created_at;
    const catalog_id = saved.catalog_id ?? remote.catalog_id;
    const start_date = saved.start_date ? calendarDate(saved.start_date) ?? saved.start_date : saved.start_date;
    const end_date = saved.end_date ? calendarDate(saved.end_date) ?? saved.end_date : saved.end_date;
    const progress_unit = saved.progress_unit ?? remote.progress_unit;
    const progress_source = saved.progress_source ?? remote.progress_source;
    if (created_at === saved.created_at && catalog_id === saved.catalog_id && start_date === saved.start_date &&
        end_date === saved.end_date && progress_unit === saved.progress_unit && progress_source === saved.progress_source) return saved;
    return {...saved, created_at, catalog_id, start_date, end_date, progress_unit, progress_source};
}

function gameVersion(record: Game) {
    const version = JSON.stringify({...record, created_at: undefined, catalog_id: undefined});
    return uuid.v5(version, uuid.namespace.url);
}

export async function syncLocalMirror(userId: string, isCurrent: () => boolean, initialProfile?: {name: string}) {
    const {document, resetRevision} = getLocalState();
    if (!isCurrent() || (!initialProfile && !document?.mirrors?.[userId]?.enabled)) return;
    // Dovršeni dohvat ponovno pokreće zrcaljenje.
    if (!initialProfile && isLoadingGames(userId)) return;
    const library = await readCloudLibrary(userId);
    if (!isCurrent()) return;
    const games: {id: string; record: Game; version: string; legacyVersion?: string}[] = [];
    let started = Date.now();
    for (const game of library.games) {
        const record = localGameFields(game);
        // Metapodaci ne poništavaju lokalna uređivanja.
        const version = gameVersion(record);
        const legacy = legacySupabaseGame(game);
        const legacyVersion = legacy ? gameVersion(localGameFields(legacy)) : undefined;
        normalizeLegacyStatus(record);
        games.push({id: game.db_id, record, version, legacyVersion});
        // Prepusti vrijeme animacijama prije upisa.
        if (Date.now() - started >= 6) {
            await new Promise<void>(resolve => setTimeout(resolve, 0));
            if (!isCurrent() || getLocalState().resetRevision !== resetRevision) return;
            started = Date.now();
        }
    }
    await updateLocalMirror(userId, (document, mirror) => {
        if (!isCurrent() || getLocalState().resetRevision !== resetRevision) return;
        if (!initialProfile && !mirror.enabled) return;
        if (initialProfile && !Object.keys(document.mirrors ?? {}).length) {
            document.profile = {
                ...document.profile, name: initialProfile.name.trim() || document.profile.name,
            };
        }
        mirror.enabled = true;
        const nextGames = reconcile(document.games, game => game.db_id, mirror.games, games,
            (db_id, fields) => ({...fields, db_id}), backfillMetadata);
        const groups = reconcile(document.groups, group => group.id, mirror.groups,
            library.groups.map(({id, name, type, rating, created_at, user_notes}) => ({
                id, record: {name, type, rating, created_at, user_notes},
            })), (id, fields) => ({...fields, id}));
        const links = reconcile(document.game_groups, link => link.id, mirror.links,
            library.links.flatMap(link => {
                const game_id = mirror.games[link.game_id]?.id;
                const group_id = mirror.groups[link.group_id]?.id;
                return game_id && group_id ? [{id: link.id, record: {game_id, group_id}}] : [];
            }), (id, fields) => ({...fields, id}));
        if (links === document.game_groups && nextGames === document.games && groups === document.groups) return;
        document.games = nextGames;
        if (groups !== document.groups) {
            document.groups = groups.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
        }
        const gameIds = new Set(document.games.map(game => game.db_id));
        const groupIds = new Set(document.groups.map(group => group.id));
        document.game_groups = links.filter(link => gameIds.has(link.game_id) && groupIds.has(link.group_id));
    });
}

export function disableLocalMirror(userId: string) {
    return updateLocalMirror(userId, (_, mirror) => {
        mirror.enabled = false;
    });
}
