import { escapeCsvCell } from "./csvEscape";
import { daysBetweenDateKeys } from "./goalPlanner";
import { shiftDateKey } from "./nutrition";
import type { BowelEntry, BristolCategory, BristolType, DateKey, FoodEntry } from "./schemas";
import type { WeightTrendSeriesPoint } from "./tdee";

export type BristolScaleMeta = {
  type: BristolType;
  category: BristolCategory;
  label: string;
  description: string;
};

export const BRISTOL_SCALE: readonly BristolScaleMeta[] = [
  {
    type: 1,
    category: "constipated",
    label: "Hard lumps",
    description: "Separate hard lumps, like nuts (hard to pass)",
  },
  {
    type: 2,
    category: "constipated",
    label: "Lumpy sausage",
    description: "Sausage-shaped but lumpy",
  },
  {
    type: 3,
    category: "ideal",
    label: "Cracked sausage",
    description: "Like a sausage but with cracks on the surface",
  },
  {
    type: 4,
    category: "ideal",
    label: "Smooth & soft",
    description: "Like a sausage or snake, smooth and soft",
  },
  {
    type: 5,
    category: "loose",
    label: "Soft blobs",
    description: "Soft blobs with clear-cut edges",
  },
  {
    type: 6,
    category: "loose",
    label: "Mushy",
    description: "Fluffy pieces with ragged edges, a mushy stool",
  },
  {
    type: 7,
    category: "loose",
    label: "Watery",
    description: "Watery, no solid pieces, entirely liquid",
  },
] as const;

const BOWEL_CSV_HEADERS = [
  "Date",
  "Time",
  "Bristol Type",
  "Category",
  "Volume",
  "Urgency",
  "Symptoms",
  "Blood",
  "Mucus",
  "Note",
] as const;

const ACTIVE_LOGGER_WINDOW_DAYS = 14;
const ACTIVE_LOGGER_MIN_ENTRIES = 3;
const MAX_CORRELATION_GAP_DAYS = 7;
const MIN_REGULAR_WEIGHT_SAMPLES = 5;
const MIN_GAP_WEIGHT_SAMPLES = 3;
const MIN_POST_RELIEF_SAMPLES = 2;
const LIVE_ALERT_MIN_RESIDUAL_KG = 0.2;
const MIN_DIET_OVERLAP_ENTRIES = 5;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function getBristolCategory(type: BristolType): BristolCategory {
  if (type <= 2) return "constipated";
  if (type <= 4) return "ideal";
  return "loose";
}

export function getBristolCategoryForAvg(avg: number): BristolCategory {
  if (avg <= 2.4) return "constipated";
  if (avg <= 4.5) return "ideal";
  return "loose";
}

export function getBristolMeta(type: BristolType): BristolScaleMeta {
  return BRISTOL_SCALE[type - 1]!;
}

export function formatBowelTime(hour: number, minute?: number): string {
  const safeHour = Math.max(0, Math.min(23, Math.floor(Number.isFinite(hour) ? hour : 0)));
  const safeMinute = Math.max(
    0,
    Math.min(59, Math.floor(minute !== undefined && Number.isFinite(minute) ? minute : 0)),
  );
  return `${String(safeHour).padStart(2, "0")}:${String(safeMinute).padStart(2, "0")}`;
}

export function compareBowelEntries(a: BowelEntry, b: BowelEntry): number {
  return (
    a.date.localeCompare(b.date) ||
    a.hour - b.hour ||
    (a.minute ?? 0) - (b.minute ?? 0) ||
    a.createdAt.localeCompare(b.createdAt) ||
    a.id.localeCompare(b.id)
  );
}

export type BowelTrendPoint = {
  date: DateKey;
  count: number;
  avgBristol: number | null;
  category: BristolCategory | null;
  hasRedFlag: boolean;
  entries: BowelEntry[];
};

