import type {Game} from "@/common/Game";

export const SORT_OPTIONS = [
    "recent",
    "oldest",
    "title_asc",
    "title_desc",
    "rating_desc",
    "rating_asc",
    "playtime_desc",
    "playtime_asc",
] as const;

export type SortOption = typeof SORT_OPTIONS[number];
export const LIBRARY_FILTERS = ["top_rated", "high_rated", "completed", "playing", "paused", "dropped", "backlog", "wishlist"] as const;
export type LibraryFilter = typeof LIBRARY_FILTERS[number];

export function parseLibraryFilter(value: unknown): LibraryFilter | null | undefined {
    if (value === "all") return null;
    return typeof value === "string" && LIBRARY_FILTERS.includes(value as LibraryFilter) ? value as LibraryFilter : undefined;
}

export function normalizeGameTitle(value: string) {
    return value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[’'`´]/g, "")
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .replace(/\s+/g, " ");
}

export function gameMatchesTitle(game: Game, query: string) {
    const normalized = normalizeGameTitle(query);
    return !normalized || normalizeGameTitle(game.title).includes(normalized);
}

export function validRating(value: number | null | undefined): value is number {
    return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 5;
}

export function filterLibrary(games: Game[], platform: string | null, filter: LibraryFilter | null) {
    return games.filter(game => {
        if (platform && game.platform !== platform) return false;
        if (!filter) return true;
        if (filter === "top_rated") return game.rating === 5;
        if (filter === "high_rated") return validRating(game.rating) && game.rating >= 4;
        return game.status === filter;
    });
}

export function libraryCounts(games: Game[], platform: string | null) {
    const counts: Record<LibraryFilter, number> = {
        top_rated: 0,
        high_rated: 0,
        completed: 0,
        playing: 0,
        paused: 0,
        dropped: 0,
        backlog: 0,
        wishlist: 0,
    };
    for (const game of games) {
        if (platform && game.platform !== platform) continue;
        if (game.rating === 5) counts.top_rated++;
        if (validRating(game.rating) && game.rating >= 4) counts.high_rated++;
        if (game.status && game.status in counts) counts[game.status]++;
    }
    return counts;
}

function timestamp(value: string | undefined) {
    if (!value) return null;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
}

export function sortGames(games: Game[], sort: SortOption, locale: string) {
    const collator = new Intl.Collator(locale.toLowerCase().startsWith("hr") ? "hr" : "en", {sensitivity: "base", numeric: true});
    return games.map((game, index) => ({game, index})).sort((a, b) => {
        const left = a.game;
        const right = b.game;
        let result = 0;
        if (sort === "recent" || sort === "oldest") {
            const leftTime = timestamp(left.created_at);
            const rightTime = timestamp(right.created_at);
            if (leftTime === null && rightTime !== null) return 1;
            if (leftTime !== null && rightTime === null) return -1;
            result = ((leftTime ?? 0) - (rightTime ?? 0)) * (sort === "recent" ? -1 : 1);
        } else if (sort === "title_asc" || sort === "title_desc") {
            result = collator.compare(left.title, right.title) * (sort === "title_asc" ? 1 : -1);
        } else if (sort === "rating_desc" || sort === "rating_asc") {
            const leftRating = validRating(left.rating) ? left.rating : null;
            const rightRating = validRating(right.rating) ? right.rating : null;
            if (leftRating === null && rightRating !== null) return 1;
            if (leftRating !== null && rightRating === null) return -1;
            result = ((leftRating ?? 0) - (rightRating ?? 0)) * (sort === "rating_asc" ? 1 : -1);
        } else {
            const leftHours = typeof left.play_time === "number" && Number.isFinite(left.play_time) ? left.play_time : null;
            const rightHours = typeof right.play_time === "number" && Number.isFinite(right.play_time) ? right.play_time : null;
            if (leftHours === null && rightHours !== null) return 1;
            if (leftHours !== null && rightHours === null) return -1;
            result = ((leftHours ?? 0) - (rightHours ?? 0)) * (sort === "playtime_asc" ? 1 : -1);
        }
        return result || collator.compare(left.title, right.title) || a.index - b.index;
    }).map(({game}) => game);
}

export function indexGamesById(games: Game[]) {
    const map = new Map<string, Game>();
    const primaryIds = new Set<string>();
    for (const game of games) {
        if (!game.db_id) continue;
        map.set(game.db_id, game);
        primaryIds.add(game.db_id);
    }
    const ambiguous = new Set<string>();
    const aliases = new Map<string, Game>();
    for (const game of games) {
        if (!game.game_id || primaryIds.has(game.game_id) || ambiguous.has(game.game_id)) continue;
        const existing = aliases.get(game.game_id);
        if (existing && existing !== game) {
            aliases.delete(game.game_id);
            ambiguous.add(game.game_id);
        } else if (!existing) {
            aliases.set(game.game_id, game);
        }
    }
    for (const [id, game] of aliases) map.set(id, game);
    return map;
}

export function selectDetailsGame(games: Game[], parsed: Game | null, local: boolean) {
    if (!parsed) return null;
    if (parsed.db_id !== undefined) {
        return games.find(entry => entry.db_id === parsed.db_id) ?? (local ? null : parsed);
    }
    if (parsed.game_id !== undefined) {
        return games.find(entry => entry.game_id === parsed.game_id) ?? parsed;
    }
    return parsed;
}

export function groupGamesByCatalog(games: Game[], source: string) {
    const index = new Map<string, Game[]>();
    for (const game of games) {
        const id = String(game.game_id ?? "");
        if (!id || (source === "local" && id.startsWith("local-"))) continue;
        const entries = index.get(id) ?? [];
        entries.push(game);
        index.set(id, entries);
    }
    return index;
}
