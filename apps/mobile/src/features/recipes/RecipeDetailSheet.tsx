import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  computeBakersDough,
  computeRecipeNutrition,
  convertYeastGrams,
  formatGrams,
  formatKcal,
  roundKcal,
  scaleStandardRecipe,
  type BakersRecipe,
  type PrefermentType,
  type Recipe,
  type StandardRecipe,
  type StandardRecipeScaleMode,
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
  formatCountClean,
  formatGramsClean,
  formatPctClean,
  parseNumberInput,
  pluralizeUnitLabel,
} from "./recipeHelpers";

export type RecipeDetailSheetProps = {
  visible: boolean;
  recipe: Recipe | null;
  onClose: () => void;
  onLog: (recipe: Recipe) => void;
  onEdit: (recipe: Recipe) => void;
  onExportCsv: (recipe: Recipe) => void;
  onDuplicate: (recipe: Recipe) => void;
  onDelete: (recipeId: string) => void;
  onSaveScaled?: (recipe: StandardRecipe) => void;
};

const SCALE_PRESETS: readonly number[] = [0.5, 1, 1.5, 2];

const YEAST_OPTIONS: readonly { value: Exclude<YeastType, "none">; label: string }[] = [
  { value: "idy", label: "IDY" },
  { value: "ady", label: "ADY" },
  { value: "fresh", label: "Fresh" },
];

const PREFERMENT_OPTIONS: readonly { value: PrefermentType; label: string }[] = [
  { value: "none", label: "Direct" },
  { value: "poolish", label: "Poolish" },
  { value: "biga", label: "Biga" },
  { value: "levain", label: "Levain" },
];

function defaultPrefermentPreset(type: PrefermentType): {
  flourPctOfTotal: number;
  hydrationPct: number;
  yeastSharePct: number;
} {
  switch (type) {
    case "poolish":
      return { flourPctOfTotal: 30, hydrationPct: 100, yeastSharePct: 100 };
    case "biga":
      return { flourPctOfTotal: 50, hydrationPct: 50, yeastSharePct: 100 };
    case "levain":
      return { flourPctOfTotal: 20, hydrationPct: 100, yeastSharePct: 0 };
    case "none":
      return { flourPctOfTotal: 0, hydrationPct: 100, yeastSharePct: 100 };
  }
}

function prefermentDisplayName(type: PrefermentType): string {
  switch (type) {
    case "poolish":
      return "Poolish";
    case "biga":
      return "Biga";
    case "levain":
      return "Levain";
    case "none":
      return "Direct";
  }
}

function capitalizeWord(word: string): string {
  const trimmed = word.trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xxxl,
  },
  actionStrip: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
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
  kpiStrip: {
    flexDirection: "row",
    gap: space.sm,
  },
  kpiBox: {
    flex: 1,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: 2,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  anchorRow: {
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    gap: space.xs,
    marginTop: space.xs,
  },
  anchorControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  nutritionBlock: {
    gap: space.xs,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  footerRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  stepperRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  stepperBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
    paddingHorizontal: space.xs,
  },
  stageHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  formulaHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    flexWrap: "wrap",
  },
  deleteConfirmCard: {
    borderColor: c.danger,
    gap: space.sm,
  },
  deleteConfirmActions: {
    flexDirection: "row",
    gap: space.sm,
  },
}));

export function RecipeDetailSheet(props: RecipeDetailSheetProps) {
  if (!props.visible || !props.recipe) return null;
  return (
    <RecipeDetailSheetContent key={`${props.recipe.id}-${props.recipe.updatedAt}`} {...props} recipe={props.recipe} />
  );
}

function RecipeDetailSheetContent({
  recipe,
  onClose,
  onLog,
  onEdit,
  onExportCsv,
  onDuplicate,
  onDelete,
  onSaveScaled,
}: Omit<RecipeDetailSheetProps, "recipe" | "visible"> & { recipe: Recipe }) {
  const st = useSt();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleConfirmDelete = () => {
    onDelete(recipe.id);
    onClose();
  };

  if (recipe.kind === "standard") {
    return (
      <StandardRecipeDetail
        recipe={recipe}
        st={st}
        confirmDelete={confirmDelete}
        onClose={onClose}
        onLog={onLog}
        onEdit={onEdit}
        onExportCsv={onExportCsv}
        onDuplicate={onDuplicate}
        onRequestDelete={() => setConfirmDelete(true)}
        onCancelDelete={() => setConfirmDelete(false)}
        onConfirmDelete={handleConfirmDelete}
        onSaveScaled={onSaveScaled}
      />
    );
  }

  return (
    <BakersRecipeDetail
      recipe={recipe}
      st={st}
      confirmDelete={confirmDelete}
      onClose={onClose}
      onLog={onLog}
      onEdit={onEdit}
      onExportCsv={onExportCsv}
      onDuplicate={onDuplicate}
      onRequestDelete={() => setConfirmDelete(true)}
      onCancelDelete={() => setConfirmDelete(false)}
      onConfirmDelete={handleConfirmDelete}
    />
  );
}

