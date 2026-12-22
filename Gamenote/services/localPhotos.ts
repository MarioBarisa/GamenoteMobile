import {File, Paths} from "expo-file-system";
import {launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode} from "expo-image-picker";
import {ImageManipulator, SaveFormat} from "expo-image-manipulator";
import {copyInitialAvatar, httpUrl, localUuid} from "@/services/localData";

export type PhotoKind = "avatar" | "poster" | "screenshots";
const maxSize = {avatar: 512, poster: 1440, screenshots: 2560};

export function removeCachedPhoto(file: File) {
    try {
        if (file.exists) file.delete();
    } catch {
        // iOS može već ukloniti predmemoriju.
    }
}

async function preparePhoto(uri: string, kind: PhotoKind) {
    const size = maxSize[kind];
    const context = ImageManipulator.manipulate(uri, {maxWidth: size, maxHeight: size});
    try {
        const image = await context.renderAsync();
        try {
            const result = await image.saveAsync({format: SaveFormat.JPEG, compress: 0.9});
            const file = new File(result.uri);
            if (file.size > 12 * 1024 ** 2) {
                removeCachedPhoto(file);
                throw new Error("localPhotoSize");
            }
            return file;
        } finally {
            image.release();
        }
    } finally {
        context.release();
    }
}

export async function pickLocalPhotos(kind: PhotoKind) {
    const multiple = kind === "screenshots";
    const selection = await launchImageLibraryAsync({
        mediaTypes: ["images"], allowsMultipleSelection: multiple, orderedSelection: multiple,
        preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Current,
        selectionLimit: multiple ? 20 : 1,
        quality: 1,
    });
    if (selection.canceled) return [];
    const files: File[] = [];
    try {
        for (const asset of selection.assets) files.push(await preparePhoto(asset.uri, kind));
        return files;
    } catch (error) {
        files.forEach(removeCachedPhoto);
        throw error;
    } finally {
        const cache = Paths.cache.uri.replace(/\/$/, "") + "/";
        for (const asset of selection.assets) {
            if (asset.uri.startsWith(cache)) removeCachedPhoto(new File(asset.uri));
        }
    }
}

export async function importCloudAvatar(value: string) {
    const url = httpUrl(value.trim());
    if (!url) return;
    await copyInitialAvatar(async () => {
        const source = new File(Paths.cache, localUuid());
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        let avatar: File | undefined;
        try {
            await File.downloadFileAsync(url.href, source, {signal: controller.signal});
            avatar = await preparePhoto(source.uri, "avatar");
            return await avatar.bytes();
        } finally {
            clearTimeout(timer);
            removeCachedPhoto(source);
            if (avatar) removeCachedPhoto(avatar);
        }
    });
}
