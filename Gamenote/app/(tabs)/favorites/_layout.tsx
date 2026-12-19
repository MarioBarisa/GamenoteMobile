import { Stack } from "expo-router";
import {useGameDetailsOptions, useNavigationTheme} from "@/constants/navigationTheme";
import {useTranslation} from "react-i18next";


export default function FavoritesLayout() {
    const navTheme = useNavigationTheme();
    const gameOptions = useGameDetailsOptions();
    const {t} = useTranslation();
  return (
    <Stack screenOptions={navTheme}>
      <Stack.Screen
        name="index"
        options={{
          title: t("screens.favoritesTitle"),
        }}
      />
        <Stack.Screen name="details" options={gameOptions} />
    </Stack>
  );
}