function DeleteConfirmCard({
  recipeName,
  st,
  onCancel,
  onConfirm,
}: {
  recipeName: string;
  st: ReturnType<typeof useSt>;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Card tone="muted" style={st.deleteConfirmCard}>
      <Text variant="bodyStrong" color="danger">
        Delete this recipe?
      </Text>
      <Text variant="small" color="textMuted">
        Remove &ldquo;{recipeName}&rdquo; from your recipes? This cannot be undone.
      </Text>
      <View style={st.deleteConfirmActions}>
        <Button title="Cancel" variant="outline" size="sm" onPress={onCancel} style={{ flex: 1 }} />
        <Button
          title="Confirm Delete"
          icon="trash"
          variant="danger"
          size="sm"
          onPress={onConfirm}
          style={{ flex: 1 }}
        />
      </View>
    </Card>
  );
}

function StandardRecipeDetail({
  recipe,
  st,
  confirmDelete,
  onClose,
  onLog,
  onEdit,
  onExportCsv,
  onDuplicate,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onSaveScaled,
}: {
  recipe: StandardRecipe;
  st: ReturnType<typeof useSt>;
  confirmDelete: boolean;
  onClose: () => void;
  onLog: (recipe: Recipe) => void;
  onEdit: (recipe: Recipe) => void;
  onExportCsv: (recipe: Recipe) => void;
  onDuplicate: (recipe: Recipe) => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  onSaveScaled?: (recipe: StandardRecipe) => void;
}) {
  const [scaleMode, setScaleMode] = useState<StandardRecipeScaleMode>({ kind: "multiplier", value: 1 });
  const [anchorIngredientId, setAnchorIngredientId] = useState<string | null>(null);
  const [anchorGramsText, setAnchorGramsText] = useState("");

  const scaled = useMemo(() => scaleStandardRecipe(recipe, scaleMode), [recipe, scaleMode]);
  const scaledRecipe = useMemo<StandardRecipe>(
    () => ({
      ...recipe,
      ingredients: scaled.ingredients,
      servingsCount: scaled.servingsCount,
      ...(scaled.cookedWeightGrams !== undefined ? { cookedWeightGrams: scaled.cookedWeightGrams } : {}),
    }),
    [recipe, scaled],
  );

  const nutrition = useMemo(() => computeRecipeNutrition(scaledRecipe), [scaledRecipe]);
  const isScaled = Math.abs(scaled.multiplier - 1) > 0.001;

  const openAnchorEditor = (ingredientId: string, currentGrams: number) => {
    if (anchorIngredientId === ingredientId) {
      setAnchorIngredientId(null);
      return;
    }
    setAnchorIngredientId(ingredientId);
    setAnchorGramsText(String(Math.round(currentGrams * 10) / 10));
  };

  const applyAnchor = (ingredientId: string) => {
    const parsed = parseNumberInput(anchorGramsText);
    if (parsed !== undefined && parsed > 0) {
      setScaleMode({ kind: "anchor", ingredientId, grams: parsed });
    }
    setAnchorIngredientId(null);
  };

  const handleSaveScaled = () => {
    if (!onSaveScaled || !isScaled) return;
    onSaveScaled({
      ...scaledRecipe,
      updatedAt: new Date().toISOString(),
    });
    setScaleMode({ kind: "multiplier", value: 1 });
  };

  return (
    <Sheet
      visible
      variant="full"
      onClose={onClose}
      title={recipe.name}
      subtitle={`${formatCountClean(scaled.servingsCount)} ${pluralizeUnitLabel(recipe.servingLabel, scaled.servingsCount)}${isScaled ? ` · ${formatCountClean(scaled.multiplier)}× batch` : ""}`}
      footer={
        <View style={st.footerRow}>
          <Button
            title="Edit Recipe"
            icon="pencil"
            variant="outline"
            onPress={() => onEdit(recipe)}
            style={{ flex: 1 }}
          />
          <Button
            title="Log to Food Log"
            icon="plus"
            variant="primary"
            onPress={() => onLog(scaledRecipe)}
            style={{ flex: 1.3 }}
          />
        </View>
      }
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        <View style={st.actionStrip}>
          <Button title="Export CSV" icon="download" variant="outline" size="sm" onPress={() => onExportCsv(recipe)} />
          <Button title="Duplicate" icon="copy" variant="outline" size="sm" onPress={() => onDuplicate(recipe)} />
          <Button title="Delete" icon="trash" variant="danger" size="sm" onPress={onRequestDelete} />
        </View>

        {confirmDelete ? (
          <DeleteConfirmCard recipeName={recipe.name} st={st} onCancel={onCancelDelete} onConfirm={onConfirmDelete} />
        ) : null}

        {recipe.notes ? (
          <Card tone="muted">
            <Text variant="small" color="textBody">
              {recipe.notes}
            </Text>
          </Card>
        ) : null}

        <Card style={{ gap: space.sm }}>
          <View style={st.stageHeader}>
            <Text variant="smallStrong" color="textMuted">
              BATCH SCALER
            </Text>
            {isScaled ? <Badge label={`${formatCountClean(scaled.multiplier)}×`} tone="primary" /> : null}
          </View>
          <View style={st.segmented}>
            {SCALE_PRESETS.map((preset) => {
              const active = scaleMode.kind === "multiplier" && Math.abs(scaleMode.value - preset) < 0.001;
              return (
                <Tappable
                  key={preset}
                  label={`Scale batch to ${preset}x`}
                  selected={active}
                  onPress={() => {
                    setScaleMode({ kind: "multiplier", value: preset });
                    setAnchorIngredientId(null);
                  }}
                  style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
                >
                  <Text variant="smallStrong" color={active ? "primary" : "textMuted"} tabular>
                    {preset}×
                  </Text>
                </Tappable>
              );
            })}
          </View>
          <Text variant="caption" color="textMuted">
            Tap any ingredient below to scale the whole batch to what you have on hand.
          </Text>
          {isScaled && onSaveScaled ? (
            <Button
              title="Save scaled as default"
              icon="check"
              variant="secondary"
              size="sm"
              onPress={handleSaveScaled}
            />
          ) : null}
        </Card>

        <View style={st.kpiStrip}>
          <View style={st.kpiBox}>
            <Text variant="caption" color="textMuted">
              Raw total
            </Text>
            <Text variant="metricSmall" tabular>
              {formatGramsClean(nutrition.rawWeightGrams)}
            </Text>
          </View>
          <View style={st.kpiBox}>
            <Text variant="caption" color="textMuted">
              Cooked weight
            </Text>
            <Text variant="metricSmall" tabular>
              {formatGramsClean(nutrition.finishedWeightGrams)}
            </Text>
          </View>
          <View style={st.kpiBox}>
            <Text variant="caption" color="textMuted">
              Per {recipe.servingLabel}
            </Text>
            <Text variant="metricSmall" tabular>
              {formatGramsClean(nutrition.gramsPerServing)}
            </Text>
          </View>
        </View>

        <Card style={{ gap: space.xs }}>
          <View style={st.stageHeader}>
            <Text variant="smallStrong" color="textMuted">
              INGREDIENTS ({scaled.ingredients.length})
            </Text>
            <Text variant="caption" color="textMuted">
              Tap to anchor scale
            </Text>
          </View>

          {scaled.ingredients.map((ing) => {
            const isEditingAnchor = anchorIngredientId === ing.id;
            const isActiveAnchor = scaleMode.kind === "anchor" && scaleMode.ingredientId === ing.id;
            return (
              <View key={ing.id}>
                <Tappable
                  label={`Scale recipe by ${ing.name}`}
                  onPress={() => openAnchorEditor(ing.id, ing.grams)}
                  style={st.listRow}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                      <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
                        {ing.name}
                      </Text>
                      {isActiveAnchor ? <Badge label="Anchor" tone="primary" /> : null}
                    </View>
                    {ing.brand ? (
                      <Text variant="caption" color="textMuted" numberOfLines={1}>
                        {ing.brand}
                      </Text>
                    ) : null}
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                    <Text variant="bodyStrong" color="primary" tabular>
                      {formatGramsClean(ing.grams)}
                    </Text>
                    <Icon name="scale" size={14} color="textSubtle" />
                  </View>
                </Tappable>

                {isEditingAnchor ? (
                  <View style={st.anchorRow}>
                    <Text variant="caption" color="primaryText">
                      How much {ing.name} do you have?
                    </Text>
                    <View style={st.anchorControls}>
                      <TextField
                        value={anchorGramsText}
                        onChangeText={setAnchorGramsText}
                        keyboardType="decimal-pad"
                        suffix="g"
                        style={{ flex: 1 }}
                        returnKeyType="done"
                        onSubmitEditing={() => applyAnchor(ing.id)}
                      />
                      <Button title="Apply" size="sm" onPress={() => applyAnchor(ing.id)} />
                      <Button
                        title="Reset"
                        size="sm"
                        variant="outline"
                        onPress={() => {
                          setScaleMode({ kind: "multiplier", value: 1 });
                          setAnchorIngredientId(null);
                        }}
                      />
                    </View>
                  </View>
                ) : null}
              </View>
            );
          })}
        </Card>

        <Card tone="brand" style={{ gap: space.sm }}>
          <View style={{ gap: space.xs }}>
            <Text variant="smallStrong" color="primaryText">
              PER {recipe.servingLabel.toUpperCase()} ({formatGramsClean(nutrition.gramsPerServing)})
            </Text>
            <Text variant="metric" tabular>
              {formatKcal(nutrition.perServingMacros.kcal)} kcal
            </Text>
            <View style={st.macroRow}>
              <Badge label={`P ${formatGrams(nutrition.perServingMacros.protein)}g`} tone="protein" />
              <Badge label={`F ${formatGrams(nutrition.perServingMacros.fat)}g`} tone="fat" />
              <Badge label={`C ${formatGrams(nutrition.perServingMacros.carbs)}g`} tone="carbs" />
            </View>
          </View>

          <View style={st.nutritionBlock}>
            <Text variant="smallStrong" color="textMuted">
              PER 100 G COOKED
            </Text>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: space.xs,
              }}
            >
              <Text variant="h3" tabular>
                {formatKcal(nutrition.per100gMacros.kcal)} kcal
              </Text>
              <View style={st.macroRow}>
                <Badge label={`P ${formatGrams(nutrition.per100gMacros.protein)}g`} tone="protein" />
                <Badge label={`F ${formatGrams(nutrition.per100gMacros.fat)}g`} tone="fat" />
                <Badge label={`C ${formatGrams(nutrition.per100gMacros.carbs)}g`} tone="carbs" />
              </View>
            </View>
          </View>
        </Card>
      </ScrollView>
    </Sheet>
  );
}

