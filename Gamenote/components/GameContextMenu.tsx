import {webUrl} from "@/utils/catalog";
import {useRef, useState, type ReactNode} from "react";
import GalleryPhoto from "@/components/GalleryPhoto";
import {useLocalScreenshots, type GalleryItem} from "@/hooks/useLocalScreenshots";
import {Alert, Pressable, StyleSheet, Text, View} from "react-native";
import {Link, router} from "expo-router";
import {Image} from "expo-image";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import {useUpdateGame} from "@/hooks/useUserGames";
import {saveError} from "@/hooks/useFormSave";
import {useTheme} from "@/context/theme";
import {useGamePresentation} from "@/context/localMode";
import type {Game} from "@/common/Game";
import {STATUS_CONFIG, gameDate} from "@/common/StatusCommons";
import {achievementPercent, progressLabel, validTrackerProgress} from "@/common/ProgressSources";

type Props = {
    game: Game;
    tab: "home" | "favorites" | "search" | "groups";
    imageUri?: string;
    onDelete?: (id: string) => void | Promise<void>;
    children: ReactNode;
};

const PREVIEW_WIDTH = 328;
const LONG_TITLE = 36;

function SavedGamePreview({game, imageUri, height}: Pick<Props, "game" | "imageUri"> & {height: number}) {
    const {theme, themeColors: c} = useTheme();
    const {t, i18n} = useTranslation();
    const {isLocal, imageUrl} = useGamePresentation();
    const first = game.screenshot_urls?.[0];
    const hero = webUrl(first) ? imageUrl(first) : undefined;
    const [failed, setFailed] = useState<GalleryItem[]>([]);
    const {photos} = useLocalScreenshots(isLocal && (!hero || failed.includes(hero)) ? game : undefined);
    const backdrop = [hero, photos[0], webUrl(game.background_image) ? imageUrl(game.background_image) : undefined, imageUri].find(item => item && !failed.includes(item));
    const text = backdrop ? "#FFFFFF" : c.text;
    const secondary = backdrop ? "#EEEEEE" : c.secondaryText;
    const status = game.status && STATUS_CONFIG[game.status];
    const start = gameDate(game.start_date)?.toLocaleDateString(i18n.language);
    const end = gameDate(game.end_date)?.toLocaleDateString(i18n.language);
    const progress = progressLabel(game.progress_mode, game.progress_value, game.progress_total);
    const hasTotal = validTrackerProgress(game.progress_value, game.progress_total);
    const percent = achievementPercent(game.progress_value, game.progress_total);
    const hasNotes = !!game.notes?.trim();
    const longTitle = game.title.length > LONG_TITLE;
    const title = (
        <Text style={[styles.title, {color: text}]} numberOfLines={longTitle ? 4 : 3}
              adjustsFontSizeToFit minimumFontScale={0.82} maxFontSizeMultiplier={1.15}>
            {game.title}
        </Text>
    );

    return (
        <View style={[styles.preview, {height, backgroundColor: theme === "dark" ? "#1C1C1E" : c.background}]}>
            {backdrop && <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <GalleryPhoto item={backdrop} style={StyleSheet.absoluteFill} blurRadius={19} contentFit="cover"
                              accessible={false} cachePolicy={isLocal ? "memory" : "memory-disk"}
                              onFailure={() => setFailed(previous => [...previous, backdrop])}/>
                <View style={[StyleSheet.absoluteFill, {backgroundColor: "rgba(8,10,16,0.64)"}]}/>
            </View>}
            {longTitle && title}
            <View style={[styles.row, {gap: 14, width: "100%", flexGrow: 1, flexShrink: 1}]}>
                {imageUri && <Image source={{uri: imageUri}} style={styles.cover} contentFit="contain" cachePolicy="memory"/>}
                <View style={{flex: 1, minWidth: 0, gap: 7}}>
                    {!longTitle && title}
                    {status && <Text style={[styles.status, {backgroundColor: status.bg, color: status.text}]}>{status.label}</Text>}
                    {!!game.platform && <Text style={[styles.meta, {color: text}]} numberOfLines={2}
                                              adjustsFontSizeToFit maxFontSizeMultiplier={1.15}>{game.platform}</Text>}
                    <View style={styles.row}>
                        {typeof game.play_time === "number" && <>
                            <SymbolView name="clock" size={15} tintColor={secondary}/>
                            <Text style={[styles.meta, {color: text}]}>{game.play_time.toLocaleString(i18n.language)} h</Text>
                        </>}
                        {typeof game.rating === "number" && <>
                            <SymbolView name="star.fill" size={15} tintColor="#FF9F0A"/>
                            <Text style={[styles.meta, {color: text}]}>{game.rating}/5</Text>
                        </>}
                    </View>
                </View>
            </View>
            {(hasTotal || progress) && <View style={{gap: 7}}>
                <View style={[styles.row, {justifyContent: "space-between"}]}>
                    <Text style={[styles.meta, {color: secondary}]}>{t("gameDetails.progressLabel")}</Text>
                    <Text style={[styles.meta, {color: text}]}>{progress ?? [game.progress_value, game.progress_total].join("/")}</Text>
                </View>
                {hasTotal && <View style={[styles.track, {backgroundColor: c.backgroundModal}]}>
                    <View style={{height: 5, width: `${percent}%`, backgroundColor: c.accent}}/>
                </View>}
            </View>}
            {(start || end) && <View style={styles.row}>
                <SymbolView name="calendar" size={15} tintColor={secondary}/>
                <Text style={[styles.meta, {color: secondary}]}>
                    {start && end ? start + " – " + end : start ? t("gameDetails.startLabel") + start : t("gameDetails.endLabel") + end}
                </Text>
            </View>}
            {hasNotes && <View style={[styles.row, {alignItems: "flex-start", flexShrink: 1}]}>
                <SymbolView name="note.text" size={16} tintColor={secondary}/>
                <Text numberOfLines={3} style={{flex: 1, fontSize: 14, lineHeight: 19, color: text}}>{game.notes}</Text>
            </View>}
        </View>
    );
}

