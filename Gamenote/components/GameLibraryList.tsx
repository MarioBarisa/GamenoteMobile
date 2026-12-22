import {useCallback, useLayoutEffect, useRef, useState} from "react";
import {FlatList, StyleSheet, View, useWindowDimensions, type FlatListProps, type LayoutChangeEvent} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {SafeAreaView} from "react-native-screens/experimental";
import type {Game} from "@/common/Game";
import GameCard from "@/components/GameCard";
import {createCardVisibility} from "@/utils/cardVisibility";
import {GameCardSkeleton, GameCardCompactSkeleton} from "@/components/GameCardSkeleton";
import {useTheme} from "@/context/theme";

const GAP = 12;
const keyExtractor = (game: Game) => game.db_id ?? game.game_id;

function gridLayout(width: number, compact: boolean) {
    const contentWidth = Math.max(0, Math.min(width - 32, compact ? 1040 : 540));
    const columns = compact ? Math.max(1, Math.min(4, Math.floor((contentWidth + GAP) / 162))) : 1;
    const cardWidth = (contentWidth - (columns - 1) * GAP) / columns;
    return {columns, cardWidth, horizontalPadding: (width - contentWidth) / 2};
}

type Props = Pick<FlatListProps<Game>, "ListHeaderComponent" | "ListFooterComponent" | "refreshControl" | "keyboardDismissMode" | "keyboardShouldPersistTaps"> & {
    games: Game[];
    tab: "home" | "favorites" | "search" | "groups";
    compact: boolean;
    onDelete: (id: string) => Promise<void>;
    onGridLayout?: (grid: {columns: number; top: number; height: number}) => void;
    showSkeleton?: boolean;
    empty?: React.ReactElement;
};

export default function GameLibraryList({games, tab, compact, onDelete, showSkeleton, empty, onGridLayout, ...props}: Props) {
    const {themeColors} = useTheme();
    const {width: windowWidth} = useWindowDimensions();
    const {left, right} = useSafeAreaInsets();
    const [viewport, setViewport] = useState({width: windowWidth - left - right, firstRow: 0});
    const {columns, cardWidth, horizontalPadding} = gridLayout(viewport.width, compact);
    const lastRow = Math.ceil(games.length / columns) - 1;
    const firstRow = Math.max(0, Math.min(viewport.firstRow, lastRow));
    const initialRows = compact ? 5 : 4;
    const sidePadding = compact && games.length ? horizontalPadding - GAP / 2 : horizontalPadding;
    const list = useRef<FlatList<Game>>(null);
    const [visibility] = useState(createCardVisibility);
    const [row, setRow] = useState<{width: number; compact: boolean; top: number; height: number}>();
    const rowMeasured = row && row.width === viewport.width && row.compact === compact;
    const firstVisible = useRef<string | null>(null);
    const restoringRow = useRef<number | null>(null);

    // Promjena tražilice ne smije zamijeniti retke.
    const gridListener = useRef(onGridLayout);
    useLayoutEffect(() => {gridListener.current = onGridLayout;}, [onGridLayout]);

    const renderCell = useCallback<NonNullable<FlatListProps<Game>["CellRendererComponent"]>>(({index, children, style, onFocusCapture, onLayout}) => (
        <View style={[style, styles.cell]} onFocusCapture={onFocusCapture} onLayout={event => {
            onLayout?.(event);
            if (index === 0) {
                const {y: top, height} = event.nativeEvent.layout;
                if (height > 0) {
                    setRow({width: viewport.width, compact, top, height});
                    gridListener.current?.({columns, top, height});
                }
            }
            if (restoringRow.current !== index) return;
            restoringRow.current = null;
            list.current?.scrollToIndex({index, animated: false});
        }}>{children}</View>
    ), [columns, compact, viewport.width]);

    const trackVisible = useCallback<NonNullable<FlatListProps<Game>["onViewableItemsChanged"]>>(({viewableItems}) => {
        if (viewableItems.length) firstVisible.current = viewableItems[0].key;
        visibility.update(viewableItems);
    }, [visibility]);

    const getItemLayout = useCallback<NonNullable<FlatListProps<Game>["getItemLayout"]>>((_, index) => {
        const length = row?.height ?? 0;
        return {index, length, offset: (row?.top ?? 0) + index * length};
    }, [row]);

    const renderItem = useCallback<NonNullable<FlatListProps<Game>["renderItem"]>>(({item}) => {
        const card = <GameCard game={item} tab={tab} compact={compact} width={cardWidth}
                               visibility={visibility} onDelete={onDelete}/>;
        if (!compact) return card;
        return <View style={{width: `${100 / columns}%`, paddingHorizontal: GAP / 2}}>{card}</View>;
    }, [tab, compact, cardWidth, visibility, onDelete, columns]);

    function onLayout(event: LayoutChangeEvent) {
        const {width} = event.nativeEvent.layout;
        if (width <= 0 || width === viewport.width) return;
        const next = gridLayout(width, compact);
        if (next.columns !== columns) restoringRow.current = null;
        const visibleKey = firstVisible.current;
        const item = next.columns === columns ? -1 : games.findIndex(game => keyExtractor(game) === visibleKey);
        setViewport({width, firstRow: Math.max(0, Math.floor(item / next.columns))});
    }

    return (
        <SafeAreaView edges={{left: true, right: true}} style={[styles.fill, {backgroundColor: themeColors.background}]}>
            <View style={styles.fill} onLayout={onLayout}>
                <FlatList
                    {...props}
                    ref={list}
                    key={columns}
                    data={games}
                    getItemLayout={rowMeasured ? getItemLayout : undefined}
                    keyExtractor={keyExtractor}
                    numColumns={columns}
                    style={styles.fill}
                    contentContainerStyle={{flexGrow: 1, paddingHorizontal: sidePadding, paddingVertical: 16}}
                    contentInsetAdjustmentBehavior="automatic"
                    initialNumToRender={initialRows}
                    windowSize={7}
                    maxToRenderPerBatch={compact ? 3 : 4}
                    renderItem={renderItem}
                    initialScrollIndex={firstRow || undefined}
                    CellRendererComponent={renderCell}
                    onScrollBeginDrag={() => { restoringRow.current = null; }}
                    onScrollToIndexFailed={({index, averageItemLength}) => {
                        restoringRow.current = index;
                        const rowHeight = averageItemLength || cardWidth * 4 / 3 + 112;
                        list.current?.scrollToOffset({offset: index * rowHeight, animated: false});
                    }}
                    onViewableItemsChanged={trackVisible}
                    ListEmptyComponent={showSkeleton ? (
                        compact ? (
                            <View style={[styles.row, styles.skeletons]}>
                                {Array.from({length: 6}, (_, index) => <GameCardCompactSkeleton key={index} width={cardWidth}/>)}
                            </View>
                        ) : (
                            <>{Array.from({length: 4}, (_, index) => <GameCardSkeleton key={index}/>)}</>
                        )
                    ) : empty}
                />
            </View>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    fill: {flex: 1},
    row: {gap: GAP},
    cell: {paddingBottom: GAP},
    skeletons: {flexDirection: "row", flexWrap: "wrap"},
});
