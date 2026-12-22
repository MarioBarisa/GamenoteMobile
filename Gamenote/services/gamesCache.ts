import type {Game} from "@/common/Game";
import type {supabase} from "@/services/supabase";
import {fetchUserRows, supabaseRowToGame, USER_GAME_COLUMNS} from "@/services/userGameRows";

type GamesPatch = (games: Game[]) => Game[];
type Snapshot = {games: Game[]; confirmed?: Game[]; isLoading: boolean; error: string | null; hasLoaded: boolean};
type Entry = {
    games: Game[];
    snapshot: Snapshot;
    fetchedAt: number | null;
    connected: boolean;
    controller: AbortController;
    pending?: Promise<boolean>;
    outdated: boolean;
    deletedDuringRead: Set<string>;
    checkIds?: Set<string>;
    optimistic: Set<GamesPatch>;
    writes: Promise<void>;
    changes: Map<string, () => void>;
};

const cache = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();
let channelSequence = 0;
let paused: {userId: string; snapshot: Snapshot} | undefined;

export function clearPausedLibrary() {
    paused = undefined;
}

function getEntry(userId: string): Entry {
    const cached = cache.get(userId);
    if (cached) return cached;
    const preview = paused?.userId === userId ? paused.snapshot : undefined;
    paused = undefined;
    const games: Game[] = preview?.games ?? [];
    const entry: Entry = {
        games, snapshot: preview ?? {games, isLoading: true, error: null, hasLoaded: false}, fetchedAt: null, connected: false,
        controller: new AbortController(), outdated: false, optimistic: new Set(),
        writes: Promise.resolve(), changes: new Map(), deletedDuringRead: new Set(),
    };
    cache.set(userId, entry);
    return entry;
}

export function getGamesSnapshot(userId: string) {
    return cache.get(userId)?.snapshot ?? (paused?.userId === userId ? paused.snapshot : undefined);
}

export function onGamesChanged(userId: string, listener: () => void) {
    const subscribers = listeners.get(userId) ?? new Set();
    listeners.set(userId, subscribers);
    subscribers.add(listener);
    return () => {
        subscribers.delete(listener);
        if (!subscribers.size) listeners.delete(userId);
    };
}

function notify(userId: string) {
    for (const listener of listeners.get(userId) ?? []) listener();
}

function publish(userId: string, entry: Entry, status?: Partial<Omit<Snapshot, "games">>) {
    let games = entry.games;
    for (const patch of entry.optimistic) games = patch(games);
    entry.snapshot = {...entry.snapshot, ...status, games, confirmed: entry.games};
    notify(userId);
}

export function getFreshGames(userId: string, {maxAge = 300_000, requireRealtime = true} = {}) {
    const entry = cache.get(userId);
    if (!entry || entry.checkIds || entry.fetchedAt === null || Date.now() - entry.fetchedAt >= maxAge) return null;
    return !requireRealtime || entry.connected ? entry.snapshot.games : null;
}

export function isLoadingGames(userId: string) {
    return Boolean(cache.get(userId)?.pending);
}

export function getMirrorGames(userId: string) {
    const entry = cache.get(userId);
    if (!entry || entry.pending || entry.optimistic.size || entry.snapshot.error || !entry.snapshot.hasLoaded) return null;
    return getFreshGames(userId, {maxAge: 5000});
}

export function needsForegroundRefresh(userId: string) {
    const entry = cache.get(userId);
    return Boolean(entry && !entry.pending && (entry.fetchedAt === null ||
        (!entry.connected && !getFreshGames(userId, {maxAge: 60_000, requireRealtime: false}))));
}

function sameGame(first: Game | undefined, second: Game) {
    if (first === second) return true;
    if (!first) return false;
    for (const key of Object.keys(second) as (keyof Game)[]) {
        if (first[key] === second[key]) continue;
        if (key !== "series" && key !== "screenshot_urls") return false;
        if (JSON.stringify(first[key]) !== JSON.stringify(second[key])) return false;
    }
    return true;
}

