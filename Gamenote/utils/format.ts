import {gameDate} from "@/common/StatusCommons";

function locale(language: string) {
    return language.toLowerCase().startsWith("hr") ? "hr-HR" : "en-GB";
}

export function formatHours(value: number | undefined, language: string) {
    return new Intl.NumberFormat(locale(language), {maximumFractionDigits: 2}).format(value ?? 0);
}

export function formatPlaytime(value: number | undefined, language: string) {
    return `${formatHours(value, language)} h`;
}

export function formatCalendarDate(value: string | undefined, language: string) {
    if (!value) return "";
    const date = gameDate(value);
    return date ? date.toLocaleDateString(locale(language)) : "";
}

export function formatTimestamp(value: string | undefined, language: string) {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(locale(language));
}
