import LocalGamePhotos from "@/components/LocalGamePhotos";
import type {LocalPhotoChanges} from "@/services/localDatabase";
import {ModalInput} from "@/components/AccountModal";
import {screenContent} from "@/constants/layout";
import {useLocalMode} from "@/context/localMode";
import {
    ActivityIndicator, Alert, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View
} from 'react-native';
import {useLocalSearchParams, useRouter} from "expo-router";
import {useTheme} from "@/context/theme";
import {Game} from "@/common/Game";
import {useCallback, useEffect, useRef, useState, type ComponentRef} from "react";
import {SymbolView} from "expo-symbols";
import DateTimePicker from "@react-native-community/datetimepicker";
import {GameNotFoundError, useUserGames} from "@/hooks/useUserGames";
import {useGroups} from "@/context/GroupsContext";
import {
    STATUS_CONFIG, GAME_STATUSES, calendarDate, datesForStatus, gameDate, localISODate,
    type DateOrigin, type GameStatus
} from "@/common/StatusCommons";
import * as Haptics from 'expo-haptics';
import {PROGRESS_MODES} from "@/common/ProgressSources";
import {useTranslation} from "react-i18next";
import SelectMenu from "@/components/SelectMenu";
import FormMessage from "@/components/FormMessage";
import QuickAmounts from "@/components/QuickAmounts";
import NumericInputAccessory from "@/components/NumericInputAccessory";
import {useUnsavedChanges} from "@/hooks/useUnsavedChanges";
import {incrementedInput, numericInputValue, quickProgressInput, sameIds, sameValue, validateGameForm, validationLabel, type GameFormErrors} from "@/utils/gameForm";
import {orderedPlatforms, progressModeForPlatform, progressSourceForMode, progressUnitForMode} from "@/utils/platforms";

