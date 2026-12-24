import {Button, HStack, Host, Image, Menu, Text} from "@expo/ui/swift-ui";
import {accessibilityLabel as labelModifier, contentShape, font, foregroundStyle, frame, shapes} from "@expo/ui/swift-ui/modifiers";
import {StyleSheet, View, type StyleProp, type ViewStyle} from "react-native";
import {useState, type ReactElement} from "react";
import {useTheme} from "@/context/theme";

type Option = {label: string; value: string; systemImage?: string};

type Props = {
    label?: string | null;
    systemImage?: string | null;
    iconColor?: string;
    trigger?: ReactElement;
    triggerLabel?: ReactElement;
    triggerStyle?: StyleProp<ViewStyle>;
    options: Option[];
    selected?: string | null;
    accessibilityLabel?: string;
    onSelect: (value: string) => void;
};

const TRIGGER_SIZE = 44;

// Nativni iOS menu za odabir vrijednosti
export default function SelectMenu({label, systemImage, iconColor, trigger, triggerLabel, triggerStyle, options, selected, accessibilityLabel, onSelect}: Props) {
    const {themeColors: c} = useTheme();
    const a11y = accessibilityLabel ? [labelModifier(accessibilityLabel)] : [];
    const [hitSize, setHitSize] = useState({width: TRIGGER_SIZE, height: TRIGGER_SIZE});

    // Vlastita RN ikona: prikaz gore, nevidljivi menu hvata dodir nad cijelim sadržajem
    if (trigger) {
        return (
            <View style={[styles.triggerWrap, triggerStyle]} onLayout={event => {
                const {width, height} = event.nativeEvent.layout;
                if (width !== hitSize.width || height !== hitSize.height) setHitSize({width, height});
            }}>
                <View pointerEvents="none" accessibilityElementsHidden={true} style={styles.triggerIcon}>{trigger}</View>
                {triggerLabel}
                {/* Nevidljivi nativni menu hvata dodir */}
                <Host alignment="center" style={[StyleSheet.absoluteFill, styles.nativeOverlay]}>
                    <Menu
                        label={<Image systemName="circle" size={TRIGGER_SIZE} color="#000000"
                            modifiers={[frame({width: hitSize.width, height: hitSize.height})]}/>}
                        modifiers={[...a11y, contentShape(shapes.rectangle())]}
                    >
                        {options.map((option) => (
                            <Button
                                key={option.value}
                                label={option.label}
                                systemImage={(selected === option.value ? "checkmark" : option.systemImage) as any}
                                onPress={() => onSelect(option.value)}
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
        <Host alignment="center" matchContents style={{alignSelf: "center"}}>
            <Menu label={defaultTrigger} modifiers={a11y.length ? a11y : undefined}>
                {options.map((option) => (
                    <Button
                        key={option.value}
                        label={option.label}
                        systemImage={(selected === option.value ? "checkmark" : option.systemImage) as any}
                        onPress={() => onSelect(option.value)}
                    />
                ))}
            </Menu>
        </Host>
    );
}

const styles = StyleSheet.create({
    triggerWrap: {
        minHeight: TRIGGER_SIZE,
        flexDirection: "row",
        alignItems: "center",
        flexShrink: 1,
    },
    triggerIcon: {
        width: TRIGGER_SIZE,
        minHeight: TRIGGER_SIZE,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
    },
    nativeOverlay: {
        opacity: 0.02, // Alpha mora biti iznad 0.01
    },
});
