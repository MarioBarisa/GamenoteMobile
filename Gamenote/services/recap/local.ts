import type {LocalGame} from "@/services/localData";
import {differentStory, priorities, zagrebDate, type Rank, type Review, type Story, type Pair} from "./model";
import {genres, platforms} from "./names";

function compare(a: string, b: string) {
    return a < b ? -1 : a > b ? 1 : 0;
}

function calendarTime(value?: string) {
    if (!value || !/^\d{4}-\d\d-\d\d([T ]|$)/.test(value)) return "";
    const wall = value.slice(0, 19).replace(" ", "T");
    const iso = wall.length === 10 ? wall + "T00:00:00" : wall;
    const time = Date.parse(iso + "Z");
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value.slice(0, 10)) return "";
    return iso + "." + (value.match(/\.(\d+)/)?.[1] ?? "").slice(0, 6).padEnd(6, "0");
}

function dates(game: LocalGame, year: number) {
    const inSeason = (s: string) => s >= year + "-01-01" && s < year + "-12-15";
    const start = calendarTime(game.start_date);
    const end = calendarTime(game.end_date);
    const created = game.created_at ? Date.parse(game.created_at) : NaN;
    const added = created >= Date.UTC(year - 1, 11, 31, 23) && created < Date.UTC(year, 11, 14, 23);
    const started = inSeason(start);
    const finished = game.status === "completed" && inSeason(end) && end.slice(0, 10) >= start.slice(0, 10);
    return {start, end, created, added, started, finished};
}

export function localAvailability(games: LocalGame[], year: number) {
    return games.some(game => {
        const {added, started, finished} = dates(game, year);
        return added || started || finished;
    });
}

function genreNames(value = "") {
    const names = new Set<string>();
    for (const part of value.split(/[,;|]/)) {
        const raw = part.trim().toLowerCase();
        if (!raw) continue;
        const name = genres.get(raw) ?? raw;
        names.add(["rpg", "fps", "mmo", "jrpg"].includes(name) ? name.toUpperCase()
            : name.replace(/[\p{L}\p{N}]+/gu, word => word[0].toUpperCase() + word.slice(1)));
    }
    return [...names].sort();
}

function entry(game: LocalGame, year: number) {
    const events = dates(game, year);
    const {started, finished, start, end} = events;
    const card = {id: game.db_id, title: game.title, image: game.image_url?.trim() || game.background_image?.trim() || null};
    const platform = game.platform?.trim() || null;
    const achievements = ["achievements_steam", "achievements_xbox", "achievements_gamecentre", "trophies_psn"]
        .includes(game.progress_mode ?? "") && game.progress_value && game.progress_value > 0 ? game.progress_value : null;
    const rating = game.rating && game.rating >= 1 && game.rating <= 5 ? game.rating : null;
    return {...events, game, card, platform, rating, achievements, hours: Math.max(0, game.play_time ?? 0),
        latest: finished ? end : started ? start : "", known: platforms.get(platform?.toLowerCase() ?? ""),
        apiId: /^(?:igdb-)?[1-9]\d*$/.test(game.game_id) ? String(game.game_id) : null, catalogId: game.catalog_id ?? null};
}
type Entry = ReturnType<typeof entry>;

function byId(a: Entry, b: Entry) {
    return compare(a.card.id, b.card.id);
}

function recent(a: Entry, b: Entry) {
    return compare(b.latest, a.latest) || byId(a, b);
}

function favorites(played: Entry[]) {
    let hours = 0, rating = 0, achievements = 0;
    const eligible = played.filter(p => p.rating || p.hours || p.achievements);
    for (const p of eligible) {
        hours = Math.max(hours, p.hours);
        rating = Math.max(rating, p.rating ?? 0);
        achievements = Math.max(achievements, p.achievements ?? 0);
    }
    function wins(p: Entry) {
        return Number(p.rating === rating) + Number(hours > 0 && p.hours === hours) + Number(p.achievements === achievements);
    }
    eligible.sort((a, b) => wins(b) - wins(a) || b.hours - a.hours || (b.rating ?? 0) - (a.rating ?? 0)
        || (b.achievements ?? 0) - (a.achievements ?? 0) || Number(b.finished) - Number(a.finished) || recent(a, b));
    return eligible.slice(0, 3).map(p => ({...p.card, date: p.latest.slice(0, 10), platform: p.platform,
        hours: p.game.play_time ?? null, rating: p.rating, achievements: p.achievements,
        achievementKind: p.achievements ? p.game.progress_mode : null}));
}

