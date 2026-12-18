import type {ShareSettings} from "../libraryShare";
import type {Review} from "./model";
import widths from "./arial.json";

export function publicRecapLabel(settings: ShareSettings | null) {
    if (settings?.share_scope !== "library" && settings?.share_scope !== "all") return "";
    const username = settings.username?.trim();
    return username && !username.includes("@") ? "@" + username : "";
}

function toRgb([l, a, b]: number[]) {
    const x = (l + .3963377774 * a + .2158037573 * b) ** 3;
    const y = (l - .1055613458 * a - .0638541728 * b) ** 3;
    const z = (l - .0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621*x - 3.3077115913*y + .2309699292*z,
        -1.2684380046*x + 2.6097574011*y - .3413193965*z, -.0041960863*x - .7034186147*y + 1.707614701*z];
    return "#" + rgb.map(c => {
        const value = c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055;
        return Math.round(255 * Math.max(0, Math.min(1, value))).toString(16).padStart(2, "0");
    }).join("");
}

function oklch(l: number, chroma: number, hue: number) {
    return [l, chroma * Math.cos(hue * Math.PI / 180), chroma * Math.sin(hue * Math.PI / 180)];
}

function hslToLab(hue: number, saturation: number, lightness: number) {
    function linear(offset: number) {
        const k = (offset + hue / 30) % 12;
        const c = lightness - saturation * Math.min(lightness, 1-lightness) * Math.max(-1, Math.min(k-3, 9-k, 1));
        return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
    }
    const r = linear(0), g = linear(8), b = linear(4);
    const x = Math.cbrt(.4122214708*r + .5363325363*g + .0514459929*b);
    const y = Math.cbrt(.2119034982*r + .6806995451*g + .1073969566*b);
    const z = Math.cbrt(.0883024619*r + .2817188376*g + .6299787005*b);
    return [.2104542553*x + .793617785*y - .0040720468*z,
        1.9779984951*x - 2.428592205*y + .4505937099*z, .0259040371*x + .7827717662*y - .808675766*z];
}

export function palette(year: number, dark: boolean) {
    const foreground = dark ? oklch(.97807, .029, 256.847) : oklch(.21, .006, 285.885);
    const hue = ((205 + (year - 2026) * 137.508) % 360 + 360) % 360;
    function mix(angle: number, saturation: number, lightness: number, weight: number) {
        const lab = hslToLab(360 + hue + angle, saturation, lightness);
        return toRgb(lab.map((v, i) => v * (1-weight) + foreground[i] * weight));
    }
    const primary = dark ? oklch(.58, .233, 277.117) : oklch(.45, .24, 277.023);
    const info = oklch(.74, .16, 232.661);
    const success = oklch(.76, .177, 163.223);
    const totals = [info, primary, success].map(color => toRgb(color.map((v, i) => .68 * v + .32 * foreground[i])));
    const panel = dark ? toRgb(oklch(.2326, .014, 253.1)) : "#f8f8f8";
    const line = dark ? toRgb(oklch(.2115, .012, 254.09)) : "#eeeeee";
    return {
        dark, panel, line,
        totals: dark ? totals : ["#00669b", "#4234b5", "#00694e"],
        totalTiles: dark ? ["#042335", "#11102b", "#03251d"] : ["#dff2ff", "#ebe8ff", "#dbf6eb"],
        surface: dark ? panel : "#f0f3f8",
        divider: dark ? line : "#d9dfea",
        foil: [mix(-27, 1, dark ? .59 : .32, dark ? .05 : .24), mix(5, 1, dark ? .6 : .4, dark ? .06 : .23),
            mix(49, 1, dark ? .7 : .5, dark ? .08 : .22)],
        ink: [mix(0, 1, .47, .46), mix(-27, .98, .55, .45), mix(24, .97, .60, .42), mix(53, .96, .48, .50)],
        text: toRgb(foreground), base: dark ? toRgb(oklch(.2533, .016, 252.42)) : "#ffffff",
        primary: toRgb(primary), info: toRgb(info), success: toRgb(success),
    };
}

export type Palette = ReturnType<typeof palette>;

const chapterColors: Record<string, [string, string]> = {
    start: ["#50e5da", "#00776f"],
    numbers: ["#78adff", "#245ecd"],
    months: ["#bc95ff", "#7040bd"],
    taste: ["#ff82ba", "#ab2465"],
    surprises: ["#a98cff", "#663ad3"],
    favorite: ["#ffbc50", "#995200"],
    finale: ["#ff9956", "#af490b"],
    collectible: ["#939fff", "#4052cf"],
};

export function chapterAccent(page: string, colors: Palette) {
    return chapterColors[page]?.[colors.dark ? 0 : 1] ?? colors.ink[0];
}

export function fitCardText(value: string, width: number, size: number, maxLines = 1, bold = true) {
    const metrics = widths[bold ? 1 : 0];
    const lines: string[] = [];
    let remaining = value.replace(/\s+/g, " ").trim();
    while (remaining && lines.length < maxLines) {
        let line = "", used = 0, fits = true;
        for (const char of remaining) {
            const letter = char === "đ" ? "d" : char === "Đ" ? "D" : char.normalize("NFD")[0];
            used += (metrics[letter.charCodeAt(0) - 32] ?? 1000) * size / 1000;
            if (used > width) { fits = false; break; }
            if (used + size <= width) line += char;
        }
        if (fits) { lines.push(remaining); break; }
        if (lines.length === maxLines - 1) { lines.push(line.trimEnd() + "…"); break; }
        const space = line.lastIndexOf(" ");
        if (space > line.length / 2) line = line.slice(0, space);
        lines.push(line);
        remaining = remaining.slice(line.length).trim();
    }
    return lines;
}

export function highlight(review: Review) {
    if (review.favorites.length) return {game: review.favorites[0], label: "favoriteGame"};
    if (review.finale) return {game: review.finale, label: "finale"};
    if (review.surprises.length) return {game: review.surprises[0], label: review.surprises[0].kind + "Title"};
    if (review.first) return {game: review.first, label: review.first.kind === "started" ? "firstStarted" : "firstAdded"};
    if (review.firstFinished) return {game: review.firstFinished, label: "firstFinished"};
}

export function platformHours(review: Review) {
    return review.platforms.filter(item => item.hours > 0).sort((a, b) => b.hours - a.hours);
}

export function formatters(lang: string, year: number) {
    const locale = lang.toLowerCase().startsWith("hr") ? "hr-HR" : "en-US";
    const number = new Intl.NumberFormat(locale, {maximumFractionDigits: 2});
    return {
        number: (value: number) => number.format(value),
        date: (value: string, withYear = true) => new Date(value + "T00:00:00Z").toLocaleDateString(locale, {
            day: "numeric", month: "long", year: withYear ? "numeric" : undefined, timeZone: "UTC",
        }),
        month: (month: number, short = false) => new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(locale, {
            month: short ? "short" : "long", timeZone: "UTC",
        }).replace(".", ""),
    };
}
