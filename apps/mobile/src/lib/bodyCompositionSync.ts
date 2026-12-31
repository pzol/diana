import {
  DateKeySchema,
  daysBetweenDateKeys,
  parseDateKey,
  toDateKey,
  type BodyFatEntry,
  type DateKey,
  type LeanBodyMassEntry,
  type WeightSource,
} from "@diana/contracts";
import type { WeightReplaceWindow } from "./weightSync";

export type RawHealthConnectBodyFatRecord = {
  id: string;
  date: string;
  recordedAt: string;
  percentage: number;
};

export type RawHealthConnectLeanBodyMassRecord = {
  id: string;
  date: string;
  recordedAt: string;
  massKg: number;
};

export type BodyFatTrendPoint = {
  date: DateKey;
  bodyFatPct: number;
  trendPct: number;
  source: WeightSource;
};

export type BodyFatTrendSummary = {
  points: BodyFatTrendPoint[];
  latestEntry: BodyFatEntry | null;
  latestPct: number | null;
  latestTrendPct: number | null;
  delta7dPct: number | null;
  entryCount: number;
};

export type LeanBodyMassTrendPoint = {
  date: DateKey;
  massKg: number;
  trendKg: number;
  source: WeightSource;
};

export type LeanBodyMassTrendSummary = {
  points: LeanBodyMassTrendPoint[];
  latestEntry: LeanBodyMassEntry | null;
  latestKg: number | null;
  latestTrendKg: number | null;
  delta7dKg: number | null;
  entryCount: number;
};

export function roundBodyFatPct(pct: number): number {
  return Math.round(pct * 10) / 10;
}

const MANUAL_BODY_FAT_RANGE_ERROR = "Enter a valid body fat % between 1 and 75.";

export function parseOptionalManualBodyFatPct(
  raw: string,
): { ok: true; bodyFatPct: number | null } | { ok: false; error: string } {
  const normalized = raw.trim().replaceAll(",", ".");
  if (normalized.length === 0) {
    return { ok: true, bodyFatPct: null };
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 75) {
    return { ok: false, error: MANUAL_BODY_FAT_RANGE_ERROR };
  }
  return { ok: true, bodyFatPct: roundBodyFatPct(parsed) };
}

export function roundLeanMassKg(kg: number): number {
  return Math.round(kg * 100) / 100;
}

function isValidCalendarDateKey(date: string): date is DateKey {
  if (!DateKeySchema.safeParse(date).success) return false;
  return toDateKey(parseDateKey(date as DateKey)) === date;
}

function recordedAtSortValue(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function isNewerByTimestamp<T extends { id: string; recordedAt: string }>(
  candidate: T,
  incumbent: T,
  candidateFromIncoming: boolean,
  incumbentFromIncoming: boolean,
): boolean {
  const candTs = recordedAtSortValue(candidate.recordedAt);
  const incTs = recordedAtSortValue(incumbent.recordedAt);
  if (candTs !== incTs) return candTs > incTs;
  if (!Number.isFinite(candTs) && candidate.recordedAt !== incumbent.recordedAt) {
    return candidate.recordedAt > incumbent.recordedAt;
  }
  if (candidateFromIncoming !== incumbentFromIncoming) {
    return candidateFromIncoming;
  }
  return candidate.id > incumbent.id;
}

function isValidBodyFatEntry(entry: BodyFatEntry): boolean {
  return (
    entry.id.trim().length > 0 &&
    entry.recordedAt.trim().length > 0 &&
    isValidCalendarDateKey(entry.date) &&
    Number.isFinite(entry.percentage) &&
    entry.percentage >= 1 &&
    entry.percentage <= 75
  );
}

function isValidLeanBodyMassEntry(entry: LeanBodyMassEntry): boolean {
  return (
    entry.id.trim().length > 0 &&
    entry.recordedAt.trim().length > 0 &&
    isValidCalendarDateKey(entry.date) &&
    Number.isFinite(entry.massKg) &&
    entry.massKg >= 10 &&
    entry.massKg <= 250
  );
}

export function mapHealthConnectBodyFatRecords(rawRecords: readonly RawHealthConnectBodyFatRecord[]): BodyFatEntry[] {
  const mapped: BodyFatEntry[] = [];
  for (const rec of rawRecords) {
    if (!rec.id.trim() || !rec.recordedAt.trim()) continue;
    if (!isValidCalendarDateKey(rec.date)) continue;
    if (!Number.isFinite(rec.percentage) || rec.percentage < 1 || rec.percentage > 75) continue;
    mapped.push({
      id: rec.id,
      date: rec.date,
      recordedAt: rec.recordedAt,
      percentage: roundBodyFatPct(rec.percentage),
      source: "health-connect",
    });
  }
  return mapped;
}

export function mapHealthConnectLeanBodyMassRecords(
  rawRecords: readonly RawHealthConnectLeanBodyMassRecord[],
): LeanBodyMassEntry[] {
  const mapped: LeanBodyMassEntry[] = [];
  for (const rec of rawRecords) {
    if (!rec.id.trim() || !rec.recordedAt.trim()) continue;
    if (!isValidCalendarDateKey(rec.date)) continue;
    if (!Number.isFinite(rec.massKg) || rec.massKg < 10 || rec.massKg > 250) continue;
    mapped.push({
      id: rec.id,
      date: rec.date,
      recordedAt: rec.recordedAt,
      massKg: roundLeanMassKg(rec.massKg),
      source: "health-connect",
    });
  }
  return mapped;
}

export function areBodyFatEntriesEqual(a: readonly BodyFatEntry[], b: readonly BodyFatEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.id !== right.id ||
      left.date !== right.date ||
      left.recordedAt !== right.recordedAt ||
      left.percentage !== right.percentage ||
      left.source !== right.source
    ) {
      return false;
    }
  }
  return true;
}

