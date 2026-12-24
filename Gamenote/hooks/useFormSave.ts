import {useSettings} from "@/context/settings";
import {useRef, useState} from "react";
import {Alert} from "react-native";
import {usePreventRemove, useRouter} from "expo-router";
import {useTranslation} from "react-i18next";
import * as Haptics from "expo-haptics";

export function saveError(error: unknown, local = false) {
    if (local && error instanceof Error && error.message === "localConflict") return "ui.conflict";
    if (local) return error instanceof Error && error.message === "localGame" ? "gameDetails.notFound" : "screens.localMode.storageError";
    const failure = error as {message?: string; code?: string; status?: number};
    if (failure?.status === 401 || /session|jwt/i.test(failure?.message ?? "") || failure?.code === "PGRST301") return "ui.session";
    return /network|fetch|offline|timeout/i.test(failure?.message ?? "") ? "ui.network" : "editGame.saveError";
}

export function useMembershipChanges(ids: string[], availableIds?: ReadonlySet<string>) {
    const [changes, setChanges] = useState(new Map<string, boolean>());
    const current = new Set(ids);
    const add: string[] = [];
    const remove: string[] = [];
    for (const [id, selected] of changes) {
        if (availableIds && !availableIds.has(id)) continue;
        if (selected !== current.has(id)) (selected ? add : remove).push(id);
    }
    function isSelected(id: string) {
        return changes.get(id) ?? current.has(id);
    }
    function toggle(id: string) {
        setChanges(previous => {
            const next = new Map(previous);
            const selected = !(previous.get(id) ?? current.has(id));
            if (selected === current.has(id)) next.delete(id);
            else next.set(id, selected);
            return next;
        });
    }
    function setMany(ids: string[], selected: boolean) {
        setChanges(previous => {
            const next = new Map(previous);
            for (const id of new Set(ids)) {
                if (selected === current.has(id)) next.delete(id);
                else next.set(id, selected);
            }
            return next;
        });
    }
    return {add, remove, isSelected, toggle, setMany};
}

export function useFormSave(dirty: boolean, busy = false) {
    const {t} = useTranslation();
    const router = useRouter();
    const {vibrationsEnabled} = useSettings();
    const lock = useRef(false);
    const [saving, setSaving] = useState(false);
    const [leaving, setLeaving] = useState(false);
    const disable = usePreventRemove(!leaving && (dirty || saving || busy), ({repeat}) => {
        if (lock.current || busy) return;
        Alert.alert(t("ui.confirm"), t("ui.lost"), [
            {text: t("ui.keep"), style: "cancel"},
            {text: t("ui.discard"), style: "destructive", onPress: () => {
                if (lock.current) return;
                setLeaving(true);
                repeat();
            }},
        ]);
    });

    function begin() {
        if (busy || lock.current) return false;
        lock.current = true;
        setSaving(true);
        return true;
    }

    function unlock() {
        lock.current = false;
        setSaving(false);
    }

    function close(success = true) {
        setLeaving(true);
        disable();
        if (success && vibrationsEnabled) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        router.back();
    }

    async function finish(operations: (() => Promise<void>)[] = []) {
        let pending = operations;
        while (pending.length) {
            const failed = [];
            for (const operation of pending) {
                try { await operation(); } catch { failed.push(operation); }
            }
            if (!failed.length) break;
            const retry = await new Promise<boolean>(resolve => Alert.alert(t("ui.partial"), undefined, [
                {text: t("ui.done"), style: "cancel", onPress: () => resolve(false)},
                {text: t("ui.retry"), onPress: () => resolve(true)},
            ]));
            if (!retry) return close(false);
            pending = failed;
        }
        close();
    }

    return {begin, unlock, close, finish, saving};
}
