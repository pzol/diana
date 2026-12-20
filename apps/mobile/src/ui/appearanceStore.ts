import type { AppearancePref } from "./tokens";

const STORAGE_KEY = "diana.appearance.v1";

export type AppearanceSnapshot = {
  loading: boolean;
  pref: AppearancePref;
};

type StorageLike = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

export function createAppearanceStore(storage: StorageLike) {
  let snapshot: AppearanceSnapshot = { loading: true, pref: "system" };
  let hydratePromise: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate: async () => {
      if (hydratePromise) return hydratePromise;
      hydratePromise = (async () => {
        try {
          const saved = await storage.getItem(STORAGE_KEY);
          if (saved === "light" || saved === "dark" || saved === "system") {
            snapshot = { loading: false, pref: saved };
          } else {
            snapshot = { loading: false, pref: "system" };
          }
        } catch {
          snapshot = { loading: false, pref: "system" };
        }
        emit();
      })();
      return hydratePromise;
    },
    set: async (pref: AppearancePref) => {
      snapshot = { loading: false, pref };
      emit();
      try {
        await storage.setItem(STORAGE_KEY, pref);
      } catch {
        // Persistence errors shouldn't block theme changes.
      }
    },
  };
}
