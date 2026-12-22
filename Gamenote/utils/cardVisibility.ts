export function createCardVisibility() {
    const visible = new Set<string>();
    const listeners = new Map<string, Set<() => void>>();

    function subscribe(key: string, listener: () => void) {
        const subscribers = listeners.get(key) ?? new Set();
        subscribers.add(listener);
        listeners.set(key, subscribers);
        return () => {
            subscribers.delete(listener);
            if (!subscribers.size) listeners.delete(key);
        };
    }

    function update(items: {key: string}[]) {
        const next = new Set(items.map(item => item.key));
        for (const key of visible) {
            if (next.has(key)) continue;
            visible.delete(key);
            listeners.get(key)?.forEach(listener => listener());
        }
        for (const key of next) {
            if (visible.has(key)) continue;
            visible.add(key);
            listeners.get(key)?.forEach(listener => listener());
        }
    }

    return {subscribe, update, isVisible: (key: string) => visible.has(key)};
}

export type CardVisibility = ReturnType<typeof createCardVisibility>;
