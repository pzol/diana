import { parseDateKey } from "./nutrition";
import type { DailyTargets, DateKey, DayBudgetMode, DayBudgetSchedule, WeekdayOffsetsKcal } from "./schemas";

export type WeekdayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const WEEKDAY_SHORT_LABELS: readonly [string, string, string, string, string, string, string] = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
];

export const WEEKDAY_TINY_LABELS: readonly [string, string, string, string, string, string, string] = [
  "M",
  "T",
  "W",
  "T",
  "F",
  "S",
  "S",
];

export const MIN_SAFE_SHIFTED_KCAL = 1200;
const MIN_DAY_KCAL = 500;
const MAX_DAY_KCAL = 10000;
const MAX_ABS_OFFSET_KCAL = 3000;
const SAFE_FAT_FLOOR_G = 25;
const SAFE_CARBS_FLOOR_G = 20;
const MAX_FAT_G = 400;
const MAX_CARBS_G = 1200;

/**
 * Higher-weekends preset ratios: Mon–Thu -9%, Fri–Sun +12%.
 * Exact sum: 4 * (-0.09) + 3 * (0.12) = -0.36 + 0.36 = 0.
 */
const HIGHER_WEEKENDS_RATIOS: readonly [number, number, number, number, number, number, number] = [
  -0.09, -0.09, -0.09, -0.09, 0.12, 0.12, 0.12,
];

export const ZERO_WEEKDAY_OFFSETS: WeekdayOffsetsKcal = [0, 0, 0, 0, 0, 0, 0];

/** Returns Monday-first weekday index: 0 = Mon, 1 = Tue, ..., 6 = Sun. */
export function weekdayIndexFromDateKey(dateKey: DateKey): WeekdayIndex {
  const jsDay = parseDateKey(dateKey).getDay();
  return (jsDay === 0 ? 6 : jsDay - 1) as WeekdayIndex;
}

function clampBaseKcal(kcal: number): number {
  if (!Number.isFinite(kcal)) return MIN_DAY_KCAL;
  return Math.max(MIN_DAY_KCAL, Math.min(MAX_DAY_KCAL, Math.round(kcal)));
}

function minShiftedDayKcal(baseKcal: number): number {
  return baseKcal >= MIN_SAFE_SHIFTED_KCAL ? MIN_SAFE_SHIFTED_KCAL : Math.min(baseKcal, MIN_DAY_KCAL);
}

function clampOffsetForBase(baseKcal: number, offset: number): number {
  const minDay = minShiftedDayKcal(baseKcal);
  const minOffset = Math.max(-MAX_ABS_OFFSET_KCAL, minDay - baseKcal);
  const maxOffset = Math.min(MAX_ABS_OFFSET_KCAL, MAX_DAY_KCAL - baseKcal);
  const rounded = Number.isFinite(offset) ? Math.round(offset) : 0;
  return Math.max(minOffset, Math.min(maxOffset, rounded));
}

/**
 * Normalizes 7 integer weekday offsets so that:
 * 1) Every day stays within `[minSafeDayKcal, 10000]` kcal (`baseKcal + offset`) and `[-3000, 3000]` offset.
 * 2) The 7 offsets sum to exactly `0` (`sum(Mon..Sun) === 7 * baseKcal`).
 *
 * When `lockedIndex` is provided, that day's offset is preserved as closely as bounds allow
 * and the balancing delta is distributed evenly across the remaining 6 days.
 */
