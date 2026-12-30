import { useSyncExternalStore } from "react";
import type { DateKey, Hour } from "@diana/contracts";
import {
  createInitialAddFoodModalState,
  resolveCloseAddFoodModalState,
  resolveOpenAddFoodModalState,
  type AddFoodInitialMode,
  type AddFoodModalState,
  type OpenAddFoodModalOptions,
} from "./addFoodModalStoreCore";
import { getSelectedDateSnapshot } from "./foodLogStore";

export type { AddFoodInitialMode, AddFoodModalState, OpenAddFoodModalOptions };

let modalState: AddFoodModalState = createInitialAddFoodModalState();

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function openAddFoodModal(date?: DateKey, hour?: Hour, options?: OpenAddFoodModalOptions): void {
  modalState = resolveOpenAddFoodModalState(modalState, {
    ...(date !== undefined ? { date } : {}),
    ...(hour !== undefined ? { hour } : {}),
    selectedDate: getSelectedDateSnapshot(),
    ...(options !== undefined ? { options } : {}),
  });
  emit();
}

export function closeAddFoodModal(): void {
  const next = resolveCloseAddFoodModalState(modalState);
  if (next === modalState) return;
  modalState = next;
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
