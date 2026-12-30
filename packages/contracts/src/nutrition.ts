import type { DateKey, FoodItem, Hour, Macros, ServingOption, StandardDrinkGrams } from "./schemas";

export const LABEL_EXTENDED_NUTRIENT_KEYS = ["fiber", "sugars", "saturatedFat", "salt"] as const;
export type LabelExtendedNutrientKey = (typeof LABEL_EXTENDED_NUTRIENT_KEYS)[number];
export const EXTENDED_NUTRIENT_KEYS = [...LABEL_EXTENDED_NUTRIENT_KEYS, "alcohol"] as const;
export type ExtendedNutrientKey = (typeof EXTENDED_NUTRIENT_KEYS)[number];
export type ExtendedNutrients = {
  fiber?: number;
  sugars?: number;
  saturatedFat?: number;
  salt?: number;
  alcohol?: number;
};

export const ALCOHOL_KCAL_PER_GRAM = 7;
export const DEFAULT_STANDARD_DRINK_GRAMS: StandardDrinkGrams = 10;

export function alcoholGramsToStandardDrinks(grams: number, drinkGrams: number = DEFAULT_STANDARD_DRINK_GRAMS): number {
  if (!Number.isFinite(grams) || grams <= 0 || !Number.isFinite(drinkGrams) || drinkGrams <= 0) {
    return 0;
  }
  return Math.round((grams / drinkGrams) * 10) / 10;
}

export function abvToAlcoholGramsPer100ml(abvPercent: number): number {
  if (!Number.isFinite(abvPercent) || abvPercent <= 0) {
    return 0;
  }
  return roundMacro(Math.min(100, abvPercent) * 0.789);
}

export function roundMacro(value: number): number {
  return Math.round(Math.max(0, value) * 10) / 10;
}

export function roundSalt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100) / 100;
}

export function pickExtendedNutrients(source: ExtendedNutrients): ExtendedNutrients {
  const result: ExtendedNutrients = {};
  for (const key of EXTENDED_NUTRIENT_KEYS) {
    const value = source[key];
    if (value !== undefined && Number.isFinite(value) && value >= 0) {
      result[key] = value;
    }
  }
  return result;
}

export function scaleExtendedNutrients(source: ExtendedNutrients, factor: number): ExtendedNutrients {
  const safeFactor = Number.isFinite(factor) ? Math.max(0, factor) : 0;
  const result: ExtendedNutrients = {};
  for (const key of EXTENDED_NUTRIENT_KEYS) {
    const value = source[key];
    if (value !== undefined && Number.isFinite(value) && value >= 0) {
      result[key] = key === "salt" ? roundSalt(value * safeFactor) : roundMacro(value * safeFactor);
    }
  }
  return result;
}

/** Rounds a macro/gram display value up to the next whole integer (no decimals), guarding float noise. */
export function ceilMacro(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil(Math.round(value * 1000) / 1000);
}

export function roundKcal(value: number): number {
  return Math.round(Math.max(0, value));
}

export function computeTotalGrams(servingGrams: number, amount: number): number {
  return Math.round(Math.max(0, servingGrams * amount) * 10) / 10;
}

export function computeEntryNutrition(per100g: Macros, totalGrams: number): Macros {
  const factor = Math.max(0, totalGrams) / 100;
  return {
    kcal: roundKcal(per100g.kcal * factor),
    protein: roundMacro(per100g.protein * factor),
    fat: roundMacro(per100g.fat * factor),
    carbs: roundMacro(per100g.carbs * factor),
    ...scaleExtendedNutrients(per100g, factor),
  };
}

export function resolveServing(food: FoodItem, servingId?: string): ServingOption {
  const match = servingId ? food.servings.find((s) => s.id === servingId) : undefined;
  const fallback = food.servings.find((s) => s.id === food.defaultServingId) ?? food.servings[0];
  if (match) return match;
  if (fallback) return fallback;
  return { id: "g", label: "g", grams: 1 };
}

export function sumMacros(items: ReadonlyArray<Macros>): Macros {
  let kcal = 0;
  let protein = 0;
  let fat = 0;
  let carbs = 0;
  let fiber = 0;
  let sugars = 0;
  let saturatedFat = 0;
  let salt = 0;
  let alcohol = 0;
  let hasFiber = false;
  let hasSugars = false;
  let hasSaturatedFat = false;
  let hasSalt = false;
  let hasAlcohol = false;
  for (const item of items) {
    kcal += item.kcal;
    protein += item.protein;
    fat += item.fat;
    carbs += item.carbs;
    if (item.fiber !== undefined) {
      fiber += item.fiber;
      hasFiber = true;
    }
    if (item.sugars !== undefined) {
      sugars += item.sugars;
      hasSugars = true;
    }
    if (item.saturatedFat !== undefined) {
      saturatedFat += item.saturatedFat;
      hasSaturatedFat = true;
    }
    if (item.salt !== undefined) {
      salt += item.salt;
      hasSalt = true;
    }
    if (item.alcohol !== undefined) {
      alcohol += item.alcohol;
      hasAlcohol = true;
    }
  }
  const result: Macros = {
    kcal: roundKcal(kcal),
    protein: roundMacro(protein),
    fat: roundMacro(fat),
    carbs: roundMacro(carbs),
  };
  if (hasFiber) {
    result.fiber = roundMacro(fiber);
  }
  if (hasSugars) {
    result.sugars = roundMacro(sugars);
  }
  if (hasSaturatedFat) {
    result.saturatedFat = roundMacro(saturatedFat);
  }
  if (hasSalt) {
    result.salt = roundSalt(salt);
  }
  if (hasAlcohol) {
    result.alcohol = roundMacro(alcohol);
  }
  return result;
}