export function areLeanBodyMassEntriesEqual(a: readonly LeanBodyMassEntry[], b: readonly LeanBodyMassEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.id !== right.id ||
      left.date !== right.date ||
      left.recordedAt !== right.recordedAt ||
      left.massKg !== right.massKg ||
      left.source !== right.source
    ) {
      return false;
    }
  }
  return true;
}

export function mergeBodyFatEntries(
  existing: readonly BodyFatEntry[],
  incoming: readonly BodyFatEntry[],
  options?: { replaceWindow?: WeightReplaceWindow },
): BodyFatEntry[] {
  const replaceWindow = options?.replaceWindow;
  const byId = new Map<string, { entry: BodyFatEntry; fromIncoming: boolean }>();

  for (const raw of existing) {
    if (!isValidBodyFatEntry(raw)) continue;
    if (
      replaceWindow &&
      raw.source === replaceWindow.source &&
      raw.date >= replaceWindow.startDate &&
      raw.date <= replaceWindow.endDate
    ) {
      continue;
    }
    const normalized: BodyFatEntry = { ...raw, percentage: roundBodyFatPct(raw.percentage) };
    byId.set(normalized.id, { entry: normalized, fromIncoming: false });
  }

  for (const raw of incoming) {
    if (!isValidBodyFatEntry(raw)) continue;
    const normalized: BodyFatEntry = { ...raw, percentage: roundBodyFatPct(raw.percentage) };
    byId.set(normalized.id, { entry: normalized, fromIncoming: true });
  }

  const byDate = new Map<DateKey, { entry: BodyFatEntry; fromIncoming: boolean }>();
  for (const item of byId.values()) {
    const current = byDate.get(item.entry.date);
    if (!current || isNewerByTimestamp(item.entry, current.entry, item.fromIncoming, current.fromIncoming)) {
      byDate.set(item.entry.date, item);
    }
  }

  return [...byDate.values()].map((item) => item.entry).sort((a, b) => a.date.localeCompare(b.date));
}

export function mergeLeanBodyMassEntries(
  existing: readonly LeanBodyMassEntry[],
  incoming: readonly LeanBodyMassEntry[],
  options?: { replaceWindow?: WeightReplaceWindow },
): LeanBodyMassEntry[] {
  const replaceWindow = options?.replaceWindow;
  const byId = new Map<string, { entry: LeanBodyMassEntry; fromIncoming: boolean }>();

  for (const raw of existing) {
    if (!isValidLeanBodyMassEntry(raw)) continue;
    if (
      replaceWindow &&
      raw.source === replaceWindow.source &&
      raw.date >= replaceWindow.startDate &&
      raw.date <= replaceWindow.endDate
    ) {
      continue;
    }
    const normalized: LeanBodyMassEntry = { ...raw, massKg: roundLeanMassKg(raw.massKg) };
    byId.set(normalized.id, { entry: normalized, fromIncoming: false });
  }

  for (const raw of incoming) {
    if (!isValidLeanBodyMassEntry(raw)) continue;
    const normalized: LeanBodyMassEntry = { ...raw, massKg: roundLeanMassKg(raw.massKg) };
    byId.set(normalized.id, { entry: normalized, fromIncoming: true });
  }

  const byDate = new Map<DateKey, { entry: LeanBodyMassEntry; fromIncoming: boolean }>();
  for (const item of byId.values()) {
    const current = byDate.get(item.entry.date);
    if (!current || isNewerByTimestamp(item.entry, current.entry, item.fromIncoming, current.fromIncoming)) {
      byDate.set(item.entry.date, item);
    }
  }

  return [...byDate.values()].map((item) => item.entry).sort((a, b) => a.date.localeCompare(b.date));
}

