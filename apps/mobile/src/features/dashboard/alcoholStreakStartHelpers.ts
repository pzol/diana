import { DateKeySchema, isValidCalendarDateKey, parseDateKey, type DateKey } from "@diana/contracts";

type ParsedAlcoholStartDate = { ok: true; date: DateKey } | { ok: false; error: string };

export function firstOfMonthDateKey(todayKey: DateKey): DateKey {
  return `${todayKey.slice(0, 8)}01`;
}

export function formatStreakStartDate(dateKey: DateKey, referenceDateKey?: DateKey): string {
  const d = parseDateKey(dateKey);
  const includeYear = !referenceDateKey || dateKey.slice(0, 4) !== referenceDateKey.slice(0, 4);
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(includeYear ? { year: "numeric" } : {}),
  });
}

export function formatStreakStartSubtitle(effectiveStartDate: DateKey | null, endDateKey: DateKey): string {
  if (effectiveStartDate === null) {
    return "Longest streak · tap to set start";
  }
  return `Longest streak · since ${formatStreakStartDate(effectiveStartDate, endDateKey)}`;
}

export function formatSettingsStreakStartValue(
  customStartDate: DateKey | null,
  firstAlcoholDate: DateKey | null,
  todayKey: DateKey,
): string {
  if (customStartDate !== null && customStartDate <= todayKey) {
    return formatStreakStartDate(customStartDate);
  }
  if (firstAlcoholDate !== null) {
    return `Auto (since ${formatStreakStartDate(firstAlcoholDate, todayKey)})`;
  }
  return "Auto (first drink)";
}

export function parseAlcoholStartDateInput(input: string, todayKey: DateKey): ParsedAlcoholStartDate {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "Enter a date in YYYY-MM-DD format." };
  }
  if (!DateKeySchema.safeParse(trimmed).success) {
    return { ok: false, error: "Use YYYY-MM-DD format (e.g. 2026-12-01)." };
  }
  if (!isValidCalendarDateKey(trimmed)) {
    return { ok: false, error: "Enter a valid calendar date." };
  }
  if (trimmed > todayKey) {
    return { ok: false, error: "Start date cannot be in the future." };
  }
  return { ok: true, date: trimmed };
}
