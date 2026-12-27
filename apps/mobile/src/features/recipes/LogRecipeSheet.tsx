import { useMemo, useState, type ReactElement } from "react";
import { ScrollView, View } from "react-native";
import {
  computeRecipeNutrition,
  formatGrams,
  formatHour,
  formatKcal,
  roundKcal,
  roundMacro,
  scaleExtendedNutrients,
  toDateKey,
  type DateKey,
  type FoodEntry,
  type Hour,
  type Macros,
  type Recipe,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { DAYTIME_HOURS } from "@/features/shared/mealFormHelpers";
import type { LogRecipeMode, LogRecipeUnit } from "@/store/foodLogEngine";
import { foodLogActions } from "@/store/foodLogStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  IconButton,
  Sheet,
  Tappable,
  Text,
  TextField,
  radius,
  space,
  themedStyles,
} from "@/ui";

export type LogRecipeSheetProps = {
  visible: boolean;
  recipe: Recipe | null;
  defaultDate?: DateKey;
  defaultHour?: Hour;
  onClose: () => void;
  onLogged?: (entries: FoodEntry[]) => void;
};

const useSt = themedStyles((c) => ({
  scrollContent: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xl,
  },
  segmentedRow: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
    gap: 4,
  },
  segmentedTab: {
    flex: 1,
    minHeight: 36,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.sm,
  },
  segmentedTabActive: {
    backgroundColor: c.surface,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  unitChip: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  unitChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  stepperRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  macroSummaryRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  hourStrip: {
    flexDirection: "row",
    gap: space.xs,
    paddingVertical: 2,
  },
  hourChip: {
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.page,
  },
  hourChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  radioCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  radioCardActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
}));

function capitalizeLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return "Serving";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function formatAmountNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function stepForUnit(unit: LogRecipeUnit): number {
  switch (unit) {
    case "serving":
      return 0.5;
    case "slice":
      return 1;
    case "grams":
      return 25;
  }
}

