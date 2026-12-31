import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { ActivityIndicator, Image, Keyboard, Platform, ScrollView, Switch, TextInput, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AI_DEFAULT_INITIAL_FREE_CREDITS,
  buildPersonalCoOccurrenceIndex,
  computeEntryNutrition,
  computeRecipeNutrition,
  computeTotalGrams,
  formatAmountLabel,
  formatGrams,
  formatHour,
  formatKcal,
  kcalFromMacros,
  mergeCuratedWithStaples,
  normalizePolish,
  pickExtendedNutrients,
  pickFoodHealthMetadata,
  POLISH_FOOD_STAPLES,
  resolveServing,
  roundKcal,
  roundMacro,
  roundSalt,
  scaleExtendedNutrients,
  suggestFoodPairings,
  sumMacros,
  toAnalyticsCountBucket,
  type DateKey,
  type FoodEntryLocation,
  type FoodEntrySource,
  type FoodItem,
  type FoodPairingSuggestion,
  type FoodPhoto,
  type Hour,
  type Macros,
  type MealNutriScoreInput,
  type NutriScoreGrade,
  type NutritionLabelConfidence,
  type ParsedNutritionLabel,
  type Recipe,
  type RemoteSourceStatus,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { CompactHealthStrip, HealthSegmentedTabs, type HealthTabKey } from "@/features/shared/CompactHealthTabs";
import { formatCompactAlcohol, formatExtendedNutrientsSummary } from "@/features/shared/extendedNutrientsHelpers";
import { parseOptionalGlycemicIndex, resolveFoodItemGlycemic } from "@/features/shared/glycemicHelpers";
import { GlycemicPill } from "@/features/shared/GlycemicPill";
import { buildCompactHealthSignals, evaluateFoodItemHealth } from "@/features/shared/healthHelpers";
import { HealthInsightsSection } from "@/features/shared/HealthInsightsSection";
import { NutriScoreBadge } from "@/features/shared/NutriScoreBadge";
import {
  DAYTIME_HOURS,
  formatOnlineFoodSources,
  formatServingChipLabel,
  sourceBadgeLabel,
} from "@/features/shared/mealFormHelpers";
import { DictationButton, DictationStatusLine } from "@/features/shared/DictationButton";
import { useVoiceDictation } from "@/features/shared/useVoiceDictation";
import {
  fetchAndCacheAiCredits,
  getCachedAiCredits,
  subscribeAiCreditsCache,
  updateCachedAiCreditsBalance,
} from "@/lib/aiFoodClient";
import { useAuthSession } from "@/lib/auth/authStore";
import { useCuratedFoodsOverlay } from "@/lib/curatedFoodsCache";
import { getFoodConceptImageForFood } from "@/lib/foodConceptAssets";
import { hydrateFoodGraphCache, refreshFoodGraph, useFoodGraphSnapshot } from "@/lib/foodGraphCache";
import {
  findReusableMealLocation,
  requestForegroundLocationPermission,
  resolveCurrentNearbyFoodLocation,
} from "@/lib/foodLocationCapture";
import { lookupBarcodePolish, searchLocalPolishCatalog, searchRemotePolishFoods } from "@/lib/foodSearch";
import { buildLoggedFoodCatalog, searchLoggedFoods } from "@/lib/historicFoods";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import { closeAddFoodModal, useAddFoodModal, type AddFoodInitialMode } from "@/store/addFoodModalStore";
import {
  defaultMealTitleForHour,
  extractSimilarTimeMealBundles,
  generateId,
  stagedItemsToSavedMealItems,
  stripPhotoId,
  type FrequentMealBundle,
  type FrequentMealItemSnapshot,
  type StagedMealItem,
} from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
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
import { LogRecipeSheet } from "@/features/recipes/LogRecipeSheet";
import { PlacePickerModal } from "@/features/timeline/PlacePickerModal";
import { AiFoodPhotoSheet } from "./AiFoodPhotoSheet";
import {
  formatAddFoodLocationSubtitle,
  resolveInitialAddFoodLocationToggle,
  shouldRunAddFoodLocationLookup,
} from "./addFoodLocationHelpers";
import { mapStagedItemsToCanonicalPhotos } from "./aiFoodHelpers";
import type { PreparedStoragePhoto } from "./aiPhotoPrep";
import { BarcodeScannerSheet } from "./BarcodeScannerSheet";
import { FoodPairingGrid } from "./FoodPairingGrid";
import {
  EMPTY_PAIRING_GRID_PINS,
  mergePinnedPairingSuggestions,
  pinPairingSuggestion,
  type PairingGridPins,
} from "./foodPairingPinning";
import { NutritionLabelScannerSheet } from "./NutritionLabelScannerSheet";
import { isNutritionOcrSupported } from "../../../modules/diana-ocr";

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
  pinnedTop: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
    gap: space.sm,
    flexShrink: 0,
  },
  portionScroll: {
    flexShrink: 1,
    minHeight: 0,
  },
  portionContent: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.lg,
    gap: space.md,
  },
  portionSummaryCard: {
    gap: space.xs,
  },
  portionSummaryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  portionSummaryLeft: {
    flexShrink: 1,
    minWidth: 0,
    gap: 2,
  },
  portionMacroBadges: {
    flexDirection: "row",
    justifyContent: "flex-end",
    flexShrink: 1,
    gap: space.xs,
    flexWrap: "wrap",
  },
  portionMetaRow: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: space.xs,
    gap: space.xs,
  },
  portionGlycemicRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
  },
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
  plateExpandedScroll: {
    maxHeight: 340,
  },
  plateExpandedContent: {
    gap: space.sm,
  },
  plateNutriStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  plateNutriLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    flex: 1,
    minWidth: 0,
  },
  pairingSections: {
    gap: space.md,
    marginTop: space.xs,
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
  prominentEntryBoxListening: {
    borderColor: c.danger,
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
  foodThumb: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceMuted,
    flexShrink: 0,
  },
  portionHeroThumb: {
    width: 46,
    height: 46,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceMuted,
    flexShrink: 0,
  },
  portionSummaryLeftRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    flexShrink: 1,
    minWidth: 0,
  },
  aiPhotoBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  locationCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  locationRowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  locationTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
}));

function parseOptionalNutrient(text: string, roundFn: (value: number) => number = roundMacro): number | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const num = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(num) || num < 0) return undefined;
  return roundFn(num);
}

