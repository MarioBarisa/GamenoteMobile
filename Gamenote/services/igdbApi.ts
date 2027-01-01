import {catalogBackoff, catalogRequests} from "@/services/catalogRequests";
import {allowedContent, additionalInfo, catalogId, type AdditionalInfo} from "@/utils/catalog";
import * as SecureStore from "expo-secure-store";

const CREDENTIALS_KEY = "gamenote.igdb.credentials";
const keychain = {keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY};
const GAME_FIELDS = [
    "id", "name", "themes.name", "summary", "cover.image_id", "first_release_date", "aggregated_rating", "rating",
    "genres.name", "involved_companies.publisher", "involved_companies.company.name", "platforms.name",
    "websites.type.type", "websites.url", "age_ratings.organization.name", "age_ratings.rating_category.rating",
    "screenshots.id", "screenshots.image_id", "artworks.image_id",
];
const GAMES_FIELDS = GAME_FIELDS.join(",");
const SIMILAR_FIELDS = GAME_FIELDS.map(field => "similar_games." + field).join(",");
const SERIES_FIELDS = ["id", "name", "cover.image_id", "first_release_date", "themes.name", "age_ratings.organization.name", "age_ratings.rating_category.rating"];
const PLATFORMS: Record<string, string> = {"PC (Microsoft Windows)": "PC", "Xbox Series X|S": "Xbox Series X/S"};

type Credentials = {clientId: string; clientSecret: string};
type Token = {value: string; expiresAt: number};
type Named = {name: string};
type Artwork = {id: number; image_id?: string};
type IgdbGame = {
    id: number;
    name: string;
    summary?: string;
    cover?: Artwork;
    first_release_date?: number;
    aggregated_rating?: number;
    rating?: number;
    genres?: Named[];
    involved_companies?: {publisher: boolean; company?: Named}[];
    platforms?: (Named & {id?: number})[];
    websites?: {type?: {type: string}; category?: number; url: string}[];
    age_ratings?: {organization?: {name: string}; rating_category?: {rating: string}}[];
    screenshots?: Artwork[];
    artworks?: Artwork[];
    similar_games?: IgdbGame[];
    franchises?: {games?: IgdbGame[]}[];
    collections?: {games?: IgdbGame[]}[];
};

type TokenRequest = {clientId: string; promise: Promise<Token>};
let credentialsPromise: Promise<Credentials | null> | undefined;
let tokenRequest: TokenRequest | undefined;
let requestStart = Promise.resolve();
let nextRequestAt = 0;
let revision = 0;
const backoff = catalogBackoff();
const searches = catalogRequests<{results: ReturnType<typeof toResult>[]}>();
const games = catalogRequests<ReturnType<typeof toResult> | null>();
const similarRequests = catalogRequests<{results: ReturnType<typeof toResult>[]}>();
const seriesRequests = catalogRequests<Awaited<ReturnType<typeof readSeries>>>();
const profiles = catalogRequests<AdditionalInfo>(120000);
let recent: {expires: number; items: ReturnType<typeof toResult>[]} | undefined;
let change = Promise.resolve();

function changeCredentials(action: () => Promise<void>) {
    const next = change.then(action);
    change = next.catch(() => {});
    return next;
}
const requests = new Set<AbortController>();

function cancelRequests() {
    revision++;
    recent = undefined;
    tokenRequest = undefined;
    for (const controller of requests) controller.abort();
}

async function request(url: string, init: RequestInit) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (init.signal?.aborted) throw new Error("igdbCancelled");
    init.signal?.addEventListener("abort", abort);
    requests.add(controller);
    const timeout = setTimeout(abort, 12000);
    try {
        const response = await fetch(url, {...init, signal: controller.signal});
        const data = response.ok ? await response.json() : null;
        if (controller.signal.aborted) throw new Error("igdbCancelled");
        return {response, data};
    } finally {
        clearTimeout(timeout);
        init.signal?.removeEventListener("abort", abort);
        requests.delete(controller);
    }
}

export class IgdbCredentialsMissing extends Error {}