function BakersRecipeDetail({
  recipe,
  st,
  confirmDelete,
  onClose,
  onLog,
  onEdit,
  onExportCsv,
  onDuplicate,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  recipe: BakersRecipe;
  st: ReturnType<typeof useSt>;
  confirmDelete: boolean;
  onClose: () => void;
  onLog: (recipe: Recipe) => void;
  onEdit: (recipe: Recipe) => void;
  onExportCsv: (recipe: Recipe) => void;
  onDuplicate: (recipe: Recipe) => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  const b = recipe.bakers;
  const baseComputed = useMemo(() => computeBakersDough(b), [b]);

  const [scaleBy, setScaleBy] = useState<"units" | "flour">("units");
  const [unitCount, setUnitCount] = useState<number>(b.unitCount);
  const [unitWeightText, setUnitWeightText] = useState<string>(String(b.unitWeightGrams));
  const [totalFlourText, setTotalFlourText] = useState<string>(String(Math.round(baseComputed.totalFlourGrams)));
  const [hydrationText, setHydrationText] = useState<string>(String(b.hydrationPct));
  const [yeastType, setYeastType] = useState<YeastType>(b.yeastType);
  const [prefermentType, setPrefermentType] = useState<PrefermentType>(b.preferment.type);
  const [prefermentFlourPctText, setPrefermentFlourPctText] = useState<string>(
    String(b.preferment.type === "none" ? 0 : b.preferment.flourPctOfTotal),
  );

  const parsedUnitWeight = parseNumberInput(unitWeightText);
  const effectiveUnitWeight =
    parsedUnitWeight !== undefined && parsedUnitWeight > 0 ? parsedUnitWeight : b.unitWeightGrams;
  const parsedFlour = parseNumberInput(totalFlourText);
  const parsedHydration = parseNumberInput(hydrationText);
  const effectiveHydrationPct =
    parsedHydration !== undefined && parsedHydration >= 0 && parsedHydration <= 150 ? parsedHydration : b.hydrationPct;
  const parsedPrefFlourPct = parseNumberInput(prefermentFlourPctText);

  const effectivePreferment = useMemo(() => {
    if (prefermentType === "none") {
      return {
        type: "none" as const,
        flourPctOfTotal: 0,
        hydrationPct: b.preferment.hydrationPct,
        yeastSharePct: b.preferment.yeastSharePct,
      };
    }
    const preset = defaultPrefermentPreset(prefermentType);
    const fallbackFlourPct =
      prefermentType === b.preferment.type && b.preferment.flourPctOfTotal > 0
        ? b.preferment.flourPctOfTotal
        : preset.flourPctOfTotal;
    const flourPctOfTotal =
      parsedPrefFlourPct !== undefined && parsedPrefFlourPct >= 0 && parsedPrefFlourPct <= 100
        ? parsedPrefFlourPct
        : fallbackFlourPct;
    return {
      type: prefermentType,
      flourPctOfTotal,
      hydrationPct: prefermentType === b.preferment.type ? b.preferment.hydrationPct : preset.hydrationPct,
      yeastSharePct: prefermentType === b.preferment.type ? b.preferment.yeastSharePct : preset.yeastSharePct,
    };
  }, [prefermentType, b.preferment, parsedPrefFlourPct]);

  const effectiveBakers = useMemo(
    () => ({
      ...b,
      hydrationPct: effectiveHydrationPct,
    }),
    [b, effectiveHydrationPct],
  );

  const computed = useMemo(
    () =>
      computeBakersDough(effectiveBakers, {
        ...(scaleBy === "flour" && parsedFlour !== undefined && parsedFlour > 0
          ? { totalFlourGrams: parsedFlour, unitWeightGrams: effectiveUnitWeight }
          : { unitCount, unitWeightGrams: effectiveUnitWeight }),
        yeastType,
        preferment: effectivePreferment,
      }),
    [effectiveBakers, scaleBy, parsedFlour, unitCount, effectiveUnitWeight, yeastType, effectivePreferment],
  );

  const scaledBakersRecipe = useMemo<BakersRecipe>(() => {
    const effectiveYeastPct =
      yeastType === "none"
        ? 0
        : b.yeastType !== "none" && yeastType !== b.yeastType
          ? Math.round(convertYeastGrams(b.yeastPct, b.yeastType, yeastType) * 1000) / 1000
          : b.yeastPct;
    const scaledCookedWeight =
      recipe.cookedWeightGrams !== undefined && baseComputed.totalDoughGrams > 0
        ? (recipe.cookedWeightGrams * computed.totalDoughGrams) / baseComputed.totalDoughGrams
        : recipe.cookedWeightGrams;
    const batchRatio = b.unitCount > 0 ? computed.unitCount / b.unitCount : 1;
    const scaledToppings =
      b.toppingsScope === "whole-batch" && b.toppings?.length
        ? b.toppings.map((t) => ({ ...t, grams: t.grams * batchRatio }))
        : b.toppings;
    return {
      ...recipe,
      ...(scaledCookedWeight !== undefined ? { cookedWeightGrams: scaledCookedWeight } : {}),
      bakers: {
        ...b,
        hydrationPct: effectiveHydrationPct,
        unitCount: computed.unitCount,
        unitWeightGrams: computed.unitWeightGrams,
        yeastType,
        yeastPct: effectiveYeastPct,
        preferment: effectivePreferment,
        ...(scaledToppings !== undefined ? { toppings: scaledToppings } : {}),
      },
    };
  }, [
    recipe,
    b,
    effectiveHydrationPct,
    baseComputed.totalDoughGrams,
    computed.totalDoughGrams,
    computed.unitCount,
    computed.unitWeightGrams,
    yeastType,
    effectivePreferment,
  ]);

  const formulaSummary = `${formatPctClean(effectiveHydrationPct)}% hydr · ${formatPctClean(b.saltPct)}% salt · ${
    effectivePreferment.type !== "none" && effectivePreferment.flourPctOfTotal > 0
      ? `${formatPctClean(effectivePreferment.flourPctOfTotal)}% ${effectivePreferment.type}`
      : "direct"
  }`;

  const logLabel = b.unitLabel.trim() ? `Log ${capitalizeWord(b.unitLabel)}` : "Log";
  const perSliceKcal =
    b.slicesPerUnit && b.slicesPerUnit > 1 ? roundKcal(computed.fullMacros.perUnit.kcal / b.slicesPerUnit) : null;

  return (
    <Sheet
      visible
      variant="full"
      onClose={onClose}
      title={recipe.name}
      subtitle={formulaSummary}
      footer={
        <View style={st.footerRow}>
          <Button
            title="Edit Formula"
            icon="pencil"
            variant="outline"
            onPress={() => onEdit(recipe)}
            style={{ flex: 1 }}
          />
          <Button
            title={logLabel}
            icon="plus"
            variant="primary"
            onPress={() => onLog(scaledBakersRecipe)}
            style={{ flex: 1.3 }}
          />
        </View>
      }
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        <View style={st.formulaHeaderRow}>
          <View style={st.actionStrip}>
            <Button
              title="Export CSV"
              icon="download"
              variant="outline"
              size="sm"
              onPress={() => onExportCsv(recipe)}
            />
            <Button title="Duplicate" icon="copy" variant="outline" size="sm" onPress={() => onDuplicate(recipe)} />
            <Button title="Delete" icon="trash" variant="danger" size="sm" onPress={onRequestDelete} />
          </View>
          <Badge label={`${Math.round(computed.totalDoughGrams)} g dough`} tone="primary" />
        </View>

        {confirmDelete ? (
          <DeleteConfirmCard recipeName={recipe.name} st={st} onCancel={onCancelDelete} onConfirm={onConfirmDelete} />
        ) : null}

        {recipe.notes ? (
          <Card tone="muted">
            <Text variant="small" color="textBody">
              {recipe.notes}
            </Text>
          </Card>
        ) : null}

        <Card style={{ gap: space.md }}>
          <View style={st.stageHeader}>
            <Text variant="smallStrong" color="textMuted">
              KITCHEN SCALER
            </Text>
            <Text variant="caption" color="textMuted" tabular>
              {formatCountClean(computed.unitCount)} × {Math.round(computed.unitWeightGrams)} g ·{" "}
              {Math.round(computed.totalFlourGrams)} g flour
            </Text>
          </View>

          <View style={st.segmented}>
            <Tappable
              label="Scale by balls or loaves"
              selected={scaleBy === "units"}
              onPress={() => setScaleBy("units")}
              style={[st.segmentBtn, scaleBy === "units" ? st.segmentBtnActive : null]}
            >
              <Text variant="smallStrong" color={scaleBy === "units" ? "primary" : "textMuted"}>
                By Balls / Loaves
              </Text>
            </Tappable>
            <Tappable
              label="Scale by total flour"
              selected={scaleBy === "flour"}
              onPress={() => {
                setTotalFlourText(String(Math.round(computed.totalFlourGrams)));
                setScaleBy("flour");
              }}
              style={[st.segmentBtn, scaleBy === "flour" ? st.segmentBtnActive : null]}
            >
              <Text variant="smallStrong" color={scaleBy === "flour" ? "primary" : "textMuted"}>
                By Total Flour (g)
              </Text>
            </Tappable>
          </View>

          {scaleBy === "units" ? (
            <View style={st.stepperRow}>
              <View style={{ gap: space.xs }}>
                <Text variant="smallStrong" color="textMuted">
                  Count
                </Text>
                <View style={st.stepperBox}>
                  <IconButton
                    icon="minus"
                    label="Decrease count"
                    size={16}
                    disabled={unitCount <= 1}
                    onPress={() => setUnitCount((prev) => Math.max(1, prev - 1))}
                  />
                  <Text variant="h3" tabular style={{ minWidth: 28, textAlign: "center" }}>
                    {unitCount}
                  </Text>
                  <IconButton
                    icon="plus"
                    label="Increase count"
                    size={16}
                    onPress={() => setUnitCount((prev) => prev + 1)}
                  />
                </View>
              </View>
              <TextField
                label={`Weight per ${b.unitLabel}`}
                value={unitWeightText}
                onChangeText={setUnitWeightText}
                keyboardType="decimal-pad"
                suffix="g"
                style={{ flex: 1 }}
              />
            </View>
          ) : (
            <View style={st.stepperRow}>
              <TextField
                label="Available Total Flour"
                value={totalFlourText}
                onChangeText={setTotalFlourText}
                keyboardType="decimal-pad"
                suffix="g"
                placeholder="e.g. 500"
                style={{ flex: 1 }}
              />
              <TextField
                label={`Dough ball size`}
                value={unitWeightText}
                onChangeText={setUnitWeightText}
                keyboardType="decimal-pad"
                suffix="g"
                style={{ flex: 1 }}
              />
            </View>
          )}

          {b.yeastPct > 0 ? (
            <View style={{ gap: space.xs }}>
              <Text variant="smallStrong" color="textMuted">
                YEAST TYPE
              </Text>
              <View style={st.segmented}>
                {YEAST_OPTIONS.map((opt) => {
                  const active = yeastType === opt.value;
                  return (
                    <Tappable
                      key={opt.value}
                      label={`Use ${opt.label} yeast`}
                      selected={active}
                      onPress={() => setYeastType(opt.value)}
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
          ) : null}

          <View style={{ gap: space.xs }}>
            <Text variant="smallStrong" color="textMuted">
              METHOD / PREFERMENT
            </Text>
            <View style={st.segmented}>
              {PREFERMENT_OPTIONS.map((opt) => {
                const active = prefermentType === opt.value;
                return (
                  <Tappable
                    key={opt.value}
                    label={`Use ${opt.label} method`}
                    selected={active}
                    onPress={() => {
                      setPrefermentType(opt.value);
                      if (opt.value === "none") {
                        setPrefermentFlourPctText("0");
                      } else {
                        const preset = defaultPrefermentPreset(opt.value);
                        const nextPct =
                          opt.value === b.preferment.type && b.preferment.flourPctOfTotal > 0
                            ? b.preferment.flourPctOfTotal
                            : preset.flourPctOfTotal;
                        setPrefermentFlourPctText(String(nextPct));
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
          </View>

          <View style={st.stepperRow}>
            <TextField
              label="Hydration"
              value={hydrationText}
              onChangeText={setHydrationText}
              keyboardType="decimal-pad"
              suffix="%"
              placeholder="65"
              style={{ flex: 1 }}
            />
            {prefermentType !== "none" ? (
              <TextField
                label={`${capitalizeWord(prefermentType)} (% of flour)`}
                value={prefermentFlourPctText}
                onChangeText={setPrefermentFlourPctText}
                keyboardType="decimal-pad"
                suffix="%"
                placeholder="30"
                style={{ flex: 1 }}
              />
            ) : null}
          </View>
        </Card>

        {computed.prefermentStage.enabled ? (
          <Card style={{ gap: space.xs }}>
            <View style={st.stageHeader}>
              <Text variant="smallStrong" color="primaryText">
                STAGE 1 · {prefermentDisplayName(computed.prefermentStage.type).toUpperCase()}
              </Text>
              <Badge label={formatGramsClean(computed.prefermentStage.totalGrams)} tone="primary" />
            </View>
            {computed.prefermentStage.flours.map((f) => (
              <View key={f.id} style={st.listRow}>
                <Text variant="bodyStrong" style={{ flex: 1 }}>
                  {f.name}
                </Text>
                <Text variant="bodyStrong" tabular>
                  {formatGramsClean(f.grams)}
                </Text>
              </View>
            ))}
            <View style={st.listRow}>
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                Water
              </Text>
              <Text variant="bodyStrong" tabular>
                {formatGramsClean(computed.prefermentStage.waterGrams)}
              </Text>
            </View>
            {computed.prefermentStage.yeastGrams > 0 ? (
              <View style={st.listRow}>
                <Text variant="bodyStrong" style={{ flex: 1 }}>
                  Yeast ({yeastType.toUpperCase()})
                </Text>
                <Text variant="bodyStrong" tabular>
                  {formatGramsClean(computed.prefermentStage.yeastGrams)}
                </Text>
              </View>
            ) : null}
          </Card>
        ) : null}

        <Card style={{ gap: space.xs }}>
          <View style={st.stageHeader}>
            <Text variant="smallStrong" color="textMuted">
              {computed.prefermentStage.enabled ? "STAGE 2 · FINAL DOUGH" : "FINAL DOUGH"}
            </Text>
            <Badge label={formatGramsClean(computed.finalDoughStage.totalGrams)} tone="neutral" />
          </View>

          {computed.finalDoughStage.flours.map((f) => (
            <View key={f.id} style={st.listRow}>
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                {f.name}
              </Text>
              <Text variant="bodyStrong" tabular>
                {formatGramsClean(f.grams)}
              </Text>
            </View>
          ))}
          <View style={st.listRow}>
            <Text variant="bodyStrong" style={{ flex: 1 }}>
              Water
            </Text>
            <Text variant="bodyStrong" tabular>
              {formatGramsClean(computed.finalDoughStage.waterGrams)}
            </Text>
          </View>
          {computed.finalDoughStage.saltGrams > 0 ? (
            <View style={st.listRow}>
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                Salt ({formatPctClean(b.saltPct)}%)
              </Text>
              <Text variant="bodyStrong" tabular>
                {formatGramsClean(computed.finalDoughStage.saltGrams)}
              </Text>
            </View>
          ) : null}
          {computed.finalDoughStage.yeastGrams > 0 ? (
            <View style={st.listRow}>
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                Yeast ({yeastType.toUpperCase()})
              </Text>
              <Text variant="bodyStrong" tabular>
                {formatGramsClean(computed.finalDoughStage.yeastGrams)}
              </Text>
            </View>
          ) : null}
          {computed.finalDoughStage.oilGrams > 0 ? (
            <View style={st.listRow}>
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                Olive Oil ({formatPctClean(b.oilPct ?? 0)}%)
              </Text>
              <Text variant="bodyStrong" tabular>
                {formatGramsClean(computed.finalDoughStage.oilGrams)}
              </Text>
            </View>
          ) : null}
          {computed.finalDoughStage.sugarGrams > 0 ? (
            <View style={st.listRow}>
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                Sugar ({formatPctClean(b.sugarPct ?? 0)}%)
              </Text>
              <Text variant="bodyStrong" tabular>
                {formatGramsClean(computed.finalDoughStage.sugarGrams)}
              </Text>
            </View>
          ) : null}
          {computed.finalDoughStage.otherIngredients.map((addIn) => (
            <View key={addIn.id} style={st.listRow}>
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                {addIn.name} ({formatPctClean(addIn.pct)}%)
              </Text>
              <Text variant="bodyStrong" tabular>
                {formatGramsClean(addIn.grams)}
              </Text>
            </View>
          ))}
          {computed.prefermentStage.enabled ? (
            <View style={st.listRow}>
              <Text variant="bodyStrong" color="primaryText" style={{ flex: 1 }}>
                + All Stage 1 {prefermentDisplayName(computed.prefermentStage.type)}
              </Text>
              <Text variant="bodyStrong" color="primaryText" tabular>
                {formatGramsClean(computed.finalDoughStage.prefermentGrams)}
              </Text>
            </View>
          ) : null}
        </Card>

        {computed.toppingsBatch.length > 0 ? (
          <Card style={{ gap: space.xs }}>
            <View style={st.stageHeader}>
              <Text variant="smallStrong" color="textMuted">
                TOPPINGS ({formatCountClean(computed.unitCount)} {pluralizeUnitLabel(b.unitLabel, computed.unitCount)})
              </Text>
              <Text variant="caption" color="textMuted">
                Per {b.unitLabel} / Batch
              </Text>
            </View>
            {computed.toppingsBatch.map((top) => (
              <View key={top.id} style={st.listRow}>
                <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
                  {top.name}
                </Text>
                <Text variant="smallStrong" color="textMuted" tabular>
                  {formatGramsClean(top.perUnitGrams)} ·{" "}
                </Text>
                <Text variant="bodyStrong" tabular>
                  {formatGramsClean(top.batchGrams)}
                </Text>
              </View>
            ))}
          </Card>
        ) : null}

        <Card tone="brand" style={{ gap: space.xs }}>
          <View style={st.stageHeader}>
            <Text variant="smallStrong" color="primaryText">
              PER {b.unitLabel.toUpperCase()} {computed.toppingsBatch.length > 0 ? "(WITH TOPPINGS)" : "(DOUGH)"}
            </Text>
            {perSliceKcal !== null && b.slicesPerUnit ? (
              <Badge label={`1 slice (1/${b.slicesPerUnit}): ${formatKcal(perSliceKcal)} kcal`} tone="primary" />
            ) : null}
          </View>
          <Text variant="metric" tabular>
            {formatKcal(computed.fullMacros.perUnit.kcal)} kcal
          </Text>
          <View style={st.macroRow}>
            <Badge label={`P ${formatGrams(computed.fullMacros.perUnit.protein)}g`} tone="protein" />
            <Badge label={`F ${formatGrams(computed.fullMacros.perUnit.fat)}g`} tone="fat" />
            <Badge label={`C ${formatGrams(computed.fullMacros.perUnit.carbs)}g`} tone="carbs" />
          </View>
        </Card>
      </ScrollView>
    </Sheet>
  );
}
