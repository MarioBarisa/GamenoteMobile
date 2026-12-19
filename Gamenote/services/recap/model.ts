export type Edition = {
    version: 1;
    year: number;
    available: boolean;
    preview?: boolean;
    rangeStart: string;
    rangeEndExclusive: string;
    opensAt?: string;
    expiresAt?: string;
};
export type Milestone = {
    id: string;
    title: string;
    image: string | null;
    date: string;
    platform?: string | null;
};
export type Favorite = Milestone & {
    rating?: number | null;
    hours?: number | null;
    achievements?: number | null;
    achievementKind?: string | null;
};
export const priorities = ["oldSave", "gem", "journey", "quick", "oldest", "devices", "unlocked", "hours"] as const;
export type Story = Milestone & {
    kind: typeof priorities[number];
    value?: number | null;
    detail?: string | null;
    apiId?: string | null;
    catalogId?: string | null;
};
export type Activity = {month: number; active: number; started: number; finished: number};
export type Rank = {name: string; count: number; hours: number};
export type Pair = {first: string; second: string};
export type Review = Edition & {
    totals: {games: number; added: number; started: number; finished: number; finishedStarted: number; hours: number};
    first: (Milestone & {kind: "started" | "added"}) | null;
    firstFinished: Milestone | null;
    months: Activity[];
    topMonth: number | null;
    genres: Rank[];
    platforms: Rank[];
    tasteProfile: {genreCount: number; blend: (Pair & {count: number}) | null};
    tasteShift: Pair | null;
    favorites: Favorite[];
    finale: Favorite | null;
    surprises: Story[];
};

const zagreb = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Zagreb", year: "numeric", month: "2-digit", day: "2-digit",
});

export function zagrebDate(date: Date) {
    const parts = Object.fromEntries(zagreb.formatToParts(date).map(({type, value}) => [type, value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
}

export function recapPeriod(now = new Date(), allowPreview = false) {
    const [year, month, day] = zagrebDate(now).split("-").map(Number);
    if (month === 1 && day === 1) return {year: year - 1, preview: false};
    if (month === 12 && day >= 15) return {year, preview: false};
    return {year: allowPreview ? year : null, preview: allowPreview};
}

export function differentStory(a: Story, b: Story) {
    return a.kind !== b.kind && a.id !== b.id && (!a.apiId || a.apiId !== b.apiId)
        && (!a.catalogId || a.catalogId !== b.catalogId);
}

export function recapSurprises(candidates: Story[]) {
    const stories: Story[] = [];
    for (const candidate of candidates) {
        if (stories.every(other => differentStory(candidate, other))) stories.push(candidate);
        if (stories.length === 2) break;
    }
    return stories;
}

export function chapters(review: Review) {
    const pages = ["hero"];
    if (review.first || review.firstFinished) pages.push("start");
    pages.push("numbers");
    if (review.months.some(m => m.month === review.topMonth)) pages.push("months");
    if (review.tasteProfile.blend || review.tasteProfile.genreCount > 1 || review.tasteShift) pages.push("taste");
    if (review.surprises.length) pages.push("surprises");
    if (review.favorites.length || review.finale) pages.push(review.favorites.length ? "favorite" : "finale");
    pages.push("collectible");
    return pages;
}
