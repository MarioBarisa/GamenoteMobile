import {Modal, Pressable, ScrollView, StyleSheet, Text, View} from "react-native";
import {useTranslation} from "react-i18next";
import type {Game} from "@/common/Game";
import {useTheme} from "@/context/theme";

export default function OwnedGameChooser({games, onClose, onSelect}: {
    games: Game[];
    onClose: () => void;
    onSelect: (game: Game) => void;
}) {
    const {t} = useTranslation();
    const {theme, themeColors: c} = useTheme();
    return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
        <View style={styles.backdrop}>
            <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false}/>
            <View style={[styles.card, {backgroundColor: c.card, borderColor: theme === "dark" ? "#2C2C2E" : "#E5E5EA"}]}>
                <Text style={[styles.title, {color: c.text}]}>{t("search.chooseRecord")}</Text>
                <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
                    {games.map((game, index) => <Pressable key={game.db_id ?? `${game.game_id}-${index}`}
                        accessibilityRole="button" accessibilityLabel={`${game.title}${game.platform ? ` · ${game.platform}` : ""}`}
                        onPress={() => onSelect(game)} style={[styles.option, {borderColor: theme === "dark" ? "#2C2C2E" : "#E5E5EA"}]}>
                        <Text style={{color: c.text, fontSize: 16, fontWeight: "600"}}>{game.title}</Text>
                        {game.platform ? <Text style={{color: c.secondaryText, fontSize: 13}}>{game.platform}</Text> : null}
                    </Pressable>)}
                </ScrollView>
                <Pressable accessibilityRole="button" onPress={onClose} style={styles.cancel}>
                    <Text style={{color: c.accent, fontWeight: "700"}}>{t("common.cancel")}</Text>
                </Pressable>
            </View>
        </View>
    </Modal>;
}

const styles = StyleSheet.create({
    backdrop: {flex: 1, backgroundColor: "#00000088", alignItems: "center", justifyContent: "center", padding: 24},
    card: {width: "100%", maxWidth: 420, maxHeight: "80%", borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 16},
    title: {fontSize: 20, fontWeight: "700", marginBottom: 12},
    list: {flexGrow: 0, flexShrink: 1},
    option: {minHeight: 52, justifyContent: "center", paddingVertical: 8, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth},
    cancel: {minHeight: 44, alignItems: "center", justifyContent: "center", marginTop: 8},
});
