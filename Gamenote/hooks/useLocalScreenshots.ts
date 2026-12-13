import {removeCachedPhoto} from "@/services/localPhotos";
import {useEffect, useState} from "react";
import {File, Paths} from "expo-file-system";
import {getLocalState, localUuid, readLocalPoster, readLocalScreenshots} from "@/services/localData";
import type {Game} from "@/common/Game";

type Screenshot = {id: number; uri: string};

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
    return useLocalPhotos(game ?? undefined, true).photos[0]?.uri;
}

export function useLocalScreenshots(game?: Game | string) {
    return useLocalPhotos(game, false);
}

function useLocalPhotos(game: Game | string | undefined, poster: boolean) {
    const [result, setResult] = useState<{game: Game | string; photos: Screenshot[]; failed: boolean}>();
    useEffect(() => {
        const id = typeof game === "string" ? game : game?.db_id;
        if (!game || !id || (poster && !getLocalState().posters?.has(id))) return;
        const controller = new AbortController();
        const files: File[] = [];
        const photos: Screenshot[] = [];
        async function preview(id: number, data: Uint8Array) {
            const file = new File(Paths.cache, localUuid() + ".jpg");
            files.push(file);
            await file.write(data);
            photos.push({id, uri: file.uri});
        }
        const read = poster
            ? readLocalPoster(id, controller.signal).then(data => {
                if (data && !controller.signal.aborted) return preview(0, data);
            })
            : readLocalScreenshots(id, preview, controller.signal);
        void read.then(() => {
            if (!controller.signal.aborted) setResult({game, photos, failed: false});
        }, () => {
            if (!controller.signal.aborted) setResult({game, photos, failed: true});
        });
        return () => {
            controller.abort();
            const cleanup = () => files.forEach(removeCachedPhoto);
            void read.then(cleanup, cleanup);
        };
    }, [game, poster]);
    return result && result.game === game ? result : {photos: [], failed: false};
}
