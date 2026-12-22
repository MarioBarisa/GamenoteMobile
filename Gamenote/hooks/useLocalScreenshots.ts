import {removeCachedPhoto} from "@/services/localPhotos";
import {useEffect, useState} from "react";
import {File, Paths} from "expo-file-system";
import {getLocalState, photoVersion, localUuid, readLocalPoster, screenshotIds} from "@/services/localData";
import type {Game} from "@/common/Game";

export type LocalShot = {id: number; gameId: string; version: string; key: string};
export type GalleryItem = string | LocalShot;
export function imageKey(item: GalleryItem) {
    return typeof item === "string" ? item : item.key;
}

export function useLocalAvatar(avatar?: Uint8Array | null) {
    const [preview, setPreview] = useState<{avatar: Uint8Array; uri: string}>();
    useEffect(() => {
        if (!avatar) return;
        let active = true;
        const file = new File(Paths.cache, localUuid() + ".jpg");
        const write = file.write(avatar).then(() => {
            if (active) setPreview({avatar, uri: file.uri});
        }).catch(() => removeCachedPhoto(file));
        return () => {
            active = false;
            void write.then(() => removeCachedPhoto(file));
        };
    }, [avatar]);
    return preview?.avatar === avatar ? preview?.uri : undefined;
}

export function useLocalPoster(game?: Game | string | null) {
    const id = typeof game === "string" ? game : game?.db_id;
    const key = id ? id + ":" + photoVersion(id) : "";
    const [preview, setPreview] = useState<{key: string; uri: string}>();
    useEffect(() => {
        if (!id || !getLocalState().posters?.has(id)) return;
        const controller = new AbortController();
        const file = new File(Paths.cache, localUuid() + ".jpg");
        const read = readLocalPoster(id, controller.signal).then(async data => {
            if (!data || controller.signal.aborted) return;
            await file.write(data);
            if (!controller.signal.aborted) setPreview({key, uri: file.uri});
        }).catch(() => removeCachedPhoto(file));
        return () => {
            controller.abort();
            void read.then(() => removeCachedPhoto(file));
        };
    }, [key, id]);
    return preview?.key === key ? preview.uri : undefined;
}

export function useLocalScreenshots(game?: Game | string) {
    const gameId = typeof game === "string" ? game : game?.db_id;
    const version = gameId ? photoVersion(gameId) : "";
    const [result, setResult] = useState<{gameId: string; version: string; photos: LocalShot[]; failed: boolean}>();
    useEffect(() => {
        if (!gameId) return;
        let active = true;
        screenshotIds(gameId).then(rows => {
            if (!active) return;
            const photos = rows.map(({id}) => ({gameId, version, id, key: gameId + ":" + version + ":" + id}));
            setResult({gameId, version, photos, failed: false});
        }).catch(() => {
            if (active) setResult({gameId, version, photos: [], failed: true});
        });
        return () => {active = false;};
    }, [gameId, version]);
    return result && result.gameId === gameId && result.version === version ? result : {photos: [], failed: false};
}