export type BowelTrendSummary = {
  totalCount: number;
  loggedDays: number;
  avgPerDay: number;
  avgBristol: number | null;
  idealPct: number;
  constipatedPct: number;
  loosePct: number;
  redFlagCount: number;
  daysSinceLast: number | null;
  currentIdealStreak: number;
  longestIdealStreak: number;
};

export type BowelTrendsResult = {
  points: BowelTrendPoint[];
  summary: BowelTrendSummary;
};

function isIdealDay(dayEntries: readonly BowelEntry[] | undefined): boolean {
  return (
    dayEntries !== undefined &&
    dayEntries.length > 0 &&
    dayEntries.every((e) => getBristolCategory(e.bristolType) === "ideal")
  );
}

/**
 * Computes daily bowel trend points for `days` ending at `endDate` (inclusive)
 * plus window summary statistics and ideal-day streaks over entries up to `endDate`.
 */
export function computeBowelTrends(entries: readonly BowelEntry[], days: number, endDate: DateKey): BowelTrendsResult {
  const safeDays = Math.max(1, Math.floor(Number.isFinite(days) ? days : 1));
  const byDate = new Map<DateKey, BowelEntry[]>();
  let mostRecentDate: DateKey | null = null;

  for (const entry of entries) {
    if (entry.date > endDate) continue;
    const list = byDate.get(entry.date);
    if (list) list.push(entry);
    else byDate.set(entry.date, [entry]);
    if (mostRecentDate === null || entry.date > mostRecentDate) {
      mostRecentDate = entry.date;
    }
  }

  for (const list of byDate.values()) {
    list.sort(compareBowelEntries);
  }

  const points: BowelTrendPoint[] = [];
  let totalCount = 0;
  let loggedDays = 0;
  let bristolSum = 0;
  let idealCount = 0;
  let constipatedCount = 0;
  let looseCount = 0;
  let redFlagCount = 0;

  for (let offset = -(safeDays - 1); offset <= 0; offset += 1) {
    const date = shiftDateKey(endDate, offset);
    const dayEntries = byDate.get(date) ?? [];
    const count = dayEntries.length;
    let dayBristolSum = 0;
    let hasRedFlag = false;

    for (const entry of dayEntries) {
      dayBristolSum += entry.bristolType;
      bristolSum += entry.bristolType;
      const cat = getBristolCategory(entry.bristolType);
      if (cat === "ideal") idealCount += 1;
      else if (cat === "constipated") constipatedCount += 1;
      else looseCount += 1;

      if (entry.blood || entry.mucus) {
        redFlagCount += 1;
        hasRedFlag = true;
      }
    }

    if (count > 0) loggedDays += 1;
    totalCount += count;

    const avgBristol = count > 0 ? round1(dayBristolSum / count) : null;
    points.push({
      date,
      count,
      avgBristol,
      category: avgBristol !== null ? getBristolCategoryForAvg(avgBristol) : null,
      hasRedFlag,
      entries: dayEntries,
    });
  }

  const daysSinceLast = mostRecentDate !== null ? daysBetweenDateKeys(mostRecentDate, endDate) : null;

  // Current ideal streak: consecutive calendar days ending at endDate (or endDate - 1 if today has no entries yet)
  // where every logged entry on the day is ideal (Bristol 3-4).
  let currentIdealStreak = 0;
  let cursor = byDate.has(endDate) ? endDate : shiftDateKey(endDate, -1);
  while (isIdealDay(byDate.get(cursor))) {
    currentIdealStreak += 1;
    cursor = shiftDateKey(cursor, -1);
  }

  // Longest ideal streak across all entries <= endDate.
  const idealDates: DateKey[] = [];
  for (const [date, dayEntries] of byDate.entries()) {
    if (isIdealDay(dayEntries)) {
      idealDates.push(date);
    }
  }
  idealDates.sort();

  let longestIdealStreak = 0;
  let activeRun = 0;
  let prevIdealDate: DateKey | null = null;
  for (const date of idealDates) {
    if (prevIdealDate !== null && daysBetweenDateKeys(prevIdealDate, date) === 1) {
      activeRun += 1;
    } else {
      activeRun = 1;
    }
    if (activeRun > longestIdealStreak) {
      longestIdealStreak = activeRun;
    }
    prevIdealDate = date;
  }

  return {
    points,
    summary: {
      totalCount,
      loggedDays,
      avgPerDay: round1(totalCount / safeDays),
      avgBristol: totalCount > 0 ? round1(bristolSum / totalCount) : null,
      idealPct: totalCount > 0 ? Math.round((idealCount / totalCount) * 100) : 0,
      constipatedPct: totalCount > 0 ? Math.round((constipatedCount / totalCount) * 100) : 0,
      loosePct: totalCount > 0 ? Math.round((looseCount / totalCount) * 100) : 0,
      redFlagCount,
      daysSinceLast,
      currentIdealStreak,
      longestIdealStreak,
    },
  };
}

