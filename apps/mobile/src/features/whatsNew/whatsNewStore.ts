import { useSyncExternalStore } from "react";

let replayRequestId = 0;

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function openWhatsNewTour(): void {
  replayRequestId += 1;
  emit();
}

export function useWhatsNewReplayRequest(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => replayRequestId,
    () => replayRequestId,
  );
}
