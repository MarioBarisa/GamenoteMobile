import {Directory, File, Paths} from "expo-file-system";
import {ImageManipulator, SaveFormat, type ImageManipulatorContext, type ImageRef} from "expo-image-manipulator";
import {PixelRatio} from "react-native";
import type Svg from "react-native-svg";
import {httpUrl, localImageUrl, localUuid, readLocalPoster} from "@/services/localData";
import {removeCachedPhoto} from "@/services/localPhotos";

export const cardSize = Math.round(1440 / PixelRatio.get());
// PNG potpis i IHDR do visine.
const header1440 = "iVBORw0KGgoAAAANSUhEUgAABaAAAAWg";

async function render(context: ImageManipulatorContext) {
    try {
        return await context.renderAsync();
    } finally {
        context.release();
    }
}

async function cropImage(image: ImageRef, avatar: boolean) {
    const width = avatar ? 192 : 404;
    const height = avatar ? 192 : 396;
    const scale = Math.min(image.width / width, image.height / height);
    const cropWidth = Math.max(1, Math.round(width * scale));
    const cropHeight = Math.max(1, Math.round(height * scale));
    return render(ImageManipulator.manipulate(image).crop({
        originX: Math.floor((image.width - cropWidth) / 2),
        originY: Math.floor((image.height - cropHeight) / 2),
        width: cropWidth, height: cropHeight,
    }).resize({width, height}));
}

export async function cardImage(slot: "poster" | "avatar", source: string | Uint8Array, local: boolean, signal: AbortSignal, fallbackUrl?: string | null) {
    const file = new File(Paths.cache, localUuid() + ".jpg");
    const avatar = slot === "avatar";
    let image: ImageRef | undefined;
    let cropped: ImageRef | undefined;
    try {
        signal.throwIfAborted();
        if (local && typeof source === "string") {
            const bytes = await readLocalPoster(source, signal);
            signal.throwIfAborted();
            if (bytes) await file.write(bytes);
            else {
                const url = !avatar && fallbackUrl && localImageUrl(fallbackUrl);
                if (!url) return;
                await File.downloadFileAsync(url, file, {signal});
            }
        } else if (local) {
            await file.write(source);
        } else {
            const url = typeof source === "string" && httpUrl(source);
            if (!url) return;
            await File.downloadFileAsync(url.href, file, {signal});
        }
        signal.throwIfAborted();
        image = await render(ImageManipulator.manipulate(file.uri, {maxWidth: 1024, maxHeight: 1024}));
        signal.throwIfAborted();
        cropped = await cropImage(image, avatar);
        signal.throwIfAborted();
        const data = await cropped.saveAsync({base64: true, format: avatar ? SaveFormat.PNG : SaveFormat.JPEG, compress: .88});
        removeCachedPhoto(new File(data.uri));
        if (data.base64) return "data:image/" + (avatar ? "png" : "jpeg") + ";base64," + data.base64;
    } finally {
        cropped?.release();
        image?.release();
        removeCachedPhoto(file);
    }
}

async function resizePng(output: File) {
    const image = await render(ImageManipulator.manipulate(output.uri).resize({width: 1440, height: 1440}));
    let resized: File | undefined;
    try {
        const result = await image.saveAsync({format: SaveFormat.PNG});
        resized = new File(result.uri);
        if (result.width !== 1440 || result.height !== 1440) throw new Error("recap.exportFailed");
        await resized.copy(output, {overwrite: true});
    } finally {
        if (resized) removeCachedPhoto(resized);
        image.release();
    }
}

export async function preparePng(svg: Svg, year: number) {
    const base64 = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("recap.exportFailed")), 6000);
        svg.toDataURL(data => {
            clearTimeout(timeout);
            if (data?.startsWith("iVBORw0KGgo")) resolve(data);
            else reject(new Error("recap.exportFailed"));
        }, {width: cardSize, height: cardSize});
    });
    const output = new File(Paths.cache, `gamenote-recap-${year}-${localUuid()}.png`);
    try {
        await output.write(base64, {encoding: "base64"});
        if (!base64.startsWith(header1440)) await resizePng(output);
        return output;
    } catch (error) {
        removeCachedPhoto(output);
        throw error;
    }
}

export async function savePng(file: File, year: number) {
    const directory = await Directory.pickDirectoryAsync();
    let target = new File(directory, `gamenote-recap-${year}.png`);
    if (target.exists) target = new File(directory, `gamenote-recap-${year}-${Date.now()}.png`);
    await file.copy(target);
}
