import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  formatGramsWithUnit,
  normalizePolish,
  SHOPPING_AISLE_LABELS,
  type Recipe,
  type SavedMeal,
  type ShoppingAddedMeal,
  type ShoppingAisle,
  type ShoppingListViewItem,
} from "@diana/contracts";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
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
  layout,
  radius,
  space,
} from "@/ui";
import { scaleRecipeOrMealIngredients } from "./shoppingSheetHelpers";

type MealPickerTab = "recipes" | "saved-meals" | "frequent";

type SelectedMealTarget =
  | { sourceKind: "recipe"; recipe: Recipe }
  | { sourceKind: "saved-meal"; savedMeal: SavedMeal }
  | { sourceKind: "frequent-meal"; frequentMeal: FrequentMealBundle };

export type ShoppingAddMealSheetProps = {
  visible: boolean;
  onClose: () => void;
  targetListLabel: string;
  recipes: readonly Recipe[];
  savedMeals: readonly SavedMeal[];
  frequentMeals: readonly FrequentMealBundle[];
  existingItems: readonly ShoppingListViewItem[];
  foodCategoriesById?: Readonly<Record<string, string>>;
  aisleOverridesByKey: Readonly<Record<string, ShoppingAisle>>;
  onAddMeal: (meal: Omit<ShoppingAddedMeal, "id" | "createdAt">) => Promise<void>;
};

const useSt = themedStyles((c) => ({
  root: {
    flex: 1,
    minHeight: 0,
  },
  topArea: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
    gap: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
    backgroundColor: c.surface,
  },
  segmentedRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  segmentBtn: {
    flex: 1,
    minHeight: layout.touch,
    paddingHorizontal: space.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentBtnActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  scrollContent: {
    padding: space.lg,
    gap: space.sm,
    paddingBottom: space.xl,
  },
  mealRow: {
    minHeight: layout.touch + 12,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  mealTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  scaleCard: {
    gap: space.sm,
  },
  modeToggleRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  stepperRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  stepperLabelBox: {
    flex: 1,
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    alignItems: "center",
    justifyContent: "center",
  },
  ingredientsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: space.xs,
  },
  ingredientCard: {
    padding: 0,
    overflow: "hidden",
  },
  ingredientRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: layout.touch + 8,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  ingredientRowBorder: {
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  ingredientTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  ingredientMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
  },
  ingredientRight: {
    alignItems: "flex-end",
    flexShrink: 0,
  },
}));

function matchesQuery(query: string, title: string, ingredientNames: readonly string[]): boolean {
  const normalizedQuery = normalizePolish(query.trim());
  if (!normalizedQuery) return true;
  if (normalizePolish(title).includes(normalizedQuery)) return true;
  return ingredientNames.some((n) => normalizePolish(n).includes(normalizedQuery));
}

export function ShoppingAddMealSheet(props: ShoppingAddMealSheetProps) {
  if (!props.visible) return null;
  return <ShoppingAddMealSheetContent {...props} />;
}

