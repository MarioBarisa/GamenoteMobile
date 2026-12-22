import {File, Paths} from "expo-file-system";
import {ImageManipulator} from "expo-image-manipulator";
import {uuid} from "expo";

export async function verifyPhoto(data: Uint8Array) {
    if (!(data instanceof Uint8Array) || data.length > 12 * 1024 ** 2 || data[0] !== 255 || data[1] !== 216
        || data.at(-2) !== 255 || data.at(-1) !== 217) throw new Error("localBackup");
    const file = new File(Paths.cache, uuid.v4() + ".jpg");
    try {
        await file.write(data);
        const context = ImageManipulator.manipulate(file.uri, {maxWidth: 2560, maxHeight: 2560});
        try {
            const image = await context.renderAsync();
            image.release();
        } finally {
            context.release();
        }
    } finally {
        try {
            if (file.exists) file.delete();
        } catch {
            console.warn("backupCleanup");
        }
    }
}
