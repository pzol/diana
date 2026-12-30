import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import {
  aggregateMealNutriScoreInput,
  BAKERS_RECIPE_TEMPLATES,
  buildWeeklyShoppingList,
  cloneWeekPlanForCleanReuse,
  computeMealGlycemicSummary,
  computeMealNutriScore,
  computeRecipeNutrition,
  computeWeekPlanRemovalEntries,
  createEmptyWeekPlan,
  formatGrams,
  formatHour,
  formatKcal,
  formatWeekPlanDisplayTitle,
  getTargetsForDate,
  getWeekDateKeys,
  getWeekStartDateKey,
  parseDateKey,
  POLISH_FOOD_STAPLES,
  resolveWeekDayMeals,
  seedWeekPlanFromFrequentMeals,
  seedWeekPlanFromLoggedWeek,
  shiftDateKey,
  WEEKDAY_SHORT_LABELS,
  weekdayIndexFromDateKey,
  type DateKey,
  type FitToGoalScope,
  type Hour,
  type OmittedReusableSwap,
  type Recipe,
  type SavedMeal,
  type WeekPlan,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { EditRecipeSheet, type EditRecipeDraft } from "@/features/recipes/EditRecipeSheet";
import { LogRecipeSheet } from "@/features/recipes/LogRecipeSheet";
import { RecipeDetailSheet } from "@/features/recipes/RecipeDetailSheet";
import {
  duplicateRecipe,
  filterRecipes,
  formatRecipeSummaryLine,
  type RecipeKindFilter,
} from "@/features/recipes/recipeHelpers";
import { type HealthTabKey } from "@/features/shared/CompactHealthTabs";
import { toGlycemicMealItems } from "@/features/shared/glycemicHelpers";
import { GlycemicPill } from "@/features/shared/GlycemicPill";
import { evaluateMealHealthForItems, hasActiveHealthPreferences } from "@/features/shared/healthHelpers";
import { MealHealthPill } from "@/features/shared/MealHealthPill";
import { MealInsightsSheet, type MealInsightsData } from "@/features/shared/MealInsightsSheet";
import { NutriScoreBadge } from "@/features/shared/NutriScoreBadge";
import { useTimedUndo } from "@/features/shared/useTimedUndo";
import { SwipeToDeleteRow } from "@/features/timeline/SwipeToDeleteRow";
import { shareMealBundle } from "@/lib/mealShare";
import { useAuthSession } from "@/lib/auth/authStore";
import { extractFrequentMeals, type FrequentMealBundle } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { useSharedShoppingStore } from "@/store/sharedShoppingStore";
import { useShoppingListStore } from "@/store/shoppingListStore";
import { useWeekPlanStore, weekPlanActions } from "@/store/weekPlanStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  IconButton,
  Screen,
  Sheet,
  Tappable,
  Text,
  TextField,
  themedStyles,
  layout,
  radius,
  space,
} from "@/ui";
import { EditMealSheet, type EditMealDraft } from "./EditMealSheet";
import { FitToGoalSheet } from "./FitToGoalSheet";
import { MyPlansSheet } from "./MyPlansSheet";
import { NewPlanSheet, type NewPlanSource } from "./NewPlanSheet";
import { RemovePlanSheet } from "./RemovePlanSheet";
import { ShoppingListView } from "./ShoppingListView";
import { computeSnapshotToBuyCount } from "./shoppingSheetHelpers";
import { WeekPlanView, type PendingSwapRequest } from "./WeekPlanView";
import {
  applyLibraryMealToWeekPlan,
  bundleToFrequentMealSeedBundle,
  getNextFreeWeekKey,
  isExternalPlannedEntry,
  mergePendingManualReplacements,
  recipeToWeekPlanMealSnapshot,
  resolveLibraryTargetSlot,
} from "./weekPlanUiHelpers";
import {
  areAllBundlesSelected,
  countActiveAdvancedFilters,
  describeBulkRemoveAction,
  describeBulkRemoveUndoLabel,
  filterFrequentMeals,
  getSelectedBundles,
  hasAnyActiveFilter,
  parseFilterNumber,
  sortFrequentMeals,
  toggleSelectAllBundles,
  type FrequentMealFilters,
  type FrequentMealSortMode,
  type TimeOfDayFilter,
} from "./planHelpers";

const TIME_OF_DAY_OPTIONS: readonly { value: TimeOfDayFilter; label: string }[] = [
  { value: "all", label: "Any time" },
  { value: "morning", label: "Morning" },
  { value: "midday", label: "Midday" },
  { value: "afternoon", label: "Afternoon" },
  { value: "evening", label: "Evening" },
];

const RECIPE_FILTER_OPTIONS: readonly { value: RecipeKindFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "standard", label: "Standard" },
  { value: "bakers", label: "Pizza & Bread" },
];

const BAKERS_TEMPLATE_LABELS: readonly string[] = [
  "Neapolitan Poolish",
  "Neapolitan Direct",
  "Biga Roman Pan",
  "Sourdough Country",
];

type TopPlanTab = "week" | "shopping" | "library";
type LibraryTab = "meals" | "recipes";

const useSt = themedStyles((c) => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xs,
    gap: space.sm,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: 96,
    gap: space.md,
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.successBg,
    borderWidth: 1,
    borderColor: c.success,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    marginTop: space.xs,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  filterCard: {
    gap: space.sm,
  },
  filterSection: {
    gap: space.xs,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chip: {
    paddingHorizontal: space.sm,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  chipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  filterInputRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  filterInputCol: {
    flex: 1,
    minWidth: 0,
  },
  filterFooter: {
    flexDirection: "row",
    justifyContent: "flex-end",
  },
  segmented: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: radius.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: space.sm,
  },
  segmentBtnActive: {
    backgroundColor: c.surface,
  },
  mealCard: {
    gap: space.sm,
  },
  mealCardSelected: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  mealTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  mealTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
  },
  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  perMealActions: {
    flexDirection: "row",
    gap: space.xs,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  selectionBar: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    bottom: space.md,
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.primary,
    borderRadius: radius.lg,
    padding: space.sm,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  selectionLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    flexShrink: 1,
  },
  selectAllBtn: {
    minWidth: layout.touch,
    paddingHorizontal: space.sm,
  },
  selectionCount: {
    flexShrink: 1,
  },
  selectionActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    marginLeft: "auto",
  },
  undoBar: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    bottom: space.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.borderStrong,
  },
  tabWrap: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xs,
  },
  recipePickerBody: {
    padding: space.lg,
    gap: space.md,
  },
  recipeOptionCard: {
    gap: space.xs,
  },
  recipeCardFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  emptyCtaCol: {
    gap: space.sm,
    marginTop: space.xs,
  },
  dayPickerContent: {
    padding: space.lg,
    gap: space.sm,
    paddingBottom: space.xxxl,
  },
  dayPickerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    minHeight: layout.touch + 14,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  occupiedSheetContent: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xl,
  },
}));

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

type UndoMealAction = {
  savedMeals: SavedMeal[];
  hiddenSignatures: string[];
  label: string;
};

type LibraryAddTarget = {
  bundle: FrequentMealBundle;
};

type OccupiedSlotChoice = {
  target: LibraryAddTarget;
  dateKey: DateKey;
  dayLabel: string;
  slotLabel: string;
  existingSummary: string;
  isEaten: boolean;
};

type RemovePlanTarget = {
  weekKey: DateKey;
  planTitle: string;
  uneatenCount: number;
  eatenCount: number;
};

type PlanUndoSnackbar = {
  label: string;
  expectedMutationVersion: number;
  onUndo: () => void;
};

function recipeToLibraryBundle(recipe: Recipe, todayKey: DateKey): FrequentMealBundle {
  const snapshot = recipeToWeekPlanMealSnapshot(recipe, 1);
  return {
    id: `recipe:${recipe.id}`,
    signature: `recipe:${recipe.id}`,
    title: recipe.name,
    typicalHour: 13 as Hour,
    timesLogged: 0,
    lastLoggedDate: todayKey,
    saved: true,
    items: snapshot.items.map((item) => ({
      foodId: item.foodId,
      name: item.name,
      ...(item.brand !== undefined ? { brand: item.brand } : {}),
      source: item.source,
      servingId: item.servingId,
      servingLabel: item.servingLabel,
      servingGrams: item.servingGrams,
      amount: item.amount,
      totalGrams: item.totalGrams,
      kcal: item.kcal,
      protein: item.protein,
      fat: item.fat,
      carbs: item.carbs,
      ...(item.fiber !== undefined ? { fiber: item.fiber } : {}),
      ...(item.sugars !== undefined ? { sugars: item.sugars } : {}),
      ...(item.saturatedFat !== undefined ? { saturatedFat: item.saturatedFat } : {}),
      ...(item.salt !== undefined ? { salt: item.salt } : {}),
      ...(item.alcohol !== undefined ? { alcohol: item.alcohol } : {}),
      ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
      ...(item.novaGroup !== undefined ? { novaGroup: item.novaGroup } : {}),
      ...(item.allergens !== undefined ? { allergens: [...item.allergens] } : {}),
      ...(item.traces !== undefined ? { traces: [...item.traces] } : {}),
      ...(item.dietaryTags !== undefined ? { dietaryTags: [...item.dietaryTags] } : {}),
      ...(item.ingredientMetadataSource !== undefined
        ? { ingredientMetadataSource: item.ingredientMetadataSource }
        : {}),
      ...(item.aiRecognized !== undefined ? { aiRecognized: item.aiRecognized } : {}),
    })),
    totals: {
      kcal: snapshot.baseKcal,
      protein: snapshot.baseProtein,
      fat: snapshot.baseFat,
      carbs: snapshot.baseCarbs,
    },
  };
}

