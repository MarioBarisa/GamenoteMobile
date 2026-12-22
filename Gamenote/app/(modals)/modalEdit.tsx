import {parseParam} from "@/utils/catalog";
import {useFormSave, useMembershipChanges, saveError} from "@/hooks/useFormSave";
import {useGameForm} from "@/hooks/useGameForm";
import LocalGamePhotos from "@/components/LocalGamePhotos";
import type {LocalPhotoChanges} from "@/services/localDatabase";
import {ModalInput} from "@/components/AccountModal";
import {gameFormStyles as styles, screenContent} from "@/constants/layout";
import {useLocalMode} from "@/context/localMode";
import {
    ActivityIndicator, Alert,
    Pressable,
    ScrollView,
    Text,
    TextInput,
    View
} from 'react-native';
import {useLocalSearchParams} from "expo-router";
import {useTheme} from "@/context/theme";
import {Game} from "@/common/Game";
import {useState} from "react";
import {SymbolView} from "expo-symbols";
import {GameNotFoundError, useUserGames} from "@/hooks/useUserGames";
import {useGroups} from "@/context/GroupsContext";
import {
    STATUS_CONFIG, GAME_STATUSES, gameDate
} from "@/common/StatusCommons";
import {PROGRESS_MODES, type ProgressModeKey} from "@/common/ProgressSources";
import {useTranslation} from "react-i18next";
import SelectMenu from "@/components/SelectMenu";

export default function ModalEdit() {
    const {game: gameParam, target} = useLocalSearchParams<{ target?: string; game: string }>();
    const {games, isLoading} = useUserGames();
    const {t: tr} = useTranslation();
    const {themeColors: t} = useTheme();
    const recordId = parseParam(gameParam)?.db_id;
    const record = typeof recordId === "string" && recordId ? games.find(game => game.db_id === recordId) : undefined;
    if (!record) {
        if (isLoading) return <ActivityIndicator/>;
        return <Text style={{padding: 20, color: t.text}}>{tr("gameDetails.notFound")}</Text>;
    }
    return <EditGameForm key={recordId} record={record} target={target}/>;
}

