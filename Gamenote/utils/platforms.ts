import {PLATFORM_PROGRESS_MODE, PROGRESS_MODE_MAP, type ProgressModeKey} from "@/common/ProgressSources";

const ALIASES: Record<string, string> = {
    "pc": "PC",
    "pc (microsoft windows)": "PC",
    "microsoft windows": "PC",
    "playstation 5": "PlayStation 5",
    "ps5": "PlayStation 5",
    "playstation 4": "PlayStation 4",
    "ps4": "PlayStation 4",
    "xbox series x/s": "Xbox Series X/S",
    "xbox series s/x": "Xbox Series X/S",
    "xbox one": "Xbox One",
    "nintendo switch": "Nintendo Switch",
    "nintendo switch 2": "Nintendo Switch 2",
    "ios": "iOS",
    "android": "Android",
};

export function canonicalPlatform(name: string) {
    return ALIASES[name.trim().toLowerCase()];
}

export function catalogPlatformNames(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap(entry => {
        if (!entry || typeof entry !== "object") return [];
        const platform = "platform" in entry ? entry.platform : undefined;
        const name = platform && typeof platform === "object" && "name" in platform ? platform.name :
            "name" in entry ? entry.name : undefined;
        return typeof name === "string" && name.trim() ? [name.trim()] : [];
    });
}

export function orderedPlatforms(available: string[], catalogNames: string[]) {
    const supported = catalogNames.map(canonicalPlatform).filter((name): name is string => Boolean(name));
    const uniqueSupported = [...new Set(supported)].filter(name => available.includes(name));
    return [...uniqueSupported, ...available.filter(name => !uniqueSupported.includes(name))];
}

export function progressModeForPlatform(platform: string): ProgressModeKey {
    return Object.hasOwn(PLATFORM_PROGRESS_MODE, platform) ? PLATFORM_PROGRESS_MODE[platform] : "completion_standard";
}

export function progressUnitForMode(mode?: string) {
    if (!mode || mode.startsWith("local_")) return "%";
    return PROGRESS_MODE_MAP[mode as keyof typeof PROGRESS_MODE_MAP]?.defaultUnit ?? "%";
}

export function progressSourceForMode(platform: string | undefined, mode?: string) {
    if (platform) return platform;
    if (!mode || mode.startsWith("local_")) return "";
    return PROGRESS_MODE_MAP[mode as keyof typeof PROGRESS_MODE_MAP]?.badgeSource ?? "";
}
