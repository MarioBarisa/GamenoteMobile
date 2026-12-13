import {useEffect, useRef} from "react";
import type {File} from "expo-file-system";
import {pickLocalPhotos, removeCachedPhoto, type PhotoKind} from "@/services/localPhotos";

export function usePhotoPicker() {
    const temporary = useRef<File[]>([]);
    const active = useRef(true);
    useEffect(() => {
        active.current = true;
        const files = temporary.current;
        return () => {
            active.current = false;
            files.forEach(removeCachedPhoto);
        };
    }, []);

    return async (kind: PhotoKind) => {
        const files = await pickLocalPhotos(kind);
        if (!active.current) {
            files.forEach(removeCachedPhoto);
            return [];
        }
        temporary.current.push(...files);
        return files;
    };
}
