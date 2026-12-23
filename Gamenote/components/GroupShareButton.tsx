import {ActivityIndicator, Alert, Pressable, Share, StyleSheet} from "react-native";
import {useCallback, useRef, useState} from "react";
import {useFocusEffect, useRouter} from "expo-router";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import type {Group} from "@/common/groups";
import {useAuth} from "@/context/auth";
import {useLocalMode} from "@/context/localMode";
import {useTheme} from "@/context/theme";
import {useCopy} from "@/hooks/useCopy";
import {loadShareSettings, publicGroupUrl, type ShareSettings} from "@/services/libraryShare";

const CLOUD_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function GroupShareButton({group}: {group: Group}) {
    const {user} = useAuth();
    const {activeSource} = useLocalMode();
    if (activeSource !== "cloud" || !user || group.user_id !== user.id || !CLOUD_UUID.test(group.id)) return null;
    return <CloudGroupShareButton key={`${user.id}:${group.id}`} userId={user.id} groupId={group.id}/>;
}

function CloudGroupShareButton({userId, groupId}: {userId: string; groupId: string}) {
    const {t: tr} = useTranslation();
    const {themeColors: t} = useTheme();
    const router = useRouter();
    const {copy, copied} = useCopy();
    const [settings, setSettings] = useState<ShareSettings | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadFailed, setLoadFailed] = useState(false);
    const [sharing, setSharing] = useState(false);
    const sharingLock = useRef(false);
    const activeRequest = useRef<AbortController | null>(null);

    const startLoad = useCallback(() => {
        const controller = new AbortController();
        activeRequest.current?.abort();
        activeRequest.current = controller;
        setSettings(null);
        setLoadFailed(false);
        setLoading(true);
        void loadShareSettings(userId, controller.signal).then(result => {
            if (controller.signal.aborted) return;
            setSettings(result);
            setLoading(false);
        }).catch(() => {
            if (controller.signal.aborted) return;
            setLoadFailed(true);
            setLoading(false);
        });
    }, [userId]);

    useFocusEffect(useCallback(() => {
        startLoad();
        return () => {
            activeRequest.current?.abort();
            activeRequest.current = null;
        };
    }, [startLoad]));

    const url = publicGroupUrl(settings, groupId);
    const showLoadError = () => Alert.alert(tr("libraryShare.loadError"), undefined, [
        {text: tr("common.cancel"), style: "cancel"},
        {text: tr("ui.retry"), onPress: startLoad},
    ]);
    const showDisabled = () => Alert.alert(tr("groups.shareA11y"), tr("groups.shareDisabled"), [
        {text: tr("common.cancel"), style: "cancel"},
        {text: tr("libraryShare.title"), onPress: () => router.push("/(modals)/shareProfileModal")},
    ]);

    async function share() {
        if (!url || sharingLock.current) return;
        sharingLock.current = true;
        setSharing(true);
        try {
            await Share.share({url});
        } catch {
            Alert.alert(tr("libraryShare.shareError"));
        } finally {
            sharingLock.current = false;
            setSharing(false);
        }
    }

    if (loading) return <ActivityIndicator style={styles.indicator} color={t.accent} accessibilityLabel={tr("libraryShare.title")}/>;
    if (loadFailed) return <Pressable accessibilityRole="button" accessibilityLabel={tr("ui.retry")}
        accessibilityHint={tr("libraryShare.loadError")} onPress={showLoadError} style={styles.button}>
        <SymbolView name="arrow.clockwise" size={22} tintColor={t.secondaryText}/>
    </Pressable>;
    if (!settings) return null;
    if (settings.share_scope === "none") return <Pressable accessibilityRole="button" accessibilityLabel={tr("groups.shareA11y")}
        accessibilityHint={tr("groups.shareDisabled")} onPress={showDisabled} onLongPress={showDisabled} style={styles.button}>
        <SymbolView name="square.and.arrow.up" size={24} tintColor={t.secondaryText}/>
    </Pressable>;
    if (!url) return null;
    if (sharing) return <ActivityIndicator style={styles.indicator} color={t.accent} accessibilityLabel={tr("groups.shareA11y")}/>;
    return <Pressable accessibilityRole="button" accessibilityLabel={tr("groups.shareA11y")} accessibilityHint={tr("ui.copy")}
        onPress={() => void share()} onLongPress={() => void copy("group", url)} style={styles.button}>
        <SymbolView name={copied === "group" ? "checkmark" : "square.and.arrow.up"} size={24} tintColor={t.text}/>
    </Pressable>;
}

const styles = StyleSheet.create({
    indicator: {width: 44, height: 44},
    button: {width: 44, height: 44, alignItems: "center", justifyContent: "center"},
});
