export type LocalOwner = {revision: number; id: string};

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
