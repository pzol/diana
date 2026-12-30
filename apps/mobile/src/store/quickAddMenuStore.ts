import { useSyncExternalStore } from "react";

export type QuickAddMenuState = {
  visible: boolean;
  shoppingAddItemRequestId: number;
};

let nextShoppingRequestId = 0;

let menuState: QuickAddMenuState = {
  visible: false,
  shoppingAddItemRequestId: 0,
};

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function openQuickAddMenu(): void {
  if (menuState.visible) return;
  menuState = { ...menuState, visible: true };
  emit();
}

export function closeQuickAddMenu(): void {
  if (!menuState.visible) return;
  menuState = { ...menuState, visible: false };
  emit();
}

export function requestOpenShoppingAddItem(): void {
  nextShoppingRequestId += 1;
  menuState = { ...menuState, shoppingAddItemRequestId: nextShoppingRequestId };
  emit();
}

export function consumeShoppingAddItemRequest(requestId: number): void {
  if (requestId <= 0 || menuState.shoppingAddItemRequestId !== requestId) return;
  menuState = { ...menuState, shoppingAddItemRequestId: 0 };
  emit();
}

export function getQuickAddMenuSnapshot(): QuickAddMenuState {
  return menuState;
}

export function useQuickAddMenu(): QuickAddMenuState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => menuState,
    () => menuState,
  );
}