export function kcalFromMacros(protein: number, fat: number, carbs: number, alcohol = 0): number {
  return roundKcal(
    Math.max(0, protein) * 4 +
      Math.max(0, fat) * 9 +
      Math.max(0, carbs) * 4 +
      Math.max(0, alcohol) * ALCOHOL_KCAL_PER_GRAM,
  );
}

export function formatHour(hour: Hour): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

export function formatKcal(kcal: number): string {
  return Math.round(kcal)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export function formatGrams(grams: number): string {
  return `${ceilMacro(grams)}`;
}

export function formatAmountLabel(amount: number, servingLabel: string, totalGrams: number): string {
  const cleanAmount = Number.isInteger(amount) ? String(amount) : String(roundMacro(amount));
  if (servingLabel === "g" || servingLabel === "ml") {
    return `${cleanAmount} ${servingLabel}`;
  }
  const gramsSuffix = `(${formatGrams(totalGrams)} g)`;
  if (servingLabel.includes(gramsSuffix)) {
    return `${cleanAmount} × ${servingLabel}`;
  }
  return `${cleanAmount} × ${servingLabel} ${gramsSuffix}`;
}

export function clampHour(value: number): Hour {
  return Math.max(0, Math.min(23, Math.floor(value)));
}

export function toDateKey(date: Date): DateKey {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseDateKey(key: DateKey): Date {
  const parts = key.split("-");
  const year = Number(parts[0] ?? 2026);
  const month = Number(parts[1] ?? 1);
  const day = Number(parts[2] ?? 1);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

export function shiftDateKey(key: DateKey, deltaDays: number): DateKey {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + deltaDays);
  return toDateKey(d);
}

export type WeekDateKeys = readonly [DateKey, DateKey, DateKey, DateKey, DateKey, DateKey, DateKey];

/** Returns the Monday DateKey of the ISO week containing `dateKey`. */
export function getWeekStartDateKey(dateKey: DateKey): DateKey {
  const jsDay = parseDateKey(dateKey).getDay();
  const offset = jsDay === 0 ? 6 : jsDay - 1;
  return offset === 0 ? dateKey : shiftDateKey(dateKey, -offset);
}

/** Returns all 7 DateKeys (Mon..Sun) for the week containing `weekKey`. */
export function getWeekDateKeys(weekKey: DateKey): WeekDateKeys {
  const monday = getWeekStartDateKey(weekKey);
  return [
    monday,
    shiftDateKey(monday, 1),
    shiftDateKey(monday, 2),
    shiftDateKey(monday, 3),
    shiftDateKey(monday, 4),
    shiftDateKey(monday, 5),
    shiftDateKey(monday, 6),
  ] as const;
}

export type CalendarDayCell = {
  dateKey: DateKey;
  dayOfMonth: number;
  inMonth: boolean;
};

/** Monday-first monthly calendar grid (5 or 6 rows of 7 days). */
export function getMonthGrid(year: number, monthIndex: number): CalendarDayCell[][] {
  const firstOfMonth = new Date(year, monthIndex, 1, 12, 0, 0, 0);
  const lastOfMonth = new Date(year, monthIndex + 1, 0, 12, 0, 0, 0);
  const firstWeekday = firstOfMonth.getDay();
  const leadDays = firstWeekday === 0 ? 6 : firstWeekday - 1;

  const start = new Date(firstOfMonth);
  start.setDate(firstOfMonth.getDate() - leadDays);

  const totalDays = leadDays + lastOfMonth.getDate();
  const totalWeeks = Math.ceil(totalDays / 7);
  const weeks: CalendarDayCell[][] = [];

  for (let w = 0; w < totalWeeks; w += 1) {
    const row: CalendarDayCell[] = [];
    for (let i = 0; i < 7; i += 1) {
      const cellDate = new Date(start);
      cellDate.setDate(start.getDate() + w * 7 + i);
      row.push({
        dateKey: toDateKey(cellDate),
        dayOfMonth: cellDate.getDate(),
        inMonth: cellDate.getMonth() === monthIndex,
      });
    }
    weeks.push(row);
  }
  return weeks;
}

export type CalorieAdherence = "empty" | "under" | "on-target" | "near-over" | "over";

/**
 * MacroFactor-style target adherence bands:
 * - empty: 0 kcal
 * - under: < 85% of target
 * - on-target: 85%..105% of target
 * - near-over: >105%..115% of target
 * - over: >115% of target
 */
export function calorieAdherence(kcal: number, targetKcal: number): CalorieAdherence {
  if (kcal <= 0) return "empty";
  if (targetKcal <= 0) return "on-target";
  const ratio = kcal / targetKcal;
  if (ratio < 0.85) return "under";
  if (ratio <= 1.05) return "on-target";
  if (ratio <= 1.15) return "near-over";
  return "over";
}
