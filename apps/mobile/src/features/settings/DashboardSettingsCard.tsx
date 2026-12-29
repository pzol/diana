import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, Switch, View, type LayoutChangeEvent } from "react-native";
import * as Haptics from "expo-haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { DashboardCardId } from "@diana/contracts";
import { DASHBOARD_CARD_META, getDashboardCardGateBadge } from "@/features/dashboard/dashboardCardMeta";
import { foodLogActions, getFoodLogStateSnapshot, useFoodLog } from "@/store/foodLogStore";
import { Badge, Card, Icon, Tappable, Text, radius, space, themedStyles, useColors } from "@/ui";

const DEFAULT_ROW_HEIGHT = 72;
const ARROW_HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 6 };

const useSt = themedStyles((c) => ({
  container: {
    gap: space.md,
  },
  listCard: {
    padding: space.xs,
    overflow: "visible",
  },
  rowWrap: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "transparent",
  },
  rowInner: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: DEFAULT_ROW_HEIGHT,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    gap: space.sm,
  },
  dragHandle: {
    paddingVertical: space.sm,
    paddingHorizontal: space.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTextDimmed: {
    opacity: 0.45,
  },
  gateBadge: {
    marginTop: 2,
  },
  reorderArrows: {
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  arrowBtn: {
    width: 28,
    height: 24,
    borderRadius: radius.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  divider: {
    height: 1,
    backgroundColor: c.border,
    marginHorizontal: space.sm,
  },
  infoBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  infoText: {
    flex: 1,
  },
}));

function triggerSelectionHaptic() {
  if (Platform.OS === "web") return;
  void Haptics.selectionAsync().catch(() => {});
}

type DraggableCardRowProps = {
  cardId: DashboardCardId;
  index: number;
  itemCount: number;
  visible: boolean;
  isDraggingAny: boolean;
  gateBadge: string | null;
  activeCardId: SharedValue<string | null>;
  activeStartIndex: SharedValue<number>;
  targetIndex: SharedValue<number>;
  dragY: SharedValue<number>;
  settling: SharedValue<boolean>;
  rowHeights: SharedValue<number[]>;
  elevatedBg: string;
  activeBorderColor: string;
  onMeasureHeight: (cardId: DashboardCardId, height: number) => void;
  onDragStart: () => void;
  onSlotChange: () => void;
  onDragCommit: (cardId: DashboardCardId, toIndex: number) => void;
  onDragReset: () => void;
};

function DraggableCardRow({
  cardId,
  index,
  itemCount,
  visible,
  isDraggingAny,
  gateBadge,
  activeCardId,
  activeStartIndex,
  targetIndex,
  dragY,
  settling,
  rowHeights,
  elevatedBg,
  activeBorderColor,
  onMeasureHeight,
  onDragStart,
  onSlotChange,
  onDragCommit,
  onDragReset,
}: DraggableCardRowProps) {
  const st = useSt();
  const c = useColors();
  const meta = DASHBOARD_CARD_META[cardId];
  const isFirst = index === 0;
  const isLast = index === itemCount - 1;

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(4)
        .onStart(() => {
          if (activeCardId.get() !== null) return;
          activeCardId.set(cardId);
          activeStartIndex.set(index);
          targetIndex.set(index);
          dragY.set(0);
          settling.set(false);
          scheduleOnRN(onDragStart);
        })
        .onUpdate((event) => {
          if (activeCardId.get() !== cardId || settling.get()) return;
          dragY.set(event.translationY);
          const startIdx = activeStartIndex.get();
          const heights = rowHeights.get();
          const activeH = heights[startIdx] ?? DEFAULT_ROW_HEIGHT;
          let fromTop = 0;
          for (let i = 0; i < startIdx; i += 1) {
            fromTop += heights[i] ?? DEFAULT_ROW_HEIGHT;
          }
          const draggedCenter = fromTop + activeH / 2 + event.translationY;
          let nextTarget = itemCount - 1;
          let accTop = 0;
          for (let i = 0; i < itemCount; i += 1) {
            const h = heights[i] ?? DEFAULT_ROW_HEIGHT;
            if (draggedCenter < accTop + h) {
              nextTarget = i;
              break;
            }
            accTop += h;
          }
          if (nextTarget < 0) nextTarget = 0;
          if (nextTarget !== targetIndex.get()) {
            targetIndex.set(nextTarget);
            scheduleOnRN(onSlotChange);
          }
        })
        .onFinalize(() => {
          if (activeCardId.get() !== cardId || settling.get()) return;
          const startIdx = activeStartIndex.get();
          const to = targetIndex.get();
          const heights = rowHeights.get();
          let destOffset = 0;
          if (to > startIdx) {
            for (let i = startIdx + 1; i <= to; i += 1) {
              destOffset += heights[i] ?? DEFAULT_ROW_HEIGHT;
            }
          } else if (to < startIdx) {
            for (let i = to; i < startIdx; i += 1) {
              destOffset -= heights[i] ?? DEFAULT_ROW_HEIGHT;
            }
          }
          settling.set(true);
          if (to !== startIdx) {
            dragY.set(
              withTiming(destOffset, { duration: 140 }, (finished) => {
                if (finished) {
                  scheduleOnRN(onDragCommit, cardId, to);
                }
              }),
            );
          } else {
            dragY.set(
              withTiming(0, { duration: 120 }, (finished) => {
                if (finished) {
                  activeCardId.set(null);
                  activeStartIndex.set(-1);
                  targetIndex.set(-1);
                  dragY.set(0);
                  settling.set(false);
                  scheduleOnRN(onDragReset);
                }
              }),
            );
          }
        }),
    [
      activeCardId,
      activeStartIndex,
      cardId,
      dragY,
      index,
      itemCount,
      onDragCommit,
      onDragReset,
      onDragStart,
      onSlotChange,
      rowHeights,
      settling,
      targetIndex,
    ],
  );

  const animatedStyle = useAnimatedStyle(() => {
    const currentActiveId = activeCardId.get();
    if (currentActiveId === null) {
      return {
        transform: [{ translateY: 0 }, { scale: 1 }],
        zIndex: 0,
        elevation: 0,
        backgroundColor: "transparent",
        borderColor: "transparent",
      };
    }

    if (currentActiveId === cardId) {
      const isSettling = settling.get();
      return {
        transform: [{ translateY: dragY.get() }, { scale: withTiming(isSettling ? 1 : 1.02, { duration: 120 }) }],
        zIndex: 20,
        elevation: isSettling ? 2 : 6,
        backgroundColor: elevatedBg,
        borderColor: activeBorderColor,
      };
    }

    const activeIdx = activeStartIndex.get();
    let shift = 0;
    if (activeIdx !== -1) {
      const target = targetIndex.get();
      const shiftHeight = rowHeights.get()[activeIdx] ?? DEFAULT_ROW_HEIGHT;
      if (activeIdx < target && index > activeIdx && index <= target) {
        shift = -shiftHeight;
      } else if (activeIdx > target && index >= target && index < activeIdx) {
        shift = shiftHeight;
      }
    }

    return {
      transform: [{ translateY: withTiming(shift, { duration: 150 }) }, { scale: 1 }],
      zIndex: 0,
      elevation: 0,
      backgroundColor: "transparent",
      borderColor: "transparent",
    };
  }, [
    activeBorderColor,
    activeCardId,
    activeStartIndex,
    cardId,
    dragY,
    elevatedBg,
    index,
    rowHeights,
    settling,
    targetIndex,
  ]);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const height = event.nativeEvent.layout.height;
      if (height > 0) {
        onMeasureHeight(cardId, height);
      }
    },
    [cardId, onMeasureHeight],
  );

  return (
    <Animated.View style={[st.rowWrap, animatedStyle]} onLayout={handleLayout}>
      {index > 0 ? <View style={st.divider} /> : null}
      <View style={st.rowInner}>
        <GestureDetector gesture={panGesture}>
          <View style={st.dragHandle} accessible={false} importantForAccessibility="no-hide-descendants">
            <Icon name="drag" size={20} color="textSubtle" />
          </View>
        </GestureDetector>

        <View style={[st.rowText, !visible ? st.rowTextDimmed : null]}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {meta.title}
          </Text>
          <Text variant="small" color="textMuted" numberOfLines={2}>
            {meta.description}
          </Text>
          {gateBadge ? <Badge label={gateBadge} tone="neutral" style={st.gateBadge} /> : null}
        </View>

        <View style={st.reorderArrows}>
          <Tappable
            label={`Move ${meta.title} up`}
            disabled={isFirst || isDraggingAny}
            hitSlop={ARROW_HIT_SLOP}
            onPress={() => {
              triggerSelectionHaptic();
              foodLogActions.moveDashboardCard(cardId, "up");
            }}
            style={st.arrowBtn}
          >
            <Icon name="chevronUp" size={18} color={isFirst || isDraggingAny ? "borderStrong" : "textMuted"} />
          </Tappable>
          <Tappable
            label={`Move ${meta.title} down`}
            disabled={isLast || isDraggingAny}
            hitSlop={ARROW_HIT_SLOP}
            onPress={() => {
              triggerSelectionHaptic();
              foodLogActions.moveDashboardCard(cardId, "down");
            }}
            style={st.arrowBtn}
          >
            <Icon name="chevronDown" size={18} color={isLast || isDraggingAny ? "borderStrong" : "textMuted"} />
          </Tappable>
        </View>

        <Switch
          value={visible}
          disabled={isDraggingAny}
          onValueChange={(value) => foodLogActions.setDashboardCardVisible(cardId, value)}
          trackColor={{ false: c.borderStrong, true: c.primary }}
          accessibilityLabel={`Show ${meta.title} on Dashboard`}
        />
      </View>
    </Animated.View>
  );
}