export type BowelDietCategoryStats = {
  count: number;
  avgFiberG: number | null;
  avgKcal: number | null;
};

export type BowelDietContext = {
  overlappingEntryCount: number;
  hasEnoughData: boolean;
  byCategory: Record<BristolCategory, BowelDietCategoryStats>;
};

/**
 * Groups bowel entries by Bristol category and computes the mean preceding-24h fiber (g)
 * and calories (kcal) across eaten food logs (`status !== "planned"`).
 */
export function computeBowelDietContext(
  bowelEntries: readonly BowelEntry[],
  foodEntries: readonly FoodEntry[],
): BowelDietContext {
  const foodByDate = new Map<DateKey, FoodEntry[]>();
  for (const food of foodEntries) {
    if (food.status === "planned") continue;
    const list = foodByDate.get(food.date);
    if (list) list.push(food);
    else foodByDate.set(food.date, [food]);
  }

  const totals: Record<BristolCategory, { count: number; fiberCount: number; fiber: number; kcal: number }> = {
    constipated: { count: 0, fiberCount: 0, fiber: 0, kcal: 0 },
    ideal: { count: 0, fiberCount: 0, fiber: 0, kcal: 0 },
    loose: { count: 0, fiberCount: 0, fiber: 0, kcal: 0 },
  };

  let overlappingEntryCount = 0;

  for (const bowel of bowelEntries) {
    const prevDate = shiftDateKey(bowel.date, -1);
    const sameDayFoods = foodByDate.get(bowel.date) ?? [];
    const prevDayFoods = foodByDate.get(prevDate) ?? [];

    let windowFoodCount = 0;
    let windowHasKnownFiber = false;
    let windowFiber = 0;
    let windowKcal = 0;

    for (const food of sameDayFoods) {
      if (food.hour <= bowel.hour) {
        windowFoodCount += 1;
        if (food.fiber !== undefined) {
          windowHasKnownFiber = true;
          windowFiber += food.fiber;
        }
        windowKcal += food.kcal;
      }
    }
    for (const food of prevDayFoods) {
      if (food.hour > bowel.hour) {
        windowFoodCount += 1;
        if (food.fiber !== undefined) {
          windowHasKnownFiber = true;
          windowFiber += food.fiber;
        }
        windowKcal += food.kcal;
      }
    }

    if (windowFoodCount === 0) continue;

    const category = getBristolCategory(bowel.bristolType);
    const bucket = totals[category];
    bucket.count += 1;
    if (windowHasKnownFiber) {
      bucket.fiberCount += 1;
      bucket.fiber += windowFiber;
    }
    bucket.kcal += windowKcal;
    overlappingEntryCount += 1;
  }

  const buildStats = (cat: BristolCategory): BowelDietCategoryStats => {
    const bucket = totals[cat];
    return {
      count: bucket.count,
      avgFiberG: bucket.fiberCount > 0 ? round1(bucket.fiber / bucket.fiberCount) : null,
      avgKcal: bucket.count > 0 ? Math.round(bucket.kcal / bucket.count) : null,
    };
  };

  return {
    overlappingEntryCount,
    hasEnoughData: overlappingEntryCount >= MIN_DIET_OVERLAP_ENTRIES,
    byCategory: {
      constipated: buildStats("constipated"),
      ideal: buildStats("ideal"),
      loose: buildStats("loose"),
    },
  };
}

