import {useCallback, useEffect, useRef, useState} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {SORT_OPTIONS, type SortOption} from "@/utils/gameLibrary";

const DEFAULT_SORT: SortOption = "rating_desc";

export function usePersistentSort(owner: string) {
    const [state, setState] = useState<{owner: string; value: SortOption}>({owner, value: DEFAULT_SORT});
    const selection = useRef<{owner: string; value: SortOption} | null>(null);
    const value = state.owner === owner ? state.value : DEFAULT_SORT;

    useEffect(() => {
        let active = true;
        AsyncStorage.getItem(`gamenote.librarySort.${owner}`).then(saved => {
            if (!active) return;
            if (selection.current?.owner === owner) {
                setState(selection.current);
                return;
            }
            const next = SORT_OPTIONS.includes(saved as SortOption) ? saved as SortOption : DEFAULT_SORT;
            setState({owner, value: next});
        }).catch(() => {
            if (!active) return;
            setState(selection.current?.owner === owner ? selection.current : {owner, value: DEFAULT_SORT});
        });
        return () => { active = false; };
    }, [owner]);

    const selectSort = useCallback((next: SortOption, persist = true) => {
        selection.current = {owner, value: next};
        setState({owner, value: next});
        if (persist) AsyncStorage.setItem(`gamenote.librarySort.${owner}`, next).catch(() => {});
    }, [owner]);

    return {sort: value, selectSort};
}
