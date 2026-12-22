import {useState} from "react";
import {ActivityIndicator, Alert, Pressable, FlatList, StyleSheet, Text, View} from "react-native";
import GalleryPhoto from "@/components/GalleryPhoto";
import {Image} from "expo-image";
import {usePhotoPicker} from "@/hooks/usePhotoPicker";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";
import {imageKey, useLocalPoster, useLocalScreenshots} from "@/hooks/useLocalScreenshots";
import type {LocalPhotoChanges} from "@/services/localDatabase";

type Props = {
    gameId?: string;
    changes: LocalPhotoChanges;
    onChange: (changes: LocalPhotoChanges) => void;
    picking: boolean;
    setPicking: (busy: boolean) => void;
    saving: boolean;
};

export default function LocalGamePhotos({gameId, changes, onChange, picking, setPicking, saving}: Props) {
    const {themeColors: colors} = useTheme();
    const {t} = useTranslation();
    const {photos, failed} = useLocalScreenshots(gameId);
    const savedPoster = useLocalPoster(gameId);
    const poster = changes.poster === undefined ? savedPoster : changes.poster?.uri;
    const pick = usePhotoPicker();
    const [choosingPoster, setChoosingPoster] = useState(false);

    async function choosePhotos(kind: "poster" | "screenshots") {
        if (picking || saving) return;
        setChoosingPoster(kind === "poster");
        setPicking(true);
        try {
            const files = await pick(kind);
            if (!files.length) return;
            if (kind === "poster") onChange({...changes, poster: files[0]});
            else onChange({...changes, added: [...changes.added, ...files]});
        } catch {
            Alert.alert(t("editGame.errorTitle"), t("screens.localMode.screenshotError"));
        } finally {
            setPicking(false);
        }
    }

    const previews = [
        ...photos.filter(photo => !changes.removed.includes(photo.id)).map(photo => ({id: photo.id, uri: photo})),
        ...changes.added.map(photo => ({uri: photo.uri, id: null})),
    ];

    return (
        <View style={styles.section}>
            <Text style={[styles.label, {color: colors.text}]}>{t("screens.localMode.poster")}</Text>
            <View style={styles.strip}>
                {poster && <Image source={{uri: poster}} style={styles.poster} contentFit="cover" cachePolicy="memory"/>}
                <Pressable accessibilityRole="button" onPress={() => choosePhotos("poster")} disabled={picking || saving}
                           accessibilityState={{busy: picking && choosingPoster}} style={styles.add}>
                    {picking && choosingPoster ? <ActivityIndicator color={colors.accent}/> :
                        <SymbolView name="photo.badge.plus" size={21} tintColor={colors.accent}/>}
                    <Text style={{color: colors.accent, fontWeight: "600", flexShrink: 1}}>
                        {t(poster ? "screens.localMode.changePoster" : "screens.localMode.choosePoster")}
                    </Text>
                </Pressable>
                {poster && <Pressable accessibilityRole="button" disabled={picking || saving} style={styles.remove}
                                      accessibilityLabel={t("screens.localMode.removePoster")}
                                      onPress={() => onChange({...changes, poster: savedPoster ? null : undefined})}>
                    <SymbolView name="minus.circle.fill" size={22} tintColor={colors.destructive}/>
                </Pressable>}
            </View>
            <Text style={[styles.label, {color: colors.text}]}>{t("screens.localMode.screenshots")}</Text>
            {failed && <Text style={{color: colors.destructive}}>{t("screens.localMode.screenshotError")}</Text>}
            {previews.length > 0 && (
                <FlatList horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}
                    data={previews} keyExtractor={item => imageKey(item.uri)} windowSize={3} initialNumToRender={5}
                    renderItem={({item: {id, uri}, index}) => (
                        <View>
                            <GalleryPhoto item={uri} style={styles.photo} contentFit="cover" cachePolicy="memory"/>
                            <Pressable accessibilityRole="button" disabled={picking || saving} style={styles.remove}
                                       accessibilityLabel={t("screens.localMode.removeScreenshot", {number: index + 1})}
                                       onPress={() => onChange(id === null
                                           ? {...changes, added: changes.added.filter(photo => photo.uri !== uri)}
                                           : {...changes, removed: [...changes.removed, id]})}>
                                <SymbolView name="minus.circle.fill" size={22} tintColor={colors.destructive}/>
                            </Pressable>
                        </View>
                    )}
                />
            )}
            <Pressable accessibilityRole="button" onPress={() => choosePhotos("screenshots")} disabled={picking || saving}
                       accessibilityState={{busy: picking && !choosingPoster}} style={styles.add}>
                {picking && !choosingPoster ? <ActivityIndicator color={colors.accent}/> :
                    <SymbolView name="photo.badge.plus" size={21} tintColor={colors.accent}/>}
                <Text style={{color: colors.accent, fontWeight: "600"}}>{t("screens.localMode.addScreenshot")}</Text>
            </Pressable>
        </View>
    );
}

const styles = StyleSheet.create({
    section: {gap: 6},
    label: {fontSize: 15, fontWeight: "600"},
    strip: {gap: 10, flexDirection: "row", alignItems: "center"},
    poster: {width: 66, height: 88, borderRadius: 8},
    photo: {width: 128, height: 80, borderRadius: 8},
    add: {flexDirection: "row", flexShrink: 1, alignItems: "center", gap: 8, minHeight: 44},
    remove: {minWidth: 44, alignItems: "center", justifyContent: "center", minHeight: 44},
});
