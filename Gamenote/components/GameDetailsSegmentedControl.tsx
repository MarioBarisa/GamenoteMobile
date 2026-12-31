import {Host, Picker, Text as SwiftText} from "@expo/ui/swift-ui";
import {font, lineLimit, minimumScaleFactor, pickerStyle, tag} from "@expo/ui/swift-ui/modifiers";
import {StyleSheet} from "react-native";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";

export type GameDetailsSection = "details" | "additional" | "similar";

type Props = {
    showSimilar: boolean;
    value: GameDetailsSection;
    onChange: (value: GameDetailsSection) => void;
};

export default function GameDetailsSegmentedControl({value, onChange, showSimilar}: Props) {
    const {t} = useTranslation();
    const {theme} = useTheme();
    const labelModifiers = [font({size: 15, weight: "semibold"}), minimumScaleFactor(0.75), lineLimit(1)];
    return (
        <Host alignment="center" colorScheme={theme} style={styles.host}>
            <Picker label={t("gameDetails.detailsSection")} modifiers={[pickerStyle("segmented")]} selection={value} onSelectionChange={onChange}>
                <SwiftText modifiers={[tag("details"), ...labelModifiers]}>{t("gameDetails.detailsSection")}</SwiftText>
                <SwiftText modifiers={[tag("additional"), ...labelModifiers]}>{t(showSimilar ? "gameDetails.additionalShort" : "gameDetails.additionalInfoSection")}</SwiftText>
                {showSimilar && <SwiftText modifiers={[tag("similar"), ...labelModifiers]}>{t("catalog.similar")}</SwiftText>}
            </Picker>
        </Host>
    );
}

const styles = StyleSheet.create({
    // Kontrola treba eksplicitnu širinu roditelja.
    host: {width: "100%", height: 44},
});