function formatUpcomingDayLabel(dateKey: DateKey, todayKey: DateKey): string {
  const d = parseDateKey(dateKey);
  const wd = WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(dateKey)];
  const month = SHORT_MONTHS[d.getMonth()] ?? "";
  const datePart = `${wd} ${d.getDate()} ${month}`;
  if (dateKey === todayKey) return `Today · ${datePart}`;
  if (dateKey === shiftDateKey(todayKey, 1)) return `Tomorrow · ${datePart}`;
  return datePart;
}

export function PlanScreen() {
  const st = useSt();
  const isFocused = useIsFocused();
  const { state, todayDate: todayKey, selectedDate } = useFoodLog();
  const { entries, savedMeals, hiddenMealSignatures, recipes } = state;
  const tomorrowKey = shiftDateKey(todayKey, 1);
  const yesterdayKey = shiftDateKey(todayKey, -1);

  const [topTab, setTopTab] = useState<TopPlanTab>("week");
  const [libraryTab, setLibraryTab] = useState<LibraryTab>("meals");

  const currentWeekKey = useMemo(() => getWeekStartDateKey(todayKey), [todayKey]);
  const lastWeekKey = useMemo(() => shiftDateKey(currentWeekKey, -7), [currentWeekKey]);
  const [activeWeekKey, setActiveWeekKey] = useState<DateKey>(currentWeekKey);

  const authSession = useAuthSession();
  const weekPlanSnap = useWeekPlanStore();
  const hasAnyPlansOrDrafts =
    Object.keys(weekPlanSnap.plans).length > 0 ||
    Object.keys(weekPlanSnap.drafts).length > 0 ||
    weekPlanSnap.deletedPlans.length > 0;
  const isBrandNewUser = !hasAnyPlansOrDrafts && savedMeals.length === 0 && recipes.length === 0;
  const effectiveTopTab: TopPlanTab = isBrandNewUser ? "week" : topTab;

  const shoppingSnap = useShoppingListStore();
  const sharedShoppingSnap = useSharedShoppingStore();
  const activeWeekPlanForShopping = weekPlanSnap.drafts[activeWeekKey] ?? weekPlanSnap.plans[activeWeekKey] ?? null;
  const shoppingRecord = shoppingSnap.listsByWeek[activeWeekKey] ?? null;
  const recentFoods = useMemo(() => state.recents.map((r) => r.food), [state.recents]);
  const onlineSourcesEnabled =
    state.onlineFoodDbEnabled || state.usOnlineFoodDbEnabled || state.fatSecretOnlineFoodDbEnabled;
  const foodCategoriesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const staple of POLISH_FOOD_STAPLES) {
      if (staple.category) map[staple.id] = staple.category;
    }
    for (const recent of state.recents) {
      if (recent.food.category) map[recent.food.id] = recent.food.category;
    }
    for (const food of state.customFoods) {
      if (food.category) map[food.id] = food.category;
    }
    return map;
  }, [state.recents, state.customFoods]);
  const shoppingView = useMemo(
    () =>
      buildWeeklyShoppingList({
        plan: activeWeekPlanForShopping,
        entries,
        todayDateKey: todayKey,
        record: shoppingRecord,
        aisleOverrides: shoppingSnap.aisleOverridesByKey,
        weekKey: activeWeekKey,
        foodCategoriesById,
      }),
    [
      activeWeekPlanForShopping,
      entries,
      todayKey,
      shoppingRecord,
      shoppingSnap.aisleOverridesByKey,
      activeWeekKey,
      foodCategoriesById,
    ],
  );
  const shoppingToBuyCount = useMemo(() => {
    const selectedOwnerId = sharedShoppingSnap.selectedListOwnerId;
    const currentOwnerId = authSession.user?.ownerId ?? null;
    if (selectedOwnerId && selectedOwnerId !== currentOwnerId && authSession.sessionToken) {
      const env = sharedShoppingSnap.cachedListsByOwner[selectedOwnerId];
      if (env?.snapshot) {
        return computeSnapshotToBuyCount(env.snapshot);
      }
      return 0;
    }
    return shoppingView.summary.toBuyCount;
  }, [
    sharedShoppingSnap.selectedListOwnerId,
    sharedShoppingSnap.cachedListsByOwner,
    authSession.user?.ownerId,
    authSession.sessionToken,
    shoppingView.summary.toBuyCount,
  ]);

  const [myPlansSheetOpen, setMyPlansSheetOpen] = useState(false);
  const [newPlanSheetOpen, setNewPlanSheetOpen] = useState(false);
  const [removePlanTarget, setRemovePlanTarget] = useState<RemovePlanTarget | null>(null);
  const [omittedSwapsByWeek, setOmittedSwapsByWeek] = useState<Record<DateKey, OmittedReusableSwap[]>>({});
  const [planUndoSnackbar, setPlanUndoSnackbar] = useState<PlanUndoSnackbar | null>(null);
  const [libraryAddTarget, setLibraryAddTarget] = useState<LibraryAddTarget | null>(null);
  const [occupiedSlotChoice, setOccupiedSlotChoice] = useState<OccupiedSlotChoice | null>(null);
  const [fitSheetState, setFitSheetState] = useState<{ plan: WeekPlan; scope: FitToGoalScope } | null>(null);
  const [pendingSwapRequest, setPendingSwapRequest] = useState<PendingSwapRequest | null>(null);
  const [replacementPreview, setReplacementPreview] = useState<{ weekKey: DateKey; createdAt: string } | null>(null);

  useEffect(() => {
    if (!replacementPreview) return;
    if (activeWeekKey !== replacementPreview.weekKey || topTab !== "week") {
      const preview = replacementPreview;
      const currentDraft = weekPlanActions.getSnapshot().drafts[preview.weekKey];
      const discardPromise =
        currentDraft && currentDraft.createdAt === preview.createdAt
          ? weekPlanActions.discardDraft(preview.weekKey)
          : Promise.resolve();
      void discardPromise.then(() => {
        setReplacementPreview((curr) =>
          curr?.weekKey === preview.weekKey && curr.createdAt === preview.createdAt ? null : curr,
        );
      });
    }
  }, [replacementPreview, activeWeekKey, topTab]);

  const clearOmittedSwapsForWeek = useCallback((wk: DateKey) => {
    setOmittedSwapsByWeek((prev) => {
      if (!(wk in prev)) return prev;
      const next = { ...prev };
      delete next[wk];
      return next;
    });
  }, []);

  const visiblePlanUndoSnackbar =
    planUndoSnackbar !== null && weekPlanSnap.mutationVersion === planUndoSnackbar.expectedMutationVersion
      ? planUndoSnackbar
      : null;

  // Auto-dismiss plan Undo snackbar after 10 seconds.
  useEffect(() => {
    if (!visiblePlanUndoSnackbar) return;
    const timer = setTimeout(() => {
      setPlanUndoSnackbar(null);
    }, 10_000);
    return () => clearTimeout(timer);
  }, [visiblePlanUndoSnackbar]);

  const upcomingFourteenDays = useMemo<DateKey[]>(
    () => Array.from({ length: 14 }, (_, i) => shiftDateKey(todayKey, i)),
    [todayKey],
  );

  const persistWeekPlanChange = useCallback(
    (
      nextPlan: WeekPlan,
      targetIsDraft: boolean,
      options?: {
        archiveExistingDraft?: boolean;
        replaceManualPlannedFor?: readonly { date: DateKey; hour: Hour; slotId?: string }[];
      },
    ) => {
      weekPlanActions.clearUndo();
      if (targetIsDraft) {
        const mergedPending = mergePendingManualReplacements(
          nextPlan.pendingManualReplacements,
          options?.replaceManualPlannedFor,
        );
        const planToSave: WeekPlan =
          mergedPending !== undefined ? { ...nextPlan, pendingManualReplacements: mergedPending } : nextPlan;
        void weekPlanActions.saveDraft(
          planToSave,
          options?.archiveExistingDraft !== undefined
            ? { archiveExistingDraft: options.archiveExistingDraft }
            : undefined,
        );
      } else {
        foodLogActions.applyWeekPlan(
          nextPlan,
          todayKey,
          options?.replaceManualPlannedFor && options.replaceManualPlannedFor.length > 0
            ? { replaceManualPlannedFor: options.replaceManualPlannedFor }
            : undefined,
        );
        void weekPlanActions.updateLivePlan(nextPlan);
      }
    },
    [todayKey],
  );

  const clearPendingSwapRequest = useCallback(() => {
    setPendingSwapRequest(null);
  }, []);

  const lastWeekLoggedEntries = useMemo(() => {
    const lastWeekDateSet = new Set<DateKey>(getWeekDateKeys(lastWeekKey));
    return entries.filter((e) => e.status !== "planned" && lastWeekDateSet.has(e.date));
  }, [entries, lastWeekKey]);

  const fitSheetKcalContext = useMemo(() => {
    const eatenKcalByDate: Record<DateKey, number> = {};
    const manualPlannedKcalByDate: Record<DateKey, number> = {};
    if (!fitSheetState) return { eatenKcalByDate, manualPlannedKcalByDate };
    const weekSet = new Set<DateKey>(getWeekDateKeys(fitSheetState.plan.weekKey));
    for (const entry of entries) {
      if (!weekSet.has(entry.date)) continue;
      if (entry.status !== "planned") {
        eatenKcalByDate[entry.date] = (eatenKcalByDate[entry.date] ?? 0) + entry.kcal;
      } else if (isExternalPlannedEntry(entry, fitSheetState.plan)) {
        manualPlannedKcalByDate[entry.date] = (manualPlannedKcalByDate[entry.date] ?? 0) + entry.kcal;
      }
    }
    return { eatenKcalByDate, manualPlannedKcalByDate };
  }, [fitSheetState, entries]);
  const [recipeQuery, setRecipeQuery] = useState("");
  const [recipeKindFilter, setRecipeKindFilter] = useState<RecipeKindFilter>("all");
  const [newRecipePickerOpen, setNewRecipePickerOpen] = useState(false);
  const [detailRecipeId, setDetailRecipeId] = useState<string | null>(null);
  const [editRecipeDraft, setEditRecipeDraft] = useState<EditRecipeDraft | null>(null);
  const [logRecipeTarget, setLogRecipeTarget] = useState<Recipe | null>(null);

  const visibleRecipes = useMemo(
    () => filterRecipes(recipes, { kindFilter: recipeKindFilter, query: recipeQuery }),
    [recipes, recipeKindFilter, recipeQuery],
  );

  const activeDetailRecipe = useMemo(
    () => (detailRecipeId ? (recipes.find((r) => r.id === detailRecipeId) ?? null) : null),
    [detailRecipeId, recipes],
  );

  const [sortMode, setSortMode] = useState<FrequentMealSortMode>("hour-frequency");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [queryText, setQueryText] = useState("");
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDayFilter>("all");
  const [minKcalText, setMinKcalText] = useState("");
  const [maxKcalText, setMaxKcalText] = useState("");
  const [minProteinText, setMinProteinText] = useState("");
  const [maxFatText, setMaxFatText] = useState("");
  const [maxCarbsText, setMaxCarbsText] = useState("");

  const filters = useMemo<FrequentMealFilters>(
    () => ({
      query: queryText,
      timeOfDay,
      minKcal: parseFilterNumber(minKcalText),
      maxKcal: parseFilterNumber(maxKcalText),
      minProtein: parseFilterNumber(minProteinText),
      maxFat: parseFilterNumber(maxFatText),
      maxCarbs: parseFilterNumber(maxCarbsText),
    }),
    [queryText, timeOfDay, minKcalText, maxKcalText, minProteinText, maxFatText, maxCarbsText],
  );
  const activeAdvancedCount = useMemo(() => countActiveAdvancedFilters(filters), [filters]);
  const filtersActive = useMemo(() => hasAnyActiveFilter(filters), [filters]);

  const frequentMeals = useMemo(
    () => extractFrequentMeals({ entries, savedMeals, hiddenMealSignatures }, 15),
    [entries, savedMeals, hiddenMealSignatures],
  );
  const visibleMeals = useMemo(
    () => sortFrequentMeals(filterFrequentMeals(frequentMeals, filters), sortMode),
    [frequentMeals, filters, sortMode],
  );

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [sharingBundleId, setSharingBundleId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; openDate: DateKey } | null>(null);
  const [editDraft, setEditDraft] = useState<EditMealDraft | null>(null);
  const [mealInsightsSheet, setMealInsightsSheet] = useState<MealInsightsData | null>(null);
  const { undoItem: undoAction, scheduleUndo, clearUndo } = useTimedUndo<UndoMealAction>();

  const selectedBundles = useMemo(() => getSelectedBundles(visibleMeals, selectedIds), [visibleMeals, selectedIds]);
  const allSelected = useMemo(() => areAllBundlesSelected(visibleMeals, selectedIds), [visibleMeals, selectedIds]);
  const bulkAction = useMemo(() => describeBulkRemoveAction(selectedBundles), [selectedBundles]);

  const clearAllFilters = () => {
    setQueryText("");
    setTimeOfDay("all");
    setMinKcalText("");
    setMaxKcalText("");
    setMinProteinText("");
    setMaxFatText("");
    setMaxCarbsText("");
  };

  const exitSelection = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds((prev) => toggleSelectAllBundles(visibleMeals, prev));
  };

  const removeBundlesWithUndo = (bundles: readonly FrequentMealBundle[]) => {
    if (bundles.length === 0) return;
    const savedMeals: SavedMeal[] = [];
    const savedMealIds: string[] = [];
    const hiddenSignatures: string[] = [];

    for (const bundle of bundles) {
      if (bundle.saved && bundle.savedMealId) {
        savedMealIds.push(bundle.savedMealId);
        const existing = state.savedMeals.find((m) => m.id === bundle.savedMealId);
        if (existing) savedMeals.push(existing);
      } else {
        hiddenSignatures.push(bundle.signature);
      }
    }

    foodLogActions.removeFrequentMeals({ savedMealIds, hiddenSignatures });
    scheduleUndo({
      savedMeals,
      hiddenSignatures,
      label: describeBulkRemoveUndoLabel(
        savedMealIds.length,
        hiddenSignatures.length,
        bundles.length === 1 ? bundles[0]?.title : undefined,
      ),
    });
  };

  const openDayInLog = (date: DateKey) => {
    foodLogActions.setSelectedDate(date);
    router.navigate("/food-log");
  };

  const handleUseAgainPlan = (sourcePlan: WeekPlan, options?: { startWeekKey?: DateKey }) => {
    const snap = weekPlanActions.getSnapshot();
    const targetWeekKey = getNextFreeWeekKey({
      plans: snap.plans,
      drafts: snap.drafts,
      todayDateKey: todayKey,
      ...(options?.startWeekKey !== undefined ? { startWeekKey: options.startWeekKey } : {}),
    });
    const { plan: cloned, omittedSwaps } = cloneWeekPlanForCleanReuse(
      sourcePlan,
      targetWeekKey,
      new Date().toISOString(),
    );
    persistWeekPlanChange(cloned, true);
    setOmittedSwapsByWeek((prev) => ({
      ...prev,
      [targetWeekKey]: omittedSwaps,
    }));
    setActiveWeekKey(targetWeekKey);
    setTopTab("week");
    setMyPlansSheetOpen(false);
  };

  const handleIncludeOmittedSwap = (swap: OmittedReusableSwap) => {
    const snap = weekPlanActions.getSnapshot();
    const targetDraft = snap.drafts[activeWeekKey];
    if (!targetDraft) return;
    const nextPlan: WeekPlan = {
      ...targetDraft,
      updatedAt: new Date().toISOString(),
      slots: targetDraft.slots.map((slot) =>
        slot.id === swap.slotId
          ? {
              ...slot,
              overrides: {
                ...slot.overrides,
                [swap.targetDate]: {
                  kind: "replace",
                  meal: swap.meal,
                  handEdited: true,
                  preAdd: true,
                },
              },
            }
          : slot,
      ),
    };
    persistWeekPlanChange(nextPlan, true);
    setOmittedSwapsByWeek((prev) => ({
      ...prev,
      [activeWeekKey]: (prev[activeWeekKey] ?? []).filter(
        (item) =>
          !(item.slotId === swap.slotId && item.targetDate === swap.targetDate && item.meal.id === swap.meal.id),
      ),
    }));
  };

  const handleDismissOmittedSwap = (swap: OmittedReusableSwap) => {
    setOmittedSwapsByWeek((prev) => ({
      ...prev,
      [activeWeekKey]: (prev[activeWeekKey] ?? []).filter(
        (item) =>
          !(item.slotId === swap.slotId && item.targetDate === swap.targetDate && item.meal.id === swap.meal.id),
      ),
    }));
  };

  const handleRenamePlan = (weekKeyToRename: DateKey, nextTitle: string) => {
    void weekPlanActions.renamePlan(weekKeyToRename, nextTitle);
  };

  const handleRequestDeletePlan = (weekKeyToDelete: DateKey) => {
    const snap = weekPlanActions.getSnapshot();
    const targetPlan = snap.plans[weekKeyToDelete] ?? snap.drafts[weekKeyToDelete] ?? null;
    if (!targetPlan) return;
    const planTitle = formatWeekPlanDisplayTitle(targetPlan);
    const removal = computeWeekPlanRemovalEntries(entries, weekKeyToDelete);

    if (removal.uneatenMealCount > 0 || removal.uneatenPlanEntryIds.length > 0) {
      setRemovePlanTarget({
        weekKey: weekKeyToDelete,
        planTitle,
        uneatenCount: removal.uneatenMealCount,
        eatenCount: removal.eatenMealCount,
      });
      return;
    }

    const wasLive = Boolean(snap.plans[weekKeyToDelete]);
    clearOmittedSwapsForWeek(weekKeyToDelete);
    void weekPlanActions.deletePlan(weekKeyToDelete).then((deleted) => {
      if (!deleted) return;
      const expectedMutationVersion = weekPlanActions.getSnapshot().mutationVersion;
      setPlanUndoSnackbar({
        label: `Deleted "${planTitle}"`,
        expectedMutationVersion,
        onUndo: () => {
          if (weekPlanActions.getSnapshot().mutationVersion !== expectedMutationVersion) {
            setPlanUndoSnackbar(null);
            return;
          }
          void weekPlanActions.undoDeletePlan(deleted.id, wasLive);
          setPlanUndoSnackbar(null);
        },
      });
    });
  };

  const handleRemovePlanFromFoodLog = () => {
    if (!removePlanTarget) return;
    const { weekKey: wk } = removePlanTarget;
    const previousLivePlan = weekPlanActions.getSnapshot().plans[wk] ?? null;
    const { removedEntries } = foodLogActions.removeWeekPlan(wk);
    setRemovePlanTarget(null);
    setReplacementPreview((curr) => (curr?.weekKey === wk ? null : curr));
    clearOmittedSwapsForWeek(wk);
    void weekPlanActions.removePlanFromFoodLog(wk).then((demoted) => {
      if (!demoted) return;
      const expectedMutationVersion = weekPlanActions.getSnapshot().mutationVersion;
      setPlanUndoSnackbar({
        label: "Removed from Food Log",
        expectedMutationVersion,
        onUndo: () => {
          if (weekPlanActions.getSnapshot().mutationVersion !== expectedMutationVersion) {
            setPlanUndoSnackbar(null);
            return;
          }
          if (removedEntries.length > 0) {
            foodLogActions.restoreEntries(removedEntries, undefined, { skipPlanSync: true });
          }
          if (previousLivePlan) {
            void weekPlanActions.updateLivePlan(previousLivePlan);
            void weekPlanActions.discardDraft(wk);
          }
          setPlanUndoSnackbar(null);
        },
      });
    });
  };

  const handleDeletePlanToo = () => {
    if (!removePlanTarget) return;
    const { weekKey: wk, planTitle } = removePlanTarget;
    const { removedEntries } = foodLogActions.removeWeekPlan(wk);
    setRemovePlanTarget(null);
    setMyPlansSheetOpen(false);
    setReplacementPreview((curr) => (curr?.weekKey === wk ? null : curr));
    clearOmittedSwapsForWeek(wk);
    void weekPlanActions.deletePlan(wk).then((deleted) => {
      if (!deleted) return;
      const expectedMutationVersion = weekPlanActions.getSnapshot().mutationVersion;
      setPlanUndoSnackbar({
        label: `Deleted "${planTitle}"`,
        expectedMutationVersion,
        onUndo: () => {
          if (weekPlanActions.getSnapshot().mutationVersion !== expectedMutationVersion) {
            setPlanUndoSnackbar(null);
            return;
          }
          if (removedEntries.length > 0) {
            foodLogActions.restoreEntries(removedEntries, undefined, { skipPlanSync: true });
          }
          void weekPlanActions.undoDeletePlan(deleted.id, true);
          setPlanUndoSnackbar(null);
        },
      });
    });
  };

  const handleCreateNewPlanDraft = (params: {
    targetWeekKey: DateKey;
    source: NewPlanSource;
    replaceExisting: boolean;
  }) => {
    let draft: WeekPlan;
    switch (params.source) {
      case "usual-meals": {
        const seedBundles = frequentMeals.map(bundleToFrequentMealSeedBundle);
        draft = seedWeekPlanFromFrequentMeals(seedBundles, params.targetWeekKey);
        break;
      }
      case "last-week-log": {
        const firstLogged = lastWeekLoggedEntries.find((entry) => entry.status !== "planned");
        const sourceWeekKey = firstLogged ? getWeekStartDateKey(firstLogged.date) : lastWeekKey;
        draft = seedWeekPlanFromLoggedWeek(lastWeekLoggedEntries, sourceWeekKey, params.targetWeekKey);
        break;
      }
      case "empty": {
        draft = { ...createEmptyWeekPlan(params.targetWeekKey), isDraft: true };
        break;
      }
    }
    clearOmittedSwapsForWeek(params.targetWeekKey);
    if (replacementPreview && replacementPreview.weekKey !== params.targetWeekKey) {
      const prevDraft = weekPlanActions.getSnapshot().drafts[replacementPreview.weekKey];
      if (prevDraft && prevDraft.createdAt === replacementPreview.createdAt) {
        void weekPlanActions.discardDraft(replacementPreview.weekKey);
      }
    }
    persistWeekPlanChange(draft, true, { archiveExistingDraft: params.replaceExisting });
    if (params.replaceExisting && Boolean(weekPlanSnap.plans[params.targetWeekKey])) {
      setReplacementPreview({ weekKey: params.targetWeekKey, createdAt: draft.createdAt });
    } else if (replacementPreview?.weekKey === params.targetWeekKey) {
      setReplacementPreview(null);
    }
    setActiveWeekKey(params.targetWeekKey);
    setTopTab("week");
    setNewPlanSheetOpen(false);
  };

  const handleRestoreDeletedPlan = (deletedId: string, overwriteTarget?: boolean) => {
    if (overwriteTarget) {
      const snap = weekPlanActions.getSnapshot();
      const deletedEntry = snap.deletedPlans.find((item) => item.id === deletedId);
      const targetWeekKey = deletedEntry?.plan.weekKey;
      if (targetWeekKey && snap.plans[targetWeekKey]) {
        foodLogActions.removeWeekPlan(targetWeekKey);
      }
    }
    void weekPlanActions.restoreDeletedPlan(deletedId, { overwriteTarget }).then((res) => {
      if (res.status === "restored") {
        setReplacementPreview((curr) => (curr?.weekKey === res.plan.weekKey ? null : curr));
        clearOmittedSwapsForWeek(res.plan.weekKey);
        setActiveWeekKey(res.plan.weekKey);
        setTopTab("week");
        setMyPlansSheetOpen(false);
      }
    });
  };

  const applyLibraryBundleToSingleDay = (
    target: LibraryAddTarget,
    dateKey: DateKey,
    dayLabel: string,
    mode: "replace" | "add-alongside",
  ) => {
    const snap = weekPlanActions.getSnapshot();
    const wk = getWeekStartDateKey(dateKey);
    const existingDraft = snap.drafts[wk] ?? null;
    const existingLive = snap.plans[wk] ?? null;
    const activePlanForDay = existingDraft ?? existingLive;
    const targetSlot = resolveLibraryTargetSlot(activePlanForDay, target.bundle.typicalHour);

    if (mode === "add-alongside" || !activePlanForDay) {
      // Never create a surprise WeekPlan when no plan exists for that week!
      if (mode === "replace" && !activePlanForDay) {
        const manualPlannedAtSlot = entries.filter(
          (e) =>
            e.date === dateKey &&
            e.status === "planned" &&
            (e.hour === targetSlot.hour || e.hour === target.bundle.typicalHour),
        );
        if (manualPlannedAtSlot.length > 0) {
          foodLogActions.deleteEntries(manualPlannedAtSlot.map((e) => e.id));
        }
      }
      foodLogActions.planMealBundle({
        date: dateKey,
        bundle: target.bundle,
        hour: mode === "add-alongside" ? target.bundle.typicalHour : targetSlot.hour,
      });
      track("food_entry_add", { source: "plan", item_count: 1 });
      setNotice({
        text:
          mode === "add-alongside"
            ? `Added ${target.bundle.title} alongside ${dayLabel}.`
            : `Added ${target.bundle.title} to ${dayLabel}'s Food Log.`,
        openDate: dateKey,
      });
      return;
    }

    const isDraftTarget = existingDraft !== null;
    const nextPlan = applyLibraryMealToWeekPlan(activePlanForDay, target.bundle, { kind: "day", dateKey });
    const replaceManualPlannedFor: { date: DateKey; hour: Hour; slotId?: string }[] = [
      { date: dateKey, hour: targetSlot.hour, slotId: targetSlot.slotId },
      ...(target.bundle.typicalHour !== targetSlot.hour
        ? [{ date: dateKey, hour: target.bundle.typicalHour, slotId: targetSlot.slotId }]
        : []),
    ];
    persistWeekPlanChange(nextPlan, isDraftTarget, { replaceManualPlannedFor });
    track("food_entry_add", { source: "plan", item_count: 1 });
    setNotice({
      text: isDraftTarget
        ? `Added ${target.bundle.title} to your draft for ${dayLabel}.`
        : `Updated ${targetSlot.label.toLowerCase()} for ${dayLabel} in your plan & Food Log.`,
      openDate: dateKey,
    });
  };

  const handleSelectDayInLibraryPicker = (target: LibraryAddTarget, dateKey: DateKey) => {
    const snap = weekPlanActions.getSnapshot();
    const wk = getWeekStartDateKey(dateKey);
    const activePlanForDay = snap.drafts[wk] ?? snap.plans[wk] ?? null;
    const targetSlot = resolveLibraryTargetSlot(activePlanForDay, target.bundle.typicalHour);
    const dayLabel = formatUpcomingDayLabel(dateKey, todayKey);

    const eatenEntriesAtSlot = entries.filter(
      (e) =>
        e.date === dateKey &&
        e.status !== "planned" &&
        (e.hour === targetSlot.hour ||
          e.hour === target.bundle.typicalHour ||
          (e.planWeekKey === wk && e.planSlotId === targetSlot.slotId)),
    );
    const isEaten = eatenEntriesAtSlot.length > 0;

    let existingTitle: string | null = null;
    if (activePlanForDay && !targetSlot.isNewSnackSlot) {
      const resolved = resolveWeekDayMeals(activePlanForDay, dateKey).find((m) => m.slotId === targetSlot.slotId);
      if (resolved?.status === "planned" && resolved.meal) {
        existingTitle = resolved.meal.title;
      }
    }

    const manualPlannedAtSlot = entries.filter(
      (e) =>
        e.date === dateKey &&
        e.status === "planned" &&
        isExternalPlannedEntry(e, activePlanForDay) &&
        (e.hour === targetSlot.hour || e.hour === target.bundle.typicalHour),
    );

    const isOccupied = isEaten || existingTitle !== null || manualPlannedAtSlot.length > 0;
    setLibraryAddTarget(null);

    if (isOccupied) {
      const summary = isEaten
        ? `${eatenEntriesAtSlot[0]?.mealLabel ?? eatenEntriesAtSlot[0]?.name ?? targetSlot.label} (already eaten)`
        : (existingTitle ?? manualPlannedAtSlot[0]?.mealLabel ?? manualPlannedAtSlot[0]?.name ?? targetSlot.label);
      setOccupiedSlotChoice({
        target,
        dateKey,
        dayLabel,
        slotLabel: targetSlot.label,
        existingSummary: summary,
        isEaten,
      });
      return;
    }

    applyLibraryBundleToSingleDay(target, dateKey, dayLabel, "replace");
  };

  const handleShareBundle = async (bundle: FrequentMealBundle) => {
    if (sharingBundleId) return;
    setSharingBundleId(bundle.id);
    try {
      await shareMealBundle(bundle);
    } catch (err) {
      Alert.alert("Could not share meal", err instanceof Error ? err.message : "Please check your connection.");
    } finally {
      setSharingBundleId(null);
    }
  };

  return (
    <Screen>
      {effectiveTopTab !== "week" ? (
        <View style={st.header}>
          <View style={{ flex: 1 }}>
            <Heading level={1}>Plan</Heading>
            <Text variant="small" color="textMuted">
              {effectiveTopTab === "shopping"
                ? "Weekly grocery list from your active plan"
                : libraryTab === "meals"
                  ? "Plan frequent meals ahead, then 1-tap ✓ to confirm eaten"
                  : "Multi-serving recipes & Baker's Mode dough formulas"}
            </Text>
          </View>
          <View style={st.headerActions}>
            {effectiveTopTab === "library" ? (
              libraryTab === "meals" ? (
                <>
                  {visibleMeals.length > 0 || selectionMode ? (
                    <Button
                      title={selectionMode ? "Done" : "Select"}
                      variant={selectionMode ? "primary" : "outline"}
                      size="sm"
                      onPress={() => {
                        if (selectionMode) exitSelection();
                        else setSelectionMode(true);
                      }}
                    />
                  ) : null}
                  {!selectionMode ? (
                    <Button
                      title="New Meal"
                      icon="plus"
                      variant="secondary"
                      size="sm"
                      onPress={() => setEditDraft({ kind: "new" })}
                    />
                  ) : null}
                </>
              ) : (
                <Button
                  title="New Recipe"
                  icon="plus"
                  variant="secondary"
                  size="sm"
                  onPress={() => setNewRecipePickerOpen(true)}
                />
              )
            ) : null}
          </View>
        </View>
      ) : null}

      {!isBrandNewUser ? (
        <View style={[st.tabWrap, effectiveTopTab === "week" ? { paddingTop: space.sm } : null]}>
          <View style={st.segmented}>
            <Tappable
              label="Show Week Plan"
              selected={effectiveTopTab === "week"}
              onPress={() => {
                if (selectionMode) exitSelection();
                setTopTab("week");
              }}
              style={[st.segmentBtn, effectiveTopTab === "week" ? st.segmentBtnActive : null]}
            >
              <Text variant="smallStrong" color={effectiveTopTab === "week" ? "primary" : "textMuted"}>
                Week
              </Text>
            </Tappable>
            <Tappable
              label="Show Shopping List"
              selected={effectiveTopTab === "shopping"}
              onPress={() => {
                if (selectionMode) exitSelection();
                setTopTab("shopping");
              }}
              style={[st.segmentBtn, effectiveTopTab === "shopping" ? st.segmentBtnActive : null]}
            >
              <Text variant="smallStrong" color={effectiveTopTab === "shopping" ? "primary" : "textMuted"}>
                {shoppingToBuyCount > 0 ? `Shopping (${shoppingToBuyCount})` : "Shopping"}
              </Text>
            </Tappable>
            <Tappable
              label="Show Library"
              selected={effectiveTopTab === "library"}
              onPress={() => setTopTab("library")}
              style={[st.segmentBtn, effectiveTopTab === "library" ? st.segmentBtnActive : null]}
            >
              <Text variant="smallStrong" color={effectiveTopTab === "library" ? "primary" : "textMuted"}>
                Library
              </Text>
            </Tappable>
          </View>
        </View>
      ) : null}

      {effectiveTopTab === "week" ? (
        <WeekPlanView
          weekKey={activeWeekKey}
          onChangeWeekKey={setActiveWeekKey}
          frequentBundles={frequentMeals}
          recipes={recipes}
          recents={state.recents}
          customFoods={state.customFoods}
          entries={entries}
          targets={state.targets}
          goalPlan={state.goalPlan ?? null}
          nutriScoreSystem={state.nutriScoreSystem}
          todayDateKey={todayKey}
          isBrandNewUser={isBrandNewUser}
          omittedSwaps={omittedSwapsByWeek[activeWeekKey] ?? []}
          onDismissOmittedSwap={handleDismissOmittedSwap}
          onIncludeOmittedSwap={handleIncludeOmittedSwap}
          onClearOmittedSwaps={(wk) => {
            setReplacementPreview((curr) => (curr?.weekKey === wk ? null : curr));
            clearOmittedSwapsForWeek(wk);
          }}
          onPlanCommitted={(committedWeekKey) => {
            setReplacementPreview((curr) => (curr?.weekKey === committedWeekKey ? null : curr));
          }}
          onPersistPlanChange={persistWeekPlanChange}
          pendingSwapRequest={pendingSwapRequest}
          onClearPendingSwapRequest={clearPendingSwapRequest}
          onOpenMyPlans={() => setMyPlansSheetOpen(true)}
          onOpenNewPlan={() => setNewPlanSheetOpen(true)}
          onRepeatNextWeek={(plan) => handleUseAgainPlan(plan, { startWeekKey: shiftDateKey(plan.weekKey, 7) })}
          onRenamePlan={handleRenamePlan}
          onRequestDeletePlan={handleRequestDeletePlan}
          onOpenFitSheet={(plan, scope) => setFitSheetState({ plan, scope })}
          onOpenFoodLogForDate={openDayInLog}
        />
      ) : effectiveTopTab === "shopping" ? (
        <ShoppingListView
          weekKey={activeWeekKey}
          onChangeWeekKey={setActiveWeekKey}
          activePlan={activeWeekPlanForShopping}
          entries={entries}
          todayDateKey={todayKey}
          view={shoppingView}
          record={shoppingRecord}
          onOpenWeekTab={() => setTopTab("week")}
          recipes={recipes}
          savedMeals={savedMeals}
          frequentMeals={frequentMeals}
          recentFoods={recentFoods}
          customFoods={state.customFoods}
          curatedStaples={POLISH_FOOD_STAPLES}
          foodCategoriesById={foodCategoriesById}
          onlineSourcesEnabled={onlineSourcesEnabled}
          isShoppingTabActive={topTab === "shopping" && isFocused}
        />
      ) : (
        <>
          <View style={st.tabWrap}>
            <View style={st.segmented}>
              <Tappable
                label="Show Saved Meals"
                selected={libraryTab === "meals"}
                onPress={() => setLibraryTab("meals")}
                style={[st.segmentBtn, libraryTab === "meals" ? st.segmentBtnActive : null]}
              >
                <Text variant="smallStrong" color={libraryTab === "meals" ? "primary" : "textMuted"}>
                  Saved Meals ({frequentMeals.length})
                </Text>
              </Tappable>
              <Tappable
                label="Show Recipes"
                selected={libraryTab === "recipes"}
                onPress={() => {
                  if (selectionMode) exitSelection();
                  setLibraryTab("recipes");
                }}
                style={[st.segmentBtn, libraryTab === "recipes" ? st.segmentBtnActive : null]}
              >
                <Text variant="smallStrong" color={libraryTab === "recipes" ? "primary" : "textMuted"}>
                  Recipes ({recipes.length})
                </Text>
              </Tappable>
            </View>
          </View>

          <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
            {notice ? (
              <View style={st.banner}>
                <Text variant="smallStrong" color="success" style={{ flex: 1 }}>
                  {notice.text}
                </Text>
                <Button
                  title={
                    notice.openDate === todayKey
                      ? "View Today"
                      : notice.openDate === tomorrowKey
                        ? "View Tomorrow"
                        : notice.openDate === yesterdayKey
                          ? "View Yesterday"
                          : `View ${notice.openDate}`
                  }
                  variant="secondary"
                  size="sm"
                  onPress={() => openDayInLog(notice.openDate)}
                />
              </View>
            ) : null}

            {libraryTab === "recipes" ? (
              <>
                {recipes.length > 0 ? (
                  <>
                    <TextField
                      value={recipeQuery}
                      onChangeText={setRecipeQuery}
                      placeholder="Search recipes, flours, ingredients…"
                      leadingIcon="search"
                      returnKeyType="search"
                      clearable
                    />
                    <View style={st.chipWrap}>
                      {RECIPE_FILTER_OPTIONS.map((opt) => {
                        const active = recipeKindFilter === opt.value;
                        return (
                          <Tappable
                            key={opt.value}
                            label={`Filter recipes by ${opt.label}`}
                            selected={active}
                            onPress={() => setRecipeKindFilter(opt.value)}
                            style={[st.chip, active ? st.chipActive : null]}
                          >
                            <Text variant="caption" color={active ? "primary" : "text"}>
                              {opt.label}
                            </Text>
                          </Tappable>
                        );
                      })}
                    </View>
                  </>
                ) : null}

                {recipes.length === 0 ? (
                  <Card tone="muted" style={{ gap: space.sm }}>
                    <Heading level={3}>No recipes yet</Heading>
                    <Text variant="small" color="textMuted">
                      Create multi-serving meals with cooked weight scaling, or use Baker&apos;s Mode for pizza and
                      bread formulas with poolish, biga, or levain.
                    </Text>
                    <View style={st.emptyCtaCol}>
                      <Button
                        title="Create Standard Recipe"
                        icon="plus"
                        variant="primary"
                        onPress={() => setEditRecipeDraft({ kind: "new-standard" })}
                      />
                      <Button
                        title="Start Neapolitan Pizza (Poolish)"
                        icon="fire"
                        variant="secondary"
                        onPress={() => setEditRecipeDraft({ kind: "new-bakers", templateIndex: 0 })}
                      />
                    </View>
                  </Card>
                ) : visibleRecipes.length === 0 ? (
                  <Card tone="muted" style={{ gap: space.sm }}>
                    <Text variant="bodyStrong">No recipes match your search</Text>
                    <Text variant="small" color="textMuted">
                      Try clearing your search or switching the category filter.
                    </Text>
                    <View style={{ alignItems: "flex-start" }}>
                      <Button
                        title="Clear Filters"
                        variant="secondary"
                        size="sm"
                        onPress={() => {
                          setRecipeQuery("");
                          setRecipeKindFilter("all");
                        }}
                      />
                    </View>
                  </Card>
                ) : (
                  visibleRecipes.map((recipe) => {
                    const nutrition = computeRecipeNutrition(recipe);
                    const summary = formatRecipeSummaryLine(recipe);
                    return (
                      <Tappable
                        key={recipe.id}
                        label={`Open recipe ${recipe.name}`}
                        onPress={() => setDetailRecipeId(recipe.id)}
                      >
                        <Card style={st.mealCard}>
                          <View style={st.mealTop}>
                            <View style={{ flex: 1, gap: 4 }}>
                              <View style={st.mealTitleRow}>
                                <Heading level={3}>{recipe.name}</Heading>
                                <Badge
                                  label={recipe.kind === "bakers" ? "Baker's" : "Standard"}
                                  tone={recipe.kind === "bakers" ? "warning" : "neutral"}
                                />
                              </View>
                              <Text variant="small" color="textMuted">
                                {summary}
                              </Text>
                            </View>
                            <View style={{ alignItems: "flex-end", gap: 2 }}>
                              <Text variant="h3" color="primary" tabular>
                                {formatKcal(nutrition.perServingMacros.kcal)} kcal
                              </Text>
                              <Text variant="caption" color="textMuted">
                                per {nutrition.servingLabel}
                              </Text>
                            </View>
                          </View>

                          <View style={st.recipeCardFooter}>
                            <View style={st.macroRow}>
                              <Badge label={`P ${formatGrams(nutrition.perServingMacros.protein)}g`} tone="protein" />
                              <Badge label={`F ${formatGrams(nutrition.perServingMacros.fat)}g`} tone="fat" />
                              <Badge label={`C ${formatGrams(nutrition.perServingMacros.carbs)}g`} tone="carbs" />
                            </View>
                            <Button
                              title="+ Add"
                              variant="secondary"
                              size="sm"
                              onPress={() => setLibraryAddTarget({ bundle: recipeToLibraryBundle(recipe, todayKey) })}
                              style={{ minHeight: layout.touch }}
                            />
                          </View>
                        </Card>
                      </Tappable>
                    );
                  })
                )}
              </>
            ) : (
              <>
                <View style={st.sectionHeader}>
                  <Heading level={3}>
                    Frequent Meals (
                    {filtersActive ? `${visibleMeals.length} of ${frequentMeals.length}` : frequentMeals.length})
                  </Heading>
                  <Text variant="caption" color="textMuted">
                    {selectionMode ? "Tap meals to select" : "Swipe left to delete / hide"}
                  </Text>
                </View>

                {frequentMeals.length > 0 ? (
                  <>
                    <View style={st.searchRow}>
                      <TextField
                        value={queryText}
                        onChangeText={setQueryText}
                        placeholder="Filter by name or ingredient..."
                        leadingIcon="search"
                        returnKeyType="search"
                        clearable
                        style={{ flex: 1 }}
                      />
                      <Button
                        title={activeAdvancedCount > 0 ? `Filters (${activeAdvancedCount})` : "Filters"}
                        icon="settings"
                        variant={filtersOpen || activeAdvancedCount > 0 ? "secondary" : "outline"}
                        size="sm"
                        onPress={() => setFiltersOpen((prev) => !prev)}
                        style={{ minHeight: layout.touch }}
                      />
                    </View>

                    {filtersOpen ? (
                      <Card style={st.filterCard}>
                        <View style={st.filterSection}>
                          <Text variant="smallStrong" color="textMuted">
                            Time of day
                          </Text>
                          <View style={st.chipWrap}>
                            {TIME_OF_DAY_OPTIONS.map((opt) => {
                              const active = timeOfDay === opt.value;
                              return (
                                <Tappable
                                  key={opt.value}
                                  label={`Filter by ${opt.label}`}
                                  selected={active}
                                  onPress={() => setTimeOfDay(opt.value)}
                                  style={[st.chip, active ? st.chipActive : null]}
                                >
                                  <Text variant="caption" color={active ? "primary" : "text"}>
                                    {opt.label}
                                  </Text>
                                </Tappable>
                              );
                            })}
                          </View>
                        </View>

                        <View style={st.filterSection}>
                          <Text variant="smallStrong" color="textMuted">
                            Calories (kcal)
                          </Text>
                          <View style={st.filterInputRow}>
                            <TextField
                              value={minKcalText}
                              onChangeText={setMinKcalText}
                              placeholder="Min"
                              keyboardType="numeric"
                              clearable
                              style={st.filterInputCol}
                            />
                            <TextField
                              value={maxKcalText}
                              onChangeText={setMaxKcalText}
                              placeholder="Max"
                              keyboardType="numeric"
                              clearable
                              style={st.filterInputCol}
                            />
                          </View>
                        </View>

                        <View style={st.filterSection}>
                          <Text variant="smallStrong" color="textMuted">
                            Macros (g)
                          </Text>
                          <View style={st.filterInputRow}>
                            <TextField
                              value={minProteinText}
                              onChangeText={setMinProteinText}
                              placeholder="P ≥"
                              keyboardType="numeric"
                              clearable
                              style={st.filterInputCol}
                            />
                            <TextField
                              value={maxFatText}
                              onChangeText={setMaxFatText}
                              placeholder="F ≤"
                              keyboardType="numeric"
                              clearable
                              style={st.filterInputCol}
                            />
                            <TextField
                              value={maxCarbsText}
                              onChangeText={setMaxCarbsText}
                              placeholder="C ≤"
                              keyboardType="numeric"
                              clearable
                              style={st.filterInputCol}
                            />
                          </View>
                        </View>

                        {filtersActive ? (
                          <View style={st.filterFooter}>
                            <Button title="Clear Filters" variant="ghost" size="sm" onPress={clearAllFilters} />
                          </View>
                        ) : null}
                      </Card>
                    ) : null}

                    {visibleMeals.length > 1 ? (
                      <View style={st.segmented}>
                        <Tappable
                          label="Sort by hour, then frequency"
                          selected={sortMode === "hour-frequency"}
                          onPress={() => setSortMode("hour-frequency")}
                          style={[st.segmentBtn, sortMode === "hour-frequency" ? st.segmentBtnActive : null]}
                        >
                          <Icon
                            name="timeline"
                            size={15}
                            color={sortMode === "hour-frequency" ? "primary" : "textMuted"}
                          />
                          <Text variant="smallStrong" color={sortMode === "hour-frequency" ? "primary" : "textMuted"}>
                            Hour & Freq
                          </Text>
                        </Tappable>
                        <Tappable
                          label="Sort by frequency"
                          selected={sortMode === "frequency"}
                          onPress={() => setSortMode("frequency")}
                          style={[st.segmentBtn, sortMode === "frequency" ? st.segmentBtnActive : null]}
                        >
                          <Icon name="history" size={15} color={sortMode === "frequency" ? "primary" : "textMuted"} />
                          <Text variant="smallStrong" color={sortMode === "frequency" ? "primary" : "textMuted"}>
                            Frequency
                          </Text>
                        </Tappable>
                      </View>
                    ) : null}
                  </>
                ) : null}

                {frequentMeals.length === 0 ? (
                  <Card tone="muted" style={{ gap: space.xs }}>
                    <Text variant="bodyStrong">No frequent meal bundles yet</Text>
                    <Text variant="small" color="textMuted">
                      Log meals on the Food Log tab (or load sample days in More) to unlock 1-tap meal planning here.
                    </Text>
                  </Card>
                ) : visibleMeals.length === 0 ? (
                  <Card tone="muted" style={{ gap: space.sm }}>
                    <Text variant="bodyStrong">No meals match your filters</Text>
                    <Text variant="small" color="textMuted">
                      Try broadening your name, time of day, calorie, or macro filters.
                    </Text>
                    <View style={{ alignItems: "flex-start" }}>
                      <Button title="Clear Filters" variant="secondary" size="sm" onPress={clearAllFilters} />
                    </View>
                  </Card>
                ) : (
                  visibleMeals.map((bundle) => {
                    const ingredients = bundle.items.map((item) => item.name).join(" · ");
                    const isChecked = selectionMode && selectedIds.has(bundle.id);
                    const nutriScore =
                      state.nutriScoreSystem !== "off"
                        ? computeMealNutriScore(aggregateMealNutriScoreInput(bundle.items), state.nutriScoreSystem)
                        : null;
                    const hasHealthProfilesActive = hasActiveHealthPreferences(state.healthPreferences);
                    const computedMealGlycemic =
                      state.showGlycemicIndex || hasHealthProfilesActive
                        ? computeMealGlycemicSummary(
                            toGlycemicMealItems(bundle.items, state.recents, state.customFoods),
                          )
                        : null;
                    const mealGlycemic = state.showGlycemicIndex ? computedMealGlycemic : null;
                    const mealHealthSummary = hasHealthProfilesActive
                      ? evaluateMealHealthForItems({
                          items: bundle.items,
                          preferences: state.healthPreferences,
                          mealGlycemic: computedMealGlycemic,
                          recents: state.recents,
                          customFoods: state.customFoods,
                        })
                      : null;
                    const openMealInsights = (initialTab: HealthTabKey) =>
                      setMealInsightsSheet({
                        mode: "meal",
                        title: bundle.title,
                        macros: {
                          kcal: bundle.totals.kcal,
                          protein: bundle.totals.protein,
                          fat: bundle.totals.fat,
                          carbs: bundle.totals.carbs,
                          ...(bundle.totals.fiber !== undefined ? { fiber: bundle.totals.fiber } : {}),
                        },
                        nutriScore,
                        glycemic: mealGlycemic,
                        healthSummary: mealHealthSummary,
                        initialTab,
                      });

                    const cardContent = (
                      <Card style={[st.mealCard, isChecked ? st.mealCardSelected : null]}>
                        <View style={st.mealTop}>
                          {selectionMode ? (
                            <Icon
                              name={isChecked ? "checkCircle" : "circleOutline"}
                              size={22}
                              color={isChecked ? "primary" : "textSubtle"}
                              style={{ marginTop: 2 }}
                            />
                          ) : null}
                          <View style={{ flex: 1, gap: 4 }}>
                            <View style={st.mealTitleRow}>
                              {nutriScore ? (
                                <NutriScoreBadge
                                  grade={nutriScore.grade}
                                  isEstimated={nutriScore.isEstimated}
                                  size="sm"
                                  onPress={selectionMode ? undefined : () => openMealInsights("primary")}
                                />
                              ) : null}
                              {mealGlycemic ? (
                                <GlycemicPill
                                  kind="gl"
                                  value={mealGlycemic.mealGL}
                                  band={mealGlycemic.glBand}
                                  isEstimated={mealGlycemic.isEstimated}
                                  size="sm"
                                  onPress={selectionMode ? undefined : () => openMealInsights("primary")}
                                />
                              ) : null}
                              {mealHealthSummary ? (
                                <MealHealthPill
                                  badge={mealHealthSummary.badge}
                                  onPress={selectionMode ? undefined : () => openMealInsights("health")}
                                />
                              ) : null}
                              <Heading level={3}>
                                {bundle.title} · {formatHour(bundle.typicalHour)}
                              </Heading>
                              {bundle.saved ? <Badge label="Saved" tone="success" /> : null}
                              {bundle.timesLogged > 0 ? (
                                <Badge
                                  label={`${bundle.timesLogged}× used`}
                                  tone={bundle.timesLogged >= 3 ? "primary" : "neutral"}
                                />
                              ) : null}
                            </View>
                            <Text variant="small" color="textMuted">
                              {ingredients}
                            </Text>
                          </View>
                          <View style={{ alignItems: "flex-end", gap: 4 }}>
                            <Text variant="h3" color="primary" tabular>
                              {formatKcal(bundle.totals.kcal)} kcal
                            </Text>
                            {!selectionMode ? (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                                <IconButton
                                  icon="share"
                                  label={`Share ${bundle.title}`}
                                  variant="surface"
                                  size={18}
                                  disabled={sharingBundleId !== null}
                                  onPress={() => void handleShareBundle(bundle)}
                                />
                                <Button
                                  title={bundle.saved ? "Edit" : "Save / Edit"}
                                  icon="pencil"
                                  variant="outline"
                                  size="sm"
                                  onPress={() => setEditDraft({ kind: "bundle", bundle })}
                                />
                              </View>
                            ) : null}
                          </View>
                        </View>

                        <View style={st.macroRow}>
                          <Badge label={`P ${formatGrams(bundle.totals.protein)}g`} tone="protein" />
                          <Badge label={`F ${formatGrams(bundle.totals.fat)}g`} tone="fat" />
                          <Badge label={`C ${formatGrams(bundle.totals.carbs)}g`} tone="carbs" />
                          <Badge
                            label={`${bundle.items.length} ${bundle.items.length === 1 ? "item" : "items"}`}
                            tone="neutral"
                          />
                        </View>

                        {!selectionMode ? (
                          <View style={st.perMealActions}>
                            <Button
                              title="+ Add"
                              variant="secondary"
                              size="sm"
                              fullWidth
                              onPress={() => setLibraryAddTarget({ bundle })}
                              style={{ minHeight: layout.touch }}
                            />
                          </View>
                        ) : null}
                      </Card>
                    );

                    return (
                      <SwipeToDeleteRow
                        key={bundle.id}
                        itemLabel={bundle.title}
                        actionLabel={bundle.saved ? "Delete" : "Hide"}
                        actionIcon={bundle.saved ? "trash" : "eyeOff"}
                        tone={bundle.saved ? "danger" : "warning"}
                        cornerRadius={radius.lg}
                        disabled={selectionMode}
                        onDelete={() => removeBundlesWithUndo([bundle])}
                      >
                        {selectionMode ? (
                          <Tappable
                            label={`${isChecked ? "Deselect" : "Select"} ${bundle.title}`}
                            selected={isChecked}
                            onPress={() => toggleSelectId(bundle.id)}
                          >
                            {cardContent}
                          </Tappable>
                        ) : (
                          cardContent
                        )}
                      </SwipeToDeleteRow>
                    );
                  })
                )}
              </>
            )}
          </ScrollView>
        </>
      )}

      {effectiveTopTab === "library" && libraryTab === "meals" && selectionMode ? (
        <View style={st.selectionBar}>
          <View style={st.selectionLeft}>
            <Button
              title={allSelected ? "None" : "All"}
              accessibilityLabel={allSelected ? "Select none" : "Select all"}
              size="sm"
              variant="outline"
              disabled={visibleMeals.length === 0}
              onPress={toggleSelectAll}
              style={st.selectAllBtn}
            />
            <Text variant="smallStrong" color="primary" numberOfLines={1} style={st.selectionCount} tabular>
              {selectedBundles.length} selected
            </Text>
          </View>
          <View style={st.selectionActions}>
            <Button
              title={bulkAction.label}
              icon={bulkAction.icon}
              size="sm"
              variant="danger"
              disabled={selectedBundles.length === 0}
              onPress={() => {
                removeBundlesWithUndo(selectedBundles);
                exitSelection();
              }}
            />
          </View>
        </View>
      ) : effectiveTopTab === "library" && undoAction ? (
        <View style={st.undoBar}>
          <Text variant="smallStrong" numberOfLines={1} style={{ flex: 1 }}>
            {undoAction.label}
          </Text>
          <Button
            title="Undo"
            variant="secondary"
            size="sm"
            onPress={() => {
              foodLogActions.restoreFrequentMeals({
                savedMeals: undoAction.savedMeals,
                hiddenSignatures: undoAction.hiddenSignatures,
              });
              clearUndo();
            }}
          />
        </View>
      ) : visiblePlanUndoSnackbar ? (
        <View style={st.undoBar}>
          <Text variant="smallStrong" numberOfLines={1} style={{ flex: 1 }}>
            {visiblePlanUndoSnackbar.label}
          </Text>
          <Button title="Undo" variant="secondary" size="sm" onPress={visiblePlanUndoSnackbar.onUndo} />
          <IconButton icon="close" label="Dismiss" size={16} onPress={() => setPlanUndoSnackbar(null)} />
        </View>
      ) : null}

      <EditMealSheet
        draft={editDraft}
        entries={state.entries}
        recents={state.recents}
        customFoods={state.customFoods}
        onlineFoodDbEnabled={state.onlineFoodDbEnabled}
        usOnlineFoodDbEnabled={state.usOnlineFoodDbEnabled}
        fatSecretOnlineFoodDbEnabled={state.fatSecretOnlineFoodDbEnabled}
        showGlycemicIndex={state.showGlycemicIndex}
        onClose={() => setEditDraft(null)}
        onSave={(meal) => {
          foodLogActions.saveMeal(meal);
          setNotice({ text: `Saved meal "${meal.title}" (${formatHour(meal.typicalHour)}).`, openDate: tomorrowKey });
        }}
        onDelete={(mealId) => {
          foodLogActions.deleteSavedMeal(mealId);
          setNotice({ text: "Deleted saved meal.", openDate: todayKey });
        }}
      />

      <MealInsightsSheet
        visible={mealInsightsSheet !== null}
        data={mealInsightsSheet}
        onClose={() => setMealInsightsSheet(null)}
      />

      <Sheet
        visible={newRecipePickerOpen}
        onClose={() => setNewRecipePickerOpen(false)}
        title="New Recipe"
        subtitle="Choose a recipe style or starter template"
      >
        <View style={st.recipePickerBody}>
          <Card style={st.recipeOptionCard}>
            <Heading level={3}>Standard Recipe</Heading>
            <Text variant="small" color="textMuted">
              Combine ingredients with optional cooked weight yield and live batch scaling.
            </Text>
            <Button
              title="Create Standard Recipe"
              icon="plus"
              variant="primary"
              size="sm"
              onPress={() => {
                setNewRecipePickerOpen(false);
                setEditRecipeDraft({ kind: "new-standard" });
              }}
            />
          </Card>

          <Card style={st.recipeOptionCard}>
            <Heading level={3}>Pizza &amp; Bread (Baker&apos;s Mode)</Heading>
            <Text variant="small" color="textMuted">
              Baker&apos;s percentages, preferments (poolish, biga, levain), yeast conversion &amp; live kitchen scaler.
            </Text>
            <View style={st.chipWrap}>
              {BAKERS_RECIPE_TEMPLATES.map((tpl, idx) => (
                <Tappable
                  key={tpl.id}
                  label={`Start ${tpl.name}`}
                  onPress={() => {
                    setNewRecipePickerOpen(false);
                    setEditRecipeDraft({ kind: "new-bakers", templateIndex: idx });
                  }}
                  style={[st.chip, st.chipActive]}
                >
                  <Text variant="caption" color="primary">
                    {BAKERS_TEMPLATE_LABELS[idx] ?? tpl.name}
                  </Text>
                </Tappable>
              ))}
            </View>
          </Card>
        </View>
      </Sheet>

      <RecipeDetailSheet
        visible={activeDetailRecipe !== null}
        recipe={activeDetailRecipe}
        onClose={() => setDetailRecipeId(null)}
        onLog={(recipe) => {
          setDetailRecipeId(null);
          setLogRecipeTarget(recipe);
        }}
        onEdit={(recipe) => {
          setDetailRecipeId(null);
          setEditRecipeDraft({ kind: "edit", recipe });
        }}
        onDuplicate={(recipe) => {
          const copy = duplicateRecipe(recipe, new Date().toISOString());
          foodLogActions.saveRecipe(copy);
          setDetailRecipeId(copy.id);
          setNotice({ text: `Duplicated "${recipe.name}".`, openDate: todayKey });
        }}
        onDelete={(recipeId) => {
          foodLogActions.deleteRecipe(recipeId);
          setDetailRecipeId(null);
          setNotice({ text: "Deleted recipe.", openDate: todayKey });
        }}
        onSaveScaled={(scaledRecipe) => {
          foodLogActions.saveRecipe(scaledRecipe);
          setNotice({ text: `Saved scaled weights for "${scaledRecipe.name}".`, openDate: todayKey });
        }}
      />

      <EditRecipeSheet
        draft={editRecipeDraft}
        recents={state.recents}
        customFoods={state.customFoods}
        onClose={() => setEditRecipeDraft(null)}
        onSave={(recipe) => {
          foodLogActions.saveRecipe(recipe);
          setTopTab("library");
          setLibraryTab("recipes");
          setNotice({ text: `Saved recipe "${recipe.name}".`, openDate: todayKey });
        }}
      />

      <LogRecipeSheet
        visible={logRecipeTarget !== null}
        recipe={logRecipeTarget}
        defaultDate={selectedDate}
        onClose={() => setLogRecipeTarget(null)}
        onLogged={(loggedEntries) => {
          const targetName = logRecipeTarget?.name ?? "recipe";
          const targetDate = loggedEntries[0]?.date ?? selectedDate;
          setLogRecipeTarget(null);
          setNotice({ text: `Logged "${targetName}" to Food Log.`, openDate: targetDate });
        }}
      />

      <MyPlansSheet
        visible={myPlansSheetOpen}
        onClose={() => setMyPlansSheetOpen(false)}
        plans={weekPlanSnap.plans}
        drafts={weekPlanSnap.drafts}
        deletedPlans={weekPlanSnap.deletedPlans}
        currentWeekKey={currentWeekKey}
        nowIso={new Date().toISOString()}
        onOpenWeek={(wk) => {
          setActiveWeekKey(wk);
          setTopTab("week");
          setMyPlansSheetOpen(false);
        }}
        onUseAgain={handleUseAgainPlan}
        onOpenNewPlan={() => {
          setMyPlansSheetOpen(false);
          setNewPlanSheetOpen(true);
        }}
        onRenamePlan={handleRenamePlan}
        onRequestDeletePlan={(wk) => {
          setMyPlansSheetOpen(false);
          handleRequestDeletePlan(wk);
        }}
        onRestoreDeleted={handleRestoreDeletedPlan}
      />

      <NewPlanSheet
        visible={newPlanSheetOpen}
        onClose={() => setNewPlanSheetOpen(false)}
        plans={weekPlanSnap.plans}
        drafts={weekPlanSnap.drafts}
        todayDateKey={todayKey}
        hasUsualMeals={frequentMeals.some((b) => b.items.length > 0 && b.timesLogged > 0)}
        hasLastWeekLog={lastWeekLoggedEntries.length > 0}
        onOpenExistingWeek={(wk) => {
          setActiveWeekKey(wk);
          setTopTab("week");
          setNewPlanSheetOpen(false);
        }}
        onCreateDraft={handleCreateNewPlanDraft}
      />

      <RemovePlanSheet
        visible={removePlanTarget !== null}
        onClose={() => setRemovePlanTarget(null)}
        planTitle={removePlanTarget?.planTitle ?? ""}
        uneatenCount={removePlanTarget?.uneatenCount ?? 0}
        eatenCount={removePlanTarget?.eatenCount ?? 0}
        onRemoveFromFoodLog={handleRemovePlanFromFoodLog}
        onDeletePlanToo={handleDeletePlanToo}
      />

      {/* Library "+ Add" Full-Height Day Picker Sheet (R5) */}
      <Sheet
        visible={libraryAddTarget !== null}
        variant="full"
        onClose={() => setLibraryAddTarget(null)}
        title={libraryAddTarget ? `Add "${libraryAddTarget.bundle.title}"` : "Add meal"}
        subtitle="Pick any upcoming day"
      >
        <ScrollView contentContainerStyle={st.dayPickerContent} keyboardShouldPersistTaps="handled">
          {libraryAddTarget
            ? upcomingFourteenDays.map((dayKey) => {
                const wk = getWeekStartDateKey(dayKey);
                const draft = weekPlanSnap.drafts[wk] ?? null;
                const live = weekPlanSnap.plans[wk] ?? null;
                const activePlanForDay = draft ?? live;
                const targetSlot = resolveLibraryTargetSlot(activePlanForDay, libraryAddTarget.bundle.typicalHour);
                const dayLabel = formatUpcomingDayLabel(dayKey, todayKey);
                const dayShort = WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(dayKey)];

                let outcomeSubtitle: string;
                if (draft) {
                  outcomeSubtitle = "Draft plan · Adds to your draft";
                } else if (live) {
                  const resolved = resolveWeekDayMeals(live, dayKey).find((m) => m.slotId === targetSlot.slotId);
                  const existingMealTitle =
                    resolved?.status === "planned" && resolved.meal ? resolved.meal.title : "Empty";
                  outcomeSubtitle = `${targetSlot.label}: ${existingMealTitle} · Updates Food Log`;
                } else {
                  outcomeSubtitle = `No plan · Adds to ${dayShort}'s Food Log`;
                }

                return (
                  <Tappable
                    key={dayKey}
                    label={`${dayLabel}, ${outcomeSubtitle}`}
                    onPress={() => handleSelectDayInLibraryPicker(libraryAddTarget, dayKey)}
                    style={st.dayPickerRow}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text variant="bodyStrong" numberOfLines={1}>
                        {dayLabel}
                      </Text>
                      <Text variant="small" color="textMuted" numberOfLines={1}>
                        {outcomeSubtitle}
                      </Text>
                    </View>
                    <Icon name="chevronRight" size={18} color="textMuted" />
                  </Tappable>
                );
              })
            : null}
        </ScrollView>
      </Sheet>

      {/* Library Occupied Slot Sheet (R5) */}
      <Sheet
        visible={occupiedSlotChoice !== null}
        variant="bottom"
        onClose={() => setOccupiedSlotChoice(null)}
        title={occupiedSlotChoice ? `${occupiedSlotChoice.slotLabel} is occupied` : "Slot occupied"}
        subtitle={
          occupiedSlotChoice ? `${occupiedSlotChoice.dayLabel} · ${occupiedSlotChoice.existingSummary}` : undefined
        }
      >
        <View style={st.occupiedSheetContent}>
          {occupiedSlotChoice && !occupiedSlotChoice.isEaten ? (
            <Button
              title={`Replace ${occupiedSlotChoice.slotLabel.toLowerCase()}`}
              variant="primary"
              fullWidth
              onPress={() => {
                const choice = occupiedSlotChoice;
                setOccupiedSlotChoice(null);
                applyLibraryBundleToSingleDay(choice.target, choice.dateKey, choice.dayLabel, "replace");
              }}
              style={{ minHeight: layout.touch }}
            />
          ) : null}
          {occupiedSlotChoice ? (
            <Button
              title="Add alongside"
              variant={occupiedSlotChoice.isEaten ? "primary" : "secondary"}
              fullWidth
              onPress={() => {
                const choice = occupiedSlotChoice;
                setOccupiedSlotChoice(null);
                applyLibraryBundleToSingleDay(choice.target, choice.dateKey, choice.dayLabel, "add-alongside");
              }}
              style={{ minHeight: layout.touch }}
            />
          ) : null}
          <Button
            title="Cancel"
            variant="ghost"
            fullWidth
            onPress={() => setOccupiedSlotChoice(null)}
            style={{ minHeight: layout.touch }}
          />
        </View>
      </Sheet>

      {fitSheetState ? (
        <FitToGoalSheet
          visible
          onClose={() => setFitSheetState(null)}
          plan={fitSheetState.plan}
          scope={fitSheetState.scope}
          getTargetForDate={(dateKey) => getTargetsForDate(dateKey, state.targets)}
          eatenKcalByDate={fitSheetKcalContext.eatenKcalByDate}
          manualPlannedKcalByDate={fitSheetKcalContext.manualPlannedKcalByDate}
          existingEntries={entries}
          onApplyFittedPlan={(updatedPlan) => {
            const isDraftPlan = Boolean(weekPlanSnap.drafts[updatedPlan.weekKey]);
            persistWeekPlanChange(updatedPlan, isDraftPlan);
          }}
          onAddSnackForGap={(dateKey) => {
            setActiveWeekKey(getWeekStartDateKey(dateKey));
            setTopTab("week");
            setPendingSwapRequest({ dateKey, slotId: "snack", id: Date.now() });
          }}
          onSwapDinnerForGap={(dateKey) => {
            setActiveWeekKey(getWeekStartDateKey(dateKey));
            setTopTab("week");
            setPendingSwapRequest({ dateKey, slotId: "dinner", id: Date.now() });
          }}
        />
      ) : null}
    </Screen>
  );
}