function stories(played: Entry[], year: number) {
    const devices = new Map<string, Map<string, Entry>>();
    const candidates: {story: Story; score: number; entry: Entry}[] = [];
    function add(p: Entry, kind: Story["kind"], score = 0, value: number | null = null, detail: string | null = null, date = p.latest.slice(0, 10)) {
        const story = {...p.card, kind, value, detail, date, apiId: p.apiId, catalogId: p.catalogId};
        candidates.push({story, score, entry: p});
    }
    for (const p of played) {
        const {game, started, finished, start, end, known, apiId, catalogId} = p;
        const days = (Date.parse(end.slice(0, 10)) - Date.parse(start.slice(0, 10))) / 86400000;
        if (finished && start && !started) add(p, "oldSave", days, days);
        const score = game.metacriticScore;
        if (p.rating === 5 && score > 0 && score <= 75) add(p, "gem", -score, score);
        if (started && finished && days >= 30) add(p, "journey", days, days);
        if (started && finished && days === 0) add(p, "quick");
        const release = calendarTime(game.releaseDate).slice(0, 10);
        if (release && release <= (year - 10) + "-12-15") add(p, "oldest", -Date.parse(release), null, null, release);
        if (known) {
            for (const key of [apiId && "api:" + apiId, catalogId && "catalog:" + catalogId]) {
                if (!key) continue;
                const matches = devices.get(key) ?? new Map<string, Entry>();
                const same = matches.get(known);
                if (!same || recent(p, same) < 0) matches.set(known, p);
                devices.set(key, matches);
            }
        }
        if ((game.progress_mode === "achievements_steam" || game.progress_mode === "trophies_psn")
            && game.progress_total && game.progress_total > 0 && game.progress_value === game.progress_total) {
            add(p, "unlocked", game.progress_total, game.progress_total, game.progress_mode);
        }
        if (p.hours > 0) add(p, "hours", p.hours, p.hours);
    }
    for (const matches of devices.values()) {
        if (matches.size < 2) continue;
        const [a, b] = [...matches.values()].sort(recent);
        add(a, "devices", 0, null, a.known + " · " + b.known);
    }
    candidates.sort((a, b) => priorities.indexOf(a.story.kind) - priorities.indexOf(b.story.kind)
        || b.score - a.score || recent(a.entry, b.entry) || compare(a.story.detail ?? "", b.story.detail ?? ""));
    const result: Story[] = [];
    let secondFound = false;
    for (const {story} of candidates) {
        const firstOfKind = result.at(-1)?.kind !== story.kind;
        const alternative = !secondFound && result.length && differentStory(result[0], story)
            && (firstOfKind || !["journey", "oldest", "hours"].includes(story.kind));
        if (alternative) secondFound = true;
        if (firstOfKind || alternative) result.push(story);
    }
    return result;
}

function count(map: Map<string, Rank>, name: string, hours = 0) {
    const key = name.toLowerCase();
    const row = map.get(key) ?? {name, count: 0, hours: 0};
    if (name < row.name) row.name = name;
    row.count++;
    row.hours += hours;
    map.set(key, row);
}

function ranked(map: Map<string, Rank>) {
    return [...map.values()].sort((a, b) => b.count - a.count || compare(a.name, b.name));
}

function activity(played: Entry[]) {
    const months = Array.from({length: 12}, (_, i) => ({month: i + 1, started: 0, finished: 0, active: 0}));
    const platformRanks = new Map<string, Rank>();
    const genreRanks = new Map<string, Rank>();
    const pairs = new Map<string, Pair & {count: number}>();
    const halves = [new Map<string, Rank>(), new Map<string, Rank>()];
    const totals = [0, 0];
    for (const p of played) {
        const start = p.started ? Number(p.start.slice(5, 7)) : 0;
        const end = p.finished ? Number(p.end.slice(5, 7)) : 0;
        if (start) months[start - 1].started++;
        if (end) months[end - 1].finished++;
        const periods = new Set<number>();
        for (const month of new Set([start, end])) {
            if (!month) continue;
            months[month - 1].active++;
            periods.add(month < 7 ? 0 : 1);
        }
        if (p.platform) count(platformRanks, p.known ?? p.platform, p.hours);
        const names = genreNames(p.game.genre ?? "");
        if (!names.length) continue;
        for (const half of periods) totals[half]++;
        for (const [i, first] of names.entries()) {
            count(genreRanks, first, p.hours);
            for (const half of periods) count(halves[half], first);
            for (const second of names.slice(i + 1)) {
                const key = first + "|" + second;
                const pair = pairs.get(key) ?? {first, second, count: 0};
                pair.count++;
                pairs.set(key, pair);
            }
        }
    }
    const [first, second] = halves.map(half => ranked(half)[0]?.name);
    const tasteShift = totals.every(n => n >= 3) && first !== second ? {first, second} : null;
    const blend = [...pairs.values()].sort((a, b) => b.count - a.count || compare(a.first, b.first) || compare(a.second, b.second))[0] ?? null;
    const busiest = [...months].sort((a, b) => b.active - a.active)[0];
    return {months, topMonth: busiest.active ? busiest.month : null, tasteShift, tasteProfile: {genreCount: genreRanks.size, blend},
        platforms: ranked(platformRanks), genres: ranked(genreRanks).slice(0, 5)};
}

export function localRecap(games: LocalGame[], year: number): Review | null {
    const relevant = games.map(g => entry(g, year)).filter(p => p.added || p.started || p.finished);
    if (!relevant.length) return null;
    const played = relevant.filter(p => p.started || p.finished);
    const added = relevant.filter(p => p.added).sort((a, b) => a.created - b.created || byId(a, b));
    const started = played.filter(p => p.started).sort((a, b) => compare(a.start, b.start) || byId(a, b));
    const finished = played.filter(p => p.finished).sort((a, b) => compare(a.end, b.end) || byId(a, b));
    const first = started[0] ?? added[0];
    const last = [...finished].sort(recent)[0];
    const ending = (p: Entry) => ({...p.card, date: p.end.slice(0, 10), platform: p.platform});
    return {
        version: 1, year, available: true, rangeStart: year + "-01-01", rangeEndExclusive: year + "-12-15",
        opensAt: year + "-12-14T23:00:00Z", expiresAt: (year + 1) + "-01-01T23:00:00Z",
        totals: {games: relevant.length, added: added.length, started: started.length, finished: finished.length,
            finishedStarted: finished.filter(p => p.started).length, hours: played.reduce((sum, p) => sum + p.hours, 0)},
        first: first ? {...first.card, kind: first.started ? "started" : "added",
            date: first.started ? first.start.slice(0, 10) : zagrebDate(new Date(first.created))} : null,
        firstFinished: finished.length ? ending(finished[0]) : null,
        finale: last ? {...ending(last), hours: last.game.play_time ?? null} : null,
        ...activity(played), favorites: favorites(played), surprises: stories(played, year),
    };
}
