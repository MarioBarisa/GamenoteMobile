import {useFormSave, useMembershipChanges, saveError} from "@/hooks/useFormSave";
import {useLocalMode} from "@/context/localMode";
import {screenContent} from "@/constants/layout";
import {useTheme} from "@/context/theme";
import {Stack} from "expo-router";
import {ActivityIndicator, Alert, Platform, Pressable, FlatList, StyleSheet, Text, TextInput, View} from "react-native";
import type {Game} from "@/common/Game";
import {Group} from "@/common/groups";
import {SymbolView} from "expo-symbols";
import {useImpact} from "@/hooks/useImpact";
import {type ComponentRef, useRef, useState} from "react";
import {useGroups} from "@/context/GroupsContext";
import {useAuth} from "@/context/auth";
import {useUserGames} from "@/hooks/useUserGames";
import {useTranslation} from "react-i18next";
import SelectMenu from "@/components/SelectMenu";
import GroupGameControls from "@/components/GroupGameControls";
import {groupGameId, useGroupGamePicker} from "@/hooks/useGroupGamePicker";


export default function AddGroupModal() {
    const impact = useImpact();
    const {t: tr, i18n} = useTranslation();
    const {theme, themeColors: t} = useTheme()
    const {addGroup, membershipOperations} = useGroups();
    const {user} = useAuth();
    const {confirmedGames: games, isLoading, error, refresh} = useUserGames();
    const {activeSource} = useLocalMode();
    const isLocal = activeSource === "local";

    const typeGroups = ["Collection", "Trilogy", "Franchise"];

    const [form, setForm] = useState<Partial<Group>>({
        name: '',
        type: typeGroups[0],
        rating: undefined,
        created_at: new Date().toISOString(),
    });

    const picker = useGroupGamePicker(games, i18n.language);
    const {add: selectedGameIds, isSelected: isGameSelected, toggle: toggleGame, setMany} =
        useMembershipChanges([], picker.availableIds);

    const patch = (key: keyof Group, value: any) => setForm(prev => ({...prev, [key]: value}));

    const save = useFormSave(!!form.name || !!form.rating || form.type !== typeGroups[0] || !!selectedGameIds.length);
    const list = useRef<FlatList<Game>>(null);
    const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
    const [attempted, setAttempted] = useState(false);
    function handleSaveError(error: unknown) {
        save.unlock();
        Alert.alert(tr("editGame.errorTitle"), tr(saveError(error, isLocal)));
    }

    const handleSave = async () => {
        setAttempted(true);
        if (!form.name?.trim()) {
            list.current?.scrollToOffset({offset: 0, animated: false});
            nameInput.current?.focus();
            return;
        }
        if (!save.begin()) return;
        try {
            const created = await addGroup({
                name: form.name.trim(),
                type: form.type ?? null,
                rating: form.rating ?? null,
                user_id: user?.id ?? '',
            }, isLocal ? selectedGameIds : undefined);

            if (!created) return handleSaveError(new Error("group"));
            await save.finish(isLocal ? [] : membershipOperations("group_id", created.id, selectedGameIds));
        } catch (error) {
            handleSaveError(error);
        }
    };

    return (
        <>
            <Stack.Screen options={{
                headerRight: () => (
                    <Pressable accessibilityRole="button" disabled={save.saving} hitSlop={8}
                        accessibilityLabel={tr('addGroup.saveA11y')}
                        accessibilityState={{disabled: save.saving}}
                        onPress={handleSave} style={styles.headerSave}>
                        {save.saving
                            ? <ActivityIndicator color={t.accent}/>
                            : <SymbolView name="checkmark" size={24} tintColor={t.accent}/>}
                    </Pressable>
                ),
            }}/>
            <FlatList ref={list} pointerEvents={save.saving ? "none" : "auto"} keyboardDismissMode="interactive"
                contentContainerStyle={[screenContent.form, {padding: 8}]}
                style={{backgroundColor: t.backgroundModal}}
                contentInsetAdjustmentBehavior="automatic"
                automaticallyAdjustContentInsets={true}
                keyboardShouldPersistTaps="handled"
                automaticallyAdjustKeyboardInsets={true}
                data={picker.visibleGames}
                keyExtractor={groupGameId}
                ListEmptyComponent={isLoading ? <ActivityIndicator color={t.accent}/> : error ? undefined :
                    <Text style={{color: t.secondaryText, textAlign: "center", padding: 16}}>
                        {tr(picker.filtersActive ? "ui.noMatch" : "search.rawgNoResults")}
                    </Text>}
                ListHeaderComponent={
                    <View style={styles.section}>
                            {attempted && !form.name?.trim() && <Text accessibilityRole="alert" style={{color: t.destructive}}>{tr("addGroup.nameMissingMsg")}</Text>}
                        <View style={{flexDirection: 'column', gap: 8, paddingVertical: 8}}>
                            <View style={{flexDirection: 'row', gap: 8, paddingVertical: 8}}>
                                <Text style={[styles.label, {color: t.text, paddingTop: 8}]}>{tr('addGroup.nameLabel')}</Text>
                                <TextInput ref={nameInput} editable={!save.saving}
                                    style={[styles.titleInput, {
                                        flex: 1,
                                        color: t.text,
                                        backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'
                                    }]}
                                    value={form.name ?? ''}
                                    onChangeText={v => patch('name', v)}
                                    placeholder={tr('addGroup.namePlaceholder')}
                                    placeholderTextColor={t.secondaryText}
                                    textAlignVertical="top"
                                />
                            </View>
                            <View style={{flexDirection: 'row', gap: 8, paddingVertical: 8}}>
                                <Text style={[styles.label, {color: t.text}]}>{tr('addGroup.typeLabel')}</Text>
                                <SelectMenu
                                    label={form.type}
                                    options={typeGroups.map(type => ({label: type, value: type}))}
                                    selected={form.type}
                                    onSelect={value => patch('type', value)}
                                />
                            </View>
                            <View style={{flexDirection: 'row', gap: 8, paddingVertical: 8}}>
                                <Text style={[styles.label, {color: t.text, paddingTop: 6}]}>{tr('addGroup.ratingLabel')}</Text>
                                {[1, 2, 3, 4, 5].map(star => (
                                    <Pressable
                                        key={star}
                                        onPress={() => patch('rating', star === form.rating ? undefined : star)}
                                        hitSlop={8}
                                    >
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
                            <Text style={[styles.label, {color: t.text}]}>{tr('addGroup.addGamesLabel')}</Text>
                        </View>
                        {error && <Pressable accessibilityRole="button" onPress={() => void refresh()}
                            style={{alignItems: "center", paddingVertical: 8}}>
                            <Text style={{color: t.secondaryText}}>{tr("ui.failed")}</Text>
                            <Text style={{color: t.accent}}>{tr("ui.retry")}</Text>
                        </Pressable>}
                        <GroupGameControls picker={picker} selectedIds={selectedGameIds}
                            onSelectedChange={setMany} saving={save.saving}/>
                    </View>
                }
                renderItem={({item: game}) => {
                    const id = groupGameId(game);
                    const isSelected = isGameSelected(id);

                    return (
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={[game.title, game.platform].filter(Boolean).join(", ")}
                            accessibilityState={{selected: isSelected}}
                            onPress={() => {
                                toggleGame(id);
                                if (Platform.OS === 'ios') {
                                    impact("light");
                                }
                            }}
                            style={[styles.gameRow, {
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                paddingVertical: 10,
                                paddingHorizontal: 12,
                                borderRadius: 10,
                                backgroundColor: isSelected
                                    ? (theme === 'dark' ? '#1C3A2F' : '#D1FAE5')
                                    : (theme === 'dark' ? '#2C2C2E' : '#E5E5EA'),
                            }]}
                        >
                            <Text style={{flexShrink: 1, fontSize: 14, fontWeight: '700', color: t.text}}>{game.title}{game.platform ? " · " + game.platform : ""}</Text>
                            {isSelected && (
                                <SymbolView
                                    name="checkmark"
                                    style={{width: 20, height: 20}}
                                    tintColor={t.accent}
                                />
                            )}
                        </Pressable>
                    );
                }}
                ListFooterComponent={
                    <View style={styles.gamesFooter}>
                        <Pressable
                            disabled={save.saving} onPress={handleSave}
                            accessibilityLabel={tr('addGroup.saveA11y')}
                            style={[styles.saveButton, {backgroundColor: t.accent}]}
                        >
                            {save.saving ? <ActivityIndicator color="#fff"/> : <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>{tr('addGroup.saveLabel')}</Text>}
                        </Pressable>
                    </View>
                }
            />
        </>
    );
}

const styles = StyleSheet.create({
    headerSave: {width: 44, height: 44, alignItems: "center", justifyContent: "center"},
    gamesFooter: {marginHorizontal: 16, gap: 8, paddingBottom: 8},
    gameRow: {marginHorizontal: 16, marginBottom: 12},
    gamesHeader: {paddingTop: 8, marginBottom: 8},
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
        padding: 16,
        borderRadius: 24,
        alignItems: 'center',
    },
    saveButtonText: {
        color: '#fff',
        fontSize: 17,
        fontWeight: '700',
    },
});