function getCredentials() {
    credentialsPromise ??= SecureStore.getItemAsync(CREDENTIALS_KEY, keychain).then(raw => {
        if (!raw) return null;
        const data: Credentials = JSON.parse(raw);
        return data.clientId && data.clientSecret ? data : null;
    }).catch(() => {
        credentialsPromise = undefined;
        throw new Error("igdbCredentials");
    });
    return credentialsPromise;
}

export async function hasIgdbCredentials() {
    return Boolean(await getCredentials());
}

async function requestToken({clientId, clientSecret}: Credentials): Promise<Token> {
    const {response, data} = await request("https://id.twitch.tv/oauth2/token", {
        method: "POST",
        headers: {"Content-Type": "application/x-www-form-urlencoded"},
        body: new URLSearchParams({client_id: clientId, client_secret: clientSecret, grant_type: "client_credentials"}).toString(),
    });
    if (!response.ok) throw new Error([400, 401, 403].includes(response.status) ? "igdbCredentials" : "igdbSearch");
    const {access_token, expires_in} = data;
    if (typeof access_token !== "string" || !access_token || typeof expires_in !== "number" || expires_in <= 0) throw new Error("igdbToken");
    return {value: access_token, expiresAt: Date.now() + expires_in * 1000};
}

export async function saveIgdbCredentials(clientId: string, clientSecret: string) {
    const credentials = {clientId: clientId.trim(), clientSecret: clientSecret.trim()};
    if (!credentials.clientId || !credentials.clientSecret) throw new IgdbCredentialsMissing();
    const start = revision;
    const token = await requestToken(credentials);
    return changeCredentials(async () => {
        if (start !== revision) throw new Error("igdbCancelled");
        await SecureStore.setItemAsync(CREDENTIALS_KEY, JSON.stringify(credentials), keychain);
        cancelRequests();
        credentialsPromise = Promise.resolve(credentials);
        tokenRequest = {clientId: credentials.clientId, promise: Promise.resolve(token)};
    });
}

export async function removeIgdbCredentials() {
    cancelRequests();
    return changeCredentials(async () => {
        await SecureStore.deleteItemAsync(CREDENTIALS_KEY, keychain);
        cancelRequests();
        credentialsPromise = Promise.resolve(null);
    });
}

async function getToken(credentials: Credentials) {
    const pending = tokenRequest;
    if (pending?.clientId === credentials.clientId) {
        const token = await pending.promise;
        if (token.expiresAt > Date.now() + 10000) return token;
    }
    const request = {clientId: credentials.clientId, promise: requestToken(credentials)};
    tokenRequest = request;
    try {
        return await request.promise;
    } catch (error) {
        if (tokenRequest === request) tokenRequest = undefined;
        throw error;
    }
}

async function waitForRequestSlot() {
    const scheduled = requestStart.then(async () => {
        const delay = nextRequestAt - Date.now();
        if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
        nextRequestAt = Date.now() + 350;
    });
    requestStart = scheduled;
    await scheduled;
}

async function post(endpoint: "games" | "multiquery", body: string, signal?: AbortSignal, retry = true): Promise<any[]> {
    if (signal?.aborted) throw new Error("igdbCancelled");
    const start = revision;
    const credentials = await getCredentials();
    if (start !== revision) throw new Error("igdbCancelled");
    if (!credentials) throw new IgdbCredentialsMissing();
    backoff();
    const token = await getToken(credentials);
    await waitForRequestSlot();
    if (signal?.aborted) throw new Error("igdbCancelled");
    if (start !== revision) throw new Error("igdbCancelled");
    backoff();
    const {response, data} = await request("https://api.igdb.com/v4/" + endpoint, {
        method: "POST",
        headers: {"Client-ID": credentials.clientId, Authorization: `Bearer ${token.value}`, "Content-Type": "text/plain", Accept: "application/json"},
        body,
        signal,
    });
    if (start !== revision) throw new Error("igdbCancelled");
    backoff(response);
    if (response.status === 401 && retry) {
        if ((await tokenRequest?.promise)?.value === token.value) tokenRequest = undefined;
        return post(endpoint, body, signal, false);
    }
    if (response.status === 401 || response.status === 403) throw new Error("igdbCredentials");
    if (!response.ok) throw new Error("igdbSearch");
    if (!Array.isArray(data)) throw new Error("igdbSearch");
    return data;
}

