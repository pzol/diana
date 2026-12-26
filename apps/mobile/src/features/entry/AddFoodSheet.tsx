import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Keyboard, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  computeEntryNutrition,
  computeTotalGrams,
  formatAmountLabel,
  formatGrams,
  formatHour,
  formatKcal,
  kcalFromMacros,
  POLISH_FOOD_STAPLES,
  resolveServing,
  roundKcal,
  roundMacro,
  scoreFoodMatch,
  sumMacros,
  type DateKey,
  type FoodItem,
  type FoodSource,
  type Hour,
  type Macros,
  type NutritionLabelConfidence,
  type ParsedNutritionLabel,
  type RecentFood,
  type RemoteSourceStatus,
  type SavedMeal,
} from "@diana/contracts";
import { lookupBarcodePolish, searchLocalPolishCatalog, searchRemotePolishFoods } from "@/lib/foodSearch";
import {
  extractSimilarTimeMealBundles,
  generateId,
  stagedItemsToSavedMealItems,
  type FoodLogState,
  type FrequentMealBundle,
  type FrequentMealItemSnapshot,
  type StagedMealItem,
} from "@/store/foodLogEngine";
import {
  Badge,
  Button,
  Card,
  Icon,
  IconButton,
  Sheet,
  Tappable,
  Text,
  TextField,
  themedStyles,
  typography,
  useColors,
  radius,
  space,
} from "@/ui";
import { BarcodeScannerSheet } from "./BarcodeScannerSheet";
import { NutritionLabelScannerSheet } from "./NutritionLabelScannerSheet";
import { isNutritionOcrSupported } from "../../../modules/diana-ocr";

type EntryMode = "search" | "quick" | "custom";

const DAYTIME_HOURS: readonly Hour[] = Array.from({ length: 18 }, (_, i) => (i + 6) as Hour);

