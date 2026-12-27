import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  BAKERS_RECIPE_TEMPLATES,
  computeBakersDough,
  computeRecipeNutrition,
  convertYeastGrams,
  formatGrams,
  formatKcal,
  type BakersAddIn,
  type BakersFlourItem,
  type BakersRecipe,
  type BakersToppingsScope,
  type FoodItem,
  type PrefermentType,
  type RecentFood,
  type Recipe,
  type RecipeIngredient,
  type StandardRecipe,
  type YeastType,
} from "@diana/contracts";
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
  radius,
  space,
} from "@/ui";
import {
  createEmptyStandardRecipe,
  createRecipeFromBakersTemplate,
  formatPctClean,
  makeRecipeId,
  parseNumberInput,
  searchRecipeFoodCatalog,
} from "./recipeHelpers";

export type EditRecipeDraft =
  { kind: "new-standard" } | { kind: "new-bakers"; templateIndex?: number } | { kind: "edit"; recipe: Recipe };

export type EditRecipeSheetProps = {
  draft: EditRecipeDraft | null;
  recents: readonly RecentFood[];
  customFoods: readonly FoodItem[];
  onClose: () => void;
  onSave: (recipe: Recipe) => void;
};

const SERVING_LABELS: readonly string[] = ["serving", "bowl", "slice", "piece"];
const BAKERS_UNIT_LABELS: readonly string[] = ["pizza", "dough ball", "loaf"];
const YEAST_TYPES: readonly { value: YeastType; label: string }[] = [
  { value: "idy", label: "IDY" },
  { value: "ady", label: "ADY" },
  { value: "fresh", label: "Fresh" },
  { value: "none", label: "None" },
];
const PREFERMENT_TYPES: readonly { value: PrefermentType; label: string }[] = [
  { value: "none", label: "None" },
  { value: "poolish", label: "Poolish" },
  { value: "biga", label: "Biga" },
  { value: "levain", label: "Levain" },
];

const TEMPLATE_SHORT_LABELS: readonly string[] = [
  "Neapolitan Poolish",
  "Neapolitan Direct",
  "Biga Roman Pan",
  "Sourdough Country",
];

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xxxl,
  },
  row: {
    flexDirection: "row",
    gap: space.sm,
  },
  col: {
    flex: 1,
    minWidth: 0,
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
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xs,
  },
  segmentBtnActive: {
    backgroundColor: c.surface,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  searchHitRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingVertical: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  addMiniBtn: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    alignItems: "center",
    justifyContent: "center",
  },
  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
}));

export function EditRecipeSheet(props: EditRecipeSheetProps) {
  if (!props.draft) return null;
  const key =
    props.draft.kind === "edit"
      ? `edit-${props.draft.recipe.id}-${props.draft.recipe.updatedAt}`
      : props.draft.kind === "new-bakers"
        ? `new-bakers-${props.draft.templateIndex ?? 0}`
        : "new-standard";
  return <EditRecipeSheetContent key={key} {...props} draft={props.draft} />;
}

function EditRecipeSheetContent({
  draft,
  recents,
  customFoods,
  onClose,
  onSave,
}: Omit<EditRecipeSheetProps, "draft"> & { draft: EditRecipeDraft }) {
  const isBakers = draft.kind === "new-bakers" || (draft.kind === "edit" && draft.recipe.kind === "bakers");

  if (isBakers) {
    const initialBakers: BakersRecipe =
      draft.kind === "edit" && draft.recipe.kind === "bakers"
        ? draft.recipe
        : createRecipeFromBakersTemplate(
            draft.kind === "new-bakers" ? (draft.templateIndex ?? 0) : 0,
            new Date().toISOString(),
          );
    return (
      <BakersRecipeEditor
        initialRecipe={initialBakers}
        isNew={draft.kind !== "edit"}
        recents={recents}
        customFoods={customFoods}
        onClose={onClose}
        onSave={onSave}
      />
    );
  }

  const initialStandard: StandardRecipe =
    draft.kind === "edit" && draft.recipe.kind === "standard"
      ? draft.recipe
      : createEmptyStandardRecipe(new Date().toISOString());

  return (
    <StandardRecipeEditor
      initialRecipe={initialStandard}
      isNew={draft.kind !== "edit"}
      recents={recents}
      customFoods={customFoods}
      onClose={onClose}
      onSave={onSave}
    />
  );
}

function foodToRecipeIngredient(food: FoodItem, defaultGrams = 100): RecipeIngredient {
  const defaultServing = food.servings.find((s) => s.id === food.defaultServingId) ?? food.servings[0];
  const grams = defaultServing ? Math.max(1, Math.round(defaultServing.grams * food.defaultAmount)) : defaultGrams;
  return {
    id: makeRecipeId("ing"),
    foodId: food.id,
    name: food.name,
    ...(food.brand ? { brand: food.brand } : {}),
    source: food.source,
    per100g: { ...food.per100g },
    ...(food.glycemicIndex !== undefined ? { glycemicIndex: food.glycemicIndex } : {}),
    grams,
  };
}

