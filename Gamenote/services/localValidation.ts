import {PROGRESS_MODES, validTrackerProgress} from "@/common/ProgressSources";
import {GAME_STATUSES} from "@/common/StatusCommons";
import type {LocalDocument, LocalGame} from "@/services/localData";

function check(valid: unknown): asserts valid {
    if (!valid) throw new Error("localDocument");
}

function isRecord(value: unknown) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkId(ids: Set<string>, id: string) {
    check(typeof id === "string" && id.length > 0 && !ids.has(id));
    ids.add(id);
}

export function normalizeLegacyStatus(game: Pick<LocalGame, "status" | "legacy_status">) {
    if (typeof game.status !== "string" || GAME_STATUSES.includes(game.status)) return;
    // Sačuvaj izvornu oznaku iz stare biblioteke.
    game.legacy_status = game.status;
    delete game.status;
}

export function validateLocalDocument(doc: LocalDocument, previous?: LocalDocument) {
    check(doc?.schemaVersion === 1 && typeof doc.profile?.name === "string" && typeof doc.profile.profileUrl === "string");
    check(Array.isArray(doc.games) && Array.isArray(doc.groups) && Array.isArray(doc.game_groups));
    check(Array.isArray(doc.platforms) && doc.platforms.every(name => typeof name === "string"));
    check(new Set(doc.platforms).size === doc.platforms.length);
    if (doc.platformColors !== undefined) {
        check(isRecord(doc.platformColors));
        for (const color of Object.values(doc.platformColors)) check(typeof color === "string" && /^#[\da-f]{6}$/i.test(color));
    }

    const trackers = new Set<string>();
    const labels = new Set(PROGRESS_MODES.map(mode => mode.label.toLowerCase()));
    check(doc.trackers === undefined || Array.isArray(doc.trackers));
    for (const tracker of doc.trackers ?? []) {
        check(typeof tracker.key === "string" && /^local_[\da-f-]{36}$/i.test(tracker.key));
        checkId(trackers, tracker.key);
        if (tracker.color !== undefined) check(typeof tracker.color === "string" && /^#[\da-f]{6}$/i.test(tracker.color));
        const label = tracker.label;
        if (typeof label !== "string" || !label || label !== label.trim() || label.length > 40 ||
            labels.has(label.toLowerCase()) || Object.keys(tracker).length !== (tracker.color ? 3 : 2)) throw new Error("trackerName");
        labels.add(label.toLowerCase());
    }

    const unchanged = previous && previous.trackers === doc.trackers ? new Set(previous.games) : null;
    const games = new Set<string>();
    for (const game of doc.games) {
        checkId(games, game.db_id);
        if (unchanged?.has(game)) continue;
        check(typeof game.title === "string" && (typeof game.game_id === "string" || Number.isFinite(game.game_id)));
        check(game.status == null || GAME_STATUSES.includes(game.status));
        for (const field of [game.legacy_status, game.platform, game.genre, game.notes, game.publisher, game.about, game.webPage,
            game.created_at, game.catalog_id, game.image_url, game.background_image, game.progress_mode, game.progress_unit, game.progress_source, game.start_date, game.end_date, game.releaseDate, game.esrbRating]) {
            check(field == null || typeof field === "string");
        }
        for (const field of [game.rating, game.metacriticScore, game.play_time, game.progress_value, game.progress_total]) {
            check(field == null || Number.isFinite(field));
        }
        check(game.screenshot_urls == null || (Array.isArray(game.screenshot_urls) && game.screenshot_urls.every(url => typeof url === "string")));
        check(game.series == null || (Array.isArray(game.series) && game.series.every(item => typeof item?.name === "string" &&
            (item.released == null || typeof item.released === "string") && typeof item.background_image === "string")));
        if (game.progress_mode?.startsWith("local_")) {
            check(trackers.has(game.progress_mode) && validTrackerProgress(game.progress_value, game.progress_total));
        }
    }

    const groups = new Set<string>();
    for (const group of doc.groups) {
        checkId(groups, group.id);
        check(typeof group.name === "string" && (group.rating == null || Number.isFinite(group.rating)));
        for (const field of [group.type, group.created_at, group.user_notes]) check(field == null || typeof field === "string");
    }
    const links = new Set<string>();
    for (const link of doc.game_groups) {
        checkId(links, link.id);
        check(games.has(link.game_id) && groups.has(link.group_id));
    }

    if (doc.mirrors !== undefined) {
        check(isRecord(doc.mirrors));
        for (const mirror of Object.values(doc.mirrors)) {
            check(typeof mirror.enabled === "boolean");
            if (mirror.lastSync !== undefined) {
                const {at, manual} = mirror.lastSync;
                check(Number.isSafeInteger(at) && at > 0 && at <= 8640000000000000 && typeof manual === "boolean");
            }
            for (const entries of [mirror.games, mirror.groups, mirror.links]) {
                check(isRecord(entries));
                for (const entry of Object.values(entries)) check(typeof entry.id === "string" && typeof entry.version === "string");
            }
        }
    }
}
