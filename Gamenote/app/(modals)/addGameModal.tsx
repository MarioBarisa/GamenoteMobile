import LocalGamePhotos from "@/components/LocalGamePhotos";
import type {LocalPhotoChanges} from "@/services/localDatabase";
import {ModalInput} from "@/components/AccountModal";
import {screenContent} from "@/constants/layout";
import {useLocalMode} from "@/context/localMode";
import {
    ActivityIndicator, Alert, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View
} from 'react-native';
import {useLocalSearchParams, useRouter} from "expo-router";
import {useTheme} from "@/context/theme";
import {Game} from "@/common/Game";
import {useEffect, useRef, useState, type ComponentRef} from "react";
import {SymbolView} from "expo-symbols";
import DateTimePicker from "@react-native-community/datetimepicker";
import {useUserGames} from "@/hooks/useUserGames";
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
import {incrementedInput, numericInputValue, quickProgressInput, sameValue, validateGameForm, validationLabel, type GameFormErrors} from "@/utils/gameForm";
import {canonicalPlatform, orderedPlatforms, progressModeForPlatform, progressSourceForMode, progressUnitForMode} from "@/utils/platforms";

export default function AddGameModal() {
    const {t: tr} = useTranslation();
    const {game: gameParam} = useLocalSearchParams<{game: string}>();
    const router = useRouter();
    const {theme, themeColors: t} = useTheme();
    const {addGame} = useUserGames();
    const {activeSource, document} = useLocalMode();
    const progressModes = activeSource === "local" ? [...PROGRESS_MODES, ...document?.trackers ?? []] : PROGRESS_MODES;
    const isLocal = activeSource === "local";
    const manual = isLocal && !gameParam;
    const {groups, addGameToGroup} = useGroups();
    const savingRef = useRef(false);
    const savedGameRef = useRef<Game | null>(null);
    const pendingGroupsRef = useRef<string[]>([]);
    const dateOrigins = useRef<{start: DateOrigin; end: DateOrigin}>({start: "empty", end: "empty"});
    const [saving, setSaving] = useState(false);
    const [partial, setPartial] = useState(false);
    const [errors, setErrors] = useState<GameFormErrors>({});
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
    const titleRef = useRef<ComponentRef<typeof TextInput>>(null);
    const earnedRef = useRef<ComponentRef<typeof TextInput>>(null);
    const playtimeRef = useRef<ComponentRef<typeof TextInput>>(null);
    const fieldPositions = useRef<Record<string, number>>({});
    const sectionPosition = useRef(0);
    const platformEditedRef = useRef(false);
    const progressEditedRef = useRef(false);

    const ravgGame: Partial<Game> & {catalogPlatforms?: string[]} = (() => {
        try {
            return gameParam ? JSON.parse(gameParam) : {};
        } catch {
            return {};
        }
    })();
    const availablePlatforms = isLocal ? document?.platforms ?? [] : [
        'PlayStation 5', 'PlayStation 4', 'Xbox Series X/S', 'Xbox One',
        'Nintendo Switch', 'Nintendo Switch 2', 'PC', 'iOS', 'Android', 'Other'
    ];
    const catalogPlatforms = ravgGame.catalogPlatforms ?? [];
    const platforms = orderedPlatforms(availablePlatforms, catalogPlatforms);
    const supportedPlatforms = [...new Set(catalogPlatforms.map(canonicalPlatform).filter((name): name is string => Boolean(name)))]
        .filter(name => availablePlatforms.includes(name));
    const automaticPlatform = !manual && supportedPlatforms.length === 1 ? supportedPlatforms[0] : undefined;
    const automaticPlatformRef = useRef(automaticPlatform);

    const [form, setForm] = useState<Partial<Game>>({
        status: undefined,
        rating: undefined,
        play_time: undefined,
        notes: undefined,
        start_date: undefined,
        end_date: undefined,
        progress_value: undefined,
        progress_total: 100,
        platform: automaticPlatform,
        progress_mode: automaticPlatform ? progressModeForPlatform(automaticPlatform) : undefined,
        progress_unit: automaticPlatform ? progressUnitForMode(progressModeForPlatform(automaticPlatform)) : "%",
        progress_source: automaticPlatform ?? "",
    });
    const [numeric, setNumeric] = useState({playtime: "", earned: "", total: "100"});
    const [picking, setPicking] = useState(false);
    const [photos, setPhotos] = useState<LocalPhotoChanges>({added: [], removed: []});
    const [includeDescription, setIncludeDescription] = useState(false);
    const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
    const [initialSnapshot, setInitialSnapshot] = useState(() => ({form, numeric, photos, includeDescription, selectedGroupIds}));
    const dirty = !sameValue({form, numeric, photos, includeDescription, selectedGroupIds}, initialSnapshot);
    const allowClose = useUnsavedChanges(dirty, saving);
    const editorsLocked = saving || partial || picking;

    useEffect(() => {
        if (manual || platformEditedRef.current || progressEditedRef.current || automaticPlatformRef.current === automaticPlatform) return;
        const previous = automaticPlatformRef.current;
        automaticPlatformRef.current = automaticPlatform;
        setForm(current => {
            if (current.platform !== previous) return current;
            const mode = automaticPlatform ? progressModeForPlatform(automaticPlatform) : undefined;
            return {...current, platform: automaticPlatform, progress_mode: mode,
                progress_unit: progressUnitForMode(mode), progress_source: automaticPlatform ?? "",
                progress_value: undefined, progress_total: 100};
        });
        setNumeric(current => ({...current, earned: "", total: "100"}));
        setInitialSnapshot(current => {
            const mode = automaticPlatform ? progressModeForPlatform(automaticPlatform) : undefined;
            return {...current,
                form: {...current.form, platform: automaticPlatform, progress_mode: mode,
                    progress_unit: progressUnitForMode(mode), progress_source: automaticPlatform ?? "",
                    progress_value: undefined, progress_total: 100},
                numeric: {...current.numeric, earned: "", total: "100"}};
        });
        setErrors(current => ({...current, platform: undefined, progress: undefined}));
    }, [automaticPlatform, manual]);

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
            }, true);
            dateOrigins.current = {start: dates.startOrigin, end: dates.endOrigin};
            return {...prev, status: next, start_date: dates.start_date, end_date: dates.end_date};
        });
        clearError("status");
        clearError("dates");
    };
    const changePlatform = (value: string) => {
        platformEditedRef.current = true;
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
        progressEditedRef.current = true;
        const mode = value as Game["progress_mode"];
        setForm(prev => ({...prev, progress_mode: mode, progress_unit: progressUnitForMode(mode),
            progress_source: progressSourceForMode(prev.platform, mode)}));
        clearError("progress");
    };
    const candidate = (): Partial<Game> => ({
        ...form,
        title: manual ? form.title : ravgGame.title,
        play_time: numeric.playtime.trim() ? numericInputValue(numeric.playtime) : undefined,
        progress_value: numeric.earned.trim() ? numericInputValue(numeric.earned, true) : undefined,
        progress_total: numeric.total.trim() ? numericInputValue(numeric.total, true) : undefined,
    });
    const scrollToField = (field: string) => {
        const y = fieldPositions.current[field];
        if (y === undefined) return;
        const offset = field === "title" ? y : sectionPosition.current + y;
        scrollRef.current?.scrollTo({y: Math.max(0, offset - 12), animated: true});
    };
    const validate = () => {
        const values = candidate();
        const next = validateGameForm(values, {manual: true, platformRequired: !isLocal || platforms.length > 0, local: isLocal});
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
    const retryGroups = async (game: Game, ids: string[]) => {
        const failed: string[] = [];
        for (const groupId of ids) {
            try {
                await addGameToGroup(game.db_id ?? game.game_id, groupId);
            } catch {
                failed.push(groupId);
            }
        }
        pendingGroupsRef.current = failed;
        setPartial(failed.length > 0);
        if (failed.length) {
            Alert.alert(tr("editGame.errorTitle"), tr("addGame.partialGroupError"));
        } else {
            finish();
        }
    };
    const handleAdd = async () => {
        if (savingRef.current || picking) return;
        if (savedGameRef.current) {
            savingRef.current = true;
            setSaving(true);
            try {
                await retryGroups(savedGameRef.current, pendingGroupsRef.current);
            } finally {
                savingRef.current = false;
                setSaving(false);
            }
            return;
        }
        if (!validate()) return;
        const values = candidate();
        const completeGame: Game = {
            title: values.title?.trim() ?? '',
            game_id: ravgGame.game_id ?? '',
            image_url: ravgGame.image_url,
            background_image: ravgGame.background_image,
            screenshot_urls: manual ? [] : ravgGame.screenshot_urls,
            genre: ravgGame.genre,
            publisher: ravgGame.publisher,
            releaseDate: ravgGame.releaseDate ?? '',
            metacriticScore: ravgGame.metacriticScore ?? 0,
            esrbRating: ravgGame.esrbRating,
            about: !manual && includeDescription ? (ravgGame.about ?? '') : '',
            webPage: ravgGame.webPage ?? '',
            series: ravgGame.series,
            platform: values.platform,
            status: values.status,
            play_time: values.play_time,
            rating: values.rating,
            notes: values.notes,
            start_date: values.start_date,
            end_date: values.end_date,
            progress_value: values.progress_value,
            progress_total: values.progress_total ?? 100,
            progress_mode: values.progress_mode,
            progress_unit: values.progress_unit,
            progress_source: values.progress_source || values.platform || "",
        };
        savingRef.current = true;
        setSaving(true);
        setPartial(false);
        try {
            const saved = await addGame(completeGame, isLocal ? selectedGroupIds : undefined, isLocal ? photos : undefined);
            if (isLocal) {
                finish();
            } else {
                savedGameRef.current = saved;
                await retryGroups(saved, selectedGroupIds);
            }
        } catch {
            Alert.alert(tr("editGame.errorTitle"), tr(isLocal ? "screens.localMode.storageError" : "editGame.saveError"));
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };

    return (
        <ScrollView ref={scrollRef} contentContainerStyle={[screenContent.form, {gap: 10, padding: 8}]}
                    style={{backgroundColor: t.backgroundModal}}
                    contentInsetAdjustmentBehavior="automatic"
                    automaticallyAdjustContentInsets
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="on-drag"
                    automaticallyAdjustKeyboardInsets>
            <View pointerEvents={saving || partial || picking ? "none" : "auto"} onLayout={event => { fieldPositions.current.title = event.nativeEvent.layout.y; }}
                  style={[styles.card, {backgroundColor: t.card, borderColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA', opacity: saving || partial ? 0.6 : 1}]}>
                <View style={{padding: 16}}>
                    {manual ? <ModalInput ref={titleRef} value={form.title} onChangeText={value => patch("title", value)}
                                                accessibilityLabel={validationLabel(tr("screens.localMode.gameTitle"), errors.title, tr)}
                                                placeholder={tr("screens.localMode.gameTitle")} maxLength={160} editable={!editorsLocked}/>
                        : <Text style={{color: t.text, fontSize: 22, fontWeight: '800'}} numberOfLines={2}>{ravgGame.title}</Text>}
                    {errors.title ? <FormMessage>{tr(errors.title)}</FormMessage> : null}
                    {ravgGame.releaseDate ? <Text style={{color: t.secondaryText, fontSize: 14, marginTop: 4}}>{ravgGame.releaseDate}</Text> : null}
                </View>
            </View>

            <View style={styles.section} onLayout={event => { sectionPosition.current = event.nativeEvent.layout.y; }}>
                <View pointerEvents={partial || saving || picking ? "none" : "auto"} style={{gap: 8, opacity: partial || saving ? 0.6 : 1}}>
                <View style={{flexDirection: 'row', gap: 8, paddingVertical: 8, alignItems: "center"}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.ratingLabel')}</Text>
                    {[1, 2, 3, 4, 5].map(star => (
                        <Pressable key={star} accessibilityRole="button" disabled={editorsLocked} accessibilityState={{disabled: editorsLocked}} accessibilityLabel={tr("editGame.ratingValue", {rating: star})}
                                   onPress={() => patch('rating', star === form.rating ? undefined : star)} hitSlop={8}>
                            <SymbolView accessible={false} name={star <= (form.rating ?? 0) ? 'star.fill' : 'star'} style={{width: 32, height: 32}}
                                tintColor={star <= (form.rating ?? 0) ? '#FF9F0A' : t.secondaryText}/>
                        </Pressable>
                    ))}
                </View>

                <View style={styles.dateRow} onLayout={event => { fieldPositions.current.dates = event.nativeEvent.layout.y; }}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.startDateLabel')}</Text>
                    {form.start_date ? <>
                        <DateTimePicker disabled={editorsLocked} accessibilityLabel={validationLabel(tr('editGame.startDateLabel'), errors.dates, tr)} value={gameDate(form.start_date)} mode="date" display="compact"
                            onValueChange={(_e, date) => changeDate("start_date", localISODate(date))} maximumDate={new Date()}/>
                        <Pressable accessibilityRole="button" disabled={editorsLocked} accessibilityLabel={tr("editGame.removeStartDate")} onPress={() => changeDate("start_date")} hitSlop={8} style={styles.iconButton}>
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
                        <Pressable accessibilityRole="button" disabled={editorsLocked} accessibilityLabel={tr("editGame.removeEndDate")} onPress={() => changeDate("end_date")} hitSlop={8} style={styles.iconButton}>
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
                {errors.platform ? <FormMessage>{tr(errors.platform)}</FormMessage> : null}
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
                               value={numeric.earned} onChangeText={value => {progressEditedRef.current = true; setNumeric(prev => ({...prev, earned: value})); clearError("progress");}}
                               keyboardType="number-pad" inputAccessoryViewID="game-numeric-done" returnKeyType="done"
                               onSubmitEditing={Keyboard.dismiss} placeholder={tr('editGame.achievementPlaceholder')} placeholderTextColor={t.secondaryText} maxLength={6}/>
                    <Text style={{color: t.secondaryText, fontSize: 18}}>/</Text>
                    <TextInput editable={!editorsLocked} accessibilityLabel={validationLabel(tr('editGame.achievementsLabel'), errors.progress, tr)}
                               style={[styles.numInput, {color: t.text, backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'}]}
                               value={numeric.total} onChangeText={value => {progressEditedRef.current = true; setNumeric(prev => ({...prev, total: value})); clearError("progress");}}
                               keyboardType="number-pad" inputAccessoryViewID="game-numeric-done" returnKeyType="done"
                               onSubmitEditing={Keyboard.dismiss} placeholder={tr('editGame.achievementPlaceholder')} placeholderTextColor={t.secondaryText} maxLength={6}/>
                </View>
                {form.progress_mode && form.progress_mode !== "leaderboard_rank" ? <QuickAmounts disabled={editorsLocked} label={tr("editGame.quickProgress")} values={["+1", "+5", "100%"]}
                    onSelect={value => {
                        progressEditedRef.current = true;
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

                <View style={styles.row} onLayout={event => { fieldPositions.current.status = event.nativeEvent.layout.y; }}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.statusLabel')}</Text>
                    <SelectMenu label={form.status ? STATUS_CONFIG[form.status].label : tr('editGame.statusDefault')}
                        options={GAME_STATUSES.map(status => ({label: STATUS_CONFIG[status].label, value: status}))}
                        selected={form.status} onSelect={changeStatus} disabled={editorsLocked}
                        accessibilityLabel={validationLabel(tr('editGame.statusLabel'), errors.status, tr)}/>
                </View>
                {errors.status ? <FormMessage>{tr(errors.status)}</FormMessage> : null}

                {isLocal && <LocalGamePhotos changes={photos} onChange={setPhotos} picking={picking} setPicking={setPicking} saving={saving}/>}
                {!manual && <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('addGame.includeDescription')}</Text>
                    <Switch value={includeDescription} disabled={editorsLocked} onValueChange={setIncludeDescription} trackColor={{false: t.secondaryText, true: t.accent}}/>
                </View>}

                <View style={{flexDirection: 'column', gap: 6, paddingVertical: 8}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('addGame.groupsSection')}</Text>
                    <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 6}}>
                        {groups.map(group => {
                            const selected = selectedGroupIds.includes(group.id);
                            return <Pressable key={group.id} accessibilityRole="button" disabled={editorsLocked} accessibilityState={{selected, disabled: editorsLocked}}
                                onPress={() => setSelectedGroupIds(prev => prev.includes(group.id) ? prev.filter(id => id !== group.id) : [...prev, group.id])}
                                style={{flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16,
                                    backgroundColor: selected ? t.accent : (theme === 'dark' ? '#2C2C2E' : '#E5E5EA')}}>
                                <Text style={{color: selected ? '#fff' : t.text, fontSize: 13, fontWeight: '600'}}>{group.name}</Text>
                                {selected && <SymbolView name="checkmark" style={{width: 14, height: 14}} tintColor="#fff"/>}
                            </Pressable>;
                        })}
                    </View>
                </View>

                <Text style={[styles.label, {color: t.text}]}>{tr('editGame.notesLabel')}</Text>
                <TextInput editable={!editorsLocked} style={[styles.notesInput, {color: t.text, backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'}]}
                           value={form.notes ?? ''} onChangeText={value => patch('notes', value)} multiline numberOfLines={10}
                           placeholder={tr('editGame.notesPlaceholder')} placeholderTextColor={t.secondaryText} textAlignVertical="top"/>
                </View>
                {partial ? <FormMessage>{tr("addGame.partialGroupError")}</FormMessage> : null}
                <Pressable onPress={handleAdd} disabled={saving || picking} accessibilityRole="button"
                    accessibilityLabel={tr(partial ? "addGame.retryGroups" : "addGame.addButton")}
                    accessibilityState={{disabled: saving || picking, busy: saving}}
                    style={[styles.saveButton, {backgroundColor: t.accent, opacity: saving || picking ? 0.65 : 1}]}>
                    {saving ? <ActivityIndicator color="#fff"/> : <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>
                        {tr(partial ? "addGame.retryGroups" : "addGame.addButton")}</Text>}
                </Pressable>
            </View>
            <NumericInputAccessory/>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    card: {borderRadius: 12, overflow: 'hidden', marginBottom: 12, borderWidth: StyleSheet.hairlineWidth},
    section: {marginHorizontal: 16, marginTop: 10, gap: 8},
    label: {fontSize: 18, fontWeight: '700', flexShrink: 1},
    row: {flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap"},
    dateRow: {flexDirection: 'row', gap: 8, paddingVertical: 8, alignItems: 'center', flexWrap: "wrap"},
    iconButton: {minWidth: 44, minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4},
    input: {borderRadius: 10, padding: 12, fontSize: 16, flex: 1, minWidth: 120, minHeight: 44},
    numInput: {borderRadius: 10, padding: 12, fontSize: 16, minWidth: 60, maxWidth: 90, minHeight: 44, textAlign: 'center'},
    notesInput: {borderRadius: 10, padding: 12, fontSize: 15, minHeight: 100},
    saveButton: {margin: 16, padding: 16, borderRadius: 24, alignItems: 'center', marginBottom: 32, minHeight: 52},
});
