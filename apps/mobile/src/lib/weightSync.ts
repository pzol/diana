import {
  DateKeySchema,
  daysBetweenDateKeys,
  parseDateKey,
  shiftDateKey,
  toDateKey,
  type DateKey,
  type WeightEntry,
  type WeightSource,
} from "@diana/contracts";

export const DEFAULT_HEALTH_CONNECT_SYNC_DAYS = 30;

/**
 * Computes the Health Connect replacement window strictly inside the `[now - days, now]` read range
 * so morning weigh-ins on day `-days` (before current time of day) are never deleted during sync.
 */
export function computeHealthConnectReplaceWindow(endDate: DateKey, days: number): WeightReplaceWindow {
  const safeDays = Math.max(
    1,
    Math.min(365, Math.floor(Number.isFinite(days) ? days : DEFAULT_HEALTH_CONNECT_SYNC_DAYS)),
  );
  return {
    source: "health-connect",
    startDate: shiftDateKey(endDate, -Math.max(0, safeDays - 1)),
    endDate,
  };
}

export type RawHealthConnectWeightRecord = {
  id: string;
  date: string;
  recordedAt: string;
  weightKg: number;
};

export type WeightReplaceWindow = {
  source: WeightSource;
  startDate: DateKey;
  endDate: DateKey;
};

export type WeightTrendPoint = {
  date: DateKey;
  scaleWeightKg: number;
  trendWeightKg: number;
  source: WeightSource;
};

export type WeightTrendSummary = {
  points: WeightTrendPoint[];
  latestEntry: WeightEntry | null;
  latestScaleKg: number | null;
  latestTrendKg: number | null;
  delta7dKg: number | null;
  entryCount: number;
};

export function roundWeightKg(kg: number): number {
  return Math.round(kg * 100) / 100;
}

function isValidCalendarDateKey(date: string): date is DateKey {
  if (!DateKeySchema.safeParse(date).success) return false;
  return toDateKey(parseDateKey(date as DateKey)) === date;
}

function isValidWeightEntry(entry: WeightEntry): boolean {
  return (
    entry.id.trim().length > 0 &&
    entry.recordedAt.trim().length > 0 &&
    isValidCalendarDateKey(entry.date) &&
    Number.isFinite(entry.weightKg) &&
    entry.weightKg >= 20 &&
    entry.weightKg <= 400
  );
}

/**
 * Pure mapper converting raw native Health Connect weight records into validated `WeightEntry` objects.
 */
export function mapHealthConnectRecords(rawRecords: readonly RawHealthConnectWeightRecord[]): WeightEntry[] {
  const mapped: WeightEntry[] = [];
  for (const rec of rawRecords) {
    if (!rec.id.trim() || !rec.recordedAt.trim()) continue;
    if (!isValidCalendarDateKey(rec.date)) continue;
    if (!Number.isFinite(rec.weightKg) || rec.weightKg < 20 || rec.weightKg > 400) continue;
    mapped.push({
      id: rec.id,
      date: rec.date,
      recordedAt: rec.recordedAt,
      weightKg: roundWeightKg(rec.weightKg),
      source: "health-connect",
    });
  }
  return mapped;
}

