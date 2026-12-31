import {catalogId, gameplayImages} from "@/utils/catalog";
import {uuid} from "expo";
import type {Game} from "@/common/Game";
import type {GameGroup, Group} from "@/common/groups";
import {updateLocalMirror, getLocalState, localGameFields, localUuid, type LocalMirror, type MirrorEntry} from "@/services/localData";
import {normalizeLegacyStatus} from "@/services/localValidation";
import {supabase} from "@/services/supabase";
import {getMirrorGames, invalidateGames, isLoadingGames} from "@/services/gamesCache";
import {previousMirrorSeries, supabaseRowToGame} from "@/services/userGameRows";

type CloudLibrary = {games: (Game & {db_id: string})[]; groups: Group[]; links: GameGroup[]};

async function readRows(table: string, userId: string) {
    const rows = [];
    const ids = new Set<string>();
    let total: number | undefined;
    let cursor: string | undefined;
    for (;;) {
        const page = supabase.from(table).select("*", {count: "exact"}).eq("user_id", userId).order("id").limit(500);
        const {data, error, count} = await (cursor ? page.gt("id", cursor) : page);
        if (error) throw error;
        // Broj se odnosi na preostale retke.
        if (count === null || !Number.isSafeInteger(count) || !Array.isArray(data)) throw new Error("mirrorIncomplete");
        total ??= count;
        if (rows.length + count !== total || data.length > count || (count > 0 && !data.length)) {
            throw new Error("mirrorIncomplete");
        }
        for (const row of data) {
            if (typeof row?.id !== "string" || !row.id || ids.has(row.id) || (cursor && row.id <= cursor)) {
                throw new Error("mirrorIncomplete");
            }
            ids.add(row.id);
            rows.push(row);
        }
        if (rows.length === total) return rows;
        cursor = rows[rows.length - 1].id;
    }
}

async function confirmRemovals(table: string, userId: string, previous: Record<string, MirrorEntry>, incoming: Set<string>) {
    const missing = Object.keys(previous).filter(id => !incoming.has(id));
    // Ograniči duljinu URL-a za velike biblioteke.
    for (let i = 0; i < missing.length; i += 50) {
        const {count, error} = await supabase.from(table).select("id", {count: "exact", head: true})
            .eq("user_id", userId).in("id", missing.slice(i, i + 50));
        if (error) throw error;
        if (count !== 0) throw new Error("mirrorIncomplete");
    }
}

async function readCloudLibrary(userId: string, manual: boolean, previous?: LocalMirror): Promise<CloudLibrary> {
    const hasId = (game: Game): game is Game & {db_id: string} => !!game.db_id;
    const recent = manual ? null : getMirrorGames(userId);
    const cached: Game[] | null = recent?.every(hasId) ? recent : null;
    const [games, groups, links] = await Promise.all([
        cached ?? readRows("games", userId).then(rows => rows.map(supabaseRowToGame)),
        readRows("groups", userId),
        readRows("game_groups", userId),
    ]);
    if (!games.every(hasId)) throw new Error("mirrorIncomplete");
    const gameIds = new Set(games.map(game => game.db_id));
    const groupIds = new Set(groups.map(group => group.id));
    if (gameIds.size !== games.length) throw new Error("mirrorIncomplete");
    for (const link of links) {
        if (!gameIds.has(link.game_id) || !groupIds.has(link.group_id)) throw new Error("mirrorIncomplete");
    }
    // Nestanak iz popisa nije potvrda brisanja.
    if (previous) {
        await Promise.all([
            confirmRemovals("games", userId, previous.games, gameIds),
            confirmRemovals("groups", userId, previous.groups, groupIds),
            confirmRemovals("game_groups", userId, previous.links, new Set(links.map(link => link.id))),
        ]);
    }
    return {games, groups, links};
}

function reconcile<T extends object>(
    records: T[], idOf: (record: T) => string, entries: Record<string, MirrorEntry>,
    remote: {id: string; record: Omit<T, "id" | "db_id">; version?: string; migrateFrom?: string}[], create: (id: string, record: Omit<T, "id" | "db_id">, previous?: T) => T,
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
        if (entry && entry.version === item.migrateFrom) {
            entries[item.id] = {...entry, version};
            changed = true;
        }
        if (entries[item.id]?.version === version) {
            const saved = byId.get(entry.id);
            if (saved && backfill) {
                const updated = backfill(saved, item.record);
                if (updated !== saved) {
                    byId.set(entry.id, updated);
                    changed = true;
                }
            }
            continue;
        }
        changed = true;
        const id = entry?.id ?? localUuid();
        entries[item.id] = {id, version};
        byId.set(id, create(id, item.record, byId.get(id)));
    }
    return changed ? [...byId.values()] : records;
}