export function loadGames(database: typeof supabase, userId: string, {force = false, silent = false} = {}) {
    const entry = getEntry(userId);
    if (entry.pending) {
        if (force && entry.checkIds) invalidateGames(userId);
        return entry.pending;
    }
    if (!force && getFreshGames(userId, {requireRealtime: false})) return Promise.resolve(false);

    return readGames(database, userId, entry, silent);
}

async function checkRows(database: typeof supabase, userId: string, entry: Entry, ids: string[]) {
    const {data, error, count} = await database.from("games")
        .select(USER_GAME_COLUMNS, {count: "exact"})
        .eq("user_id", userId)
        .in("id", ids)
        .abortSignal(entry.controller.signal);
    if (error) throw error;
    if (!data || count !== ids.length || data.length !== count) return null;
    const updated = new Map(entry.games.map(game => [game.db_id, game]));
    for (const row of data) updated.set(row.id, supabaseRowToGame(row));
    const games = Array.from(updated.values());
    if (games.length > entry.games.length) games.sort((a, b) => (a.db_id ?? "").localeCompare(b.db_id ?? ""));
    return games;
}

function readGames(database: typeof supabase, userId: string, entry: Entry, silent: boolean) {
    const {signal} = entry.controller;
    entry.pending = Promise.resolve().then(async () => {
        try {
            while (!signal.aborted) {
                if (entry.outdated || !entry.connected || (entry.checkIds?.size ?? 0) > 100) entry.checkIds = undefined;
                const ids = entry.checkIds ? [...entry.checkIds] : undefined;
                entry.checkIds?.clear();
                entry.outdated = false;
                entry.deletedDuringRead.clear();
                try {
                    const startedBeforeRealtime = !entry.connected;
                    const games = ids ? await checkRows(database, userId, entry, ids) : await fetchUserRows(database, userId, signal);
                    if (signal.aborted) return false;
                    if (!games || games.some(game => game.db_id && entry.deletedDuringRead.has(game.db_id))) {
                        entry.fetchedAt = null;
                        entry.outdated = true;
                    }
                    if (entry.outdated || !games) continue;
                    if (ids && entry.checkIds?.size) {
                        for (const id of ids) entry.checkIds.add(id);
                        continue;
                    }

                    const previous = new Map(entry.games.map(game => [game.db_id, game]));
                    const next = games.map(game => {
                        const old = previous.get(game.db_id);
                        return old && sameGame(old, game) ? old : game;
                    });
                    if (next.length !== entry.games.length || next.some((game, i) => game !== entry.games[i])) entry.games = next;
                    // Pokrij promjene tijekom spajanja na Realtime.
                    const recheck = startedBeforeRealtime && entry.connected;
                    if (!ids) entry.fetchedAt = recheck ? null : Date.now();
                    publish(userId, entry, {isLoading: false, error: null, hasLoaded: true});
                    if (recheck || entry.outdated || entry.checkIds?.size) continue;
                    return true;
                } catch (error) {
                    if (signal.aborted) return false;
                    if (ids) {
                        entry.fetchedAt = null;
                        entry.outdated = true;
                    }
                    if (entry.outdated) continue;
                    const message = (error as {message?: string} | null)?.message || 'Failed to load games';
                    console.error('Failed to fetch user games:', error);
                    publish(userId, entry, {isLoading: false, error: message});
                    return false;
                }
            }
            return false;
        } finally {
            entry.deletedDuringRead.clear();
            entry.checkIds = undefined;
            entry.pending = undefined;
        }
    });

    if (!silent) publish(userId, entry, {isLoading: true, error: null});
    return entry.pending;
}

export function invalidateGames(userId: string) {
    const entry = cache.get(userId);
    if (!entry) return false;
    entry.fetchedAt = null;
    if (!entry.pending) return true;
    entry.outdated = true;
    return false;
}

type GamesCommit = {id: string; apply: GamesPatch};

