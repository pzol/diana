import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Animated, PanResponder, Platform, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Icon, Tappable, Text, themedStyles, useColors, radius, space, type IconName } from "@/ui";

const ACTION_WIDTH = 86;
const SNAP_OPEN_THRESHOLD = -48;
const FULL_DELETE_THRESHOLD = -150;

function fireHaptic(kind: "snap" | "threshold" | "delete"): void {
  if (Platform.OS === "web") return;
  if (kind === "snap") {
    void Haptics.selectionAsync().catch(() => {});
  } else if (kind === "threshold") {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  } else {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  }
}

function createSwipeHapticTracker() {
  let crossed = false;
  return {
    reset() {
      crossed = false;
    },
    onDragX(nextX: number) {
      if (nextX <= FULL_DELETE_THRESHOLD && !crossed) {
        crossed = true;
        fireHaptic("threshold");
      } else if (nextX > FULL_DELETE_THRESHOLD + 12 && crossed) {
        crossed = false;
      }
    },
  };
}

const useSt = themedStyles((c) => ({
  container: {
    position: "relative",
    overflow: "hidden",
    borderRadius: radius.md,
  },
  backdrop: {
    position: "absolute",
    top: 1,
    right: 1,
    bottom: 1,
    left: 1,
    backgroundColor: c.danger,
    borderRadius: radius.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
  },
  deleteBtn: {
    width: ACTION_WIDTH,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    paddingHorizontal: space.xs,
  },
  deleteText: {
    color: c.onPrimary,
  },
}));

const rowCallbacks = new WeakMap<
  Animated.Value,
  { onDelete: () => void; isDeleting: boolean; dismissOnDelete: boolean }
>();

function getRowState(key: Animated.Value, fallbackOnDelete: () => void, dismissOnDelete: boolean) {
  let state = rowCallbacks.get(key);
  if (!state) {
    state = { onDelete: fallbackOnDelete, isDeleting: false, dismissOnDelete };
    rowCallbacks.set(key, state);
  }
  return state;
}

function springTo(translateX: Animated.Value, toValue: number) {
  Animated.spring(translateX, {
    toValue,
    useNativeDriver: true,
    bounciness: 0,
    speed: 22,
  }).start();
}

export function SwipeToDeleteRow({
  children,
  itemLabel,
  actionLabel = "Delete",
  actionIcon = "trash",
  tone = "danger",
  cornerRadius = radius.md,
  disabled = false,
  dismissOnDelete = true,
  onDelete,
}: {
  children: ReactNode;
  itemLabel: string;
  actionLabel?: string;
  actionIcon?: IconName;
  tone?: "danger" | "warning";
  cornerRadius?: number;
  disabled?: boolean;
  dismissOnDelete?: boolean;
  onDelete: () => void;
}) {
  const st = useSt();
  const c = useColors();
  const [translateX] = useState(() => new Animated.Value(0));
  const [isOpen, setIsOpen] = useState(false);
  const [prevDisabled, setPrevDisabled] = useState(disabled);
  if (disabled !== prevDisabled) {
    setPrevDisabled(disabled);
    if (disabled && isOpen) {
      setIsOpen(false);
    }
  }

  useEffect(() => {
    const state = getRowState(translateX, onDelete, dismissOnDelete);
    state.onDelete = onDelete;
    state.dismissOnDelete = dismissOnDelete;
  }, [translateX, onDelete, dismissOnDelete]);

  useEffect(() => {
    if (!disabled) return;
    if (rowCallbacks.get(translateX)?.isDeleting) return;
    springTo(translateX, 0);
  }, [disabled, translateX]);

  const triggerDelete = useCallback(() => {
    const state = rowCallbacks.get(translateX);
    if (!state || state.isDeleting) return;
    if (!state.dismissOnDelete) {
      fireHaptic("delete");
      setIsOpen(false);
      springTo(translateX, 0);
      state.onDelete();
      return;
    }
    state.isDeleting = true;
    fireHaptic("delete");
    Animated.timing(translateX, {
      toValue: -360,
      duration: 150,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished) {
        state.isDeleting = false;
        return;
      }
      setIsOpen(false);
      state.onDelete();
    });
  }, [translateX]);

  const panResponder = useMemo(() => {
    const hapticTracker = createSwipeHapticTracker();

    return PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gesture) => {
        if (disabled || rowCallbacks.get(translateX)?.isDeleting) return false;
        const isHorizontal = Math.abs(gesture.dx) > 10 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4;
        if (!isHorizontal) return false;
        return gesture.dx < 0 || isOpen;
      },
      onPanResponderGrant: () => {
        hapticTracker.reset();
      },
      onPanResponderMove: (_evt, gesture) => {
        const base = isOpen ? -ACTION_WIDTH : 0;
        const next = Math.min(0, Math.max(-240, base + gesture.dx));
        hapticTracker.onDragX(next);
        translateX.setValue(next);
      },
      onPanResponderRelease: (_evt, gesture) => {
        hapticTracker.reset();
        const base = isOpen ? -ACTION_WIDTH : 0;
        const finalX = base + gesture.dx;
        if (finalX <= FULL_DELETE_THRESHOLD || (gesture.vx < -1.1 && finalX < -80)) {
          triggerDelete();
          return;
        }
        if (finalX <= SNAP_OPEN_THRESHOLD) {
          if (!isOpen) fireHaptic("snap");
          setIsOpen(true);
          springTo(translateX, -ACTION_WIDTH);
        } else {
          setIsOpen(false);
          springTo(translateX, 0);
        }
      },
      onPanResponderTerminate: () => {
        hapticTracker.reset();
        setIsOpen(false);
        springTo(translateX, 0);
      },
    });
  }, [translateX, disabled, isOpen, triggerDelete]);

  const handleDeletePress = () => {
    if (disabled) return;
    const state = getRowState(translateX, onDelete, dismissOnDelete);
    state.onDelete = onDelete;
    state.dismissOnDelete = dismissOnDelete;
    triggerDelete();
  };

  return (
    <View style={[st.container, { borderRadius: cornerRadius }]}>
      <View
        style={[
          st.backdrop,
          { backgroundColor: tone === "warning" ? c.warning : c.danger, borderRadius: Math.max(0, cornerRadius - 1) },
        ]}
      >
        <Tappable
          label={`${actionLabel} ${itemLabel}`}
          disabled={disabled}
          onPress={handleDeletePress}
          style={st.deleteBtn}
        >
          <Icon name={actionIcon} size={20} color="onPrimary" />
          <Text variant="caption" style={st.deleteText}>
            {actionLabel}
          </Text>
        </Tappable>
      </View>

      <Animated.View style={{ transform: [{ translateX }] }} {...panResponder.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}
