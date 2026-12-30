import { useCallback, useMemo, useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import {
  aggregateMealNutriScoreInput,
  BAKERS_RECIPE_TEMPLATES,
  buildWeeklyShoppingList,
  computeMealGlycemicSummary,
  computeMealNutriScore,
  computeRecipeNutrition,
  createEmptyWeekPlan,
  formatGrams,
  formatHour,
  formatKcal,
  getTargetsForDate,
  getWeekDateKeys,
  getWeekStartDateKey,
  POLISH_FOOD_STAPLES,
  shiftDateKey,
  type DateKey,
  type FitToGoalScope,
  type Hour,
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
import { RepeatMealsSheet } from "./RepeatMealsSheet";
import { ShoppingListView } from "./ShoppingListView";
import { computeSnapshotToBuyCount } from "./shoppingSheetHelpers";
import { StartWeekSheet } from "./StartWeekSheet";
import { WeekPlanView, type PendingSwapRequest } from "./WeekPlanView";
import {
  applyLibraryMealToWeekPlan,
  hasLibraryPlanConflict,
  isExternalPlannedEntry,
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
  pillBtn: {
    flex: 1,
    minHeight: 36,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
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
}));

type UndoMealAction = {
  savedMeals: SavedMeal[];
  hiddenSignatures: string[];
  label: string;
};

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
  const nextWeekKey = useMemo(() => shiftDateKey(currentWeekKey, 7), [currentWeekKey]);
  const lastWeekKey = useMemo(() => shiftDateKey(currentWeekKey, -7), [currentWeekKey]);
  const [activeWeekKey, setActiveWeekKey] = useState<DateKey>(currentWeekKey);

  const authSession = useAuthSession();
  const weekPlanSnap = useWeekPlanStore();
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
  const [startSheetOpen, setStartSheetOpen] = useState(false);
  const [repeatSheetState, setRepeatSheetState] = useState<{
    plan: WeekPlan;
    isDraft: boolean;
    openedFromStart?: boolean;
  } | null>(null);
  const [fitSheetState, setFitSheetState] = useState<{ plan: WeekPlan; scope: FitToGoalScope } | null>(null);
  const [pendingSwapRequest, setPendingSwapRequest] = useState<PendingSwapRequest | null>(null);

  const persistWeekPlanChange = useCallback(
    (
      nextPlan: WeekPlan,
      targetIsDraft: boolean,
      options?: { replaceManualPlannedFor?: readonly { date: DateKey; hour: Hour; slotId?: string }[] },
    ) => {
      weekPlanActions.clearUndo();
      if (targetIsDraft) {
        void weekPlanActions.saveDraft(nextPlan);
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

  const previousPlanForStart = useMemo(() => {
    return weekPlanSnap.plans[currentWeekKey] ?? weekPlanActions.getLatestLivePlanBefore(nextWeekKey);
  }, [weekPlanSnap.plans, currentWeekKey, nextWeekKey]);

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

  const weekDates = useMemo<DateKey[]>(
    () => Array.from({ length: 7 }, (_, i) => shiftDateKey(todayKey, i)),
    [todayKey],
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

  const applyBundlesToWeekPlans = (
    bundles: readonly FrequentMealBundle[],
    dates: readonly DateKey[],
    options: { isWholeWeek: boolean; replaceExceptions: boolean },
  ) => {
    const snap = weekPlanActions.getSnapshot();
    const datesByWeek = new Map<DateKey, DateKey[]>();
    for (const dateKey of dates) {
      const wk = getWeekStartDateKey(dateKey);
      const list = datesByWeek.get(wk);
      if (list) list.push(dateKey);
      else datesByWeek.set(wk, [dateKey]);
    }

    for (const [wk, weekDatesInWeek] of datesByWeek.entries()) {
      const existingDraft = snap.drafts[wk] ?? null;
      const existingLive = snap.plans[wk] ?? null;
      const isDraftTarget = existingDraft !== null;
      let nextPlan = existingDraft ?? existingLive ?? createEmptyWeekPlan(wk);
      const replaceManualPlannedFor: { date: DateKey; hour: Hour; slotId?: string }[] = [];
      const pendingByDateSlot = new Map<string, { date: DateKey; slotId: string; hours: Set<Hour> }>();
      for (const existing of nextPlan.pendingManualReplacements ?? []) {
        pendingByDateSlot.set(`${existing.date}:${existing.slotId}`, {
          date: existing.date,
          slotId: existing.slotId,
          hours: new Set(existing.hours),
        });
      }

      for (const bundle of bundles) {
        const targetSlot = resolveLibraryTargetSlot(nextPlan, bundle.typicalHour);
        const targetDates = options.isWholeWeek ? weekDatesInWeek : [weekDatesInWeek[0] ?? todayKey];
        nextPlan = applyLibraryMealToWeekPlan(
          nextPlan,
          bundle,
          options.isWholeWeek
            ? { kind: "week", dates: weekDatesInWeek, replaceExceptions: options.replaceExceptions }
            : { kind: "day", dateKey: weekDatesInWeek[0] ?? todayKey },
        );
        if (options.replaceExceptions) {
          for (const date of targetDates) {
            const hoursToClear: Hour[] =
              bundle.typicalHour !== targetSlot.hour ? [targetSlot.hour, bundle.typicalHour] : [targetSlot.hour];
            for (const hour of hoursToClear) {
              replaceManualPlannedFor.push({ date, hour, slotId: targetSlot.slotId });
            }
            const key = `${date}:${targetSlot.slotId}`;
            const entry = pendingByDateSlot.get(key);
            if (entry) {
              for (const h of hoursToClear) entry.hours.add(h);
            } else {
              pendingByDateSlot.set(key, { date, slotId: targetSlot.slotId, hours: new Set(hoursToClear) });
            }
          }
        }
      }

      if (isDraftTarget && pendingByDateSlot.size > 0) {
        nextPlan = {
          ...nextPlan,
          pendingManualReplacements: Array.from(pendingByDateSlot.values()).map((entry) => ({
            date: entry.date,
            slotId: entry.slotId,
            hours: Array.from(entry.hours),
          })),
        };
      }

      persistWeekPlanChange(
        nextPlan,
        isDraftTarget,
        replaceManualPlannedFor.length > 0 ? { replaceManualPlannedFor } : undefined,
      );
    }
  };

  const handlePlanSelectedWeek = () => {
    if (selectedBundles.length === 0) return;
    const bundlesSnapshot = [...selectedBundles];
    const snap = weekPlanActions.getSnapshot();
    const getActivePlanForWeek = (wk: DateKey): WeekPlan | null => snap.drafts[wk] ?? snap.plans[wk] ?? null;

    const applyReplaceInWeekPlans = (replaceExceptions: boolean) => {
      applyBundlesToWeekPlans(bundlesSnapshot, weekDates, {
        isWholeWeek: true,
        replaceExceptions,
      });
      track("food_entry_add", { source: "plan", item_count: Math.min(100, bundlesSnapshot.length * weekDates.length) });
      setNotice({
        text: `Planned ${bundlesSnapshot.length} ${bundlesSnapshot.length === 1 ? "meal" : "meals"} across the week.`,
        openDate: tomorrowKey,
      });
      exitSelection();
    };

    const applyAddAlongside = () => {
      const count = foodLogActions.planMealBundlesForDates({
        dates: weekDates,
        bundles: bundlesSnapshot,
        skipOccupiedHour: false,
      });
      if (count > 0) {
        track("food_entry_add", { source: "plan", item_count: Math.min(100, count) });
        setNotice({
          text: `Added ${count} ${count === 1 ? "meal" : "meals"} across the week alongside existing meals.`,
          openDate: tomorrowKey,
        });
      }
      exitSelection();
    };

    const hasConflict = bundlesSnapshot.some((bundle) =>
      hasLibraryPlanConflict({
        typicalHour: bundle.typicalHour,
        dates: weekDates,
        getActivePlanForWeek,
        entries,
      }),
    );

    if (hasConflict) {
      Alert.alert(
        "Replace existing meals?",
        "Some target meal slots are already planned or logged across the next 7 days.",
        [
          { text: "Replace existing", onPress: () => applyReplaceInWeekPlans(true) },
          { text: "Add alongside", onPress: applyAddAlongside },
          { text: "Cancel", style: "cancel" },
        ],
      );
      return;
    }

    applyReplaceInWeekPlans(false);
  };

  const handlePlanSingle = (
    bundle: FrequentMealBundle,
    label: string,
    dates: readonly DateKey[],
    openDate: DateKey,
  ) => {
    const isWholeWeek = dates.length > 1;
    const snap = weekPlanActions.getSnapshot();
    const getActivePlanForWeek = (wk: DateKey): WeekPlan | null => snap.drafts[wk] ?? snap.plans[wk] ?? null;
    const primaryWeekKey = getWeekStartDateKey(dates[0] ?? todayKey);
    const targetSlot = resolveLibraryTargetSlot(getActivePlanForWeek(primaryWeekKey), bundle.typicalHour);
    const slotLabel = targetSlot.label;

    const applyReplaceInWeekPlan = (replaceExceptions: boolean) => {
      applyBundlesToWeekPlans([bundle], dates, {
        isWholeWeek,
        replaceExceptions,
      });
      track("food_entry_add", { source: "plan", item_count: Math.min(100, dates.length) });
      setNotice({
        text: isWholeWeek
          ? `Planned ${bundle.title} as ${slotLabel.toLowerCase()} across the week.`
          : `Planned ${bundle.title} (${formatKcal(bundle.totals.kcal)} kcal) for ${label} · ${slotLabel}.`,
        openDate,
      });
    };

    const applyAddAlongside = () => {
      const count = foodLogActions.planMealBundleForDates({
        dates,
        bundle,
        skipOccupiedHour: false,
      });
      if (count > 0) {
        track("food_entry_add", { source: "plan", item_count: Math.min(100, count) });
        setNotice({
          text:
            dates.length === 1
              ? `Added ${bundle.title} alongside ${label} · ${formatHour(bundle.typicalHour)}.`
              : `Added ${bundle.title} onto ${count} ${count === 1 ? "day" : "days"} alongside existing meals.`,
          openDate,
        });
      }
    };

    if (
      hasLibraryPlanConflict({
        typicalHour: bundle.typicalHour,
        dates,
        getActivePlanForWeek,
        entries,
      })
    ) {
      Alert.alert(`Replace ${slotLabel.toLowerCase()}?`, `${slotLabel} is already planned or logged for ${label}.`, [
        { text: `Replace ${slotLabel.toLowerCase()}`, onPress: () => applyReplaceInWeekPlan(true) },
        { text: "Add alongside", onPress: applyAddAlongside },
        { text: "Cancel", style: "cancel" },
      ]);
      return;
    }

    applyReplaceInWeekPlan(false);
  };

  const openDayInLog = (date: DateKey) => {
    foodLogActions.setSelectedDate(date);
    router.navigate("/food-log");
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
      <View style={st.header}>
        <View style={{ flex: 1 }}>
          <Heading level={1}>Plan</Heading>
          <Text variant="small" color="textMuted">
            {topTab === "week"
              ? "Weekly meal plan & Fit to Goal scaling"
              : topTab === "shopping"
                ? "Weekly grocery list from your active plan"
                : libraryTab === "meals"
                  ? "Plan frequent meals ahead, then 1-tap ✓ to confirm eaten"
                  : "Multi-serving recipes & Baker's Mode dough formulas"}
          </Text>
        </View>
        <View style={st.headerActions}>
          {topTab === "week" ? (
            <Button
              title="Plan Week"
              icon="sparkle"
              variant="primary"
              size="sm"
              onPress={() => setStartSheetOpen(true)}
            />
          ) : topTab === "library" ? (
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

      <View style={st.tabWrap}>
        <View style={st.segmented}>
          <Tappable
            label="Show Week Plan"
            selected={topTab === "week"}
            onPress={() => {
              if (selectionMode) exitSelection();
              setTopTab("week");
            }}
            style={[st.segmentBtn, topTab === "week" ? st.segmentBtnActive : null]}
          >
            <Text variant="smallStrong" color={topTab === "week" ? "primary" : "textMuted"}>
              Week
            </Text>
          </Tappable>
          <Tappable
            label="Show Shopping List"
            selected={topTab === "shopping"}
            onPress={() => {
              if (selectionMode) exitSelection();
              setTopTab("shopping");
            }}
            style={[st.segmentBtn, topTab === "shopping" ? st.segmentBtnActive : null]}
          >
            <Text variant="smallStrong" color={topTab === "shopping" ? "primary" : "textMuted"}>
              {shoppingToBuyCount > 0 ? `Shopping (${shoppingToBuyCount})` : "Shopping"}
            </Text>
          </Tappable>
          <Tappable
            label="Show Library"
            selected={topTab === "library"}
            onPress={() => setTopTab("library")}
            style={[st.segmentBtn, topTab === "library" ? st.segmentBtnActive : null]}
          >
            <Text variant="smallStrong" color={topTab === "library" ? "primary" : "textMuted"}>
              Library
            </Text>
          </Tappable>
        </View>
      </View>

      {topTab === "week" ? (
        <WeekPlanView
          weekKey={activeWeekKey}
          onChangeWeekKey={setActiveWeekKey}
          frequentBundles={frequentMeals}
          recipes={recipes}
          recents={state.recents}
          customFoods={state.customFoods}
          entries={entries}
          targets={state.targets}
          nutriScoreSystem={state.nutriScoreSystem}
          todayDateKey={todayKey}
          onPersistPlanChange={persistWeekPlanChange}
          pendingSwapRequest={pendingSwapRequest}
          onClearPendingSwapRequest={clearPendingSwapRequest}
          onOpenShoppingTab={() => setTopTab("shopping")}
          onOpenStartSheet={() => setStartSheetOpen(true)}
          onOpenRepeatSheet={(plan, isDraft) => setRepeatSheetState({ plan, isDraft, openedFromStart: isDraft })}
          onOpenFitSheet={(plan, scope) => setFitSheetState({ plan, scope })}
        />
      ) : topTab === "shopping" ? (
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
                              title="Log"
                              icon="plus"
                              variant="secondary"
                              size="sm"
                              onPress={() => setLogRecipeTarget(recipe)}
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
                    const openMealInsights = () =>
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
                                  onPress={selectionMode ? undefined : openMealInsights}
                                />
                              ) : null}
                              {mealGlycemic ? (
                                <GlycemicPill
                                  kind="gl"
                                  value={mealGlycemic.mealGL}
                                  band={mealGlycemic.glBand}
                                  isEstimated={mealGlycemic.isEstimated}
                                  size="sm"
                                  onPress={selectionMode ? undefined : openMealInsights}
                                />
                              ) : null}
                              {mealHealthSummary ? (
                                <MealHealthPill
                                  badge={mealHealthSummary.badge}
                                  onPress={selectionMode ? undefined : openMealInsights}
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
                            <Tappable
                              label={`Plan ${bundle.title} for today`}
                              onPress={() => handlePlanSingle(bundle, "Today", [todayKey], todayKey)}
                              style={st.pillBtn}
                            >
                              <Icon name="plus" size={14} color="primary" />
                              <Text variant="caption" color="primary">
                                Today
                              </Text>
                            </Tappable>
                            <Tappable
                              label={`Plan ${bundle.title} for tomorrow`}
                              onPress={() => handlePlanSingle(bundle, "Tomorrow", [tomorrowKey], tomorrowKey)}
                              style={st.pillBtn}
                            >
                              <Icon name="plus" size={14} color="primary" />
                              <Text variant="caption" color="primary">
                                Tomorrow
                              </Text>
                            </Tappable>
                            <Tappable
                              label={`Plan ${bundle.title} for whole week`}
                              onPress={() => handlePlanSingle(bundle, "the whole week", weekDates, tomorrowKey)}
                              style={st.pillBtn}
                            >
                              <Icon name="plan" size={14} color="primary" />
                              <Text variant="caption" color="primary">
                                Whole Week
                              </Text>
                            </Tappable>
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

      {topTab === "library" && libraryTab === "meals" && selectionMode ? (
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
              title="Whole Week"
              icon="plan"
              size="sm"
              variant="secondary"
              disabled={selectedBundles.length === 0}
              onPress={handlePlanSelectedWeek}
            />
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
      ) : topTab === "library" && undoAction ? (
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

      <StartWeekSheet
        visible={startSheetOpen}
        onClose={() => setStartSheetOpen(false)}
        currentWeekKey={currentWeekKey}
        nextWeekKey={nextWeekKey}
        previousPlan={previousPlanForStart}
        lastWeekLoggedEntries={lastWeekLoggedEntries}
        frequentBundles={frequentMeals}
        hasDraftForWeek={(wk) => Boolean(weekPlanActions.getSnapshot().drafts[wk])}
        onSeedDraft={(draft, openRepeatSheet) => {
          persistWeekPlanChange(draft, true);
          setActiveWeekKey(draft.weekKey);
          setTopTab("week");
          if (openRepeatSheet) {
            setRepeatSheetState({ plan: draft, isDraft: true, openedFromStart: true });
          }
        }}
      />

      {repeatSheetState ? (
        <RepeatMealsSheet
          visible
          onClose={() => setRepeatSheetState(null)}
          onBack={() => {
            const fromStart = Boolean(repeatSheetState.openedFromStart);
            setRepeatSheetState(null);
            if (fromStart) {
              setStartSheetOpen(true);
            }
          }}
          plan={repeatSheetState.plan}
          isDraft={repeatSheetState.isDraft}
          nutriScoreSystem={state.nutriScoreSystem}
          frequentBundles={frequentMeals}
          recipes={recipes}
          recents={state.recents}
          customFoods={state.customFoods}
          onSavePlan={(nextPlan) => {
            persistWeekPlanChange(nextPlan, repeatSheetState.isDraft);
          }}
        />
      ) : null}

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
          onAddSnackForGap={() => {
            const targetPlan =
              weekPlanSnap.drafts[fitSheetState.plan.weekKey] ??
              weekPlanSnap.plans[fitSheetState.plan.weekKey] ??
              fitSheetState.plan;
            const isDraftPlan = Boolean(weekPlanSnap.drafts[fitSheetState.plan.weekKey]);
            setRepeatSheetState({ plan: targetPlan, isDraft: isDraftPlan });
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
