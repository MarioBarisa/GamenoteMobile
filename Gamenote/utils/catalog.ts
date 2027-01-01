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

export function catalogGrid(contentWidth: number) {
    const gap = 12;
    const columns = Math.max(1, Math.min(4, Math.floor((contentWidth + gap) / (140 + gap))));
    return {columns, gap, cardWidth: (contentWidth - (columns - 1) * gap) / columns};
}

export function catalogId(id: unknown, local = false) {
    if (typeof id !== "string" && typeof id !== "number") return false;
    return (local ? /^igdb-[1-9]\d{0,9}$/ : /^[1-9]\d{0,9}$/).test(String(id));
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

const platformIds: Record<number, string> = {
    6: "PC", 48: "PlayStation 4", 167: "PlayStation 5", 49: "Xbox One", 169: "Xbox Series X/S",
    130: "Nintendo Switch", 508: "Nintendo Switch 2", 39: "iOS", 34: "Android", 3: "Linux", 14: "Mac",
};

export function platformName(entry: any): string {
    const platform = entry?.platform ?? entry;
    const rawId = platform?.id ?? platform;
    const id = typeof rawId === "number" || typeof rawId === "string" ? Number(rawId) : 0;
    if (platformIds[id]) return platformIds[id];
    const raw = typeof platform === "string" ? platform : platform?.name;
    const name = typeof raw === "string" ? raw.trim() : "";
    if (!name || /^(n\/a|unknown|-)$/i.test(name)) return "";
    const key = name.toLowerCase();
    if (key === "pc (microsoft windows)" || key === "windows") return "PC";
    if (key === "xbox series x|s") return "Xbox Series X/S";
    if (key === "ps5" || key === "ps4") return "PlayStation " + key.slice(-1);
    return Object.values(platformIds).find(value => value.toLowerCase() === key) ?? name;
}

export function savedCatalogId(game: Game, local: boolean, mirrored = false) {
    if (!game.db_id) return;
    const id = String(game.game_id);
    if (local && catalogId(id, true)) return id;
    if (!catalogId(id)) return;
    const urls = [game.image_url, game.background_image, ...(game.screenshot_urls ?? [])];
    if (urls.some(url => webUrl(url) && /(^|\.)rawg\.io$/i.test(new URL(url).hostname))) return;
    if (!local) return id;
    if (mirrored) return "igdb-" + id;
}

function gallery(additional: unknown, cover: unknown, urls: string[]) {
    const shots = urls.filter(webUrl);
    if (webUrl(additional)) return [additional, ...shots.filter(url => url !== additional)];
    if (shots.length) return [webUrl(cover) ? cover : shots[0], ...shots];
}

export function catalogGallery(game: Game, imageUrl: (url: string) => string | undefined) {
    const images = (game.screenshot_urls ?? []).filter(webUrl).flatMap(url => imageUrl(url) || []);
    return [...new Set(images)];
}

export function gameplayImages(game: Game) {
    const images = game.screenshot_urls ?? [];
    // Stari mobilni zapis ima zasebnu pozadinu.
    const legacy = webUrl(game.background_image) && game.background_image !== game.image_url &&
        game.background_image !== images[0];
    return (legacy ? images : images.slice(1)).filter(webUrl);
}

function names(value: unknown) {
    const values = Array.isArray(value) ? value : [value];
    const result = new Set<string>();
    for (const item of values) {
        const name = typeof item === "string" ? item : item?.name;
        if (typeof name === "string" && name.trim()) result.add(name.trim());
    }
    return [...result].join(", ");
}

export function additionalInfo(game: any, display: any) {
    const profile = display?.profile;
    if (!allowedContent(profile ?? {})) throw new Error("catalogRestricted");
    const estimate = display?.time_to_beat;
    const time = estimate?.id != null && String(estimate.id) !== String(game.id) ? undefined : estimate;
    const partial = !!display?.unavailable?.length || !profile || typeof profile !== "object" ||
        Array.isArray(profile) || time === undefined || Array.isArray(time) || (time != null && typeof time !== "object");
    const fields = {
        modes: names(profile?.modes), perspectives: names(profile?.perspectives), themes: names(profile?.themes),
        type: names(profile?.type), developers: names(game.developers), engines: names(profile?.engines),
    };
    const seconds = [time?.main_seconds, time?.main_extra_seconds, time?.completionist_seconds]
        .map(value => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null);
    return {name: game.name as string | undefined, released: game.released as string | undefined,
        fields, seconds, website: webUrl(game.website) ? game.website : undefined, partial};
}

export type AdditionalInfo = ReturnType<typeof additionalInfo>;

export function matchesSavedGame(game: Game, info: AdditionalInfo) {
    if (catalogId(game.game_id, true)) return true;
    const normalize = (name: string) => name.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");
    if (!info.name || !normalize(game.title) || normalize(game.title) !== normalize(info.name)) return false;
    return !game.releaseDate || !info.released || game.releaseDate.slice(0, 4) === info.released.slice(0, 4);
}

export function formatHours(seconds: number, language: string) {
    const format = new Intl.NumberFormat(language, {maximumFractionDigits: 1});
    return seconds < 180 ? "< " + format.format(0.1) : format.format(seconds / 3600);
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
    if (Array.isArray(item.platforms)) {
        result.platforms = item.platforms.map(platformName).filter(Boolean).map((name: string) => ({platform: {name}}));
    } else delete result.platforms;
    for (const key of ["genres", "publishers"]) {
        if (!Array.isArray(item[key])) delete result[key];
        else result[key] = item[key].filter((entry: any) => typeof entry?.name === "string");
    }
    if (typeof item.esrb_rating?.name !== "string") delete result.esrb_rating;
    result.short_screenshots = screenshots(item.short_screenshots);
    return result;
}

export function achievementCount(data: any): number | undefined {
    const count = data?.achievements_count;
    if (Number.isSafeInteger(count) && count > 0) return count;
    if (Array.isArray(data?.parent_achievements) && data.parent_achievements.length) return data.parent_achievements.length;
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
    if (!Number.isSafeInteger(item.progress_total) || item.progress_total <= 0) delete item.progress_total;
    item.metacriticScore = Number.isFinite(item.metacriticScore) ? item.metacriticScore : 0;
    item.supported = Array.isArray(item.supported) ? item.supported.filter((s: unknown) => typeof s === "string") : [];
    item.screenshot_urls = Array.isArray(item.screenshot_urls) ? item.screenshot_urls.filter(webUrl) : [];
    item.series = seriesItems(item.series);
    return item;
}

export function catalogGame(rawgData: any, data: any, gameScreenshots: string[], seriesData?: SeriesGame[]): Game & {supported: string[]} {
  const cover = data.background_image ?? rawgData.background_image;
  const additional = data.background_image_additional ?? rawgData.background_image_additional;
  const score = String(rawgData.id).startsWith("igdb-") ? data.igdb_rating ?? 0 : data.metacritic ?? rawgData.metacritic ?? 0;
  const publisherSource = Array.isArray(data.publishers) && data.publishers.length ? data.publishers :
    Array.isArray(rawgData.publishers) ? rawgData.publishers : [];
  const publishers: string[] = [];
  for (const entry of publisherSource) {
    const name = typeof entry?.name === "string" ? entry.name.trim() : "";
    if (name && !publishers.includes(name)) publishers.push(name);
  }
  return {
    supported: Array.from(new Set<string>((data.platforms ?? rawgData.platforms ?? []).map(platformName).filter(Boolean))),
    title: data.name ?? rawgData.name ?? '',
    game_id: String(rawgData.id ?? ''),
    image_url: webUrl(cover) ? cover : undefined,
    background_image: webUrl(additional) ? additional : undefined,
    screenshot_urls: gallery(additional, cover, gameScreenshots),
    progress_total: achievementCount(data) ?? achievementCount(rawgData),
    genre: data.genres?.map((g: any) => g.name).join(', ') ?? rawgData.genres?.map((g: any) => g.name).join(', ') ?? undefined,
    publisher: publishers.length ? publishers.join(", ") : undefined,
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