function EditGameForm({record, target}: {record: Game; target?: string}) {
    const {t: tr, i18n} = useTranslation();
    const {theme, themeColors: t} = useTheme();
    const {updateGame} = useUserGames();
    const {activeSource, document} = useLocalMode();
    const progressModes = activeSource === "local" ? [...PROGRESS_MODES, ...document?.trackers ?? []] : PROGRESS_MODES;
    const {groups, membershipOperations, getGroupsForGame} = useGroups();

    const [original] = useState(record);

    const [picking, setPicking] = useState(false);
    const [photos, setPhotos] = useState<LocalPhotoChanges>({added: [], removed: []});
    const [form, setForm] = useState<Partial<Game>>({
        title: original.title,
        status: original.status && GAME_STATUSES.includes(original.status) ? original.status : undefined,
        rating: original.rating,
        play_time: original.play_time,
        notes: original.notes,
        start_date: original.start_date,
        end_date: original.end_date,
        progress_value: original.progress_value,
        progress_total: original.progress_total,
        platform: original.platform,
        progress_mode: original.progress_mode,
        progress_source: original.progress_source,
        progress_unit: original.progress_unit,
    });

    const patch = (key: keyof Game, value: any) => setForm(prev => ({...prev, [key]: value}));

    const initialGroupIds = getGroupsForGame(original.db_id ?? "").map(g => g.id);
    const {add: toAdd, remove: toRemove, isSelected, toggle} = useMembershipChanges(initialGroupIds);
    const local = activeSource === "local";
    const {setScroll, ...fields} = useGameForm(form, setForm, false, local, false, target);
    const save = useFormSave(fields.dirty || !!toRemove.length || !!toAdd.length ||
        !!photos.added.length || !!photos.removed.length || photos.poster !== undefined, picking);
    const {saving} = save;

    const handleSave = async () => {
        if (!fields.validate()) return;
        const id = original.db_id;
        if (!id) return Alert.alert(tr("gameDetails.notFound"));
        if (!save.begin()) return;
        try {
            const changes: Partial<Game> = {};
            for (const key of Object.keys(form) as (keyof Game)[]) {
                if (key === "title" && !local) continue;
                const value = key === "title" ? form.title?.trim() : form[key];
                if (value !== original[key]) Object.assign(changes, {[key]: value});
            }
            if (local) {
                await updateGame(id, changes, {add: toAdd, remove: toRemove}, photos, original);
                return save.close();
            }
            if (Object.keys(changes).length) await updateGame(id, changes);
            await save.finish(membershipOperations("game_id", id, toAdd, toRemove));
        } catch (error) {
            save.unlock();
            if (error instanceof GameNotFoundError) {
                Alert.alert(tr("gameDetails.notFound"), tr("editGame.gameRemoved"), [{text: "OK", onPress: () => save.close(false)}]);
            } else Alert.alert(tr("editGame.errorTitle"), tr(saveError(error, local)));
        }
    };

    const PLATFORMS = activeSource === "local" ? [...new Set([...(document?.platforms ?? []), ...(original.platform ? [original.platform] : [])])] : [
        'PlayStation 5', 'PlayStation 4',
        'Xbox Series X/S', 'Xbox One',
        'Nintendo Switch', 'Nintendo Switch 2',
        'PC', 'iOS', 'Android', 'Other'
    ] as const;

    return (
        <ScrollView ref={setScroll} scrollEnabled={!saving} keyboardDismissMode="interactive"
                    contentContainerStyle={[screenContent.form, styles.content]}
                    style={{backgroundColor: t.backgroundModal}}
                    contentInsetAdjustmentBehavior="automatic"
                    automaticallyAdjustContentInsets={true}
                    keyboardShouldPersistTaps="handled"
                    automaticallyAdjustKeyboardInsets={true}
        >
            <View style={[styles.card, {
                backgroundColor: t.card,
                borderColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA',
            }]}>
                {local ? (
                    <ModalInput {...fields.input("title")} editable={!saving} value={form.title}
                                onChangeText={value => patch("title", value)} maxLength={160}
                                accessibilityLabel={tr("screens.localMode.gameTitle")} placeholder={tr("screens.localMode.gameTitle")}/>
                ) : <Text style={[styles.title, {color: t.text}]}>{original.title}</Text>}
                {original.releaseDate ? (
                    <Text style={{color: t.secondaryText, fontSize: 14, marginTop: 4}}>
                        {gameDate(original.releaseDate)?.toLocaleDateString(i18n?.language) ?? original.releaseDate}
                    </Text>
                ) : null}
                {fields.error("title")}
            </View>
            <View pointerEvents={saving ? "none" : "auto"} onLayout={e => {fields.setSection(e.nativeEvent.layout.y);}} style={styles.section}>
                <View {...fields.row("rating")} style={styles.row}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.ratingLabel')}</Text>
                    <View style={[styles.controls, {gap: 0}]}>
                        {[1, 2, 3, 4, 5].map(star => (
                            <Pressable key={star}
                                       onPress={() => patch('rating', star === form.rating ? undefined : star)}
                                       accessibilityRole="button" accessibilityLabel={star + "/5"} accessibilityState={{selected: form.rating === star}} style={styles.star}>
                                <SymbolView
                                    name={star <= (form.rating ?? 0) ? 'star.fill' : 'star'}
                                    style={{width: 32, height: 32}}
                                    tintColor={star <= (form.rating ?? 0) ? '#FF9F0A' : t.secondaryText}
                                />
                            </Pressable>
                        ))}
                    </View>
                </View>
                <View {...fields.row("status")} style={styles.row}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.statusLabel')}</Text>
                    <SelectMenu
                        label={form.status ? STATUS_CONFIG[form.status].label : tr('editGame.statusDefault')}
                        options={GAME_STATUSES.map(status => ({label: STATUS_CONFIG[status].label, value: status}))}
                        selected={form.status}
                        onSelect={value => fields.changeStatus(value as NonNullable<Game["status"]>)}
                    />
                </View>
                {fields.error("status")}
                {(["start_date", "end_date"] as const).map(key => {
                    const label = tr(key === "start_date" ? "editGame.startDateLabel" : "editGame.endDateLabel");
                    return <View key={key} {...fields.row(key)} style={styles.row}>
                        <Text style={[styles.label, {color: t.text}]}>{label}</Text>
                        <View style={styles.controls}>
                            {fields.dateInput(key, label)}
                        </View>
                    </View>;
                })}
                {fields.error("end_date")}
                <View {...fields.row("platform")} style={styles.row}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.platformLabel')}</Text>
                    <SelectMenu
                        label={form.platform ?? tr('editGame.platformDefault')}
                        options={PLATFORMS.map(p => ({label: p, value: p}))}
                        selected={form.platform}
                        onSelect={value => fields.changeTracker(value)}
                    />
                </View>
                {fields.error("platform")}
                <View style={styles.row}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.progressLabel')}</Text>
                    <SelectMenu
                        label={form.progress_mode ? progressModes.find(m => m.key === form.progress_mode)?.label : tr('editGame.progressDefault')}
                        options={progressModes.map(m => ({label: m.label, value: m.key}))}
                        selected={form.progress_mode}
                        onSelect={value => fields.changeTracker(form.platform, value as ProgressModeKey)}
                    />
                </View>
                <View {...fields.row("progress")} style={styles.progressRow}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.achievementsLabel')}</Text>
                    <View style={styles.progressPair}>
                        <TextInput {...fields.input("progress")} accessibilityLabel={tr("editGame.achievementsLabel")} editable={!saving} style={[styles.numInput, {
                            color: t.text,
                            backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'
                        }]}
                                   value={form.progress_value?.toString() ?? ''}
                                   onChangeText={v => {
                                       if (/^\d*$/.test(v)) patch('progress_value', v === '' ? undefined : Number(v));
                                   }}
                                   maxFontSizeMultiplier={1.4} keyboardType="number-pad"
                                   placeholder={tr('editGame.achievementPlaceholder')}
                                   placeholderTextColor={t.secondaryText}
                                   maxLength={4}/>
                        <Text style={{color: t.secondaryText, fontSize: 18}}>/</Text>
                        <TextInput {...fields.input("total")} accessibilityLabel={tr("ui.total")} editable={!saving} style={[styles.numInput, {
                            color: t.text,
                            backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'
                        }]}
                                   value={form.progress_total?.toString() ?? ''}
                                   onChangeText={v => {
                                       if (/^\d*$/.test(v)) patch('progress_total', v === '' ? undefined : Number(v));
                                   }}
                                   maxFontSizeMultiplier={1.4} keyboardType="number-pad"
                                   placeholder={tr('editGame.achievementPlaceholder')}
                                   placeholderTextColor={t.secondaryText}
                                   maxLength={4}/>
                    </View>
                </View>
                {fields.error("progress")}
                <View {...fields.row("play_time")} style={styles.row}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.playtimeLabel')}</Text>
                    <View style={styles.hours}>
                        <TextInput {...fields.input("play_time")} accessibilityLabel={tr("editGame.playtimeLabel")} editable={!saving} style={[styles.input, {
                            color: t.text,
                            backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'
                        }]}
                                   value={fields.hours}
                                   onChangeText={fields.changeHours}
                                   keyboardType="decimal-pad" returnKeyType="done"
                                   placeholder={tr('editGame.playtimePlaceholder')}
                                   placeholderTextColor={t.secondaryText}/>
                        {fields.hourShortcuts(saving)}
                    </View>
                </View>
                {fields.error("play_time")}
                {activeSource === "local" && <LocalGamePhotos gameId={original.db_id} changes={photos} onChange={setPhotos}
                                                                  picking={picking} setPicking={setPicking} saving={saving}/>}
                {groups.length > 0 && <View style={{flexDirection: 'column', gap: 6, paddingVertical: 8}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.groupsSection')}</Text>
                    <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 6}}>
                        {groups.map(group => {
                            const selected = isSelected(group.id);
                            return (
                                <Pressable
                                    key={group.id} accessibilityRole="button" accessibilityState={{selected}}
                                    onPress={() => toggle(group.id)}
                                    style={{
                                        flexDirection: 'row',
                                        maxWidth: '100%',
                                        alignItems: 'center',
                                        gap: 4,
                                        paddingHorizontal: 12,
                                        paddingVertical: 6,
                                        borderRadius: 16,
                                        backgroundColor: selected ? t.accent : (theme === 'dark' ? '#2C2C2E' : '#E5E5EA'),
                                    }}
                                >
                                    <Text style={{flexShrink: 1, color: selected ? '#fff' : t.text, fontSize: 13, fontWeight: '600'}}>
                                        {group.name}
                                    </Text>
                                    {selected && (
                                        <SymbolView name="checkmark" style={{width: 14, height: 14}} tintColor="#fff"/>
                                    )}
                                </Pressable>
                            );
                        })}
                    </View>
                </View>}
                <Text style={[styles.label, {color: t.text}]}>{tr('editGame.notesLabel')}</Text>
                <TextInput {...fields.row("notes")} {...fields.input("notes")} accessibilityLabel={tr("editGame.notesLabel")} editable={!saving} style={[styles.notesInput, {
                    color: t.text,
                    backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'
                }]}
                           value={form.notes ?? ''}
                           onChangeText={v => patch('notes', v)}
                           multiline={true}
                           numberOfLines={10}
                           placeholder={tr('editGame.notesPlaceholder')}
                           placeholderTextColor={t.secondaryText}
                           textAlignVertical="top"/>
                <Pressable
                    onPress={handleSave}
                    disabled={saving || picking}
                    accessibilityRole="button" accessibilityLabel={tr('editGame.saveA11y')}
                    style={[styles.saveButton, {backgroundColor: t.accent}]}
                >
                    {saving ? <ActivityIndicator color="#fff"/> :
                        <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>{tr('editGame.saveLabel')}</Text>}
                </Pressable>
            </View>
        </ScrollView>
    );
}