export function DashboardSettingsCard({ onDraggingChange }: { onDraggingChange?: (dragging: boolean) => void }) {
  const st = useSt();
  const c = useColors();
  const { state } = useFoodLog();
  const order = state.dashboardLayout.order;
  const hiddenSet = useMemo(
    () => new Set<DashboardCardId>(state.dashboardLayout.hidden),
    [state.dashboardLayout.hidden],
  );
  const [isDraggingAny, setIsDraggingAny] = useState(false);
  const [prevOrder, setPrevOrder] = useState(order);

  if (prevOrder !== order) {
    setPrevOrder(order);
    if (isDraggingAny) {
      setIsDraggingAny(false);
    }
  }

  useEffect(() => {
    onDraggingChange?.(isDraggingAny);
  }, [isDraggingAny, onDraggingChange]);

  const activeCardId = useSharedValue<string | null>(null);
  const activeStartIndex = useSharedValue(-1);
  const targetIndex = useSharedValue(-1);
  const dragY = useSharedValue(0);
  const settling = useSharedValue(false);
  const rowHeights = useSharedValue<number[]>(order.map(() => DEFAULT_ROW_HEIGHT));
  const heightsByIdRef = useRef<Partial<Record<DashboardCardId, number>>>({});

  const syncRowHeights = useCallback(
    (nextOrder: readonly DashboardCardId[]) => {
      rowHeights.set(nextOrder.map((id) => heightsByIdRef.current[id] ?? DEFAULT_ROW_HEIGHT));
    },
    [rowHeights],
  );

  useEffect(() => {
    syncRowHeights(order);
  }, [order, syncRowHeights]);

  // Clear drag offsets synchronously once the committed order renders (or if an external sync changes order mid-drag).
  useLayoutEffect(() => {
    if (activeCardId.get() !== null) {
      activeCardId.set(null);
      activeStartIndex.set(-1);
      targetIndex.set(-1);
      dragY.set(0);
      settling.set(false);
    }
  }, [activeCardId, activeStartIndex, dragY, order, settling, targetIndex]);

  const handleMeasureHeight = useCallback(
    (cardId: DashboardCardId, height: number) => {
      const prev = heightsByIdRef.current[cardId];
      if (prev !== undefined && Math.abs(prev - height) < 0.5) return;
      heightsByIdRef.current[cardId] = height;
      syncRowHeights(order);
    },
    [order, syncRowHeights],
  );

  const handleDragStart = useCallback(() => {
    triggerSelectionHaptic();
    setIsDraggingAny(true);
  }, []);

  const handleSlotChange = useCallback(() => {
    triggerSelectionHaptic();
  }, []);

  const handleDragReset = useCallback(() => {
    setIsDraggingAny(false);
  }, []);

  const handleDragCommit = useCallback(
    (draggedCardId: DashboardCardId, toIndex: number) => {
      const currentFromIndex = getFoodLogStateSnapshot().dashboardLayout.order.indexOf(draggedCardId);
      setIsDraggingAny(false);
      if (currentFromIndex >= 0 && currentFromIndex !== toIndex) {
        foodLogActions.reorderDashboardCards(currentFromIndex, toIndex);
        return;
      }
      activeCardId.set(null);
      activeStartIndex.set(-1);
      targetIndex.set(-1);
      dragY.set(0);
      settling.set(false);
    },
    [activeCardId, activeStartIndex, dragY, settling, targetIndex],
  );

  return (
    <View style={st.container}>
      <Card style={st.listCard}>
        {order.map((cardId, index) => {
          const visible = !hiddenSet.has(cardId);
          const gateBadge = getDashboardCardGateBadge(cardId, {
            showAlcohol: state.showAlcohol,
            showBowelTracking: state.showBowelTracking,
          });
          return (
            <DraggableCardRow
              key={cardId}
              cardId={cardId}
              index={index}
              itemCount={order.length}
              visible={visible}
              isDraggingAny={isDraggingAny}
              gateBadge={gateBadge}
              activeCardId={activeCardId}
              activeStartIndex={activeStartIndex}
              targetIndex={targetIndex}
              dragY={dragY}
              settling={settling}
              rowHeights={rowHeights}
              elevatedBg={c.surfaceElevated}
              activeBorderColor={c.primary}
              onMeasureHeight={handleMeasureHeight}
              onDragStart={handleDragStart}
              onSlotChange={handleSlotChange}
              onDragCommit={handleDragCommit}
              onDragReset={handleDragReset}
            />
          );
        })}
      </Card>

      <View style={st.infoBox}>
        <Icon name="dashboard" size={18} color="textMuted" />
        <Text variant="small" color="textMuted" style={st.infoText}>
          Weekly Check-In stays pinned at the top whenever a check-in is due.
        </Text>
      </View>
    </View>
  );
}
