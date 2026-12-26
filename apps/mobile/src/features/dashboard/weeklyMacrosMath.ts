export type MacroKind = "protein" | "fat" | "carbs";

export type EnergySplit = {
  proteinKcal: number;
  fatKcal: number;
  carbsKcal: number;
  totalKcal: number;
  proteinPct: number;
  fatPct: number;
  carbsPct: number;
};

/**
 * Computes calorie-weighted macro percentages (P×4, F×9, C×4) that always sum to 100
 * whenever totalKcal > 0 (using largest-remainder rounding).
 */
export function computeEnergySplit(protein: number, fat: number, carbs: number): EnergySplit {
  const p = Math.max(0, protein);
  const f = Math.max(0, fat);
  const c = Math.max(0, carbs);
  const proteinKcal = p * 4;
  const fatKcal = f * 9;
  const carbsKcal = c * 4;
  const totalKcal = proteinKcal + fatKcal + carbsKcal;

  if (totalKcal <= 0) {
    return {
      proteinKcal: 0,
      fatKcal: 0,
      carbsKcal: 0,
      totalKcal: 0,
      proteinPct: 0,
      fatPct: 0,
      carbsPct: 0,
    };
  }

  const raw = [(proteinKcal / totalKcal) * 100, (fatKcal / totalKcal) * 100, (carbsKcal / totalKcal) * 100] as const;

  const floors = raw.map((v) => Math.floor(v));
  let remainder = 100 - (floors[0]! + floors[1]! + floors[2]!);
  const order = [0, 1, 2].sort((a, b) => raw[b]! - floors[b]! - (raw[a]! - floors[a]!));
  for (let i = 0; i < remainder; i += 1) {
    const idx = order[i % 3]!;
    floors[idx] = floors[idx]! + 1;
  }

  return {
    proteinKcal,
    fatKcal,
    carbsKcal,
    totalKcal,
    proteinPct: floors[0]!,
    fatPct: floors[1]!,
    carbsPct: floors[2]!,
  };
}

/**
 * Returns the visual target band [low, high] aligned with `computeMacroCompliance`:
 * - Protein: 90%–115% (visual band around target; >= 90% is compliant)
 * - Fat: 75%–115%
 * - Carbs: 85%–115%
 */
export function computeTargetBand(kind: MacroKind, target: number, maxY: number): { low: number; high: number } {
  const safeTarget = Math.max(0, target);
  const minRatio = kind === "protein" ? 0.9 : kind === "fat" ? 0.75 : 0.85;
  const maxRatio = 1.15;
  return {
    low: Math.min(maxY, Math.round(safeTarget * minRatio * 100) / 100),
    high: Math.min(maxY, Math.round(safeTarget * maxRatio * 100) / 100),
  };
}

/**
 * Computes an independent Y-axis upper bound and midpoint for a single macro row
 * so each macro's daily variation and target band read clearly.
 */
export function computeMacroRowScale(
  kind: MacroKind,
  values: readonly number[],
  target: number,
): { maxY: number; midY: number } {
  const step = kind === "fat" ? 5 : 10;
  const minFloor = kind === "fat" ? 30 : 100;
  let peak = Math.max(minFloor, target * 1.25);
  for (const v of values) {
    if (v > peak) peak = v;
  }
  const padded = peak * 1.08;
  const maxY = Math.max(step * 2, Math.ceil(padded / step) * step);
  return {
    maxY,
    midY: Math.round(maxY / 2),
  };
}