export default function GameContextMenu({game, tab, imageUri, onDelete, children}: Props) {
    const {canEditLibrary, isLocal} = useGamePresentation();
    const updateGame = useUpdateGame();
    const saving = useRef(false);
    const {t} = useTranslation();
    const id = game.db_id;
    const params = {game: JSON.stringify(id ? {db_id: id} : {game_id: game.game_id})};
    const href = {pathname: `/${tab}/details` as const, params};
    const progress = progressLabel(game.progress_mode, game.progress_value, game.progress_total);
    const label = [t("gameCard.openA11y", {title: game.title}), game.platform, game.status && STATUS_CONFIG[game.status]?.label,
        game.rating ? game.rating + "/5" : "", progress].filter(Boolean).join(", ");
    const card = <Pressable accessibilityRole="link" accessibilityLabel={label}>{children}</Pressable>;
    if (!canEditLibrary || !id) return <Link href={href} asChild>{card}</Link>;

    const hours = game.play_time ?? 0;
    async function adjustHours(delta: 1 | -1) {
        if (!id || saving.current || !Number.isFinite(hours)) return;
        const next = Math.max(0, hours + delta);
        if (next === hours) return;
        saving.current = true;
        try {
            await updateGame(id, {play_time: next}, undefined, undefined, game);
        } catch (error) {
            Alert.alert(t("editGame.errorTitle"), t(saveError(error, isLocal)));
        } finally {
            saving.current = false;
        }
    }

    function confirmDelete() {
        if (!id || !onDelete) return;
        Alert.alert(t("gameCard.deleteTitle"), t("gameCard.deleteMessage", {title: game.title}), [
            {text: t("common.cancel"), style: "cancel"},
            {text: t("common.delete"), style: "destructive", onPress: async () => {
                try {
                    await onDelete(id);
                } catch {
                    Alert.alert(t("gameCard.deleteErrorTitle"), t("gameCard.deleteErrorMessage"));
                }
            }},
        ]);
    }

    // Visina pregleda ne ovisi o kartici.
    let height = game.title.length > LONG_TITLE ? 262 : 182;
    if (game.notes?.trim()) height += 70;
    if (gameDate(game.start_date) || gameDate(game.end_date)) height += 31;
    if (progress || validTrackerProgress(game.progress_value, game.progress_total)) height += 46;
    return (
        <Link href={{pathname: "/game", params}} asChild>
            <Link.Trigger>{card}</Link.Trigger>
            <Link.Preview style={{width: PREVIEW_WIDTH, height}}>
                <SavedGamePreview game={game} imageUri={imageUri} height={height}/>
            </Link.Preview>
            <Link.Menu>
                <Link.MenuAction icon="pencil" onPress={() => router.push({pathname: "/(modals)/modalEdit", params})}>
                    {t("gameCard.actionEdit")}
                </Link.MenuAction>
                <Link.Menu inline elementSize="medium">
                    <Link.MenuAction icon="plus.circle" onPress={() => adjustHours(1)}>
                        {t("recap.hoursShort", {hours: "+1"})}
                    </Link.MenuAction>
                    <Link.MenuAction icon="minus.circle" disabled={!(hours > 0)} onPress={() => adjustHours(-1)}>
                        {t("recap.hoursShort", {hours: "−1"})}
                    </Link.MenuAction>
                </Link.Menu>
                {onDelete && <Link.MenuAction icon="trash" destructive onPress={confirmDelete}>{t("gameCard.actionDelete")}</Link.MenuAction>}
            </Link.Menu>
        </Link>
    );
}

const styles = StyleSheet.create({
    preview: {width: PREVIEW_WIDTH, maxWidth: "100%", maxHeight: "100%", overflow: "hidden", gap: 12, padding: 16},
    title: {width: "100%", fontSize: 18, lineHeight: 21, fontWeight: "700"},
    row: {flexDirection: "row", alignItems: "center", gap: 6},
    cover: {width: 100, aspectRatio: 3 / 4, maxHeight: "100%", borderRadius: 9},
    status: {fontSize: 13, fontWeight: "700", alignSelf: "flex-start", borderRadius: 10, overflow: "hidden", paddingHorizontal: 9, paddingVertical: 3},
    meta: {fontSize: 14, fontWeight: "600", flexShrink: 1},
    track: {height: 5, borderRadius: 3, overflow: "hidden"},
});
