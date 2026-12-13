import {useEffect, useState} from "react";
import {AccessibilityInfo} from "react-native";
import {useReducedMotion} from "react-native-reanimated";

export function useRecapMotion() {
    const initialMotion = useReducedMotion();
    const [reduced, setReduced] = useState(initialMotion);
    useEffect(() => {
        let active = true;
        void AccessibilityInfo.isReduceMotionEnabled().then(value => {
            if (active) setReduced(value);
        }).catch(() => {});
        const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
        return () => { active = false; listener.remove(); };
    }, []);
    return reduced;
}
