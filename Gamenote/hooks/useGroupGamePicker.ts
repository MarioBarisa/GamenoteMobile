import {useMemo, useState} from "react";
import type {Game} from "@/common/Game";
import type {GameStatus} from "@/common/StatusCommons";
import {normalizeTitle, sortedGames, type SortKey} from "@/utils/library";

export function groupGameId(game: Game) {
    return game.db_id ?? game.game_id;
}

export function filterGroupGames(games: Game[], query: string, platform: string | null, status: GameStatus | null,
    sort: SortKey, language: string) {
    const terms = query.trim().split(/\s+/).map(normalizeTitle).filter(Boolean);
    const filtered = games.filter(game => {
        if (!game.db_id) return false;
        if (platform && game.platform !== platform) return false;
        if (status && game.status !== status) return false;
        if (!terms.length) return true;
        const title = normalizeTitle(game.title);
        const platformName = normalizeTitle(game.platform ?? "");
        return terms.every(term => title.includes(term) || platformName.includes(term));
    });
    return sortedGames(filtered, sort, language);
}

export function useGroupGamePicker(games: Game[], language: string) {
    const [query, setQuery] = useState("");
    const [platform, setPlatform] = useState<string | null>(null);
    const [status, setStatus] = useState<GameStatus | null>(null);
    const [sort, setSort] = useState<SortKey>("newest");
    const availableIds = useMemo(() => {
        const ids = new Set<string>();
        for (const game of games) if (game.db_id) ids.add(game.db_id);
        return ids;
    }, [games]);
    const platforms = useMemo(() => [...new Set(games.map(game => game.platform)
        .filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b, language)), [games, language]);
    const activePlatform = platform && platforms.includes(platform) ? platform : null;
    const visibleGames = useMemo(() => filterGroupGames(games, query, activePlatform, status, sort, language),
        [games, query, activePlatform, status, sort, language]);
    const reset = () => {
        setQuery("");
        setPlatform(null);
        setStatus(null);
    };
    return {query, setQuery, platform: activePlatform, setPlatform, status, setStatus, sort, setSort,
        platforms, availableIds, visibleGames, filtersActive: Boolean(normalizeTitle(query) || activePlatform || status), reset};
}
