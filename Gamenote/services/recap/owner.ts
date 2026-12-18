export type LocalOwner = {revision: number; id: string};

type OwnerStorage = {
    getItem: (key: string) => Promise<string | null>;
    setItem: (key: string, value: string) => Promise<void>;
};

export function resolveLocalOwner(saved: string | null, revision: number, createId: () => string) {
    if (!revision) {
        if (!saved) return {owner: {revision, id: "local"}, persist: false};
        try {
            const parsed = JSON.parse(saved);
            if (parsed?.revision === 0 && typeof parsed.id === "string" && parsed.id) {
                return {owner: {revision, id: parsed.id as string}, persist: false};
            }
        } catch {
            return {owner: {revision, id: saved}, persist: false};
        }
        return {owner: {revision, id: "local"}, persist: false};
    }
    if (saved) {
        try {
            const parsed = JSON.parse(saved);
            if (parsed?.revision === revision && typeof parsed.id === "string" && parsed.id) {
                return {owner: {revision, id: parsed.id as string}, persist: false};
            }
        } catch {}
    }
    return {owner: {revision, id: createId()}, persist: true};
}

export async function loadDurableLocalOwner(storage: OwnerStorage, key: string, revision: number, createId: () => string) {
    const saved = await storage.getItem(key);
    const resolved = resolveLocalOwner(saved, revision, createId);
    if (resolved.persist) await storage.setItem(key, JSON.stringify(resolved.owner));
    return resolved.owner;
}
