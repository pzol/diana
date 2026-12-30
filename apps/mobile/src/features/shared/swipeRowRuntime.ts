import { Animated, Platform } from "react-native";
import * as Haptics from "expo-haptics";

export type SwipeHapticKind = "snap" | "threshold" | "done" | "delete";

export function fireSwipeHaptic(kind: SwipeHapticKind): void {
  if (Platform.OS === "web") return;
  if (kind === "snap") {
    void Haptics.selectionAsync().catch(() => {});
  } else if (kind === "threshold") {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  } else if (kind === "done") {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  } else {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  }
}

export function springSwipeTo(translateX: Animated.Value, toValue: number): void {
  Animated.spring(translateX, {
    toValue,
    useNativeDriver: true,
    bounciness: 0,
    speed: 22,
  }).start();
}

export function animateSwipeDismiss(translateX: Animated.Value, onComplete: (finished: boolean) => void): void {
  Animated.timing(translateX, {
    toValue: -360,
    duration: 150,
    useNativeDriver: true,
  }).start(({ finished }) => {
    onComplete(finished);
  });
}
