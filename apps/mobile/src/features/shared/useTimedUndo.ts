import { useCallback, useEffect, useRef, useState } from "react";

export function useTimedUndo<T>(durationMs = 4500) {
  const [undoItem, setUndoItem] = useState<T | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearUndo = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setUndoItem(null);
  }, []);

  const scheduleUndo = useCallback(
    (item: T) => {
      setUndoItem(item);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setUndoItem(null);
      }, durationMs);
    },
    [durationMs],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return { undoItem, scheduleUndo, clearUndo } as const;
}
