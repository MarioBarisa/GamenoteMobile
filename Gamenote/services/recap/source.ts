import type {LocalGame} from "@/services/localData";
import {localAvailability, localRecap} from "./local";
import {createRecapPreview} from "./preview";
import type {Review} from "./model";

export type Source = {
    year: number;
    preview: boolean;
    owner: string;
    localGames?: LocalGame[];
};
type Mode = "availability" | "full";
type Rpc = (name: "get_gamenote_recap", args: {p_mode: Mode}) => {
    abortSignal: (signal: AbortSignal) => PromiseLike<{data: unknown; error: unknown}>;
};

export function editionKey(source: Source) {
    return ["gamenote.recap", source.preview ? "preview" : "live", source.localGames ? "local" : "cloud",
        source.owner, source.year].join(".");
}

export async function fetchRecap(source: Source, mode: Mode, rpc: Rpc, signal: AbortSignal) {
    signal.throwIfAborted();
    const {preview, year, localGames} = source;
    if (preview) return mode === "full" ? createRecapPreview(year) : true;
    if (localGames) return mode === "full" ? localRecap(localGames, year) : localAvailability(localGames, year);

    const {data, error} = await rpc("get_gamenote_recap", {p_mode: mode}).abortSignal(signal);
    signal.throwIfAborted();
    if (error) throw error;
    const review = data as Review;
    if (review?.version !== 1 || review.year !== year || !review.available) return null;
    if (mode === "availability") return true;
    if (!review.totals || !Array.isArray(review.months) || !Array.isArray(review.platforms)
        || !Array.isArray(review.favorites) || !Array.isArray(review.genres) || !Array.isArray(review.surprises)
        || !Number.isFinite(Date.parse(review.rangeEndExclusive))) throw new Error("recap.failed");
    if (!review.tasteProfile) return {...review, tasteProfile: {genreCount: 0, blend: null}};
    return review;
}
