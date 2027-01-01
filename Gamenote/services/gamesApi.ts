import {GAMENOTE_API_KEY} from "@/constants/env";
import {achievementCount, allowedContent, catalogId, catalogItem, screenshots, seriesItems, additionalInfo, type AdditionalInfo} from "@/utils/catalog";
import {catalogBackoff, catalogRequests} from "@/services/catalogRequests";

const BASE_URL = "https://api.gamenote.eu/api/games";
const INCLUDE = "?include=profile,time-to-beat";
const backoff = catalogBackoff();

class InvalidOverview extends Error {}

async function request(path: string, signal: AbortSignal) {
    backoff();
    const response = await fetch(BASE_URL + path, {signal, headers: {Authorization: "Bearer " + GAMENOTE_API_KEY}});
    backoff(response);
    if (response.status === 502) throw new InvalidOverview("catalogDetails");
    if (response.status === 404) throw new Error("catalogNotFound");
    if (response.status !== 200) throw new Error("catalogSearch");
    return response.json();
}

async function list(path: string, signal: AbortSignal) {
    const data = await request(path, signal);
    if (!Array.isArray(data?.results)) throw new Error("catalogSearch");
    return {...data, results: data.results.map((item: unknown) => catalogItem(item)).filter(Boolean)};
}

const lists = catalogRequests<Awaited<ReturnType<typeof list>>>();
export function searchGames(query: string, page = 1, signal?: AbortSignal) {
    const path = `?search=${encodeURIComponent(query.trim())}&page=${page}&page_size=20`;
    return lists(path, signal, shared => list(path, shared));
}

export async function getSimilarGames(id: string, signal: AbortSignal) {
    if (!catalogId(id)) throw new Error("catalogRestricted");
    const path = "/" + id + "/similar";
    return lists(path, signal, shared => list(path, shared));
}

function checkedGame(raw: any, id: string) {
    if (raw && (!allowedContent(raw) || !allowedContent(raw.display?.profile ?? {}))) throw new Error("catalogRestricted");
    const game = catalogItem(raw);
    if (!game || String(game.id) !== id) throw new Error("catalogDetails");
    return game;
}

const details = catalogRequests<ReturnType<typeof checkedGame>>();
export async function getGameDetails(id: string, signal?: AbortSignal, reportFailure = false) {
    if (!catalogId(id)) return null;
    try {
        return await details(id, signal, async shared => checkedGame(await request("/" + id, shared), id));
    } catch (error) {
        if (reportFailure) throw error;
        return null;
    }
}

async function readOverview(id: string, path: string, expanded: boolean, signal: AbortSignal) {
    const data = await request(path, signal).catch(async error => {
        if (!(error instanceof InvalidOverview)) throw error;
        // Neispravna galerija može sakriti valjanu igru.
        const game = checkedGame(await request("/" + id + (expanded ? INCLUDE : ""), signal), id);
        const shots = await request("/" + id + "/screenshots", signal).catch(() => null);
        signal.throwIfAborted();
        return {game, display: game.display, screenshots: shots ?? {results: []}, incomplete: true};
    });
    const game = checkedGame(data?.game, id);
    if (!Array.isArray(data.screenshots?.results)) throw new Error("catalogDetails");
    const info = expanded ? additionalInfo(game, data.display) : undefined;
    const shots = screenshots(data.screenshots.results);
    signal.throwIfAborted();
    if (info && !info.partial) profiles.remember("/" + id + INCLUDE, info);
    if (expanded && !data.incomplete) overviews.remember("/" + id + "/overview", {game, shots, info: undefined, incomplete: false});
    return {game, shots, info, incomplete: !!data.incomplete};
}

type Overview = {game: ReturnType<typeof checkedGame>; shots: ReturnType<typeof screenshots>; info?: AdditionalInfo; incomplete: boolean};
const overviews = catalogRequests<Overview>();
const profiles = catalogRequests<AdditionalInfo>(120000);

export async function getGameOverview(id: string, signal?: AbortSignal, expanded = false) {
    if (!catalogId(id)) throw new Error("catalogRestricted");
    const path = "/" + id + "/overview" + (expanded ? INCLUDE : "");
    return overviews(path, signal, shared => readOverview(id, path, expanded, shared), value => !value.incomplete && !value.info?.partial);
}

export async function getGameProfile(id: string, signal: AbortSignal) {
    if (!catalogId(id)) throw new Error("catalogRestricted");
    const path = "/" + id + INCLUDE;
    return profiles(path, signal, async shared => {
        const game = checkedGame(await request(path, shared), id);
        return additionalInfo(game, game.display);
    }, info => !info.partial);
}

const series = catalogRequests<NonNullable<ReturnType<typeof seriesItems>>>();
export async function getGameSeries(id: string, signal?: AbortSignal) {
    if (!catalogId(id)) return {results: []};
    try {
        const results = await series(id, signal, async shared => {
            const items = seriesItems((await request("/" + id + "/game-series", shared))?.results);
            if (!items) throw new Error("catalogDetails");
            return items;
        });
        return {results};
    } catch {
        return {results: []};
    }
}

export async function getGameAchievements(id: string) {
    const game = await getGameDetails(id);
    return {count: achievementCount(game) ?? 0, results: game?.parent_achievements ?? []};
}

async function homeGames(path: string) {
    try {
        return (await lists(path, undefined, shared => list(path, shared))).results;
    } catch {
        return [];
    }
}

export function getPopularGames() {
    const today = new Date();
    const lastYear = new Date(today);
    lastYear.setFullYear(today.getFullYear() - 1);
    return homeGames(`?dates=${lastYear.toISOString().slice(0, 10)},${today.toISOString().slice(0, 10)}&metacritic=75,100&ordering=-metacritic&page_size=10`);
}

export function getRecentGames() {
    return homeGames("?ordering=-released&page_size=10");
}

export function getThisYearGames() {
    const today = new Date();
    return homeGames(`?dates=${today.getFullYear()}-01-01,${today.toISOString().slice(0, 10)}&ordering=-added&page_size=10`);
}
