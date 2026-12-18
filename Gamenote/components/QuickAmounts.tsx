import {Pressable, StyleSheet, Text, View} from "react-native";
import {useTheme} from "@/context/theme";

export default function QuickAmounts({values, onSelect, label}: {
    values: string[];
    onSelect: (value: string) => void;
    label: string;
}) {
    const {themeColors} = useTheme();
    return <View style={styles.row} accessibilityLabel={label}>
        {values.map(value => <Pressable key={value} accessibilityRole="button" accessibilityLabel={`${label} ${value}`}
            onPress={() => onSelect(value)} hitSlop={6}
            style={({pressed}) => [styles.button, {backgroundColor: themeColors.background, opacity: pressed ? 0.6 : 1}]}>
            <Text style={{color: themeColors.accent, fontSize: 13, fontWeight: "700"}}>{value}</Text>
        </Pressable>)}
    </View>;
}

const styles = StyleSheet.create({
    row: {flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end"},
    button: {minWidth: 44, minHeight: 44, paddingHorizontal: 8, borderRadius: 8, alignItems: "center", justifyContent: "center"},
});