export type BowelWeightLiveAlert = {
  gapDays: number;
  residualKg: number;
};

export type BowelWeightCorrelation = {
  activeLogger: boolean;
  currentGapDays: number | null;
  regularCount: number;
  gapCount: number;
  hasEnoughData: boolean;
  regularResidualKg: number | null;
  gapResidualKg: number | null;
  deltaKg: number | null;
  avgPostReliefDropKg: number | null;
  gapDaysByDate: Record<DateKey, number>;
  liveAlert: BowelWeightLiveAlert | null;
};

function findMostRecentDateOnOrBefore(sortedDates: readonly DateKey[], target: DateKey): DateKey | null {
  let low = 0;
  let high = sortedDates.length - 1;
  let best: DateKey | null = null;

  while (low <= high) {
    const mid = (low + high) >> 1;
    const candidate = sortedDates[mid]!;
    if (candidate <= target) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

/**
 * Isolates transient bowel-retention scale weight using `scaleKg - trendKg` residuals
 * across regular (`0-1d` gap) vs gap (`2-7d` gap) weigh-in days. Ignores gaps `> 7` days.
 */
export function computeBowelWeightCorrelation(
  bowelEntries: readonly BowelEntry[],
  weightPoints: readonly WeightTrendSeriesPoint[],
  todayDate: DateKey,
): BowelWeightCorrelation {
  const activeWindowStart = shiftDateKey(todayDate, -(ACTIVE_LOGGER_WINDOW_DAYS - 1));
  let recentBowelCount = 0;
  const bowelDateSet = new Set<DateKey>();

  for (const entry of bowelEntries) {
    bowelDateSet.add(entry.date);
    if (entry.date >= activeWindowStart && entry.date <= todayDate) {
      recentBowelCount += 1;
    }
  }

  const activeLogger = recentBowelCount >= ACTIVE_LOGGER_MIN_ENTRIES;
  const sortedBowelDates = Array.from(bowelDateSet).sort();

  const sortedWeights = [...weightPoints].sort((a, b) => a.date.localeCompare(b.date));
  const weightByDate = new Map<DateKey, WeightTrendSeriesPoint>();
  for (const pt of sortedWeights) {
    weightByDate.set(pt.date, pt);
  }

  const gapDaysByDate: Record<DateKey, number> = {};
  const regularResiduals: number[] = [];
  const gapResiduals: number[] = [];
  const postReliefDrops: number[] = [];

  for (const pt of sortedWeights) {
    if (!Number.isFinite(pt.scaleKg) || !Number.isFinite(pt.trendKg)) continue;
    const lastBowelDate = findMostRecentDateOnOrBefore(sortedBowelDates, pt.date);
    if (lastBowelDate === null) continue;

    const gap = daysBetweenDateKeys(lastBowelDate, pt.date);
    if (gap < 0 || gap > MAX_CORRELATION_GAP_DAYS) continue;

    const residual = pt.scaleKg - pt.trendKg;
    if (gap <= 1) {
      regularResiduals.push(residual);
    } else {
      gapDaysByDate[pt.date] = gap;
      gapResiduals.push(residual);

      const nextDay = shiftDateKey(pt.date, 1);
      const nextWeight = weightByDate.get(nextDay);
      if (nextWeight !== undefined && Number.isFinite(nextWeight.scaleKg) && bowelDateSet.has(nextDay)) {
        postReliefDrops.push(nextWeight.scaleKg - pt.scaleKg);
      }
    }
  }

  const regularCount = regularResiduals.length;
  const gapCount = gapResiduals.length;
  const hasEnoughData = regularCount >= MIN_REGULAR_WEIGHT_SAMPLES && gapCount >= MIN_GAP_WEIGHT_SAMPLES;

  let regularResidualKg: number | null = null;
  let gapResidualKg: number | null = null;
  let deltaKg: number | null = null;

  if (hasEnoughData) {
    const rawRegular = regularResiduals.reduce((acc, v) => acc + v, 0) / regularCount;
    const rawGap = gapResiduals.reduce((acc, v) => acc + v, 0) / gapCount;
    regularResidualKg = round2(rawRegular);
    gapResidualKg = round2(rawGap);
    deltaKg = round2(rawGap - rawRegular);
  }

  const avgPostReliefDropKg =
    postReliefDrops.length >= MIN_POST_RELIEF_SAMPLES
      ? round2(postReliefDrops.reduce((acc, v) => acc + v, 0) / postReliefDrops.length)
      : null;

  const latestBowelBeforeToday = findMostRecentDateOnOrBefore(sortedBowelDates, todayDate);
  const rawCurrentGap = latestBowelBeforeToday !== null ? daysBetweenDateKeys(latestBowelBeforeToday, todayDate) : null;
  const currentGapDays =
    rawCurrentGap !== null && rawCurrentGap >= 0 && rawCurrentGap <= MAX_CORRELATION_GAP_DAYS ? rawCurrentGap : null;

  let liveAlert: BowelWeightLiveAlert | null = null;
  let latestWeight: WeightTrendSeriesPoint | undefined;
  for (let i = sortedWeights.length - 1; i >= 0; i -= 1) {
    const candidate = sortedWeights[i]!;
    if (candidate.date <= todayDate) {
      latestWeight = candidate;
      break;
    }
  }
  if (
    activeLogger &&
    latestWeight !== undefined &&
    Number.isFinite(latestWeight.scaleKg) &&
    Number.isFinite(latestWeight.trendKg) &&
    currentGapDays !== null &&
    currentGapDays >= 2 &&
    currentGapDays <= MAX_CORRELATION_GAP_DAYS
  ) {
    const weightAgeDays = daysBetweenDateKeys(latestWeight.date, todayDate);
    const latestResidual = round2(latestWeight.scaleKg - latestWeight.trendKg);
    if (weightAgeDays >= 0 && weightAgeDays <= 1 && latestResidual >= LIVE_ALERT_MIN_RESIDUAL_KG) {
      liveAlert = {
        gapDays: currentGapDays,
        residualKg: latestResidual,
      };
    }
  }

  return {
    activeLogger,
    currentGapDays,
    regularCount,
    gapCount,
    hasEnoughData,
    regularResidualKg,
    gapResidualKg,
    deltaKg,
    avgPostReliefDropKg,
    gapDaysByDate,
    liveAlert,
  };
}

/**
 * Generates an RFC 4180 CSV export of bowel entries sorted chronologically.
 */
export function exportBowelEntriesCsv(entries: readonly BowelEntry[]): string {
  const sorted = [...entries].sort(compareBowelEntries);
  const lines: string[] = [BOWEL_CSV_HEADERS.join(",")];

  for (const entry of sorted) {
    const row = [
      entry.date,
      formatBowelTime(entry.hour, entry.minute),
      String(entry.bristolType),
      getBristolCategory(entry.bristolType),
      entry.volume ?? "",
      entry.urgency ?? "",
      entry.symptoms?.join("; ") ?? "",
      entry.blood ? "Yes" : "No",
      entry.mucus ? "Yes" : "No",
      entry.note ?? "",
    ];
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(","));
  }

  return `${lines.join("\n")}\n`;
}
