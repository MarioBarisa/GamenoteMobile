import {Share} from "react-native";
import {getDocumentAsync} from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import {openDatabaseAsync} from "expo-sqlite";
import {readBackup} from "@/services/localDatabase";
import {createLocalBackup, localUuid, restoreLocalBackup} from "@/services/localData";

export async function exportBackup() {
    if (!FileSystem.cacheDirectory) throw new Error("localStorage");
    const directory = FileSystem.cacheDirectory + localUuid() + "/";
    const snapshot = directory + "snapshot.db";
    const copy = directory + `Gamenote-${new Date().toISOString().slice(0, 10)}.db`;
    await FileSystem.makeDirectoryAsync(directory);
    try {
        await createLocalBackup(decodeURIComponent(new URL(snapshot).pathname));
        await FileSystem.copyAsync({from: snapshot, to: copy});
        await Share.share({url: copy});
    } finally {
        await FileSystem.deleteAsync(directory, {idempotent: true});
    }
}

export async function importBackup(confirm: (name: string, count: number) => Promise<boolean>) {
    const result = await getDocumentAsync({type: "*/*", copyToCacheDirectory: true});
    if (result.canceled) return false;
    const uri = result.assets[0].uri;
    const index = uri.lastIndexOf("/");
    try {
        const db = await openDatabaseAsync(uri.slice(index + 1), {useNewConnection: true}, uri.slice(0, index));
        try {
            const document = await readBackup(db);
            if (!await confirm(result.assets[0].name, document.games.length)) return false;
            await restoreLocalBackup(document, db);
            return true;
        } finally {
            await db.closeAsync();
        }
    } finally {
        await FileSystem.deleteAsync(uri, {idempotent: true});
    }
}
