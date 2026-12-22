import {imageKey, type GalleryItem} from "@/hooks/useLocalScreenshots";
import GalleryPhoto from "@/components/GalleryPhoto";
import {Link, router, Stack} from "expo-router";
import {useGamePresentation} from "@/context/localMode";
import {memo, useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";
import {
    ActivityIndicator, Alert, Animated, useAnimatedValue, ScrollView, Pressable, FlatList, StyleSheet, Text,
    useWindowDimensions, View, type GestureResponderEvent, type ScrollViewInstance,
} from "react-native";
import {SymbolView} from "expo-symbols";
import {StatusBar} from "expo-status-bar";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useTranslation} from "react-i18next";
import {exportPhoto} from "@/services/galleryExport";
import {useTheme} from "@/context/theme";

type Props = {images: GalleryItem[]; initialIndex: number; onSelect: (index: number) => void};
type ImageSize = {width: number; height: number};

const THUMBNAIL_WIDTH = 64;
const THUMBNAIL_GAP = 8;

function LoadingIndicator() {
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        const timer = setTimeout(() => setVisible(true), 180);
        return () => clearTimeout(timer);
    }, []);
    return visible ? <ActivityIndicator pointerEvents="none" style={StyleSheet.absoluteFill} color="#FFFFFF"/> : null;
}

function GalleryImage({uri, label, onLoad}: {uri: GalleryItem; label: string; onLoad: (size: ImageSize) => void}) {
    const {isLocal} = useGamePresentation();
    const {t: tr} = useTranslation();
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    return (
        <View style={styles.image}>
            <GalleryPhoto
                key={attempt}
                item={uri}
                style={styles.image}
                contentFit="contain"
                cachePolicy={isLocal ? "memory" : "memory-disk"}
                accessibilityLabel={label}
                onLoad={({source}) => {
                    onLoad(source);
                    setLoading(false);
                }}
                onFailure={() => {setLoading(false); setFailed(true);}}
            />
            {loading && <LoadingIndicator/>}
            {failed && (
                <View style={styles.error} pointerEvents="box-none">
                    <Pressable accessibilityRole="button" style={styles.retry} onPress={() => {
                        setFailed(false);
                        setLoading(true);
                        setAttempt(attempt + 1);
                    }}>
                        <SymbolView name="arrow.clockwise" tintColor="#FFFFFF" style={styles.icon}/>
                        <Text style={styles.text}>{tr("gallery.retry")}</Text>
                    </Pressable>
                </View>
            )}
        </View>
    );
}

type PageProps = ImageSize & {
    item: GalleryItem;
    label: string;
    onZoom?: (zoomed: boolean) => void;
    onTap: () => void;
};

const GalleryPage = memo(function GalleryPage({item, label, width, height, onZoom, onTap}: PageProps) {
    const scroll = useRef<ScrollViewInstance>(null);
    const zoomed = useRef(false);
    const singleTap = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
        if (singleTap.current) clearTimeout(singleTap.current);
    }, []);
    const [ratio, setRatio] = useState(16 / 9);
    const imageWidth = Math.min(width, height * ratio);
    const imageHeight = imageWidth / ratio;

    function tap({nativeEvent}: GestureResponderEvent) {
        if (!singleTap.current) {
            singleTap.current = setTimeout(() => {
                singleTap.current = null;
                onTap();
            }, 240);
            return;
        }
        clearTimeout(singleTap.current);
        singleTap.current = null;
        const {locationX, locationY} = nativeEvent;
        const w = width / 3;
        const h = height / 3;
        scroll.current?.scrollResponderZoomTo(zoomed.current
            ? {x: 0, y: 0, width, height}
            : {
                x: Math.max(0, Math.min(locationX - w / 2, imageWidth - w)),
                y: Math.max(0, Math.min(locationY - h / 2, imageHeight - h)),
                width: w, height: h,
            });
    }

    return (
        <ScrollView ref={scroll} style={{width, height}} centerContent contentInsetAdjustmentBehavior="never"
                    minimumZoomScale={1} maximumZoomScale={5} showsHorizontalScrollIndicator={false}
                    showsVerticalScrollIndicator={false} alwaysBounceVertical={false} alwaysBounceHorizontal={false}
                    scrollEventThrottle={32} onScroll={({nativeEvent}) => {
                        const next = (nativeEvent.zoomScale ?? 1) > 1.01;
                        if (next === zoomed.current) return;
                        zoomed.current = next;
                        onZoom?.(next);
                    }}>
            <Pressable accessible={false} onPress={tap} style={{width: imageWidth, height: imageHeight}}>
                <GalleryImage uri={item} label={label} onLoad={size => {
                    if (size.width > 0 && size.height > 0) setRatio(size.width / size.height);
                }}/>
            </Pressable>
        </ScrollView>
    );
});

