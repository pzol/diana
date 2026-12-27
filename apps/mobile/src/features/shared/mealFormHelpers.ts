import { useCallback, useEffect, useRef, type ComponentRef } from "react";
import { type LayoutChangeEvent, type ScrollView } from "react-native";
import {
  POLISH_FOOD_STAPLES,
  type FoodItem,
  type FoodSource,
  type Hour,
  type RecentFood,
  type ServingOption,
} from "@diana/contracts";

export const DAYTIME_HOURS: readonly Hour[] = Array.from({ length: 18 }, (_, i) => (i + 6) as Hour);

export function sourceBadgeLabel(
  source: FoodSource,
  aiRecognized?: boolean,
): {
  label: string;
  tone: "primary" | "neutral" | "carbs" | "warning";
} {
  if (aiRecognized) {
    return { label: "AI", tone: "primary" };
  }
  switch (source) {
    case "polish-staples":
      return { label: "PL", tone: "primary" };
    case "openfoodfacts-pl":
      return { label: "OFF PL", tone: "carbs" };
    case "openfoodfacts-us":
      return { label: "OFF US", tone: "carbs" };
    case "fatsecret":
      return { label: "FatSecret", tone: "carbs" };
    case "custom":
      return { label: "Custom", tone: "warning" };
    case "quick-add":
      return { label: "Quick", tone: "neutral" };
  }
}

export function formatOnlineFoodSources(options: {
  onlineFoodDbEnabled: boolean;
  usOnlineFoodDbEnabled: boolean;
  fatSecretOnlineFoodDbEnabled: boolean;
}): string | null {
  const { onlineFoodDbEnabled, usOnlineFoodDbEnabled, fatSecretOnlineFoodDbEnabled } = options;
  if (onlineFoodDbEnabled && usOnlineFoodDbEnabled && fatSecretOnlineFoodDbEnabled) {
    return "OFF PL, US & FatSecret";
  }
  if (onlineFoodDbEnabled && usOnlineFoodDbEnabled) {
    return "OFF PL & US";
  }
  const active: string[] = [];
  if (onlineFoodDbEnabled) active.push("OFF PL");
  if (usOnlineFoodDbEnabled) active.push("OFF US");
  if (fatSecretOnlineFoodDbEnabled) active.push("FatSecret");
  if (active.length === 0) return null;
  if (active.length === 1) return active[0]!;
  return `${active[0]!} & ${active[1]!}`;
}

export function isGramServing(opt: Pick<ServingOption, "id" | "grams">): boolean {
  return opt.id === "g" && Math.abs(opt.grams - 1) < 0.01;
}

export function formatServingChipLabel(opt: ServingOption): string {
  if (isGramServing(opt)) return "g (grams)";
  const gramsPattern = new RegExp(`(^|\\D)${opt.grams}(?:[.,]0+)?\\s*g\\b`, "i");
  return gramsPattern.test(opt.label) ? opt.label : `${opt.label} (${opt.grams} g)`;
}

export function buildServingOptions(
  item: { foodId: string; servingId: string; servingLabel: string; servingGrams: number },
  recents: readonly RecentFood[],
  customFoods: readonly FoodItem[],
): ServingOption[] {
  const matchedFood =
    customFoods.find((f) => f.id === item.foodId) ??
    recents.find((r) => r.food.id === item.foodId)?.food ??
    POLISH_FOOD_STAPLES.find((f) => f.id === item.foodId);

  const options: ServingOption[] = [];
  const seen = new Set<string>();
  const add = (opt: ServingOption) => {
    if (seen.has(opt.id)) return;
    seen.add(opt.id);
    options.push(opt);
  };

  if (matchedFood) {
    for (const s of matchedFood.servings) add(s);
  }
  add({ id: "g", label: "g", grams: 1 });
  add({ id: item.servingId, label: item.servingLabel, grams: item.servingGrams });
  return options;
}

export function useAutoCenterHourStrip(hour: Hour, visible: boolean) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const stripWidthRef = useRef(0);
  const contentWidthRef = useRef(0);
  const activeLayoutRef = useRef<{ x: number; width: number } | null>(null);
  const didScrollRef = useRef(false);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!visible) {
      didScrollRef.current = false;
      stripWidthRef.current = 0;
      contentWidthRef.current = 0;
      activeLayoutRef.current = null;
      if (rafRef.current !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    }
  }, [visible]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const tryScroll = useCallback(() => {
    if (!visible || didScrollRef.current) return;
    const layout = activeLayoutRef.current;
    const viewportW = stripWidthRef.current;
    const contentW = contentWidthRef.current;
    if (!layout || viewportW <= 0 || contentW < layout.x + layout.width) return;
    didScrollRef.current = true;
    const targetX = Math.max(0, layout.x - viewportW / 2 + layout.width / 2);
    if (typeof requestAnimationFrame === "function") {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        scrollRef.current?.scrollTo({ x: targetX, animated: false });
      });
    } else {
      scrollRef.current?.scrollTo({ x: targetX, animated: false });
    }
  }, [visible]);

  const onStripLayout = useCallback(
    (e: LayoutChangeEvent) => {
      stripWidthRef.current = e.nativeEvent.layout.width;
      tryScroll();
    },
    [tryScroll],
  );

  const onContentSizeChange = useCallback(
    (w: number) => {
      contentWidthRef.current = w;
      tryScroll();
    },
    [tryScroll],
  );

  const getChipOnLayout = useCallback(
    (h: Hour): ((e: LayoutChangeEvent) => void) | undefined => {
      if (h !== hour) return undefined;
      return (e: LayoutChangeEvent) => {
        activeLayoutRef.current = {
          x: e.nativeEvent.layout.x,
          width: e.nativeEvent.layout.width,
        };
        tryScroll();
      };
    },
    [hour, tryScroll],
  );

  const setScrollView = useCallback((node: ComponentRef<typeof ScrollView> | null) => {
    scrollRef.current = node;
  }, []);

  return {
    setScrollView,
    onStripLayout,
    onContentSizeChange,
    getChipOnLayout,
  };
}