function StandardRecipeEditor({
  initialRecipe,
  isNew,
  recents,
  customFoods,
  onClose,
  onSave,
}: {
  initialRecipe: StandardRecipe;
  isNew: boolean;
  recents: readonly RecentFood[];
  customFoods: readonly FoodItem[];
  onClose: () => void;
  onSave: (recipe: Recipe) => void;
}) {
  const st = useSt();
  const [name, setName] = useState(initialRecipe.name);
  const [notes, setNotes] = useState(initialRecipe.notes ?? "");
  const [servingsText, setServingsText] = useState(String(initialRecipe.servingsCount));
  const [servingLabel, setServingLabel] = useState(initialRecipe.servingLabel);
  const [cookedWeightText, setCookedWeightText] = useState(
    initialRecipe.cookedWeightGrams !== undefined ? String(initialRecipe.cookedWeightGrams) : "",
  );
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>(initialRecipe.ingredients);
  const [ingredientGramsDrafts, setIngredientGramsDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialRecipe.ingredients.map((ing) => [ing.id, String(ing.grams)])),
  );
  const [searchQuery, setSearchQuery] = useState("");

  const searchHits = useMemo(
    () => searchRecipeFoodCatalog(searchQuery, customFoods, recents, 10),
    [searchQuery, customFoods, recents],
  );

  const parsedServings = parseNumberInput(servingsText);
  const safeServings = parsedServings !== undefined && parsedServings > 0 ? parsedServings : 1;
  const cookedWeightProvided = cookedWeightText.trim().length > 0;
  const parsedCooked = parseNumberInput(cookedWeightText);
  const cookedWeightValid = !cookedWeightProvided || (parsedCooked !== undefined && parsedCooked > 0);
  const safeCooked = parsedCooked !== undefined && parsedCooked > 0 ? parsedCooked : undefined;

  const previewNutrition = useMemo(() => {
    if (ingredients.length === 0) return null;
    const draftRecipe: StandardRecipe = {
      kind: "standard",
      id: initialRecipe.id,
      name: name.trim() || "Recipe",
      ingredients,
      servingsCount: safeServings,
      servingLabel: servingLabel.trim() || "serving",
      ...(safeCooked !== undefined ? { cookedWeightGrams: safeCooked } : {}),
      updatedAt: initialRecipe.updatedAt,
    };
    return computeRecipeNutrition(draftRecipe);
  }, [ingredients, initialRecipe.id, initialRecipe.updatedAt, name, safeServings, servingLabel, safeCooked]);

  const updateIngredientGrams = (id: string, text: string) => {
    setIngredientGramsDrafts((prev) => ({ ...prev, [id]: text }));
    const parsed = parseNumberInput(text);
    if (parsed !== undefined && parsed > 0) {
      setIngredients((prev) => prev.map((ing) => (ing.id === id ? { ...ing, grams: parsed } : ing)));
    }
  };

  const addIngredient = (food: FoodItem) => {
    const nextIng = foodToRecipeIngredient(food);
    setIngredients((prev) => [...prev, nextIng]);
    setIngredientGramsDrafts((prev) => ({ ...prev, [nextIng.id]: String(nextIng.grams) }));
    setSearchQuery("");
  };

  const removeIngredient = (id: string) => {
    setIngredients((prev) => prev.filter((ing) => ing.id !== id));
    setIngredientGramsDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const allIngredientDraftsValid = ingredients.every((ing) => {
    const raw = ingredientGramsDrafts[ing.id] ?? String(ing.grams);
    const parsed = parseNumberInput(raw);
    return parsed !== undefined && parsed > 0;
  });

  const canSave =
    name.trim().length > 0 &&
    parsedServings !== undefined &&
    parsedServings > 0 &&
    cookedWeightValid &&
    ingredients.length > 0 &&
    allIngredientDraftsValid;

  const handleSave = () => {
    if (!canSave || parsedServings === undefined) return;
    const recipe: StandardRecipe = {
      kind: "standard",
      id: initialRecipe.id,
      name: name.trim(),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      ingredients,
      servingsCount: parsedServings,
      servingLabel: servingLabel.trim() || "serving",
      ...(safeCooked !== undefined ? { cookedWeightGrams: safeCooked } : {}),
      updatedAt: new Date().toISOString(),
    };
    onSave(recipe);
    onClose();
  };

  return (
    <Sheet
      visible
      variant="full"
      onClose={onClose}
      title={isNew ? "New Standard Recipe" : "Edit Recipe"}
      subtitle={`${ingredients.length} ${ingredients.length === 1 ? "ingredient" : "ingredients"}`}
      footer={<Button title="Save Recipe" icon="check" fullWidth disabled={!canSave} onPress={handleSave} />}
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        {previewNutrition ? (
          <Card tone="brand" style={{ gap: space.xs }}>
            <Text variant="smallStrong" color="primaryText">
              PER {(servingLabel.trim() || "serving").toUpperCase()} ({Math.round(previewNutrition.gramsPerServing)} g)
            </Text>
            <Text variant="metric" tabular>
              {formatKcal(previewNutrition.perServingMacros.kcal)} kcal
            </Text>
            <View style={st.macroRow}>
              <Badge label={`P ${formatGrams(previewNutrition.perServingMacros.protein)}g`} tone="protein" />
              <Badge label={`F ${formatGrams(previewNutrition.perServingMacros.fat)}g`} tone="fat" />
              <Badge label={`C ${formatGrams(previewNutrition.perServingMacros.carbs)}g`} tone="carbs" />
              <Badge label={`${formatKcal(previewNutrition.per100gMacros.kcal)} kcal / 100g`} tone="neutral" />
            </View>
          </Card>
        ) : null}

        <Card style={{ gap: space.md }}>
          <TextField
            label="Recipe Name"
            value={name}
            onChangeText={setName}
            placeholder="e.g. Kurczak z ryżem, Chili con carne"
            clearable
          />
          <TextField
            label="Notes (optional)"
            value={notes}
            onChangeText={setNotes}
            placeholder="Cooking tips, prep notes…"
            clearable
          />
          <View style={st.row}>
            <TextField
              label="Servings"
              value={servingsText}
              onChangeText={setServingsText}
              keyboardType="decimal-pad"
              style={st.col}
            />
            <TextField
              label="Cooked Weight (optional)"
              value={cookedWeightText}
              onChangeText={setCookedWeightText}
              keyboardType="decimal-pad"
              placeholder="Raw sum"
              suffix="g"
              style={st.col}
            />
          </View>
          <View style={{ gap: space.xs }}>
            <Text variant="smallStrong" color="textMuted">
              Serving Label
            </Text>
            <View style={st.chipWrap}>
              {SERVING_LABELS.map((lbl) => {
                const active = servingLabel === lbl;
                return (
                  <Tappable
                    key={lbl}
                    label={`Set serving label to ${lbl}`}
                    selected={active}
                    onPress={() => setServingLabel(lbl)}
                    style={[st.chip, active ? st.chipActive : null]}
                  >
                    <Text variant="caption" color={active ? "primary" : "text"}>
                      {lbl}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
            <TextField
              value={servingLabel}
              onChangeText={setServingLabel}
              placeholder="Custom label (e.g. portion, cup)"
            />
          </View>
        </Card>

        <Card style={{ gap: space.xs }}>
          <Text variant="smallStrong" color="textMuted">
            INGREDIENTS ({ingredients.length})
          </Text>
          {ingredients.length === 0 ? (
            <Text variant="small" color="textSubtle">
              Search and add ingredients below.
            </Text>
          ) : (
            ingredients.map((ing) => (
              <View key={ing.id} style={st.itemRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {ing.name}
                  </Text>
                  <Text variant="caption" color="textMuted" tabular>
                    {formatKcal(ing.per100g.kcal)} kcal / 100g
                  </Text>
                </View>
                <TextField
                  accessibilityLabel={`Grams for ${ing.name}`}
                  value={ingredientGramsDrafts[ing.id] ?? String(ing.grams)}
                  onChangeText={(txt) => updateIngredientGrams(ing.id, txt)}
                  keyboardType="decimal-pad"
                  suffix="g"
                  style={{ width: 96 }}
                />
                <IconButton
                  icon="close"
                  label={`Remove ${ing.name}`}
                  size={16}
                  color="danger"
                  onPress={() => removeIngredient(ing.id)}
                />
              </View>
            ))
          )}
        </Card>

        <Card style={{ gap: space.sm }}>
          <Text variant="smallStrong" color="textMuted">
            ADD INGREDIENT
          </Text>
          <TextField
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Szukaj: kurczak, ryż, oliwa, skyr…"
            leadingIcon="search"
            clearable
            returnKeyType="search"
          />
          {searchHits.map((food) => (
            <View key={food.id} style={st.searchHitRow}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="smallStrong" numberOfLines={1}>
                  {food.name}
                </Text>
                <Text variant="caption" color="textMuted" tabular>
                  {formatKcal(food.per100g.kcal)} kcal · P {formatGrams(food.per100g.protein)}g · F{" "}
                  {formatGrams(food.per100g.fat)}g · C {formatGrams(food.per100g.carbs)}g / 100g
                </Text>
              </View>
              <Tappable label={`Add ${food.name}`} onPress={() => addIngredient(food)} style={st.addMiniBtn}>
                <Icon name="plus" size={18} color="primary" />
              </Tappable>
            </View>
          ))}
        </Card>
      </ScrollView>
    </Sheet>
  );
}

function BakersRecipeEditor({
  initialRecipe,
  isNew,
  recents,
  customFoods,
  onClose,
  onSave,
}: {
  initialRecipe: BakersRecipe;
  isNew: boolean;
  recents: readonly RecentFood[];
  customFoods: readonly FoodItem[];
  onClose: () => void;
  onSave: (recipe: Recipe) => void;
}) {
  const st = useSt();
  const b0 = initialRecipe.bakers;

  const [name, setName] = useState(initialRecipe.name);
  const [notes, setNotes] = useState(initialRecipe.notes ?? "");
  const [unitCountText, setUnitCountText] = useState(String(b0.unitCount));
  const [unitWeightText, setUnitWeightText] = useState(String(b0.unitWeightGrams));
  const [unitLabel, setUnitLabel] = useState(b0.unitLabel);
  const [slicesText, setSlicesText] = useState(b0.slicesPerUnit !== undefined ? String(b0.slicesPerUnit) : "");
  const [cookedWeightText, setCookedWeightText] = useState(
    initialRecipe.cookedWeightGrams !== undefined ? String(initialRecipe.cookedWeightGrams) : "",
  );

  const [flours, setFlours] = useState<BakersFlourItem[]>(b0.flours);
  const [flourPctDrafts, setFlourPctDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(b0.flours.map((f) => [f.id, String(f.pct)])),
  );
  const [flourSearch, setFlourSearch] = useState("");

  const [hydrationText, setHydrationText] = useState(String(b0.hydrationPct));
  const [saltText, setSaltText] = useState(String(b0.saltPct));
  const [yeastPctText, setYeastPctText] = useState(String(b0.yeastPct));
  const [yeastType, setYeastType] = useState<YeastType>(b0.yeastType);
  const [oilPctText, setOilPctText] = useState(b0.oilPct !== undefined && b0.oilPct > 0 ? String(b0.oilPct) : "");
  const [sugarPctText, setSugarPctText] = useState(
    b0.sugarPct !== undefined && b0.sugarPct > 0 ? String(b0.sugarPct) : "",
  );
  const [bakeLossText, setBakeLossText] = useState(
    b0.bakeLossPct !== undefined ? String(b0.bakeLossPct) : isNew ? "12" : "",
  );

  const [prefType, setPrefType] = useState<PrefermentType>(b0.preferment.type);
  const [prefFlourPctText, setPrefFlourPctText] = useState(String(b0.preferment.flourPctOfTotal));
  const [prefHydrationText, setPrefHydrationText] = useState(String(b0.preferment.hydrationPct));
  const [prefYeastShareText, setPrefYeastShareText] = useState(String(b0.preferment.yeastSharePct));

  const [otherDoughIngredients, setOtherDoughIngredients] = useState<BakersAddIn[]>(b0.otherDoughIngredients ?? []);
  const [addInPctDrafts, setAddInPctDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries((b0.otherDoughIngredients ?? []).map((a) => [a.id, String(a.pct)])),
  );
  const [addInSearch, setAddInSearch] = useState("");

  const [toppingsScope, setToppingsScope] = useState<BakersToppingsScope>(b0.toppingsScope ?? "per-unit");
  const [toppings, setToppings] = useState<RecipeIngredient[]>(b0.toppings ?? []);
  const [toppingGramsDrafts, setToppingGramsDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries((b0.toppings ?? []).map((t) => [t.id, String(t.grams)])),
  );
  const [toppingSearch, setToppingSearch] = useState("");

  const applyTemplate = (index: number) => {
    const next = createRecipeFromBakersTemplate(index, new Date().toISOString());
    const nb = next.bakers;
    setName(next.name);
    setNotes(next.notes ?? "");
    setUnitCountText(String(nb.unitCount));
    setUnitWeightText(String(nb.unitWeightGrams));
    setUnitLabel(nb.unitLabel);
    setSlicesText(nb.slicesPerUnit !== undefined ? String(nb.slicesPerUnit) : "");
    setCookedWeightText(next.cookedWeightGrams !== undefined ? String(next.cookedWeightGrams) : "");
    setFlours(nb.flours);
    setFlourPctDrafts(Object.fromEntries(nb.flours.map((f) => [f.id, String(f.pct)])));
    setHydrationText(String(nb.hydrationPct));
    setSaltText(String(nb.saltPct));
    setYeastPctText(String(nb.yeastPct));
    setYeastType(nb.yeastType);
    setOilPctText(nb.oilPct !== undefined && nb.oilPct > 0 ? String(nb.oilPct) : "");
    setSugarPctText(nb.sugarPct !== undefined && nb.sugarPct > 0 ? String(nb.sugarPct) : "");
    setBakeLossText(nb.bakeLossPct !== undefined ? String(nb.bakeLossPct) : "12");
    setPrefType(nb.preferment.type);
    setPrefFlourPctText(String(nb.preferment.flourPctOfTotal));
    setPrefHydrationText(String(nb.preferment.hydrationPct));
    setPrefYeastShareText(String(nb.preferment.yeastSharePct));
    setOtherDoughIngredients(nb.otherDoughIngredients ?? []);
    setAddInPctDrafts(Object.fromEntries((nb.otherDoughIngredients ?? []).map((a) => [a.id, String(a.pct)])));
    setToppingsScope(nb.toppingsScope ?? "per-unit");
    setToppings(nb.toppings ?? []);
    setToppingGramsDrafts(Object.fromEntries((nb.toppings ?? []).map((t) => [t.id, String(t.grams)])));
  };

  const handleSelectYeastType = (nextType: YeastType) => {
    if (nextType === yeastType) return;
    if (yeastType !== "none" && nextType !== "none") {
      const currentPct = parseNumberInput(yeastPctText);
      if (currentPct !== undefined && currentPct > 0) {
        const converted = convertYeastGrams(currentPct, yeastType, nextType);
        const rounded = Math.round(converted * 100) / 100;
        setYeastPctText(String(rounded));
      }
    }
    setYeastType(nextType);
  };

  const flourSum = useMemo(
    () =>
      flours.reduce((sum, f) => {
        const parsed = parseNumberInput(flourPctDrafts[f.id] ?? String(f.pct));
        return sum + (parsed !== undefined && parsed > 0 ? parsed : 0);
      }, 0),
    [flours, flourPctDrafts],
  );
  const flourSumValid = Math.abs(flourSum - 100) <= 0.1;

  const flourHits = useMemo(
    () => searchRecipeFoodCatalog(flourSearch.trim() || "maka", customFoods, recents, 6),
    [flourSearch, customFoods, recents],
  );
  const addInHits = useMemo(
    () => searchRecipeFoodCatalog(addInSearch, customFoods, recents, 6),
    [addInSearch, customFoods, recents],
  );
  const toppingHits = useMemo(
    () => searchRecipeFoodCatalog(toppingSearch, customFoods, recents, 6),
    [toppingSearch, customFoods, recents],
  );

  const parsedUnitCount = parseNumberInput(unitCountText);
  const parsedUnitWeight = parseNumberInput(unitWeightText);
  const slicesProvided = slicesText.trim().length > 0;
  const parsedSlices = parseNumberInput(slicesText);
  const cookedWeightProvided = cookedWeightText.trim().length > 0;
  const parsedCookedWeight = parseNumberInput(cookedWeightText);
  const parsedHydration = parseNumberInput(hydrationText);
  const parsedSalt = parseNumberInput(saltText);
  const parsedYeastPct = parseNumberInput(yeastPctText);
  const oilProvided = oilPctText.trim().length > 0;
  const parsedOilPct = parseNumberInput(oilPctText);
  const sugarProvided = sugarPctText.trim().length > 0;
  const parsedSugarPct = parseNumberInput(sugarPctText);
  const bakeLossProvided = bakeLossText.trim().length > 0;
  const parsedBakeLoss = parseNumberInput(bakeLossText);
  const parsedPrefFlourPct = parseNumberInput(prefFlourPctText);
  const parsedPrefHydration = parseNumberInput(prefHydrationText);
  const parsedPrefYeastShare = parseNumberInput(prefYeastShareText);

  const builtConfig = useMemo(() => {
    const unitCount = parsedUnitCount ?? 1;
    const unitWeightGrams = parsedUnitWeight ?? 250;
    const hydrationPct = parsedHydration ?? 65;
    const saltPct = parsedSalt ?? 2.5;
    const yeastPct = yeastType === "none" ? 0 : (parsedYeastPct ?? 0);
    const prefFlourPct = prefType === "none" ? 0 : (parsedPrefFlourPct ?? 30);
    const prefHydrPct = parsedPrefHydration ?? 100;
    const prefYeastShare = parsedPrefYeastShare ?? 100;

    return {
      unitCount: Math.max(0.1, unitCount),
      unitWeightGrams: Math.max(1, unitWeightGrams),
      unitLabel: unitLabel.trim() || "pizza",
      ...(parsedSlices !== undefined && parsedSlices >= 1 ? { slicesPerUnit: Math.round(parsedSlices) } : {}),
      flours,
      hydrationPct: Math.max(0, Math.min(150, hydrationPct)),
      saltPct: Math.max(0, Math.min(10, saltPct)),
      yeastPct: Math.max(0, Math.min(20, yeastPct)),
      yeastType,
      ...(parsedOilPct !== undefined && parsedOilPct > 0 ? { oilPct: Math.min(30, parsedOilPct) } : {}),
      ...(parsedSugarPct !== undefined && parsedSugarPct > 0 ? { sugarPct: Math.min(30, parsedSugarPct) } : {}),
      ...(otherDoughIngredients.length > 0 ? { otherDoughIngredients } : {}),
      preferment: {
        type: prefType,
        flourPctOfTotal: Math.max(0, Math.min(100, prefFlourPct)),
        hydrationPct: Math.max(30, Math.min(150, prefHydrPct)),
        yeastSharePct: Math.max(0, Math.min(100, prefYeastShare)),
      },
      ...(parsedBakeLoss !== undefined && parsedBakeLoss >= 0 ? { bakeLossPct: Math.min(50, parsedBakeLoss) } : {}),
      ...(toppings.length > 0 ? { toppings, toppingsScope } : {}),
    };
  }, [
    parsedUnitCount,
    parsedUnitWeight,
    parsedSlices,
    unitLabel,
    flours,
    parsedHydration,
    parsedSalt,
    parsedYeastPct,
    yeastType,
    parsedOilPct,
    parsedSugarPct,
    otherDoughIngredients,
    parsedBakeLoss,
    prefType,
    parsedPrefFlourPct,
    parsedPrefHydration,
    parsedPrefYeastShare,
    toppings,
    toppingsScope,
  ]);

  const previewComputed = useMemo(
    () => (flours.length > 0 ? computeBakersDough(builtConfig) : null),
    [builtConfig, flours.length],
  );

  const addFlour = (food: FoodItem) => {
    const remaining = Math.max(10, Math.round((100 - flourSum) * 10) / 10);
    const nextPct = flours.length === 0 ? 100 : remaining;
    const nextFlour: BakersFlourItem = {
      id: makeRecipeId("flour"),
      foodId: food.id,
      name: food.name,
      per100g: { ...food.per100g },
      ...(food.glycemicIndex !== undefined ? { glycemicIndex: food.glycemicIndex } : {}),
      pct: nextPct,
    };
    setFlours((prev) => [...prev, nextFlour]);
    setFlourPctDrafts((prev) => ({ ...prev, [nextFlour.id]: String(nextFlour.pct) }));
    setFlourSearch("");
  };

  const updateFlourPct = (id: string, txt: string) => {
    setFlourPctDrafts((prev) => ({ ...prev, [id]: txt }));
    const parsed = parseNumberInput(txt);
    if (parsed !== undefined && parsed > 0 && parsed <= 100) {
      setFlours((prev) => prev.map((f) => (f.id === id ? { ...f, pct: parsed } : f)));
    }
  };

  const removeFlour = (id: string) => {
    setFlours((prev) => prev.filter((f) => f.id !== id));
    setFlourPctDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const addDoughAddIn = (food: FoodItem) => {
    const nextAddIn: BakersAddIn = {
      id: makeRecipeId("addin"),
      foodId: food.id,
      name: food.name,
      per100g: { ...food.per100g },
      ...(food.glycemicIndex !== undefined ? { glycemicIndex: food.glycemicIndex } : {}),
      pct: 5,
    };
    setOtherDoughIngredients((prev) => [...prev, nextAddIn]);
    setAddInPctDrafts((prev) => ({ ...prev, [nextAddIn.id]: String(nextAddIn.pct) }));
    setAddInSearch("");
  };

  const updateDoughAddInPct = (id: string, txt: string) => {
    setAddInPctDrafts((prev) => ({ ...prev, [id]: txt }));
    const parsed = parseNumberInput(txt);
    if (parsed !== undefined && parsed >= 0 && parsed <= 100) {
      setOtherDoughIngredients((prev) => prev.map((a) => (a.id === id ? { ...a, pct: parsed } : a)));
    }
  };

  const removeDoughAddIn = (id: string) => {
    setOtherDoughIngredients((prev) => prev.filter((a) => a.id !== id));
    setAddInPctDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const addTopping = (food: FoodItem) => {
    const nextTop = foodToRecipeIngredient(food, 50);
    setToppings((prev) => [...prev, nextTop]);
    setToppingGramsDrafts((prev) => ({ ...prev, [nextTop.id]: String(nextTop.grams) }));
    setToppingSearch("");
  };

  const updateToppingGrams = (id: string, txt: string) => {
    setToppingGramsDrafts((prev) => ({ ...prev, [id]: txt }));
    const parsed = parseNumberInput(txt);
    if (parsed !== undefined && parsed > 0) {
      setToppings((prev) => prev.map((t) => (t.id === id ? { ...t, grams: parsed } : t)));
    }
  };

  const removeTopping = (id: string) => {
    setToppings((prev) => prev.filter((t) => t.id !== id));
    setToppingGramsDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const validationHint = useMemo<string | null>(() => {
    if (name.trim().length === 0) return "Enter a recipe name.";
    if (parsedUnitCount === undefined || parsedUnitCount <= 0) return "Unit count must be greater than 0.";
    if (parsedUnitWeight === undefined || parsedUnitWeight <= 0) return "Unit weight must be greater than 0 g.";
    if (slicesProvided && (parsedSlices === undefined || !Number.isInteger(parsedSlices) || parsedSlices < 1)) {
      return "Slices per unit must be a whole number ≥ 1.";
    }
    if (cookedWeightProvided && (parsedCookedWeight === undefined || parsedCookedWeight <= 0)) {
      return "Cooked weight must be greater than 0 g.";
    }
    if (flours.length === 0) return "Add at least one flour.";
    const allFloursValid = flours.every((f) => {
      const parsed = parseNumberInput(flourPctDrafts[f.id] ?? String(f.pct));
      return parsed !== undefined && parsed > 0 && parsed <= 100;
    });
    if (!allFloursValid) return "Each flour percentage must be between 0% and 100%.";
    if (!flourSumValid) return "Flour percentages must total 100%.";
    if (parsedHydration === undefined || parsedHydration < 0 || parsedHydration > 150) {
      return "Hydration must be between 0% and 150%.";
    }
    if (parsedSalt === undefined || parsedSalt < 0 || parsedSalt > 10) {
      return "Salt must be between 0% and 10%.";
    }
    if (yeastType !== "none" && (parsedYeastPct === undefined || parsedYeastPct < 0 || parsedYeastPct > 20)) {
      return "Yeast must be between 0% and 20%.";
    }
    if (oilProvided && (parsedOilPct === undefined || parsedOilPct < 0 || parsedOilPct > 30)) {
      return "Oil must be between 0% and 30%.";
    }
    if (sugarProvided && (parsedSugarPct === undefined || parsedSugarPct < 0 || parsedSugarPct > 30)) {
      return "Sugar must be between 0% and 30%.";
    }
    if (bakeLossProvided && (parsedBakeLoss === undefined || parsedBakeLoss < 0 || parsedBakeLoss > 50)) {
      return "Bake loss must be between 0% and 50%.";
    }
    if (prefType !== "none") {
      if (parsedPrefFlourPct === undefined || parsedPrefFlourPct < 0 || parsedPrefFlourPct > 100) {
        return "Preferment flour % must be between 0% and 100%.";
      }
      if (parsedPrefHydration === undefined || parsedPrefHydration < 30 || parsedPrefHydration > 150) {
        return "Preferment hydration must be between 30% and 150%.";
      }
      if (parsedPrefYeastShare === undefined || parsedPrefYeastShare < 0 || parsedPrefYeastShare > 100) {
        return "Preferment yeast share must be between 0% and 100%.";
      }
    }
    const allAddInsValid = otherDoughIngredients.every((a) => {
      const parsed = parseNumberInput(addInPctDrafts[a.id] ?? String(a.pct));
      return parsed !== undefined && parsed >= 0 && parsed <= 100;
    });
    if (!allAddInsValid) return "Dough add-in percentages must be between 0% and 100%.";
    const allToppingsValid = toppings.every((t) => {
      const parsed = parseNumberInput(toppingGramsDrafts[t.id] ?? String(t.grams));
      return parsed !== undefined && parsed > 0;
    });
    if (!allToppingsValid) return "Topping weights must be greater than 0 g.";
    return null;
  }, [
    name,
    parsedUnitCount,
    parsedUnitWeight,
    slicesProvided,
    parsedSlices,
    cookedWeightProvided,
    parsedCookedWeight,
    flours,
    flourPctDrafts,
    flourSumValid,
    parsedHydration,
    parsedSalt,
    yeastType,
    parsedYeastPct,
    oilProvided,
    parsedOilPct,
    sugarProvided,
    parsedSugarPct,
    bakeLossProvided,
    parsedBakeLoss,
    prefType,
    parsedPrefFlourPct,
    parsedPrefHydration,
    parsedPrefYeastShare,
    otherDoughIngredients,
    addInPctDrafts,
    toppings,
    toppingGramsDrafts,
  ]);

  const canSave = validationHint === null;

  const handleSave = () => {
    if (!canSave) return;
    const recipe: BakersRecipe = {
      kind: "bakers",
      id: initialRecipe.id,
      name: name.trim(),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      bakers: builtConfig,
      ...(parsedCookedWeight !== undefined && parsedCookedWeight > 0 ? { cookedWeightGrams: parsedCookedWeight } : {}),
      updatedAt: new Date().toISOString(),
    };
    onSave(recipe);
    onClose();
  };

  return (
    <Sheet
      visible
      variant="full"
      onClose={onClose}
      title={isNew ? "New Baker's Recipe" : "Edit Baker's Formula"}
      subtitle={`${formatPctClean(builtConfig.hydrationPct)}% hydr · ${builtConfig.unitCount} × ${Math.round(builtConfig.unitWeightGrams)} g`}
      footer={
        <View style={{ gap: space.xs }}>
          {validationHint ? (
            <Text variant="caption" color="warning" style={{ textAlign: "center" }}>
              {validationHint}
            </Text>
          ) : null}
          <Button title="Save Recipe" icon="check" fullWidth disabled={!canSave} onPress={handleSave} />
        </View>
      }
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        {isNew ? (
          <Card style={{ gap: space.xs }}>
            <Text variant="smallStrong" color="textMuted">
              STARTER TEMPLATES
            </Text>
            <View style={st.chipWrap}>
              {BAKERS_RECIPE_TEMPLATES.map((tpl, idx) => (
                <Tappable
                  key={tpl.id}
                  label={`Load ${tpl.name} template`}
                  onPress={() => applyTemplate(idx)}
                  style={st.chip}
                >
                  <Text variant="caption" color="primaryText">
                    {TEMPLATE_SHORT_LABELS[idx] ?? tpl.name}
                  </Text>
                </Tappable>
              ))}
            </View>
          </Card>
        ) : null}

        {previewComputed ? (
          <Card tone="brand" style={{ gap: space.xs }}>
            <View style={st.sectionHeader}>
              <Text variant="smallStrong" color="primaryText">
                PER {(unitLabel.trim() || "pizza").toUpperCase()}
              </Text>
              <Badge label={`${Math.round(previewComputed.totalDoughGrams)} g total dough`} tone="primary" />
            </View>
            <Text variant="metric" tabular>
              {formatKcal(previewComputed.fullMacros.perUnit.kcal)} kcal
            </Text>
            <View style={st.macroRow}>
              <Badge label={`P ${formatGrams(previewComputed.fullMacros.perUnit.protein)}g`} tone="protein" />
              <Badge label={`F ${formatGrams(previewComputed.fullMacros.perUnit.fat)}g`} tone="fat" />
              <Badge label={`C ${formatGrams(previewComputed.fullMacros.perUnit.carbs)}g`} tone="carbs" />
            </View>
          </Card>
        ) : null}

        <Card style={{ gap: space.md }}>
          <TextField label="Recipe Name" value={name} onChangeText={setName} placeholder="Neapolitan Pizza" clearable />
          <TextField
            label="Notes (optional)"
            value={notes}
            onChangeText={setNotes}
            placeholder="Fermentation schedule, oven temp…"
            clearable
          />
          <View style={st.row}>
            <TextField
              label="Unit Count"
              value={unitCountText}
              onChangeText={setUnitCountText}
              keyboardType="decimal-pad"
              style={st.col}
            />
            <TextField
              label="Unit Weight"
              value={unitWeightText}
              onChangeText={setUnitWeightText}
              keyboardType="decimal-pad"
              suffix="g"
              style={st.col}
            />
            <TextField
              label="Slices / Unit"
              value={slicesText}
              onChangeText={setSlicesText}
              keyboardType="number-pad"
              placeholder="8"
              style={st.col}
            />
          </View>
          <View style={{ gap: space.xs }}>
            <Text variant="smallStrong" color="textMuted">
              Unit Label
            </Text>
            <View style={st.chipWrap}>
              {BAKERS_UNIT_LABELS.map((lbl) => {
                const active = unitLabel === lbl;
                return (
                  <Tappable
                    key={lbl}
                    label={`Set unit label to ${lbl}`}
                    selected={active}
                    onPress={() => setUnitLabel(lbl)}
                    style={[st.chip, active ? st.chipActive : null]}
                  >
                    <Text variant="caption" color={active ? "primary" : "text"}>
                      {lbl}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
            <TextField value={unitLabel} onChangeText={setUnitLabel} placeholder="pizza, dough ball, loaf" />
          </View>
          <TextField
            label="Cooked Weight (optional)"
            value={cookedWeightText}
            onChangeText={setCookedWeightText}
            keyboardType="decimal-pad"
            placeholder="Auto (from bake loss)"
            suffix="g"
          />
        </Card>

        <Card style={{ gap: space.sm }}>
          <View style={st.sectionHeader}>
            <Text variant="smallStrong" color="textMuted">
              FLOURS (TOTAL MUST BE 100%)
            </Text>
            <Badge label={`${formatPctClean(flourSum)}%`} tone={flourSumValid ? "success" : "warning"} />
          </View>
          {flours.map((flour) => (
            <View key={flour.id} style={st.itemRow}>
              <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
                {flour.name}
              </Text>
              <TextField
                accessibilityLabel={`Percentage for ${flour.name}`}
                value={flourPctDrafts[flour.id] ?? String(flour.pct)}
                onChangeText={(txt) => updateFlourPct(flour.id, txt)}
                keyboardType="decimal-pad"
                suffix="%"
                style={{ width: 88 }}
              />
              <IconButton
                icon="close"
                label={`Remove ${flour.name}`}
                size={16}
                color="danger"
                disabled={flours.length <= 1}
                onPress={() => removeFlour(flour.id)}
              />
            </View>
          ))}
          <TextField
            value={flourSearch}
            onChangeText={setFlourSearch}
            placeholder="Add flour: mąka 00, żytnia, semolina…"
            leadingIcon="search"
            clearable
          />
          {flourHits.map((food) => (
            <View key={food.id} style={st.searchHitRow}>
              <Text variant="smallStrong" style={{ flex: 1 }} numberOfLines={1}>
                {food.name}
              </Text>
              <Tappable label={`Add flour ${food.name}`} onPress={() => addFlour(food)} style={st.addMiniBtn}>
                <Icon name="plus" size={18} color="primary" />
              </Tappable>
            </View>
          ))}
        </Card>

        <Card style={{ gap: space.md }}>
          <Text variant="smallStrong" color="textMuted">
            DOUGH PERCENTAGES (% OF TOTAL FLOUR)
          </Text>
          <View style={st.row}>
            <TextField
              label="Hydration"
              value={hydrationText}
              onChangeText={setHydrationText}
              keyboardType="decimal-pad"
              suffix="%"
              style={st.col}
            />
            <TextField
              label="Salt"
              value={saltText}
              onChangeText={setSaltText}
              keyboardType="decimal-pad"
              suffix="%"
              style={st.col}
            />
            <TextField
              label="Yeast"
              value={yeastPctText}
              onChangeText={setYeastPctText}
              keyboardType="decimal-pad"
              suffix="%"
              style={st.col}
            />
          </View>

          <View style={{ gap: space.xs }}>
            <Text variant="smallStrong" color="textMuted">
              Yeast Type
            </Text>
            <View style={st.segmented}>
              {YEAST_TYPES.map((opt) => {
                const active = yeastType === opt.value;
                return (
                  <Tappable
                    key={opt.value}
                    label={`Yeast type ${opt.label}`}
                    selected={active}
                    onPress={() => handleSelectYeastType(opt.value)}
                    style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
                  >
                    <Text variant="smallStrong" color={active ? "primary" : "textMuted"}>
                      {opt.label}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
          </View>

          <View style={st.row}>
            <TextField
              label="Oil (opt)"
              value={oilPctText}
              onChangeText={setOilPctText}
              keyboardType="decimal-pad"
              placeholder="0"
              suffix="%"
              style={st.col}
            />
            <TextField
              label="Sugar (opt)"
              value={sugarPctText}
              onChangeText={setSugarPctText}
              keyboardType="decimal-pad"
              placeholder="0"
              suffix="%"
              style={st.col}
            />
            <TextField
              label="Bake Loss"
              value={bakeLossText}
              onChangeText={setBakeLossText}
              keyboardType="decimal-pad"
              placeholder="12"
              suffix="%"
              style={st.col}
            />
          </View>
        </Card>

        <Card style={{ gap: space.md }}>
          <Text variant="smallStrong" color="textMuted">
            PREFERMENT
          </Text>
          <View style={st.segmented}>
            {PREFERMENT_TYPES.map((opt) => {
              const active = prefType === opt.value;
              return (
                <Tappable
                  key={opt.value}
                  label={`Preferment ${opt.label}`}
                  selected={active}
                  onPress={() => {
                    setPrefType(opt.value);
                    if (opt.value === "poolish") {
                      if ((parseNumberInput(prefFlourPctText) ?? 0) === 0) setPrefFlourPctText("30");
                      setPrefHydrationText("100");
                      setPrefYeastShareText("100");
                    } else if (opt.value === "biga") {
                      if ((parseNumberInput(prefFlourPctText) ?? 0) === 0) setPrefFlourPctText("50");
                      setPrefHydrationText("50");
                      setPrefYeastShareText("100");
                    } else if (opt.value === "levain") {
                      if ((parseNumberInput(prefFlourPctText) ?? 0) === 0) setPrefFlourPctText("20");
                      setPrefHydrationText("100");
                      setPrefYeastShareText("0");
                    }
                  }}
                  style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
                >
                  <Text variant="smallStrong" color={active ? "primary" : "textMuted"}>
                    {opt.label}
                  </Text>
                </Tappable>
              );
            })}
          </View>

          {prefType !== "none" ? (
            <View style={st.row}>
              <TextField
                label="Flour % of total"
                value={prefFlourPctText}
                onChangeText={setPrefFlourPctText}
                keyboardType="decimal-pad"
                suffix="%"
                style={st.col}
              />
              <TextField
                label="Pref. Hydration"
                value={prefHydrationText}
                onChangeText={setPrefHydrationText}
                keyboardType="decimal-pad"
                suffix="%"
                style={st.col}
              />
              <TextField
                label="Yeast Share"
                value={prefYeastShareText}
                onChangeText={setPrefYeastShareText}
                keyboardType="decimal-pad"
                suffix="%"
                style={st.col}
              />
            </View>
          ) : null}
        </Card>

        <Card style={{ gap: space.sm }}>
          <Text variant="smallStrong" color="textMuted">
            DOUGH ADD-INS (% OF TOTAL FLOUR, OPTIONAL)
          </Text>
          {otherDoughIngredients.map((addIn) => (
            <View key={addIn.id} style={st.itemRow}>
              <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
                {addIn.name}
              </Text>
              <TextField
                accessibilityLabel={`Percentage for ${addIn.name}`}
                value={addInPctDrafts[addIn.id] ?? String(addIn.pct)}
                onChangeText={(txt) => updateDoughAddInPct(addIn.id, txt)}
                keyboardType="decimal-pad"
                suffix="%"
                style={{ width: 88 }}
              />
              <IconButton
                icon="close"
                label={`Remove ${addIn.name}`}
                size={16}
                color="danger"
                onPress={() => removeDoughAddIn(addIn.id)}
              />
            </View>
          ))}
          <TextField
            value={addInSearch}
            onChangeText={setAddInSearch}
            placeholder="Add dough add-in: miód, masło, mleko, oliwki…"
            leadingIcon="search"
            clearable
          />
          {addInHits.map((food) => (
            <View key={food.id} style={st.searchHitRow}>
              <Text variant="smallStrong" style={{ flex: 1 }} numberOfLines={1}>
                {food.name}
              </Text>
              <Tappable
                label={`Add dough add-in ${food.name}`}
                onPress={() => addDoughAddIn(food)}
                style={st.addMiniBtn}
              >
                <Icon name="plus" size={18} color="primary" />
              </Tappable>
            </View>
          ))}
        </Card>

        <Card style={{ gap: space.sm }}>
          <Text variant="smallStrong" color="textMuted">
            TOPPINGS (OPTIONAL)
          </Text>
          <View style={st.segmented}>
            <Tappable
              label="Toppings per unit"
              selected={toppingsScope === "per-unit"}
              onPress={() => setToppingsScope("per-unit")}
              style={[st.segmentBtn, toppingsScope === "per-unit" ? st.segmentBtnActive : null]}
            >
              <Text variant="smallStrong" color={toppingsScope === "per-unit" ? "primary" : "textMuted"}>
                Per {unitLabel.trim() || "unit"}
              </Text>
            </Tappable>
            <Tappable
              label="Toppings for whole batch"
              selected={toppingsScope === "whole-batch"}
              onPress={() => setToppingsScope("whole-batch")}
              style={[st.segmentBtn, toppingsScope === "whole-batch" ? st.segmentBtnActive : null]}
            >
              <Text variant="smallStrong" color={toppingsScope === "whole-batch" ? "primary" : "textMuted"}>
                Whole batch
              </Text>
            </Tappable>
          </View>

          {toppings.map((top) => (
            <View key={top.id} style={st.itemRow}>
              <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
                {top.name}
              </Text>
              <TextField
                accessibilityLabel={`Grams for ${top.name}`}
                value={toppingGramsDrafts[top.id] ?? String(top.grams)}
                onChangeText={(txt) => updateToppingGrams(top.id, txt)}
                keyboardType="decimal-pad"
                suffix="g"
                style={{ width: 88 }}
              />
              <IconButton
                icon="close"
                label={`Remove ${top.name}`}
                size={16}
                color="danger"
                onPress={() => removeTopping(top.id)}
              />
            </View>
          ))}

          <TextField
            value={toppingSearch}
            onChangeText={setToppingSearch}
            placeholder="Add topping: passata, mozzarella, oliwa…"
            leadingIcon="search"
            clearable
          />
          {toppingHits.map((food) => (
            <View key={food.id} style={st.searchHitRow}>
              <Text variant="smallStrong" style={{ flex: 1 }} numberOfLines={1}>
                {food.name}
              </Text>
              <Tappable label={`Add topping ${food.name}`} onPress={() => addTopping(food)} style={st.addMiniBtn}>
                <Icon name="plus" size={18} color="primary" />
              </Tappable>
            </View>
          ))}
        </Card>
      </ScrollView>
    </Sheet>
  );
}