function parsePositiveAmount(text: string, fallback: number): number {
  const parsed = Number(text.trim().replace(",", "."));
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

type LogRecipeSheetContentProps = {
  recipe: Recipe;
  date: DateKey;
  initialHour: Hour;
  onClose: () => void;
  onLogged?: (entries: FoodEntry[]) => void;
};

function LogRecipeSheetContent({
  recipe,
  date,
  initialHour,
  onClose,
  onLogged,
}: LogRecipeSheetContentProps): ReactElement {
  const st = useSt();
  const isBakers = recipe.kind === "bakers";
  const hasToppings = isBakers && (recipe.bakers.toppings?.length ?? 0) > 0;
  const slicesPerUnit =
    isBakers && recipe.bakers.slicesPerUnit && recipe.bakers.slicesPerUnit > 1
      ? recipe.bakers.slicesPerUnit
      : undefined;

  const [bakersScope, setBakersScope] = useState<"full" | "dough">("full");
  const [unit, setUnit] = useState<LogRecipeUnit>("serving");
  const [amountText, setAmountText] = useState("1");
  const [hour, setHour] = useState<Hour>(initialHour);
  const [mode, setMode] = useState<LogRecipeMode>("single");

  const nutrition = useMemo(
    () => computeRecipeNutrition(recipe, { bakersScope: isBakers ? bakersScope : undefined }),
    [recipe, isBakers, bakersScope],
  );

  const safeAmount = parsePositiveAmount(amountText, unit === "grams" ? 100 : 1);

  const { previewMacros, totalGrams } = useMemo(() => {
    let fractionOfBatch = 0;
    let grams = 0;

    switch (unit) {
      case "serving": {
        fractionOfBatch = nutrition.servingsCount > 0 ? safeAmount / nutrition.servingsCount : 0;
        grams = nutrition.gramsPerServing * safeAmount;
        break;
      }
      case "slice": {
        const div = slicesPerUnit ?? 1;
        fractionOfBatch = nutrition.servingsCount > 0 ? safeAmount / (nutrition.servingsCount * div) : 0;
        grams = (nutrition.gramsPerServing / div) * safeAmount;
        break;
      }
      case "grams": {
        fractionOfBatch = nutrition.finishedWeightGrams > 0 ? safeAmount / nutrition.finishedWeightGrams : 0;
        grams = safeAmount;
        break;
      }
    }

    const macros: Macros =
      unit === "serving" && Math.abs(safeAmount - 1) < 1e-9
        ? nutrition.perServingMacros
        : {
            kcal: roundKcal(nutrition.batchMacros.kcal * fractionOfBatch),
            protein: roundMacro(nutrition.batchMacros.protein * fractionOfBatch),
            fat: roundMacro(nutrition.batchMacros.fat * fractionOfBatch),
            carbs: roundMacro(nutrition.batchMacros.carbs * fractionOfBatch),
            ...scaleExtendedNutrients(nutrition.batchMacros, fractionOfBatch),
          };

    return {
      previewMacros: macros,
      totalGrams: Math.max(0, Math.round(grams * 10) / 10),
    };
  }, [nutrition, safeAmount, slicesPerUnit, unit]);

  const unitLabel = isBakers ? recipe.bakers.unitLabel : recipe.servingLabel;
  const step = stepForUnit(unit);

  const handleSelectUnit = (nextUnit: LogRecipeUnit) => {
    if (nextUnit === unit) return;
    setUnit(nextUnit);
    if (nextUnit === "grams") {
      const rounded = Math.max(25, Math.round(nutrition.gramsPerServing));
      setAmountText(String(rounded || 100));
    } else {
      setAmountText("1");
    }
  };

  const handleStep = (direction: -1 | 1) => {
    const next = Math.max(step, Math.round((safeAmount + direction * step) * 100) / 100);
    setAmountText(formatAmountNumber(next));
  };

  const amountButtonLabel = useMemo(() => {
    const qty = formatAmountNumber(safeAmount);
    switch (unit) {
      case "grams":
        return `${qty} g`;
      case "slice":
        return `${qty} ${safeAmount === 1 ? "slice" : "slices"}`;
      case "serving":
        return `${qty} ${unitLabel}`;
    }
  }, [safeAmount, unit, unitLabel]);

  const fiberSaltParts: string[] = [];
  if (previewMacros.fiber !== undefined) {
    fiberSaltParts.push(`Fiber ${formatGrams(previewMacros.fiber)}g`);
  }
  if (previewMacros.salt !== undefined) {
    fiberSaltParts.push(`Salt ${previewMacros.salt.toFixed(2)}g`);
  }

  const handleLog = () => {
    const entries = foodLogActions.logRecipe({
      recipe,
      date,
      hour,
      ...(isBakers ? { bakersScope } : {}),
      unit,
      amount: safeAmount,
      mode,
    });
    if (entries.length > 0) {
      track("food_entry_add", {
        source: "custom",
        item_count: Math.max(1, Math.min(100, entries.length)),
      });
    }
    onLogged?.(entries);
    onClose();
  };

  const hourOptions = initialHour < 6 ? [initialHour, ...DAYTIME_HOURS] : DAYTIME_HOURS;
  const weightHintVerb = isBakers ? "baked weight" : "finished weight";

  return (
    <Sheet
      visible
      variant="bottom"
      onClose={onClose}
      title={recipe.name}
      subtitle={`${date} · ${formatHour(hour)}`}
      footer={
        <Button
          title={`Log ${amountButtonLabel} · ${formatKcal(previewMacros.kcal)} kcal`}
          icon="check"
          fullWidth
          onPress={handleLog}
        />
      }
    >
      <ScrollView contentContainerStyle={st.scrollContent} keyboardShouldPersistTaps="handled">
        {hasToppings ? (
          <View style={{ gap: space.xs }}>
            <Text variant="smallStrong" color="textMuted">
              SCOPE
            </Text>
            <View style={st.segmentedRow}>
              <Tappable
                label="Full recipe including dough and toppings"
                selected={bakersScope === "full"}
                onPress={() => setBakersScope("full")}
                style={[st.segmentedTab, bakersScope === "full" ? st.segmentedTabActive : null]}
              >
                <Text variant="smallStrong" color={bakersScope === "full" ? "primary" : "textMuted"}>
                  Full (Dough + Toppings)
                </Text>
              </Tappable>
              <Tappable
                label="Dough only without toppings"
                selected={bakersScope === "dough"}
                onPress={() => setBakersScope("dough")}
                style={[st.segmentedTab, bakersScope === "dough" ? st.segmentedTabActive : null]}
              >
                <Text variant="smallStrong" color={bakersScope === "dough" ? "primary" : "textMuted"}>
                  Dough Only
                </Text>
              </Tappable>
            </View>
          </View>
        ) : null}

        <View style={{ gap: space.xs }}>
          <Text variant="smallStrong" color="textMuted">
            PORTION UNIT
          </Text>
          <View style={st.chipRow}>
            <Tappable
              label={`Log by ${unitLabel}`}
              selected={unit === "serving"}
              onPress={() => handleSelectUnit("serving")}
              style={[st.unitChip, unit === "serving" ? st.unitChipActive : null]}
            >
              <Text variant="smallStrong" color={unit === "serving" ? "primary" : "textBody"}>
                {capitalizeLabel(unitLabel)}
              </Text>
            </Tappable>
            {slicesPerUnit ? (
              <Tappable
                label={`Log by slice (1/${slicesPerUnit})`}
                selected={unit === "slice"}
                onPress={() => handleSelectUnit("slice")}
                style={[st.unitChip, unit === "slice" ? st.unitChipActive : null]}
              >
                <Text variant="smallStrong" color={unit === "slice" ? "primary" : "textBody"}>
                  Slice (1/{slicesPerUnit})
                </Text>
              </Tappable>
            ) : null}
            <Tappable
              label="Log by grams"
              selected={unit === "grams"}
              onPress={() => handleSelectUnit("grams")}
              style={[st.unitChip, unit === "grams" ? st.unitChipActive : null]}
            >
              <Text variant="smallStrong" color={unit === "grams" ? "primary" : "textBody"}>
                Grams (g)
              </Text>
            </Tappable>
          </View>
        </View>

        <View style={{ gap: space.xs }}>
          <Text variant="smallStrong" color="textMuted">
            AMOUNT
          </Text>
          <View style={st.stepperRow}>
            <IconButton
              icon="minus"
              label={`Decrease amount by ${step}`}
              variant="surface"
              onPress={() => handleStep(-1)}
            />
            <TextField
              value={amountText}
              onChangeText={setAmountText}
              keyboardType="decimal-pad"
              suffix={unit === "grams" ? "g" : unit === "slice" ? "slices" : unitLabel}
              style={{ flex: 1 }}
            />
            <IconButton
              icon="plus"
              label={`Increase amount by ${step}`}
              variant="surface"
              onPress={() => handleStep(1)}
            />
          </View>
          <Text variant="caption" color="textMuted" tabular>
            ≈ {formatGrams(totalGrams)} g {weightHintVerb}
          </Text>
        </View>

        <Card tone="brand" style={{ gap: space.sm }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
            <Heading level={1} tabular>
              {formatKcal(previewMacros.kcal)} kcal
            </Heading>
            <Text variant="smallStrong" color="textMuted" tabular>
              {formatGrams(totalGrams)} g
            </Text>
          </View>
          <View style={st.macroSummaryRow}>
            <Badge label={`P ${formatGrams(previewMacros.protein)}g`} tone="protein" />
            <Badge label={`F ${formatGrams(previewMacros.fat)}g`} tone="fat" />
            <Badge label={`C ${formatGrams(previewMacros.carbs)}g`} tone="carbs" />
          </View>
          {fiberSaltParts.length > 0 ? (
            <Text variant="caption" color="textMuted" tabular>
              {fiberSaltParts.join(" · ")}
            </Text>
          ) : null}
        </Card>

        <View style={{ gap: space.xs }}>
          <Text variant="smallStrong" color="textMuted">
            MEAL HOUR
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.hourStrip}>
            {hourOptions.map((h) => {
              const active = hour === h;
              return (
                <Tappable
                  key={h}
                  label={`Select hour ${formatHour(h)}`}
                  selected={active}
                  onPress={() => setHour(h)}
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

        <View style={{ gap: space.xs }}>
          <Text variant="smallStrong" color="textMuted">
            LOGGING MODE
          </Text>
          <Tappable
            label="Single Food Log entry"
            selected={mode === "single"}
            onPress={() => setMode("single")}
            style={[st.radioCard, mode === "single" ? st.radioCardActive : null]}
          >
            <Icon
              name={mode === "single" ? "checkCircle" : "circleOutline"}
              size={20}
              color={mode === "single" ? "primary" : "textSubtle"}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong" color={mode === "single" ? "primary" : "text"}>
                Single Food Log entry
              </Text>
              <Text variant="caption" color="textMuted">
                Clean timeline; edits later won&apos;t change history
              </Text>
            </View>
          </Tappable>

          <Tappable
            label="Explode ingredients separately"
            selected={mode === "explode"}
            onPress={() => setMode("explode")}
            style={[st.radioCard, mode === "explode" ? st.radioCardActive : null]}
          >
            <Icon
              name={mode === "explode" ? "checkCircle" : "circleOutline"}
              size={20}
              color={mode === "explode" ? "primary" : "textSubtle"}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong" color={mode === "explode" ? "primary" : "text"}>
                Explode ingredients separately
              </Text>
              <Text variant="caption" color="textMuted">
                Fitatu-style meal group to tweak individual toppings
              </Text>
            </View>
          </Tappable>
        </View>
      </ScrollView>
    </Sheet>
  );
}

export function LogRecipeSheet({
  visible,
  recipe,
  defaultDate,
  defaultHour,
  onClose,
  onLogged,
}: LogRecipeSheetProps): ReactElement | null {
  if (!visible || !recipe) return null;
  const resolvedDate = defaultDate ?? toDateKey(new Date());
  const resolvedHour = defaultHour ?? (Math.max(0, Math.min(23, new Date().getHours())) as Hour);

  return (
    <LogRecipeSheetContent
      key={`${recipe.id}-${resolvedDate}-${resolvedHour}`}
      recipe={recipe}
      date={resolvedDate}
      initialHour={resolvedHour}
      onClose={onClose}
      onLogged={onLogged}
    />
  );
}
