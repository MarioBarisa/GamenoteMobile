import {modalOrientations} from "@/constants/layout";
import {useEffect, useState} from "react";
import {Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View} from "react-native";
import {BlurView} from "expo-blur";
import {Host, RoundedRectangle} from "@expo/ui/swift-ui";
import {glassEffect} from "@expo/ui/swift-ui/modifiers";
import {Image} from "expo-image";
import {SymbolView} from "expo-symbols";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {useTranslation} from "react-i18next";
import {useReducedMotion} from "react-native-reanimated";
import {useTheme} from "@/context/theme";
import {GAME_STATUSES, STATUS_CONFIG, type GameStatus} from "@/common/StatusCommons";

export type MenuAnchor = {x: number; y: number; width: number; height: number};

type Props = {
    imageUri?: string;
    anchor: MenuAnchor | null;
    visible: boolean;
    onClose: () => void;
    onDismiss: () => void;
    onEdit: () => void;
    onDelete: () => void;
    currentStatus?: GameStatus;
    onStatus: (status: GameStatus) => void;
    statusBusy?: boolean;
};

const MENU_WIDTH = 224;
const MAIN_HEIGHT = 170;
const STATUS_HEIGHT = 380;
const SUPPORTS_GLASS = parseInt(String(Platform.Version), 10) >= 26;

