import {Share} from "react-native";
import {getDocumentAsync} from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import {openDatabaseAsync} from "expo-sqlite";
import {readBackup} from "@/services/localDatabase";
import {createLocalBackup, getLocalState, localUuid, restoreLocalBackup} from "@/services/localData";

const maxSize = 2 * 1024 ** 3;

async function checkSpace(size: number) {
    if (await FileSystem.getFreeDiskStorageAsync() < size * 2 + 1024 * 1024) throw new Error("space");
}

async function cleanup(uri: string) {
    try {
        await FileSystem.deleteAsync(uri, {idempotent: true});
    } catch {
        console.warn("backupCleanup");
    }
}

export async function exportBackup() {
    if (!FileSystem.cacheDirectory) throw new Error("localStorage");
    await checkSpace(getLocalState().size);
    const directory = FileSystem.cacheDirectory + localUuid() + "/";
    const copy = directory + `Gamenote-${new Date().toISOString().slice(0, 10)}.db`;
    await FileSystem.makeDirectoryAsync(directory);
    try {
        await createLocalBackup(decodeURIComponent(new URL(copy).pathname));
        const info = await FileSystem.getInfoAsync(copy);
        if (!info.exists || !info.size || info.size > maxSize) throw new Error("localBackup");
        await Share.share({url: copy});
    } finally {
        await cleanup(directory);
    }
}

export async function importBackup(confirm: (name: string, count: number) => Promise<boolean>, afterCommit?: () => Promise<void>) {
    const result = await getDocumentAsync({type: "*/*", copyToCacheDirectory: true});
    if (result.canceled) return false;
    const {uri, size, name} = result.assets[0];
    const index = uri.lastIndexOf("/");
    try {
        if (!size || size > maxSize) throw new Error("localBackup");
        await checkSpace(size + getLocalState().size);
        const db = await openDatabaseAsync(uri.slice(index + 1), {useNewConnection: true}, uri.slice(0, index));
        try {
            const document = await readBackup(db);
            if (!await confirm(name, document.games.length)) return false;
            await restoreLocalBackup(document, db, afterCommit);
            return true;
        } finally {
            await db.closeAsync().catch(() => console.warn("backupClose"));
        }
    } finally {
        await cleanup(uri);
    }
}
