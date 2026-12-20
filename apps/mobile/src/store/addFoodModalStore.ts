import { useSyncExternalStore } from "react";
import { clampHour, toDateKey, type DateKey, type Hour } from "@diana/contracts";
import { getSelectedDateSnapshot } from "./foodLogStore";

export type AddFoodModalState = {
  visible: boolean;
  date: DateKey;
  hour: Hour;
};

let modalState: AddFoodModalState = {
  visible: false,
  date: toDateKey(new Date()),
  hour: clampHour(new Date().getHours()),
};

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function openAddFoodModal(date?: DateKey, hour?: Hour): void {
  const today = toDateKey(new Date());
  const resolvedDate = date ?? getSelectedDateSnapshot();
  const defaultHour = resolvedDate === today ? clampHour(new Date().getHours()) : 12;
  modalState = {
    visible: true,
    date: resolvedDate,
    hour: hour ?? defaultHour,
  };
  emit();
}

export function closeAddFoodModal(): void {
  if (!modalState.visible) return;
  modalState = { ...modalState, visible: false };
  emit();
}

export function useAddFoodModal(): AddFoodModalState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => modalState,
    () => modalState,
  );
}
