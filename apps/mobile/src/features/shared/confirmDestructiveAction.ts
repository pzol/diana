import { Alert, Platform } from "react-native";

export type ConfirmDestructiveActionOptions = {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
};

/**
 * Cross-platform destructive confirmation dialog: uses `window.confirm` on web
 * and native `Alert.alert` with a destructive action button on iOS/Android.
 */
export function confirmDestructiveAction({
  title,
  message,
  confirmLabel,
  onConfirm,
}: ConfirmDestructiveActionOptions): void {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined" && window.confirm(`${title}\n\n${message}`)) {
      onConfirm();
    }
    return;
  }
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    {
      text: confirmLabel,
      style: "destructive",
      onPress: onConfirm,
    },
  ]);
}
