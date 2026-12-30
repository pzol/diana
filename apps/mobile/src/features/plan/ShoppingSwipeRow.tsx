import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Animated, PanResponder, View } from "react-native";
import { animateSwipeDismiss, fireSwipeHaptic, springSwipeTo } from "@/features/shared/swipeRowRuntime";
import { Icon, Tappable, Text, themedStyles, useColors, space } from "@/ui";
import {
  SWIPE_ACTION_WIDTH,
  SWIPE_FULL_COMMIT_THRESHOLD,
  clampSwipeOffset,
  resolveSwipeDoneMeta,
  resolveSwipeRelease,
  shouldCaptureHorizontalSwipe,
  type SwipeSide,
} from "./shoppingSwipeHelpers";

const DISMISS_RECOVERY_MS = 350;

function createBidirectionalHapticTracker() {
  let crossedSide: "done" | "delete" | null = null;
  return {
    reset() {
      crossedSide = null;
    },
    onDragX(nextX: number) {
      if (nextX >= SWIPE_FULL_COMMIT_THRESHOLD && crossedSide !== "done") {
        crossedSide = "done";
        fireSwipeHaptic("threshold");
      } else if (nextX <= -SWIPE_FULL_COMMIT_THRESHOLD && crossedSide !== "delete") {
        crossedSide = "delete";
        fireSwipeHaptic("threshold");
      } else if (crossedSide === "done" && nextX < SWIPE_FULL_COMMIT_THRESHOLD - 12) {
        crossedSide = null;
      } else if (crossedSide === "delete" && nextX > -SWIPE_FULL_COMMIT_THRESHOLD + 12) {
        crossedSide = null;
      }
    },
  };
}

const useSt = themedStyles((c) => ({
  container: {
    position: "relative",
    overflow: "hidden",
  },
  foreground: {
    backgroundColor: c.surface,
  },
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  leftBackdrop: {
    justifyContent: "flex-start",
  },
  rightBackdrop: {
    justifyContent: "flex-end",
    backgroundColor: c.danger,
  },
  actionBtn: {
    width: SWIPE_ACTION_WIDTH,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    paddingHorizontal: space.xs,
  },
  actionText: {
    color: c.onPrimary,
  },
}));

type RowCallbacks = {
  onToggleDone: () => void;
  onDelete: () => void;
  onOpen?: () => void;
  isDeleting: boolean;
  dismissOnDelete: boolean;
  recoveryTimer: ReturnType<typeof setTimeout> | null;
};

const rowCallbacks = new WeakMap<Animated.Value, RowCallbacks>();

function getRowState(
  key: Animated.Value,
  fallbackOnToggleDone: () => void,
  fallbackOnDelete: () => void,
  dismissOnDelete: boolean,
  onOpen?: () => void,
): RowCallbacks {
  let state = rowCallbacks.get(key);
  if (!state) {
    state = {
      onToggleDone: fallbackOnToggleDone,
      onDelete: fallbackOnDelete,
      onOpen,
      isDeleting: false,
      dismissOnDelete,
      recoveryTimer: null,
    };
    rowCallbacks.set(key, state);
  }
  return state;
}

export type ShoppingSwipeRowProps = {
  children: ReactNode;
  itemLabel: string;
  isDone: boolean;
  disabled?: boolean;
  dismissOnDelete?: boolean;
  forceClosed?: boolean;
  onOpen?: () => void;
  onToggleDone: () => void;
  onDelete: () => void;
};

