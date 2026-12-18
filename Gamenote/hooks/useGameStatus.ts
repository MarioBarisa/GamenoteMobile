import {useRef, useState} from "react";
import {Alert} from "react-native";
import {useRouter} from "expo-router";
import {useTranslation} from "react-i18next";
import * as Haptics from "expo-haptics";
import type {Game} from "@/common/Game";
import {datesForStatus, endsBeforeStart, initialGameDates, type GameStatus} from "@/common/StatusCommons";
import {useUserGames} from "@/hooks/useUserGames";

export function useGameStatus(game: Game | null) {
    const {t} = useTranslation();
    const router = useRouter();
    const {updateGame} = useUserGames();
    const busyRef = useRef(false);
    const [busy, setBusy] = useState(false);

    const changeStatus = async (next: GameStatus) => {
        if (!game || busyRef.current || game.status === next) return;
        const initial = initialGameDates(game);
        const dates = datesForStatus(game.status, next, initial);
        if (endsBeforeStart(dates.start_date, dates.end_date)) {
            Alert.alert(t("editGame.errorTitle"), t("editGame.dateOrderError"), [
                {text: t("common.cancel"), style: "cancel"},
                {text: t("common.edit"), onPress: () => router.push({
                    pathname: "/(modals)/modalEdit",
                    params: {game: JSON.stringify(game), focus: "dates"},
                })},
            ]);
            return;
        }
        const updates: Partial<Game> = {status: next};
        if (dates.start_date !== initial.start_date) updates.start_date = dates.start_date;
        if (dates.end_date !== initial.end_date) updates.end_date = dates.end_date;
        busyRef.current = true;
        setBusy(true);
        try {
            await updateGame(game.db_id ?? game.game_id, updates);
            Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => {});
        } catch {
            Alert.alert(t("editGame.errorTitle"), t("editGame.saveError"));
        } finally {
            busyRef.current = false;
            setBusy(false);
        }
    };

    return {changeStatus, busy};
}
