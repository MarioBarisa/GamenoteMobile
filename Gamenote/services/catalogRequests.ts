export class CatalogUnavailable extends Error {
    constructor(readonly retryAfter: number) {
        super("catalogSearch");
    }
}

export function catalogBackoff() {
    let until = 0;
    return (response?: Response) => {
        if (response) {
            const header = response.headers.get("Retry-After");
            const fallback = response.headers.get("X-Gamenote-Fallback") === "1";
            if (!fallback && ![429, 503, 504].includes(response.status) && (response.ok || !header)) return;
            const seconds = header && /^\d+$/.test(header) ? Number(header) : (Date.parse(header ?? "") - Date.now()) / 1000;
            const delay = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 1;
            until = Math.max(until, Date.now() + delay * 1000);
        }
        if (until > Date.now()) throw new CatalogUnavailable(Math.ceil((until - Date.now()) / 1000));
    };
}

type Entry<T> = {controller: AbortController; result: Promise<T>; readers: number; expires: number};

export function catalogRequests<T>(ttl = 15000) {
    const entries = new Map<string, Entry<T>>();
    function remember(key: string, value: T) {
        const entry = entries.get(key);
        if (entry?.expires === Infinity) return;
        entries.set(key, {controller: new AbortController(), result: Promise.resolve(value), readers: 0, expires: Date.now() + ttl});
        prune();
    }
    function prune() {
        for (const [id, item] of entries) {
            if (item.expires !== Infinity && (item.expires <= Date.now() || entries.size > 24)) entries.delete(id);
        }
    }
    async function read(key: string, signal: AbortSignal | undefined, load: (signal: AbortSignal) => Promise<T>,
                  cacheable?: (value: T) => boolean) {
        signal?.throwIfAborted();
        let entry = entries.get(key);
        if (!entry || entry.expires <= Date.now()) {
            const controller = new AbortController();
            const current = {controller, result: load(controller.signal), readers: 0, expires: Infinity};
            entries.set(key, current);
            entry = current;
            void current.result.then(value => {
                if (entries.get(key) !== current) return;
                current.expires = cacheable && !cacheable(value) ? 0 : Date.now() + ttl;
                prune();
            }, () => {
                if (entries.get(key) === current) entries.delete(key);
            });
        }
        entry.readers++;
        let cancel: (() => void) | undefined;
        try {
            if (!signal) return await entry.result;
            const aborted = new Promise<never>((_, reject) => {
                cancel = () => reject(signal.reason ?? new Error("aborted"));
                signal.addEventListener("abort", cancel, {once: true});
            });
            return await Promise.race([entry.result, aborted]);
        } finally {
            if (cancel) signal?.removeEventListener("abort", cancel);
            entry.readers--;
            if (!entry.readers && entry.expires === Infinity && entries.get(key) === entry) {
                entries.delete(key);
                entry.controller.abort();
            }
        }
    }
    return Object.assign(read, {remember});
}