export function balanceCustomOffsets(
  baseKcalInput: number,
  rawOffsets?: readonly number[],
  lockedIndex?: WeekdayIndex,
): WeekdayOffsetsKcal {
  const baseKcal = clampBaseKcal(baseKcalInput);
  const minDay = minShiftedDayKcal(baseKcal);
  const minOffset = Math.max(-MAX_ABS_OFFSET_KCAL, minDay - baseKcal);
  const maxOffset = Math.min(MAX_ABS_OFFSET_KCAL, MAX_DAY_KCAL - baseKcal);

  const offsets: number[] = [];
  for (let i = 0; i < 7; i += 1) {
    offsets.push(clampOffsetForBase(baseKcal, rawOffsets?.[i] ?? 0));
  }

  // First pass: distribute bulk residual across unlocked indices (or all indices if none locked).
  const candidateIndices =
    lockedIndex !== undefined ? [0, 1, 2, 3, 4, 5, 6].filter((i) => i !== lockedIndex) : [0, 1, 2, 3, 4, 5, 6];

  const adjustIndices = (indices: readonly number[]) => {
    let sum = offsets.reduce((acc, v) => acc + v, 0);
    if (sum === 0 || indices.length === 0) return;

    // Distribute equal integer steps while respecting per-day bounds.
    let guard = 0;
    while (sum !== 0 && guard < 20) {
      guard += 1;
      const adjustable = indices.filter((idx) => (sum > 0 ? offsets[idx]! > minOffset : offsets[idx]! < maxOffset));
      if (adjustable.length === 0) break;

      const step =
        sum > 0 ? -Math.max(1, Math.floor(sum / adjustable.length)) : Math.max(1, Math.floor(-sum / adjustable.length));
      for (const idx of adjustable) {
        if (sum === 0) break;
        const current = offsets[idx]!;
        const desired = current + (Math.abs(step) > Math.abs(sum) ? -sum : step);
        const clamped = Math.max(minOffset, Math.min(maxOffset, desired));
        const applied = clamped - current;
        offsets[idx] = clamped;
        sum += applied;
      }
    }
  };

  adjustIndices(candidateIndices);
  if (offsets.reduce((acc, v) => acc + v, 0) !== 0 && lockedIndex !== undefined) {
    // Only touch lockedIndex if the other 6 days hit hard bounds.
    adjustIndices([lockedIndex]);
  }

  return [offsets[0]!, offsets[1]!, offsets[2]!, offsets[3]!, offsets[4]!, offsets[5]!, offsets[6]!];
}

/**
 * Builds a normalized `DayBudgetSchedule` guaranteed to satisfy exact weekly calorie invariance:
 * `sum(Mon..Sun kcal) === 7 * baseTargets.kcal`.
 */
export function buildDayBudgetSchedule(
  mode: DayBudgetMode,
  baseTargets: Pick<DailyTargets, "kcal">,
  customOffsets?: readonly number[],
): DayBudgetSchedule {
  if (mode === "even") {
    return {
      mode: "even",
      dayOffsetsKcal: [...ZERO_WEEKDAY_OFFSETS] as WeekdayOffsetsKcal,
    };
  }

  const baseKcal = clampBaseKcal(baseTargets.kcal);

  if (mode === "higher-weekends") {
    const raw = HIGHER_WEEKENDS_RATIOS.map((ratio) => Math.round(baseKcal * ratio));
    return {
      mode: "higher-weekends",
      dayOffsetsKcal: balanceCustomOffsets(baseKcal, raw),
    };
  }

  return {
    mode: "custom",
    dayOffsetsKcal: balanceCustomOffsets(baseKcal, customOffsets),
  };
}

/**
 * Scales daily macros for a shifted calorie target while anchoring protein at `baseTargets.protein`.
 * The calorie delta (`dayKcal - baseTargets.kcal`) is distributed across fat and carbs in proportion
 * to their base calorie share, clamped to safe floors and schema ceilings.
 */
function scaleProteinAnchoredMacros(baseTargets: DailyTargets, dayKcal: number): DailyTargets {
  const protein = baseTargets.protein;
  const deltaKcal = dayKcal - baseTargets.kcal;

  if (deltaKcal === 0) {
    return {
      kcal: dayKcal,
      protein,
      fat: baseTargets.fat,
      carbs: baseTargets.carbs,
      ...(baseTargets.fiber !== undefined ? { fiber: baseTargets.fiber } : {}),
    };
  }

  const baseFatKcal = Math.max(0, baseTargets.fat) * 9;
  const baseCarbsKcal = Math.max(0, baseTargets.carbs) * 4;
  const nonProteinKcal = baseFatKcal + baseCarbsKcal;

  const fatShare = nonProteinKcal > 0 ? baseFatKcal / nonProteinKcal : 0.35;
  const carbsShare = nonProteinKcal > 0 ? baseCarbsKcal / nonProteinKcal : 0.65;

  const fatFloor = Math.min(baseTargets.fat, SAFE_FAT_FLOOR_G);
  const carbsFloor = Math.min(baseTargets.carbs, SAFE_CARBS_FLOOR_G);

  const rawFatDeltaKcal = deltaKcal * fatShare;
  const rawCarbsDeltaKcal = deltaKcal * carbsShare;

  const unclampedFat = baseTargets.fat + rawFatDeltaKcal / 9;
  const unclampedCarbs = baseTargets.carbs + rawCarbsDeltaKcal / 4;

  let fat = Math.max(fatFloor, Math.min(MAX_FAT_G, Math.round(unclampedFat)));
  let carbs = Math.max(carbsFloor, Math.min(MAX_CARBS_G, Math.round(unclampedCarbs)));

  // If one macro hit its floor while cutting calories, spill the unabsorbed kcal reduction to the other.
  if (deltaKcal < 0) {
    if (unclampedFat < fatFloor && carbs > carbsFloor) {
      const unabsorbedKcal = (fatFloor - unclampedFat) * 9;
      carbs = Math.max(carbsFloor, Math.min(MAX_CARBS_G, Math.round(unclampedCarbs - unabsorbedKcal / 4)));
    } else if (unclampedCarbs < carbsFloor && fat > fatFloor) {
      const unabsorbedKcal = (carbsFloor - unclampedCarbs) * 4;
      fat = Math.max(fatFloor, Math.min(MAX_FAT_G, Math.round(unclampedFat - unabsorbedKcal / 9)));
    }
  }

  return {
    kcal: dayKcal,
    protein,
    fat,
    carbs,
    ...(baseTargets.fiber !== undefined ? { fiber: baseTargets.fiber } : {}),
  };
}