function recordedAtSortValue(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function isNewerReading(
  candidate: WeightEntry,
  incumbent: WeightEntry,
  candidateFromIncoming: boolean,
  incumbentFromIncoming: boolean,
): boolean {
  const candTs = recordedAtSortValue(candidate.recordedAt);
  const incTs = recordedAtSortValue(incumbent.recordedAt);
  if (candTs !== incTs) return candTs > incTs;

  // Only fall back to string comparison when timestamps are non-finite (avoids ".000Z" vs "Z" tie inversion).
  if (!Number.isFinite(candTs) && candidate.recordedAt !== incumbent.recordedAt) {
    return candidate.recordedAt > incumbent.recordedAt;
  }

  if (candidateFromIncoming !== incumbentFromIncoming) {
    return candidateFromIncoming;
  }

  return candidate.id > incumbent.id;
}

/**
 * Checks whether two normalized weight entry arrays are identical.
 */
export function areWeightEntriesEqual(a: readonly WeightEntry[], b: readonly WeightEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.id !== right.id ||
      left.date !== right.date ||
      left.recordedAt !== right.recordedAt ||
      left.weightKg !== right.weightKg ||
      left.source !== right.source
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Merges `existing` and `incoming` weight readings:
 * - Optionally replaces existing readings of `replaceWindow.source` within `[startDate, endDate]`
 *   so records deleted or corrected in Health Connect do not linger locally.
 * - Filters out invalid/non-finite readings.
 * - Dedupes by `id` (incoming wins on matching id).
 * - Collapses multiple readings on the same calendar day to the latest reading for that date.
 * - Sorts ascending by calendar date (`YYYY-MM-DD`).
 */
export function mergeWeightEntries(
  existing: readonly WeightEntry[],
  incoming: readonly WeightEntry[],
  options?: { replaceWindow?: WeightReplaceWindow },
): WeightEntry[] {
  const replaceWindow = options?.replaceWindow;
  const byId = new Map<string, { entry: WeightEntry; fromIncoming: boolean }>();

  for (const raw of existing) {
    if (!isValidWeightEntry(raw)) continue;
    if (
      replaceWindow &&
      raw.source === replaceWindow.source &&
      raw.date >= replaceWindow.startDate &&
      raw.date <= replaceWindow.endDate
    ) {
      continue;
    }
    const normalized: WeightEntry = { ...raw, weightKg: roundWeightKg(raw.weightKg) };
    byId.set(normalized.id, { entry: normalized, fromIncoming: false });
  }

  for (const raw of incoming) {
    if (!isValidWeightEntry(raw)) continue;
    const normalized: WeightEntry = { ...raw, weightKg: roundWeightKg(raw.weightKg) };
    byId.set(normalized.id, { entry: normalized, fromIncoming: true });
  }

  const byDate = new Map<DateKey, { entry: WeightEntry; fromIncoming: boolean }>();
  for (const item of byId.values()) {
    const current = byDate.get(item.entry.date);
    if (!current || isNewerReading(item.entry, current.entry, item.fromIncoming, current.fromIncoming)) {
      byDate.set(item.entry.date, item);
    }
  }

  return [...byDate.values()].map((item) => item.entry).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Computes MacroFactor-style weight trend metrics over weight entries:
 * - Normalizes & deduplicates entries ascending by date.
 * - Computes a day-gap-aware 7-day EMA trend weight:
 *   `effectiveAlpha = 1 - (1 - alpha) ** daysGap` where `alpha = 2 / (span + 1)`
 *   so sparse multi-week gaps decay accurately instead of acting like consecutive days.
 * - Computes 7-day trend delta against the point closest to `latestDate - 7 days` within
 *   `[latestDate - 10d, latestDate - 3d]`, returning `null` if no reference point exists in that window.
 */
export function computeWeightTrend(entries: readonly WeightEntry[], emaSpan = 7): WeightTrendSummary {
  const normalized = mergeWeightEntries([], entries);
  if (normalized.length === 0) {
    return {
      points: [],
      latestEntry: null,
      latestScaleKg: null,
      latestTrendKg: null,
      delta7dKg: null,
      entryCount: 0,
    };
  }

  const safeSpan = Math.max(2, Math.floor(emaSpan));
  const dailyAlpha = 2 / (safeSpan + 1);

  let ema = normalized[0]!.weightKg;
  const points: WeightTrendPoint[] = [];

  for (let i = 0; i < normalized.length; i += 1) {
    const entry = normalized[i]!;
    if (i > 0) {
      const prev = normalized[i - 1]!;
      const daysGap = Math.max(1, daysBetweenDateKeys(prev.date, entry.date));
      const effectiveAlpha = 1 - Math.pow(1 - dailyAlpha, daysGap);
      ema = effectiveAlpha * entry.weightKg + (1 - effectiveAlpha) * ema;
    }
    points.push({
      date: entry.date,
      scaleWeightKg: entry.weightKg,
      trendWeightKg: roundWeightKg(ema),
      source: entry.source,
    });
  }

  const latestEntry = normalized[normalized.length - 1]!;
  const latestPoint = points[points.length - 1]!;

  let delta7dKg: number | null = null;
  if (points.length >= 2) {
    let bestRef: WeightTrendPoint | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let i = 0; i < points.length - 1; i += 1) {
      const pt = points[i]!;
      const daysAgo = daysBetweenDateKeys(pt.date, latestPoint.date);
      if (daysAgo < 3 || daysAgo > 10) continue;
      const distFrom7 = Math.abs(daysAgo - 7);
      if (distFrom7 < bestDistance || (distFrom7 === bestDistance && bestRef && pt.date > bestRef.date)) {
        bestDistance = distFrom7;
        bestRef = pt;
      }
    }
    if (bestRef) {
      delta7dKg = roundWeightKg(latestPoint.trendWeightKg - bestRef.trendWeightKg);
    }
  }

  return {
    points,
    latestEntry,
    latestScaleKg: latestPoint.scaleWeightKg,
    latestTrendKg: latestPoint.trendWeightKg,
    delta7dKg,
    entryCount: normalized.length,
  };
}
