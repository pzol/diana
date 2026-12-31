import {
  computeTotalGrams,
  parseDateKey,
  roundKcal,
  roundMacro,
  shiftDateKey,
  type DateKey,
  type FoodEntry,
  type ServingOption,
} from "@diana/contracts";

export const ENTRY_EDIT_MEAL_SCALE_PRESETS: readonly { label: string; factor: number }[] = [
  { label: "¼×", factor: 0.25 },
  { label: "½×", factor: 0.5 },
  { label: "¾×", factor: 0.75 },
  { label: "1×", factor: 1 },
  { label: "1.25×", factor: 1.25 },
  { label: "1.5×", factor: 1.5 },
  { label: "2×", factor: 2 },
] as const;

export type NaturalPortionChip = {
  key: string;
  label: string;
  servingId: string;
  amount: number;
  grams: number;
};

const GRAM_PRESETS_WITHOUT_NATURAL = [50, 100, 150, 200, 250] as const;
const GRAM_PRESETS_WITH_NATURAL = [100, 150, 200, 250] as const;
const SERVING_MULTIPLIER_PRESETS = [0.5, 1, 1.5, 2, 3] as const;
const MAX_GRAM_CHIPS = 5;

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const INVARIANT_UNITS = new Set(["tbsp", "tsp", "oz", "ml", "dl", "cl", "kg", "mg", "lb", "lbs", "szt", "opak"]);
const IRREGULAR_PLURALS: Record<string, string> = {
  patty: "patties",
  berry: "berries",
  cherry: "cherries",
  strawberry: "strawberries",
  blueberry: "blueberries",
  raspberry: "raspberries",
  tomato: "tomatoes",
  potato: "potatoes",
  loaf: "loaves",
  half: "halves",
  sandwich: "sandwiches",
  dish: "dishes",
  peach: "peaches",
  box: "boxes",
  glass: "glasses",
};

function isGramServingOption(opt: Pick<ServingOption, "id" | "grams">): boolean {
  return opt.id === "g" && Math.abs(opt.grams - 1) < 0.01;
}

function formatGramNumber(grams: number): string {
  return String(roundMacro(grams));
}

function pluralizeSimpleUnit(unit: string): string {
  const trimmed = unit.trim();
  if (!trimmed) return trimmed;
  // Multi-word or non-ASCII (e.g. Polish) units: avoid mangling grammar.
  if (/\s/.test(trimmed) || /[^a-zA-Z]/.test(trimmed)) {
    return trimmed;
  }
  const lower = trimmed.toLowerCase();
  const irregular = IRREGULAR_PLURALS[lower];
  if (irregular) {
    return trimmed[0] === trimmed[0]?.toUpperCase() ? `${irregular[0]!.toUpperCase()}${irregular.slice(1)}` : irregular;
  }
  if (INVARIANT_UNITS.has(lower) || lower.endsWith("s")) {
    return trimmed;
  }
  return `${trimmed}s`;
}

function formatNaturalChipLabel(serving: ServingOption, count: number, totalGrams: number): string {
  const stripped = serving.label
    .trim()
    .replace(/\s*\(\s*\d+(?:[.,]\d+)?\s*g\s*\)\s*$/i, "")
    .trim();
  const baseLabel = stripped || serving.label.trim() || "serving";
  const gramsSuffix = `(${formatGramNumber(totalGrams)}g)`;

  const leadingOneMatch = /^1\s+(.+)$/.exec(baseLabel);
  if (leadingOneMatch) {
    const unit = leadingOneMatch[1]!.trim();
    if (count === 1) {
      return `1 ${unit} ${gramsSuffix}`;
    }
    const plural = pluralizeSimpleUnit(unit);
    if (plural !== unit || INVARIANT_UNITS.has(unit.toLowerCase())) {
      return `${count} ${plural} ${gramsSuffix}`;
    }
    return `${count} × ${unit} ${gramsSuffix}`;
  }

  return `${count} × ${baseLabel} ${gramsSuffix}`;
}

export function buildEntryPortionChips(
  activeServing: ServingOption,
  servingOptions: readonly ServingOption[],
  currentAmount: number,
): NaturalPortionChip[] {
  if (!isGramServingOption(activeServing)) {
    return SERVING_MULTIPLIER_PRESETS.map((mult) => {
      const grams = Math.max(0.1, computeTotalGrams(activeServing.grams, mult));
      return {
        key: `${activeServing.id}:${mult}`,
        label: `${mult}×`,
        servingId: activeServing.id,
        amount: mult,
        grams,
      };
    });
  }

  const naturalServing = servingOptions.find((opt) => !isGramServingOption(opt) && opt.grams > 0);
  if (!naturalServing) {
    return GRAM_PRESETS_WITHOUT_NATURAL.map((grams) => ({
      key: `${activeServing.id}:${grams}`,
      label: `${grams}g`,
      servingId: activeServing.id,
      amount: grams,
      grams,
    }));
  }

  const chips: NaturalPortionChip[] = [];
  const seenRoundedGrams = new Set<number>();

  for (const count of [1, 2] as const) {
    const grams = Math.max(0.1, computeTotalGrams(naturalServing.grams, count));
    const gramKey = Math.round(grams);
    if (seenRoundedGrams.has(gramKey)) continue;
    seenRoundedGrams.add(gramKey);
    chips.push({
      key: `natural:${naturalServing.id}:${count}`,
      label: formatNaturalChipLabel(naturalServing, count, grams),
      servingId: activeServing.id,
      amount: grams,
      grams,
    });
  }

  if (Number.isFinite(currentAmount) && currentAmount > 0) {
    const roundedCurrent = roundMacro(currentAmount);
    const currentKey = Math.round(roundedCurrent);
    if (!seenRoundedGrams.has(currentKey)) {
      seenRoundedGrams.add(currentKey);
      chips.push({
        key: `${activeServing.id}:current:${roundedCurrent}`,
        label: `${formatGramNumber(roundedCurrent)}g`,
        servingId: activeServing.id,
        amount: roundedCurrent,
        grams: roundedCurrent,
      });
    }
  }

  for (const grams of GRAM_PRESETS_WITH_NATURAL) {
    if (chips.length >= MAX_GRAM_CHIPS) break;
    if (seenRoundedGrams.has(grams)) continue;
    seenRoundedGrams.add(grams);
    chips.push({
      key: `${activeServing.id}:${grams}`,
      label: `${grams}g`,
      servingId: activeServing.id,
      amount: grams,
      grams,
    });
  }

  return chips;
}

