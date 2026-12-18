import {Button, HStack, Host, Image, Menu, Text} from "@expo/ui/swift-ui";
import {accessibilityLabel as nativeAccessibilityLabel, contentShape, disabled as nativeDisabled, font, foregroundStyle, shapes} from "@expo/ui/swift-ui/modifiers";
import {StyleSheet, View} from "react-native";
import type {ReactElement} from "react";
import {useTheme} from "@/context/theme";

type Option = {label: string; value: string; systemImage?: string};

type Props = {
    label?: string | null;
    systemImage?: string | null;
    iconColor?: string;
    trigger?: ReactElement;
    options: Option[];
    selected?: string | null;
    onSelect: (value: string) => void;
    disabled?: boolean;
    accessibilityLabel?: string;
};

const TRIGGER_SIZE = 44;

// Nativni iOS menu za odabir vrijednosti
export default function SelectMenu({label, systemImage, iconColor, trigger, options, selected, onSelect, disabled = false, accessibilityLabel}: Props) {
    const {themeColors: c} = useTheme();
    const accessibilityModifiers = [
        ...(accessibilityLabel ? [nativeAccessibilityLabel(accessibilityLabel)] : []),
        ...(disabled ? [nativeDisabled()] : []),
    ];

    // Vlastita RN ikona: prikaz gore, nevidljivi menu hvata dodir
    if (trigger) {
        return (
            <View style={[styles.triggerWrap, {opacity: disabled ? 0.45 : 1}]} pointerEvents={disabled ? "none" : "auto"}>
                <View pointerEvents="none">{trigger}</View>
                {/* Nevidljivi nativni menu hvata dodir */}
                <Host alignment="center" style={[StyleSheet.absoluteFill, styles.nativeOverlay]}>
                    <Menu
                        label={<Image systemName="circle" size={TRIGGER_SIZE} color="#000000"/>}
                        modifiers={[contentShape(shapes.rectangle()), ...accessibilityModifiers]}
                    >
                        {options.map((option) => (
                            <Button
                                key={option.value}
                                label={option.label}
                                systemImage={(selected === option.value ? "checkmark" : option.systemImage) as any}
                                onPress={() => { if (!disabled) onSelect(option.value); }}
                            />
                        ))}
                    </Menu>
                </Host>
            </View>
        );
    }

    // Ikona gumba, null gasi ikonu
    const icon = systemImage === null ? null : (systemImage ?? "chevron.up.chevron.down");

    // Sadržaj gumba s trenutnom vrijednosti
    const defaultTrigger = (
        <HStack spacing={6}>
            {label ? (
                <Text modifiers={[font({size: 15, weight: "medium"}), foregroundStyle(c.text)]}>
                    {label}
                </Text>
            ) : null}
            {icon ? (
                <Image systemName={icon as any} size={13} color={iconColor ?? c.accent}/>
            ) : null}
        </HStack>
    );

    return (
        <View pointerEvents={disabled ? "none" : "auto"} style={{alignSelf: "center", opacity: disabled ? 0.45 : 1}}>
            <Host alignment="center" matchContents style={{minWidth: TRIGGER_SIZE, minHeight: TRIGGER_SIZE, justifyContent: "center"}}>
                <Menu label={defaultTrigger} modifiers={accessibilityModifiers}>
                    {options.map((option) => (
                        <Button
                            key={option.value}
                            label={option.label}
                            systemImage={(selected === option.value ? "checkmark" : option.systemImage) as any}
                            onPress={() => { if (!disabled) onSelect(option.value); }}
                        />
                    ))}
                </Menu>
            </Host>
        </View>
    );
}

const styles = StyleSheet.create({
    triggerWrap: {
        width: TRIGGER_SIZE,
        height: TRIGGER_SIZE,
        alignItems: "center",
        justifyContent: "center",
    },
    nativeOverlay: {
        opacity: 0.02, // Alpha mora biti iznad 0.01
    },
});
