import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { router, useFocusEffect, useIsFocused, useLocalSearchParams } from "expo-router";
import {
  aggregateMealNutriScoreInput,
  BAKERS_RECIPE_TEMPLATES,
  buildWeeklyShoppingList,
  computeEntryNutrition,
  computeMealGlycemicSummary,
  computeMealNutriScore,
  computeRecipeNutrition,
  formatGrams,
  formatHour,
  formatKcal,
  getWeekStartDateKey,
  parseDateKey,
  POLISH_FOOD_STAPLES,
  roundKcal,
  roundMacro,
  shiftDateKey,
  sumMacros,
  WEEKDAY_SHORT_LABELS,
  weekdayIndexFromDateKey,
  type DateKey,
  type Hour,
  type Recipe,
  type SavedMeal,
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
import { ShareMealSheet } from "@/features/share/ShareMealSheet";
import { shouldOpenShareMealSheet } from "@/features/share/shareMealSheetHelpers";
import { useTimedUndo } from "@/features/shared/useTimedUndo";
import { SwipeToDeleteRow } from "@/features/timeline/SwipeToDeleteRow";
import { shareMealBundle } from "@/lib/mealShare";
import { useAuthSession } from "@/lib/auth/authStore";
import { extractFrequentMeals, type FrequentMealBundle, type FrequentMealItemSnapshot } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { friendsActions, useFriendsStore } from "@/store/friendsStore";
import { notificationsActions } from "@/store/notificationsStore";
import { useSharedShoppingStore } from "@/store/sharedShoppingStore";
import { useShoppingListStore } from "@/store/shoppingListStore";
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
import { ShoppingListView } from "./ShoppingListView";
import { computeSnapshotToBuyCount } from "./shoppingSheetHelpers";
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

type PlanTab = "shopping" | "library" | "recipes";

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

function recipeToLibraryBundle(recipe: Recipe, todayKey: DateKey): FrequentMealBundle {
  const nutrition = computeRecipeNutrition(recipe);
  const totalServings = nutrition.servingsCount > 0 ? nutrition.servingsCount : 1;

  let items: FrequentMealItemSnapshot[];

  if (recipe.kind === "standard") {
    const ratio = 1 / totalServings;
    items = recipe.ingredients.map((ing): FrequentMealItemSnapshot => {
      const totalGrams = Math.max(0.1, roundMacro(ing.grams * ratio));
      const macros = computeEntryNutrition(ing.per100g, totalGrams);
      const hasServing = ing.servingGrams !== undefined && ing.servingGrams > 0 && Boolean(ing.servingLabel);
      const servingGrams = hasServing ? ing.servingGrams! : 1;
      const servingLabel = hasServing ? ing.servingLabel! : "g";
      const servingId = hasServing ? `recipe-ing:${ing.id}` : "g";
      const amount = hasServing ? Math.max(0.01, roundMacro(totalGrams / servingGrams)) : totalGrams;

      return {
        foodId: ing.foodId,
        name: ing.name,
        ...(ing.brand !== undefined ? { brand: ing.brand } : {}),
        source: ing.source,
        servingId,
        servingLabel,
        servingGrams,
        amount,
        totalGrams,
        kcal: macros.kcal,
        protein: macros.protein,
        fat: macros.fat,
        carbs: macros.carbs,
        ...(macros.fiber !== undefined ? { fiber: macros.fiber } : {}),
        ...(macros.sugars !== undefined ? { sugars: macros.sugars } : {}),
        ...(macros.saturatedFat !== undefined ? { saturatedFat: macros.saturatedFat } : {}),
        ...(macros.salt !== undefined ? { salt: macros.salt } : {}),
        ...(macros.alcohol !== undefined ? { alcohol: macros.alcohol } : {}),
        ...(ing.glycemicIndex !== undefined ? { glycemicIndex: ing.glycemicIndex } : {}),
      };
    });
  } else {
    const gramsPerServing = Math.max(1, roundMacro(nutrition.gramsPerServing));
    items = [
      {
        foodId: `recipe:${recipe.id}`,
        name: recipe.name,
        source: "custom",
        servingId: `recipe-serving:${recipe.id}`,
        servingLabel: nutrition.servingLabel,
        servingGrams: gramsPerServing,
        amount: 1,
        totalGrams: gramsPerServing,
        kcal: roundKcal(nutrition.perServingMacros.kcal),
        protein: roundMacro(nutrition.perServingMacros.protein),
        fat: roundMacro(nutrition.perServingMacros.fat),
        carbs: roundMacro(nutrition.perServingMacros.carbs),
        ...(nutrition.perServingMacros.fiber !== undefined
          ? { fiber: roundMacro(nutrition.perServingMacros.fiber) }
          : {}),
        ...(nutrition.perServingMacros.sugars !== undefined
          ? { sugars: roundMacro(nutrition.perServingMacros.sugars) }
          : {}),
        ...(nutrition.perServingMacros.saturatedFat !== undefined
          ? { saturatedFat: roundMacro(nutrition.perServingMacros.saturatedFat) }
          : {}),
        ...(nutrition.perServingMacros.salt !== undefined ? { salt: roundMacro(nutrition.perServingMacros.salt) } : {}),
      },
    ];
  }

  const totals = sumMacros(items);

  return {
    id: `recipe:${recipe.id}`,
    signature: `recipe:${recipe.id}`,
    title: recipe.name,
    typicalHour: 13 as Hour,
    timesLogged: 0,
    lastLoggedDate: todayKey,
    saved: true,
    items,
    totals,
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

  const [activeTab, setActiveTab] = useState<PlanTab>("shopping");
  const { tab: tabParam, ts: tsParam } = useLocalSearchParams<{ tab?: string | string[]; ts?: string | string[] }>();
  const requestedTab = Array.isArray(tabParam) ? tabParam[0] : tabParam;
  const requestedTs = Array.isArray(tsParam) ? tsParam[0] : tsParam;
  const requestedTabKey = requestedTab === "shopping" ? `${requestedTab}:${requestedTs ?? ""}` : null;
  const [handledTabKey, setHandledTabKey] = useState<string | null>(null);
  if (requestedTabKey !== null && requestedTabKey !== handledTabKey) {
    setHandledTabKey(requestedTabKey);
    if (activeTab !== "shopping") {
      setActiveTab("shopping");
    }
  }

  useEffect(() => {
    notificationsActions.setShoppingTabActive(activeTab === "shopping" && isFocused);
    return () => {
      notificationsActions.setShoppingTabActive(false);
    };
  }, [activeTab, isFocused]);

  const currentWeekKey = useMemo(() => getWeekStartDateKey(todayKey), [todayKey]);
  const [activeWeekKey, setActiveWeekKey] = useState<DateKey>(currentWeekKey);

  const authSession = useAuthSession();
  const isSignedIn = Boolean(authSession.sessionToken?.trim());
  const friendsState = useFriendsStore();
  const shoppingSnap = useShoppingListStore();
  const sharedShoppingSnap = useSharedShoppingStore();

  useFocusEffect(
    useCallback(() => {
      if (isSignedIn) {
        void friendsActions.refreshFriends();
      }
    }, [isSignedIn]),
  );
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
        entries,
        todayDateKey: todayKey,
        record: shoppingRecord,
        aisleOverrides: shoppingSnap.aisleOverridesByKey,
        weekKey: activeWeekKey,
        foodCategoriesById,
      }),
    [entries, todayKey, shoppingRecord, shoppingSnap.aisleOverridesByKey, activeWeekKey, foodCategoriesById],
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

  const [libraryAddTarget, setLibraryAddTarget] = useState<LibraryAddTarget | null>(null);

  const upcomingFourteenDays = useMemo<DateKey[]>(
    () => Array.from({ length: 14 }, (_, i) => shiftDateKey(todayKey, i)),
    [todayKey],
  );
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
  const [shareMealBundleDraft, setShareMealBundleDraft] = useState<FrequentMealBundle | null>(null);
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

  const handleSelectDayInLibraryPicker = (target: LibraryAddTarget, dateKey: DateKey) => {
    const dayLabel = formatUpcomingDayLabel(dateKey, todayKey);
    setLibraryAddTarget(null);
    foodLogActions.planMealBundle({
      date: dateKey,
      bundle: target.bundle,
      hour: target.bundle.typicalHour,
    });
    track("food_entry_add", { source: "plan", item_count: 1 });
    setNotice({
      text: `Added ${target.bundle.title} to ${dayLabel}'s Food Log.`,
      openDate: dateKey,
    });
  };

  const handleShareBundle = async (bundle: FrequentMealBundle) => {
    if (shouldOpenShareMealSheet({ isSignedIn, friendsCount: friendsState.friends.length })) {
      void friendsActions.refreshFriends();
      setShareMealBundleDraft(bundle);
      return;
    }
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
            {activeTab === "shopping"
              ? "Weekly grocery list from added meals & foods"
              : activeTab === "library"
                ? "Saved & frequent meals — tap + Add to plan ahead"
                : "Multi-serving recipes & Baker's Mode dough formulas"}
          </Text>
        </View>
        <View style={st.headerActions}>
          {activeTab === "library" ? (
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
          ) : activeTab === "recipes" ? (
            <Button
              title="New Recipe"
              icon="plus"
              variant="secondary"
              size="sm"
              onPress={() => setNewRecipePickerOpen(true)}
            />
          ) : null}
        </View>
      </View>

      <View style={st.tabWrap}>
        <View style={st.segmented}>
          <Tappable
            label="Show Shopping List"
            selected={activeTab === "shopping"}
            onPress={() => {
              if (selectionMode) exitSelection();
              setActiveTab("shopping");
            }}
            style={[st.segmentBtn, activeTab === "shopping" ? st.segmentBtnActive : null]}
          >
            <Text variant="smallStrong" color={activeTab === "shopping" ? "primary" : "textMuted"}>
              {shoppingToBuyCount > 0 ? `Shopping (${shoppingToBuyCount})` : "Shopping"}
            </Text>
          </Tappable>
          <Tappable
            label="Show Library"
            selected={activeTab === "library"}
            onPress={() => setActiveTab("library")}
            style={[st.segmentBtn, activeTab === "library" ? st.segmentBtnActive : null]}
          >
            <Text variant="smallStrong" color={activeTab === "library" ? "primary" : "textMuted"}>
              Library
            </Text>
          </Tappable>
          <Tappable
            label="Show Recipes"
            selected={activeTab === "recipes"}
            onPress={() => {
              if (selectionMode) exitSelection();
              setActiveTab("recipes");
            }}
            style={[st.segmentBtn, activeTab === "recipes" ? st.segmentBtnActive : null]}
          >
            <Text variant="smallStrong" color={activeTab === "recipes" ? "primary" : "textMuted"}>
              Recipes
            </Text>
          </Tappable>
        </View>
      </View>

      {activeTab === "shopping" ? (
        <ShoppingListView
          weekKey={activeWeekKey}
          onChangeWeekKey={setActiveWeekKey}
          entries={entries}
          todayDateKey={todayKey}
          view={shoppingView}
          record={shoppingRecord}
          recipes={recipes}
          savedMeals={savedMeals}
          frequentMeals={frequentMeals}
          recentFoods={recentFoods}
          customFoods={state.customFoods}
          curatedStaples={POLISH_FOOD_STAPLES}
          foodCategoriesById={foodCategoriesById}
          onlineSourcesEnabled={onlineSourcesEnabled}
          isShoppingTabActive={activeTab === "shopping" && isFocused}
        />
      ) : (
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

          {activeTab === "recipes" ? (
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
                    Create multi-serving meals with cooked weight scaling, or use Baker&apos;s Mode for pizza and bread
                    formulas with poolish, biga, or levain.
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
                      ? computeMealGlycemicSummary(toGlycemicMealItems(bundle.items, state.recents, state.customFoods))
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
      )}

      {activeTab === "library" && selectionMode ? (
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
      ) : activeTab === "library" && undoAction ? (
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

      <ShareMealSheet
        visible={shareMealBundleDraft !== null}
        bundle={shareMealBundleDraft}
        friends={friendsState.friends}
        onClose={() => setShareMealBundleDraft(null)}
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
          setActiveTab("recipes");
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
                const dayLabel = formatUpcomingDayLabel(dayKey, todayKey);
                const dayShort = WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(dayKey)];
                const outcomeSubtitle = `Adds to ${dayShort}'s Food Log`;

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
    </Screen>
  );
}
