import { parseDateKey, type DateKey } from "@diana/contracts";

export function formatShortDate(dateKey: string): string {
  try {
    return parseDateKey(dateKey).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
    });
  } catch {
    return dateKey;
  }
}

export function formatWeekdayShortDate(dateKey: DateKey): string {
  return parseDateKey(dateKey)
    .toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
    })
    .replace(",", "");
}

export function formatWeekDateRange(startDate: DateKey, endDate: DateKey, includeYear = false): string {
  const s = parseDateKey(startDate);
  const e = parseDateKey(endDate);
  const sMonth = s.toLocaleDateString("en-GB", { month: "short" });
  const eMonth = e.toLocaleDateString("en-GB", { month: "short" });
  const yearSuffix = includeYear ? ` ${e.getFullYear()}` : "";
  if (sMonth === eMonth) {
    return `${s.getDate()} – ${e.getDate()} ${eMonth}${yearSuffix}`;
  }
  return `${s.getDate()} ${sMonth} – ${e.getDate()} ${eMonth}${yearSuffix}`;
}

export function formatSignedKg(delta: number | null, decimals: 1 | 2 = 1): string {
  if (delta === null) return "—";
  const threshold = decimals === 1 ? 0.05 : 0.005;
  const safe = Math.abs(delta) < threshold ? 0 : delta;
  const sign = safe > 0 ? "+" : "";
  return `${sign}${safe.toFixed(decimals)} kg`;
}

export function formatSignedPct(delta: number | null): string {
  if (delta === null) return "—";
  const safe = Math.abs(delta) < 0.05 ? 0 : delta;
  const sign = safe > 0 ? "+" : "";
  return `${sign}${safe.toFixed(1)}%`;
}

export function formatRelativeTime(iso: string | undefined, nowMs: number = Date.now()): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  if (diffDay < 30) return `${Math.floor(diffDay / 7)}w ago`;
  if (diffDay < 365) return `${Math.floor(diffDay / 30)}mo ago`;
  return `${Math.floor(diffDay / 365)}y ago`;
}
