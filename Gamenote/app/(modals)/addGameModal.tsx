import LocalGamePhotos from "@/components/LocalGamePhotos";
import type {LocalPhotoChanges} from "@/services/localDatabase";
import {ModalInput} from "@/components/AccountModal";
import {screenContent} from "@/constants/layout";
import {useLocalMode} from "@/context/localMode";
import {
    ActivityIndicator, Alert, Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    View
} from 'react-native';
import {useLocalSearchParams, useRouter} from "expo-router";
import {useTheme} from "@/context/theme";
import {Game} from "@/common/Game";
import {useState} from "react";
import {SymbolView} from "expo-symbols";
import DateTimePicker from "@react-native-community/datetimepicker";
import {useUserGames} from "@/hooks/useUserGames";
import {useGroups} from "@/context/GroupsContext";
import {
    STATUS_CONFIG, GAME_STATUSES, endDateForStatus, endsBeforeStart, gameDate, localISODate, startDateForStatus
} from "@/common/StatusCommons";
import * as Haptics from 'expo-haptics';
import {validTrackerProgress, PROGRESS_MODES, PLATFORM_PROGRESS_MODE} from "@/common/ProgressSources";
import {useTranslation} from "react-i18next";
import SelectMenu from "@/components/SelectMenu";

export default function AddGameModal() {
    const {t: tr} = useTranslation();
    const {game: gameParam} = useLocalSearchParams<{ game: string }>();
    const router = useRouter();
    const {theme, themeColors: t} = useTheme();
    const {addGame} = useUserGames();
    const {activeSource, document} = useLocalMode();
    const progressModes = activeSource === "local" ? [...PROGRESS_MODES, ...document?.trackers ?? []] : PROGRESS_MODES;
    const isLocal = activeSource === "local";
    const manual = isLocal && !gameParam;
    const [saving, setSaving] = useState(false);
    const {groups, addGameToGroup} = useGroups();

    const ravgGame: Partial<Game> = (() => {
        try {
            return gameParam ? JSON.parse(gameParam) : {};
        } catch {
            return {};
        }
    })();

    const [automaticStart, setAutomaticStart] = useState(true);
    const [form, setForm] = useState<Partial<Game>>({
        status: undefined,
        rating: undefined,
        play_time: undefined,
        notes: undefined,
        start_date: localISODate(),
        end_date: undefined,
        progress_value: undefined,
        progress_total: 100,
        platform: undefined,
        progress_mode: undefined,
    });
    const [picking, setPicking] = useState(false);
    const [photos, setPhotos] = useState<LocalPhotoChanges>({added: [], removed: []});
    const [includeDescription, setIncludeDescription] = useState(false);
    const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);

    const PLATFORMS = isLocal ? document?.platforms ?? [] : [
        'PlayStation 5', 'PlayStation 4',
        'Xbox Series X/S', 'Xbox One',
        'Nintendo Switch', 'Nintendo Switch 2',
        'PC', 'iOS', 'Android', 'Other'
    ] as const;

    const patch = (key: keyof Game, value: any) => setForm(prev => ({...prev, [key]: value}));

    const validate = (): boolean => {
        const missing: string[] = [];
        if (!form.status) missing.push(tr('editGame.statusLabel'));
        if (!form.platform && (!isLocal || PLATFORMS.length)) missing.push(tr('editGame.platformLabel'));
        if (manual && !form.title?.trim()) missing.push(tr("screens.localMode.gameTitle"));
        if (missing.length > 0) {
            Alert.alert(tr('addGame.requiredAlert'), missing.join('\n'));
            return false;
        }
        if (endsBeforeStart(form.start_date, form.end_date)) {
            Alert.alert(tr('editGame.errorTitle'), tr('editGame.dateOrderError'));
            return false;
        }
        if (form.progress_mode?.startsWith("local_") && !validTrackerProgress(form.progress_value, form.progress_total)) {
            Alert.alert(tr("editGame.errorTitle"), tr("screens.localMode.trackerProgressError"));
            return false;
        }
        if (form.progress_value !== undefined && form.progress_total !== undefined && form.progress_value > form.progress_total) {
            Alert.alert(tr('editGame.errorTitle'), tr('editGame.achievementsError'));
            return false;
        }
        return true;
    };

    const handleAdd = async () => {
        if (saving || picking || !validate()) return;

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
            progress_total: form.progress_total ?? 100,
            progress_mode: form.progress_mode,
        };

        if (isLocal) setSaving(true);
        try {
            await addGame(completeGame, isLocal ? selectedGroupIds : undefined, isLocal ? photos : undefined);
            if (!isLocal) {
                for (const groupId of selectedGroupIds) await addGameToGroup(completeGame.game_id, groupId);
            }
            Alert.alert(tr('addGame.addedTitle'), tr('addGame.addedMsg', {title: completeGame.title}), [
                {text: 'OK', onPress: () => router.back()}
            ]);
        } catch {
            Alert.alert(tr('editGame.errorTitle'), tr(isLocal ? 'screens.localMode.storageError' : 'editGame.achievementsError'));
        } finally {
            if (isLocal) setSaving(false);
        }
    };

    return (
        <ScrollView contentContainerStyle={[screenContent.form, {gap: 10, padding: 8}]}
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
                <View style={{padding: 16}}>
                    {manual ? <ModalInput value={form.title} onChangeText={value => patch("title", value)}
                                                accessibilityLabel={tr("screens.localMode.gameTitle")} placeholder={tr("screens.localMode.gameTitle")} maxLength={160}/>
                        : <Text style={{color: t.text, fontSize: 22, fontWeight: '800'}} numberOfLines={2}>{ravgGame.title}</Text>}
                    {ravgGame.releaseDate ? (
                        <Text style={{color: t.secondaryText, fontSize: 14, marginTop: 4}}>
                            {ravgGame.releaseDate}
                        </Text>
                    ) : null}
                </View>
            </View>

            <View style={styles.section}>
                <View style={{flexDirection: 'row', gap: 8, paddingVertical: 8}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.ratingLabel')}</Text>
                    {[1, 2, 3, 4, 5].map(star => (
                        <Pressable key={star}
                                   onPress={() => patch('rating', star === form.rating ? undefined : star)}
                                   hitSlop={8}>
                            <SymbolView
                                name={star <= (form.rating ?? 0) ? 'star.fill' : 'star'}
                                style={{width: 32, height: 32}}
                                tintColor={star <= (form.rating ?? 0) ? '#FF9F0A' : t.secondaryText}
                            />
                        </Pressable>
                    ))}
                </View>

                <View style={{flexDirection: 'row', gap: 8, paddingVertical: 8, alignItems: 'center'}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.startDateLabel')}</Text>
                    {form.start_date ? (
                        <DateTimePicker
                            accessibilityLabel={tr('editGame.startDateLabel')}
                            value={gameDate(form.start_date)}
                            mode="date"
                            display="compact"
                            onValueChange={(_e, date) => {
                                setAutomaticStart(false);
                                patch('start_date', localISODate(date));
                            }}
                            maximumDate={new Date()}
                        />
                    ) : (
                        <Pressable onPress={() => {
                            setAutomaticStart(false);
                            patch('start_date', localISODate());
                        }} accessibilityRole="button">
                            <Text style={{color: t.accent}}>{tr('editGame.addDate')}</Text>
                        </Pressable>
                    )}
                </View>

                <View style={{flexDirection: 'row', gap: 8, paddingVertical: 8, alignItems: 'center'}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.endDateLabel')}</Text>
                    <DateTimePicker
                        accessibilityLabel={tr('editGame.endDateLabel')}
                        value={gameDate(form.end_date)}
                        mode="date"
                        display="compact"
                        onValueChange={(_e, date) => {
                            patch('end_date', localISODate(date));
                        }}
                        maximumDate={new Date()}
                    />
                </View>

                <View style={{flexDirection: "row", alignItems: "center", gap: 8}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.platformLabel')}</Text>
                    <SelectMenu
                        label={form.platform ?? tr('editGame.platformDefault')}
                        options={PLATFORMS.map(p => ({label: isLocal && p === "Other" ? tr("screens.localMode.otherPlatform") : p, value: p}))}
                        selected={form.platform}
                        onSelect={value => {
                            // Platforma postavlja i tip napretka
                            setForm(prev => ({
                                ...prev,
                                platform: value,
                                progress_mode: Object.hasOwn(PLATFORM_PROGRESS_MODE, value) ? PLATFORM_PROGRESS_MODE[value] : undefined,
                            }));
                        }}
                    />
                </View>

                <View style={{flexDirection: "row", alignItems: "center", gap: 8}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.progressLabel')}</Text>
                    <SelectMenu
                        label={form.progress_mode ? progressModes.find(m => m.key === form.progress_mode)?.label : tr('editGame.progressDefault')}
                        options={progressModes.map(m => ({label: m.label, value: m.key}))}
                        selected={form.progress_mode}
                        onSelect={value => patch('progress_mode', value)}
                    />
                </View>

                <View style={{flexDirection: "row", alignItems: "center", gap: 8}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.achievementsLabel')}</Text>
                    <TextInput style={[styles.numInput, {
                        color: t.text,
                        backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'
                    }]}
                               value={form.progress_value?.toString() ?? ''}
                               onChangeText={v => {
                                   if (/^\d*$/.test(v)) patch('progress_value', v === '' ? undefined : Number(v));
                               }}
                               keyboardType="numeric"
                               placeholder={tr('editGame.achievementPlaceholder')}
                               placeholderTextColor={t.secondaryText}
                               maxLength={4}/>
                    <Text style={{color: t.secondaryText, fontSize: 18}}>/</Text>
                    <TextInput style={[styles.numInput, {
                        color: t.text,
                        backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'
                    }]}
                               value={form.progress_total?.toString() ?? ''}
                               onChangeText={v => {
                                   if (/^\d*$/.test(v)) patch('progress_total', v === '' ? undefined : Number(v));
                               }}
                               keyboardType="numeric"
                               placeholder={tr('editGame.achievementPlaceholder')}
                               placeholderTextColor={t.secondaryText}
                               maxLength={4}/>
                </View>

                <View style={{flexDirection: "row", alignItems: "center", gap: 8}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.playtimeLabel')}</Text>
                    <TextInput style={[styles.input, {
                        color: t.text,
                        backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA'
                    }]}
                               value={form.play_time?.toString() ?? ''}
                               onChangeText={v => patch('play_time', v === '' ? undefined : parseInt(v))}
                               keyboardType="number-pad"
                               placeholder={tr('editGame.playtimePlaceholder')}
                               placeholderTextColor={t.secondaryText}/>
                </View>

                <View style={{flexDirection: "row", alignItems: "center", gap: 8}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('editGame.statusLabel')}</Text>
                    <SelectMenu
                        label={form.status ? STATUS_CONFIG[form.status].label : tr('editGame.statusDefault')}
                        options={GAME_STATUSES.map(status => ({label: STATUS_CONFIG[status].label, value: status}))}
                        selected={form.status}
                        onSelect={value => setForm(prev => ({
                            ...prev,
                            status: value as Game['status'],
                            start_date: automaticStart
                                ? startDateForStatus(prev.status, value, prev.start_date)
                                : prev.start_date,
                            end_date: endDateForStatus(value, prev.end_date),
                        }))}
                    />
                </View>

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

                <View style={{flexDirection: 'column', gap: 6, paddingVertical: 8}}>
                    <Text style={[styles.label, {color: t.text}]}>{tr('addGame.groupsSection')}</Text>
                    <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 6}}>
                        {groups.map(group => {
                            const selected = selectedGroupIds.includes(group.id);
                            return (
                                <Pressable
                                    key={group.id}
                                    onPress={() => {
                                        setSelectedGroupIds(prev =>
                                            prev.includes(group.id)
                                                ? prev.filter(id => id !== group.id)
                                                : [...prev, group.id]
                                        );
                                    }}
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 4,
                                        paddingHorizontal: 12,
                                        paddingVertical: 6,
                                        borderRadius: 16,
                                        backgroundColor: selected ? t.accent : (theme === 'dark' ? '#2C2C2E' : '#E5E5EA'),
                                    }}
                                >
                                    <Text style={{color: selected ? '#fff' : t.text, fontSize: 13, fontWeight: '600'}}>
                                        {group.name}
                                    </Text>
                                    {selected && (
                                        <SymbolView name="checkmark" style={{width: 14, height: 14}} tintColor="#fff"/>
                                    )}
                                </Pressable>
                            );
                        })}
                    </View>
                </View>

                <Text style={[styles.label, {color: t.text}]}>{tr('editGame.notesLabel')}</Text>
                <TextInput style={[styles.notesInput, {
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
                    onPress={() => {
                        handleAdd();
                        if (Platform.OS === 'ios') {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                        }
                    }}
                    disabled={saving || picking}
                    accessibilityLabel={tr('addGame.addButton')}
                    style={[styles.saveButton, {backgroundColor: t.accent}]}
                >
                    {saving ? <ActivityIndicator color="#fff"/> :
                        <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>{tr('addGame.addButton')}</Text>}
                </Pressable>
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    card: {
        borderRadius: 12,
        overflow: 'hidden',
        marginBottom: 12,
        borderWidth: StyleSheet.hairlineWidth,
        shadowColor: '#000',
        shadowOpacity: 0.08,
        shadowRadius: 8,
        shadowOffset: {width: 0, height: 3},
        elevation: 2,
    },
    section: {
        marginHorizontal: 16,
        marginTop: 10,
        gap: 8,
    },
    label: {
        fontSize: 18,
        fontWeight: '700',
    },
    input: {
        borderRadius: 10,
        padding: 12,
        fontSize: 16,
        flex: 1,
    },
    numInput: {
        borderRadius: 10,
        padding: 12,
        fontSize: 16,
        minWidth: 60,
        maxWidth: 80,
        textAlign: 'center',
    },
    notesInput: {
        borderRadius: 10,
        padding: 12,
        fontSize: 15,
        minHeight: 100,
    },
    saveButton: {
        margin: 16,
        padding: 16,
        borderRadius: 24,
        alignItems: 'center',
        marginBottom: 32,
    },
});
