import DateTimePicker from "@react-native-community/datetimepicker";
import {SymbolView} from "expo-symbols";
import {type ComponentRef, useRef, useState} from "react";
import {Pressable, ScrollView, Text, TextInput, View} from "react-native";
import {useHeaderHeight} from "expo-router/react-navigation";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";
import type {Game} from "@/common/Game";
import {type DateOrigin, endsBeforeStart, gameDate, localISODate, type GameStatus, statusChange} from "@/common/StatusCommons";
import {isProgressModeKey, PROGRESS_MODE_MAP, platformFields, trackerFields, trackerTotal, validTrackerProgress, type ProgressModeKey} from "@/common/ProgressSources";

export function useGameForm(form: Partial<Game>, setForm: (next: Partial<Game>) => void, adding: boolean,
                            requireTitle: boolean, requirePlatform: boolean, target?: string) {
    const {t, i18n} = useTranslation();
    const {themeColors: colors} = useTheme();
    const [initial] = useState(form);
    const origin = useRef<DateOrigin>({});
    const formatInput = (value?: number) => (value?.toString() ?? "").replace(".", i18n?.language === "hr" ? "," : ".");
    const [hours, setHours] = useState(formatInput(form.play_time));
    const [attempted, setAttempted] = useState(false);
    const headerHeight = useHeaderHeight();
    const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
    const section = useRef(0);
    const positions = useRef<Record<string, number>>({});
    const inputs = useRef<Record<string, ComponentRef<typeof TextInput> | null>>({});
    const focused = useRef(false);
    const errors: Record<string, string> = {};
    if (requireTitle && !form.title?.trim()) errors.title = t("ui.required");
    if (adding && !form.status) errors.status = t("ui.required");
    if (endsBeforeStart(form.start_date, form.end_date)) errors.end_date = t("editGame.dateOrderError");
    if (requirePlatform && !form.platform) errors.platform = t("ui.required");
    const {progress_value: value, progress_total: total, progress_mode: mode} = form;
    const kind = mode && isProgressModeKey(mode) ? PROGRESS_MODE_MAP[mode].kind : undefined;
    if ((mode?.startsWith("local_") || ((kind === "ratio" || kind === "percent") && value != null)) && !validTrackerProgress(value, total)) {
        errors.progress = t("screens.localMode.trackerProgressError");
    } else if ((value != null && (!Number.isSafeInteger(value) || value < 0 || (total != null && value > total)))
        || (total != null && (!Number.isSafeInteger(total) || total <= 0))) errors.progress = t("editGame.achievementsError");
    if (hours && (!/^\d+([.,]\d*)?$/.test(hours) || !Number.isFinite(form.play_time))) errors.play_time = t("ui.hours");

    function focus(key: string) {
        const top = positions.current[key === "total" ? "progress" : key] ?? 0;
        const offset = key === "title" ? 0 : Math.max(0, section.current + top - 12);
        scroll.current?.scrollTo({y: offset - headerHeight, animated: false});
        inputs.current[key]?.focus();
    }
    function row(key: string) {
        return {onLayout: ({nativeEvent}: {nativeEvent: {layout: {y: number}}}) => {
            positions.current[key] = nativeEvent.layout.y;
            if (target === key && !focused.current) {
                focused.current = true;
                requestAnimationFrame(() => focus(key));
            }
        }};
    }
    function input(key: string) {
        const props = {
            ref: (node: ComponentRef<typeof TextInput> | null) => {inputs.current[key] = node;},
            onFocus: () => focus(key),
        };
        if (key === "play_time") return {...props, inputAccessoryViewButtonLabel: t("ui.done")};
        if (key !== "progress" && key !== "total") return props;
        return {
            ...props,
            returnKeyType: "next" as const,
            inputAccessoryViewButtonLabel: t("ui.next"),
            submitBehavior: "submit" as const,
            onSubmitEditing: () => focus(key === "progress" ? "total" : "play_time"),
        };
    }
    function validate() {
        setAttempted(true);
        const first = Object.keys(errors)[0];
        if (first) focus(first);
        return !first;
    }
    function error(key: string) {
        return attempted && errors[key] ? <Text accessibilityRole="alert" style={{color: colors.destructive}}>{errors[key]}</Text> : null;
    }
    function changeStatus(status: GameStatus) {
        const next = statusChange(form, status, origin.current, adding);
        origin.current = next.origin;
        setForm({...form, ...next.changes});
    }
    function changeDate(key: "start_date" | "end_date", date?: string) {
        if (key === "start_date") Object.assign(origin.current, {automaticStart: false, manualStart: true});
        else origin.current.manualEnd = true;
        setForm({...form, [key]: date});
    }
    function dateInput(key: "start_date" | "end_date", label: string) {
        const date = gameDate(form[key]);
        if (!date) return <Pressable accessibilityRole="button" accessibilityLabel={t("editGame.addDate") + " " + label}
            style={{minHeight: 44, justifyContent: "center"}} onPress={() => changeDate(key, localISODate())}>
            <Text style={{color: colors.accent}}>+ {t("editGame.addDate")}</Text>
        </Pressable>;

        const manual = key === "start_date" ? origin.current.manualStart : origin.current.manualEnd;
        const today = manual && localISODate(date) === localISODate();
        return <>
            <View style={{alignItems: "center", justifyContent: "center"}}>
                <DateTimePicker accessibilityLabel={label} value={date} locale={i18n?.language} mode="date" display="compact"
                    style={today ? {opacity: 0.02} : undefined}
                    onValueChange={(_, day) => changeDate(key, localISODate(day))} maximumDate={new Date()}/>
                {today && <View pointerEvents="none" accessibilityElementsHidden
                    style={{position: "absolute", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.card}}>
                    <Text style={{color: colors.accent, fontSize: 17}}>{t("editGame.today")}</Text>
                </View>}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={t("ui.remove") + " " + label}
                style={{width: 44, height: 44, justifyContent: "center", alignItems: "center"}} onPress={() => changeDate(key)}>
                <SymbolView name="minus.circle" tintColor={colors.secondaryText} size={19}/>
            </Pressable>
        </>;
    }
    function changeTracker(platform: string | undefined, tracker?: ProgressModeKey, achievements?: number) {
        if (!tracker && !platform) return;
        const fields = tracker ? trackerFields(platform, tracker) : platformFields(platform ?? "");
        if (fields.platform === form.platform && fields.progress_mode === mode) return;
        const next = {...form, ...fields};
        if (fields.progress_mode !== mode) {
            if (mode) next.progress_value = undefined;
            if (mode || total == null || achievements != null) {
                next.progress_total = trackerTotal(fields.progress_mode, achievements);
            }
        }
        setForm(next);
    }
    function changeHours(text: string) {
        setHours(text);
        setForm({...form, play_time: text ? Number(text.replace(",", ".")) : undefined});
    }
    function addHours(step: number) {
        const [whole, fraction] = hours.split(/[.,]/);
        const separator = i18n?.language === "hr" ? "," : ".";
        changeHours(String(Number(whole) + step) + (fraction ? separator + fraction : ""));
    }
    function hourShortcuts(disabled: boolean) {
        return <View style={{flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end"}}>
            {[1, 5, 10].map(step => <Pressable key={step} accessibilityRole="button"
                disabled={disabled || !!errors.play_time}
                style={{minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center"}}
                onPress={() => addHours(step)}>
                <Text style={{color: colors.accent, fontSize: 14, fontWeight: "600"}}>{"+" + step + " h"}</Text>
            </Pressable>)}
        </View>;
    }
    const dirty = !!errors.play_time || (Object.keys(form) as (keyof Game)[]).some(key => {
        const normalize = (game: Partial<Game>) => key === "start_date" || key === "end_date"
            ? game[key]?.slice(0, 10) : game[key] === "" ? undefined : game[key];
        return normalize(form) !== normalize(initial);
    });
    function setSection(y: number) { section.current = y; }
    function setScroll(node: ComponentRef<typeof ScrollView> | null) { scroll.current = node; }
    return {dirty, setScroll, setSection, input, row, validate, error, dateInput, changeStatus, changeTracker, hours, changeHours, hourShortcuts};
}
