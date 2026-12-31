import CatalogAdd from "@/components/CatalogAdd";
import {addGameParam} from "@/utils/catalog";
import {useFormSave, saveError} from "@/hooks/useFormSave";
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
    Switch,
    Text,
    TextInput,
    View
} from 'react-native';
import {useLocalSearchParams} from "expo-router";
import {useTheme} from "@/context/theme";
import {Game} from "@/common/Game";
import {useState} from "react";
import {SymbolView} from "expo-symbols";
import {useUserGames} from "@/hooks/useUserGames";
import {useGroups} from "@/context/GroupsContext";
import {
    STATUS_CONFIG, GAME_STATUSES, gameDate
} from "@/common/StatusCommons";
import {PROGRESS_MODES, type ProgressModeKey, platformFields, platformOptions, trackerTotal} from "@/common/ProgressSources";
import {useTranslation} from "react-i18next";
import SelectMenu from "@/components/SelectMenu";

export default function AddGameModal() {
    const {game, catalogId} = useLocalSearchParams<{game?: string; catalogId?: string}>();
    if (catalogId) return <CatalogAdd key={catalogId} id={catalogId} render={data => <GameForm gameParam={data}/>}/>;
    return <GameForm gameParam={game}/>;
}

function GameForm({gameParam}: {gameParam?: string}) {
    const {t: tr, i18n} = useTranslation();
    const {theme, themeColors: t} = useTheme();
    const {addGame} = useUserGames();
    const {activeSource, document} = useLocalMode();
    const progressModes = activeSource === "local" ? [...PROGRESS_MODES, ...document?.trackers ?? []] : PROGRESS_MODES;
    const isLocal = activeSource === "local";
    const manual = isLocal && gameParam === undefined;
    const {groups, membershipOperations} = useGroups();

    const catalog = addGameParam(gameParam ?? "", isLocal);
    const ravgGame = catalog ?? {};

    const available = isLocal ? document?.platforms ?? [] : [
        'PlayStation 5', 'PlayStation 4',
        'Xbox Series X/S', 'Xbox One',
        'Nintendo Switch', 'Nintendo Switch 2',
        'PC', 'iOS', 'Android', 'Other'
    ] as const;

    const {options: PLATFORMS, initial} = platformOptions(available, manual ? undefined : ravgGame.supported ?? []);
    const defaults = initial ? platformFields(initial) : undefined;
    const [achievementTotal, setAchievementTotal] = useState(ravgGame.progress_total);
    const [form, setForm] = useState<Partial<Game>>({
        status: undefined,
        rating: undefined,
        play_time: undefined,
        notes: undefined,
        start_date: undefined,
        end_date: undefined,
        progress_value: undefined,
        progress_total: trackerTotal(defaults?.progress_mode, achievementTotal),
        platform: undefined,
        progress_mode: undefined,
        ...defaults,
    });
    const [picking, setPicking] = useState(false);
    const [photos, setPhotos] = useState<LocalPhotoChanges>({added: [], removed: []});
    const [includeDescription, setIncludeDescription] = useState(false);
    const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);

    const patch = (key: keyof Game, value: any) => setForm(prev => ({...prev, [key]: value}));

    const {setScroll, ...fields} = useGameForm(form, setForm, true, manual, !isLocal || !!PLATFORMS.length);
    const save = useFormSave(fields.dirty || includeDescription || !!selectedGroupIds.length ||
        !!photos.added.length || !!photos.removed.length || !!photos.poster, picking);
    const {saving} = save;
    if (!manual && !catalog) return <Text style={{padding: 20, color: t.text}}>{tr("gameDetails.notFound")}</Text>;
    const handleAdd = async () => {
        if (!fields.validate() || !save.begin()) return;
        const completeGame: Game = {
            title: manual ? form.title?.trim() ?? '' : ravgGame.title ?? '',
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
            platform: form.platform,
            status: form.status,
            play_time: form.play_time,
            rating: form.rating,
            notes: form.notes,
            start_date: form.start_date,
            end_date: form.end_date,
            progress_value: form.progress_value,
            progress_total: form.progress_total,
            progress_mode: form.progress_mode,
            progress_source: form.progress_source,
            progress_unit: form.progress_unit,
        };
        try {
            const id = await addGame(completeGame, isLocal ? selectedGroupIds : undefined, isLocal ? photos : undefined);
            await save.finish(isLocal ? [] : membershipOperations("game_id", id ?? "", selectedGroupIds));
        } catch (error) {
            save.unlock();
            Alert.alert(tr("editGame.errorTitle"), tr(saveError(error, isLocal)));
        }
    };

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
                {manual ? (
                    <ModalInput {...fields.input("title")} editable={!saving} value={form.title}
                                onChangeText={value => patch("title", value)} maxLength={160}
                                accessibilityLabel={tr("screens.localMode.gameTitle")} placeholder={tr("screens.localMode.gameTitle")}/>
                ) : <Text style={[styles.title, {color: t.text}]}>{ravgGame.title}</Text>}
                {ravgGame.releaseDate ? (
                    <Text style={{color: t.secondaryText, fontSize: 14, marginTop: 4}}>
                        {gameDate(ravgGame.releaseDate)?.toLocaleDateString(i18n?.language) ?? ravgGame.releaseDate}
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
                        onSelect={value => fields.changeTracker(value, undefined, achievementTotal)}
                    />
                </View>
                {fields.error("platform")}
                <View style={styles.row}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.progressLabel')}</Text>
                    <SelectMenu
                        label={form.progress_mode ? progressModes.find(m => m.key === form.progress_mode)?.label : tr('editGame.progressDefault')}
                        options={progressModes.map(m => ({label: m.label, value: m.key}))}
                        selected={form.progress_mode}
                        onSelect={value => fields.changeTracker(form.platform, value as ProgressModeKey, achievementTotal)}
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
                                       if (!/^\d*$/.test(v)) return;
                                       const total = v === '' ? undefined : Number(v);
                                       if (ravgGame.progress_total && (!form.progress_mode || form.progress_unit === "achv" || form.progress_unit === "trophies")) {
                                           setAchievementTotal(total);
                                       }
                                       patch('progress_total', total);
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
                {isLocal && <LocalGamePhotos changes={photos} onChange={setPhotos} picking={picking}
                                               setPicking={setPicking} saving={saving}/>}
                {!manual && (
                    <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}}>
                        <Text style={[styles.label, {color: t.text}]}>{tr('addGame.includeDescription')}</Text>
                        <Switch
                            value={includeDescription}
                            onValueChange={setIncludeDescription}
                            trackColor={{false: t.secondaryText, true: t.accent}}
                        />
                    </View>
                )}
                {groups.length > 0 && <View style={{flexDirection: 'column', gap: 6, paddingVertical: 8}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('addGame.groupsSection')}</Text>
                    <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 6}}>
                        {groups.map(group => {
                            const selected = selectedGroupIds.includes(group.id);
                            return (
                                <Pressable
                                    key={group.id} accessibilityRole="button" accessibilityState={{selected}}
                                    onPress={() => {
                                        setSelectedGroupIds(prev =>
                                            prev.includes(group.id)
                                                ? prev.filter(id => id !== group.id)
                                                : [...prev, group.id]
                                        );
                                    }}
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
                    onPress={handleAdd}
                    disabled={saving || picking}
                    accessibilityRole="button" accessibilityLabel={tr('addGame.addButton')}
                    style={[styles.saveButton, {backgroundColor: t.accent}]}
                >
                    {saving ? <ActivityIndicator color="#fff"/> :
                        <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>{tr('addGame.addButton')}</Text>}
                </Pressable>
            </View>
        </ScrollView>
    );
}
