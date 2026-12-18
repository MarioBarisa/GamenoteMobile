import type {Game} from "@/common/Game";
import {endsBeforeStart} from "@/common/StatusCommons";
import {PROGRESS_MODE_MAP, validTrackerProgress} from "@/common/ProgressSources";

export type GameFormErrors = Partial<Record<"title" | "platform" | "status" | "playtime" | "progress" | "dates", string>>;

export function validationLabel(label: string, error: string | undefined, translate: (key: string) => string) {
    return error ? `${label}, ${translate(error)}` : label;
}

export function sameIds(left: string[], right: string[]) {
    return left.length === right.length && left.every(id => right.includes(id));
}

export function sameValue(left: unknown, right: unknown): boolean {
    if (Object.is(left, right)) return true;
    if (typeof left !== typeof right || left === null || right === null) return false;
    if (Array.isArray(left) || Array.isArray(right)) {
        if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
        return left.every((item, index) => sameValue(item, right[index]));
    }
    if (typeof left === "object") {
        const first = left as Record<string, unknown>;
        const second = right as Record<string, unknown>;
        const keys = Object.keys(first).filter(key => first[key] !== undefined);
        const otherKeys = Object.keys(second).filter(key => second[key] !== undefined);
        return keys.length === otherKeys.length && keys.every(key => Object.hasOwn(second, key) && sameValue(first[key], second[key]));
    }
    return false;
}

export function numericInputValue(value: string, integer = false) {
    const normalized = value.trim().replace(",", ".");
    if (!normalized || (integer ? !/^\d+$/.test(normalized) : !/^\d+(?:\.\d+)?$/.test(normalized))) return undefined;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export function validateGameForm(form: Partial<Game>, options: {manual: boolean; platformRequired: boolean; local: boolean}): GameFormErrors {
    const errors: GameFormErrors = {};
    if (options.manual && !form.title?.trim()) errors.title = "addGame.requiredField";
    if (options.platformRequired && !form.platform) errors.platform = "addGame.requiredField";
    if (!form.status) errors.status = "addGame.requiredField";
    if (form.play_time !== undefined && (!Number.isFinite(form.play_time) || form.play_time < 0)) {
        errors.playtime = "editGame.playtimeError";
    }
    if (form.progress_mode?.startsWith("local_") && !validTrackerProgress(form.progress_value, form.progress_total)) {
        errors.progress = "screens.localMode.trackerProgressError";
    } else if (form.progress_mode && form.progress_total === undefined) {
        errors.progress = "editGame.achievementsError";
    } else if (form.progress_value !== undefined && form.progress_total !== undefined
        && (!Number.isInteger(form.progress_value) || !Number.isInteger(form.progress_total)
            || form.progress_value < 0 || form.progress_total <= 0 || form.progress_value > form.progress_total)) {
        errors.progress = "editGame.achievementsError";
    } else if (form.progress_mode && !form.progress_mode.startsWith("local_")
        && !PROGRESS_MODE_MAP[form.progress_mode as keyof typeof PROGRESS_MODE_MAP]) {
        errors.progress = "editGame.achievementsError";
    }
    if (endsBeforeStart(form.start_date, form.end_date)) errors.dates = "editGame.dateOrderError";
    return errors;
}

export function incrementedValue(current: number | undefined, amount: number, maximum?: number) {
    const next = (current ?? 0) + amount;
    return maximum !== undefined && maximum > 0 ? Math.min(next, maximum) : next;
}

export function incrementedInput(current: string, amount: number, integer = false, maximum?: number) {
    const value = numericInputValue(current, integer);
    if (current.trim() && value === undefined) return null;
    return incrementedValue(value, amount, maximum);
}

export function quickProgressInput(earned: string, total: string, amount: number | "100%") {
    const totalValue = numericInputValue(total, true);
    const earnedValue = numericInputValue(earned, true);
    if (total.trim() && (totalValue === undefined || totalValue <= 0)) return null;
    if (earned.trim() && earnedValue === undefined) return null;
    if (amount === "100%" && (totalValue === undefined || totalValue <= 0)) return null;
    if (totalValue !== undefined && earnedValue !== undefined && earnedValue > totalValue) return null;
    return amount === "100%" ? totalValue : incrementedValue(earnedValue, amount, totalValue);
}
