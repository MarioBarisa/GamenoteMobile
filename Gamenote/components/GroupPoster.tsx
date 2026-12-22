import {BlurView} from "expo-blur";
import {Image} from "expo-image";
import {StyleSheet, View} from "react-native";
import type {Game} from "@/common/Game";
import {useGamePresentation} from "@/context/localMode";
import {useTheme} from "@/context/theme";
import {useLocalPoster} from "@/hooks/useLocalScreenshots";

export default function GroupPoster({games, cardColor}: {games: Game[]; cardColor: string}) {
    const {theme} = useTheme();
    const {isLocal, imageUrl} = useGamePresentation();
    const cachePolicy = isLocal ? "memory" : "memory-disk";
    const local = isLocal ? games : [];
    const cached = [useLocalPoster(local[0]), useLocalPoster(local[1]), useLocalPoster(local[2]), useLocalPoster(local[3])];
    const posters = [];
    for (let index = 0; index < games.length && index < cached.length; index++) {
        const game = games[index];
        const uri = cached[index] || imageUrl(game.image_url) || imageUrl(game.background_image);
        if (uri) posters.push({uri, id: game.db_id ?? game.game_id});
    }

    return (
        <View style={styles.banner} pointerEvents="none" accessibilityElementsHidden>
            <View style={[StyleSheet.absoluteFill, styles.colors]}>
                {posters.map(({uri, id}) => (
                    <Image key={id} source={{uri}} recyclingKey={uri} style={styles.color}
                           cachePolicy={cachePolicy} contentFit="cover" accessible={false}/>
                ))}
            </View>
            <BlurView style={StyleSheet.absoluteFill} intensity={78} tint={theme}/>
            <View style={[StyleSheet.absoluteFill, {
                backgroundImage: `linear-gradient(180deg, transparent 38%, ${cardColor} 100%)`,
            }]}/>
            {posters.map(({uri, id}, index) => {
                const offset = index - (posters.length - 1) / 2;
                return (
                    <View key={id} style={[styles.card, {
                        zIndex: posters.length - index,
                        transform: [{translateY: offset * offset * 4}, {rotate: `${offset * 9}deg`}],
                    }]}>
                        <Image source={{uri}} recyclingKey={uri} style={styles.poster} cachePolicy={cachePolicy}
                               contentFit="contain" transition={160} accessible={false}/>
                        <View style={[StyleSheet.absoluteFill, styles.edge]}/>
                    </View>
                );
            })}
        </View>
    );
}

const styles = StyleSheet.create({
    banner: {height: 148, flexDirection: "row", alignItems: "center", justifyContent: "center", paddingHorizontal: 24},
    colors: {flexDirection: "row", overflow: "hidden"},
    color: {flex: 1},
    card: {
        width: 78, flexShrink: 1, aspectRatio: 3 / 4, marginHorizontal: -7, borderRadius: 8,
        backgroundColor: "#19191C", boxShadow: "0 5px 10px rgba(0,0,0,0.28), 0 1px 3px rgba(0,0,0,0.24)",
    },
    poster: {width: "100%", height: "100%", borderRadius: 8},
    edge: {borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.36)"},
});