function ShoppingAddMealSheetContent({
  visible,
  onClose,
  targetListLabel,
  recipes,
  savedMeals,
  frequentMeals,
  existingItems,
  foodCategoriesById,
  aisleOverridesByKey,
  onAddMeal,
}: ShoppingAddMealSheetProps) {
  const st = useSt();

  const [tab, setTab] = useState<MealPickerTab>("recipes");
  const [query, setQuery] = useState("");
  const [selectedTarget, setSelectedTarget] = useState<SelectedMealTarget | null>(null);
  const [recipeMode, setRecipeMode] = useState<"batches" | "servings">("batches");
  const [amount, setAmount] = useState(1);
  const [excludedKeys, setExcludedKeys] = useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = useState(false);

  const filteredRecipes = useMemo(
    () =>
      recipes.filter((r) =>
        matchesQuery(
          query,
          r.name,
          r.kind === "standard" ? r.ingredients.map((i) => i.name) : r.bakers.flours.map((f) => f.name),
        ),
      ),
    [recipes, query],
  );

  const filteredSavedMeals = useMemo(
    () =>
      savedMeals.filter((m) =>
        matchesQuery(
          query,
          m.title,
          m.items.map((i) => i.name),
        ),
      ),
    [savedMeals, query],
  );

  const filteredFrequentMeals = useMemo(
    () =>
      frequentMeals.filter(
        (m) =>
          m.items.length > 0 &&
          matchesQuery(
            query,
            m.title,
            m.items.map((i) => i.name),
          ),
      ),
    [frequentMeals, query],
  );

  const scaledResult = useMemo(() => {
    if (!selectedTarget) return null;
    if (selectedTarget.sourceKind === "recipe") {
      return scaleRecipeOrMealIngredients({
        sourceKind: "recipe",
        recipe: selectedTarget.recipe,
        mode: recipeMode,
        amount,
        existingItems,
        ...(foodCategoriesById ? { foodCategoriesById } : {}),
        aisleOverridesByKey,
      });
    }
    if (selectedTarget.sourceKind === "saved-meal") {
      return scaleRecipeOrMealIngredients({
        sourceKind: "saved-meal",
        savedMeal: selectedTarget.savedMeal,
        mode: "servings",
        amount,
        existingItems,
        ...(foodCategoriesById ? { foodCategoriesById } : {}),
        aisleOverridesByKey,
      });
    }
    return scaleRecipeOrMealIngredients({
      sourceKind: "frequent-meal",
      frequentMeal: selectedTarget.frequentMeal,
      mode: "servings",
      amount,
      existingItems,
      ...(foodCategoriesById ? { foodCategoriesById } : {}),
      aisleOverridesByKey,
    });
  }, [selectedTarget, recipeMode, amount, existingItems, foodCategoriesById, aisleOverridesByKey]);

  const handleSelectTarget = (target: SelectedMealTarget) => {
    setSelectedTarget(target);
    setRecipeMode("batches");
    setAmount(1);
    setExcludedKeys(new Set());
  };

  const handleSwitchRecipeMode = (nextMode: "batches" | "servings") => {
    if (!selectedTarget || selectedTarget.sourceKind !== "recipe" || nextMode === recipeMode) return;
    const baseServings =
      selectedTarget.recipe.kind === "standard"
        ? selectedTarget.recipe.servingsCount
        : selectedTarget.recipe.bakers.unitCount;
    setRecipeMode(nextMode);
    setAmount(nextMode === "batches" ? 1 : Math.max(1, Math.round(baseServings)));
  };

  const handleToggleIngredient = (key: string) => {
    setExcludedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const totalIngredients = scaledResult?.ingredients.length ?? 0;
  const selectedIngredients = useMemo(
    () => (scaledResult ? scaledResult.ingredients.filter((i) => !excludedKeys.has(i.key)) : []),
    [scaledResult, excludedKeys],
  );

  const handleConfirmAddMeal = async () => {
    if (!selectedTarget || !scaledResult || selectedIngredients.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const sourceId =
        selectedTarget.sourceKind === "recipe"
          ? selectedTarget.recipe.id
          : selectedTarget.sourceKind === "saved-meal"
            ? selectedTarget.savedMeal.id
            : selectedTarget.frequentMeal.id;
      const title =
        selectedTarget.sourceKind === "recipe"
          ? selectedTarget.recipe.name
          : selectedTarget.sourceKind === "saved-meal"
            ? selectedTarget.savedMeal.title
            : selectedTarget.frequentMeal.title;

      await onAddMeal({
        sourceKind: selectedTarget.sourceKind,
        sourceId,
        title,
        multiplierLabel: scaledResult.multiplierLabel,
        ...(scaledResult.servings !== undefined ? { servings: scaledResult.servings } : {}),
        ...(scaledResult.batches !== undefined ? { batches: scaledResult.batches } : {}),
        ingredients: selectedIngredients.map((ing) => ({
          ...(ing.foodId ? { foodId: ing.foodId } : {}),
          name: ing.name,
          grams: ing.grams,
          ...(ing.count !== undefined ? { count: ing.count } : {}),
          ...(ing.unitLabel !== undefined ? { unitLabel: ing.unitLabel } : {}),
          aisle: ing.aisle,
          ...(ing.isCooked ? { isCooked: true } : {}),
        })),
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const selectedTitle = selectedTarget
    ? selectedTarget.sourceKind === "recipe"
      ? selectedTarget.recipe.name
      : selectedTarget.sourceKind === "saved-meal"
        ? selectedTarget.savedMeal.title
        : selectedTarget.frequentMeal.title
    : null;

  const footer =
    selectedTarget && scaledResult ? (
      <Button
        title={`Add ${selectedIngredients.length} of ${totalIngredients} ingredients to list`}
        icon="plus"
        fullWidth
        loading={submitting}
        disabled={selectedIngredients.length === 0}
        onPress={() => {
          void handleConfirmAddMeal();
        }}
      />
    ) : undefined;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onBack={selectedTarget ? () => setSelectedTarget(null) : undefined}
      title={selectedTitle ?? "Add meal or recipe"}
      subtitle={targetListLabel}
      variant="full"
      footer={footer}
    >
      {selectedTarget && scaledResult ? (
        <ScrollView contentContainerStyle={st.scrollContent} keyboardShouldPersistTaps="handled">
          <Card style={st.scaleCard}>
            {selectedTarget.sourceKind === "recipe" ? (
              <View style={st.modeToggleRow}>
                <Tappable
                  label="Scale by batches"
                  selected={recipeMode === "batches"}
                  onPress={() => handleSwitchRecipeMode("batches")}
                  style={[st.segmentBtn, recipeMode === "batches" ? st.segmentBtnActive : null]}
                >
                  <Text variant="smallStrong" color={recipeMode === "batches" ? "primary" : "textMuted"}>
                    Batches
                  </Text>
                </Tappable>
                <Tappable
                  label="Scale by servings"
                  selected={recipeMode === "servings"}
                  onPress={() => handleSwitchRecipeMode("servings")}
                  style={[st.segmentBtn, recipeMode === "servings" ? st.segmentBtnActive : null]}
                >
                  <Text variant="smallStrong" color={recipeMode === "servings" ? "primary" : "textMuted"}>
                    Servings
                  </Text>
                </Tappable>
              </View>
            ) : null}

            <View style={st.stepperRow}>
              <IconButton
                icon="minus"
                label="Decrease amount"
                variant="surface"
                disabled={amount <= 1}
                onPress={() => setAmount((prev) => Math.max(1, prev - 1))}
              />
              <View style={st.stepperLabelBox}>
                <Text variant="bodyStrong" tabular>
                  {scaledResult.multiplierLabel}
                </Text>
              </View>
              <IconButton
                icon="plus"
                label="Increase amount"
                variant="surface"
                onPress={() => setAmount((prev) => prev + 1)}
              />
            </View>
          </Card>

          <View style={st.ingredientsHeader}>
            <Text variant="caption" color="textMuted">
              INGREDIENTS ({selectedIngredients.length} / {totalIngredients})
            </Text>
            {totalIngredients > 0 ? (
              <Button
                title={excludedKeys.size === 0 ? "Uncheck all" : "Select all"}
                variant="ghost"
                size="sm"
                onPress={() => {
                  if (excludedKeys.size === 0) {
                    setExcludedKeys(new Set(scaledResult.ingredients.map((i) => i.key)));
                  } else {
                    setExcludedKeys(new Set());
                  }
                }}
              />
            ) : null}
          </View>

          <Card style={st.ingredientCard}>
            {scaledResult.ingredients.map((ing, idx) => {
              const checked = !excludedKeys.has(ing.key);
              const isReopen = ing.existingWarning?.startsWith("Reopens") ?? false;
              return (
                <Tappable
                  key={ing.key}
                  label={`${checked ? "Exclude" : "Include"} ${ing.name}`}
                  selected={checked}
                  onPress={() => handleToggleIngredient(ing.key)}
                  style={[st.ingredientRow, idx > 0 ? st.ingredientRowBorder : null]}
                >
                  <Icon
                    name={checked ? "checkCircle" : "circleOutline"}
                    size={22}
                    color={checked ? "primary" : "textMuted"}
                  />
                  <View style={st.ingredientTextCol}>
                    <Text variant="bodyStrong" color={checked ? "text" : "textMuted"}>
                      {ing.name}
                    </Text>
                    <View style={st.ingredientMetaRow}>
                      <Text variant="caption" color="textMuted">
                        {SHOPPING_AISLE_LABELS[ing.aisle]}
                      </Text>
                      {ing.existingWarning ? (
                        <Badge label={ing.existingWarning} tone={isReopen ? "warning" : "primary"} />
                      ) : null}
                    </View>
                  </View>
                  <View style={st.ingredientRight}>
                    <Text variant="smallStrong" color={checked ? "text" : "textMuted"} tabular>
                      {formatGramsWithUnit(ing.grams)}
                    </Text>
                  </View>
                </Tappable>
              );
            })}
          </Card>
        </ScrollView>
      ) : (
        <View style={st.root}>
          <View style={st.topArea}>
            <TextField
              value={query}
              onChangeText={setQuery}
              placeholder="Search recipes, saved meals, or frequent…"
              leadingIcon="search"
              clearable
            />
            <View style={st.segmentedRow}>
              <Tappable
                label="Recipes tab"
                selected={tab === "recipes"}
                onPress={() => setTab("recipes")}
                style={[st.segmentBtn, tab === "recipes" ? st.segmentBtnActive : null]}
              >
                <Text variant="smallStrong" color={tab === "recipes" ? "primary" : "textMuted"} numberOfLines={1}>
                  Recipes ({filteredRecipes.length})
                </Text>
              </Tappable>
              <Tappable
                label="Saved Meals tab"
                selected={tab === "saved-meals"}
                onPress={() => setTab("saved-meals")}
                style={[st.segmentBtn, tab === "saved-meals" ? st.segmentBtnActive : null]}
              >
                <Text variant="smallStrong" color={tab === "saved-meals" ? "primary" : "textMuted"} numberOfLines={1}>
                  Saved ({filteredSavedMeals.length})
                </Text>
              </Tappable>
              <Tappable
                label="Frequent Meals tab"
                selected={tab === "frequent"}
                onPress={() => setTab("frequent")}
                style={[st.segmentBtn, tab === "frequent" ? st.segmentBtnActive : null]}
              >
                <Text variant="smallStrong" color={tab === "frequent" ? "primary" : "textMuted"} numberOfLines={1}>
                  Frequent ({filteredFrequentMeals.length})
                </Text>
              </Tappable>
            </View>
          </View>

          <ScrollView contentContainerStyle={st.scrollContent} keyboardShouldPersistTaps="handled">
            {tab === "recipes" ? (
              filteredRecipes.length > 0 ? (
                filteredRecipes.map((recipe) => {
                  const servingsCount = recipe.kind === "standard" ? recipe.servingsCount : recipe.bakers.unitCount;
                  const ingredientCount =
                    recipe.kind === "standard"
                      ? recipe.ingredients.length
                      : recipe.bakers.flours.length + (recipe.bakers.toppings?.length ?? 0);
                  return (
                    <Tappable
                      key={recipe.id}
                      label={`Select recipe ${recipe.name}`}
                      onPress={() => handleSelectTarget({ sourceKind: "recipe", recipe })}
                      style={st.mealRow}
                    >
                      <View style={st.mealTextCol}>
                        <Text variant="bodyStrong" numberOfLines={2}>
                          {recipe.name}
                        </Text>
                        <Text variant="caption" color="textMuted">
                          {servingsCount} {servingsCount === 1 ? "serving" : "servings"} · {ingredientCount}{" "}
                          {ingredientCount === 1 ? "ingredient" : "ingredients"}
                        </Text>
                      </View>
                      <Icon name="chevronRight" size={20} color="textMuted" />
                    </Tappable>
                  );
                })
              ) : (
                <Card tone="muted">
                  <Text variant="small" color="textMuted">
                    {query.trim() ? `No recipes match "${query.trim()}".` : "No saved recipes yet."}
                  </Text>
                </Card>
              )
            ) : tab === "saved-meals" ? (
              filteredSavedMeals.length > 0 ? (
                filteredSavedMeals.map((meal) => (
                  <Tappable
                    key={meal.id}
                    label={`Select saved meal ${meal.title}`}
                    onPress={() => handleSelectTarget({ sourceKind: "saved-meal", savedMeal: meal })}
                    style={st.mealRow}
                  >
                    <View style={st.mealTextCol}>
                      <Text variant="bodyStrong" numberOfLines={2}>
                        {meal.title}
                      </Text>
                      <Text variant="caption" color="textMuted" numberOfLines={1}>
                        {meal.items.map((i) => i.name).join(" · ")}
                      </Text>
                    </View>
                    <Icon name="chevronRight" size={20} color="textMuted" />
                  </Tappable>
                ))
              ) : (
                <Card tone="muted">
                  <Text variant="small" color="textMuted">
                    {query.trim() ? `No saved meals match "${query.trim()}".` : "No saved meals yet."}
                  </Text>
                </Card>
              )
            ) : filteredFrequentMeals.length > 0 ? (
              filteredFrequentMeals.map((meal) => (
                <Tappable
                  key={meal.id}
                  label={`Select frequent meal ${meal.title}`}
                  onPress={() => handleSelectTarget({ sourceKind: "frequent-meal", frequentMeal: meal })}
                  style={st.mealRow}
                >
                  <View style={st.mealTextCol}>
                    <Text variant="bodyStrong" numberOfLines={2}>
                      {meal.title}
                    </Text>
                    <Text variant="caption" color="textMuted" numberOfLines={1}>
                      {meal.items.map((i) => i.name).join(" · ")}
                    </Text>
                  </View>
                  <Icon name="chevronRight" size={20} color="textMuted" />
                </Tappable>
              ))
            ) : (
              <Card tone="muted">
                <Text variant="small" color="textMuted">
                  {query.trim() ? `No frequent meals match "${query.trim()}".` : "No frequent meals logged yet."}
                </Text>
              </Card>
            )}
          </ScrollView>
        </View>
      )}
    </Sheet>
  );
}
