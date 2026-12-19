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

export type GameStatus = typeof GAME_STATUSES[number]

export const GAME_STATUSES = [
  'playing',
  'paused',
  'completed',
  'dropped',
  'backlog',
    'wishlist',
] as const

export function localISODate(date = new Date()) {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

export function gameDate(iso?: string | null) {
    if (!iso?.trim()) return undefined;
    // Zanemari vrijeme iz cloud zapisa
    const date = new Date(`${iso.slice(0, 10)}T12:00:00`);
    return localISODate(date) === iso.slice(0, 10) ? date : undefined;
}

export const endDateForStatus = (status: string, current?: string) =>
    (status === 'dropped' || status === 'completed') && !current ? localISODate() : current;

function isWaiting(status?: string) {
    return status === 'wishlist' || status === 'backlog';
}

export function startDateForStatus(previous: GameStatus | undefined, next: string, current?: string) {
    if (current) return current;
    if (isWaiting(previous) && next === 'playing') return localISODate();
    return current;
}

export function endsBeforeStart(start?: string, end?: string) {
    return !!start && !!end && end.slice(0, 10) < start.slice(0, 10);
}

type Timeline = {status?: GameStatus; start_date?: string; end_date?: string};
export type DateOrigin = {automaticStart?: boolean; manualStart?: boolean; manualEnd?: boolean};

export function statusChange(game: Timeline, status: GameStatus, origin: DateOrigin = {}, adding = false) {
    if (game.status === status) return {changes: {}, origin};
    const changes: Timeline = {status};
    const next = {...origin};
    if (isWaiting(status) && origin.automaticStart) {
        changes.start_date = undefined;
        next.automaticStart = false;
    } else if (!game.start_date && !origin.manualStart) {
        const start = adding && !game.status && !isWaiting(status)
            ? localISODate() : startDateForStatus(game.status, status);
        if (start) {
            changes.start_date = start;
            next.automaticStart = true;
        }
    }
    const end = endDateForStatus(status, game.end_date);
    if (!origin.manualEnd && !game.end_date && end) changes.end_date = end;
    return {changes, origin: next};
}
