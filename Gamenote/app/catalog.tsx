import {useState} from "react";
import {useIsFocused} from "expo-router";
import CatalogDetails from "./(tabs)/search/rawg-details";

export default function CatalogScreen() {
    const focused = useIsFocused();
    const [opened, setOpened] = useState(focused);
    // Pregled ima vlastiti sažetak igre.
    if (!opened && !focused) return null;
    if (!opened) setOpened(true);
    return <CatalogDetails/>;
}