function stagedItemMacros(item: StagedMealItem): Macros {
  if (item.kind === "quick") {
    return {
      kcal: item.kcal,
      protein: item.protein,
      fat: item.fat,
      carbs: item.carbs,
      ...pickExtendedNutrients(item),
    };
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

function formatPlateNutriSubtitle(
  grade: NutriScoreGrade,
  hasBoosters: boolean,
  fiberGrams: number | undefined,
): string {
  const fiberPart = fiberGrams !== undefined ? `${formatGrams(fiberGrams)}g fiber` : null;
  if (hasBoosters) {
    return fiberPart ? `${fiberPart} · Tap + below to lift score` : "Tap + below to lift score";
  }
  const summary =
    grade === "A" || grade === "B" ? "Balanced meal" : grade === "C" ? "Moderate balance" : "Low nutrient density";
  return fiberPart ? `${summary} · ${fiberPart}` : summary;
}

function InlineAlcoholReadout({ alcohol, showAlcohol }: { alcohol?: number; showAlcohol: boolean }) {
  const label = formatCompactAlcohol(alcohol, showAlcohol);
  if (!label) return null;
  return (
    <>
      {" · "}
      <Text variant="caption" color="alcohol" tabular>
        {label}
      </Text>
    </>
  );
}

function FoodListRow({
  food,
  servingId,
  amount,
  recentBadge,
  stagedCount,
  showAlcohol,
  onSelect,
  onQuickStage,
}: {
  food: FoodItem;
  servingId?: string;
  amount?: number;
  recentBadge?: string;
  stagedCount: number;
  showAlcohol: boolean;
  onSelect: () => void;
  onQuickStage: () => void;
}) {
  const st = useSt();
  const serving = resolveServing(food, servingId ?? food.defaultServingId);
  const qty = amount ?? food.defaultAmount;
  const totalGrams = computeTotalGrams(serving.grams, qty);
  const nutrition = computeEntryNutrition(food.per100g, totalGrams);
  const src = sourceBadgeLabel(food.source, food.aiRecognized);
  const thumb = getFoodConceptImageForFood(food);

  return (
    <View style={[st.foodRow, stagedCount > 0 ? st.foodRowStaged : null]}>
      {thumb ? <Image source={thumb} resizeMode="cover" style={st.foodThumb} /> : null}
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
          <InlineAlcoholReadout alcohol={nutrition.alcohol} showAlcohol={showAlcohol} />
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
      ...pickExtendedNutrients(snap),
      ...(snap.glycemicIndex !== undefined ? { glycemicIndex: snap.glycemicIndex } : {}),
      name: snap.name,
    };
  }
  const known = knownFoods.get(snap.foodId);
  if (known) {
    const food =
      known.ingredientMetadataSource === undefined && snap.ingredientMetadataSource !== undefined
        ? { ...known, ...pickFoodHealthMetadata(snap) }
        : known;
    return {
      kind: "food",
      key: generateId("plate-bundle"),
      food,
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
    ...(snap.aiRecognized ? { aiRecognized: true } : {}),
    per100g: {
      kcal: roundKcal(snap.kcal * per100Factor),
      protein: roundMacro(snap.protein * per100Factor),
      fat: roundMacro(snap.fat * per100Factor),
      carbs: roundMacro(snap.carbs * per100Factor),
      ...scaleExtendedNutrients(snap, per100Factor),
    },
    ...(snap.glycemicIndex !== undefined ? { glycemicIndex: snap.glycemicIndex } : {}),
    ...pickFoodHealthMetadata(snap),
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

type AddFoodSheetContentProps = {
  date: DateKey;
  initialHour: Hour;
  initialMode: AddFoodInitialMode;
  initialOpenScanner?: boolean;
  initialOpenAiPhoto?: boolean;
  initialOpenLabelScanner?: boolean;
};

export function AddFoodSheet() {
  const modal = useAddFoodModal();
  if (!modal.visible) return null;
  return (
    <AddFoodSheetContent
      key={`${modal.date}-${modal.hour}-${modal.requestId}`}
      date={modal.date}
      initialHour={modal.hour}
      initialMode={modal.initialMode}
      initialOpenScanner={modal.initialOpenScanner}
      initialOpenAiPhoto={modal.initialOpenAiPhoto}
      initialOpenLabelScanner={modal.initialOpenLabelScanner}
    />
  );
}

function AddFoodSheetContent({
  date,
  initialHour,
  initialMode,
  initialOpenScanner,
  initialOpenAiPhoto,
  initialOpenLabelScanner,
}: AddFoodSheetContentProps) {
  const { state: logState, todayDate } = useFoodLog();
  const {
    entries,
    recents,
    customFoods,
    recipes,
    onlineFoodDbEnabled,
    usOnlineFoodDbEnabled,
    fatSecretOnlineFoodDbEnabled,
    showGlycemicIndex,
    showAlcohol,
    nutriScoreSystem,
    healthPreferences,
    storeAiFoodPhotos,
    logFoodLocation,
  } = logState;
  const curatedOverlay = useCuratedFoodsOverlay();
  const foodGraph = useFoodGraphSnapshot();
  const mergedPolishCatalog = useMemo(
    () => mergeCuratedWithStaples(curatedOverlay.items, POLISH_FOOD_STAPLES),
    [curatedOverlay.items],
  );
  const authSession = useAuthSession();
  const st = useSt();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const searchInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const resultsScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const [mode, setMode] = useState<AddFoodInitialMode>(initialMode);
  const [recipesOnly, setRecipesOnly] = useState(false);
  const [loggingRecipe, setLoggingRecipe] = useState<Recipe | null>(null);
  const [targetHour, setTargetHour] = useState<Hour>(initialHour);
  const [query, setQuery] = useState("");
  const [plate, setPlate] = useState<StagedMealItem[]>([]);
  const [plateExpanded, setPlateExpandedState] = useState(false);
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
  const [labelScannerOpen, setLabelScannerOpen] = useState(
    Boolean(initialOpenLabelScanner) && !initialOpenScanner && !initialOpenAiPhoto,
  );
  const [labelScannerBarcode, setLabelScannerBarcode] = useState<string | undefined>(undefined);
  const [aiPhotoOpen, setAiPhotoOpen] = useState(Boolean(initialOpenAiPhoto) && !initialOpenScanner);
  const authOwnerId = authSession.user?.ownerId ?? null;
  const cachedAiCredits = useSyncExternalStore(
    subscribeAiCreditsCache,
    () => (authOwnerId ? getCachedAiCredits(authOwnerId) : null),
    () => (authOwnerId ? getCachedAiCredits(authOwnerId) : null),
  );
  const aiCredits = authOwnerId && authSession.sessionToken ? (cachedAiCredits?.balance ?? null) : null;
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [portionInputFocused, setPortionInputFocused] = useState(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const portionBlurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearBlurTimer = () => {
    if (blurTimerRef.current) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  };

  const clearPortionBlurTimer = () => {
    if (portionBlurTimerRef.current) {
      clearTimeout(portionBlurTimerRef.current);
      portionBlurTimerRef.current = null;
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
      if (portionBlurTimerRef.current) clearTimeout(portionBlurTimerRef.current);
    };
  }, []);

  useEffect(() => {
    void hydrateFoodGraphCache().then(() => refreshFoodGraph({ onlineEnabled: onlineFoodDbEnabled }));
  }, [onlineFoodDbEnabled]);

  useEffect(() => {
    if (Platform.OS === "web" || !authSession.sessionToken || !authOwnerId) {
      return;
    }
    void fetchAndCacheAiCredits({
      ownerId: authOwnerId,
      sessionToken: authSession.sessionToken,
      baseUrl: getSyncApiUrl(),
    }).catch(() => {
      // Non-fatal: keep cached value or null when offline.
    });
  }, [authSession.sessionToken, authOwnerId]);

  type SelectedFoodLocationState = {
    logPlaceEnabled: boolean;
    selectedLocation: FoodEntryLocation | null;
    locationLookupAttempted: boolean;
  };
  type SelectedFood = {
    food: FoodItem;
    servingId: string;
    amountText: string;
    source: FoodEntrySource;
  };
  type SelectedFoodStackItem = SelectedFood & {
    locationState: SelectedFoodLocationState;
  };
  const [selectedFood, setSelectedFoodState] = useState<SelectedFood | null>(null);
  const [selectedFoodStack, setSelectedFoodStack] = useState<SelectedFoodStackItem[]>([]);
  const [portionTab, setPortionTab] = useState<HealthTabKey>("primary");
  const [detailPairingPins, setDetailPairingPins] = useState<PairingGridPins>(EMPTY_PAIRING_GRID_PINS);
  const [platePairingPins, setPlatePairingPins] = useState<PairingGridPins>(EMPTY_PAIRING_GRID_PINS);

  const [logPlaceEnabled, setLogPlaceEnabled] = useState<boolean>(() =>
    resolveInitialAddFoodLocationToggle({ logFoodLocation, targetDate: date, todayDateKey: todayDate }),
  );
  const [selectedLocation, setSelectedLocation] = useState<FoodEntryLocation | null>(null);
  const [locationLookupAttempted, setLocationLookupAttempted] = useState(false);
  const [locationLoading, setLocationLoading] = useState(false);
  const [locationPermissionMissing, setLocationPermissionMissing] = useState(false);
  const [permissionRequestInFlight, setPermissionRequestInFlight] = useState(false);
  const [placePickerOpen, setPlacePickerOpen] = useState(false);
  const locationResolveSeqRef = useRef(0);

  const hasSelectedFood = selectedFood !== null;
  const selectedFoodKey = selectedFood ? `${selectedFood.source}:${selectedFood.food.id}` : null;
  const effectiveLocation = logPlaceEnabled ? selectedLocation : null;

  useEffect(() => {
    if (
      !shouldRunAddFoodLocationLookup({
        hasSelectedFood,
        enabled: logPlaceEnabled,
        isToday: date === todayDate,
        hasSelectedLocation: selectedLocation !== null,
        lookupAttempted: locationLookupAttempted,
        permissionRequestInFlight,
      })
    ) {
      return;
    }

    let cancelled = false;
    const seq = ++locationResolveSeqRef.current;

    const resolveNearby = async () => {
      const reusable = findReusableMealLocation(entries, date, targetHour, Date.now());
      if (reusable) {
        if (cancelled || locationResolveSeqRef.current !== seq) return;
        setSelectedLocation(reusable);
        setLocationLookupAttempted(true);
        setLocationLoading(false);
        setLocationPermissionMissing(false);
        return;
      }

      setLocationLoading(true);
      const res = await resolveCurrentNearbyFoodLocation();
      if (cancelled || locationResolveSeqRef.current !== seq) return;
      setLocationLoading(false);
      setLocationLookupAttempted(true);
      setLocationPermissionMissing(!res.permissionGranted);
      if (res.location) {
        setSelectedLocation(res.location);
      }
    };

    void resolveNearby();
    return () => {
      cancelled = true;
    };
  }, [
    hasSelectedFood,
    selectedFoodKey,
    logPlaceEnabled,
    date,
    todayDate,
    targetHour,
    entries,
    selectedLocation,
    locationLookupAttempted,
    permissionRequestInFlight,
  ]);

  const handleToggleLogPlace = async (next: boolean) => {
    if (!next) {
      locationResolveSeqRef.current += 1;
      setPermissionRequestInFlight(false);
      setLocationLoading(false);
      setLogPlaceEnabled(false);
      setLocationPermissionMissing(false);
      return;
    }

    if (selectedLocation) {
      setLogPlaceEnabled(true);
      setLocationPermissionMissing(false);
      return;
    }

    const reusable = findReusableMealLocation(entries, date, targetHour, Date.now());
    if (reusable) {
      setSelectedLocation(reusable);
      setLocationLookupAttempted(true);
      setLocationLoading(false);
      setLocationPermissionMissing(false);
      setLogPlaceEnabled(true);
      return;
    }

    if (date !== todayDate) {
      setLogPlaceEnabled(true);
      return;
    }

    const seq = ++locationResolveSeqRef.current;
    setPermissionRequestInFlight(true);
    setLogPlaceEnabled(true);
    setLocationLookupAttempted(false);
    setLocationPermissionMissing(false);
    setLocationLoading(true);

    const granted = await requestForegroundLocationPermission();
    if (locationResolveSeqRef.current !== seq) return;

    setPermissionRequestInFlight(false);
    if (!granted) {
      setLocationLoading(false);
      setLocationLookupAttempted(true);
      setLocationPermissionMissing(true);
    }
  };

  const setSelectedFood = (
    next: SelectedFood | null,
    options?: { preserveStack?: boolean; restoreLocationState?: SelectedFoodLocationState },
  ) => {
    if (!options?.preserveStack) {
      setSelectedFoodStack([]);
    }
    const nextKey = next ? `${next.source}:${next.food.id}` : null;
    if (next === null || next.food.id !== selectedFood?.food.id) {
      setPortionTab("primary");
      setDetailPairingPins(EMPTY_PAIRING_GRID_PINS);
      clearPortionBlurTimer();
      setPortionInputFocused(false);
    }
    if (nextKey !== selectedFoodKey) {
      locationResolveSeqRef.current += 1;
      if (options?.restoreLocationState) {
        setLogPlaceEnabled(options.restoreLocationState.logPlaceEnabled);
        setSelectedLocation(options.restoreLocationState.selectedLocation);
        setLocationLookupAttempted(options.restoreLocationState.locationLookupAttempted);
      } else {
        setLogPlaceEnabled(
          resolveInitialAddFoodLocationToggle({ logFoodLocation, targetDate: date, todayDateKey: todayDate }),
        );
        setSelectedLocation(null);
        setLocationLookupAttempted(false);
      }
      setLocationLoading(false);
      setLocationPermissionMissing(false);
      setPermissionRequestInFlight(false);
      setPlacePickerOpen(false);
    }
    setSelectedFoodState(next);
  };

  const exitSelectedFood = () => {
    const previous = selectedFoodStack[selectedFoodStack.length - 1];
    if (previous) {
      const { locationState, ...previousFood } = previous;
      setSelectedFoodStack((stack) => stack.slice(0, -1));
      setSelectedFood(previousFood, { preserveStack: true, restoreLocationState: locationState });
      return;
    }
    setSelectedFood(null);
  };

  const setPlateExpanded = (next: boolean) => {
    if (!next) {
      setPlatePairingPins(EMPTY_PAIRING_GRID_PINS);
    }
    setPlateExpandedState(next);
  };
  const plateItemSourcesRef = useRef<Map<string, FoodEntrySource>>(new Map());
  const pendingStagedPhotosRef = useRef<Map<string, PreparedStoragePhoto>>(new Map());
  const localHitCountRef = useRef(0);

  const searchDictation = useVoiceDictation({
    mode: "replace",
    value: query,
    onChangeText: (next) => {
      setQuery(next);
      setBarcodeError(null);
    },
    disabled:
      mode !== "search" ||
      Boolean(selectedFood) ||
      aiPhotoOpen ||
      scannerOpen ||
      labelScannerOpen ||
      Boolean(loggingRecipe),
  });

  const [quickKcal, setQuickKcal] = useState("");
  const [quickName, setQuickName] = useState("");
  const [quickProtein, setQuickProtein] = useState("");
  const [quickFat, setQuickFat] = useState("");
  const [quickCarbs, setQuickCarbs] = useState("");

  const [customName, setCustomName] = useState("");
  const [customBrand, setCustomBrand] = useState("");
  const [customBarcode, setCustomBarcode] = useState("");
  const [customKcal, setCustomKcal] = useState("");
  const [customProtein, setCustomProtein] = useState("");
  const [customFat, setCustomFat] = useState("");
  const [customCarbs, setCustomCarbs] = useState("");
  const [customFiber, setCustomFiber] = useState("");
  const [customSugars, setCustomSugars] = useState("");
  const [customSaturatedFat, setCustomSaturatedFat] = useState("");
  const [customSalt, setCustomSalt] = useState("");
  const [customGlycemicIndex, setCustomGlycemicIndex] = useState("");
  const [customAlcohol, setCustomAlcohol] = useState("");
  const [moreNutrientsOpen, setMoreNutrientsOpen] = useState(false);
  const [customServingLabel, setCustomServingLabel] = useState("porcja");
  const [customServingGrams, setCustomServingGrams] = useState("100");
  const [ocrNotice, setOcrNotice] = useState<{
    confidence: NutritionLabelConfidence;
    warning?: string;
    missingFields: string[];
    extendedSummary: string | null;
  } | null>(null);

  const searchSeqRef = useRef(0);
  const trimmedQuery = query.trim();
  const anyOnlineFoodDbEnabled = onlineFoodDbEnabled || usOnlineFoodDbEnabled || fatSecretOnlineFoodDbEnabled;
  const canQueryCatalog = Platform.OS !== "web" || anyOnlineFoodDbEnabled;
  const shouldFetchRemote = mode === "search" && canQueryCatalog && trimmedQuery.length >= 2;
  const onlineSourcesLabel = formatOnlineFoodSources({
    onlineFoodDbEnabled,
    usOnlineFoodDbEnabled,
    fatSecretOnlineFoodDbEnabled,
  });

  const scrollResultsToTop = useCallback(() => {
    const node = resultsScrollRef.current;
    if (!node) return;
    node.scrollTo({ y: 0, animated: false });
    if (Platform.OS === "web") {
      const dom = (node as unknown as { getScrollableNode?: () => HTMLElement | null }).getScrollableNode?.();
      if (dom) dom.scrollTop = 0;
    }
  }, []);

  const scheduleScrollResultsToTop = useCallback(() => {
    scrollResultsToTop();
    const raf =
      typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => scrollResultsToTop()) : undefined;
    return () => {
      if (raf !== undefined && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    };
  }, [scrollResultsToTop]);

  useEffect(() => {
    if (mode !== "search") return;
    return scheduleScrollResultsToTop();
  }, [trimmedQuery, mode, remoteState.forQuery, scheduleScrollResultsToTop]);

  useEffect(() => {
    if (!searchFocused || mode !== "search") return;
    return scheduleScrollResultsToTop();
  }, [searchFocused, mode, scheduleScrollResultsToTop]);

  useEffect(() => {
    if (mode !== "search" || trimmedQuery.length < 2) return;
    const seq = ++searchSeqRef.current;
    const activeQuery = trimmedQuery;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (!shouldFetchRemote) {
        if (!controller.signal.aborted && searchSeqRef.current === seq) {
          track("food_search", {
            online_enabled: anyOnlineFoodDbEnabled,
            result_count_bucket: toAnalyticsCountBucket(localHitCountRef.current),
          });
        }
        return;
      }
      void searchRemotePolishFoods(activeQuery, {
        enabled: onlineFoodDbEnabled,
        usEnabled: usOnlineFoodDbEnabled,
        fatSecretEnabled: fatSecretOnlineFoodDbEnabled,
        limit: 15,
        signal: controller.signal,
      }).then((res) => {
        if (controller.signal.aborted || searchSeqRef.current !== seq) return;
        setRemoteState({ forQuery: activeQuery, items: res.items, status: res.status });
        track("food_search", {
          online_enabled: anyOnlineFoodDbEnabled,
          result_count_bucket: toAnalyticsCountBucket(localHitCountRef.current + res.items.length),
        });
      });
    }, 240);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    mode,
    shouldFetchRemote,
    trimmedQuery,
    onlineFoodDbEnabled,
    usOnlineFoodDbEnabled,
    fatSecretOnlineFoodDbEnabled,
    anyOnlineFoodDbEnabled,
  ]);

  const remoteLoading = shouldFetchRemote && remoteState.forQuery !== trimmedQuery;
  const remoteItems = shouldFetchRemote && remoteState.forQuery === trimmedQuery ? remoteState.items : [];
  const remoteStatus: RemoteSourceStatus =
    shouldFetchRemote && remoteState.forQuery === trimmedQuery ? remoteState.status : "skipped";

  const loggedFoodCatalog = useMemo(
    () => buildLoggedFoodCatalog(recents, entries, customFoods),
    [recents, entries, customFoods],
  );

  const matchingRecipes = useMemo(() => {
    if (recipes.length === 0) return [];
    if (!trimmedQuery) return recipes;
    const normQuery = normalizePolish(trimmedQuery);
    return recipes.filter((r) => normalizePolish(r.name).includes(normQuery));
  }, [recipes, trimmedQuery]);

  const matchingRecents = useMemo(
    () => searchLoggedFoods(loggedFoodCatalog, trimmedQuery, { emptyLimit: 15, searchLimit: 25 }),
    [loggedFoodCatalog, trimmedQuery],
  );

  const localCatalogHits = useMemo(() => {
    const recentIds = new Set(matchingRecents.map((r) => r.food.id));
    if (!trimmedQuery) {
      return [...customFoods, ...mergedPolishCatalog].filter((f) => !recentIds.has(f.id)).slice(0, 18);
    }
    return searchLocalPolishCatalog(trimmedQuery, customFoods, 25).filter((f) => !recentIds.has(f.id));
  }, [trimmedQuery, customFoods, matchingRecents, mergedPolishCatalog]);

  useEffect(() => {
    localHitCountRef.current = matchingRecents.length + localCatalogHits.length;
  }, [matchingRecents.length, localCatalogHits.length]);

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

  const pairingRecentFoods = useMemo(
    () =>
      loggedFoodCatalog.map((item) => ({
        food: item.food,
        lastServingId: item.lastServingId,
        lastAmount: item.lastAmount,
      })),
    [loggedFoodCatalog],
  );

  const stagedPairingItems = useMemo(
    () =>
      plate.flatMap((item) =>
        item.kind === "food" ? [{ food: item.food, servingId: item.servingId, amount: item.amount }] : [],
      ),
    [plate],
  );

  const quickContextNutrition = useMemo<MealNutriScoreInput[]>(
    () =>
      plate.flatMap((item) =>
        item.kind === "quick"
          ? [
              {
                kcal: item.kcal,
                protein: item.protein,
                fat: item.fat,
                carbs: item.carbs,
                totalGrams: 100,
                ...(item.fiber !== undefined ? { fiber: item.fiber } : {}),
                ...(item.sugars !== undefined ? { sugars: item.sugars } : {}),
                ...(item.saturatedFat !== undefined ? { saturatedFat: item.saturatedFat } : {}),
                ...(item.salt !== undefined ? { salt: item.salt } : {}),
              },
            ]
          : [],
      ),
    [plate],
  );

  const coOccurrenceIndex = useMemo(() => buildPersonalCoOccurrenceIndex(entries, date), [entries, date]);

  const selectedFoodPairingsHidden = keyboardOpen || portionInputFocused || portionTab !== "primary";

  const selectedFoodPairings = useMemo(() => {
    if (
      !selectedFood ||
      selectedFoodPairingsHidden ||
      scannerOpen ||
      labelScannerOpen ||
      aiPhotoOpen ||
      Boolean(loggingRecipe)
    ) {
      return null;
    }
    const serving = resolveServing(selectedFood.food, selectedFood.servingId);
    const amount = Math.max(0.1, Number(selectedFood.amountText.replace(",", ".")) || selectedFood.food.defaultAmount);
    return suggestFoodPairings({
      contextItems: [{ food: selectedFood.food, servingId: serving.id, amount }, ...stagedPairingItems],
      quickContextNutrition,
      entries,
      coOccurrenceIndex,
      catalogFoods: mergedPolishCatalog,
      recentFoods: pairingRecentFoods,
      customFoods,
      graph: foodGraph,
      nutriScoreSystem,
      healthPreferences,
      nowDate: date,
    });
  }, [
    selectedFood,
    selectedFoodPairingsHidden,
    scannerOpen,
    labelScannerOpen,
    aiPhotoOpen,
    loggingRecipe,
    stagedPairingItems,
    quickContextNutrition,
    entries,
    coOccurrenceIndex,
    mergedPolishCatalog,
    pairingRecentFoods,
    customFoods,
    foodGraph,
    nutriScoreSystem,
    healthPreferences,
    date,
  ]);

  const platePairings = useMemo(() => {
    if (
      !plateExpanded ||
      plate.length === 0 ||
      selectedFood !== null ||
      scannerOpen ||
      labelScannerOpen ||
      aiPhotoOpen ||
      Boolean(loggingRecipe)
    ) {
      return null;
    }
    return suggestFoodPairings({
      contextItems: stagedPairingItems,
      quickContextNutrition,
      entries,
      coOccurrenceIndex,
      catalogFoods: mergedPolishCatalog,
      recentFoods: pairingRecentFoods,
      customFoods,
      graph: foodGraph,
      nutriScoreSystem,
      healthPreferences,
      nowDate: date,
      maxOftenWith: 2,
      maxBoosters: 4,
    });
  }, [
    plateExpanded,
    plate.length,
    stagedPairingItems,
    quickContextNutrition,
    selectedFood,
    scannerOpen,
    labelScannerOpen,
    aiPhotoOpen,
    loggingRecipe,
    entries,
    coOccurrenceIndex,
    mergedPolishCatalog,
    pairingRecentFoods,
    customFoods,
    foodGraph,
    nutriScoreSystem,
    healthPreferences,
    date,
  ]);

  const displayedDetailOftenWith = useMemo(
    () =>
      selectedFoodPairings
        ? mergePinnedPairingSuggestions(selectedFoodPairings.oftenWith, detailPairingPins.oftenWith, 4)
        : [],
    [selectedFoodPairings, detailPairingPins.oftenWith],
  );

  const displayedDetailBoosters = useMemo(
    () =>
      selectedFoodPairings
        ? mergePinnedPairingSuggestions(selectedFoodPairings.nutriBoosters, detailPairingPins.nutriBoosters, 4)
        : [],
    [selectedFoodPairings, detailPairingPins.nutriBoosters],
  );

  const effectivePlatePins = plateExpanded && plate.length > 0 ? platePairingPins : EMPTY_PAIRING_GRID_PINS;

  const displayedPlateOftenWith = useMemo(
    () =>
      platePairings ? mergePinnedPairingSuggestions(platePairings.oftenWith, effectivePlatePins.oftenWith, 2) : [],
    [platePairings, effectivePlatePins.oftenWith],
  );

  const displayedPlateBoosters = useMemo(
    () =>
      platePairings
        ? mergePinnedPairingSuggestions(platePairings.nutriBoosters, effectivePlatePins.nutriBoosters, 4)
        : [],
    [platePairings, effectivePlatePins.nutriBoosters],
  );

  const similarTimeBundles = useMemo(
    () => extractSimilarTimeMealBundles(logState, targetHour, 2, 3),
    [logState, targetHour],
  );

  const knownFoodsById = useMemo(() => {
    const map = new Map<string, FoodItem>();
    for (const f of mergedPolishCatalog) map.set(f.id, f);
    for (const f of customFoods) map.set(f.id, f);
    for (const r of loggedFoodCatalog) map.set(r.food.id, r.food);
    return map;
  }, [mergedPolishCatalog, customFoods, loggedFoodCatalog]);

  const stageMealBundle = (bundle: FrequentMealBundle) => {
    const nextItems = bundle.items.map((snap) => snapshotToStagedItem(snap, knownFoodsById));
    for (const item of nextItems) {
      plateItemSourcesRef.current.set(item.key, "frequent_meal");
    }
    setPlate((prev) => [...prev, ...nextItems]);
    if (!mealLabel.trim()) setMealLabel(bundle.title);
    setBarcodeError(null);
  };

  const looksLikeBarcode = /^\d{6,14}$/.test(trimmedQuery);

  const stageFoodItem = (
    food: FoodItem,
    servingId?: string,
    amount?: number,
    source: FoodEntrySource = "search",
    options?: {
      focusSearch?: boolean;
      location?: FoodEntryLocation;
      skipLocationCapture?: boolean;
      forceLocationCapture?: boolean;
    },
  ) => {
    searchDictation.abort();
    const serving = resolveServing(food, servingId ?? food.defaultServingId);
    const qty = Math.max(0.1, amount ?? food.defaultAmount);
    const key = generateId("plate");
    plateItemSourcesRef.current.set(key, source);
    setPlate((prev) => [
      ...prev,
      {
        kind: "food",
        key,
        food,
        servingId: serving.id,
        amount: qty,
        ...(options?.location ? { location: options.location } : {}),
        ...(options?.skipLocationCapture ? { skipLocationCapture: true } : {}),
        ...(options?.forceLocationCapture ? { forceLocationCapture: true } : {}),
      },
    ]);
    // Clear search & keep focus on the bottom entry box so user can immediately add the next food!
    clearBlurTimer();
    if (query.length > 0) setQuery("");
    setBarcodeError(null);
    if (options?.focusSearch !== false) {
      searchInputRef.current?.focus();
    }
  };

  const inspectPairingFood = (suggestion: FoodPairingSuggestion) => {
    if (selectedFood !== null) {
      setSelectedFoodStack((prev) => [
        ...prev,
        {
          ...selectedFood,
          locationState: {
            logPlaceEnabled,
            selectedLocation,
            locationLookupAttempted,
          },
        },
      ]);
      setSelectedFood(
        {
          food: suggestion.food,
          servingId: suggestion.servingId,
          amountText: String(suggestion.amount),
          source: "search",
        },
        { preserveStack: true },
      );
      return;
    }
    setSelectedFood({
      food: suggestion.food,
      servingId: suggestion.servingId,
      amountText: String(suggestion.amount),
      source: "search",
    });
  };

  const removePlateItem = (key: string) => {
    plateItemSourcesRef.current.delete(key);
    setPlate((prev) => {
      const next = prev.filter((item) => item.key !== key);
      if (next.length === 0) {
        setPlateExpanded(false);
        pendingStagedPhotosRef.current.clear();
      } else {
        const activePhotoIds = new Set(next.map((item) => item.photoId).filter((id): id is string => Boolean(id)));
        for (const photoId of pendingStagedPhotosRef.current.keys()) {
          if (!activePhotoIds.has(photoId)) {
            pendingStagedPhotosRef.current.delete(photoId);
          }
        }
      }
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

  const buildFoodPhotoRecord = (
    photoId: string,
    photoDate: DateKey,
    storagePhoto: PreparedStoragePhoto,
    createdAt: string,
  ): FoodPhoto => ({
    id: photoId,
    date: photoDate,
    mimeType: storagePhoto.mimeType,
    width: storagePhoto.width,
    height: storagePhoto.height,
    imageBase64: storagePhoto.imageBase64,
    createdAt,
  });

  const handleLogWholeMeal = () => {
    if (plate.length === 0) return;
    const referencedPhotoIds = new Set(plate.map((item) => item.photoId).filter((id): id is string => Boolean(id)));
    const photosToCommit: FoodPhoto[] = [];
    if (storeAiFoodPhotos) {
      const createdAt = new Date().toISOString();
      for (const photoId of referencedPhotoIds) {
        const pendingPhoto = pendingStagedPhotosRef.current.get(photoId);
        if (pendingPhoto) {
          photosToCommit.push(buildFoodPhotoRecord(photoId, date, pendingPhoto, createdAt));
        }
      }
    }
    pendingStagedPhotosRef.current.clear();
    const itemsToLog = storeAiFoodPhotos ? plate : plate.map(stripPhotoId);
    foodLogActions.logMealBatch({
      date,
      hour: targetHour,
      items: itemsToLog,
      mealLabel: mealLabel.trim() || undefined,
      ...(photosToCommit.length > 0 ? { photos: photosToCommit } : {}),
    });
    const countsBySource = new Map<FoodEntrySource, number>();
    for (const item of plate) {
      const source = plateItemSourcesRef.current.get(item.key) ?? (item.kind === "quick" ? "quick_add" : "search");
      countsBySource.set(source, (countsBySource.get(source) ?? 0) + 1);
    }
    for (const [source, count] of countsBySource) {
      track("food_entry_add", {
        source,
        item_count: Math.max(1, Math.min(100, count)),
      });
    }
    closeAddFoodModal();
  };

  const handleLogFoodDirectly = (
    food: FoodItem,
    servingId: string,
    amount: number,
    source: FoodEntrySource = "search",
    locationOptions?: { location?: FoodEntryLocation; skipLocationCapture?: boolean; forceLocationCapture?: boolean },
  ) => {
    foodLogActions.logFoodItem({
      food,
      date,
      hour: targetHour,
      servingId,
      amount,
      ...(locationOptions?.location ? { location: locationOptions.location } : {}),
      ...(locationOptions?.skipLocationCapture ? { skipLocationCapture: true } : {}),
      ...(locationOptions?.forceLocationCapture ? { forceLocationCapture: true } : {}),
    });
    track("food_entry_add", {
      source,
      item_count: 1,
    });
    if (selectedFoodStack.length > 0) {
      exitSelectedFood();
      return;
    }
    if (plate.length > 0) {
      setSelectedFood(null);
      return;
    }
    closeAddFoodModal();
  };

  const handleBarcodeLookup = async () => {
    if (!looksLikeBarcode) return;
    setBarcodeLoading(true);
    setBarcodeError(null);
    const res = await lookupBarcodePolish(trimmedQuery, {
      customFoods,
      onlineEnabled: onlineFoodDbEnabled,
      usEnabled: usOnlineFoodDbEnabled,
      fatSecretEnabled: fatSecretOnlineFoodDbEnabled,
    });
    setBarcodeLoading(false);
    if (res.item) {
      setSelectedFood({
        food: res.item,
        servingId: res.item.defaultServingId,
        amountText: String(res.item.defaultAmount),
        source: "barcode",
      });
    } else {
      setBarcodeError(
        res.status === "degraded"
          ? "Could not reach food database right now."
          : `No product found for barcode ${trimmedQuery}.`,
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

    const key = generateId("plate-quick");
    plateItemSourcesRef.current.set(key, "quick_add");
    setPlate((prev) => [
      ...prev,
      {
        kind: "quick",
        key,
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
    const { kcal, protein, fat, carbs, fiber, sugars, saturatedFat, salt } = parsed.per100g;
    setCustomKcal(kcal !== undefined ? String(kcal) : "");
    setCustomProtein(protein !== undefined ? String(protein) : "");
    setCustomFat(fat !== undefined ? String(fat) : "");
    setCustomCarbs(carbs !== undefined ? String(carbs) : "");
    setCustomFiber(fiber !== undefined ? String(fiber) : "");
    setCustomSugars(sugars !== undefined ? String(sugars) : "");
    setCustomSaturatedFat(saturatedFat !== undefined ? String(saturatedFat) : "");
    setCustomSalt(salt !== undefined ? String(salt) : "");
    if (fiber !== undefined || sugars !== undefined || saturatedFat !== undefined || salt !== undefined) {
      setMoreNutrientsOpen(true);
    }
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

    const extendedSummary = formatExtendedNutrientsSummary(parsed.per100g, { showAlcohol });

    setOcrNotice({
      confidence: parsed.confidence,
      ...(parsed.atwaterWarning ? { warning: parsed.atwaterWarning } : {}),
      missingFields,
      extendedSummary,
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
    const fiber = parseOptionalNutrient(customFiber);
    const sugars = parseOptionalNutrient(customSugars);
    const saturatedFat = parseOptionalNutrient(customSaturatedFat);
    const salt = parseOptionalNutrient(customSalt, roundSalt);
    const parsedGi = showGlycemicIndex
      ? parseOptionalGlycemicIndex(customGlycemicIndex)
      : { value: undefined, valid: true };
    if (!parsedGi.valid) return;
    const alcohol = showAlcohol ? parseOptionalNutrient(customAlcohol) : undefined;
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
        ...pickExtendedNutrients({ fiber, sugars, saturatedFat, salt, alcohol }),
      },
      ...(parsedGi.value !== undefined ? { glycemicIndex: parsedGi.value } : {}),
      servings: [
        { id: "g", label: "g", grams: 1 },
        { id: "custom-serving", label: servingLabel, grams: servingGrams },
      ],
      defaultServingId: "custom-serving",
      defaultAmount: 1,
    };

    foodLogActions.saveCustomFood(food);
    stageFoodItem(food, "custom-serving", 1, ocrNotice ? "ocr" : "custom");
    setCustomName("");
    setCustomBrand("");
    setCustomBarcode("");
    setCustomKcal("");
    setCustomProtein("");
    setCustomFat("");
    setCustomCarbs("");
    setCustomFiber("");
    setCustomSugars("");
    setCustomSaturatedFat("");
    setCustomSalt("");
    setCustomGlycemicIndex("");
    setCustomAlcohol("");
    setMoreNutrientsOpen(false);
    setOcrNotice(null);
    setMode("search");
  };

  // Camera barcode scanner sub-view — rendered as the single active modal (avoids nested Modal conflicts on Android/iOS)
  if (scannerOpen) {
    return (
      <BarcodeScannerSheet
        visible
        customFoods={customFoods}
        onlineFoodDbEnabled={onlineFoodDbEnabled}
        usOnlineFoodDbEnabled={usOnlineFoodDbEnabled}
        fatSecretOnlineFoodDbEnabled={fatSecretOnlineFoodDbEnabled}
        showGlycemicIndex={showGlycemicIndex}
        onClose={() => setScannerOpen(false)}
        {...(plate.length === 0
          ? {
              onOpenHealthSettings: () => {
                setScannerOpen(false);
                closeAddFoodModal();
                router.push("/settings/health-profiles");
              },
            }
          : {})}
        onFoodFound={(food, servingId, amount) => stageFoodItem(food, servingId, amount, "barcode")}
        onScanNutritionLabel={(code) => {
          setScannerOpen(false);
          setLabelScannerBarcode(code);
          setLabelScannerOpen(true);
        }}
      />
    );
  }

  if (labelScannerOpen) {
    return (
      <NutritionLabelScannerSheet
        visible
        barcode={labelScannerBarcode}
        sessionToken={authSession.sessionToken}
        onClose={() => {
          setLabelScannerOpen(false);
          setLabelScannerBarcode(undefined);
        }}
        onLabelParsed={handleLabelParsed}
      />
    );
  }

  if (loggingRecipe) {
    return (
      <LogRecipeSheet
        visible
        recipe={loggingRecipe}
        defaultDate={date}
        defaultHour={targetHour}
        onClose={() => setLoggingRecipe(null)}
        onLogged={() => {
          if (plate.length === 0) {
            closeAddFoodModal();
          }
        }}
      />
    );
  }

  if (aiPhotoOpen) {
    return (
      <AiFoodPhotoSheet
        visible
        ownerId={authOwnerId}
        sessionToken={authSession.sessionToken}
        creditsRemaining={aiCredits}
        pendingRequest={cachedAiCredits?.pendingRequest ?? null}
        hasStagedItems={plate.length > 0}
        showGlycemicIndex={showGlycemicIndex}
        onCreditsChange={(balance) => {
          if (authOwnerId) {
            updateCachedAiCreditsBalance(authOwnerId, balance);
          }
        }}
        onClose={() => setAiPhotoOpen(false)}
        onConfirmItems={(stagedItems, mealTitle, confirmMode, storagePhotosById) => {
          if (stagedItems.length === 0) return;
          const { items: mappedItems, photos: mappedPhotos } = mapStagedItemsToCanonicalPhotos(
            stagedItems,
            storeAiFoodPhotos ? storagePhotosById : undefined,
            () => generateId("photo"),
          );

          if (confirmMode === "log") {
            const createdAt = new Date().toISOString();
            const photos: FoodPhoto[] = mappedPhotos.map(({ id, storagePhoto }) =>
              buildFoodPhotoRecord(id, date, storagePhoto, createdAt),
            );
            foodLogActions.logMealBatch({
              date,
              hour: targetHour,
              items: mappedItems,
              mealLabel: mealTitle.trim() || undefined,
              ...(photos.length > 0 ? { photos } : {}),
            });
            track("food_entry_add", {
              source: "ai_photo",
              item_count: Math.max(1, Math.min(100, mappedItems.length)),
            });
            setAiPhotoOpen(false);
            closeAddFoodModal();
            return;
          }

          for (const { id, storagePhoto } of mappedPhotos) {
            pendingStagedPhotosRef.current.set(id, storagePhoto);
          }
          for (const item of mappedItems) {
            plateItemSourcesRef.current.set(item.key, "ai_photo");
          }
          setPlate((prev) => [...prev, ...mappedItems]);
          if (!mealLabel.trim() && mealTitle.trim()) {
            setMealLabel(mealTitle.trim());
          }
          setPlateExpanded(true);
          setAiPhotoOpen(false);
        }}
      />
    );
  }

  if (placePickerOpen) {
    return (
      <Sheet
        visible
        variant="bottom"
        onClose={() => setPlacePickerOpen(false)}
        title="Choose place"
        subtitle={`${date} · ${formatHour(targetHour)}`}
      >
        <PlacePickerModal
          currentLocation={effectiveLocation ?? undefined}
          allowDeviceLocation={logPlaceEnabled && date === todayDate}
          onSelect={(nextLoc) => {
            locationResolveSeqRef.current += 1;
            setPermissionRequestInFlight(false);
            setLocationLoading(false);
            setLocationLookupAttempted(true);
            if (nextLoc) {
              setSelectedLocation(nextLoc);
              setLogPlaceEnabled(true);
              setLocationPermissionMissing(false);
            } else {
              setSelectedLocation(null);
              setLogPlaceEnabled(false);
              setLocationPermissionMissing(false);
            }
          }}
          onClose={() => setPlacePickerOpen(false)}
        />
      </Sheet>
    );
  }

  if (selectedFood) {
    const { food, servingId, amountText, source } = selectedFood;
    const serving = resolveServing(food, servingId);
    const amount = Math.max(0.1, Number(amountText.replace(",", ".")) || food.defaultAmount);
    const totalGrams = computeTotalGrams(serving.grams, amount);
    const nutrition = computeEntryNutrition(food.per100g, totalGrams);
    const portionExtendedSummary = formatExtendedNutrientsSummary(nutrition, { showAlcohol });
    const per100gExtendedSummary = formatExtendedNutrientsSummary(food.per100g, { showAlcohol });
    const foodGlycemic = showGlycemicIndex ? resolveFoodItemGlycemic(food, totalGrams) : null;
    const foodHealth = evaluateFoodItemHealth({
      food,
      totalGrams,
      nutrition,
      preferences: healthPreferences,
    });
    const compactHealth = foodHealth !== null ? buildCompactHealthSignals(foodHealth) : null;
    const currentPortionTab: HealthTabKey = foodHealth !== null ? portionTab : "primary";
    const hasDangerChip = compactHealth?.hasDanger ?? false;
    const collapsePortionHero = keyboardOpen || portionInputFocused;
    const presets = serving.id === "g" ? [50, 100, 150, 200, 250] : [0.5, 1, 1.5, 2, 3];
    const locationSubtitle = formatAddFoodLocationSubtitle({
      enabled: logPlaceEnabled,
      location: effectiveLocation,
      loading: locationLoading,
      permissionMissing: locationPermissionMissing,
    });
    const entryLocationOptions = !logPlaceEnabled
      ? { skipLocationCapture: true }
      : effectiveLocation
        ? { location: effectiveLocation }
        : { forceLocationCapture: true };

    return (
      <Sheet
        visible
        variant="full"
        onClose={closeAddFoodModal}
        title={food.name}
        subtitle={`${date} · ${formatHour(targetHour)}`}
        headerRight={<Button title="Back" variant="ghost" size="sm" onPress={exitSelectedFood} />}
        footer={
          <View style={{ flexDirection: "row", gap: space.sm }}>
            <Button
              title={`Add to Meal Plate (${formatKcal(nutrition.kcal)} kcal)`}
              icon="plus"
              style={{ flex: 1 }}
              onPress={() => {
                stageFoodItem(food, serving.id, amount, source, {
                  focusSearch: selectedFoodStack.length === 0,
                  ...entryLocationOptions,
                });
                exitSelectedFood();
              }}
            />
            <Button
              title="Log"
              icon="check"
              variant="secondary"
              accessibilityLabel={`Log ${food.name} directly (${formatKcal(nutrition.kcal)} kcal)`}
              style={{ paddingHorizontal: space.md }}
              onPress={() => handleLogFoodDirectly(food, serving.id, amount, source, entryLocationOptions)}
            />
          </View>
        }
      >
        <View style={st.pinnedTop}>
          <Card tone="muted" style={st.portionSummaryCard}>
            <View style={st.portionSummaryRow}>
              <View style={st.portionSummaryLeftRow}>
                {(() => {
                  const thumb = getFoodConceptImageForFood(food);
                  return thumb ? <Image source={thumb} resizeMode="cover" style={st.portionHeroThumb} /> : null;
                })()}
                <View style={st.portionSummaryLeft}>
                  <Text variant="metric" tabular>
                    {formatKcal(nutrition.kcal)} kcal
                  </Text>
                  <Text variant="small" color="textMuted" tabular>
                    {formatGrams(totalGrams)} g total
                  </Text>
                </View>
              </View>
              <View style={st.portionMacroBadges}>
                <Badge label={`P ${formatGrams(nutrition.protein)}g`} tone="protein" />
                <Badge label={`F ${formatGrams(nutrition.fat)}g`} tone="fat" />
                <Badge label={`C ${formatGrams(nutrition.carbs)}g`} tone="carbs" />
                {nutrition.fiber !== undefined ? (
                  <Badge label={`Fi ${formatGrams(nutrition.fiber)}g`} tone="fiber" />
                ) : null}
                {showAlcohol && (nutrition.alcohol ?? 0) > 0 ? (
                  <Badge label={`Alc ${roundMacro(nutrition.alcohol ?? 0)}g`} tone="alcohol" />
                ) : null}
              </View>
            </View>
            {!collapsePortionHero ? (
              <View style={st.portionMetaRow}>
                {portionExtendedSummary !== null ? (
                  <Text variant="caption" color="textMuted" tabular>
                    {portionExtendedSummary}
                  </Text>
                ) : null}
                {foodGlycemic !== null ? (
                  <View style={st.portionGlycemicRow}>
                    <GlycemicPill
                      kind="gi"
                      value={foodGlycemic.gi}
                      band={foodGlycemic.giBand}
                      isEstimated={foodGlycemic.isEstimated}
                      showBandLabel
                      size="sm"
                    />
                    <GlycemicPill
                      kind="gl"
                      value={foodGlycemic.gl}
                      band={foodGlycemic.glBand}
                      isEstimated={foodGlycemic.isEstimated}
                      showBandLabel
                      size="sm"
                    />
                  </View>
                ) : null}
                <Text variant="caption" color="textMuted" tabular>
                  Per 100g: {formatKcal(food.per100g.kcal)} kcal · P {formatGrams(food.per100g.protein)}g · F{" "}
                  {formatGrams(food.per100g.fat)}g · C {formatGrams(food.per100g.carbs)}g
                  {per100gExtendedSummary !== null ? ` · ${per100gExtendedSummary}` : ""}
                  {showGlycemicIndex && food.glycemicIndex !== undefined
                    ? ` · GI ${Math.round(food.glycemicIndex)}`
                    : ""}
                </Text>
              </View>
            ) : null}
            {!collapsePortionHero && compactHealth !== null ? (
              <CompactHealthStrip chips={compactHealth.chips} onPressHealth={() => setPortionTab("health")} />
            ) : null}
          </Card>

          {foodHealth !== null ? (
            <HealthSegmentedTabs
              primaryLabel="Portion"
              activeTab={currentPortionTab}
              onSelectTab={(tab) => {
                if (tab !== currentPortionTab) {
                  clearPortionBlurTimer();
                  setPortionInputFocused(false);
                }
                setPortionTab(tab);
              }}
              attentionCount={compactHealth?.attentionCount ?? 0}
              hasDanger={hasDangerChip}
            />
          ) : null}
        </View>

        <ScrollView
          key={currentPortionTab}
          style={st.portionScroll}
          contentContainerStyle={st.portionContent}
          keyboardShouldPersistTaps="handled"
        >
          {currentPortionTab === "health" && foodHealth !== null ? (
            <HealthInsightsSection
              summary={foodHealth}
              hideHeader
              singleItem
              {...(plate.length === 0
                ? {
                    onOpenSettings: () => {
                      closeAddFoodModal();
                      router.push("/settings/health-profiles");
                    },
                  }
                : {})}
            />
          ) : (
            <>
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
                          setSelectedFood(
                            {
                              food,
                              servingId: opt.id,
                              amountText: opt.id === "g" ? "100" : "1",
                              source,
                            },
                            { preserveStack: true },
                          )
                        }
                        style={[st.presetChip, active ? st.presetChipActive : null]}
                      >
                        <Text variant="smallStrong" color={active ? "primary" : "textBody"}>
                          {formatServingChipLabel(opt)}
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
                  onChangeText={(next) =>
                    setSelectedFood({ food, servingId: serving.id, amountText: next, source }, { preserveStack: true })
                  }
                  onFocus={() => {
                    clearPortionBlurTimer();
                    setPortionInputFocused(true);
                  }}
                  onBlur={() => {
                    clearPortionBlurTimer();
                    portionBlurTimerRef.current = setTimeout(() => {
                      portionBlurTimerRef.current = null;
                      setPortionInputFocused(false);
                    }, 160);
                  }}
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
                        onPress={() =>
                          setSelectedFood(
                            { food, servingId: serving.id, amountText: String(val), source },
                            { preserveStack: true },
                          )
                        }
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

              <View style={st.locationCard}>
                <Tappable
                  label={
                    logPlaceEnabled
                      ? `Log place: ${locationSubtitle}. Tap to choose or change place`
                      : "Not logging place for this item"
                  }
                  disabled={!logPlaceEnabled}
                  onPress={() => setPlacePickerOpen(true)}
                  style={st.locationRowMain}
                >
                  <Icon name="location" size={18} color={logPlaceEnabled ? "primary" : "textSubtle"} />
                  <View style={st.locationTextCol}>
                    <Text variant="smallStrong" color={logPlaceEnabled ? "text" : "textMuted"}>
                      Log place
                    </Text>
                    <Text
                      variant="caption"
                      color={logPlaceEnabled ? (effectiveLocation ? "primary" : "textMuted") : "textSubtle"}
                      numberOfLines={1}
                    >
                      {locationSubtitle}
                    </Text>
                  </View>
                  {logPlaceEnabled ? (
                    locationLoading ? (
                      <ActivityIndicator size="small" color={c.primary} />
                    ) : (
                      <Icon name="chevronRight" size={16} color="textSubtle" />
                    )
                  ) : null}
                </Tappable>
                <Switch
                  value={logPlaceEnabled}
                  onValueChange={(next) => void handleToggleLogPlace(next)}
                  trackColor={{ false: c.borderStrong, true: c.primary }}
                  thumbColor={c.surface}
                  accessibilityLabel="Log place for this item"
                />
              </View>

              {!collapsePortionHero && selectedFoodPairings !== null ? (
                <View style={st.pairingSections}>
                  <FoodPairingGrid
                    title="Often logged with"
                    subtitle="Your history"
                    suggestions={displayedDetailOftenWith}
                    stagedCountsByFoodId={stagedCountsByFoodId}
                    onQuickAdd={(s) => {
                      setDetailPairingPins((prev) => ({
                        ...prev,
                        oftenWith: pinPairingSuggestion(prev.oftenWith, s, displayedDetailOftenWith),
                      }));
                      stageFoodItem(s.food, s.servingId, s.amount, "search", { focusSearch: false });
                    }}
                    onInspectFood={inspectPairingFood}
                  />
                  <FoodPairingGrid
                    title="Boost Nutri-Score"
                    subtitle="Pairs nicely"
                    suggestions={displayedDetailBoosters}
                    stagedCountsByFoodId={stagedCountsByFoodId}
                    onQuickAdd={(s) => {
                      setDetailPairingPins((prev) => ({
                        ...prev,
                        nutriBoosters: pinPairingSuggestion(prev.nutriBoosters, s, displayedDetailBoosters),
                      }));
                      stageFoodItem(s.food, s.servingId, s.amount, "search", { focusSearch: false });
                    }}
                    onInspectFood={inspectPairingFood}
                  />
                </View>
              ) : null}
            </>
          )}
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
  const customGiParsed = showGlycemicIndex
    ? parseOptionalGlycemicIndex(customGlycemicIndex)
    : { value: undefined, valid: true };
  const canCreateCustom = Boolean(customName.trim() && customKcal.trim() && customGiParsed.valid);
  const filledExtendedCount = [
    customFiber,
    customSugars,
    customSaturatedFat,
    customSalt,
    ...(showGlycemicIndex ? [customGlycemicIndex] : []),
    ...(showAlcohol ? [customAlcohol] : []),
  ].filter((v) => v.trim().length > 0).length;
  const isEnteringFood = mode === "search" && (keyboardOpen || searchFocused || trimmedQuery.length > 0);
  const showRecipesAboveRecents = recipesOnly || trimmedQuery.length > 0;
  const recipesSection =
    matchingRecipes.length > 0 ? (
      <>
        <View style={st.sectionHeader}>
          <Text variant="smallStrong" color="primary">
            {trimmedQuery ? `RECIPES (${matchingRecipes.length})` : `MY RECIPES (${matchingRecipes.length})`}
          </Text>
          <Badge label="Recipe" tone="primary" />
        </View>
        {(recipesOnly || trimmedQuery ? matchingRecipes : matchingRecipes.slice(0, 4)).map((recipe) => {
          const nut = computeRecipeNutrition(recipe);
          return (
            <View key={`recipe-${recipe.id}`} style={st.foodRow}>
              <Tappable
                label={`Log recipe ${recipe.name}, ${nut.perServingMacros.kcal} calories per ${nut.servingLabel}`}
                onPress={() => setLoggingRecipe(recipe)}
                style={st.foodMain}
              >
                <View style={st.foodTitleRow}>
                  <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
                    {recipe.name}
                  </Text>
                  <Badge label="Recipe" tone="primary" />
                  {recipe.kind === "bakers" ? <Badge label="Baker's" tone="warning" /> : null}
                </View>
                <Text variant="small" color="textMuted" numberOfLines={1} tabular>
                  1 {nut.servingLabel} ({formatGrams(nut.gramsPerServing)} g) · {formatKcal(nut.perServingMacros.kcal)}{" "}
                  kcal
                </Text>
                <Text variant="caption" color="textSubtle" tabular>
                  P {formatGrams(nut.perServingMacros.protein)}g · F {formatGrams(nut.perServingMacros.fat)}g · C{" "}
                  {formatGrams(nut.perServingMacros.carbs)}g
                  <InlineAlcoholReadout alcohol={nut.perServingMacros.alcohol} showAlcohol={showAlcohol} />
                </Text>
              </Tappable>
              <Tappable
                label={`Open log sheet for ${recipe.name}`}
                onPress={() => setLoggingRecipe(recipe)}
                style={st.quickAddBtn}
              >
                <Icon name="plus" size={18} color="primary" />
              </Tappable>
            </View>
          );
        })}
      </>
    ) : recipesOnly ? (
      <Card tone="muted" style={{ gap: 4 }}>
        <Text variant="smallStrong">No matching recipes</Text>
        <Text variant="small" color="textMuted">
          No saved recipes matched &ldquo;{trimmedQuery}&rdquo;.
        </Text>
      </Card>
    ) : null;

  return (
    <Sheet
      visible
      variant="full"
      onClose={closeAddFoodModal}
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

      {mode === "search" ? (
        <ScrollView
          ref={resultsScrollRef}
          testID="diana-search-results"
          style={{ flex: 1, minHeight: 0 }}
          contentContainerStyle={st.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {recipes.length > 0 ? (
            <View style={st.chipRow}>
              <Tappable
                label="Show all foods and recipes"
                selected={!recipesOnly}
                onPress={() => setRecipesOnly(false)}
                style={[st.presetChip, !recipesOnly ? st.presetChipActive : null]}
              >
                <Text variant="smallStrong" color={!recipesOnly ? "primary" : "textBody"}>
                  All
                </Text>
              </Tappable>
              <Tappable
                label={`Filter to recipes (${recipes.length})`}
                selected={recipesOnly}
                onPress={() => setRecipesOnly((v) => !v)}
                style={[st.presetChip, recipesOnly ? st.presetChipActive : null]}
              >
                <Text variant="smallStrong" color={recipesOnly ? "primary" : "textBody"} tabular>
                  Recipes ({recipes.length})
                </Text>
              </Tappable>
            </View>
          ) : null}

          {showRecipesAboveRecents ? recipesSection : null}

          {!recipesOnly ? (
            <>
              {Platform.OS !== "web" && !trimmedQuery ? (
                <Tappable label="Snap Food Photo with AI" onPress={() => setAiPhotoOpen(true)} style={st.aiPhotoBanner}>
                  <Icon name="sparkle" size={22} color="primary" />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="bodyStrong" color="primary">
                      Snap Food Photo
                    </Text>
                    <Text variant="caption" color="textMuted" numberOfLines={1}>
                      {authSession.sessionToken
                        ? "Estimate calories & macros from a plate photo"
                        : `Sign in for ${AI_DEFAULT_INITIAL_FREE_CREDITS} free AI credits`}
                    </Text>
                  </View>
                  <Badge
                    label={
                      authSession.sessionToken
                        ? aiCredits !== null
                          ? `${aiCredits} credits`
                          : "AI"
                        : `${AI_DEFAULT_INITIAL_FREE_CREDITS} free`
                    }
                    tone={aiCredits === 0 ? "warning" : "primary"}
                  />
                </Tappable>
              ) : null}

              {looksLikeBarcode ? (
                <Card tone="brand" style={{ gap: space.sm }}>
                  <Text variant="smallStrong" color="primary">
                    EAN Barcode detected ({trimmedQuery})
                  </Text>
                  <Button
                    title="Lookup in Food Database"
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
                            <InlineAlcoholReadout alcohol={bundle.totals.alcohol} showAlcohol={showAlcohol} />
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
                      {trimmedQuery
                        ? `RECENT & HISTORY (${matchingRecents.length})`
                        : `RECENTLY ENTERED (${matchingRecents.length})`}
                    </Text>
                    <Text variant="caption" color="textMuted">
                      Tap + to add to meal
                    </Text>
                  </View>
                  {matchingRecents.map((recent) => {
                    const badgePrefix = recent.origin === "history" ? "History" : "Recent";
                    return (
                      <FoodListRow
                        key={`recent-${recent.food.id}`}
                        food={recent.food}
                        servingId={recent.lastServingId}
                        amount={recent.lastAmount}
                        recentBadge={recent.useCount > 1 ? `${badgePrefix} · ${recent.useCount}×` : badgePrefix}
                        stagedCount={stagedCountsByFoodId.get(recent.food.id) ?? 0}
                        showAlcohol={showAlcohol}
                        onSelect={() =>
                          setSelectedFood({
                            food: recent.food,
                            servingId: recent.lastServingId,
                            amountText: String(recent.lastAmount),
                            source: "recents",
                          })
                        }
                        onQuickStage={() =>
                          stageFoodItem(recent.food, recent.lastServingId, recent.lastAmount, "recents")
                        }
                      />
                    );
                  })}
                </>
              ) : !trimmedQuery ? (
                <Card tone="muted" style={{ gap: 4 }}>
                  <Text variant="smallStrong">Recently entered foods appear here first</Text>
                  <Text variant="small" color="textMuted">
                    Tap + on multiple foods below to build a meal, then tap Log Meal at the bottom.
                  </Text>
                </Card>
              ) : null}

              {!showRecipesAboveRecents ? recipesSection : null}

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
                      showAlcohol={showAlcohol}
                      onSelect={() =>
                        setSelectedFood({
                          food,
                          servingId: food.defaultServingId,
                          amountText: String(food.defaultAmount),
                          source: "search",
                        })
                      }
                      onQuickStage={() => stageFoodItem(food, undefined, undefined, "search")}
                    />
                  ))}
                </>
              ) : null}

              {trimmedQuery.length >= 2 && canQueryCatalog ? (
                <>
                  <View style={st.sectionHeader}>
                    <Text variant="smallStrong" color="textMuted">
                      {fatSecretOnlineFoodDbEnabled && onlineSourcesLabel
                        ? `ONLINE DATABASES (${onlineSourcesLabel.toUpperCase()})`
                        : onlineFoodDbEnabled && usOnlineFoodDbEnabled
                          ? "OPEN FOOD FACTS (PL & US)"
                          : onlineFoodDbEnabled
                            ? "OPEN FOOD FACTS (PL)"
                            : usOnlineFoodDbEnabled
                              ? "OPEN FOOD FACTS (US)"
                              : "LOCAL FOOD DATABASE"}
                    </Text>
                    {remoteLoading ? (
                      <ActivityIndicator size="small" color={c.primary} />
                    ) : (
                      <Badge label={onlineSourcesLabel ? `SQLite / ${onlineSourcesLabel}` : "SQLite DB"} tone="carbs" />
                    )}
                  </View>
                  {remoteStatus === "degraded" && !remoteLoading ? (
                    <Text variant="small" color="textMuted">
                      Some online results couldn&apos;t be loaded — showing available results.
                    </Text>
                  ) : null}
                  {!remoteLoading && remoteStatus === "ok" && remoteItems.length === 0 ? (
                    <Text variant="small" color="textMuted">
                      No additional branded products found for &ldquo;{trimmedQuery}&rdquo;.
                    </Text>
                  ) : null}
                  {remoteItems.map((food) => (
                    <FoodListRow
                      key={food.id}
                      food={food}
                      stagedCount={stagedCountsByFoodId.get(food.id) ?? 0}
                      showAlcohol={showAlcohol}
                      onSelect={() =>
                        setSelectedFood({
                          food,
                          servingId: food.defaultServingId,
                          amountText: String(food.defaultAmount),
                          source: "search",
                        })
                      }
                      onQuickStage={() => stageFoodItem(food, undefined, undefined, "search")}
                    />
                  ))}
                </>
              ) : null}
              {remoteItems.some((food) => food.source === "fatsecret") ||
              matchingRecents.some((recent) => recent.food.source === "fatsecret") ? (
                <Text variant="caption" color="textSubtle">
                  Powered by FatSecret
                </Text>
              ) : null}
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
                {ocrNotice.extendedSummary ? (
                  <Text variant="caption" color="textMuted" tabular>
                    Also parsed per 100 g: {ocrNotice.extendedSummary}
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
            <View style={{ gap: space.sm }}>
              <Tappable
                label={moreNutrientsOpen ? "Hide optional nutrients" : "Show optional nutrients"}
                onPress={() => setMoreNutrientsOpen((v) => !v)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: space.md,
                  paddingVertical: space.sm,
                  borderRadius: radius.md,
                  backgroundColor: c.surfaceMuted,
                  borderWidth: 1,
                  borderColor: c.border,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                  <Text variant="smallStrong" color="text">
                    More nutrients (optional)
                  </Text>
                  {filledExtendedCount > 0 ? <Badge label={`${filledExtendedCount} set`} tone="primary" /> : null}
                </View>
                <Icon name={moreNutrientsOpen ? "minus" : "plus"} size={16} color="textMuted" />
              </Tappable>
              {moreNutrientsOpen ? (
                <View style={{ gap: space.sm }}>
                  <View style={{ flexDirection: "row", gap: space.sm }}>
                    <TextField
                      label="Fiber (g) /100g"
                      value={customFiber}
                      onChangeText={setCustomFiber}
                      placeholder="—"
                      keyboardType="decimal-pad"
                      style={{ flex: 1 }}
                    />
                    <TextField
                      label="Sugars (g) /100g"
                      value={customSugars}
                      onChangeText={setCustomSugars}
                      placeholder="—"
                      keyboardType="decimal-pad"
                      style={{ flex: 1 }}
                    />
                  </View>
                  <View style={{ flexDirection: "row", gap: space.sm }}>
                    <TextField
                      label="Sat. fat (g) /100g"
                      value={customSaturatedFat}
                      onChangeText={setCustomSaturatedFat}
                      placeholder="—"
                      keyboardType="decimal-pad"
                      style={{ flex: 1 }}
                    />
                    <TextField
                      label="Salt (g) /100g"
                      value={customSalt}
                      onChangeText={setCustomSalt}
                      placeholder="—"
                      keyboardType="decimal-pad"
                      style={{ flex: 1 }}
                    />
                  </View>
                  {showGlycemicIndex ? (
                    <View style={{ gap: 4 }}>
                      <TextField
                        label="GI (0–100)"
                        value={customGlycemicIndex}
                        onChangeText={setCustomGlycemicIndex}
                        placeholder="—"
                        keyboardType="numeric"
                      />
                      {!customGiParsed.valid ? (
                        <Text variant="caption" color="danger">
                          Enter a value between 0 and 100, or leave blank.
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                  {showAlcohol ? (
                    <TextField
                      label="Alcohol (g) /100g"
                      value={customAlcohol}
                      onChangeText={setCustomAlcohol}
                      placeholder="—"
                      keyboardType="decimal-pad"
                    />
                  ) : null}
                </View>
              ) : null}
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
              onPress={() => setPlateExpanded(!plateExpanded)}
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
                  <InlineAlcoholReadout alcohol={plateTotals.alcohol} showAlcohol={showAlcohol} />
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
                {platePairings?.currentMealNutriScore ? (
                  <View style={st.plateNutriStrip}>
                    <View style={st.plateNutriLeft}>
                      <NutriScoreBadge
                        grade={platePairings.currentMealNutriScore.grade}
                        isEstimated={platePairings.currentMealNutriScore.isEstimated}
                        size="sm"
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text variant="smallStrong" numberOfLines={1}>
                          Live Meal Nutri-Score
                        </Text>
                        <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                          {formatPlateNutriSubtitle(
                            platePairings.currentMealNutriScore.grade,
                            platePairings.nutriBoosters.length > 0,
                            plateTotals.fiber,
                          )}
                        </Text>
                      </View>
                    </View>
                  </View>
                ) : null}
                <ScrollView
                  style={st.plateExpandedScroll}
                  contentContainerStyle={st.plateExpandedContent}
                  keyboardShouldPersistTaps="handled"
                >
                  <View>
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
                  </View>
                  {platePairings !== null ? (
                    <View style={st.pairingSections}>
                      <FoodPairingGrid
                        title="Often finishes this meal"
                        subtitle="Your history"
                        suggestions={displayedPlateOftenWith}
                        stagedCountsByFoodId={stagedCountsByFoodId}
                        onQuickAdd={(s) => {
                          setPlatePairingPins((prev) => ({
                            ...prev,
                            oftenWith: pinPairingSuggestion(prev.oftenWith, s, displayedPlateOftenWith),
                          }));
                          stageFoodItem(s.food, s.servingId, s.amount, "search", { focusSearch: false });
                        }}
                        onInspectFood={inspectPairingFood}
                      />
                      <FoodPairingGrid
                        title="Push Nutri-Score higher"
                        subtitle="Graph matches"
                        suggestions={displayedPlateBoosters}
                        stagedCountsByFoodId={stagedCountsByFoodId}
                        onQuickAdd={(s) => {
                          setPlatePairingPins((prev) => ({
                            ...prev,
                            nutriBoosters: pinPairingSuggestion(prev.nutriBoosters, s, displayedPlateBoosters),
                          }));
                          stageFoodItem(s.food, s.servingId, s.amount, "search", { focusSearch: false });
                        }}
                        onInspectFood={inspectPairingFood}
                      />
                    </View>
                  ) : null}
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
                  foodLogActions.saveMeal({
                    id: generateId("saved-meal"),
                    title: mealLabel.trim() || defaultMealTitleForHour(targetHour),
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
          <>
            <DictationStatusLine
              isListening={searchDictation.isListening}
              listeningLabel="Listening… speak a food name"
              error={searchDictation.error}
            />
            <View style={st.entryRowInline}>
              <View
                style={[
                  st.prominentEntryBox,
                  searchDictation.isListening ? st.prominentEntryBoxListening : null,
                  { flex: 1 },
                ]}
              >
                <Icon name="search" size={20} color="primary" />
                <TextInput
                  ref={searchInputRef}
                  value={query}
                  onChangeText={(text) => {
                    searchDictation.handleUserEdit();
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
                  <IconButton
                    icon="close"
                    label="Clear entry"
                    size={18}
                    color="textMuted"
                    onPress={() => {
                      searchDictation.handleUserEdit();
                      setQuery("");
                    }}
                  />
                ) : null}
                {searchDictation.supported ? (
                  <DictationButton
                    isListening={searchDictation.isListening}
                    idleLabel="Dictate food search"
                    onPress={searchDictation.toggle}
                  />
                ) : null}
                {query.length === 0 && Platform.OS !== "web" ? (
                  <IconButton
                    icon="sparkle"
                    label="Snap food photo with AI"
                    variant="surface"
                    size={20}
                    color="primary"
                    onPress={() => setAiPhotoOpen(true)}
                  />
                ) : null}
                {query.length === 0 ? (
                  <IconButton
                    icon="barcode"
                    label="Scan product barcode with camera"
                    variant="surface"
                    size={20}
                    color="primary"
                    onPress={() => setScannerOpen(true)}
                  />
                ) : null}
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
          </>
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