function backfillMetadata<T extends Game>(saved: T, remote: Game): T {
    const created_at = saved.created_at ?? remote.created_at;
    const catalog_id = saved.catalog_id ?? remote.catalog_id;
    const sameTracker = saved.platform === remote.platform && saved.progress_mode === remote.progress_mode;
    const progress_unit = saved.progress_unit ?? (sameTracker ? remote.progress_unit : undefined);
    const progress_source = saved.progress_source ?? (sameTracker ? remote.progress_source : undefined);
    if (created_at === saved.created_at && catalog_id === saved.catalog_id &&
        progress_unit === saved.progress_unit && progress_source === saved.progress_source) return saved;
    return {...saved, created_at, catalog_id, progress_unit, progress_source};
}

function gameHash(record: Game) {
    const version = JSON.stringify({...record, created_at: undefined, catalog_id: undefined});
    return uuid.v5(version, uuid.namespace.url);
}

export async function syncLocalMirror(userId: string, isCurrent: () => boolean, initialProfile?: {name: string}, manual = false) {
    const {document, resetRevision} = getLocalState();
    if (!isCurrent() || (!initialProfile && !document?.mirrors?.[userId]?.enabled)) return;
    // Dovršeni dohvat ponovno pokreće zrcaljenje.
    if (!manual && !initialProfile && isLoadingGames(userId)) return;
    const previousMirror = document?.mirrors?.[userId];
    const library = await readCloudLibrary(userId, manual, previousMirror);
    if (!isCurrent()) return;
    if (manual) invalidateGames(userId);
    const games: {id: string; record: Game; version: string; migrateFrom?: string}[] = [];
    let started = Date.now();
    for (const game of library.games) {
        const record = localGameFields(game);
        // Metapodaci ne poništavaju lokalna uređivanja.
        const hash = gameHash(record);
        const signature = "v2:" + hash;
        const previous = document?.mirrors?.[userId]?.games[game.db_id]?.version;
        let migrateFrom = previous === hash ? previous : undefined;
        const series = previous && previous !== signature ? previousMirrorSeries(game) : undefined;
        const oldRecord = series ? localGameFields({...game, series}) : record;
        if (series) {
            const oldHash = gameHash(oldRecord);
            if (previous === "v2:" + oldHash || previous === oldHash) migrateFrom = previous;
        }
        if (previous && !previous.startsWith("v2:") && !migrateFrom) {
            // Sačuvaj lokalne izmjene starijih kopija.
            const legacyDate = (date?: string) => date && Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : undefined;
            const legacy = {...oldRecord, created_at: undefined, catalog_id: undefined, progress_unit: undefined, progress_source: undefined,
                play_time: record.play_time ?? 0, progress_value: record.progress_value ?? 0, progress_total: record.progress_total ?? 100,
                start_date: legacyDate(record.start_date), end_date: legacyDate(record.end_date)};
            if (previous === uuid.v5(JSON.stringify(legacy), uuid.namespace.url)) migrateFrom = previous;
        }
        normalizeLegacyStatus(record);
        games.push({id: game.db_id, record, version: signature, migrateFrom});
        // Prepusti vrijeme animacijama prije upisa.
        if (Date.now() - started >= 6) {
            await new Promise<void>(resolve => setTimeout(resolve, 0));
            if (!isCurrent() || getLocalState().resetRevision !== resetRevision) return;
            started = Date.now();
        }
    }
    await updateLocalMirror(userId, (document, mirror) => {
        if (!isCurrent() || getLocalState().resetRevision !== resetRevision) return;
        if (document.mirrors?.[userId] !== previousMirror) throw new Error("mirrorChanged");
        if (!initialProfile && !mirror.enabled) return;
        if (initialProfile && !Object.keys(document.mirrors ?? {}).length) {
            document.profile = {
                ...document.profile, name: initialProfile.name.trim() || document.profile.name,
            };
        }
        mirror.enabled = true;
        // Ista minuta ne zahtijeva novi upis.
        const at = Math.floor(Date.now() / 60000) * 60000;
        if (mirror.lastSync?.at !== at || mirror.lastSync.manual !== manual) {
            mirror.lastSync = {at, manual};
        }
        const nextGames = reconcile(document.games, game => game.db_id, mirror.games, games,
            (db_id, fields, saved) => {
                const record = {...fields, db_id};
                if (saved && catalogId(record.game_id) && String(record.game_id) === String(saved.game_id) &&
                    record.screenshot_urls?.length === 1 && !gameplayImages(record).length) {
                    const hero = record.screenshot_urls[0];
                    record.screenshot_urls = [hero, ...gameplayImages(saved).filter(url => url !== hero)];
                }
                return record;
            }, backfillMetadata);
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