async function postGames(body: string, signal?: AbortSignal) {
    const data = await post("games", body, signal);
    return validGames(data);
}

function validGames(data: any[]) {
    const games: IgdbGame[] = [];
    for (const game of data) {
        if (!allowedContent(game) || !Number.isSafeInteger(game.id) || game.id < 1) continue;
        for (const field of ["age_ratings", "genres", "involved_companies", "platforms", "websites", "screenshots",
            "artworks", "franchises", "collections"]) {
            if (!Array.isArray(game[field])) delete game[field];
        }
        games.push(game);
    }
    return games;
}

function image(id: string | undefined, size: "cover_big" | "screenshot_big") {
    return id && /^[a-z\d]+$/i.test(id) ? `https://images.igdb.com/igdb/image/upload/t_${size}/${id}.jpg` : null;
}

function releaseDate(seconds?: number) {
    if (!seconds) return null;
    const date = new Date(seconds * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

function toResult(game: IgdbGame) {
    const artwork = game.artworks?.find(item => image(item?.image_id, "screenshot_big")) ??
        game.screenshots?.find(item => image(item?.image_id, "screenshot_big"));
    const score = game.aggregated_rating ?? game.rating;
    const esrb = game.age_ratings?.find(rating => String(rating?.organization?.name).toUpperCase() === "ESRB")
        ?.rating_category?.rating;
    return {
        id: `igdb-${game.id}`,
        name: game.name,
        background_image: image(game.cover?.image_id, "cover_big"),
        background_image_additional: image(artwork?.image_id, "screenshot_big"),
        released: releaseDate(game.first_release_date),
        igdb_rating: score == null ? null : Math.round(score),
        description_raw: typeof game.summary === "string" ? game.summary.trim() : "",
        website: (game.websites?.find(website => website?.category === 1 || website?.type?.type === "Official") ?? game.websites?.[0])?.url ?? "",
        esrb_rating: typeof esrb === "string" ? {name: esrb} : null,
        genres: game.genres?.filter(genre => typeof genre?.name === "string") ?? [],
        publishers: game.involved_companies?.flatMap(entry => entry?.publisher && typeof entry.company?.name === "string" ? [entry.company] : []) ?? [],
        platforms: game.platforms?.filter(platform => typeof platform?.name === "string").map(({id, name}) => ({platform: {id, name: PLATFORMS[name] ?? name}})) ?? [],
        short_screenshots: (game.screenshots ?? []).slice(0, 12).flatMap(shot => {
            const uri = image(shot?.image_id, "screenshot_big");
            return uri ? [{id: shot.id, image: uri}] : [];
        }),
    };
}

export async function searchIgdbGames(query: string, signal?: AbortSignal) {
    const text = query.trim().slice(0, 100).replace(/[\u0000-\u001f\u007f]/g, " ");
    if (!text) return {results: []};
    const start = revision;
    const result = await searches(start + ":" + text, signal, async shared => {
        const rows = await postGames(`search ${JSON.stringify(text)}; fields ${GAMES_FIELDS}; limit 20;`, shared);
        return {results: rows.filter(game => typeof game.name === "string" && game.name.trim()).map(toResult)};
    });
    if (start !== revision) throw new Error("igdbCancelled");
    recent = {items: result.results, expires: Date.now() + 60000};
    return result;
}

export async function getIgdbGame(id: string, signal?: AbortSignal) {
    if (!catalogId(id, true)) return null;
    signal?.throwIfAborted();
    const cached = recent && recent.expires > Date.now() && recent.items.find(game => game.id === id);
    if (cached) return cached;
    const igdbId = id.slice(5);
    return games(revision + ":" + id, signal, async shared => {
        const [game] = await postGames(`fields ${GAMES_FIELDS}; where id = ${igdbId}; limit 1;`, shared);
        return game && String(game.id) === igdbId && typeof game.name === "string" && game.name.trim() ? toResult(game) : null;
    }, Boolean);
}

export async function getIgdbSimilarGames(id: string, signal: AbortSignal) {
    if (!catalogId(id, true)) throw new Error("catalogRestricted");
    const numeric = id.slice(5);
    return similarRequests(revision + ":" + id, signal, async shared => {
        const [game] = await postGames(`fields id,themes.name,age_ratings.rating_category.rating,${SIMILAR_FIELDS}; where id = ${numeric}; limit 1;`, shared);
        if (!game || String(game.id) !== numeric) throw new Error("catalogNotFound");
        const rows = game.similar_games ?? [];
        if (!Array.isArray(rows)) throw new Error("igdbSearch");
        return {results: validGames(rows).filter(row => typeof row.name === "string" && row.name.trim()).map(toResult)};
    });
}

export async function getIgdbSeries(id: string, signal?: AbortSignal) {
    if (!catalogId(id, true)) return [];
    return seriesRequests(revision + ":" + id, signal, shared => readSeries(id.slice(5), shared));
}

async function readSeries(igdbId: string, signal: AbortSignal) {
    const fields = ["franchises", "collections"].flatMap(group => SERIES_FIELDS.map(field => `${group}.games.${field}`));
    const [game] = await postGames(`fields ${fields.join(",")}; where id = ${igdbId}; limit 1;`, signal);
    if (!game || String(game.id) !== igdbId) throw new Error("igdbSearch");
    const series = new Map<number, IgdbGame>();
    for (const group of [...(game?.franchises ?? []), ...(game?.collections ?? [])]) {
        if (!Array.isArray(group?.games)) continue;
        for (const entry of group.games) if (allowedContent(entry) && Number.isSafeInteger(entry.id)
            && entry.id !== Number(igdbId) && typeof entry.name === "string" && entry.name.trim()) series.set(entry.id, entry);
    }
    return [...series.values()].map(entry => ({
        id: entry.id,
        name: entry.name,
        released: releaseDate(entry.first_release_date),
        background_image: image(entry.cover?.image_id, "cover_big") ?? "",
    }));
}

export async function getIgdbProfile(id: string, signal: AbortSignal) {
    if (!catalogId(id, true)) throw new Error("catalogRestricted");
    const numeric = id.slice(5);
    return profiles(revision + ":" + id, signal, async shared => {
        const body = `query games "profile" {
            fields id,name,first_release_date,themes.name,age_ratings.rating_category.rating,game_modes.name,player_perspectives.name,
                game_engines.name,game_type.type,involved_companies.developer,involved_companies.company.name,
                websites.type.type,websites.url;
            where id = ${numeric}; limit 1;
        };
        query game_time_to_beats "duration" {
            fields game_id,hastily,normally,completely;
            where game_id = ${numeric}; limit 1;
        };`;
        const rows = await post("multiquery", body, shared);
        const details = rows.find(row => row?.name === "profile")?.result;
        if (!Array.isArray(details)) throw new Error("igdbSearch");
        if (!details.length) throw new Error("catalogNotFound");
        const game = details[0];
        if (String(game?.id) !== numeric) throw new Error("igdbSearch");
        if (!allowedContent(game)) throw new Error("catalogRestricted");
        const durations = rows.find(row => row?.name === "duration")?.result;
        const time = Array.isArray(durations) ? durations.find(row => String(row?.game_id) === numeric) : null;
        const companies = Array.isArray(game.involved_companies) ? game.involved_companies : [];
        const websites = Array.isArray(game.websites) ? game.websites : [];
        return additionalInfo({
            name: game.name, released: releaseDate(game.first_release_date),
            developers: companies.flatMap((entry: any) => entry?.developer ? [entry.company] : []),
            website: websites.find((site: any) => site?.type?.type === "Official" || site?.category === 1)?.url,
        }, {
            profile: {modes: game.game_modes, perspectives: game.player_perspectives, themes: game.themes,
                type: game.game_type?.type, engines: game.game_engines},
            time_to_beat: time ? {main_seconds: time.hastily, main_extra_seconds: time.normally,
                completionist_seconds: time.completely} : null,
            unavailable: !Array.isArray(durations) || (durations.length && !time) ? ["time-to-beat"] : [],
        });
    }, info => !info.partial);
}
