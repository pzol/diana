import { roundKcal, sumMacros, type DailyTargets, type DateKey, type FoodEntry } from "@diana/contracts";

export type WidgetSnapshot = {
  dateKey: DateKey;
  kcal: number;
  kcalTarget: number;
  /** Consumed calories / daily target, clamped to [0, 1] for the progress ring. */
  kcalProgress: number;
  protein: number;
  proteinTarget: number;
  proteinPct: number;
  fat: number;
  fatTarget: number;
  fatPct: number;
  carbs: number;
  carbsTarget: number;
  carbsPct: number;
  updatedAt: string;
};

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return Math.round(value * 10000) / 10000;
}

function computePct(consumed: number, target: number): number {
  if (!Number.isFinite(consumed) || !Number.isFinite(target) || target <= 0 || consumed <= 0) {
    return 0;
  }
  return Math.max(0, Math.round((consumed / target) * 100));
}

export function computeWidgetSnapshot(input: {
  entries: readonly FoodEntry[];
  targets: DailyTargets;
  dateKey: DateKey;
  updatedAt?: string;
}): WidgetSnapshot {
  const { entries, targets, dateKey } = input;
  const eatenToday = entries.filter((entry) => entry.date === dateKey && entry.status !== "planned");
  const totals = sumMacros(eatenToday);

  const kcal = Math.max(0, roundKcal(totals.kcal));
  const kcalTarget = Math.max(0, roundKcal(targets.kcal));
  const kcalProgress = kcalTarget > 0 ? clampUnit(totals.kcal / kcalTarget) : 0;

  const protein = Math.max(0, Math.round(totals.protein));
  const proteinTarget = Math.max(0, Math.round(targets.protein));
  const proteinPct = computePct(totals.protein, targets.protein);

  const fat = Math.max(0, Math.round(totals.fat));
  const fatTarget = Math.max(0, Math.round(targets.fat));
  const fatPct = computePct(totals.fat, targets.fat);

  const carbs = Math.max(0, Math.round(totals.carbs));
  const carbsTarget = Math.max(0, Math.round(targets.carbs));
  const carbsPct = computePct(totals.carbs, targets.carbs);

  return {
    dateKey,
    kcal,
    kcalTarget,
    kcalProgress,
    protein,
    proteinTarget,
    proteinPct,
    fat,
    fatTarget,
    fatPct,
    carbs,
    carbsTarget,
    carbsPct,
    updatedAt: input.updatedAt ?? new Date().toISOString(),
  };
}

export function serializeWidgetSnapshot(snapshot: WidgetSnapshot): string {
  return JSON.stringify(snapshot);
}

export function parseWidgetScanParam(scan: string | string[] | undefined): boolean {
  const raw = Array.isArray(scan) ? scan[0] : scan;
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}
