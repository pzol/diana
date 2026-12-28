import { useMemo, useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { router } from "expo-router";
import {
  aggregateMealNutriScoreInput,
  BAKERS_RECIPE_TEMPLATES,
  computeMealGlycemicSummary,
  computeMealNutriScore,
  computeRecipeNutrition,
  formatGrams,
  formatHour,
  formatKcal,
  shiftDateKey,
  type DateKey,
  type Recipe,
  type SavedMeal,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { EditRecipeSheet, type EditRecipeDraft } from "@/features/recipes/EditRecipeSheet";
import { LogRecipeSheet } from "@/features/recipes/LogRecipeSheet";
import { RecipeCsvSheet } from "@/features/recipes/RecipeCsvSheet";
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
import { extractFrequentMeals, type FrequentMealBundle } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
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

type PlanTab = "meals" | "recipes";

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
  const { state, todayDate: todayKey, selectedDate } = useFoodLog();
  const { entries, savedMeals, hiddenMealSignatures, recipes } = state;
  const tomorrowKey = shiftDateKey(todayKey, 1);
  const yesterdayKey = shiftDateKey(todayKey, -1);

  const [activeTab, setActiveTab] = useState<PlanTab>("meals");
  const [recipeQuery, setRecipeQuery] = useState("");
  const [recipeKindFilter, setRecipeKindFilter] = useState<RecipeKindFilter>("all");
  const [newRecipePickerOpen, setNewRecipePickerOpen] = useState(false);
  const [detailRecipeId, setDetailRecipeId] = useState<string | null>(null);
  const [editRecipeDraft, setEditRecipeDraft] = useState<EditRecipeDraft | null>(null);
  const [logRecipeTarget, setLogRecipeTarget] = useState<Recipe | null>(null);
  const [csvSheetState, setCsvSheetState] = useState<{ open: boolean; singleRecipe: Recipe | null }>({
    open: false,
    singleRecipe: null,
  });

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

  const handlePlanSelectedWeek = () => {
    if (selectedBundles.length === 0) return;
    const count = foodLogActions.planMealBundlesForDates({
      dates: weekDates,
      bundles: selectedBundles,
      skipOccupiedHour: true,
    });
    if (count === 0) {
      setNotice({
        text: "Selected meal slots are already filled across the week.",
        openDate: tomorrowKey,
      });
    } else {
      track("food_entry_add", { source: "plan", item_count: Math.min(100, count) });
      setNotice({
        text: `Planned ${count} ${count === 1 ? "meal" : "meals"} across the week.`,
        openDate: tomorrowKey,
      });
    }
    exitSelection();
  };

  const handlePlanSingle = (
    bundle: FrequentMealBundle,
    label: string,
    dates: readonly DateKey[],
    openDate: DateKey,
  ) => {
    const count = foodLogActions.planMealBundleForDates({
      dates,
      bundle,
      skipOccupiedHour: dates.length > 1,
    });
    if (count === 0) {
      setNotice({ text: `${bundle.title} slot is already filled across ${label}.`, openDate });
    } else {
      track("food_entry_add", { source: "plan", item_count: Math.min(100, count) });
      setNotice({
        text:
          dates.length === 1
            ? `Planned ${bundle.title} (${formatKcal(bundle.totals.kcal)} kcal) for ${label} · ${formatHour(bundle.typicalHour)}.`
            : `Planned ${bundle.title} onto ${count} ${count === 1 ? "day" : "days"} this week.`,
        openDate,
      });
    }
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
            {activeTab === "meals"
              ? "Plan frequent meals ahead, then 1-tap ✓ to confirm eaten"
              : "Multi-serving recipes, Baker's Mode dough formulas & CSV"}
          </Text>
        </View>
        <View style={st.headerActions}>
          {activeTab === "meals" ? (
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
            <>
              <Button
                title="CSV"
                icon="download"
                variant="outline"
                size="sm"
                onPress={() => setCsvSheetState({ open: true, singleRecipe: null })}
              />
              <Button
                title="New Recipe"
                icon="plus"
                variant="secondary"
                size="sm"
                onPress={() => setNewRecipePickerOpen(true)}
              />
            </>
          )}
        </View>
      </View>

      <View style={st.tabWrap}>
        <View style={st.segmented}>
          <Tappable
            label="Show Saved Meals"
            selected={activeTab === "meals"}
            onPress={() => setActiveTab("meals")}
            style={[st.segmentBtn, activeTab === "meals" ? st.segmentBtnActive : null]}
          >
            <Text variant="smallStrong" color={activeTab === "meals" ? "primary" : "textMuted"}>
              Saved Meals ({frequentMeals.length})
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
                  <Button
                    title="Import Recipes CSV"
                    icon="upload"
                    variant="outline"
                    onPress={() => setCsvSheetState({ open: true, singleRecipe: null })}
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
                      <Icon name="timeline" size={15} color={sortMode === "hour-frequency" ? "primary" : "textMuted"} />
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

      {activeTab === "meals" && selectionMode ? (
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
      ) : undoAction ? (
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
        onExportCsv={(recipe) => {
          setDetailRecipeId(null);
          setCsvSheetState({ open: true, singleRecipe: recipe });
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

      <RecipeCsvSheet
        visible={csvSheetState.open}
        recipes={recipes}
        singleRecipe={csvSheetState.singleRecipe}
        onClose={() => setCsvSheetState({ open: false, singleRecipe: null })}
      />
    </Screen>
  );
}