/**
 * Resolves the active calorie & macro targets for a specific calendar `dateKey`.
 * Uses `schedule` when provided, otherwise falls back to `baseTargets.dayBudgetSchedule`.
 * Defaults to `even` (returns `baseTargets` unchanged) when no schedule is set.
 */
export function getTargetsForDate(
  dateKey: DateKey,
  baseTargets: DailyTargets,
  schedule?: DayBudgetSchedule,
): DailyTargets {
  const activeSchedule = schedule ?? baseTargets.dayBudgetSchedule;
  if (!activeSchedule || activeSchedule.mode === "even") {
    return {
      kcal: baseTargets.kcal,
      protein: baseTargets.protein,
      fat: baseTargets.fat,
      carbs: baseTargets.carbs,
      ...(baseTargets.fiber !== undefined ? { fiber: baseTargets.fiber } : {}),
    };
  }

  const normalized = buildDayBudgetSchedule(activeSchedule.mode, baseTargets, activeSchedule.dayOffsetsKcal);
  const weekdayIdx = weekdayIndexFromDateKey(dateKey);
  const offset = normalized.dayOffsetsKcal?.[weekdayIdx] ?? 0;
  const dayKcal = clampBaseKcal(baseTargets.kcal + offset);
  return scaleProteinAnchoredMacros(baseTargets, dayKcal);
}

export type WeekdayTargetPreview = {
  weekdayIndex: WeekdayIndex;
  shortLabel: string;
  tinyLabel: string;
  offsetKcal: number;
  targets: DailyTargets;
};

/**
 * Returns the full Mon–Sun 7-day breakdown for previewing and editing a weekly budget schedule.
 */
export function getWeeklyTargetBreakdown(
  baseTargets: DailyTargets,
  schedule?: DayBudgetSchedule,
): {
  schedule: DayBudgetSchedule;
  weeklyKcalTotal: number;
  days: WeekdayTargetPreview[];
} {
  const activeSchedule = schedule ?? baseTargets.dayBudgetSchedule;
  const normalized = buildDayBudgetSchedule(
    activeSchedule?.mode ?? "even",
    baseTargets,
    activeSchedule?.dayOffsetsKcal,
  );
  const offsets = normalized.dayOffsetsKcal ?? ZERO_WEEKDAY_OFFSETS;

  const days: WeekdayTargetPreview[] = [];
  let weeklyKcalTotal = 0;

  for (let i = 0; i < 7; i += 1) {
    const idx = i as WeekdayIndex;
    const offsetKcal = offsets[idx]!;
    const dayKcal = clampBaseKcal(baseTargets.kcal + offsetKcal);
    weeklyKcalTotal += dayKcal;
    days.push({
      weekdayIndex: idx,
      shortLabel: WEEKDAY_SHORT_LABELS[idx]!,
      tinyLabel: WEEKDAY_TINY_LABELS[idx]!,
      offsetKcal,
      targets: scaleProteinAnchoredMacros(baseTargets, dayKcal),
    });
  }

  return {
    schedule: normalized,
    weeklyKcalTotal,
    days,
  };
}