export default function ModalEdit() {
    const {t: tr} = useTranslation();
    const {game: gameParam, focus} = useLocalSearchParams<{game: string; focus?: string}>();
    const router = useRouter();
    const {theme, themeColors: t} = useTheme();
    const {updateGame} = useUserGames();
    const {activeSource, document} = useLocalMode();
    const isLocal = activeSource === "local";
    const progressModes = isLocal ? [...PROGRESS_MODES, ...document?.trackers ?? []] : PROGRESS_MODES;
    const {groups, addGameToGroup, removeGameFromGroup, getGroupsForGame, isLoading: groupsLoading} = useGroups();
    const original: Game = (() => {
        try {
            return gameParam ? JSON.parse(gameParam) : {};
        } catch {
            return {};
        }
    })();
    const [initialGroups, setInitialGroups] = useState(() => getGroupsForGame(original.db_id ?? original.game_id).map(group => group.id));
    const groupsInitializedRef = useRef(!groupsLoading);
    const groupsEditedRef = useRef(false);
    const savingRef = useRef(false);
    const savedRef = useRef(false);
    const pendingGroupsRef = useRef<{add: string[]; remove: string[]}>({add: [], remove: []});
    const dateOrigins = useRef<{start: DateOrigin; end: DateOrigin}>({
        start: original.start_date ? "saved" : "empty",
        end: original.end_date ? "saved" : "empty",
    });
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
    const titleRef = useRef<ComponentRef<typeof TextInput>>(null);
    const playtimeRef = useRef<ComponentRef<typeof TextInput>>(null);
    const earnedRef = useRef<ComponentRef<typeof TextInput>>(null);
    const notesRef = useRef<ComponentRef<typeof TextInput>>(null);
    const fieldPositions = useRef<Record<string, number>>({});
    const sectionPosition = useRef(0);
    const [saving, setSaving] = useState(false);
    const [partial, setPartial] = useState(false);
    const [errors, setErrors] = useState<GameFormErrors>({});
    const [picking, setPicking] = useState(false);
    const [photos, setPhotos] = useState<LocalPhotoChanges>({added: [], removed: []});
    const [form, setForm] = useState<Partial<Game>>({
        title: original.title,
        status: original.status && GAME_STATUSES.includes(original.status) ? original.status : undefined,
        rating: original.rating,
        play_time: original.play_time,
        notes: original.notes,
        start_date: calendarDate(original.start_date),
        end_date: calendarDate(original.end_date),
        progress_value: original.progress_value,
        progress_total: original.progress_total,
        platform: original.platform,
        progress_mode: original.progress_mode,
        progress_unit: original.progress_unit,
        progress_source: original.progress_source,
    });
    const [numeric, setNumeric] = useState({
        playtime: original.play_time?.toString() ?? "",
        earned: original.progress_value?.toString() ?? "",
        total: original.progress_total?.toString() ?? "100",
    });
    const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>(initialGroups);
    const [initialSnapshot] = useState(() => ({form, numeric, photos}));
    const dirty = !sameValue({form, numeric, photos}, initialSnapshot) || !sameIds(selectedGroupIds, initialGroups);
    const allowClose = useUnsavedChanges(dirty, saving);
    const editorsLocked = partial || saving || picking;
    const platforms = isLocal
        ? orderedPlatforms([...new Set([...(document?.platforms ?? []), ...(original.platform ? [original.platform] : [])])], [])
        : orderedPlatforms([
            'PlayStation 5', 'PlayStation 4', 'Xbox Series X/S', 'Xbox One',
            'Nintendo Switch', 'Nintendo Switch 2', 'PC', 'iOS', 'Android', 'Other'
        ], []);

    useEffect(() => {
        if (groupsLoading || groupsInitializedRef.current) return;
        groupsInitializedRef.current = true;
        const loaded = getGroupsForGame(original.db_id ?? original.game_id).map(group => group.id);
        setInitialGroups(loaded);
        if (!groupsEditedRef.current) setSelectedGroupIds(loaded);
    }, [getGroupsForGame, groupsLoading, original.db_id, original.game_id]);

    const scrollToField = useCallback((field: string) => {
        const y = fieldPositions.current[field];
        if (y === undefined) return;
        scrollRef.current?.scrollTo({y: Math.max(0, sectionPosition.current + y - 12), animated: true});
    }, []);

    useEffect(() => {
        if (!focus) return;
        const timer = setTimeout(() => {
            if (focus === "playtime") playtimeRef.current?.focus();
            if (focus === "progress") earnedRef.current?.focus();
            if (focus === "notes") notesRef.current?.focus();
            scrollToField(focus);
        }, 250);
        return () => clearTimeout(timer);
    }, [focus, scrollToField]);

    const patch = (key: keyof Game, value: unknown) => {
        setForm(prev => ({...prev, [key]: value}));
        setErrors(prev => ({...prev, [key === "play_time" ? "playtime" : key === "progress_value" || key === "progress_total" ? "progress" : key]: undefined}));
    };
    const clearError = (key: keyof GameFormErrors) => setErrors(prev => ({...prev, [key]: undefined}));
    const changeDate = (key: "start_date" | "end_date", value?: string) => {
        dateOrigins.current[key === "start_date" ? "start" : "end"] = "manual";
        patch(key, calendarDate(value));
        clearError("dates");
    };
    const changeStatus = (value: string) => {
        const next = value as GameStatus;
        setForm(prev => {
            const dates = datesForStatus(prev.status, next, {
                start_date: prev.start_date,
                end_date: prev.end_date,
                startOrigin: dateOrigins.current.start,
                endOrigin: dateOrigins.current.end,
            });
            dateOrigins.current = {start: dates.startOrigin, end: dates.endOrigin};
            return {...prev, status: next, start_date: dates.start_date, end_date: dates.end_date};
        });
        clearError("status");
        clearError("dates");
    };
    const changePlatform = (value: string) => {
        if (value === form.platform) return;
        const mode = progressModeForPlatform(value);
        setForm(prev => ({
            ...prev,
            platform: value,
            progress_mode: mode,
            progress_unit: progressUnitForMode(mode),
            progress_source: value,
            progress_value: undefined,
            progress_total: 100,
        }));
        setNumeric(prev => ({...prev, earned: "", total: "100"}));
        clearError("platform");
        clearError("progress");
    };
    const changeProgressMode = (value: string) => {
        const mode = value as Game["progress_mode"];
        setForm(prev => ({...prev, progress_mode: mode, progress_unit: progressUnitForMode(mode),
            progress_source: progressSourceForMode(prev.platform, mode)}));
        clearError("progress");
    };
    const candidate = (): Partial<Game> => ({
        ...form,
        play_time: numeric.playtime.trim() ? numericInputValue(numeric.playtime) : undefined,
        progress_value: numeric.earned.trim() ? numericInputValue(numeric.earned, true) : undefined,
        progress_total: numeric.total.trim() ? numericInputValue(numeric.total, true) : undefined,
    });
    const validate = () => {
        const values = candidate();
        const next = validateGameForm(values, {manual: isLocal, platformRequired: false, local: isLocal});
        if (numeric.playtime.trim() && values.play_time === undefined) next.playtime = "editGame.playtimeError";
        if ((numeric.earned.trim() && values.progress_value === undefined) || (numeric.total.trim() && values.progress_total === undefined)) {
            next.progress = "editGame.achievementsError";
        }
        setErrors(next);
        const first = (["title", "dates", "platform", "progress", "playtime", "status"] as const).find(key => next[key]);
        if (first === "title") titleRef.current?.focus();
        if (first === "progress") earnedRef.current?.focus();
        if (first === "playtime") playtimeRef.current?.focus();
        if (first) scrollToField(first);
        return Object.keys(next).length === 0;
    };
    const finish = () => {
        allowClose();
        if (Platform.OS === "ios") Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => {});
        router.back();
    };
    const retryGroups = async (changes: {add: string[]; remove: string[]}) => {
        const failed = {add: [] as string[], remove: [] as string[]};
        const gameId = original.db_id ?? original.game_id;
        for (const id of changes.remove) {
            try {
                await removeGameFromGroup(gameId, id);
            } catch {
                failed.remove.push(id);
            }
        }
        for (const id of changes.add) {
            try {
                await addGameToGroup(gameId, id);
            } catch {
                failed.add.push(id);
            }
        }
        pendingGroupsRef.current = failed;
        setPartial(failed.add.length + failed.remove.length > 0);
        if (failed.add.length + failed.remove.length) {
            Alert.alert(tr("editGame.errorTitle"), tr("editGame.partialGroupError"));
        } else {
            savedRef.current = false;
            finish();
        }
    };
    const handleSave = async () => {
        if (savingRef.current || picking || groupsLoading) return;
        if (savedRef.current) {
            savingRef.current = true;
            setSaving(true);
            try {
                await retryGroups(pendingGroupsRef.current);
            } finally {
                savingRef.current = false;
                setSaving(false);
            }
            return;
        }
        if (!validate()) return;
        if (!original.db_id) {
            Alert.alert(tr("gameDetails.notFound"));
            return;
        }
        const values = candidate();
        const toRemove = initialGroups.filter(id => !selectedGroupIds.includes(id));
        const toAdd = selectedGroupIds.filter(id => !initialGroups.includes(id));
        savingRef.current = true;
        setSaving(true);
        setPartial(false);
        try {
            if (isLocal) {
                await updateGame(original.db_id, {...values, title: values.title?.trim()}, {add: toAdd, remove: toRemove}, photos);
                finish();
                return;
            }
            const {title: _title, ...changes} = values;
            await updateGame(original.db_id, changes);
            savedRef.current = true;
            pendingGroupsRef.current = {add: toAdd, remove: toRemove};
            await retryGroups(pendingGroupsRef.current);
        } catch (error) {
            savedRef.current = false;
            if (error instanceof GameNotFoundError) {
                Alert.alert(tr("gameDetails.notFound"), tr("editGame.gameRemoved"), [{text: "OK", onPress: () => {
                    allowClose();
                    router.back();
                }}]);
            } else {
                Alert.alert(tr("editGame.errorTitle"), tr(isLocal ? "screens.localMode.storageError" : "editGame.saveError"));
            }
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };

    return (
        <ScrollView ref={scrollRef} contentContainerStyle={[screenContent.form, {gap: 10, padding: 8}]}
                    style={{backgroundColor: t.backgroundModal}} contentInsetAdjustmentBehavior="automatic"
                    automaticallyAdjustContentInsets keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
                    automaticallyAdjustKeyboardInsets>
            <View style={styles.section} onLayout={event => { sectionPosition.current = event.nativeEvent.layout.y; }}>
                <View pointerEvents={partial || saving || picking ? "none" : "auto"} style={{gap: 8, opacity: partial || saving ? 0.6 : 1}}>
                {isLocal && <ModalInput ref={titleRef} value={form.title} onChangeText={text => patch("title", text)}
                    onLayout={event => { fieldPositions.current.title = event.nativeEvent.layout.y; }}
                    accessibilityLabel={validationLabel(tr("screens.localMode.gameTitle"), errors.title, tr)}
                    placeholder={tr("screens.localMode.gameTitle")} maxLength={160} editable={!editorsLocked}/>}
                {errors.title ? <FormMessage>{tr(errors.title)}</FormMessage> : null}
                <View style={styles.row} onLayout={event => { fieldPositions.current.rating = event.nativeEvent.layout.y; }}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.ratingLabel')}</Text>
                    {[1, 2, 3, 4, 5].map(star => <Pressable key={star} accessibilityRole="button" disabled={editorsLocked}
                        accessibilityState={{disabled: editorsLocked}} accessibilityLabel={tr("editGame.ratingValue", {rating: star})}
                        onPress={() => patch('rating', star === form.rating ? undefined : star)} hitSlop={8} style={styles.iconButton}>
                        <SymbolView accessible={false} name={star <= (form.rating ?? 0) ? 'star.fill' : 'star'} style={{width: 32, height: 32}}
                            tintColor={star <= (form.rating ?? 0) ? '#FF9F0A' : t.secondaryText}/>
                    </Pressable>)}
                </View>
                <View style={styles.dateRow} onLayout={event => { fieldPositions.current.dates = event.nativeEvent.layout.y; }}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.startDateLabel')}</Text>
                    {form.start_date ? <>
                        <DateTimePicker disabled={editorsLocked} accessibilityLabel={validationLabel(tr('editGame.startDateLabel'), errors.dates, tr)} value={gameDate(form.start_date)} mode="date" display="compact"
                            onValueChange={(_e, date) => changeDate("start_date", localISODate(date))} maximumDate={new Date()}/>
                        <Pressable accessibilityRole="button" disabled={editorsLocked} accessibilityLabel={tr("editGame.removeStartDate")} onPress={() => changeDate("start_date")} style={styles.iconButton}>
                            <SymbolView name="minus.circle" style={{width: 22, height: 22}} tintColor={t.secondaryText}/>
                        </Pressable>
                    </> : <Pressable accessibilityRole="button" disabled={editorsLocked} accessibilityLabel={validationLabel(tr('editGame.addDate'), errors.dates, tr)} onPress={() => changeDate("start_date", localISODate())} style={styles.iconButton}>
                        <SymbolView name="plus.circle" style={{width: 20, height: 20}} tintColor={t.accent}/>
                        <Text style={{color: t.accent}}>{tr('editGame.addDate')}</Text>
                    </Pressable>}
                </View>
                <View style={styles.dateRow}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.endDateLabel')}</Text>
                    {form.end_date ? <>
                        <DateTimePicker disabled={editorsLocked} accessibilityLabel={validationLabel(tr('editGame.endDateLabel'), errors.dates, tr)} value={gameDate(form.end_date)} mode="date" display="compact"
                            onValueChange={(_e, date) => changeDate("end_date", localISODate(date))} maximumDate={new Date()}/>
                        <Pressable accessibilityRole="button" disabled={editorsLocked} accessibilityLabel={tr("editGame.removeEndDate")} onPress={() => changeDate("end_date")} style={styles.iconButton}>
                            <SymbolView name="minus.circle" style={{width: 22, height: 22}} tintColor={t.secondaryText}/>
                        </Pressable>
                    </> : <Pressable accessibilityRole="button" disabled={editorsLocked} accessibilityLabel={validationLabel(tr('editGame.addDate'), errors.dates, tr)} onPress={() => changeDate("end_date", localISODate())} style={styles.iconButton}>
                        <SymbolView name="plus.circle" style={{width: 20, height: 20}} tintColor={t.accent}/>
                        <Text style={{color: t.accent}}>{tr('editGame.addDate')}</Text>
                    </Pressable>}
                </View>
                {errors.dates ? <FormMessage>{tr(errors.dates)}</FormMessage> : null}
                <View style={styles.row} onLayout={event => { fieldPositions.current.platform = event.nativeEvent.layout.y; }}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.platformLabel')}</Text>
                    <SelectMenu label={form.platform ?? tr('editGame.platformDefault')}
                        options={platforms.map(p => ({label: isLocal && p === "Other" ? tr("screens.localMode.otherPlatform") : p, value: p}))}
                        selected={form.platform} onSelect={changePlatform} disabled={editorsLocked}
                        accessibilityLabel={validationLabel(tr('editGame.platformLabel'), errors.platform, tr)}/>
                </View>
                <View style={styles.row}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.progressLabel')}</Text>
                    <SelectMenu label={form.progress_mode ? progressModes.find(m => m.key === form.progress_mode)?.label : tr('editGame.progressDefault')}
                        options={progressModes.map(m => ({label: m.label, value: m.key}))} selected={form.progress_mode}
                        onSelect={changeProgressMode} disabled={editorsLocked}
                        accessibilityLabel={validationLabel(tr('editGame.progressLabel'), errors.progress, tr)}/>
                </View>
                <View style={styles.row} onLayout={event => { fieldPositions.current.progress = event.nativeEvent.layout.y; }}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.achievementsLabel')}</Text>
                    <TextInput ref={earnedRef} editable={!editorsLocked} accessibilityLabel={validationLabel(tr('editGame.achievementsLabel'), errors.progress, tr)}
                               style={[styles.numInput, {color: t.text, backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'}]}
                               value={numeric.earned} onChangeText={value => {setNumeric(prev => ({...prev, earned: value})); clearError("progress");}}
                               keyboardType="number-pad" inputAccessoryViewID="game-numeric-done" returnKeyType="done" onSubmitEditing={Keyboard.dismiss}
                               placeholder={tr('editGame.achievementPlaceholder')} placeholderTextColor={t.secondaryText} maxLength={6}/>
                    <Text style={{color: t.secondaryText, fontSize: 18}}>/</Text>
                    <TextInput editable={!editorsLocked} accessibilityLabel={validationLabel(tr('editGame.achievementsLabel'), errors.progress, tr)}
                               style={[styles.numInput, {color: t.text, backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'}]}
                               value={numeric.total} onChangeText={value => {setNumeric(prev => ({...prev, total: value})); clearError("progress");}}
                               keyboardType="number-pad" inputAccessoryViewID="game-numeric-done" returnKeyType="done" onSubmitEditing={Keyboard.dismiss}
                               placeholder={tr('editGame.achievementPlaceholder')} placeholderTextColor={t.secondaryText} maxLength={6}/>
                </View>
                {form.progress_mode && form.progress_mode !== "leaderboard_rank" ? <QuickAmounts disabled={editorsLocked} label={tr("editGame.quickProgress")} values={["+1", "+5", "100%"]}
                    onSelect={value => {
                        const next = quickProgressInput(numeric.earned, numeric.total, value === "100%" ? "100%" : Number(value.replace("+", "")));
                        if (next === null || next === undefined) {
                            setErrors(prev => ({...prev, progress: "editGame.achievementsError"}));
                            return;
                        }
                        setNumeric(prev => ({...prev, earned: String(next)}));
                        clearError("progress");
                    }}/> : null}
                {errors.progress ? <FormMessage>{tr(errors.progress)}</FormMessage> : null}
                <View style={styles.row} onLayout={event => { fieldPositions.current.playtime = event.nativeEvent.layout.y; }}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.playtimeLabel')}</Text>
                    <TextInput ref={playtimeRef} editable={!editorsLocked} accessibilityLabel={validationLabel(tr('editGame.playtimeLabel'), errors.playtime, tr)}
                               style={[styles.input, {color: t.text, backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'}]}
                               value={numeric.playtime} onChangeText={value => {setNumeric(prev => ({...prev, playtime: value})); clearError("playtime");}}
                               keyboardType="decimal-pad" inputAccessoryViewID="game-numeric-done" returnKeyType="done" onSubmitEditing={Keyboard.dismiss}
                               placeholder={tr('editGame.playtimePlaceholder')} placeholderTextColor={t.secondaryText}/>
                </View>
                <QuickAmounts disabled={editorsLocked} label={tr("editGame.quickPlaytime")} values={["+1 h", "+5 h", "+10 h"]} onSelect={value => {
                    const amount = Number(value.replace("+", "").replace(" h", ""));
                    const next = incrementedInput(numeric.playtime, amount);
                    if (next === null) {
                        setErrors(prev => ({...prev, playtime: "editGame.playtimeError"}));
                        return;
                    }
                    setNumeric(prev => ({...prev, playtime: String(next)}));
                    clearError("playtime");
                }}/>
                {errors.playtime ? <FormMessage>{tr(errors.playtime)}</FormMessage> : null}
                <View style={{flexDirection: 'column', gap: 6, paddingVertical: 8}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.groupsSection')}</Text>
                    <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 6}}>
                        {groups.map(group => {
                            const selected = selectedGroupIds.includes(group.id);
                            return <Pressable key={group.id} accessibilityRole="button" disabled={editorsLocked} accessibilityState={{selected, disabled: editorsLocked}}
                                onPress={() => {
                                    groupsEditedRef.current = true;
                                    setSelectedGroupIds(prev => prev.includes(group.id) ? prev.filter(id => id !== group.id) : [...prev, group.id]);
                                }}
                                style={{flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16,
                                    backgroundColor: selected ? t.accent : (theme === 'dark' ? '#2C2C2E' : '#E5E5EA')}}>
                                <Text style={{color: selected ? '#fff' : t.text, fontSize: 13, fontWeight: '600'}}>{group.name}</Text>
                                {selected && <SymbolView name="checkmark" style={{width: 14, height: 14}} tintColor="#fff"/>}
                            </Pressable>;
                        })}
                    </View>
                </View>
                <View style={styles.row} onLayout={event => { fieldPositions.current.status = event.nativeEvent.layout.y; }}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.statusLabel')}</Text>
                    <SelectMenu label={form.status ? STATUS_CONFIG[form.status].label : tr('editGame.statusDefault')}
                        options={GAME_STATUSES.map(status => ({label: STATUS_CONFIG[status].label, value: status}))}
                        selected={form.status} onSelect={changeStatus} disabled={editorsLocked}
                        accessibilityLabel={validationLabel(tr('editGame.statusLabel'), errors.status, tr)}/>
                </View>
                {errors.status ? <FormMessage>{tr(errors.status)}</FormMessage> : null}
                {isLocal && <LocalGamePhotos gameId={original.db_id} changes={photos} onChange={setPhotos}
                                                                  picking={picking} setPicking={setPicking} saving={saving}/>}
                <Text style={[styles.label, {color: t.text}]}>{tr('editGame.notesLabel')}</Text>
                <TextInput ref={notesRef} editable={!editorsLocked} style={[styles.notesInput, {color: t.text, backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'}]}
                           onLayout={event => { fieldPositions.current.notes = event.nativeEvent.layout.y; }}
                           value={form.notes ?? ''} onChangeText={value => patch('notes', value)} multiline numberOfLines={10}
                           placeholder={tr('editGame.notesPlaceholder')} placeholderTextColor={t.secondaryText} textAlignVertical="top"/>
                </View>
                {partial ? <FormMessage>{tr("editGame.partialGroupError")}</FormMessage> : null}
                <Pressable onPress={handleSave} disabled={saving || picking || groupsLoading} accessibilityRole="button"
                    accessibilityLabel={tr(partial ? "editGame.retryGroups" : "editGame.saveA11y")}
                    accessibilityState={{disabled: saving || picking || groupsLoading, busy: saving || groupsLoading}}
                    style={[styles.saveButton, {backgroundColor: t.accent, opacity: saving || picking || groupsLoading ? 0.65 : 1}]}>
                    {saving || groupsLoading ? <ActivityIndicator color="#fff"/> : <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>
                        {tr(partial ? "editGame.retryGroups" : "editGame.saveLabel")}</Text>}
                </Pressable>
            </View>
            <NumericInputAccessory/>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    section: {marginHorizontal: 16, marginTop: 10, gap: 8},
    label: {fontSize: 18, fontWeight: '700', flexShrink: 1},
    row: {flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", paddingVertical: 4},
    dateRow: {flexDirection: 'row', gap: 8, paddingVertical: 8, alignItems: 'center', flexWrap: "wrap"},
    iconButton: {minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 4},
    input: {borderRadius: 10, padding: 12, fontSize: 16, flex: 1, minWidth: 120, minHeight: 44},
    numInput: {borderRadius: 10, padding: 12, fontSize: 16, minWidth: 60, maxWidth: 90, minHeight: 44, textAlign: 'center'},
    notesInput: {borderRadius: 10, padding: 12, fontSize: 15, minHeight: 100},
    saveButton: {margin: 16, padding: 16, borderRadius: 24, alignItems: 'center', marginBottom: 32, minHeight: 52},
});