export default function GameContextMenu({imageUri, anchor, visible, onClose, onDismiss, onEdit, onDelete,
    currentStatus, onStatus, statusBusy}: Props) {
    const {themeColors: c, theme} = useTheme();
    const {t: tr} = useTranslation();
    const reducedMotion = useReducedMotion();
    const insets = useSafeAreaInsets();
    const {width: screenWidth, height: screenHeight, fontScale} = useWindowDimensions();
    const [pending, setPending] = useState<"edit" | "delete" | GameStatus | null>(null);
    const [showStatuses, setShowStatuses] = useState(false);
    const [scale] = useState(() => new Animated.Value(0.94));
    const [opacity] = useState(() => new Animated.Value(0));

    useEffect(() => {
        if (!visible) return;
        if (reducedMotion) {
            scale.setValue(1);
            opacity.setValue(1);
            return;
        }
        scale.setValue(0.94);
        opacity.setValue(0);
        Animated.parallel([
            Animated.spring(scale, {toValue: 1, friction: 8, tension: 110, useNativeDriver: true}),
            Animated.timing(opacity, {toValue: 1, duration: 120, useNativeDriver: true}),
        ]).start();
    }, [visible, opacity, scale, reducedMotion]);

    if (!anchor) return null;

    const previewWidth = Math.min(anchor.width, Math.max(0, screenHeight - insets.top - insets.bottom - 32) * 0.75);
    const previewHeight = previewWidth * 4 / 3;
    const previewTop = Math.max(insets.top + 16, Math.min(anchor.y, screenHeight - insets.bottom - previewHeight - 16));
    const maxMenuHeight = Math.max(180, screenHeight - insets.top - insets.bottom - 32);
    const menuHeight = Math.min((showStatuses ? STATUS_HEIGHT : MAIN_HEIGHT) * Math.max(1, fontScale), maxMenuHeight);
    const menuTop = previewTop + previewHeight + 10;
    const minTop = insets.top + 16;
    const maxTop = Math.max(minTop, screenHeight - insets.bottom - menuHeight - 16);
    const top = menuTop <= maxTop ? menuTop : Math.min(maxTop, Math.max(minTop, anchor.y - menuHeight - 10));
    const menuLeft = Math.min(
        Math.max(anchor.x + anchor.width / 2 - MENU_WIDTH / 2, insets.left + 16),
        Math.max(insets.left + 16, screenWidth - insets.right - MENU_WIDTH - 16)
    );
    const choose = (action: "edit" | "delete" | GameStatus) => {
        if (statusBusy) return;
        setPending(action);
        setShowStatuses(false);
        onClose();
    };
    const close = () => {
        setShowStatuses(false);
        onClose();
    };

    return (
        <Modal transparent visible={visible} animationType={reducedMotion ? "none" : "fade"} supportedOrientations={modalOrientations}
            onRequestClose={close} onDismiss={() => {
                setShowStatuses(false);
                if (pending === "edit") onEdit();
                else if (pending === "delete") onDelete();
                else if (pending) onStatus(pending);
                setPending(null);
                onDismiss();
            }}>
            <Pressable style={styles.backdrop} onPress={close}>
                <BlurView intensity={40} tint={theme === "dark" ? "systemUltraThinMaterialDark" : "systemUltraThinMaterialLight"} style={StyleSheet.absoluteFill}/>
                <View style={styles.dim}/>
            </Pressable>
            <Animated.View pointerEvents="none" style={[styles.previewOuter, {
                left: anchor.x + (anchor.width - previewWidth) / 2, top: previewTop,
                width: previewWidth, height: previewHeight, opacity, transform: [{scale}],
            }]}>
                <View style={[styles.previewCard, {backgroundColor: c.card}]}>
                    {imageUri ? <Image source={{uri: imageUri}} style={styles.image} contentFit="cover" cachePolicy="memory"/> :
                        <View style={styles.placeholder}><Text style={{color: c.secondaryText}}>{tr("common.noImage")}</Text></View>}
                </View>
            </Animated.View>
            <Animated.View style={[styles.menuWrap, {left: menuLeft, width: MENU_WIDTH, top, opacity, transform: [{scale}]}]}>
                {SUPPORTS_GLASS ? <Host alignment="center" pointerEvents="none" style={StyleSheet.absoluteFill}>
                    <RoundedRectangle cornerRadius={14} modifiers={[glassEffect({glass: {variant: "regular"}, shape: "roundedRectangle", cornerRadius: 14})]}/>
                </Host> : <BlurView intensity={85} tint={theme === "dark" ? "systemThickMaterialDark" : "systemThickMaterialLight"} style={StyleSheet.absoluteFill}/>}
                <ScrollView bounces={false} showsVerticalScrollIndicator={false}
                            style={[styles.menuInner, {maxHeight: maxMenuHeight}]}>
                    {showStatuses ? <>
                        <Pressable accessibilityRole="button" accessibilityLabel={tr("common.back")} onPress={() => setShowStatuses(false)} style={styles.row}>
                            <SymbolView name="chevron.left" style={styles.icon} tintColor={c.text}/>
                            <Text style={[styles.rowLabel, {color: c.text}]}>{tr("gameCard.actionStatus")}</Text>
                        </Pressable>
                        <View style={[styles.separator, {borderTopColor: c.secondaryText}]}/>
                        {GAME_STATUSES.map(status => <Pressable key={status} accessibilityRole="button"
                            accessibilityState={{selected: currentStatus === status, disabled: Boolean(statusBusy)}}
                            disabled={statusBusy} onPress={() => choose(status)} style={({pressed}) => [styles.row, pressed && styles.rowPressed]}>
                            <SymbolView name={currentStatus === status ? "checkmark.circle.fill" : "circle"} style={styles.icon}
                                tintColor={currentStatus === status ? STATUS_CONFIG[status].bg : c.secondaryText}/>
                            <Text style={[styles.rowLabel, {color: c.text}]}>{STATUS_CONFIG[status].label}</Text>
                        </Pressable>)}
                    </> : <>
                        <Pressable accessibilityRole="button" onPress={() => choose("edit")} style={({pressed}) => [styles.row, pressed && styles.rowPressed]}>
                            <SymbolView name="pencil" style={styles.icon} tintColor={c.text}/>
                            <Text style={[styles.rowLabel, {color: c.text}]}>{tr("gameCard.actionEdit")}</Text>
                        </Pressable>
                        <View style={[styles.separator, {borderTopColor: c.secondaryText}]}/>
                        <Pressable accessibilityRole="button" accessibilityState={{disabled: Boolean(statusBusy)}} disabled={statusBusy}
                            onPress={() => setShowStatuses(true)} style={({pressed}) => [styles.row, pressed && styles.rowPressed]}>
                            <SymbolView name="arrow.triangle.2.circlepath" style={styles.icon} tintColor={c.text}/>
                            <Text style={[styles.rowLabel, {color: c.text}]}>{tr("gameCard.actionStatus")}</Text>
                            <SymbolView name="chevron.right" style={styles.trailingIcon} tintColor={c.secondaryText}/>
                        </Pressable>
                        <View style={[styles.separator, {borderTopColor: c.secondaryText}]}/>
                        <Pressable accessibilityRole="button" onPress={() => choose("delete")} style={({pressed}) => [styles.row, pressed && styles.rowPressed]}>
                            <SymbolView name="trash" style={styles.icon} tintColor="#FF453A"/>
                            <Text style={[styles.rowLabel, {color: "#FF453A"}]}>{tr("gameCard.actionDelete")}</Text>
                        </Pressable>
                    </>}
                </ScrollView>
            </Animated.View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: {flex: 1},
    dim: {position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.28)"},
    previewOuter: {position: "absolute", shadowColor: "#000", shadowOpacity: 0.35, shadowRadius: 24, shadowOffset: {width: 0, height: 12}},
    previewCard: {flex: 1, borderRadius: 12, overflow: "hidden"},
    image: {width: "100%", height: "100%"},
    placeholder: {flex: 1, alignItems: "center", justifyContent: "center"},
    menuWrap: {position: "absolute", shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: {width: 0, height: 8}},
    menuInner: {borderRadius: 14, overflow: "hidden"},
    row: {minHeight: 52, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 10},
    rowPressed: {backgroundColor: "rgba(120,120,128,0.18)"},
    icon: {width: 18, height: 18},
    trailingIcon: {width: 14, height: 14, marginLeft: "auto"},
    rowLabel: {fontSize: 17, fontWeight: "500", flexShrink: 1},
    separator: {borderTopWidth: StyleSheet.hairlineWidth, opacity: 0.35},
});