export function findMealGroupSiblings(entries: readonly FoodEntry[], target: FoodEntry): FoodEntry[] {
  const targetLabel = target.mealLabel?.trim() ?? "";
  const targetPhotoId = target.photoId?.trim() ?? "";
  if (!targetLabel && !targetPhotoId) return [];
  const targetStatus = target.status ?? "eaten";

  const matches = entries.filter((entry) => {
    if (entry.date !== target.date || entry.hour !== target.hour) return false;
    if ((entry.status ?? "eaten") !== targetStatus) return false;
    if (targetLabel && (entry.mealLabel?.trim() ?? "") === targetLabel) return true;
    if (targetPhotoId && (entry.photoId?.trim() ?? "") === targetPhotoId) return true;
    return false;
  });

  return matches.length >= 2 ? matches : [];
}

export function formatEntryDateLabel(dateKey: DateKey, todayKey: DateKey): string {
  if (dateKey === todayKey) return "Today";
  if (dateKey === shiftDateKey(todayKey, -1)) return "Yesterday";
  if (dateKey === shiftDateKey(todayKey, 1)) return "Tomorrow";
  const date = parseDateKey(dateKey);
  const weekday = SHORT_WEEKDAYS[date.getDay()] ?? "Mon";
  const month = SHORT_MONTHS[date.getMonth()] ?? "Jan";
  return `${weekday} ${date.getDate()} ${month}`;
}

const PLAIN_DECIMAL_RE = /^\d+(?:[.,]\d+)?$/;
const MAX_EDIT_KCAL = 25000;
const MAX_EDIT_MACRO_G = 5000;

function parseBoundedDecimal(text: string, max: number): number | null {
  const trimmed = text.trim();
  if (!PLAIN_DECIMAL_RE.test(trimmed)) return null;
  const value = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(value) || value < 0 || value > max) return null;
  return value;
}

export function validateManualEntryEdits(input: {
  name: string;
  kcalText: string;
  proteinText: string;
  fatText: string;
  carbsText: string;
}): {
  valid: boolean;
  nameError?: string;
  macroError?: string;
  parsed: { name: string; kcal: number; protein: number; fat: number; carbs: number } | null;
} {
  const trimmedName = input.name.trim();
  const nameError = trimmedName.length === 0 ? "Name is required" : undefined;

  const kcal = parseBoundedDecimal(input.kcalText, MAX_EDIT_KCAL);
  const protein = parseBoundedDecimal(input.proteinText, MAX_EDIT_MACRO_G);
  const fat = parseBoundedDecimal(input.fatText, MAX_EDIT_MACRO_G);
  const carbs = parseBoundedDecimal(input.carbsText, MAX_EDIT_MACRO_G);

  const roundedKcal = kcal !== null ? roundKcal(kcal) : null;
  const roundedProtein = protein !== null ? roundMacro(protein) : null;
  const roundedFat = fat !== null ? roundMacro(fat) : null;
  const roundedCarbs = carbs !== null ? roundMacro(carbs) : null;

  const macrosFinite =
    roundedKcal !== null &&
    Number.isFinite(roundedKcal) &&
    roundedProtein !== null &&
    Number.isFinite(roundedProtein) &&
    roundedFat !== null &&
    Number.isFinite(roundedFat) &&
    roundedCarbs !== null &&
    Number.isFinite(roundedCarbs);

  const macroError = !macrosFinite ? "Enter valid non-negative numbers for kcal and macros" : undefined;

  if (nameError || !macrosFinite) {
    return {
      valid: false,
      ...(nameError ? { nameError } : {}),
      ...(macroError ? { macroError } : {}),
      parsed: null,
    };
  }

  return {
    valid: true,
    parsed: {
      name: trimmedName,
      kcal: roundedKcal,
      protein: roundedProtein,
      fat: roundedFat,
      carbs: roundedCarbs,
    },
  };
}

export function scaleMacroValueFromRate(
  editedValue: number,
  editedGrams: number,
  nextGrams: number,
  rounder: (n: number) => number,
): number {
  if (!Number.isFinite(editedValue)) return 0;
  if (!Number.isFinite(editedGrams) || editedGrams <= 0 || !Number.isFinite(nextGrams)) {
    return rounder(Math.max(0, editedValue));
  }
  const safeNextGrams = Math.max(0, nextGrams);
  return rounder(Math.max(0, (editedValue / editedGrams) * safeNextGrams));
}
