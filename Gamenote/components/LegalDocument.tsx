import {Text} from "react-native";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";
import {screenContent} from "@/constants/layout";
import {ScreenScrollView} from "@/components/ScreenViewport";

export default function LegalDocument({document}: {document: {hr: string[]; en: string[]}}) {
    const {i18n} = useTranslation();
    const {themeColors: c} = useTheme();
    const lines = i18n.language.startsWith("hr") ? document.hr : document.en;
    return (
        <ScreenScrollView backgroundColor={c.background} contentContainerStyle={[screenContent.form, {padding: 22, gap: 12, paddingBottom: 50}]}>
            {lines.map((text, index) => text.startsWith("## ") ? (
                <Text key={index} accessibilityRole="header" style={{color: c.text, fontSize: 20, fontWeight: "700", marginTop: 14}}>
                    {text.slice(3)}
                </Text>
            ) : (
                <Text selectable key={index} style={{color: index ? c.text : c.secondaryText, fontSize: 16, lineHeight: 24}}>{text}</Text>
            ))}
        </ScreenScrollView>
    );
}
