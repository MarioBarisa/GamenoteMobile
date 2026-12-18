import {useCallback, useState} from "react";
import {Alert} from "react-native";
import {usePreventRemove} from "expo-router";
import {useTranslation} from "react-i18next";

export function useUnsavedChanges(dirty: boolean, saving: boolean) {
    const {t} = useTranslation();
    const [allowed, setAllowed] = useState(false);
    const disablePrevention = usePreventRemove((dirty || saving) && !allowed, ({repeat}) => {
        if (saving) return;
        Alert.alert(t("form.discardTitle"), t("form.discardMessage"), [
            {text: t("form.keepEditing"), style: "cancel"},
            {
                text: t("form.discard"),
                style: "destructive",
                onPress: () => {
                    setAllowed(true);
                    repeat();
                },
            },
        ]);
    });

    return useCallback(() => {
        setAllowed(true);
        disablePrevention();
    }, [disablePrevention]);
}
