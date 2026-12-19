import {Alert, Pressable, Share} from "react-native";
import {SymbolView} from "expo-symbols";
import {useTranslation} from "react-i18next";
import {useAuth} from "@/context/auth";
import {useTheme} from "@/context/theme";
import {useCopy} from "@/hooks/useCopy";

export default function GameShareButton({gameId, title}: {gameId?: string; title?: string}) {
    const {loggedIn} = useAuth();
    const {themeColors} = useTheme();
    const {t} = useTranslation();
    const {copy, copied} = useCopy();
    if (!loggedIn || !gameId || !/^[1-9]\d*$/.test(gameId) || !title) return null;

    const url = "https://gamenote.eu/shared?id=" + gameId;
    async function share() {
        try {
            await Share.share({message: t("gameDetails.shareText", {gameName: title, shareUrl: url})});
        } catch {
            Alert.alert(t("libraryShare.shareError"));
        }
    }

    return (
        <Pressable accessibilityRole="button" accessibilityLabel={t("gameDetails.shareA11y")}
                   accessibilityHint={t("ui.copy")} onLongPress={() => copy("link", url)} onPress={share}
                   style={{width: 44, height: 44, alignItems: "center", justifyContent: "center"}}>
            <SymbolView name={copied === "link" ? "checkmark" : "square.and.arrow.up"} size={28} tintColor={themeColors.text}/>
        </Pressable>
    );
}
