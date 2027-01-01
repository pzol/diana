import {
  ceilMacro,
  getTargetsForDate,
  normalizePolish,
  resolveFiberTarget,
  roundMacro,
  shiftDateKey,
  sumMacros,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type Hour,
} from "@diana/contracts";
import type { MacroKind, MacroWindow } from "./weeklyMacrosMath";

export type MacroContributorScope =
  | { kind: "window"; complianceEndDateKey: DateKey; windowDays: MacroWindow }
  | { kind: "day"; dateKey: DateKey }
  | { kind: "bucket"; startDateKey: DateKey; endDateKey: DateKey };

export type MacroContributorItem = {
  key: string;
  name: string;
  brand?: string;
  totalGrams: number;
  avgPerLoggedDay: number;
  avgPerLogGrams: number;
  shareOfIntakePct: number;
  shareOfTargetPct: number;
  logCount: number;
  daysLogged: number;
  totalFoodGrams: number | null;
  earliestHour: Hour;
};

export type MacroContributorSummary = {
  macro: MacroKind;
  loggedDays: number;
  totalMacroGrams: number;
  avgMacroGrams: number;
  avgTargetGrams: number;
  totalTargetGrams: number;
  pctOfTarget: number;
  topNCount: number;
  topNGrams: number;
  topNSharePct: number;
  totalFoodCount: number;
  items: readonly MacroContributorItem[];
};

const TOP_N = 5;
const FLOAT_EPS = 1e-9;

/**
 * Builds a normalized food identity key so the same food logged via catalog, recents,
 * or AI photo rolls up cleanly while distinct branded products remain separate.
 */
export function buildContributorFoodKey(entry: Pick<FoodEntry, "foodId" | "name" | "brand">): string {
  const normalizedName = normalizePolish(entry.name);
  if (!normalizedName) {
    return `food:${entry.foodId}`;
  }
  const normalizedBrand = entry.brand ? normalizePolish(entry.brand) : "";
  return normalizedBrand ? `${normalizedName}::${normalizedBrand}` : normalizedName;
}

/**
 * Extracts non-negative grams for the requested macro from a food entry.
 */
export function extractMacroGrams(
  entry: Pick<FoodEntry, "protein" | "fat" | "carbs" | "fiber">,
  macro: MacroKind,
): number {
  const raw = entry[macro];
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  return Math.max(0, raw);
}

function getMacroTarget(targets: DailyTargets, macro: MacroKind): number {
  if (macro === "fiber") {
    return Math.max(0, resolveFiberTarget(targets));
  }
  return Math.max(0, targets[macro]);
}

function getMacroTargetForDate(dateKey: DateKey, targets: DailyTargets, macro: MacroKind): number {
  return getMacroTarget(getTargetsForDate(dateKey, targets), macro);
}

function resolveScopeDates(scope: MacroContributorScope): DateKey[] {
  if (scope.kind === "day") {
    return [scope.dateKey];
  }
  if (scope.kind === "window") {
    const dates: DateKey[] = [];
    for (let offset = -(scope.windowDays - 1); offset <= 0; offset += 1) {
      dates.push(shiftDateKey(scope.complianceEndDateKey, offset));
    }
    return dates;
  }
  const dates: DateKey[] = [];
  let cursor = scope.startDateKey;
  while (cursor <= scope.endDateKey) {
    dates.push(cursor);
    cursor = shiftDateKey(cursor, 1);
  }
  return dates;
}

type FoodAccumulator = {
  key: string;
  name: string;
  brand?: string;
  rawGrams: number;
  rawKcal: number;
  rawFoodGrams: number;
  hasMeasuredPortion: boolean;
  logCount: number;
  days: Set<DateKey>;
  earliestHour: Hour;
};

/**
 * Aggregates and ranks eaten food entries by their contribution to a target macro
 * across a compliance window, a single day, or a multi-day bucket.
 */