export function writeGames(userId: string, optimistic: GamesPatch, write: (signal: AbortSignal) => Promise<GamesCommit>) {
    const entry = getEntry(userId);
    const {signal} = entry.controller;
    entry.optimistic.add(optimistic);
    publish(userId, entry);

    const result = entry.writes.then(async () => {
        try {
            signal.throwIfAborted();
            const commit = await write(signal);
            if (!signal.aborted) {
                entry.games = commit.apply(entry.games);
                if (entry.pending) entry.outdated = true;
            }
        } finally {
            entry.optimistic.delete(optimistic);
            if (!signal.aborted) {
                publish(userId, entry);
                if (!entry.optimistic.size) {
                    for (const change of entry.changes.values()) change();
                    entry.changes.clear();
                }
            }
        }
    });
    entry.writes = result.catch(() => {});
    return result;
}

export function subscribeToGames(database: typeof supabase, userId: string, refresh: (force: boolean) => void, mirrored?: () => void) {
    const entry = getEntry(userId);
    const channel = database.channel(`library:${userId}:${++channelSequence}`, {
        config: {postgres_changes_options: {wait: true}},
    });
    const changes = {schema: 'public', table: 'games'};
    const filter = `user_id=eq.${userId}`;
    const invalidate = () => {
        if (invalidateGames(userId)) refresh(true);
    };
    const applyChange = (id: string, change: () => void) => {
        if (entry.optimistic.size) entry.changes.set(id, change);
        else change();
    };
    const onWrite = (row: Record<string, unknown>) => {
        const id = row.id;
        if (typeof id !== "string" || entry.controller.signal.aborted || (row.user_id && row.user_id !== userId)) return;
        applyChange(id, () => {
            if (entry.checkIds) {
                entry.checkIds.add(id);
                return;
            }
            if (entry.pending) {
                invalidate();
                return;
            }
            const current = entry.games.find(item => item.db_id === id);
            if (sameGame(current, supabaseRowToGame(row))) return;
            if (!entry.connected || entry.fetchedAt === null || entry.snapshot.error) {
                invalidate();
                return;
            }
            // Redoslijed Realtime poruka nije zajamčen.
            entry.checkIds = new Set([id]);
            void readGames(database, userId, entry, true).then(loaded => {
                if (loaded && !entry.controller.signal.aborted) mirrored?.();
            });
        });
    };

    channel.on('postgres_changes', {...changes, event: 'INSERT', filter}, ({new: row}) => onWrite(row));
    channel.on('postgres_changes', {...changes, event: 'UPDATE', filter}, ({new: row}) => onWrite(row));
    channel.on('postgres_changes', {...changes, event: 'DELETE'}, ({old}) => {
        const id = old?.id;
        if (typeof id !== "string" || entry.controller.signal.aborted) return;
        if (entry.pending) {
            entry.deletedDuringRead.add(id);
            if (entry.games.some(game => game.db_id === id)) entry.fetchedAt = null;
            return;
        }
        applyChange(id, () => {
            if (entry.games.some(game => game.db_id === id)) invalidate();
        });
    });

    let firstConnection = true;
    channel.subscribe(status => {
        if (entry.controller.signal.aborted) return;
        if (status !== 'SUBSCRIBED') {
            entry.connected = false;
            return;
        }
        if (entry.connected) return;
        entry.connected = true;
        if (!firstConnection || !entry.pending) invalidate();
        firstConnection = false;
    });

    if (!entry.connected && !entry.pending) refresh(entry.snapshot.hasLoaded);

    return (pause = false) => {
        if (entry.controller.signal.aborted) return;
        entry.controller.abort();
        if (cache.get(userId) === entry) {
            cache.delete(userId);
            // Sačuvaj samo potvrđene igre istog korisnika.
            if (pause && entry.snapshot.hasLoaded) {
                paused = {userId, snapshot: {games: entry.games, hasLoaded: true, isLoading: false, error: null}};
            }
            notify(userId);
        }
        void database.removeChannel(channel);
    };
}
