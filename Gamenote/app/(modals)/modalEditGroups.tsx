import {useLocalMode} from "@/context/localMode";
import {screenContent} from "@/constants/layout";
import {useTheme} from "@/context/theme";
import {Stack, useLocalSearchParams, useRouter} from "expo-router";
import {ActivityIndicator, Alert, FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View} from "react-native";
import {Group} from "@/common/groups";
import type {Game} from "@/common/Game";
import {SymbolView} from "expo-symbols";
import * as Haptics from "expo-haptics";
import {useEffect, useRef, useState, type ComponentRef} from "react";
import {useGroups} from "@/context/GroupsContext";
import {useUserGames} from "@/hooks/useUserGames";
import {useTranslation} from "react-i18next";
import SelectMenu from "@/components/SelectMenu";
import {useUnsavedChanges} from "@/hooks/useUnsavedChanges";
import FormMessage from "@/components/FormMessage";
import {sameIds, sameValue} from "@/utils/gameForm";

export default function ModalEditGroups() {
    const {t: tr} = useTranslation();
    const {theme, themeColors: t} = useTheme();
    const router = useRouter();
    const {group: groupParam} = useLocalSearchParams<{group?: string}>();
    let group: Group | null = null;
    try {
        group = groupParam ? JSON.parse(groupParam) as Group : null;
    } catch {
        group = null;
    }
    const original = group ?? {} as Group;
    const {addGameToGroup, removeGameFromGroup, getGamesInGroup, updateGroup, removeGroup, isLoading: groupsLoading} = useGroups();
    const {games: allGames} = useUserGames();
    const {activeSource} = useLocalMode();
    const isLocal = activeSource === "local";
    const [form, setForm] = useState<Partial<Group>>({name: original.name, type: original.type, rating: original.rating});
    const [initialGameIds, setInitialGameIds] = useState(() => original.id ? getGamesInGroup(original.id) : []);
    const [selectedGameIds, setSelectedGameIds] = useState<string[]>(initialGameIds);
    const groupsInitializedRef = useRef(!groupsLoading);
    const gamesEditedRef = useRef(false);
    const [showAll, setShowAll] = useState(false);
    const [saving, setSaving] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [partial, setPartial] = useState(false);
    const [nameError, setNameError] = useState(false);
    const savingRef = useRef(false);
    const deletingRef = useRef(false);
    const listRef = useRef<FlatList<Game>>(null);
    const nameInputRef = useRef<ComponentRef<typeof TextInput>>(null);
    const savedRef = useRef(false);
    const pendingRef = useRef<{add: string[]; remove: string[]}>({add: [], remove: []});
    const [initialSnapshot] = useState(() => ({form}));
    const dirty = !sameValue(form, initialSnapshot.form) || !sameIds(selectedGameIds, initialGameIds);
    const allowClose = useUnsavedChanges(dirty, saving || deleting);
    const locked = saving || partial || deleting || groupsLoading;
    const typeGroups = ["Collection", "Trilogy", "Franchise"];

    useEffect(() => {
        if (groupsLoading || groupsInitializedRef.current || !original.id) return;
        groupsInitializedRef.current = true;
        const loaded = getGamesInGroup(original.id);
        setInitialGameIds(loaded);
        if (!gamesEditedRef.current) setSelectedGameIds(loaded);
    }, [getGamesInGroup, groupsLoading, original.id]);

    const patch = (key: keyof Group, value: unknown) => {
        setForm(previous => ({...previous, [key]: value}));
        if (key === "name") setNameError(false);
    };
    const finish = () => {
        allowClose();
        if (Platform.OS === "ios") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        router.back();
    };
    const retryMemberships = async (changes: {add: string[]; remove: string[]}) => {
        const failed = {add: [] as string[], remove: [] as string[]};
        for (const gameId of changes.remove) {
            try {
                await removeGameFromGroup(gameId, original.id);
            } catch {
                failed.remove.push(gameId);
            }
        }
        for (const gameId of changes.add) {
            try {
                await addGameToGroup(gameId, original.id);
            } catch {
                failed.add.push(gameId);
            }
        }
        pendingRef.current = failed;
        setPartial(failed.add.length + failed.remove.length > 0);
        if (failed.add.length + failed.remove.length) Alert.alert(tr("editGame.errorTitle"), tr("groups.partialError"));
        else {
            savedRef.current = false;
            finish();
        }
    };
    const handleSave = async () => {
        if (savingRef.current || deletingRef.current || groupsLoading) return;
        if (!original.id) {
            Alert.alert(tr("editGroup.notFound"));
            return;
        }
        if (savedRef.current) {
            savingRef.current = true;
            setSaving(true);
            try {
                await retryMemberships(pendingRef.current);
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
        const changes = {
            add: selectedGameIds.filter(id => !initialGameIds.includes(id)),
            remove: initialGameIds.filter(id => !selectedGameIds.includes(id)),
        };
        savingRef.current = true;
        setSaving(true);
        setPartial(false);
        try {
            const payload = {name: form.name.trim(), type: form.type ?? null, rating: form.rating ?? null};
            if (isLocal) {
                await updateGroup(original.id, payload, selectedGameIds);
                finish();
                return;
            }
            await updateGroup(original.id, payload);
            savedRef.current = true;
            pendingRef.current = changes;
            await retryMemberships(changes);
        } catch {
            savedRef.current = false;
            Alert.alert(tr("editGame.errorTitle"), tr("groups.membershipError"));
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };
    const handleDelete = () => {
        if (groupsLoading) return;
        Alert.alert(tr("editGroup.deleteTitle"), tr("editGroup.deleteMessage", {name: original.name}), [
            {text: tr("common.cancel"), style: "cancel"},
            {text: tr("common.delete"), style: "destructive", onPress: async () => {
                if (deletingRef.current) return;
                deletingRef.current = true;
                setDeleting(true);
                try {
                    await removeGroup(original.id);
                    allowClose();
                    router.back();
                } catch {
                    Alert.alert(tr("editGame.errorTitle"), tr("groups.membershipError"));
                } finally {
                    deletingRef.current = false;
                    setDeleting(false);
                }
            }},
        ]);
    };
    const visibleGames = showAll ? allGames : allGames.slice(0, 5);

    if (!group) return <Text style={{color: t.text, padding: 16}}>{tr("editGroup.notFound")}</Text>;
    return <>
        <Stack.Screen options={{gestureEnabled: !saving && !deleting}}/>
        <FlatList ref={listRef} contentContainerStyle={[screenContent.form, {padding: 8}]} style={{backgroundColor: t.backgroundModal}}
            contentInsetAdjustmentBehavior="automatic" automaticallyAdjustContentInsets keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets data={visibleGames} keyExtractor={game => game.db_id ?? game.game_id}
            scrollEnabled={!locked}
            ListHeaderComponent={<View style={styles.section}>
                <View pointerEvents={locked ? "none" : "auto"} style={{gap: 8, opacity: locked ? 0.6 : 1}}>
                    <View style={{flexDirection: "row", gap: 8, paddingVertical: 8}}>
                        <Text style={[styles.label, {color: t.text, paddingTop: 8}]}>{tr("editGroup.nameLabel")}</Text>
                        <TextInput ref={nameInputRef} style={[styles.titleInput, {flex: 1, color: t.text,
                            backgroundColor: theme === "dark" ? "#2C2C2E" : "#E5E5EA"}]}
                            value={form.name ?? ""} onChangeText={value => patch("name", value)}
                            placeholder={tr("editGroup.namePlaceholder")} placeholderTextColor={t.secondaryText}
                            editable={!locked} maxLength={100}/>
                    </View>
                    {nameError && <FormMessage>{tr("groups.nameRequired")}</FormMessage>}
                    <View style={{flexDirection: "row", gap: 8, paddingVertical: 8}}>
                        <Text style={[styles.label, {color: t.text}]}>{tr("editGroup.typeLabel")}</Text>
                        <SelectMenu label={form.type} options={typeGroups.map(type => ({label: type, value: type}))}
                                    selected={form.type} onSelect={value => patch("type", value)} disabled={locked}/>
                    </View>
                    <View style={{flexDirection: "row", gap: 8, paddingVertical: 8}}>
                        <Text style={[styles.label, {color: t.text, paddingTop: 6}]}>{tr("editGroup.ratingLabel")}</Text>
                        {[1, 2, 3, 4, 5].map(star => <Pressable key={star} disabled={locked} accessibilityRole="button"
                            accessibilityLabel={tr("editGame.ratingValue", {rating: star})}
                            onPress={() => patch("rating", star === form.rating ? undefined : star)} style={styles.starButton}>
                            <SymbolView accessible={false} name={star <= (form.rating ?? 0) ? "star.fill" : "star"} style={{width: 32, height: 32}}
                                        tintColor={star <= (form.rating ?? 0) ? "#FF9F0A" : t.secondaryText}/>
                        </Pressable>)}
                    </View>
                    <View style={styles.gamesHeader}><Text style={[styles.label, {color: t.text}]}>{tr("editGroup.gamesLabel")}</Text></View>
                </View>
            </View>}
            renderItem={({item: game}) => {
                const id = game.db_id ?? game.game_id;
                const selected = selectedGameIds.includes(id);
                return <Pressable disabled={locked} accessibilityRole="button" accessibilityState={{selected, disabled: locked}}
                    onPress={() => {
                        gamesEditedRef.current = true;
                        setSelectedGameIds(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
                        if (Platform.OS === "ios") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    }} style={[styles.gameRow, {flexDirection: "row", alignItems: "center", justifyContent: "space-between",
                        paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, opacity: locked ? 0.6 : 1,
                        backgroundColor: selected ? (theme === "dark" ? "#1C3A2F" : "#D1FAE5") : (theme === "dark" ? "#2C2C2E" : "#E5E5EA")}]}>
                    <Text style={{fontSize: 14, fontWeight: "700", color: t.text, flex: 1}}>{game.title}</Text>
                    {selected && <SymbolView name="checkmark" style={{width: 20, height: 20}} tintColor={t.accent}/>}
                </Pressable>;
            }}
            ListFooterComponent={<View style={styles.gamesFooter}>
                {allGames.length > 5 && <Pressable disabled={locked} onPress={() => setShowAll(previous => !previous)}
                    style={{paddingVertical: 10, alignItems: "center", minHeight: 44}}>
                    <Text style={{color: t.accent, fontSize: 14, fontWeight: "600"}}>
                        {showAll ? tr("editGroup.showLess") : tr("editGroup.showMore", {count: allGames.length - 5})}
                    </Text>
                </Pressable>}
                {partial && <FormMessage>{tr("groups.partialError")}</FormMessage>}
                <Pressable onPress={handleSave} disabled={saving || deleting || groupsLoading} accessibilityRole="button"
                    accessibilityLabel={tr(partial ? "groups.retryMemberships" : "editGroup.saveA11y")}
                    accessibilityState={{disabled: saving || deleting || groupsLoading, busy: saving || groupsLoading}}
                    style={[styles.saveButton, {backgroundColor: t.accent, opacity: saving || deleting || groupsLoading ? 0.65 : 1}]}>
                    {saving || groupsLoading ? <ActivityIndicator color="#fff"/> : <Text style={{color: "#fff", fontWeight: "700", fontSize: 16}}>
                        {tr(partial ? "groups.retryMemberships" : "editGroup.saveLabel")}</Text>}
                </Pressable>
                <Pressable onPress={handleDelete} disabled={saving || deleting || groupsLoading} accessibilityRole="button" accessibilityLabel={tr("editGroup.deleteA11y")}
                    style={[styles.saveButton, {backgroundColor: t.destructive, opacity: saving || deleting || groupsLoading ? 0.65 : 1}]}>
                    {deleting ? <ActivityIndicator color="#fff"/> : <Text style={{color: "#fff", fontWeight: "700", fontSize: 16}}>{tr("editGroup.deleteLabel")}</Text>}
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
