import {
  buildCopiedEntriesFromFriendEntries,
  formatHour,
  parseDateKey,
  roundKcal,
  roundMacro,
  scaleFriendFoodLogEntry,
  shiftDateKey,
  type DateKey,
  type FoodEntry,
  type FriendFoodLogEntry,
  type FriendMember,
  type Hour,
} from "@diana/contracts";

export type FriendMacroTotals = {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
};

export type FriendHourGroup = {
  hour: Hour;
  entries: FriendFoodLogEntry[];
  totals: FriendMacroTotals;
};

export type FriendCopyRequest =
  | { kind: "item"; entry: FriendFoodLogEntry; sourceDate: DateKey }
  | { kind: "meal"; entries: FriendFoodLogEntry[]; sourceDate: DateKey; sourceHour: Hour }
  | { kind: "day"; entries: FriendFoodLogEntry[]; sourceDate: DateKey };

export function filterEatenFriendEntries(entries: readonly FriendFoodLogEntry[]): FriendFoodLogEntry[] {
  return entries.filter((entry) => entry.status !== "planned");
}

export function sumFriendEntriesMacros(entries: readonly FriendFoodLogEntry[]): FriendMacroTotals {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  let fiber = 0;

  for (const entry of entries) {
    if (entry.status === "planned") continue;
    kcal += entry.kcal;
    protein += entry.protein;
    carbs += entry.carbs;
    fat += entry.fat;
    if (entry.fiber !== undefined) {
      fiber += entry.fiber;
    }
  }

  return {
    kcal: roundKcal(kcal),
    protein: roundMacro(protein),
    carbs: roundMacro(carbs),
    fat: roundMacro(fat),
    fiber: roundMacro(fiber),
  };
}

export function groupFriendEntriesByHour(entries: readonly FriendFoodLogEntry[]): FriendHourGroup[] {
  const byHour = new Map<Hour, FriendFoodLogEntry[]>();
  for (const entry of entries) {
    const existing = byHour.get(entry.hour);
    if (existing) {
      existing.push(entry);
    } else {
      byHour.set(entry.hour, [entry]);
    }
  }

  return Array.from(byHour.entries())
    .sort(([a], [b]) => a - b)
    .map(([hour, hourEntries]) => ({
      hour,
      entries: hourEntries,
      totals: sumFriendEntriesMacros(hourEntries),
    }));
}

export function formatFriendDisplayName(friend: Pick<FriendMember, "friendName" | "friendEmailMasked">): string {
  const trimmed = friend.friendName?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : friend.friendEmailMasked;
}

export function formatFriendLogLabel(friend: Pick<FriendMember, "friendName" | "friendEmailMasked">): string {
  return `${formatFriendDisplayName(friend)}'s log`;
}

export function previewScaledFriendEntry(
  entry: FriendFoodLogEntry,
  overrideGrams?: number,
): {
  totalGrams: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
} {
  const scaled = scaleFriendFoodLogEntry(entry, overrideGrams ?? entry.totalGrams);
  return {
    totalGrams: scaled.totalGrams,
    kcal: scaled.kcal,
    protein: scaled.protein,
    carbs: scaled.carbs,
    fat: scaled.fat,
    ...(scaled.fiber !== undefined ? { fiber: scaled.fiber } : {}),
  };
}

export function buildFriendCopiedEntries(params: {
  request: FriendCopyRequest;
  targetDate: DateKey;
  todayDate?: DateKey;
  targetHour?: Hour;
  overrideGrams?: number;
  makeId: () => string;
  nowIso: string;
}): FoodEntry[] {
  const { request, targetDate, todayDate, targetHour, overrideGrams, makeId, nowIso } = params;

  switch (request.kind) {
    case "item": {
      const validOverrideGrams =
        overrideGrams !== undefined && Number.isFinite(overrideGrams) && overrideGrams > 0 ? overrideGrams : undefined;
      return buildCopiedEntriesFromFriendEntries({
        entries: [request.entry],
        targetDate,
        ...(todayDate !== undefined ? { todayDate } : {}),
        targetHour: targetHour ?? request.entry.hour,
        ...(validOverrideGrams !== undefined ? { overrideGrams: validOverrideGrams } : {}),
        makeId,
        nowIso,
      });
    }
    case "meal":
      return buildCopiedEntriesFromFriendEntries({
        entries: request.entries,
        targetDate,
        ...(todayDate !== undefined ? { todayDate } : {}),
        targetHour: targetHour ?? request.sourceHour,
        makeId,
        nowIso,
      });
    case "day":
      return buildCopiedEntriesFromFriendEntries({
        entries: request.entries,
        targetDate,
        ...(todayDate !== undefined ? { todayDate } : {}),
        makeId,
        nowIso,
      });
  }
}

export function formatFriendCopyDateLabel(targetDate: DateKey, todayDate: DateKey): string {
  if (targetDate === todayDate) return "Today";
  if (targetDate === shiftDateKey(todayDate, -1)) return "Yesterday";
  if (targetDate === shiftDateKey(todayDate, 1)) return "Tomorrow";
  return parseDateKey(targetDate).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function formatFriendCopyToast(params: {
  count: number;
  targetDate: DateKey;
  todayDate: DateKey;
  targetHour?: Hour;
}): string {
  const { count, targetDate, todayDate, targetHour } = params;
  const itemLabel = `${count} ${count === 1 ? "item" : "items"}`;
  const dateLabel = formatFriendCopyDateLabel(targetDate, todayDate);
  if (targetHour !== undefined) {
    return `Copied ${itemLabel} to ${dateLabel} ${formatHour(targetHour)}`;
  }
  return `Copied ${itemLabel} to ${dateLabel}`;
}