function find7dReferenceIndex(points: readonly { date: DateKey }[]): number {
  if (points.length < 2) return -1;
  const latestDate = points[points.length - 1]!.date;
  let bestIdx = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < points.length - 1; i += 1) {
    const pt = points[i]!;
    const daysAgo = daysBetweenDateKeys(pt.date, latestDate);
    if (daysAgo < 3 || daysAgo > 10) continue;
    const distFrom7 = Math.abs(daysAgo - 7);
    if (distFrom7 < bestDistance || (distFrom7 === bestDistance && bestIdx >= 0 && pt.date > points[bestIdx]!.date)) {
      bestDistance = distFrom7;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function computeBodyFatTrend(entries: readonly BodyFatEntry[], emaSpan = 7): BodyFatTrendSummary {
  const normalized = mergeBodyFatEntries([], entries);
  if (normalized.length === 0) {
    return {
      points: [],
      latestEntry: null,
      latestPct: null,
      latestTrendPct: null,
      delta7dPct: null,
      entryCount: 0,
    };
  }

  const safeSpan = Math.max(2, Math.floor(emaSpan));
  const dailyAlpha = 2 / (safeSpan + 1);
  let ema = normalized[0]!.percentage;
  const points: BodyFatTrendPoint[] = [];

  for (let i = 0; i < normalized.length; i += 1) {
    const entry = normalized[i]!;
    if (i > 0) {
      const prev = normalized[i - 1]!;
      const daysGap = Math.max(1, daysBetweenDateKeys(prev.date, entry.date));
      const effectiveAlpha = 1 - Math.pow(1 - dailyAlpha, daysGap);
      ema = effectiveAlpha * entry.percentage + (1 - effectiveAlpha) * ema;
    }
    points.push({
      date: entry.date,
      bodyFatPct: entry.percentage,
      trendPct: roundBodyFatPct(ema),
      source: entry.source,
    });
  }

  const latestEntry = normalized[normalized.length - 1]!;
  const latestPoint = points[points.length - 1]!;
  const refIdx = find7dReferenceIndex(points);
  const delta7dPct = refIdx >= 0 ? roundBodyFatPct(latestPoint.trendPct - points[refIdx]!.trendPct) : null;

  return {
    points,
    latestEntry,
    latestPct: latestPoint.bodyFatPct,
    latestTrendPct: latestPoint.trendPct,
    delta7dPct,
    entryCount: normalized.length,
  };
}

export function computeLeanBodyMassTrend(entries: readonly LeanBodyMassEntry[], emaSpan = 7): LeanBodyMassTrendSummary {
  const normalized = mergeLeanBodyMassEntries([], entries);
  if (normalized.length === 0) {
    return {
      points: [],
      latestEntry: null,
      latestKg: null,
      latestTrendKg: null,
      delta7dKg: null,
      entryCount: 0,
    };
  }

  const safeSpan = Math.max(2, Math.floor(emaSpan));
  const dailyAlpha = 2 / (safeSpan + 1);
  let ema = normalized[0]!.massKg;
  const points: LeanBodyMassTrendPoint[] = [];

  for (let i = 0; i < normalized.length; i += 1) {
    const entry = normalized[i]!;
    if (i > 0) {
      const prev = normalized[i - 1]!;
      const daysGap = Math.max(1, daysBetweenDateKeys(prev.date, entry.date));
      const effectiveAlpha = 1 - Math.pow(1 - dailyAlpha, daysGap);
      ema = effectiveAlpha * entry.massKg + (1 - effectiveAlpha) * ema;
    }
    points.push({
      date: entry.date,
      massKg: entry.massKg,
      trendKg: roundLeanMassKg(ema),
      source: entry.source,
    });
  }

  const latestEntry = normalized[normalized.length - 1]!;
  const latestPoint = points[points.length - 1]!;
  const refIdx = find7dReferenceIndex(points);
  const delta7dKg = refIdx >= 0 ? roundLeanMassKg(latestPoint.trendKg - points[refIdx]!.trendKg) : null;

  return {
    points,
    latestEntry,
    latestKg: latestPoint.massKg,
    latestTrendKg: latestPoint.trendKg,
    delta7dKg,
    entryCount: normalized.length,
  };
}
