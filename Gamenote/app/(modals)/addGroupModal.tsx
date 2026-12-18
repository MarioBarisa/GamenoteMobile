import {useLocalMode} from "@/context/localMode";
import {screenContent} from "@/constants/layout";
import {useTheme} from "@/context/theme";
import {Stack, useRouter} from "expo-router";
import {ActivityIndicator, Alert, FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View} from "react-native";
import {Group} from "@/common/groups";
import type {Game} from "@/common/Game";
import {SymbolView} from "expo-symbols";
import * as Haptics from "expo-haptics";
import {useRef, useState, type ComponentRef} from "react";
import {useGroups} from "@/context/GroupsContext";
import {useAuth} from "@/context/auth";
import {useUserGames} from "@/hooks/useUserGames";
import {useTranslation} from "react-i18next";
import SelectMenu from "@/components/SelectMenu";
import {useUnsavedChanges} from "@/hooks/useUnsavedChanges";
import FormMessage from "@/components/FormMessage";
import {sameIds, sameValue} from "@/utils/gameForm";

export default function AddGroupModal() {
    const {t: tr} = useTranslation();
    const {theme, themeColors: t} = useTheme();
    const router = useRouter();
    const {addGroup, addGameToGroup} = useGroups();
    const {user} = useAuth();
    const {games} = useUserGames();
    const {activeSource} = useLocalMode();
    const isLocal = activeSource === "local";
    const typeGroups = ["Collection", "Trilogy", "Franchise"];
    const [form, setForm] = useState<Partial<Group>>({name: "", type: typeGroups[0], rating: undefined});
    const [selectedGameIds, setSelectedGameIds] = useState<string[]>([]);
    const [showAll, setShowAll] = useState(false);
    const [saving, setSaving] = useState(false);
    const [partial, setPartial] = useState(false);
    const [nameError, setNameError] = useState(false);
    const savingRef = useRef(false);
    const listRef = useRef<FlatList<Game>>(null);
    const nameInputRef = useRef<ComponentRef<typeof TextInput>>(null);
    const createdGroupRef = useRef<Group | null>(null);
    const pendingGamesRef = useRef<string[]>([]);
    const [initialSnapshot] = useState(() => ({form}));
    const dirty = !sameValue(form, initialSnapshot.form) || !sameIds(selectedGameIds, []);
    const allowClose = useUnsavedChanges(dirty, saving);
    const locked = saving || partial;

    const patch = (key: keyof Group, value: unknown) => {
        setForm(previous => ({...previous, [key]: value}));
        if (key === "name") setNameError(false);
    };
    const finish = () => {
        allowClose();
        if (Platform.OS === "ios") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        router.back();
    };
    const retryMemberships = async (groupId: string, gameIds: string[]) => {
        const failed: string[] = [];
        for (const gameId of gameIds) {
            try {
                await addGameToGroup(gameId, groupId);
            } catch {
                failed.push(gameId);
            }
        }
        pendingGamesRef.current = failed;
        setPartial(failed.length > 0);
        if (failed.length) Alert.alert(tr("editGame.errorTitle"), tr("groups.partialError"));
        else finish();
    };
    const handleSave = async () => {
        if (savingRef.current) return;
        if (createdGroupRef.current) {
            savingRef.current = true;
            setSaving(true);
            try {
                await retryMemberships(createdGroupRef.current.id, pendingGamesRef.current);
            } finally {
                savingRef.current = false;
                setSaving(false);
            }
            return;
        }
        if (!form.name?.trim()) {
            setNameError(true);
            listRef.current?.scrollToOffset({offset: 0, animated: true});
            nameInputRef.current?.focus();
            return;
        }
        savingRef.current = true;
        setSaving(true);
        setPartial(false);
        try {
            const created = await addGroup({
                name: form.name.trim(), type: form.type ?? null, rating: form.rating ?? null, user_id: user?.id ?? "",
            }, isLocal ? selectedGameIds : undefined);
            if (isLocal) {
                finish();
                return;
            }
            if (!created?.id) throw new Error("groupNotCreated");
            createdGroupRef.current = created;
            await retryMemberships(created.id, selectedGameIds);
        } catch {
            Alert.alert(tr("editGame.errorTitle"), tr("groups.membershipError"));
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };
    const visibleGames = showAll ? games : games.slice(0, 5);
    const toggleGame = (gameId: string) => setSelectedGameIds(previous => previous.includes(gameId)
        ? previous.filter(id => id !== gameId) : [...previous, gameId]);

    return <>
        <Stack.Screen options={{gestureEnabled: !saving}}/>
        <FlatList ref={listRef} contentContainerStyle={[screenContent.form, {padding: 8}]} style={{backgroundColor: t.backgroundModal}}
            contentInsetAdjustmentBehavior="automatic" automaticallyAdjustContentInsets keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets data={visibleGames} keyExtractor={game => game.db_id ?? game.game_id}
            scrollEnabled={!locked}
            ListHeaderComponent={<View style={styles.section}>
                <View pointerEvents={locked ? "none" : "auto"} style={{gap: 8, opacity: locked ? 0.6 : 1}}>
                    <View style={{flexDirection: "row", gap: 8, paddingVertical: 8}}>
                        <Text style={[styles.label, {color: t.text, paddingTop: 8}]}>{tr("addGroup.nameLabel")}</Text>
                        <TextInput ref={nameInputRef} style={[styles.titleInput, {flex: 1, color: t.text,
                            backgroundColor: theme === "dark" ? "#2C2C2E" : "#E5E5EA"}]}
                            value={form.name ?? ""} onChangeText={value => patch("name", value)}
                            placeholder={tr("addGroup.namePlaceholder")} placeholderTextColor={t.secondaryText}
                            editable={!locked} maxLength={100}/>
                    </View>
                    {nameError && <FormMessage>{tr("groups.nameRequired")}</FormMessage>}
                    <View style={{flexDirection: "row", gap: 8, paddingVertical: 8}}>
                        <Text style={[styles.label, {color: t.text}]}>{tr("addGroup.typeLabel")}</Text>
                        <SelectMenu label={form.type} options={typeGroups.map(type => ({label: type, value: type}))}
                                    selected={form.type} onSelect={value => patch("type", value)} disabled={locked}/>
                    </View>
                    <View style={{flexDirection: "row", gap: 8, paddingVertical: 8}}>
                        <Text style={[styles.label, {color: t.text, paddingTop: 6}]}>{tr("addGroup.ratingLabel")}</Text>
                        {[1, 2, 3, 4, 5].map(star => <Pressable key={star} disabled={locked} accessibilityRole="button"
                            accessibilityLabel={tr("editGame.ratingValue", {rating: star})}
                            onPress={() => patch("rating", star === form.rating ? undefined : star)} style={styles.starButton}>
                            <SymbolView accessible={false} name={star <= (form.rating ?? 0) ? "star.fill" : "star"} style={{width: 32, height: 32}}
                                        tintColor={star <= (form.rating ?? 0) ? "#FF9F0A" : t.secondaryText}/>
                        </Pressable>)}
                    </View>
                    <View style={styles.gamesHeader}><Text style={[styles.label, {color: t.text}]}>{tr("addGroup.addGamesLabel")}</Text></View>
                </View>
            </View>}
            renderItem={({item: game}) => {
                const id = game.db_id ?? game.game_id;
                const selected = selectedGameIds.includes(id);
                return <Pressable disabled={locked} accessibilityRole="button" accessibilityState={{selected, disabled: locked}}
                    onPress={() => {
                        toggleGame(id);
                        if (Platform.OS === "ios") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    }} style={[styles.gameRow, {flexDirection: "row", alignItems: "center", justifyContent: "space-between",
                        paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, opacity: locked ? 0.6 : 1,
                        backgroundColor: selected ? (theme === "dark" ? "#1C3A2F" : "#D1FAE5") : (theme === "dark" ? "#2C2C2E" : "#E5E5EA")}]}>
                    <Text style={{fontSize: 14, fontWeight: "700", color: t.text, flex: 1}}>{game.title}</Text>
                    {selected && <SymbolView name="checkmark" style={{width: 20, height: 20}} tintColor={t.accent}/>}
                </Pressable>;
            }}
            ListFooterComponent={<View style={styles.gamesFooter}>
                {games.length > 5 && <Pressable disabled={locked} onPress={() => setShowAll(previous => !previous)}
                    style={{paddingVertical: 10, alignItems: "center", minHeight: 44}}>
                    <Text style={{color: t.accent, fontSize: 14, fontWeight: "600"}}>
                        {showAll ? tr("addGroup.showLess") : tr("addGroup.showMore", {count: games.length - 5})}
                    </Text>
                </Pressable>}
                {partial && <FormMessage>{tr("groups.partialError")}</FormMessage>}
                <Pressable onPress={handleSave} disabled={saving} accessibilityRole="button" accessibilityLabel={tr(partial ? "groups.retryMemberships" : "addGroup.saveA11y")}
                    accessibilityState={{disabled: saving, busy: saving}} style={[styles.saveButton, {backgroundColor: t.accent, opacity: saving ? 0.65 : 1}]}>
                    {saving ? <ActivityIndicator color="#fff"/> : <Text style={{color: "#fff", fontWeight: "700", fontSize: 16}}>
                        {tr(partial ? "groups.retryMemberships" : "addGroup.saveLabel")}</Text>}
                </Pressable>
            </View>}/>
    </>;
}

const styles = StyleSheet.create({
    gameRow: {marginHorizontal: 16, marginBottom: 12, minHeight: 44},
    gamesHeader: {paddingTop: 8, marginBottom: 8},
    gamesFooter: {marginHorizontal: 16, gap: 8, paddingBottom: 8},
    section: {marginHorizontal: 16, marginTop: 10, gap: 8},
    label: {fontSize: 18, fontWeight: "700", flexShrink: 1},
    titleInput: {borderRadius: 10, padding: 12, fontSize: 16, minHeight: 44},
    starButton: {width: 44, height: 44, alignItems: "center", justifyContent: "center"},
    saveButton: {padding: 16, borderRadius: 24, alignItems: "center", minHeight: 52},
});
