import { useCallback, useEffect, useRef } from "react";
import { Platform } from "react-native";

const IOS_MODAL_HANDOFF_DELAY_MS = 450;

/**
 * Defers presenting a second React Native `<Modal>` after dismissing the current one on iOS
 * so UIKit finishes its animated dismiss before the next modal presents.
 * Runs synchronously on Android and web.
 */
export function useModalHandoff() {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => cancel, [cancel]);

  return useCallback(
    (action: () => void) => {
      cancel();
      if (Platform.OS === "ios") {
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          action();
        }, IOS_MODAL_HANDOFF_DELAY_MS);
        return;
      }
      action();
    },
    [cancel],
  );
}