export function computeMacroContributors(params: {
  entries: readonly FoodEntry[];
  targets: DailyTargets;
  macro: MacroKind;
  scope: MacroContributorScope;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
}): MacroContributorSummary {
  const { entries, targets, macro, scope, dayFlags } = params;
  const scopeDates = resolveScopeDates(scope);
  const scopeDateSet = new Set<DateKey>(scopeDates);

  const groupedByDate = new Map<DateKey, FoodEntry[]>();
  for (const entry of entries) {
    if (entry.status === "planned") continue;
    if (!scopeDateSet.has(entry.date)) continue;
    const list = groupedByDate.get(entry.date);
    if (list) list.push(entry);
    else groupedByDate.set(entry.date, [entry]);
  }

  let loggedDays = 0;
  let sumTarget = 0;
  let rawTotalMacroGrams = 0;
  const foodMap = new Map<string, FoodAccumulator>();

  for (const dateKey of scopeDates) {
    const dayEntries = groupedByDate.get(dateKey) ?? [];
    if (dayEntries.length === 0) continue;

    const macros = sumMacros(dayEntries);
    if (scope.kind !== "day") {
      if (macros.kcal <= 0) continue;
      const flag = dayFlags?.[dateKey];
      if (flag === "partial" || flag === "fasting") continue;
    }

    loggedDays += 1;
    sumTarget += getMacroTargetForDate(dateKey, targets, macro);
    // Accumulate daily `sumMacros` subtotals once per day so floating-point
    // rounding matches `computeMacroCompliance` 1:1.
    rawTotalMacroGrams += Math.max(0, macros[macro] ?? 0);

    for (const entry of dayEntries) {
      const grams = extractMacroGrams(entry, macro);

      const key = buildContributorFoodKey(entry);
      const existing = foodMap.get(key);
      const entryKcal = Number.isFinite(entry.kcal) ? Math.max(0, entry.kcal) : 0;
      const isQuickAdd = entry.source === "quick-add";
      const entryFoodGrams = !isQuickAdd && Number.isFinite(entry.totalGrams) ? Math.max(0, entry.totalGrams) : 0;

      if (existing) {
        existing.rawGrams += grams;
        existing.rawKcal += entryKcal;
        if (!isQuickAdd) {
          existing.rawFoodGrams += entryFoodGrams;
          existing.hasMeasuredPortion = true;
        }
        existing.logCount += 1;
        existing.days.add(dateKey);
        if (entry.hour < existing.earliestHour) {
          existing.earliestHour = entry.hour;
        }
      } else {
        const trimmedName = entry.name.trim() || entry.name;
        const trimmedBrand = entry.brand?.trim() || undefined;
        foodMap.set(key, {
          key,
          name: trimmedName,
          ...(trimmedBrand ? { brand: trimmedBrand } : {}),
          rawGrams: grams,
          rawKcal: entryKcal,
          rawFoodGrams: entryFoodGrams,
          hasMeasuredPortion: !isQuickAdd,
          logCount: 1,
          days: new Set<DateKey>([dateKey]),
          earliestHour: entry.hour,
        });
      }
    }
  }

  const ranked = Array.from(foodMap.values())
    .filter((acc) => acc.rawGrams > 0)
    .sort((a, b) => {
      if (Math.abs(b.rawGrams - a.rawGrams) > FLOAT_EPS) return b.rawGrams - a.rawGrams;
      if (Math.abs(b.rawKcal - a.rawKcal) > FLOAT_EPS) return b.rawKcal - a.rawKcal;
      if (b.logCount !== a.logCount) return b.logCount - a.logCount;
      return a.name.localeCompare(b.name);
    });

  const items: MacroContributorItem[] = ranked.map((acc) => ({
    key: acc.key,
    name: acc.name,
    ...(acc.brand ? { brand: acc.brand } : {}),
    totalGrams: roundMacro(acc.rawGrams),
    avgPerLoggedDay: loggedDays > 0 ? roundMacro(acc.rawGrams / loggedDays) : 0,
    avgPerLogGrams: acc.logCount > 0 ? roundMacro(acc.rawGrams / acc.logCount) : 0,
    shareOfIntakePct: rawTotalMacroGrams > 0 ? Math.round((acc.rawGrams / rawTotalMacroGrams) * 100) : 0,
    shareOfTargetPct: sumTarget > 0 ? Math.round((acc.rawGrams / sumTarget) * 100) : 0,
    logCount: acc.logCount,
    daysLogged: acc.days.size,
    totalFoodGrams: acc.hasMeasuredPortion ? Math.round(acc.rawFoodGrams) : null,
    earliestHour: acc.earliestHour,
  }));

  const topNCount = Math.min(TOP_N, ranked.length);
  let rawTopNGrams = 0;
  for (let i = 0; i < topNCount; i += 1) {
    rawTopNGrams += ranked[i]!.rawGrams;
  }

  const fallbackTarget =
    scope.kind === "day" ? getMacroTargetForDate(scope.dateKey, targets, macro) : getMacroTarget(targets, macro);

  const avgMacroGrams =
    loggedDays > 0
      ? scope.kind === "day"
        ? roundMacro(rawTotalMacroGrams)
        : ceilMacro(rawTotalMacroGrams / loggedDays)
      : 0;
  const avgTargetGrams = loggedDays > 0 ? Math.round(sumTarget / loggedDays) : Math.round(fallbackTarget);
  const totalTargetGrams = loggedDays > 0 ? Math.round(sumTarget) : 0;
  const pctOfTarget = sumTarget > 0 && loggedDays > 0 ? Math.round((rawTotalMacroGrams / sumTarget) * 100) : 0;

  return {
    macro,
    loggedDays,
    totalMacroGrams: roundMacro(rawTotalMacroGrams),
    avgMacroGrams,
    avgTargetGrams,
    totalTargetGrams,
    pctOfTarget,
    topNCount,
    topNGrams: roundMacro(rawTopNGrams),
    topNSharePct: rawTotalMacroGrams > 0 ? Math.round((rawTopNGrams / rawTotalMacroGrams) * 100) : 0,
    totalFoodCount: items.length,
    items,
  };
}
