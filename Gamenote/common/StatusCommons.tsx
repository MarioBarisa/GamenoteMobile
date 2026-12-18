export const STATUS_CONFIG = {
    playing: {label: "Playing", bg: '#0A84FF', text: '#FFFFFF'},
    paused: {label: "Paused", bg: '#FF9F0A', text: '#FFFFFF'},
    completed: {label: "Completed", bg: '#30D158', text: '#FFFFFF'},
    dropped: {label: "Dropped", bg: '#FF453A', text: '#FFFFFF'},
    backlog: {label: "Backlog", bg: '#b364da', text: '#FFFFFF'},
    wishlist: {label: "Wishlist", bg: '#00ddf1', text: '#FFFFFF'},
}

export const STATUS_PLATFORM: Record<string, { label: string; text: string }> = {
    PlayStation: {label: "PlayStation", text: '#2760f4'},
    'PlayStation 5': {label: "PlayStation 5", text: '#2760f4'},
    'PlayStation 4': {label: "PlayStation 4", text: '#2760f4'},
    Xbox: {label: "Xbox", text: '#27f427'},
    'Xbox Series X/S': {label: "Xbox Series X/S", text: '#27f427'},
    'Xbox One': {label: "Xbox One", text: '#27f427'},
    Nintendo: {label: "Nintendo", text: '#eb0e30'},
    'Nintendo Switch': {label: "Nintendo Switch", text: '#eb0e30'},
    'Nintendo Switch 2': {label: "Nintendo Switch 2", text: '#eb0e30'},
    PC: {label: "PC", text: '#0df9e1'},
    iOS: {label: "iOS", text: '#FFFFFF'},
    Android: {label: "Android", text: '#FFFFFF'},
    Other: {label: "Other", text: '#a3a3a3'},
}

export const GAME_STATUSES = [
    'playing',
    'paused',
    'completed',
    'dropped',
    'backlog',
    'wishlist',
] as const

export type GameStatus = typeof GAME_STATUSES[number]
export type DateOrigin = "saved" | "automatic" | "manual" | "empty";
export type GameDateState = {
    start_date?: string;
    end_date?: string;
    startOrigin: DateOrigin;
    endOrigin: DateOrigin;
};

export function localISODate(date = new Date()) {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

export function gameDate(iso: string): Date;
export function gameDate(iso?: undefined): undefined;
export function gameDate(iso?: string) {
    if (!iso) return undefined;
    return new Date(`${iso.slice(0, 10)}T00:00:00`);
}

export function calendarDate(value?: string | null) {
    return value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : undefined;
}

function isWaiting(status?: string) {
    return status === 'wishlist' || status === 'backlog';
}

function isFinished(status?: string) {
    return status === 'dropped' || status === 'completed';
}

export function initialGameDates(game?: {start_date?: string; end_date?: string}): GameDateState {
    return {
        start_date: calendarDate(game?.start_date),
        end_date: calendarDate(game?.end_date),
        startOrigin: game?.start_date ? "saved" : "empty",
        endOrigin: game?.end_date ? "saved" : "empty",
    };
}

export function datesForStatus(
    previous: GameStatus | undefined,
    next: GameStatus,
    current: GameDateState,
    isNew = false,
): GameDateState {
    let start = current.start_date;
    let end = current.end_date;
    let startOrigin = current.startOrigin;
    let endOrigin = current.endOrigin;

    if (isWaiting(next)) {
        if (startOrigin === "automatic") {
            start = undefined;
            startOrigin = "empty";
        }
    } else if (!start && startOrigin !== "manual") {
        const startsNewGame = isNew && !previous && !isWaiting(next);
        const startsWaitingGame = isWaiting(previous) && next === "playing";
        if (startsNewGame || startsWaitingGame) {
            start = localISODate();
            startOrigin = "automatic";
        }
    }

    if (isFinished(next) && !end && endOrigin !== "manual") {
        end = localISODate();
        endOrigin = "automatic";
    }

    return {start_date: start, end_date: end, startOrigin, endOrigin};
}

export function manualGameDate(current: GameDateState, key: "start_date" | "end_date", value?: string): GameDateState {
    return {
        ...current,
        [key]: calendarDate(value),
        [key === "start_date" ? "startOrigin" : "endOrigin"]: "manual",
    };
}

export const endDateForStatus = (status: string, current?: string) =>
    isFinished(status) && !current ? localISODate() : current;

export function startDateForStatus(previous: GameStatus | undefined, next: GameStatus, current?: string) {
    return datesForStatus(previous, next, {
        start_date: calendarDate(current),
        end_date: undefined,
        startOrigin: current ? "saved" : "empty",
        endOrigin: "empty",
    }, !previous).start_date;
}

export function endsBeforeStart(start?: string, end?: string) {
    const first = calendarDate(start);
    const last = calendarDate(end);
    return !!first && !!last && last < first;
}