export default function ImageGallery({images, initialIndex, onSelect}: Props) {
    const {isLocal} = useGamePresentation();
    const {t: tr} = useTranslation();
    const {accent} = useTheme();
    const insets = useSafeAreaInsets();
    const {width: screenWidth, height: screenHeight} = useWindowDimensions();
    const [{width, height}, setViewport] = useState({width: screenWidth, height: screenHeight});
    const thumbnailsRef = useRef<FlatList<GalleryItem>>(null);
    const [thumbnailViewportWidth, setThumbnailViewportWidth] = useState(0);
    const pages = useRef<FlatList<GalleryItem>>(null);
    const [index, setIndex] = useState(initialIndex);
    const [zoomed, setZoomed] = useState(false);
    const [resetZoom, setResetZoom] = useState(0);
    const [controlsVisible, setControlsVisible] = useState(true);
    const opacity = useAnimatedValue(1);
    const download = useRef<AbortController | null>(null);
    const [saving, setSaving] = useState(false);
    useEffect(() => () => download.current?.abort(), []);

    async function savePhoto(event: GestureResponderEvent) {
        if (download.current) return;
        const controller = new AbortController();
        download.current = controller;
        setSaving(true);
        try {
            await exportPhoto(images[index], controller.signal, event.nativeEvent.target);
        } catch {
            if (!controller.signal.aborted) Alert.alert(tr("gallery.saveError"));
        } finally {
            download.current = null;
            if (!controller.signal.aborted) setSaving(false);
        }
    }

    const toggleControls = useCallback(() => setControlsVisible(visible => !visible), []);
    useEffect(() => {
        Animated.timing(opacity, {toValue: controlsVisible ? 1 : 0, duration: 160, useNativeDriver: true}).start();
    }, [controlsVisible, opacity]);

    function selectPage(next: number) {
        if (next < 0 || next >= images.length || next === index) return;
        setIndex(next);
        setZoomed(false);
        onSelect(next);
    }

    function selectThumbnail(next: number) {
        if (zoomed) {
            setResetZoom(value => value + 1);
            setZoomed(false);
        }
        pages.current?.scrollToOffset({offset: next * width, animated: false});
        selectPage(next);
    }

    const centerActiveThumbnail = useCallback(() => {
        if (thumbnailViewportWidth <= 0) return;
        const contentWidth = images.length * (THUMBNAIL_WIDTH + THUMBNAIL_GAP) - THUMBNAIL_GAP + 32;
        const center = 16 + index * (THUMBNAIL_WIDTH + THUMBNAIL_GAP) + THUMBNAIL_WIDTH / 2;
        const offset = Math.max(0, Math.min(center - thumbnailViewportWidth / 2, contentWidth - thumbnailViewportWidth));
        thumbnailsRef.current?.scrollToOffset({offset, animated: true});
    }, [images.length, index, thumbnailViewportWidth]);

    useLayoutEffect(centerActiveThumbnail, [centerActiveThumbnail]);

    return (
        <View style={styles.root} onAccessibilityEscape={router.back} onLayout={({nativeEvent}) => {
            const next = nativeEvent.layout;
            if (next.width > 0 && next.height > 0 && (width !== next.width || height !== next.height)) {
                setZoomed(false);
                setViewport({width: next.width, height: next.height});
            }
        }}>
            <Stack.Screen options={{gestureEnabled: !zoomed}}/>
            <StatusBar style="light" hidden={!controlsVisible}/>
            <Link.AppleZoomTarget>
                <View style={styles.root} testID="image-gallery-stage" collapsable={false}>
                    <FlatList key={width + "-" + height} ref={pages} data={images} horizontal pagingEnabled
                        scrollEnabled={!zoomed} showsHorizontalScrollIndicator={false}
                        contentInsetAdjustmentBehavior="never" directionalLockEnabled
                        initialScrollIndex={index} initialNumToRender={2} windowSize={3}
                        keyExtractor={imageKey}
                        getItemLayout={(_, i) => ({index: i, length: width, offset: width * i})}
                        onMomentumScrollEnd={({nativeEvent}) => selectPage(Math.round(nativeEvent.contentOffset.x / width))}
                        renderItem={({item, index: page}) => (
                            <GalleryPage key={resetZoom} item={item} width={width} height={height} onTap={toggleControls}
                                label={tr("gallery.position", {index: page + 1, count: images.length})}
                                onZoom={index === page ? setZoomed : undefined}/>
                        )}/>
                </View>
            </Link.AppleZoomTarget>
            {images.length > 1 && (
                <Animated.View pointerEvents={controlsVisible ? "box-none" : "none"} accessibilityElementsHidden={!controlsVisible}
                               testID="image-gallery-footer" style={[styles.footer, {opacity, paddingLeft: insets.left,
                                   paddingRight: insets.right, paddingBottom: Math.max(8, insets.bottom)}]}>
                    <FlatList
                        data={images}
                        keyExtractor={imageKey}
                        initialNumToRender={8}
                        windowSize={3}
                        extraData={index}
                        getItemLayout={(_, i) => ({length: THUMBNAIL_WIDTH, offset: 16 + i * (THUMBNAIL_WIDTH + THUMBNAIL_GAP), index: i})}
                        ref={thumbnailsRef}
                        testID="image-gallery-thumbnails"
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.thumbnails}
                        style={styles.thumbnailScroll}
                        onLayout={({nativeEvent}) => setThumbnailViewportWidth(nativeEvent.layout.width)}
                        onContentSizeChange={centerActiveThumbnail}
                        renderItem={({item: uri, index: thumbnailIndex}) => (
                            <GalleryPhoto item={uri} style={styles.thumbnailImage} contentFit="cover"
                                cachePolicy={isLocal ? "memory" : "memory-disk"} accessible={false}
                                button={{
                                    testID: `image-gallery-thumbnail-${thumbnailIndex}`,
                                    accessibilityLabel: tr("gallery.open", {index: thumbnailIndex + 1}),
                                    accessibilityState: {selected: thumbnailIndex === index},
                                    onPress: () => selectThumbnail(thumbnailIndex),
                                    style: ({pressed}) => [styles.thumbnail, thumbnailIndex === index
                                        ? {borderColor: accent} : styles.inactive, pressed && styles.pressed],
                                }}
                            />
                        )}
                    />
                </Animated.View>
            )}
            <Animated.View pointerEvents={controlsVisible ? "box-none" : "none"} accessibilityElementsHidden={!controlsVisible}
                           style={[styles.controls, {opacity, paddingTop: insets.top + 8,
                               paddingLeft: insets.left + 16, paddingRight: insets.right + 16}]}>
                <Pressable accessibilityRole="button" accessibilityLabel={tr("gallery.close")} onPress={() => router.back()} style={({pressed}) => [styles.control, pressed && styles.pressed]}>
                    <SymbolView name="chevron.down" tintColor="#FFFFFF" style={styles.icon}/>
                </Pressable>
                {images.length > 1 && (
                    <Text pointerEvents="none" testID="image-gallery-position" style={styles.position}
                          accessibilityLabel={tr("gallery.position", {index: index + 1, count: images.length})}>
                        {index + 1} / {images.length}
                    </Text>
                )}
                <Pressable accessibilityRole="button" accessibilityLabel={tr("gallery.save")} disabled={saving}
                           accessibilityState={{busy: saving}} onPress={savePhoto} style={({pressed}) => [styles.control, pressed && styles.pressed]}>
                    {saving ? <ActivityIndicator color="#FFFFFF"/> :
                        <SymbolView name="arrow.down.to.line" tintColor="#FFFFFF" style={styles.icon}/>}
                </Pressable>
            </Animated.View>
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1, backgroundColor: "#000000"},
    image: {width: "100%", height: "100%"},
    controls: {
        position: "absolute", top: 0, left: 0, right: 0, paddingBottom: 20,
        flexDirection: "row", alignItems: "center", justifyContent: "space-between",
        backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0.6), transparent)",
    },
    control: {
        width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center",
        backgroundColor: "rgba(30,30,32,0.78)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.24)",
    },
    pressed: {opacity: 0.65, transform: [{scale: 0.94}]},
    icon: {width: 22, height: 22},
    text: {color: "#FFFFFF", fontSize: 16, fontWeight: "600"},
    footer: {
        position: "absolute", bottom: 0, left: 0, right: 0, paddingTop: 24,
        backgroundImage: "linear-gradient(0deg, rgba(0,0,0,0.75), transparent)",
    },
    thumbnailScroll: {flexGrow: 0, height: 48},
    thumbnails: {flexGrow: 1, justifyContent: "center", alignItems: "center", gap: THUMBNAIL_GAP, paddingHorizontal: 16},
    thumbnail: {width: THUMBNAIL_WIDTH, height: 48, borderWidth: 2, borderRadius: 8, padding: 2},
    thumbnailImage: {width: "100%", height: "100%", borderRadius: 4},
    inactive: {borderColor: "transparent", opacity: 0.74, transform: [{scale: 0.92}]},
    position: {
        color: "#FFFFFF", fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"],
        paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, overflow: "hidden", backgroundColor: "rgba(30,30,32,0.78)",
    },
    error: {position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center"},
    retry: {alignItems: "center", gap: 12, padding: 24},
});
