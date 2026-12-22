import {useRef, useState} from "react";
import {Link} from "expo-router";
import {useGallery} from "@/context/gallery";
import {FlatList, Pressable, View, StyleSheet, type NativeScrollEvent, type NativeSyntheticEvent} from "react-native";
import GalleryPhoto from "@/components/GalleryPhoto";
import {imageKey, type GalleryItem} from "@/hooks/useLocalScreenshots";
import {useTranslation} from "react-i18next";

type Props = {
    images: GalleryItem[];
    isLocal: boolean;
};

function identity(item: GalleryItem) {
    return typeof item === "string" ? item : item.gameId + ":" + item.id;
}

export default function ScreenshotCarousel({images, isLocal}: Props) {
    const {setGallery} = useGallery();
    const {t} = useTranslation();
    const [imageWidth, setImageWidth] = useState(0);
    const scrollView = useRef<FlatList<GalleryItem>>(null);
    const [selection, setSelection] = useState({key: "", index: 0});
    const restored = useRef<{width: number; list: FlatList<GalleryItem>} | null>(null);
    if (images.length === 0) return null;
    const keys = images.map(identity);
    const position = keys.indexOf(selection.key);
    const page = position >= 0 ? position : Math.min(selection.index, images.length - 1);
    const pageWidth = imageWidth + 8;

    function select(index: number) {
        setSelection({key: keys[index], index});
    }

    function rememberPage({nativeEvent}: NativeSyntheticEvent<NativeScrollEvent>) {
        if (!imageWidth || restored.current?.width !== imageWidth || restored.current.list !== scrollView.current) return;
        if (Math.abs(nativeEvent.layoutMeasurement.width - imageWidth) > 1) return;
        select(Math.max(0, Math.min(images.length - 1, Math.round(nativeEvent.contentOffset.x / pageWidth))));
    }

    function restorePage(contentWidth: number) {
        const list = scrollView.current;
        if (!imageWidth || !list || Math.abs(contentWidth - (images.length * pageWidth - 8)) > 1) return;
        if (restored.current?.list === list && restored.current.width === imageWidth) return;
        restored.current = {list, width: imageWidth};
        list.scrollToOffset({offset: page * pageWidth, animated: false});
    }

    function syncPage(index: number) {
        select(index);
        if (restored.current?.list === scrollView.current) {
            scrollView.current?.scrollToOffset({offset: index * (restored.current.width + 8), animated: false});
        }
    }

    function open() {
        setGallery({images, initialIndex: page, onSelect: syncPage});
    }

    return (
        <Link href="/gallery" asChild onPress={open}>
            <Pressable style={styles.container} disabled={!imageWidth} accessibilityRole="button"
                       accessibilityLabel={t("gallery.open", {index: page + 1})}>
                <Link.AppleZoom>
                    <View style={styles.frame} collapsable={false} onLayout={event => setImageWidth(event.nativeEvent.layout.width)}>
                        <FlatList key={JSON.stringify(keys)} data={imageWidth ? images : []} keyExtractor={imageKey}
                            initialNumToRender={3} windowSize={3}
                            getItemLayout={(_, index) => ({index, length: imageWidth, offset: index * pageWidth})}
                            ref={scrollView} horizontal decelerationRate="fast" showsHorizontalScrollIndicator={false}
                            onContentSizeChange={restorePage} onScrollEndDrag={rememberPage} onMomentumScrollEnd={rememberPage}
                            contentInsetAdjustmentBehavior="never"
                            snapToInterval={imageWidth ? pageWidth : undefined}
                            contentContainerStyle={styles.content}
                            renderItem={({item}) => (
                                <GalleryPhoto item={item} style={[styles.image, {width: imageWidth}]} contentFit="cover"
                                    cachePolicy={isLocal ? "memory" : "memory-disk"}
                                    transition={0}/>
                            )}
                        />
                    </View>
                </Link.AppleZoom>
            </Pressable>
        </Link>
    );
}

const styles = StyleSheet.create({
    container: {padding: 8},
    frame: {width: "100%", aspectRatio: 16 / 9, borderRadius: 10, borderCurve: "continuous", overflow: "hidden"},
    content: {gap: 8},
    image: {aspectRatio: 16 / 9, borderRadius: 10},
});
