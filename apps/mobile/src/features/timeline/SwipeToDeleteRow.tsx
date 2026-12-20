import { useMemo, useState, type ReactNode } from "react";
import { Animated, PanResponder, Platform, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Icon, Tappable, Text, themedStyles, radius, space } from "@/ui";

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
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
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
    color: "#FFFFFF",
  },
}));

export function SwipeToDeleteRow({
  children,
  itemLabel,
  disabled = false,
  onDelete,
}: {
  children: ReactNode;
  itemLabel: string;
  disabled?: boolean;
  onDelete: () => void;
}) {
  const st = useSt();
  const [translateX] = useState(() => new Animated.Value(0));
  const [isOpen, setIsOpen] = useState(false);

  const panResponder = useMemo(() => {
    const hapticTracker = createSwipeHapticTracker();

    const animateTo = (toValue: number) => {
      Animated.spring(translateX, {
        toValue,
        useNativeDriver: true,
        bounciness: 0,
        speed: 22,
      }).start();
    };

    const triggerDelete = () => {
      fireHaptic("delete");
      Animated.timing(translateX, {
        toValue: -360,
        duration: 150,
        useNativeDriver: true,
      }).start(() => {
        setIsOpen(false);
        onDelete();
      });
    };

    return PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gesture) => {
        if (disabled) return false;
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
          animateTo(-ACTION_WIDTH);
        } else {
          setIsOpen(false);
          animateTo(0);
        }
      },
      onPanResponderTerminate: () => {
        hapticTracker.reset();
        setIsOpen(false);
        animateTo(0);
      },
    });
  }, [translateX, disabled, isOpen, onDelete]);

  const handleDeletePress = () => {
    fireHaptic("delete");
    Animated.timing(translateX, {
      toValue: -360,
      duration: 150,
      useNativeDriver: true,
    }).start(() => {
      setIsOpen(false);
      onDelete();
    });
  };

  return (
    <View style={st.container}>
      <View style={st.backdrop}>
        <Tappable label={`Delete ${itemLabel}`} onPress={handleDeletePress} style={st.deleteBtn}>
          <Icon name="trash" size={20} style={st.deleteText} />
          <Text variant="caption" style={st.deleteText}>
            Delete
          </Text>
        </Tappable>
      </View>

      <Animated.View style={{ transform: [{ translateX }] }} {...panResponder.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}
