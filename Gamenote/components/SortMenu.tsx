import {Host, Image, Label, Menu, Picker} from "@expo/ui/swift-ui";
import {accessibilityLabel, contentShape, frame, pickerStyle, shapes, tag} from "@expo/ui/swift-ui/modifiers";
import {useTranslation} from "react-i18next";
import {useTheme} from "@/context/theme";
import type {SortKey} from "@/utils/library";

const icons = {
    original: "arrow.up.arrow.down",
    newest: "calendar.badge.plus",
    oldest: "calendar.badge.clock",
    az: "a.square",
    za: "z.square",
    rating: "star.fill",
    lowest: "star",
    playtime: "hourglass.bottomhalf.filled",
    shortest: "hourglass.tophalf.filled",
} as const;

type Props<T extends SortKey | "original"> = {
    selected: T;
    options: readonly T[];
    onSelect: (value: T) => void;
};

export default function SortMenu<T extends SortKey | "original">({selected, options, onSelect}: Props<T>) {
    const {t} = useTranslation();
    const {themeColors} = useTheme();
    const label = t("favorites.sortLabel");
    return (
        <Host style={{width: 44, height: 44}} alignment="center">
            <Menu label={<Image systemName={icons[selected]} color={themeColors.accent} size={22}
                                modifiers={[frame({width: 44, height: 44}), contentShape(shapes.rectangle())]}/>}
                  modifiers={[accessibilityLabel(label + ", " + t("ui." + selected))]}>
                <Picker label={label} selection={selected} onSelectionChange={onSelect} modifiers={[pickerStyle("inline")]}>
                    {options.map(key => <Label key={key} title={t("ui." + key)} systemImage={icons[key]} modifiers={[tag(key)]}/>)}
                </Picker>
            </Menu>
        </Host>
    );
}