const useSt = themedStyles((c) => ({
  topBar: {
    paddingHorizontal: space.lg,
    paddingVertical: space.xs,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
    backgroundColor: c.surface,
  },
  hourStrip: {
    flexDirection: "row",
    gap: space.xs,
    paddingVertical: 2,
  },
  hourChip: {
    paddingHorizontal: space.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.page,
  },
  hourChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  scrollContent: {
    padding: space.lg,
    gap: space.sm,
    paddingBottom: space.xl,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: space.xs,
  },
  foodRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    paddingLeft: space.md,
    paddingRight: space.xs,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  foodRowStaged: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  foodMain: {
    flex: 1,
    gap: 2,
  },
  foodTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
  },
  bundleCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.primaryTint,
    borderRadius: radius.md,
    paddingLeft: space.md,
    paddingRight: space.xs,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  bundleStageBtn: {
    paddingHorizontal: space.md,
    height: 38,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  quickAddBtn: {
    minWidth: 42,
    height: 40,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  quickAddBtnActive: {
    backgroundColor: c.primary,
    borderColor: c.primary,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  presetChip: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  presetChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  macroSummaryRow: {
    flexDirection: "row",
    gap: space.xs,
    flexWrap: "wrap",
  },
  // Prominent Bottom Entry Dock + Live Meal Plate
  bottomDock: {
    borderTopWidth: 1,
    borderTopColor: c.borderStrong,
    backgroundColor: c.surfaceElevated,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    gap: space.sm,
  },
  plateCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
    padding: space.sm,
    gap: space.sm,
  },
  entryRowInline: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  inlineLogBtn: {
    minHeight: 54,
    paddingHorizontal: space.md,
    borderRadius: radius.lg,
    backgroundColor: c.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  plateHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  plateItemsScroll: {
    maxHeight: 168,
  },
  plateItemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  plateChipsRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  plateChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  prominentEntryBox: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 54,
    paddingLeft: space.md,
    paddingRight: space.xs,
    borderRadius: radius.lg,
    borderWidth: 2,
    borderColor: c.primary,
    backgroundColor: c.surface,
    gap: space.sm,
  },
  prominentInput: {
    flex: 1,
    minWidth: 0,
    ...typography.h3,
    color: c.text,
    paddingVertical: space.sm,
  },
  modeRow: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
    gap: 4,
  },
  modeTab: {
    flex: 1,
    minHeight: 34,
    borderRadius: radius.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  modeTabActive: {
    backgroundColor: c.surface,
  },
}));

function sourceBadgeLabel(source: FoodSource): { label: string; tone: "primary" | "neutral" | "carbs" | "warning" } {
  switch (source) {
    case "polish-staples":
      return { label: "PL", tone: "primary" };
    case "openfoodfacts-pl":
      return { label: "OFF PL", tone: "carbs" };
    case "custom":
      return { label: "Custom", tone: "warning" };
    case "quick-add":
      return { label: "Quick", tone: "neutral" };
  }
}

function stagedItemMacros(item: StagedMealItem): Macros {
  if (item.kind === "quick") {
    return { kcal: item.kcal, protein: item.protein, fat: item.fat, carbs: item.carbs };
  }
  const serving = resolveServing(item.food, item.servingId);
  const grams = computeTotalGrams(serving.grams, item.amount);
  return computeEntryNutrition(item.food.per100g, grams);
}

function stagedItemLabel(item: StagedMealItem): { name: string; detail: string } {
  if (item.kind === "quick") {
    return { name: item.name?.trim() || `Quick Add (${item.kcal} kcal)`, detail: "Quick Add" };
  }
  const serving = resolveServing(item.food, item.servingId);
  const grams = computeTotalGrams(serving.grams, item.amount);
  return {
    name: item.food.name,
    detail: formatAmountLabel(item.amount, serving.label, grams),
  };
}

function FoodListRow({
  food,
  servingId,
  amount,
  recentBadge,
  stagedCount,
  onSelect,
  onQuickStage,
}: {
  food: FoodItem;
  servingId?: string;
  amount?: number;
  recentBadge?: string;
  stagedCount: number;
  onSelect: () => void;
  onQuickStage: () => void;
}) {
  const st = useSt();
  const serving = resolveServing(food, servingId ?? food.defaultServingId);
  const qty = amount ?? food.defaultAmount;
  const totalGrams = computeTotalGrams(serving.grams, qty);
  const nutrition = computeEntryNutrition(food.per100g, totalGrams);
  const src = sourceBadgeLabel(food.source);

  return (
    <View style={[st.foodRow, stagedCount > 0 ? st.foodRowStaged : null]}>
      <Tappable
        label={`Configure portion for ${food.name}, ${nutrition.kcal} calories`}
        onPress={onSelect}
        style={st.foodMain}
      >
        <View style={st.foodTitleRow}>
          <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
            {food.name}
          </Text>
          {recentBadge ? <Badge label={recentBadge} tone="success" /> : <Badge label={src.label} tone={src.tone} />}
        </View>
        <Text variant="small" color="textMuted" numberOfLines={1} tabular>
          {food.brand ? `${food.brand} · ` : ""}
          {formatAmountLabel(qty, serving.label, totalGrams)} · {formatKcal(nutrition.kcal)} kcal
        </Text>
        <Text variant="caption" color="textSubtle" tabular>
          P {formatGrams(nutrition.protein)}g · F {formatGrams(nutrition.fat)}g · C {formatGrams(nutrition.carbs)}g
        </Text>
      </Tappable>

      <Tappable
        label={`Add ${food.name} to meal plate`}
        onPress={onQuickStage}
        style={[st.quickAddBtn, stagedCount > 0 ? st.quickAddBtnActive : null]}
      >
        <Icon name="plus" size={18} color={stagedCount > 0 ? "onPrimary" : "primary"} />
        {stagedCount > 0 ? (
          <Text variant="smallStrong" color="onPrimary" tabular>
            {stagedCount}
          </Text>
        ) : null}
      </Tappable>
    </View>
  );
}

function snapshotToStagedItem(
  snap: FrequentMealItemSnapshot,
  knownFoods: ReadonlyMap<string, FoodItem>,
): StagedMealItem {
  if (snap.source === "quick-add") {
    return {
      kind: "quick",
      key: generateId("plate-bundle"),
      kcal: snap.kcal,
      protein: snap.protein,
      fat: snap.fat,
      carbs: snap.carbs,
      name: snap.name,
    };
  }
  const known = knownFoods.get(snap.foodId);
  if (known) {
    return {
      kind: "food",
      key: generateId("plate-bundle"),
      food: known,
      servingId: snap.servingId,
      amount: snap.amount,
    };
  }
  const per100Factor = snap.totalGrams > 0 ? 100 / snap.totalGrams : 1;
  const syntheticFood: FoodItem = {
    id: snap.foodId,
    name: snap.name,
    ...(snap.brand ? { brand: snap.brand } : {}),
    source: snap.source,
    per100g: {
      kcal: roundKcal(snap.kcal * per100Factor),
      protein: roundMacro(snap.protein * per100Factor),
      fat: roundMacro(snap.fat * per100Factor),
      carbs: roundMacro(snap.carbs * per100Factor),
    },
    servings:
      snap.servingId === "g"
        ? [{ id: "g", label: "g", grams: 1 }]
        : [
            { id: "g", label: "g", grams: 1 },
            { id: snap.servingId, label: snap.servingLabel, grams: snap.servingGrams },
          ],
    defaultServingId: snap.servingId,
    defaultAmount: snap.amount,
  };
  return {
    kind: "food",
    key: generateId("plate-bundle"),
    food: syntheticFood,
    servingId: snap.servingId,
    amount: snap.amount,
  };
}

type AddFoodSheetProps = {
  visible: boolean;
  date: DateKey;
  initialHour: Hour;
  initialOpenScanner?: boolean;
  requestId?: number;
  logState: FoodLogState;
  recents: readonly RecentFood[];
  customFoods: readonly FoodItem[];
  onlineFoodDbEnabled: boolean;
  onClose: () => void;
  onLogMeal: (input: { date: DateKey; hour: Hour; items: readonly StagedMealItem[]; mealLabel?: string }) => void;
  onSaveMeal: (meal: SavedMeal) => void;
  onSaveCustomFood: (food: FoodItem) => void;
};

export function AddFoodSheet(props: AddFoodSheetProps) {
  if (!props.visible) return null;
  return <AddFoodSheetContent key={`${props.date}-${props.initialHour}-${props.requestId ?? 0}`} {...props} />;
}

function AddFoodSheetContent({
  visible,
  date,
  initialHour,
  initialOpenScanner,
  logState,
  recents,
  customFoods,
  onlineFoodDbEnabled,
  onClose,
  onLogMeal,
  onSaveMeal,
  onSaveCustomFood,
}: AddFoodSheetProps) {
  const st = useSt();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const searchInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const resultsScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const [mode, setMode] = useState<EntryMode>("search");
  const [targetHour, setTargetHour] = useState<Hour>(initialHour);
  const [query, setQuery] = useState("");
  const [plate, setPlate] = useState<StagedMealItem[]>([]);
  const [plateExpanded, setPlateExpanded] = useState(false);
  const [mealLabel, setMealLabel] = useState("");
  const [savedPlateNotice, setSavedPlateNotice] = useState(false);

  const [remoteState, setRemoteState] = useState<{
    forQuery: string;
    items: FoodItem[];
    status: RemoteSourceStatus;
  }>({ forQuery: "", items: [], status: "skipped" });
  const [barcodeLoading, setBarcodeLoading] = useState(false);
  const [barcodeError, setBarcodeError] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(Boolean(initialOpenScanner));
  const [labelScannerOpen, setLabelScannerOpen] = useState(false);
  const [labelScannerBarcode, setLabelScannerBarcode] = useState<string | undefined>(undefined);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearBlurTimer = () => {
    if (blurTimerRef.current) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  };

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const subShow = Keyboard.addListener(showEvent, () => setKeyboardOpen(true));
    const subHide = Keyboard.addListener(hideEvent, () => setKeyboardOpen(false));
    return () => {
      subShow.remove();
      subHide.remove();
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    };
  }, []);

  // Portion adjuster sub-view
  const [selectedFood, setSelectedFood] = useState<{ food: FoodItem; servingId: string; amountText: string } | null>(
    null,
  );

  // Quick Add state
  const [quickKcal, setQuickKcal] = useState("");
  const [quickName, setQuickName] = useState("");
  const [quickProtein, setQuickProtein] = useState("");
  const [quickFat, setQuickFat] = useState("");
  const [quickCarbs, setQuickCarbs] = useState("");

  // Custom Food state
  const [customName, setCustomName] = useState("");
  const [customBrand, setCustomBrand] = useState("");
  const [customBarcode, setCustomBarcode] = useState("");
  const [customKcal, setCustomKcal] = useState("");
  const [customProtein, setCustomProtein] = useState("");
  const [customFat, setCustomFat] = useState("");
  const [customCarbs, setCustomCarbs] = useState("");
  const [customServingLabel, setCustomServingLabel] = useState("porcja");
  const [customServingGrams, setCustomServingGrams] = useState("100");
  const [ocrNotice, setOcrNotice] = useState<{
    confidence: NutritionLabelConfidence;
    warning?: string;
    missingFields: string[];
  } | null>(null);

  const searchSeqRef = useRef(0);
  const trimmedQuery = query.trim();
  const canQueryCatalog = Platform.OS !== "web" || onlineFoodDbEnabled;
  const shouldFetchRemote = visible && mode === "search" && canQueryCatalog && trimmedQuery.length >= 2;

  const scrollResultsToTop = useCallback(() => {
    const node = resultsScrollRef.current;
    if (!node) return;
    node.scrollTo({ y: 0, animated: false });
    if (Platform.OS === "web") {
      const dom = (node as unknown as { getScrollableNode?: () => HTMLElement | null }).getScrollableNode?.();
      if (dom) dom.scrollTop = 0;
    }
  }, []);

  useEffect(() => {
    if (mode !== "search") return;
    scrollResultsToTop();
    const raf =
      typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => scrollResultsToTop()) : undefined;
    return () => {
      if (raf !== undefined && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    };
  }, [trimmedQuery, mode, remoteState.forQuery, scrollResultsToTop]);

  useEffect(() => {
    if (!searchFocused || mode !== "search") return;
    scrollResultsToTop();
    const raf =
      typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => scrollResultsToTop()) : undefined;
    return () => {
      if (raf !== undefined && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    };
  }, [searchFocused, mode, scrollResultsToTop]);

  useEffect(() => {
    if (!shouldFetchRemote) return;
    const seq = ++searchSeqRef.current;
    const activeQuery = trimmedQuery;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchRemotePolishFoods(activeQuery, {
        enabled: onlineFoodDbEnabled,
        limit: 15,
        signal: controller.signal,
      }).then((res) => {
        if (controller.signal.aborted || searchSeqRef.current !== seq) return;
        setRemoteState({ forQuery: activeQuery, items: res.items, status: res.status });
      });
    }, 240);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [shouldFetchRemote, trimmedQuery, onlineFoodDbEnabled]);

  const remoteLoading = shouldFetchRemote && remoteState.forQuery !== trimmedQuery;
  const remoteItems = shouldFetchRemote && remoteState.forQuery === trimmedQuery ? remoteState.items : [];
  const remoteStatus: RemoteSourceStatus =
    shouldFetchRemote && remoteState.forQuery === trimmedQuery ? remoteState.status : "skipped";

  const matchingRecents = useMemo(() => {
    if (!trimmedQuery) return recents.slice(0, 15);
    return recents
      .map((r) => ({ r, score: scoreFoodMatch(r.food, trimmedQuery) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.r.lastUsedAt.localeCompare(a.r.lastUsedAt))
      .map((x) => x.r);
  }, [recents, trimmedQuery]);

  const localCatalogHits = useMemo(() => {
    const recentIds = new Set(matchingRecents.map((r) => r.food.id));
    if (!trimmedQuery) {
      return [...customFoods, ...POLISH_FOOD_STAPLES].filter((f) => !recentIds.has(f.id)).slice(0, 18);
    }
    return searchLocalPolishCatalog(trimmedQuery, customFoods, 25).filter((f) => !recentIds.has(f.id));
  }, [trimmedQuery, customFoods, matchingRecents]);

  const plateTotals = useMemo(() => sumMacros(plate.map(stagedItemMacros)), [plate]);

  const stagedCountsByFoodId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of plate) {
      if (item.kind === "food") {
        counts.set(item.food.id, (counts.get(item.food.id) ?? 0) + 1);
      }
    }
    return counts;
  }, [plate]);

  const similarTimeBundles = useMemo(
    () => extractSimilarTimeMealBundles(logState, targetHour, 2, 3),
    [logState, targetHour],
  );

  const knownFoodsById = useMemo(() => {
    const map = new Map<string, FoodItem>();
    for (const f of POLISH_FOOD_STAPLES) map.set(f.id, f);
    for (const f of customFoods) map.set(f.id, f);
    for (const r of recents) map.set(r.food.id, r.food);
    return map;
  }, [customFoods, recents]);

  const stageMealBundle = (bundle: FrequentMealBundle) => {
    const nextItems = bundle.items.map((snap) => snapshotToStagedItem(snap, knownFoodsById));
    setPlate((prev) => [...prev, ...nextItems]);
    if (!mealLabel.trim()) setMealLabel(bundle.title);
    setBarcodeError(null);
  };

  const looksLikeBarcode = /^\d{6,14}$/.test(trimmedQuery);

  const stageFoodItem = (food: FoodItem, servingId?: string, amount?: number) => {
    const serving = resolveServing(food, servingId ?? food.defaultServingId);
    const qty = Math.max(0.1, amount ?? food.defaultAmount);
    setPlate((prev) => [
      ...prev,
      {
        kind: "food",
        key: generateId("plate"),
        food,
        servingId: serving.id,
        amount: qty,
      },
    ]);
    // Clear search & keep focus on the bottom entry box so user can immediately add the next food!
    clearBlurTimer();
    if (query.length > 0) setQuery("");
    setBarcodeError(null);
    searchInputRef.current?.focus();
  };

  const removePlateItem = (key: string) => {
    setPlate((prev) => {
      const next = prev.filter((item) => item.key !== key);
      if (next.length === 0) setPlateExpanded(false);
      return next;
    });
  };

  const stepPlateItem = (key: string, delta: number) => {
    setPlate((prev) =>
      prev.map((item) => {
        if (item.key !== key || item.kind !== "food") return item;
        const step = item.servingId === "g" ? 25 : 0.5;
        const nextAmount = Math.max(step, Math.round((item.amount + delta * step) * 10) / 10);
        return { ...item, amount: nextAmount };
      }),
    );
  };

  const handleLogWholeMeal = () => {
    if (plate.length === 0) return;
    onLogMeal({
      date,
      hour: targetHour,
      items: plate,
      mealLabel: mealLabel.trim() || undefined,
    });
    onClose();
  };

  const handleBarcodeLookup = async () => {
    if (!looksLikeBarcode) return;
    setBarcodeLoading(true);
    setBarcodeError(null);
    const res = await lookupBarcodePolish(trimmedQuery, { customFoods });
    setBarcodeLoading(false);
    if (res.item) {
      setSelectedFood({
        food: res.item,
        servingId: res.item.defaultServingId,
        amountText: String(res.item.defaultAmount),
      });
    } else {
      setBarcodeError(
        res.status === "degraded"
          ? "Could not reach Polish food database right now."
          : `No Polish product found for barcode ${trimmedQuery}.`,
      );
    }
  };

  const handleStageQuickAdd = () => {
    const kcal = Number(quickKcal.replace(",", "."));
    const protein = Number(quickProtein.replace(",", ".")) || 0;
    const fat = Number(quickFat.replace(",", ".")) || 0;
    const carbs = Number(quickCarbs.replace(",", ".")) || 0;
    const resolvedKcal = Number.isFinite(kcal) && kcal > 0 ? kcal : kcalFromMacros(protein, fat, carbs);
    if (resolvedKcal <= 0) return;

    setPlate((prev) => [
      ...prev,
      {
        kind: "quick",
        key: generateId("plate-quick"),
        kcal: roundKcal(resolvedKcal),
        protein: roundMacro(protein),
        fat: roundMacro(fat),
        carbs: roundMacro(carbs),
        name: quickName.trim() || undefined,
      },
    ]);
    setQuickKcal("");
    setQuickName("");
    setQuickProtein("");
    setQuickFat("");
    setQuickCarbs("");
  };

  const handleLabelParsed = (parsed: ParsedNutritionLabel, barcode?: string) => {
    const { kcal, protein, fat, carbs } = parsed.per100g;
    setCustomKcal(kcal !== undefined ? String(kcal) : "");
    setCustomProtein(protein !== undefined ? String(protein) : "");
    setCustomFat(fat !== undefined ? String(fat) : "");
    setCustomCarbs(carbs !== undefined ? String(carbs) : "");
    if (parsed.servingGrams !== undefined) {
      setCustomServingGrams(String(parsed.servingGrams));
      setCustomServingLabel(parsed.servingLabel ?? "porcja");
    } else {
      setCustomServingGrams("100");
      setCustomServingLabel("porcja");
    }
    if (barcode !== undefined) {
      setCustomBarcode(barcode);
    }

    const missingFields: string[] = [];
    if (kcal === undefined) missingFields.push("Calories");
    if (protein === undefined) missingFields.push("Protein");
    if (fat === undefined) missingFields.push("Fat");
    if (carbs === undefined) missingFields.push("Carbs");

    setOcrNotice({
      confidence: parsed.confidence,
      ...(parsed.atwaterWarning ? { warning: parsed.atwaterWarning } : {}),
      missingFields,
    });
    setLabelScannerOpen(false);
    setLabelScannerBarcode(undefined);
    setMode("custom");
  };

  const handleCreateCustomFood = () => {
    const name = customName.trim();
    const kcal = Number(customKcal.replace(",", "."));
    if (!name || !Number.isFinite(kcal) || kcal < 0) return;
    const protein = roundMacro(Number(customProtein.replace(",", ".")) || 0);
    const fat = roundMacro(Number(customFat.replace(",", ".")) || 0);
    const carbs = roundMacro(Number(customCarbs.replace(",", ".")) || 0);
    const servingGrams = Math.max(1, Number(customServingGrams.replace(",", ".")) || 100);
    const servingLabel = customServingLabel.trim() || "porcja";
    const cleanBarcode = customBarcode.replace(/\D/g, "");

    const food: FoodItem = {
      id: generateId("custom"),
      name,
      ...(customBrand.trim() ? { brand: customBrand.trim() } : {}),
      ...(cleanBarcode.length >= 4 ? { barcode: cleanBarcode } : {}),
      source: "custom",
      per100g: {
        kcal: roundKcal(kcal),
        protein,
        fat,
        carbs,
      },
      servings: [
        { id: "g", label: "g", grams: 1 },
        { id: "custom-serving", label: servingLabel, grams: servingGrams },
      ],
      defaultServingId: "custom-serving",
      defaultAmount: 1,
    };

    onSaveCustomFood(food);
    stageFoodItem(food, "custom-serving", 1);
    setCustomName("");
    setCustomBrand("");
    setCustomBarcode("");
    setCustomKcal("");
    setCustomProtein("");
    setCustomFat("");
    setCustomCarbs("");
    setOcrNotice(null);
    setMode("search");
  };

  // Camera barcode scanner sub-view — rendered as the single active modal (avoids nested Modal conflicts on Android/iOS)
  if (scannerOpen) {
    return (
      <BarcodeScannerSheet
        visible={visible}
        customFoods={customFoods}
        onClose={() => setScannerOpen(false)}
        onFoodFound={(food) => stageFoodItem(food)}
        onScanNutritionLabel={(code) => {
          setScannerOpen(false);
          setLabelScannerBarcode(code);
          setLabelScannerOpen(true);
        }}
      />
    );
  }

  // On-device nutrition label OCR scanner sub-view
  if (labelScannerOpen) {
    return (
      <NutritionLabelScannerSheet
        visible={visible}
        barcode={labelScannerBarcode}
        onClose={() => {
          setLabelScannerOpen(false);
          setLabelScannerBarcode(undefined);
        }}
        onLabelParsed={handleLabelParsed}
      />
    );
  }

  // Portion adjuster sub-view -> adds to the Meal Plate and returns to rapid entry!
  if (selectedFood) {
    const { food, servingId, amountText } = selectedFood;
    const serving = resolveServing(food, servingId);
    const amount = Math.max(0.1, Number(amountText.replace(",", ".")) || food.defaultAmount);
    const totalGrams = computeTotalGrams(serving.grams, amount);
    const nutrition = computeEntryNutrition(food.per100g, totalGrams);
    const presets = serving.id === "g" ? [50, 100, 150, 200, 250] : [0.5, 1, 1.5, 2, 3];

    return (
      <Sheet
        visible={visible}
        variant="full"
        onClose={onClose}
        title={food.name}
        subtitle={`${date} · ${formatHour(targetHour)}`}
        headerRight={<Button title="Back" variant="ghost" size="sm" onPress={() => setSelectedFood(null)} />}
        footer={
          <Button
            title={`Add to Meal Plate (${formatKcal(nutrition.kcal)} kcal)`}
            icon="plus"
            fullWidth
            onPress={() => {
              stageFoodItem(food, serving.id, amount);
              setSelectedFood(null);
            }}
          />
        }
      >
        <ScrollView contentContainerStyle={st.scrollContent}>
          <Card tone="brand" style={{ gap: space.sm }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
              <Text variant="display" tabular>
                {formatKcal(nutrition.kcal)} kcal
              </Text>
              <Text variant="smallStrong" color="textMuted" tabular>
                {formatGrams(totalGrams)} g total
              </Text>
            </View>
            <View style={st.macroSummaryRow}>
              <Badge label={`Protein ${formatGrams(nutrition.protein)}g`} tone="protein" />
              <Badge label={`Fat ${formatGrams(nutrition.fat)}g`} tone="fat" />
              <Badge label={`Carbs ${formatGrams(nutrition.carbs)}g`} tone="carbs" />
            </View>
            <Text variant="caption" color="textMuted" tabular>
              Per 100g: {formatKcal(food.per100g.kcal)} kcal · P {formatGrams(food.per100g.protein)}g · F{" "}
              {formatGrams(food.per100g.fat)}g · C {formatGrams(food.per100g.carbs)}g
            </Text>
          </Card>

          <View style={{ gap: space.xs }}>
            <Text variant="smallStrong" color="textMuted">
              SERVING UNIT
            </Text>
            <View style={st.chipRow}>
              {food.servings.map((opt) => {
                const active = opt.id === serving.id;
                return (
                  <Tappable
                    key={opt.id}
                    label={`Select serving ${opt.label}`}
                    selected={active}
                    onPress={() =>
                      setSelectedFood({
                        food,
                        servingId: opt.id,
                        amountText: opt.id === "g" ? "100" : "1",
                      })
                    }
                    style={[st.presetChip, active ? st.presetChipActive : null]}
                  >
                    <Text variant="smallStrong" color={active ? "primary" : "textBody"}>
                      {opt.id === "g" && Math.abs(opt.grams - 1) < 0.01
                        ? "grams (g)"
                        : new RegExp(`(^|\\D)${opt.grams}(?:[.,]0+)?\\s*g\\b`, "i").test(opt.label)
                          ? opt.label
                          : `${opt.label} (${opt.grams}g)`}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
          </View>

          <View style={{ gap: space.sm }}>
            <TextField
              label={`Quantity (${serving.label})`}
              value={amountText}
              onChangeText={(next) => setSelectedFood({ food, servingId: serving.id, amountText: next })}
              keyboardType="decimal-pad"
              suffix={serving.label}
            />
            <View style={st.chipRow}>
              {presets.map((val) => {
                const active = Math.abs(amount - val) < 0.01;
                return (
                  <Tappable
                    key={val}
                    label={`Set quantity to ${val}`}
                    selected={active}
                    onPress={() => setSelectedFood({ food, servingId: serving.id, amountText: String(val) })}
                    style={[st.presetChip, active ? st.presetChipActive : null]}
                  >
                    <Text variant="smallStrong" color={active ? "primary" : "textBody"} tabular>
                      {serving.id === "g" ? `${val} g` : `${val}×`}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
          </View>
        </ScrollView>
      </Sheet>
    );
  }

  const macroEstimatedKcal = kcalFromMacros(
    Number(quickProtein.replace(",", ".")) || 0,
    Number(quickFat.replace(",", ".")) || 0,
    Number(quickCarbs.replace(",", ".")) || 0,
  );
  const canStageQuick = (Number(quickKcal.replace(",", ".")) || macroEstimatedKcal) > 0;
  const canCreateCustom = Boolean(customName.trim() && customKcal.trim());
  const isEnteringFood = mode === "search" && (keyboardOpen || searchFocused || trimmedQuery.length > 0);

  return (
    <Sheet
      visible={visible}
      variant="full"
      onClose={onClose}
      title="Add Food to Meal"
      subtitle={`${date} · ${formatHour(targetHour)}`}
      headerRight={
        isEnteringFood && plate.length > 0 ? (
          <Button
            title={`Plate (${plate.length})`}
            variant="ghost"
            size="sm"
            onPress={() => {
              clearBlurTimer();
              Keyboard.dismiss();
              searchInputRef.current?.blur();
              setSearchFocused(false);
              setPlateExpanded(true);
            }}
          />
        ) : undefined
      }
    >
      {/* Compact top hour rail (hidden while typing to maximize food list visibility) */}
      {!isEnteringFood ? (
        <View style={st.topBar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.hourStrip}>
            {(initialHour < 6 ? [initialHour, ...DAYTIME_HOURS] : DAYTIME_HOURS).map((h) => {
              const active = targetHour === h;
              return (
                <Tappable
                  key={h}
                  label={`Select hour ${formatHour(h)}`}
                  selected={active}
                  onPress={() => setTargetHour(h)}
                  style={[st.hourChip, active ? st.hourChipActive : null]}
                >
                  <Text variant="caption" color={active ? "primary" : "textMuted"} tabular>
                    {formatHour(h)}
                  </Text>
                </Tappable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {/* Scrollable food results / forms */}
      {mode === "search" ? (
        <ScrollView
          ref={resultsScrollRef}
          testID="diana-search-results"
          style={{ flex: 1, minHeight: 0 }}
          contentContainerStyle={st.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {looksLikeBarcode ? (
            <Card tone="brand" style={{ gap: space.sm }}>
              <Text variant="smallStrong" color="primary">
                EAN Barcode detected ({trimmedQuery})
              </Text>
              <Button
                title="Lookup in Polish Food Database"
                icon="barcode"
                size="sm"
                loading={barcodeLoading}
                onPress={() => void handleBarcodeLookup()}
              />
              {barcodeError ? (
                <Text variant="small" color="danger">
                  {barcodeError}
                </Text>
              ) : null}
            </Card>
          ) : null}

          {!trimmedQuery && similarTimeBundles.length > 0 ? (
            <>
              <View style={st.sectionHeader}>
                <Text variant="smallStrong" color="primary">
                  MEALS AROUND {formatHour(targetHour)} (±2h)
                </Text>
                <Badge label="1-tap bundle" tone="primary" />
              </View>
              {similarTimeBundles.map((bundle) => {
                const ingredients = bundle.items.map((item) => item.name).join(" · ");
                return (
                  <View key={bundle.id} style={st.bundleCard}>
                    <View style={st.foodMain}>
                      <View style={st.foodTitleRow}>
                        <Text variant="bodyStrong">
                          {bundle.title} · {formatHour(bundle.typicalHour)}
                        </Text>
                        <Badge label={`${bundle.timesLogged}×`} tone="success" />
                      </View>
                      <Text variant="small" color="textMuted" numberOfLines={2}>
                        {ingredients}
                      </Text>
                      <Text variant="caption" color="textSubtle" tabular>
                        {formatKcal(bundle.totals.kcal)} kcal · P {formatGrams(bundle.totals.protein)}g · F{" "}
                        {formatGrams(bundle.totals.fat)}g · C {formatGrams(bundle.totals.carbs)}g
                      </Text>
                    </View>
                    <Tappable
                      label={`Add ${bundle.title} bundle to meal plate`}
                      onPress={() => stageMealBundle(bundle)}
                      style={st.bundleStageBtn}
                    >
                      <Icon name="plus" size={16} color="primary" />
                      <Text variant="smallStrong" color="primary">
                        Meal
                      </Text>
                    </Tappable>
                  </View>
                );
              })}
            </>
          ) : null}

          {matchingRecents.length > 0 ? (
            <>
              <View style={st.sectionHeader}>
                <Text variant="smallStrong" color="primary">
                  RECENTLY ENTERED ({matchingRecents.length})
                </Text>
                <Text variant="caption" color="textMuted">
                  Tap + to add to meal
                </Text>
              </View>
              {matchingRecents.map((recent) => (
                <FoodListRow
                  key={`recent-${recent.food.id}`}
                  food={recent.food}
                  servingId={recent.lastServingId}
                  amount={recent.lastAmount}
                  recentBadge={recent.useCount > 1 ? `Recent · ${recent.useCount}×` : "Recent"}
                  stagedCount={stagedCountsByFoodId.get(recent.food.id) ?? 0}
                  onSelect={() =>
                    setSelectedFood({
                      food: recent.food,
                      servingId: recent.lastServingId,
                      amountText: String(recent.lastAmount),
                    })
                  }
                  onQuickStage={() => stageFoodItem(recent.food, recent.lastServingId, recent.lastAmount)}
                />
              ))}
            </>
          ) : !trimmedQuery ? (
            <Card tone="muted" style={{ gap: 4 }}>
              <Text variant="smallStrong">Recently entered foods appear here first</Text>
              <Text variant="small" color="textMuted">
                Tap + on multiple foods below to build a meal, then tap Log Meal at the bottom.
              </Text>
            </Card>
          ) : null}

          {localCatalogHits.length > 0 ? (
            <>
              <View style={st.sectionHeader}>
                <Text variant="smallStrong" color="textMuted">
                  {trimmedQuery ? `POLISH DATABASE MATCHES (${localCatalogHits.length})` : "POPULAR POLISH STAPLES"}
                </Text>
                <Badge label="PL Staples" tone="primary" />
              </View>
              {localCatalogHits.map((food) => (
                <FoodListRow
                  key={food.id}
                  food={food}
                  stagedCount={stagedCountsByFoodId.get(food.id) ?? 0}
                  onSelect={() =>
                    setSelectedFood({
                      food,
                      servingId: food.defaultServingId,
                      amountText: String(food.defaultAmount),
                    })
                  }
                  onQuickStage={() => stageFoodItem(food)}
                />
              ))}
            </>
          ) : null}

          {trimmedQuery.length >= 2 && onlineFoodDbEnabled ? (
            <>
              <View style={st.sectionHeader}>
                <Text variant="smallStrong" color="textMuted">
                  OPEN FOOD FACTS POLAND
                </Text>
                {remoteLoading ? (
                  <ActivityIndicator size="small" color={c.primary} />
                ) : (
                  <Badge label="SQLite / OFF PL" tone="carbs" />
                )}
              </View>
              {remoteStatus === "degraded" && !remoteLoading ? (
                <Text variant="small" color="textMuted">
                  Remote lookup unavailable right now — showing local Polish staples & recents.
                </Text>
              ) : null}
              {!remoteLoading && remoteStatus === "ok" && remoteItems.length === 0 ? (
                <Text variant="small" color="textMuted">
                  No additional branded Polish products found for &ldquo;{trimmedQuery}&rdquo;.
                </Text>
              ) : null}
              {remoteItems.map((food) => (
                <FoodListRow
                  key={food.id}
                  food={food}
                  stagedCount={stagedCountsByFoodId.get(food.id) ?? 0}
                  onSelect={() =>
                    setSelectedFood({
                      food,
                      servingId: food.defaultServingId,
                      amountText: String(food.defaultAmount),
                    })
                  }
                  onQuickStage={() => stageFoodItem(food)}
                />
              ))}
            </>
          ) : null}
        </ScrollView>
      ) : mode === "quick" ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={st.scrollContent} keyboardShouldPersistTaps="handled">
          <Card style={{ gap: space.md }}>
            <TextField
              label="Calories (kcal)"
              value={quickKcal}
              onChangeText={setQuickKcal}
              placeholder="e.g. 450"
              keyboardType="numeric"
              suffix="kcal"
              autoFocus
            />
            <View style={st.chipRow}>
              {[100, 200, 300, 500].map((delta) => (
                <Tappable
                  key={delta}
                  label={`Add ${delta} calories`}
                  onPress={() => {
                    const current = Number(quickKcal.replace(",", ".")) || 0;
                    setQuickKcal(String(current + delta));
                  }}
                  style={st.presetChip}
                >
                  <Text variant="smallStrong" color="primary" tabular>
                    +{delta} kcal
                  </Text>
                </Tappable>
              ))}
            </View>
            <TextField
              label="Label (optional)"
              value={quickName}
              onChangeText={setQuickName}
              placeholder="e.g. Obiad, Shake, Kawa"
              clearable
            />
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text variant="smallStrong" color="textMuted">
                MACROS (OPTIONAL)
              </Text>
              {macroEstimatedKcal > 0 ? (
                <Tappable label="Fill calories from macros" onPress={() => setQuickKcal(String(macroEstimatedKcal))}>
                  <Text variant="caption" color="primary" tabular>
                    Use {formatKcal(macroEstimatedKcal)} kcal
                  </Text>
                </Tappable>
              ) : null}
            </View>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <TextField
                label="Protein (g)"
                value={quickProtein}
                onChangeText={setQuickProtein}
                placeholder="0"
                keyboardType="decimal-pad"
                style={{ flex: 1 }}
              />
              <TextField
                label="Fat (g)"
                value={quickFat}
                onChangeText={setQuickFat}
                placeholder="0"
                keyboardType="decimal-pad"
                style={{ flex: 1 }}
              />
              <TextField
                label="Carbs (g)"
                value={quickCarbs}
                onChangeText={setQuickCarbs}
                placeholder="0"
                keyboardType="decimal-pad"
                style={{ flex: 1 }}
              />
            </View>
            <Button
              title="Add to Meal Plate"
              icon="plus"
              variant="secondary"
              disabled={!canStageQuick}
              onPress={handleStageQuickAdd}
            />
          </Card>
        </ScrollView>
      ) : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={st.scrollContent} keyboardShouldPersistTaps="handled">
          <Card style={{ gap: space.md }}>
            {isNutritionOcrSupported() ? (
              <Button
                title={ocrNotice ? "Rescan Nutrition Label" : "Scan Nutrition Label"}
                icon="camera"
                variant="outline"
                onPress={() => {
                  setLabelScannerBarcode(customBarcode.trim() || undefined);
                  setLabelScannerOpen(true);
                }}
              />
            ) : null}
            {ocrNotice ? (
              <Card
                tone={ocrNotice.confidence === "high" && !ocrNotice.warning ? "brand" : "muted"}
                style={{
                  gap: space.xs,
                  ...(ocrNotice.warning || ocrNotice.missingFields.length > 0
                    ? { borderColor: c.warning, backgroundColor: c.warningBg }
                    : {}),
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, flexWrap: "wrap" }}>
                  <Badge
                    label={
                      ocrNotice.confidence === "high"
                        ? "Label Scanned · High Confidence"
                        : ocrNotice.confidence === "medium"
                          ? "Label Scanned · Review Values"
                          : "Label Scanned · Low Confidence"
                    }
                    tone={ocrNotice.confidence === "high" && !ocrNotice.warning ? "success" : "warning"}
                  />
                  {customBarcode.trim() ? <Badge label={`EAN ${customBarcode.trim()}`} tone="neutral" /> : null}
                </View>
                {ocrNotice.warning ? (
                  <Text variant="small" color="warning">
                    {ocrNotice.warning}
                  </Text>
                ) : null}
                {ocrNotice.missingFields.length > 0 ? (
                  <Text variant="small" color="warning">
                    Missing fields to fill in: {ocrNotice.missingFields.join(", ")}.
                  </Text>
                ) : !ocrNotice.warning ? (
                  <Text variant="small" color="textMuted">
                    Macros pre-filled per 100 g. Add a product name and verify values before saving.
                  </Text>
                ) : null}
              </Card>
            ) : null}
            <TextField
              label="Food Name"
              value={customName}
              onChangeText={setCustomName}
              placeholder="np. Twaróg wiejski z rzodkiewką"
            />
            <TextField
              label="Brand (optional)"
              value={customBrand}
              onChangeText={setCustomBrand}
              placeholder="np. Biedronka / Piątnica / Domowe"
            />
            <TextField
              label="Linked Barcode (EAN, optional)"
              value={customBarcode}
              onChangeText={setCustomBarcode}
              placeholder="e.g. 5900531004506"
              keyboardType="numeric"
              clearable
            />
            <TextField
              label="Calories per 100g"
              value={customKcal}
              onChangeText={setCustomKcal}
              placeholder="e.g. 240"
              keyboardType="numeric"
              suffix="kcal"
            />
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <TextField
                label="Protein /100g"
                value={customProtein}
                onChangeText={setCustomProtein}
                placeholder="0"
                keyboardType="decimal-pad"
                style={{ flex: 1 }}
              />
              <TextField
                label="Fat /100g"
                value={customFat}
                onChangeText={setCustomFat}
                placeholder="0"
                keyboardType="decimal-pad"
                style={{ flex: 1 }}
              />
              <TextField
                label="Carbs /100g"
                value={customCarbs}
                onChangeText={setCustomCarbs}
                placeholder="0"
                keyboardType="decimal-pad"
                style={{ flex: 1 }}
              />
            </View>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <TextField
                label="Serving name"
                value={customServingLabel}
                onChangeText={setCustomServingLabel}
                placeholder="porcja"
                style={{ flex: 1 }}
              />
              <TextField
                label="Serving weight (g)"
                value={customServingGrams}
                onChangeText={setCustomServingGrams}
                placeholder="100"
                keyboardType="numeric"
                suffix="g"
                style={{ flex: 1 }}
              />
            </View>
            <Button
              title="Save & Add to Meal Plate"
              icon="plus"
              variant="secondary"
              disabled={!canCreateCustom}
              onPress={handleCreateCustomFood}
            />
          </Card>
        </ScrollView>
      )}

      {/* PROMINENT BOTTOM ENTRY DOCK + LIVE MEAL PLATE */}
      <View
        style={[
          st.bottomDock,
          {
            paddingTop: isEnteringFood ? space.xs : space.sm,
            gap: isEnteringFood ? space.xs : space.sm,
            paddingBottom: keyboardOpen ? space.xs : Math.max(insets.bottom, space.md),
          },
        ]}
      >
        {plate.length > 0 && !isEnteringFood ? (
          <View style={st.plateCard}>
            <Tappable
              label={plateExpanded ? "Collapse meal plate" : "Expand meal plate"}
              onPress={() => setPlateExpanded((v) => !v)}
              style={st.plateHeader}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyStrong" color="primary" tabular>
                  Meal Plate · {plate.length} {plate.length === 1 ? "item" : "items"} · {formatKcal(plateTotals.kcal)}{" "}
                  kcal
                </Text>
                <Text variant="caption" color="textMuted" tabular>
                  P {formatGrams(plateTotals.protein)}g · F {formatGrams(plateTotals.fat)}g · C{" "}
                  {formatGrams(plateTotals.carbs)}g
                </Text>
              </View>
              <Icon name="chevronDown" size={20} color="primary" />
            </Tappable>

            {plateExpanded ? (
              <>
                <TextField
                  value={mealLabel}
                  onChangeText={setMealLabel}
                  placeholder="Optional meal name (e.g. Śniadanie, Obiad)"
                  clearable
                />
                <ScrollView style={st.plateItemsScroll} keyboardShouldPersistTaps="handled">
                  {plate.map((item) => {
                    const info = stagedItemLabel(item);
                    const m = stagedItemMacros(item);
                    return (
                      <View key={item.key} style={st.plateItemRow}>
                        <View style={{ flex: 1 }}>
                          <Text variant="smallStrong" numberOfLines={1}>
                            {info.name}
                          </Text>
                          <Text variant="caption" color="textMuted" tabular>
                            {info.detail} · {formatKcal(m.kcal)} kcal
                          </Text>
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                          {item.kind === "food" ? (
                            <>
                              <IconButton
                                icon="minus"
                                label={`Decrease ${info.name}`}
                                size={16}
                                onPress={() => stepPlateItem(item.key, -1)}
                              />
                              <IconButton
                                icon="plus"
                                label={`Increase ${info.name}`}
                                size={16}
                                onPress={() => stepPlateItem(item.key, 1)}
                              />
                            </>
                          ) : null}
                          <IconButton
                            icon="close"
                            label={`Remove ${info.name}`}
                            size={16}
                            color="danger"
                            onPress={() => removePlateItem(item.key)}
                          />
                        </View>
                      </View>
                    );
                  })}
                </ScrollView>
              </>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.plateChipsRow}>
                {plate.map((item) => {
                  const info = stagedItemLabel(item);
                  const m = stagedItemMacros(item);
                  return (
                    <View key={item.key} style={st.plateChip}>
                      <Text variant="caption" numberOfLines={1} style={{ maxWidth: 140 }}>
                        {info.name}
                      </Text>
                      <Text variant="caption" color="primary" tabular>
                        {formatKcal(m.kcal)}
                      </Text>
                      <Tappable label={`Remove ${info.name}`} onPress={() => removePlateItem(item.key)}>
                        <Icon name="close" size={14} color="textMuted" />
                      </Tappable>
                    </View>
                  );
                })}
              </ScrollView>
            )}

            <View style={{ flexDirection: "row", gap: space.sm }}>
              <Button
                title={savedPlateNotice ? "Saved!" : "Save Meal"}
                icon={savedPlateNotice ? "check" : "plan"}
                variant="outline"
                size="md"
                onPress={() => {
                  const defaultTitle =
                    targetHour >= 5 && targetHour <= 11
                      ? "Breakfast"
                      : targetHour >= 12 && targetHour <= 15
                        ? "Lunch"
                        : targetHour >= 16 && targetHour <= 18
                          ? "Snack"
                          : "Dinner";
                  onSaveMeal({
                    id: generateId("saved-meal"),
                    title: mealLabel.trim() || defaultTitle,
                    typicalHour: targetHour,
                    items: stagedItemsToSavedMealItems(plate),
                    updatedAt: new Date().toISOString(),
                  });
                  setSavedPlateNotice(true);
                  setTimeout(() => setSavedPlateNotice(false), 1800);
                }}
              />
              <Button
                title={`Log (${plate.length} · ${formatKcal(plateTotals.kcal)} kcal)`}
                icon="check"
                style={{ flex: 1 }}
                onPress={handleLogWholeMeal}
              />
            </View>
          </View>
        ) : null}

        {/* Prominent bottom entry bar (+ inline Log button while typing so food list stays tall) */}
        {mode === "search" ? (
          <View style={st.entryRowInline}>
            <View style={[st.prominentEntryBox, { flex: 1 }]}>
              <Icon name="search" size={20} color="primary" />
              <TextInput
                ref={searchInputRef}
                value={query}
                onChangeText={(text) => {
                  setQuery(text);
                  setBarcodeError(null);
                }}
                onFocus={() => {
                  clearBlurTimer();
                  setSearchFocused(true);
                }}
                onBlur={() => {
                  clearBlurTimer();
                  // Defer collapsing compact entry mode so taps on `+`, food rows, or inline `Log`
                  // complete their click event before any layout shift or button unmount on mobile web.
                  blurTimerRef.current = setTimeout(() => {
                    blurTimerRef.current = null;
                    setSearchFocused(false);
                  }, 280);
                }}
                placeholder="Enter food: twaróg, kurczak, Skyr…"
                placeholderTextColor={c.textSubtle}
                autoFocus
                returnKeyType="search"
                onSubmitEditing={() => {
                  if (looksLikeBarcode) {
                    void handleBarcodeLookup();
                    return;
                  }
                  Keyboard.dismiss();
                  searchInputRef.current?.blur();
                  scrollResultsToTop();
                }}
                style={st.prominentInput}
                accessibilityLabel="Search or enter food to add to meal"
              />
              {query.length > 0 ? (
                <IconButton icon="close" label="Clear entry" size={18} color="textMuted" onPress={() => setQuery("")} />
              ) : null}
              <IconButton
                icon="barcode"
                label="Scan product barcode with camera"
                variant="surface"
                size={20}
                color="primary"
                onPress={() => setScannerOpen(true)}
              />
            </View>
            {isEnteringFood && plate.length > 0 ? (
              <Tappable
                label={`Log ${plate.length} items (${formatKcal(plateTotals.kcal)} kcal)`}
                onPress={handleLogWholeMeal}
                style={st.inlineLogBtn}
              >
                <Text variant="smallStrong" color="onPrimary" tabular>
                  Log ({plate.length})
                </Text>
                <Text variant="caption" color="onPrimary" tabular>
                  {formatKcal(plateTotals.kcal)}
                </Text>
              </Tappable>
            ) : null}
          </View>
        ) : null}

        {!isEnteringFood ? (
          <View style={st.modeRow}>
            {(
              [
                { id: "search", label: "Recents & PL", icon: "history" },
                { id: "quick", label: "Quick Add", icon: "bolt" },
                { id: "custom", label: "Custom", icon: "pencil" },
              ] as const
            ).map((tab) => {
              const active = mode === tab.id;
              return (
                <Tappable
                  key={tab.id}
                  label={tab.label}
                  selected={active}
                  onPress={() => setMode(tab.id)}
                  style={[st.modeTab, active ? st.modeTabActive : null]}
                >
                  <Icon name={tab.icon} size={15} color={active ? "primary" : "textMuted"} />
                  <Text variant="smallStrong" color={active ? "primary" : "textMuted"}>
                    {tab.label}
                  </Text>
                </Tappable>
              );
            })}
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}
