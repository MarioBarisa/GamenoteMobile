import {StyleSheet, Text} from "react-native";
import {useTheme} from "@/context/theme";

export default function FormMessage({children}: {children: string}) {
    const {themeColors} = useTheme();
    if (!children) return null;
    return <Text accessibilityRole="alert" style={[styles.message, {color: themeColors.destructive}]}>{children}</Text>;
}

const styles = StyleSheet.create({
    message: {fontSize: 13, lineHeight: 18, marginTop: -4},
});
