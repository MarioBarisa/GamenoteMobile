import type {Game} from "@/common/Game";

export function normalizeTitle(title: string) {
    return title.normalize("NFD").toLowerCase().replace(/đ/g, "d").replace(/[^\p{L}\p{N}]/gu, "");
}

export const sortKeys = ["newest", "oldest", "az", "za", "rating", "lowest", "playtime", "shortest"] as const;
export type SortKey = typeof sortKeys[number];

export function sortedGames(games: Game[], sort: SortKey, language: string) {
    const collator = new Intl.Collator(language, {numeric: true, sensitivity: "base"});
    const ascending = ["oldest", "lowest", "shortest"].includes(sort);
    function number(game: Game) {
        if (sort === "newest" || sort === "oldest") return Date.parse(game.created_at ?? "");
        if (sort === "rating" || sort === "lowest") return game.rating && game.rating <= 5 && game.rating >= 1 ? game.rating : NaN;
        return game.play_time ?? NaN;
    }
    const values = new Map<Game, number>();
    if (sort !== "az" && sort !== "za") {
        for (const game of games) values.set(game, number(game));
    }
    return [...games].sort((a, b) => {
        if (sort !== "az" && sort !== "za") {
            const x = values.get(a)!, y = values.get(b)!;
            if (Number.isFinite(x) !== Number.isFinite(y)) return Number.isFinite(x) ? -1 : 1;
            if (x !== y && Number.isFinite(x)) return ascending ? x - y : y - x;
        }
        const title = collator.compare(a.title, b.title);
        return (sort === "za" ? -title : title) || collator.compare(a.platform ?? "", b.platform ?? "");
    });
}

export function matchesFilter(game: Game, filter: string | null) {
    if (filter === "top_rated") return game.rating === 5;
    if (filter === "four") return game.rating != null && game.rating >= 4 && game.rating <= 5;
    return !filter || game.status === filter;
}

export function recentQueries(previous: string[], term: string) {
    const query = term.trim().replace(/\s+/g, " ");
    const key = normalizeTitle(query);
    if (!key) return previous;
    return [query, ...previous.filter(item => normalizeTitle(item) !== key)].slice(0, 5);
}

export function catalogIndex(games: Game[], local: boolean) {
    const index = new Map<string, Game[]>();
    for (const game of games) {
        const id = String(game.game_id);
        if (!game.db_id || !(local ? /^igdb-\d+$/ : /^\d+$/).test(id)) continue;
        const entries = index.get(id) ?? [];
        entries.push(game);
        index.set(id, entries);
    }
    return index;
}

export function filterCounts(games: Game[]) {
    const counts: Record<string, number> = {four: 0, top_rated: 0};
    for (const game of games) {
        if (game.status) counts[game.status] = (counts[game.status] ?? 0) + 1;
        if (matchesFilter(game, "four")) counts.four++;
        if (matchesFilter(game, "top_rated")) counts.top_rated++;
    }
    return counts;
}
