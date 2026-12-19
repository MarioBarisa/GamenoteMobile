import {useFormSave, useMembershipChanges, saveError} from "@/hooks/useFormSave";
import {useLocalMode} from "@/context/localMode";
import {screenContent} from "@/constants/layout";
import {useTheme} from "@/context/theme";
import {useLocalSearchParams} from "expo-router";
import {ActivityIndicator, Alert, Platform, Pressable, FlatList, StyleSheet, Text, TextInput, View} from "react-native";
import type {Game} from "@/common/Game";
import {Group} from "@/common/groups";
import {SymbolView} from "expo-symbols";
import * as Haptics from "expo-haptics";
import {type ComponentRef, useRef, useState} from "react";
import {useGroups} from "@/context/GroupsContext";
import {useUserGames} from "@/hooks/useUserGames";
import {useTranslation} from "react-i18next";
import SelectMenu from "@/components/SelectMenu";


export default function ModalEditGroups() {
    const {t: tr} = useTranslation();
    const {theme, themeColors: t} = useTheme()

    const params = useLocalSearchParams<{ group?: string }>();
    const groupParam = params.group;


    let group: Group | null = null;
    try {
        group = groupParam ? (JSON.parse(groupParam) as Group) : null;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (e) {
        group = null;
    }

    const original: Group = group ?? ({} as Group);

    const [form, setForm] = useState<Partial<Group>>({
        name: original.name,
        type: original.type,
        rating: original.rating,
        created_at: original.created_at,
    });

    const {addGameToGroup, removeGameFromGroup, getGamesInGroup, updateGroup, removeGroup} = useGroups();
    const gamesInGroup: string[] = group ? getGamesInGroup(group.id) : [];
    const {games: allGames} = useUserGames();
    const {activeSource} = useLocalMode();

    const {add, remove, isSelected, toggle} = useMembershipChanges(gamesInGroup);
    const save = useFormSave(form.name !== original.name || form.type !== original.type ||
        (form.rating ?? null) !== (original.rating ?? null) || !!add.length || !!remove.length);
    const list = useRef<FlatList<Game>>(null);
    const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
    const [attempted, setAttempted] = useState(false);
    function storageError(error: unknown) {
        save.unlock();
        Alert.alert(tr("editGame.errorTitle"), tr(saveError(error, activeSource === "local")));
    }

    const [showAll, setShowAll] = useState(false);
    const visibleGames = showAll ? allGames : allGames.slice(0, 5);

    const handleSave = async () => {
        setAttempted(true);
        if (!form.name?.trim()) {
            list.current?.scrollToOffset({offset: 0, animated: false});
            nameInput.current?.focus();
            return;
        }
        if (!save.begin()) return;
        const local = activeSource === "local";
        try {
            await updateGroup(original.id, {name: form.name.trim(), type: form.type, rating: form.rating ?? null},
                local ? {add, remove} : undefined);
            await save.finish(local ? [] : [
                ...remove.map(id => () => removeGameFromGroup(id, original.id)),
                ...add.map(id => () => addGameToGroup(id, original.id)),
            ]);
        } catch (error) {
            storageError(error);
        }
    };

    const handleDelete = () => {
        Alert.alert(
            tr('editGroup.deleteTitle'),
            tr('editGroup.deleteMessage', {name: original.name}),
            [
                {text: tr('common.cancel'), style: 'cancel'},
                {
                    text: tr('common.delete'),
                    style: 'destructive',
                    onPress: async () => {
                        try {
                            if (!save.begin()) return;
                            await removeGroup(original.id);
                            save.close(false);
                        } catch (error) {
                            storageError(error);
                        }
                    }
                },
            ]
        );
    }

    const typeGroups = ["Collection", "Trilogy", "Franchise"];

    const patch = (key: keyof Group, value: any) => setForm(prev => ({...prev, [key]: value}));

    if (!group) {
        return <Text style={{color: t.text, padding: 16}}>{tr('editGroup.notFound')}</Text>;
    } else {
        return (
            <FlatList ref={list} pointerEvents={save.saving ? "none" : "auto"} keyboardDismissMode="interactive"
                contentContainerStyle={[screenContent.form, {padding: 8}]}
                style={{backgroundColor: t.backgroundModal}}
                contentInsetAdjustmentBehavior="automatic"
                automaticallyAdjustContentInsets={true}
                keyboardShouldPersistTaps="handled"
                automaticallyAdjustKeyboardInsets={true}
                data={visibleGames}
                keyExtractor={game => game.db_id ?? game.game_id}
                ListHeaderComponent={
                    <View style={styles.section}>
                        {attempted && !form.name?.trim() && <Text accessibilityRole="alert" style={{color: t.destructive}}>{tr("addGroup.nameMissingMsg")}</Text>}
                        <View style={{flexDirection: 'column', gap: 8, paddingVertical: 8}}>
                            <View style={{flexDirection: 'row', gap: 8, paddingVertical: 8}}>
                                <Text style={[styles.label, {color: t.text, paddingTop: 8}]}>{tr('editGroup.nameLabel')}</Text>
                                <TextInput ref={nameInput} editable={!save.saving} style={[styles.titleInput, {
                                    flex: 1,
                                    color: t.text,
                                    backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'
                                }]}
                                           value={form.name ?? ''}
                                           onChangeText={v => patch('name', v)}
                                           placeholder={tr('editGroup.namePlaceholder')}
                                           placeholderTextColor={t.secondaryText}
                                           textAlignVertical="top"/>
                            </View>
                            <View style={{flexDirection: 'row', gap: 8, paddingVertical: 8}}>
                                <Text style={[styles.label, {color: t.text}]}>{tr('editGroup.typeLabel')}</Text>
                                <SelectMenu
                                    label={form.type}
                                    options={typeGroups.map(type => ({label: type, value: type}))}
                                    selected={form.type}
                                    onSelect={value => patch('type', value)}
                                />
                            </View>
                            <View style={{flexDirection: 'row', gap: 8, paddingVertical: 8}}>
                                <Text style={[styles.label, {color: t.text, paddingTop: 6}]}>{tr('editGroup.ratingLabel')}</Text>
                                {[1, 2, 3, 4, 5].map(star => (
                                    <Pressable key={star}
                                               onPress={() => patch('rating', star === form.rating ? undefined : star)} //OCJENA GRUPE
                                               hitSlop={8}>
                                        <SymbolView
                                            name={star <= (form.rating ?? 0) ? 'star.fill' : 'star'}
                                            style={{width: 32, height: 32}}
                                            tintColor={star <= (form.rating ?? 0) ? '#FF9F0A' : t.secondaryText}
                                        />
                                    </Pressable>
                                ))}
                            </View>
                        </View>
                        <View style={styles.gamesHeader}>
                            <Text style={[styles.label, {color: t.text}]}>{tr('editGroup.gamesLabel')}</Text>
                        </View>
                    </View>
                }
                renderItem={({item: game}) => {
                    const id = game.db_id ?? game.game_id;
                    const isInGroup = isSelected(id);
                    return (
                        <Pressable
                            onPress={() => {
                                toggle(id);
                                if (Platform.OS === 'ios') {
                                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                                }
                            }}
                            style={[styles.gameRow, {
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                paddingVertical: 10,
                                paddingHorizontal: 12,
                                borderRadius: 10,
                                backgroundColor: isInGroup
                                    ? (theme === 'dark' ? '#1C3A2F' : '#D1FAE5')
                                    : (theme === 'dark' ? '#2C2C2E' : '#E5E5EA'),
                            }]}
                        >
                            <Text
                                style={[{flexShrink: 1, fontSize: 14, fontWeight: "bold", color: t.text}]}>{game.title}{game.platform ? " · " + game.platform : ""}</Text>
                            {isInGroup && <SymbolView name="checkmark" style={{width: 20, height: 20}}
                                                      tintColor={t.accent}/>}
                        </Pressable>
                    );
                }}
                ListFooterComponent={
                    <View style={styles.gamesFooter}>
                        {allGames.length > 5 && (
                            <Pressable
                                onPress={() => setShowAll(prev => !prev)}
                                style={{paddingVertical: 10, alignItems: 'center'}}
                            >
                                <Text style={{color: t.accent, flexShrink: 1, fontSize: 14, fontWeight: '600'}}>
                                    {showAll ? tr('editGroup.showLess') : tr('editGroup.showMore', {count: allGames.length - 5})}
                                </Text>
                            </Pressable>
                        )}
                        <Pressable
                            disabled={save.saving} onPress={handleSave}
                            accessibilityLabel={tr('editGroup.saveA11y')}
                            style={[styles.saveButton, {backgroundColor: t.accent}]}
                        >
                            {save.saving ? <ActivityIndicator color="#fff"/> : <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>{tr('editGroup.saveLabel')}</Text>}
                        </Pressable>

                        <Pressable
                            disabled={save.saving} onPress={handleDelete}
                            accessibilityLabel={tr('editGroup.deleteA11y')}
                            style={[styles.saveButton, {backgroundColor: t.destructive}]}
                        >
                            <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>{tr('editGroup.deleteLabel')}</Text>
                        </Pressable>
                    </View>
                }
            />
        )
    }
}

const styles = StyleSheet.create({
    container: {flex: 1},
    scroll: {flex: 1},
    gameRow: {marginHorizontal: 16, marginBottom: 12},
    gamesHeader: {paddingTop: 8, marginBottom: 8},
    gamesFooter: {marginHorizontal: 16, gap: 8, paddingBottom: 8},
    section: {
        marginHorizontal: 16,
        marginTop: 10,
        gap: 8,
    },
    sectionTitle: {
        fontSize: 13,
        fontWeight: '600',
        letterSpacing: 0.5,
        textTransform: 'uppercase',
        marginBottom: 4,
    },
    label: {
        fontSize: 18,
        fontWeight: '700',
    },
    input: {
        borderRadius: 10,
        padding: 12,
        fontSize: 16,
    },
    numInput: {
        borderRadius: 10,
        padding: 12,
        fontSize: 16,
        width: 80,
        textAlign: 'center',
    },
    titleInput: {
        borderRadius: 10,
        padding: 12,
        fontSize: 15,
        //  minHeight: 100,
    },
    statusRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    statusPill: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 20,
    },
    statusPillText: {
        fontSize: 13,
        fontWeight: '700',
    },
    dateButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        borderRadius: 10,
        padding: 12,
    },
    saveButton: {
        margin: 16,
        padding: 16,
        borderRadius: 24,
        alignItems: 'center',
        marginBottom: 32,
    },
    saveButtonText: {
        color: '#fff',
        fontSize: 17,
        fontWeight: '700',
    },
});
