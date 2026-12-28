import { DEFAULT_COLOR_THEME, isColorThemeId, type AppearancePref, type ColorThemeId } from "./tokens";

export const STORAGE_KEY = "diana.appearance.v1";
export const COLOR_THEME_STORAGE_KEY = "diana.colorTheme.v1";

export type AppearanceSnapshot = {
  loading: boolean;
  pref: AppearancePref;
  colorTheme: ColorThemeId;
};

type StorageLike = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

export function createAppearanceStore(storage: StorageLike) {
  let snapshot: AppearanceSnapshot = { loading: true, pref: "system", colorTheme: DEFAULT_COLOR_THEME };
  let hydratePromise: Promise<void> | null = null;
  let prefMutated = false;
  let themeMutated = false;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  async function readStoredPref(): Promise<AppearancePref> {
    try {
      const saved = await storage.getItem(STORAGE_KEY);
      if (saved === "light" || saved === "dark" || saved === "system") {
        return saved;
      }
    } catch {
      // Storage errors fall back to default.
    }
    return "system";
  }

  async function readStoredColorTheme(): Promise<ColorThemeId> {
    try {
      const saved = await storage.getItem(COLOR_THEME_STORAGE_KEY);
      if (isColorThemeId(saved)) {
        return saved;
      }
    } catch {
      // Storage errors fall back to default.
    }
    return DEFAULT_COLOR_THEME;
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
      if (prefMutated && themeMutated) return;
      if (hydratePromise) return hydratePromise;
      hydratePromise = (async () => {
        const [nextPref, nextColorTheme] = await Promise.all([readStoredPref(), readStoredColorTheme()]);
        if (prefMutated && themeMutated) return;
        snapshot = {
          loading: false,
          pref: prefMutated ? snapshot.pref : nextPref,
          colorTheme: themeMutated ? snapshot.colorTheme : nextColorTheme,
        };
        emit();
      })();
      return hydratePromise;
    },
    set: async (pref: AppearancePref) => {
      prefMutated = true;
      snapshot = { ...snapshot, loading: false, pref };
      emit();
      try {
        await storage.setItem(STORAGE_KEY, pref);
      } catch {
        // Persistence errors shouldn't block theme changes.
      }
    },
    setColorTheme: async (colorTheme: ColorThemeId) => {
      themeMutated = true;
      snapshot = { ...snapshot, loading: false, colorTheme };
      emit();
      try {
        await storage.setItem(COLOR_THEME_STORAGE_KEY, colorTheme);
      } catch {
        // Persistence errors shouldn't block theme changes.
      }
    },
  };
}
