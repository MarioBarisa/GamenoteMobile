import {memo} from "react";
import {Pressable, StyleSheet, Text, View} from "react-native";
import {Image} from "expo-image";
import {SymbolView} from "expo-symbols";
import {Link, router} from "expo-router";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";
import {gameDate} from "@/common/StatusCommons";
import {catalogScoreColor} from "@/utils/catalog";
import CatalogPreview, {CATALOG_PREVIEW_HEIGHT, type CatalogResult} from "@/components/CatalogPreview";

type CatalogProps = {item: CatalogResult; owned: boolean; local: boolean; push?: boolean; onOpen?: () => void};

export const CatalogGameCard = memo(function CatalogGameCard({item, owned, local, push, onOpen}: CatalogProps) {
  const {t, i18n} = useTranslation();
  const {themeColors: c, theme} = useTheme();
  const score = local ? item.igdb_rating : item.metacritic;
  const date = gameDate(item.released)?.toLocaleDateString(i18n.language);
  const cover = item.background_image || item.background_image_additional;
  const label = [item.name, date, owned && t("search.inLibrary")].filter(Boolean).join(", ");
  const poster = cover ? (
    <Image source={{uri: cover}} recyclingKey={cover} style={styles.image} contentFit="contain"
           cachePolicy={local ? "memory" : "memory-disk"}/>
  ) : (
    <View style={styles.imagePlaceholder}><SymbolView name="gamecontroller.fill" size={40} tintColor={c.secondaryText}/></View>
  );
  const summary = (
    <View>
      <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2}
            style={[styles.catalogLine, {fontWeight: "700", color: catalogScoreColor(score, theme)}]}>
        {score ? (local ? "IGDB" : "Metacritic") + " · " + score : ""}
      </Text>
      <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2}
            style={[styles.catalogLine, {color: c.secondaryText}]}>{date}</Text>
    </View>
  );

  return (
    <Link push={push} href={{pathname: "/catalog", params: {game: JSON.stringify(item)}}} asChild onPress={onOpen}>
      <Link.Trigger>
        <Pressable accessibilityLabel={label} accessibilityRole="link">
          <View style={[styles.card, {backgroundColor: c.card, borderColor: theme === "dark" ? "#2C2C2E" : "#E5E5EA"}]}>
            <View style={[styles.imageContainer, {backgroundColor: c.backgroundModal}]}>
              {poster}
              {owned && <View style={styles.owned}>
                <SymbolView name="checkmark.seal.fill" size={15} tintColor="#FFFFFF"/>
                <Text style={{color: "#FFFFFF", fontSize: 12, fontWeight: "700", flexShrink: 1}}>{t("search.inLibrary")}</Text>
              </View>}
            </View>
            <View style={[styles.cardBody, {gap: 6, padding: 10}]}>
              <Text style={[styles.catalogTitle, {color: c.text}]} numberOfLines={2} maxFontSizeMultiplier={1.2}>{item.name}</Text>
              {summary}
            </View>
          </View>
        </Pressable>
      </Link.Trigger>
      <Link.Preview style={{width: 328, height: CATALOG_PREVIEW_HEIGHT}}>
        <CatalogPreview item={item} local={local} owned={owned}/>
      </Link.Preview>
      <Link.Menu>
        <Link.MenuAction icon="plus.circle" onPress={() => {
          onOpen?.();
          router.push({pathname: "/(modals)/addGameModal", params: {catalogId: String(item.id)}});
        }}>{t("addGame.addButton")}</Link.MenuAction>
      </Link.Menu>
    </Link>
  );
});

const styles = StyleSheet.create({
  catalogTitle: {fontSize: 15, lineHeight: 19, height: 46, fontWeight: "700"},
  catalogLine: {height: 20, fontSize: 13, lineHeight: 16},
  owned: {position: "absolute", bottom: 8, left: 8, right: 8, flexDirection: "row", alignItems: "center",
    alignSelf: "flex-start", gap: 4, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 9, backgroundColor: "#117449"},
  card: {
    isolation: "isolate",
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  imageContainer: {
    isolation: "isolate",
    overflow: "hidden",
    width: '100%',
    aspectRatio: 3 / 4,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  imagePlaceholder: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cardBody: {
    padding: 8,
  },
});
