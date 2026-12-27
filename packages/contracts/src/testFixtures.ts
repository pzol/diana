import type { FoodEntry } from "./schemas";

export function makeFoodEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  const date = overrides.date ?? "2026-12-20";
  const kcal = overrides.kcal ?? 128;
  return {
    id: overrides.id ?? `e-${date}-${kcal}`,
    date,
    hour: overrides.hour ?? 12,
    foodId: overrides.foodId ?? "f-1",
    name: overrides.name ?? "Meal",
    source: overrides.source ?? "custom",
    servingId: overrides.servingId ?? "g",
    servingLabel: overrides.servingLabel ?? "g",
    servingGrams: overrides.servingGrams ?? 1,
    amount: overrides.amount ?? 100,
    totalGrams: overrides.totalGrams ?? 100,
    kcal,
    protein: overrides.protein ?? 100,
    fat: overrides.fat ?? 50,
    carbs: overrides.carbs ?? 150,
    ...(overrides.fiber !== undefined ? { fiber: overrides.fiber } : {}),
    ...(overrides.alcohol !== undefined ? { alcohol: overrides.alcohol } : {}),
    status: overrides.status ?? "eaten",
    loggedAt: overrides.loggedAt ?? `${date}T12:00:00.000Z`,
  };
}
