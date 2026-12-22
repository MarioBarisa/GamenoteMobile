import {Share} from "react-native";
import {File, Paths} from "expo-file-system";
import {Image} from "expo-image";
import {ImageManipulator, type ImageManipulatorContext, type ImageRef, SaveFormat} from "expo-image-manipulator";
import type {GalleryItem} from "@/hooks/useLocalScreenshots";
import {localUuid, photoVersion, readScreenshot} from "@/services/localData";
import {removeCachedPhoto} from "@/services/localPhotos";
import {webUrl} from "@/utils/catalog";

async function remotePhoto(uri: string, signal: AbortSignal) {
    if (!webUrl(uri)) throw new Error("galleryUrl");
    const image = await Image.loadAsync(uri);
    let context: ImageManipulatorContext | undefined;
    let rendered: ImageRef | undefined;
    try {
        signal.throwIfAborted();
        context = ImageManipulator.manipulate(image);
        rendered = await context.renderAsync();
        signal.throwIfAborted();
        const result = await rendered.saveAsync({format: SaveFormat.PNG});
        return new File(result.uri);
    } finally {
        rendered?.release();
        context?.release();
        image.release();
    }
}

export async function exportPhoto(item: GalleryItem, signal: AbortSignal, anchor?: number) {
    signal.throwIfAborted();
    let file: File | undefined;
    try {
        if (typeof item === "string") {
            file = await remotePhoto(item, signal);
        } else {
            const bytes = await readScreenshot(item.gameId, item.id, item.version, signal);
            if (!bytes?.length || signal.aborted) throw new Error("localPhoto");
            file = new File(Paths.cache, localUuid() + ".jpg");
            await file.write(bytes);
            if (photoVersion(item.gameId) !== item.version) throw new Error("localPhoto");
        }
        signal.throwIfAborted();
        await Share.share({url: file.uri}, {anchor});
    } finally {
        if (file) removeCachedPhoto(file);
    }
}