export function ShoppingSwipeRow({
  children,
  itemLabel,
  isDone,
  disabled = false,
  dismissOnDelete = true,
  forceClosed = false,
  onOpen,
  onToggleDone,
  onDelete,
}: ShoppingSwipeRowProps) {
  const st = useSt();
  const c = useColors();
  const [translateX] = useState(() => new Animated.Value(0));
  const [openSide, setOpenSide] = useState<SwipeSide>(null);

  const [prevDisabled, setPrevDisabled] = useState(disabled);
  if (disabled !== prevDisabled) {
    setPrevDisabled(disabled);
    if (disabled && openSide !== null) {
      setOpenSide(null);
    }
  }

  const [prevForceClosed, setPrevForceClosed] = useState(forceClosed);
  if (forceClosed !== prevForceClosed) {
    setPrevForceClosed(forceClosed);
    if (forceClosed && openSide !== null) {
      setOpenSide(null);
    }
  }

  useEffect(() => {
    const state = getRowState(translateX, onToggleDone, onDelete, dismissOnDelete, onOpen);
    state.onToggleDone = onToggleDone;
    state.onDelete = onDelete;
    state.dismissOnDelete = dismissOnDelete;
    state.onOpen = onOpen;
  }, [translateX, onToggleDone, onDelete, dismissOnDelete, onOpen]);

  useEffect(() => {
    return () => {
      const state = rowCallbacks.get(translateX);
      if (state && state.recoveryTimer !== null) {
        clearTimeout(state.recoveryTimer);
        state.recoveryTimer = null;
      }
    };
  }, [translateX]);

  useEffect(() => {
    if (!disabled && !forceClosed) return;
    if (rowCallbacks.get(translateX)?.isDeleting) return;
    springSwipeTo(translateX, 0);
  }, [disabled, forceClosed, translateX]);

  const triggerDone = useCallback(() => {
    const state = rowCallbacks.get(translateX);
    if (!state || state.isDeleting) return;
    fireSwipeHaptic("done");
    setOpenSide(null);
    springSwipeTo(translateX, 0);
    state.onToggleDone();
  }, [translateX]);

  const triggerDelete = useCallback(() => {
    const state = rowCallbacks.get(translateX);
    if (!state || state.isDeleting) return;
    if (!state.dismissOnDelete) {
      fireSwipeHaptic("delete");
      setOpenSide(null);
      springSwipeTo(translateX, 0);
      state.onDelete();
      return;
    }
    state.isDeleting = true;
    fireSwipeHaptic("delete");
    animateSwipeDismiss(translateX, (finished) => {
      if (!finished) {
        state.isDeleting = false;
        return;
      }
      setOpenSide(null);
      state.onDelete();
      // If the delete was a no-op (e.g., rejected stale mutation or missing auth), recover cleanly instead of staying stuck off-screen.
      if (state.recoveryTimer !== null) {
        clearTimeout(state.recoveryTimer);
      }
      state.recoveryTimer = setTimeout(() => {
        state.recoveryTimer = null;
        state.isDeleting = false;
        springSwipeTo(translateX, 0);
      }, DISMISS_RECOVERY_MS);
    });
  }, [translateX]);

  const panResponder = useMemo(() => {
    const hapticTracker = createBidirectionalHapticTracker();

    return PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gesture) => {
        if (disabled || rowCallbacks.get(translateX)?.isDeleting) return false;
        return shouldCaptureHorizontalSwipe(gesture.dx, gesture.dy);
      },
      onPanResponderGrant: () => {
        hapticTracker.reset();
        rowCallbacks.get(translateX)?.onOpen?.();
      },
      onPanResponderMove: (_evt, gesture) => {
        const base = openSide === "done" ? SWIPE_ACTION_WIDTH : openSide === "delete" ? -SWIPE_ACTION_WIDTH : 0;
        const next = clampSwipeOffset(base + gesture.dx, openSide);
        hapticTracker.onDragX(next);
        translateX.setValue(next);
      },
      onPanResponderRelease: (_evt, gesture) => {
        hapticTracker.reset();
        const base = openSide === "done" ? SWIPE_ACTION_WIDTH : openSide === "delete" ? -SWIPE_ACTION_WIDTH : 0;
        const finalX = clampSwipeOffset(base + gesture.dx, openSide);
        const decision = resolveSwipeRelease({ finalX, vx: gesture.vx });

        if (decision.kind === "commit") {
          if (decision.side === "done") {
            triggerDone();
          } else {
            triggerDelete();
          }
          return;
        }

        if (decision.kind === "snap") {
          if (openSide !== decision.side) {
            fireSwipeHaptic("snap");
          }
          setOpenSide(decision.side);
          rowCallbacks.get(translateX)?.onOpen?.();
          springSwipeTo(translateX, decision.side === "done" ? SWIPE_ACTION_WIDTH : -SWIPE_ACTION_WIDTH);
          return;
        }

        setOpenSide(null);
        springSwipeTo(translateX, 0);
      },
      onPanResponderTerminate: () => {
        hapticTracker.reset();
        setOpenSide(null);
        springSwipeTo(translateX, 0);
      },
    });
  }, [translateX, disabled, openSide, triggerDone, triggerDelete]);

  const leftBackdropOpacity = useMemo(
    () =>
      translateX.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 1],
        extrapolate: "clamp",
      }),
    [translateX],
  );

  const rightBackdropOpacity = useMemo(
    () =>
      translateX.interpolate({
        inputRange: [-1, 0],
        outputRange: [1, 0],
        extrapolate: "clamp",
      }),
    [translateX],
  );

  const doneMeta = resolveSwipeDoneMeta(isDone);
  const doneButtonEnabled = !disabled && openSide === "done";
  const deleteButtonEnabled = !disabled && openSide === "delete";

  return (
    <View style={st.container}>
      <Animated.View
        pointerEvents={doneButtonEnabled ? "auto" : "none"}
        accessibilityElementsHidden={!doneButtonEnabled}
        importantForAccessibility={doneButtonEnabled ? "yes" : "no-hide-descendants"}
        style={[
          st.backdrop,
          st.leftBackdrop,
          {
            backgroundColor: doneMeta.tone === "success" ? c.success : c.primary,
            opacity: leftBackdropOpacity,
          },
        ]}
      >
        <Tappable
          label={`${doneMeta.label} ${itemLabel}`}
          disabled={!doneButtonEnabled}
          onPress={triggerDone}
          style={st.actionBtn}
        >
          <Icon name={doneMeta.icon} size={20} color="onPrimary" />
          <Text variant="caption" style={st.actionText}>
            {doneMeta.label}
          </Text>
        </Tappable>
      </Animated.View>

      <Animated.View
        pointerEvents={deleteButtonEnabled ? "auto" : "none"}
        accessibilityElementsHidden={!deleteButtonEnabled}
        importantForAccessibility={deleteButtonEnabled ? "yes" : "no-hide-descendants"}
        style={[st.backdrop, st.rightBackdrop, { opacity: rightBackdropOpacity }]}
      >
        <Tappable
          label={`Delete ${itemLabel}`}
          disabled={!deleteButtonEnabled}
          onPress={triggerDelete}
          style={st.actionBtn}
        >
          <Icon name="trash" size={20} color="onPrimary" />
          <Text variant="caption" style={st.actionText}>
            Delete
          </Text>
        </Tappable>
      </Animated.View>

      <Animated.View style={[st.foreground, { transform: [{ translateX }] }]} {...panResponder.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}
