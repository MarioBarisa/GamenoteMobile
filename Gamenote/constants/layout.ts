import {StyleSheet, type ModalProps} from "react-native";

export const screenContent = StyleSheet.create({
    form: {width: "100%", maxWidth: 640, alignSelf: "center"},
    gameTitle: {fontSize: 34, fontWeight: "700", textAlign: "left", marginHorizontal: 12, marginBottom: 2},
    detail: {width: "100%", maxWidth: 800, alignSelf: "center"},
});

export const modalOrientations: ModalProps["supportedOrientations"] = ["portrait", "portrait-upside-down", "landscape"];

export const gameFormStyles = StyleSheet.create({
    content: {paddingHorizontal: 20, paddingTop: 12, paddingBottom: 32, gap: 16},
    card: {padding: 16, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth},
    title: {fontSize: 22, fontWeight: "800"},
    section: {gap: 8},
    row: {
        flexDirection: "row", flexWrap: "wrap", alignItems: "center",
        justifyContent: "space-between", minHeight: 44, gap: 6,
    },
    progressRow: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6},
    progressPair: {flexDirection: "row", alignItems: "center", gap: 6},
    controls: {flexDirection: "row", flexWrap: "wrap", maxWidth: "100%", alignItems: "center", gap: 6, marginLeft: "auto"},
    hours: {flexDirection: "row", alignItems: "center", gap: 6, marginLeft: "auto", maxWidth: "100%"},
    star: {width: 40, height: 44, alignItems: "center", justifyContent: "center"},
    label: {flexShrink: 1, fontSize: 18, fontWeight: "700"},
    input: {
        minWidth: 88, flexShrink: 1, width: 132, maxWidth: "100%", borderRadius: 10,
        padding: 12, fontSize: 16, fontVariant: ["tabular-nums"],
    },
    numInput: {
        borderRadius: 10, paddingVertical: 12, paddingHorizontal: 4, fontSize: 16, width: 68, minHeight: 44,
        textAlign: "center", fontVariant: ["tabular-nums"],
    },
    notesInput: {borderRadius: 10, padding: 12, fontSize: 15, minHeight: 100},
    saveButton: {marginTop: 16, padding: 16, borderRadius: 24, alignItems: "center"},
});
