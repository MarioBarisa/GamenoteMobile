import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

const options = {keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY};
const prefix = "keychain.v1.";
const chunkSize = 400;

// AsyncStorage sadrži samo adresu dijelova.
function parts(key: string, marker: string) {
    const [, , generation, size] = marker.split(".");
    const count = Number(size);
    if (!/^[ab]$/.test(generation) || !Number.isSafeInteger(count) || count < 1 || count > 4096) {
        throw new Error("sessionStorage");
    }
    const names = [];
    for (let i = 0; i < count; i++) names.push(key + "." + generation + "." + i);
    return names;
}

async function clearParts(key: string, marker: string | null) {
    if (!marker?.startsWith(prefix)) return;
    for (const name of parts(key, marker)) await SecureStore.deleteItemAsync(name, options);
}

function inactiveMarker(marker: string) {
    const [, , generation, , pending] = marker.split(".");
    if (!pending) return null;
    return prefix + (generation === "a" ? "b." : "a.") + pending;
}

async function clearPending(key: string, active: string | null) {
    const pending = await AsyncStorage.getItem(key + ".pending");
    if (!pending) return;
    // Prekid je moguć i nakon potvrde.
    if (active !== pending && !active?.startsWith(pending + ".")) await clearParts(key, pending);
    await AsyncStorage.removeItem(key + ".pending");
}

async function finishCleanup(key: string, marker?: string | null) {
    try {
        if (marker === undefined) marker = await AsyncStorage.getItem(key);
        await clearPending(key, marker);
        if (!marker?.startsWith(prefix)) return;
        const inactive = inactiveMarker(marker);
        if (!inactive) return;
        await clearParts(key, inactive);
        await AsyncStorage.setItem(key, marker.slice(0, marker.lastIndexOf(".")));
    } catch {
        // Oznaka ostaje za sljedeći pokušaj.
    }
}

async function remove(key: string, marker: string | null) {
    await clearPending(key, marker);
    if (marker?.startsWith(prefix)) {
        await clearParts(key, marker);
        await clearParts(key, inactiveMarker(marker));
    }
    await AsyncStorage.removeItem(key);
}

async function write(key: string, value: string, previous: string | null) {
    const chunks: string[] = [];
    let chunk = "";
    for (const character of value) {
        chunk += character;
        if (chunk.length >= chunkSize) {
            chunks.push(chunk);
            chunk = "";
        }
    }
    if (chunk || !chunks.length) chunks.push(chunk);
    const generation = previous?.startsWith(prefix + "a.") ? "b" : "a";
    const marker = prefix + generation + "." + chunks.length;
    const names = parts(key, marker);
    let next = marker;
    await clearPending(key, previous);
    if (previous?.startsWith(prefix)) {
        // Očisti generaciju prije ponovne uporabe.
        await clearParts(key, inactiveMarker(previous));
        next += "." + parts(key, previous).length;
    }
    // Zabilježi dijelove prije prvog upisa.
    await AsyncStorage.setItem(key + ".pending", marker);
    try {
        for (const [i, name] of names.entries()) await SecureStore.setItemAsync(name, chunks[i], options);
        // Prebaci tek nakon potpunog zapisa.
        await AsyncStorage.setItem(key, next);
    } catch (error) {
        await finishCleanup(key);
        throw error;
    }
    await finishCleanup(key, next);
}

let queue = Promise.resolve();
function schedule<T>(operation: () => Promise<T>) {
    const result = queue.then(operation);
    queue = result.then(() => {}, () => {});
    return result;
}

const reads = new Map<string, Promise<string | null>>();

function read(key: string) {
    return schedule(async () => {
        const marker = await AsyncStorage.getItem(key);
        if (marker === null) {
            await finishCleanup(key, marker);
            return null;
        }
        if (!marker.startsWith(prefix)) {
            await write(key, marker, marker);
            return marker;
        }
        let value = "";
        for (const name of parts(key, marker)) {
            const chunk = await SecureStore.getItemAsync(name, options);
            if (chunk === null) {
                await remove(key, marker);
                return null;
            }
            value += chunk;
        }
        await finishCleanup(key, marker);
        return value;
    });
}

export const sessionStorage = {
    getItem(key: string) {
        const pending = reads.get(key);
        if (pending) return pending;
        const result = read(key);
        reads.set(key, result);
        const clear = () => {
            if (reads.get(key) === result) reads.delete(key);
        };
        void result.then(clear, clear);
        return result;
    },
    setItem(key: string, value: string) {
        reads.delete(key);
        return schedule(async () => write(key, value, await AsyncStorage.getItem(key)));
    },
    removeItem(key: string) {
        reads.delete(key);
        return schedule(async () => remove(key, await AsyncStorage.getItem(key)));
    },
};
