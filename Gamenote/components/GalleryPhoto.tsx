import {useEffect, useRef, useState, type ComponentProps} from "react";
import {Pressable, View, type PressableProps} from "react-native";
import {useTranslation} from "react-i18next";
import {SymbolView} from "expo-symbols";
import {Image} from "expo-image";
import {File, Paths} from "expo-file-system";
import {localUuid, photoVersion, readScreenshot} from "@/services/localData";
import {removeCachedPhoto} from "@/services/localPhotos";
import type {GalleryItem, LocalShot} from "@/hooks/useLocalScreenshots";

type Props = Omit<ComponentProps<typeof Image>, "source" | "onError"> & {
    item: GalleryItem;
    button?: PressableProps;
    onFailure?: () => void;
};

function prepare(shot: LocalShot) {
    const controller = new AbortController();
    const file = new File(Paths.cache, localUuid() + ".jpg");
    const ready = readScreenshot(shot.gameId, shot.id, shot.version, controller.signal).then(async bytes => {
        if (controller.signal.aborted) return;
        if (!bytes || bytes.length > 12 * 1024 ** 2) throw new Error("localPhoto");
        await file.write(bytes);
        if (photoVersion(shot.gameId) !== shot.version) throw new Error("localPhoto");
        return file.uri;
    });
    return {controller, file, ready, users: 0};
}

// Podijeli datoteku samo između montiranih prikaza.
const previews = new Map<string, ReturnType<typeof prepare>>();

export default function GalleryPhoto({item, button, onFailure, ...props}: Props) {
    const {t} = useTranslation();
    const [failed, setFailed] = useState<GalleryItem>();
    const [attempt, setAttempt] = useState(0);
    const [preview, setPreview] = useState<{key: string; uri: string}>();
    const failure = useRef(onFailure);
    useEffect(() => {failure.current = onFailure;}, [onFailure]);
    useEffect(() => {
        if (typeof item === "string") return;
        const entry = previews.get(item.key) ?? prepare(item);
        previews.set(item.key, entry);
        entry.users++;
        let active = true;
        entry.ready.then(uri => {
            if (active && uri) setPreview({key: item.key, uri});
        }).catch(() => {
            if (previews.get(item.key) === entry) previews.delete(item.key);
            if (!active) return;
            if (failure.current) failure.current();
            else setFailed(item);
        });
        return () => {
            active = false;
            if (--entry.users) return;
            if (previews.get(item.key) === entry) previews.delete(item.key);
            entry.controller.abort();
            const cleanup = () => removeCachedPhoto(entry.file);
            void entry.ready.then(cleanup, cleanup);
        };
    }, [item, attempt]);

    if (failed === item) {
        return (
            <Pressable {...button} accessibilityRole="button" accessibilityLabel={t("gallery.retry")}
                       onPress={() => {
                           setFailed(undefined);
                           setPreview(undefined);
                           setAttempt(value => value + 1);
                       }}>
                <View style={[props.style, {alignItems: "center", justifyContent: "center", backgroundColor: "#333333"}]}>
                    <SymbolView name="arrow.clockwise" size={22} tintColor="#FFFFFF"/>
                </View>
            </Pressable>
        );
    }

    const uri = typeof item === "string" ? item : preview?.key === item.key ? preview.uri : undefined;
    function handleError() {
        if (typeof item !== "string" && previews.get(item.key)?.file.uri === uri) previews.delete(item.key);
        if (onFailure) onFailure();
        else setFailed(item);
    }
    const image = <Image {...props} source={uri ? {uri} : null} onError={handleError}/>;
    return button ? <Pressable accessibilityRole="button" {...button}>{image}</Pressable> : image;
}
