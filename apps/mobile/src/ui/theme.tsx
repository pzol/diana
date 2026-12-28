import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Appearance, StyleSheet, useColorScheme } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAppearanceStore, type AppearanceSnapshot } from "./appearanceStore";
import {
  darkColors,
  paletteFor,
  resolveScheme,
  type AppearancePref,
  type ColorThemeId,
  type Palette,
  type Scheme,
} from "./tokens";

const ThemeContext = createContext<Palette>(darkColors);
const SchemeContext = createContext<Scheme>("dark");

const store = createAppearanceStore({
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
});

let lastAppliedPref: AppearancePref | null = null;

store.subscribe(() => {
  const { loading, pref } = store.getSnapshot();
  if (loading || pref === lastAppliedPref) return;
  lastAppliedPref = pref;
  try {
    Appearance.setColorScheme?.(pref === "system" ? "unspecified" : pref);
  } catch {
    // Web and environments without native color scheme override.
  }
});

export const setAppearance = (pref: AppearancePref): Promise<void> => store.set(pref);
export const setColorTheme = (theme: ColorThemeId): Promise<void> => store.setColorTheme(theme);

export function useAppearance(): AppearanceSnapshot {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => {
    void store.hydrate();
  }, []);
  return snap;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { pref, colorTheme } = useAppearance();
  const systemScheme = useColorScheme();
  const scheme = resolveScheme(pref, systemScheme);
  const palette = paletteFor(scheme, colorTheme);
  return (
    <SchemeContext.Provider value={scheme}>
      <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>
    </SchemeContext.Provider>
  );
}

export function useColors(): Palette {
  return useContext(ThemeContext);
}

export function useScheme(): Scheme {
  return useContext(SchemeContext);
}

type SheetInput = Parameters<typeof StyleSheet.create>[0];

export function themedStyles<S extends SheetInput>(factory: (c: Palette) => S & SheetInput): () => Readonly<S> {
  const cache = new WeakMap<Palette, Readonly<S>>();
  return function useThemedStyles() {
    const c = useColors();
    const hit = cache.get(c);
    if (hit) return hit;
    const sheet = StyleSheet.create(factory(c));
    cache.set(c, sheet);
    return sheet;
  };
}
