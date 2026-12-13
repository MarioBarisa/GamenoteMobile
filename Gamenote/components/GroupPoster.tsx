import {Image} from "expo-image";
import {SymbolView} from "expo-symbols";
import {View, type ImageStyle} from "react-native";
import type {Game} from "@/common/Game";
import {useGamePresentation} from "@/context/localMode";
import {useTheme} from "@/context/theme";
import {useLocalPoster} from "@/hooks/useLocalScreenshots";

export default function GroupPoster({game, style, iconSize}: {game: Game | null; style: ImageStyle; iconSize: number}) {
    const {isLocal, imageUrl} = useGamePresentation();
    const {themeColors} = useTheme();
    const uri = useLocalPoster(isLocal ? game : null) ?? imageUrl(game?.image_url);
    if (!uri) {
        return (
            <View style={[style, {backgroundColor: themeColors.background, justifyContent: "center", alignItems: "center"}]}>
                <SymbolView name="photo" size={iconSize} tintColor={themeColors.secondaryText}/>
            </View>
        );
    }
    return <Image source={{uri}} recyclingKey={uri} style={style} contentFit="cover"
                  cachePolicy={isLocal ? "memory" : "memory-disk"} transition={{duration: 200, effect: "cross-dissolve"}}/>;
}
