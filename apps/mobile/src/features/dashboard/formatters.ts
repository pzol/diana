import { parseDateKey } from "@diana/contracts";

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

export function formatSignedKg(delta: number | null, decimals: 1 | 2 = 1): string {
  if (delta === null) return "—";
  const threshold = decimals === 1 ? 0.05 : 0.005;
  const safe = Math.abs(delta) < threshold ? 0 : delta;
  const sign = safe > 0 ? "+" : "";
  return `${sign}${safe.toFixed(decimals)} kg`;
}
