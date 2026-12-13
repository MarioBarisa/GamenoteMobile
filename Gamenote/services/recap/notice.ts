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
