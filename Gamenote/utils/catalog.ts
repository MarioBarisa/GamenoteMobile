import type {SeriesGame} from "@/common/GameSeries";
import type {Game} from "@/common/Game";

export function parseParam(value?: string) {
    if (typeof value !== "string") return null;
    try {
        const item = JSON.parse(value);
        return item && typeof item === "object" && !Array.isArray(item) ? item : null;
    } catch {
        return null;
    }
}

export function webUrl(value: unknown): value is string {
    if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return false;
    try {
        const url = new URL(value);
        return !!url.hostname && !url.username && !url.password;
    } catch {
        return false;
    }
}

export function allowedContent(game: any) {
    if (!game || game.adult === true || game.nsfw === true || game.explicit === true) return false;
    const ratings = Array.isArray(game.age_ratings) ? game.age_ratings : [];
    const labels = [game.esrb_rating?.name, game.esrb_rating?.slug, game.esrbRating, game.esrb_rating,
        ...ratings.map((entry: any) => entry?.rating_category?.rating)];
    for (const label of labels) {
        if (typeof label === "string" && /^(ao\b|adults?[-_ ]only\b)/i.test(label.trim())) return false;
    }
    const themes = Array.isArray(game.themes) ? game.themes : [];
    return !themes.some((theme: any) => /^erotic$/i.test(theme?.name ?? theme));
}

export function catalogId(id: unknown, local = false) {
    if (typeof id !== "string" && typeof id !== "number") return false;
    return (local ? /^igdb-[1-9]\d*$/ : /^[1-9]\d*$/).test(String(id));
}

export function seriesDestination(games: Game[], seriesId: number, local: boolean) {
    const numeric = String(seriesId);
    const id = local ? "igdb-" + numeric : numeric;
    const records = games.filter(game => {
        if (!game.db_id) return false;
        const saved = String(game.game_id);
        return saved === id || (local && saved === numeric);
    });
    return {id, records};
}

export function seriesItems(items: unknown): SeriesGame[] | undefined {
    if (!Array.isArray(items)) return undefined;
    const result = [];
    for (const item of items) {
        if (!allowedContent(item) || !catalogId(item.id) || typeof item.name !== "string" || !item.name.trim()) continue;
        result.push({id: Number(item.id), name: item.name, released: typeof item.released === "string" ? item.released : null,
            background_image: webUrl(item.background_image) ? item.background_image : ""});
    }
    return result;
}

export function screenshots(items: unknown) {
    return Array.isArray(items) ? items.filter(item => allowedContent(item) && webUrl(item.image)) : [];
}

export function catalogItem(item: any, local = false) {
    if (!allowedContent(item) || !catalogId(item.id, local) || typeof item.name !== "string" || !item.name.trim()) return null;
    const result = {...item};
    for (const key of ["description", "description_raw", "released"]) {
        if (typeof item[key] !== "string") delete result[key];
    }
    for (const key of ["background_image", "background_image_additional", "website"]) {
        if (!webUrl(item[key])) delete result[key];
    }
    for (const key of ["metacritic", "igdb_rating"]) {
        if (!Number.isFinite(item[key])) delete result[key];
    }
    for (const key of ["genres", "publishers", "platforms"]) {
        if (!Array.isArray(item[key])) delete result[key];
        else result[key] = item[key].filter((entry: any) => typeof (key === "platforms" ? entry?.platform?.name : entry?.name) === "string");
    }
    if (typeof item.esrb_rating?.name !== "string") delete result.esrb_rating;
    result.short_screenshots = screenshots(item.short_screenshots);
    return result;
}

export function addGameParam(raw: string, local: boolean): (Partial<Game> & {supported?: string[]}) | null {
    const item = parseParam(raw);
    if (!allowedContent(item) || !catalogId(item.game_id, local) || typeof item.title !== "string" || !item.title.trim()) return null;
    for (const key of ["genre", "publisher", "releaseDate", "esrbRating", "about"]) {
        if (typeof item[key] !== "string") delete item[key];
    }
    for (const key of ["image_url", "background_image", "webPage"]) {
        if (!webUrl(item[key])) delete item[key];
    }
    item.game_id = String(item.game_id);
    item.metacriticScore = Number.isFinite(item.metacriticScore) ? item.metacriticScore : 0;
    item.supported = Array.isArray(item.supported) ? item.supported.filter((s: unknown) => typeof s === "string") : [];
    item.screenshot_urls = Array.isArray(item.screenshot_urls) ? item.screenshot_urls.filter(webUrl) : [];
    item.series = seriesItems(item.series);
    return item;
}

export function catalogGame(rawgData: any, data: any, gameScreenshots: string[], seriesData?: SeriesGame[]): Game & {supported: string[]} {
  const score = String(rawgData.id).startsWith("igdb-") ? data.igdb_rating ?? 0 : data.metacritic ?? rawgData.metacritic ?? 0;
  return {
    supported: Array.from(new Set<string>((data.platforms ?? rawgData.platforms ?? []).map((p: any) => p.platform.name.trim()).filter(Boolean))),
    title: data.name ?? rawgData.name ?? '',
    game_id: String(rawgData.id ?? ''),
    image_url: data.background_image ?? rawgData.background_image ?? undefined,
    background_image: data.background_image_additional ?? rawgData.background_image_additional ?? undefined,
    screenshot_urls: gameScreenshots.length > 0 ? gameScreenshots : undefined,
    genre: data.genres?.map((g: any) => g.name).join(', ') ?? rawgData.genres?.map((g: any) => g.name).join(', ') ?? undefined,
    publisher: data.publishers?.[0]?.name ?? rawgData.publishers?.[0]?.name ?? undefined,
    releaseDate: data.released ?? rawgData.released ?? '',
    metacriticScore: score,
    about: data.description_raw ?? data.description ?? '',
    webPage: data.website ?? '',
    esrbRating: data.esrb_rating?.name ?? rawgData.esrb_rating?.name ?? undefined,
    series: seriesData,
  };
}

export function catalogScoreColor(score?: number, theme?: "light" | "dark") {
    const light = theme === "light";
    if (score && score >= 90) return light ? "#006B43" : "#00CE7A";
    if (score && score >= 75) return light ? "#387017" : "#66CC33";
    if (score && score >= 50) return light ? "#845400" : "#FFCC33";
    return light ? "#BD2323" : "#FF5C55";
}
