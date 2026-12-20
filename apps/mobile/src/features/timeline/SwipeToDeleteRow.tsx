import { useMemo, useState, type ReactNode } from "react";
import { Animated, PanResponder, View } from "react-native";
import { Icon, Tappable, Text, themedStyles, radius, space } from "@/ui";

const ACTION_WIDTH = 86;
const SNAP_OPEN_THRESHOLD = -48;
const FULL_DELETE_THRESHOLD = -150;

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
    const animateTo = (toValue: number) => {
      Animated.spring(translateX, {
        toValue,
        useNativeDriver: true,
        bounciness: 0,
        speed: 22,
      }).start();
    };

    const triggerDelete = () => {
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
      onPanResponderMove: (_evt, gesture) => {
        const base = isOpen ? -ACTION_WIDTH : 0;
        const next = Math.min(0, Math.max(-240, base + gesture.dx));
        translateX.setValue(next);
      },
      onPanResponderRelease: (_evt, gesture) => {
        const base = isOpen ? -ACTION_WIDTH : 0;
        const finalX = base + gesture.dx;
        if (finalX <= FULL_DELETE_THRESHOLD || (gesture.vx < -1.1 && finalX < -80)) {
          triggerDelete();
          return;
        }
        if (finalX <= SNAP_OPEN_THRESHOLD) {
          setIsOpen(true);
          animateTo(-ACTION_WIDTH);
        } else {
          setIsOpen(false);
          animateTo(0);
        }
      },
      onPanResponderTerminate: () => {
        setIsOpen(false);
        animateTo(0);
      },
    });
  }, [translateX, disabled, isOpen, onDelete]);

  const handleDeletePress = () => {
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
