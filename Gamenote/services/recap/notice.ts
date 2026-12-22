import AsyncStorage from "@react-native-async-storage/async-storage";

const completed = new Set<string>();

export async function recapCompleted(edition: string) {
    const saved = await AsyncStorage.getItem(edition + ".completed").catch(() => null);
    return saved === "1" || completed.has(edition);
}

export function markRecapCompleted(edition: string) {
    if (completed.has(edition)) return;
    completed.add(edition);
    void AsyncStorage.setItem(edition + ".completed", "1").catch(() => {});
}

export async function clearCloudRecap(owner: string) {
    const live = "gamenote.recap.live.cloud." + owner + ".";
    const preview = "gamenote.recap.preview.cloud." + owner + ".";
    const belongsToAccount = (key: string) => key.startsWith(live) || key.startsWith(preview);
    for (const key of completed) {
        if (belongsToAccount(key)) completed.delete(key);
    }
    const keys = (await AsyncStorage.getAllKeys()).filter(belongsToAccount);
    if (keys.length) await AsyncStorage.multiRemove(keys);
}
