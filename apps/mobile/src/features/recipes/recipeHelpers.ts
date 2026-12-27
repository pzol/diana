import {
  BAKERS_RECIPE_TEMPLATES,
  normalizePolish,
  POLISH_FOOD_STAPLES,
  searchFoodsLocally,
  type BakersRecipe,
  type FoodItem,
  type RecentFood,
  type Recipe,
  type RecipeIngredient,
  type StandardRecipe,
} from "@diana/contracts";

export type RecipeKindFilter = "all" | "standard" | "bakers";

let idCounter = 0;

export function makeRecipeId(prefix = "recipe"): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function formatGramsClean(g: number): string {
  if (!Number.isFinite(g) || g <= 0) return "0 g";
  if (g < 20) {
    const rounded = Math.round(g * 10) / 10;
    const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    return `${text} g`;
  }
  return `${Math.round(g)} g`;
}

export function formatPctClean(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return "0";
  const rounded = Math.round(pct * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatCountClean(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

export function pluralizeUnitLabel(label: string, count: number): string {
  const trimmed = label.trim() || "serving";
  if (Math.abs(count - 1) < 1e-6) return trimmed;
  const lower = trimmed.toLowerCase();
  if (lower.endsWith("f") && !lower.endsWith("ff")) {
    return `${trimmed.slice(0, -1)}ves`;
  }
  if (lower.endsWith("s")) {
    return trimmed;
  }
  return `${trimmed}s`;
}

export function formatRecipeSummaryLine(recipe: Recipe): string {
  if (recipe.kind === "bakers") {
    const b = recipe.bakers;
    const unitsPart = `${formatCountClean(b.unitCount)} × ${Math.round(b.unitWeightGrams)} g ${pluralizeUnitLabel(
      b.unitLabel,
      b.unitCount,
    )}`;
    const hydrPart = `${formatPctClean(b.hydrationPct)}% hydr`;
    const prefPart =
      b.preferment.type !== "none" && b.preferment.flourPctOfTotal > 0
        ? `${formatPctClean(b.preferment.flourPctOfTotal)}% ${b.preferment.type}`
        : "direct";
    return `${unitsPart} · ${hydrPart} · ${prefPart}`;
  }

  const rawWeight = recipe.ingredients.reduce((sum, ing) => sum + ing.grams, 0);
  const servingsPart = `${formatCountClean(recipe.servingsCount)} ${pluralizeUnitLabel(
    recipe.servingLabel,
    recipe.servingsCount,
  )}`;
  if (recipe.cookedWeightGrams !== undefined && recipe.cookedWeightGrams > 0) {
    return `${servingsPart} · ${Math.round(recipe.cookedWeightGrams)} g cooked (raw ${Math.round(rawWeight)} g)`;
  }
  return `${servingsPart} · ${Math.round(rawWeight)} g total`;
}

export function filterRecipes(
  recipes: readonly Recipe[],
  options: { kindFilter: RecipeKindFilter; query: string },
): Recipe[] {
  const normalizedQuery = normalizePolish(options.query);
  const tokens = normalizedQuery ? normalizedQuery.split(" ").filter(Boolean) : [];

  return recipes.filter((recipe) => {
    if (options.kindFilter !== "all" && recipe.kind !== options.kindFilter) {
      return false;
    }
    if (tokens.length === 0) return true;

    const parts: string[] = [recipe.name];
    if (recipe.notes) parts.push(recipe.notes);
    if (recipe.kind === "standard") {
      for (const ing of recipe.ingredients) {
        parts.push(ing.name);
        if (ing.brand) parts.push(ing.brand);
      }
    } else {
      parts.push(recipe.bakers.unitLabel, recipe.bakers.preferment.type);
      for (const flour of recipe.bakers.flours) {
        parts.push(flour.name);
      }
      for (const topping of recipe.bakers.toppings ?? []) {
        parts.push(topping.name);
      }
    }

    const haystack = normalizePolish(parts.join(" "));
    return tokens.every((token) => haystack.includes(token));
  });
}

export function createEmptyStandardRecipe(nowIso: string): StandardRecipe {
  return {
    kind: "standard",
    id: makeRecipeId("recipe"),
    name: "",
    ingredients: [],
    servingsCount: 4,
    servingLabel: "serving",
    updatedAt: nowIso,
  };
}

function cloneIngredient(ing: RecipeIngredient): RecipeIngredient {
  return {
    ...ing,
    id: makeRecipeId("ing"),
    per100g: { ...ing.per100g },
  };
}

export function createRecipeFromBakersTemplate(templateIndex: number, nowIso: string): BakersRecipe {
  const safeIndex =
    Number.isInteger(templateIndex) && templateIndex >= 0 && templateIndex < BAKERS_RECIPE_TEMPLATES.length
      ? templateIndex
      : 0;
  const tpl = BAKERS_RECIPE_TEMPLATES[safeIndex] ?? BAKERS_RECIPE_TEMPLATES[0];
  if (!tpl) {
    throw new Error("BAKERS_RECIPE_TEMPLATES is empty");
  }

  return {
    kind: "bakers",
    id: makeRecipeId("recipe"),
    name: tpl.name,
    ...(tpl.notes ? { notes: tpl.notes } : {}),
    ...(tpl.cookedWeightGrams !== undefined ? { cookedWeightGrams: tpl.cookedWeightGrams } : {}),
    bakers: {
      ...tpl.bakers,
      flours: tpl.bakers.flours.map((f) => ({
        ...f,
        id: makeRecipeId("flour"),
        per100g: { ...f.per100g },
      })),
      preferment: { ...tpl.bakers.preferment },
      ...(tpl.bakers.otherDoughIngredients
        ? {
            otherDoughIngredients: tpl.bakers.otherDoughIngredients.map((a) => ({
              ...a,
              id: makeRecipeId("addin"),
              per100g: { ...a.per100g },
            })),
          }
        : {}),
      ...(tpl.bakers.toppings ? { toppings: tpl.bakers.toppings.map(cloneIngredient) } : {}),
    },
    updatedAt: nowIso,
  };
}

export function duplicateRecipe(recipe: Recipe, nowIso: string): Recipe {
  const copyName = `${recipe.name} (Copy)`;
  if (recipe.kind === "standard") {
    return {
      ...recipe,
      id: makeRecipeId("recipe"),
      name: copyName,
      ingredients: recipe.ingredients.map(cloneIngredient),
      updatedAt: nowIso,
    };
  }

  return {
    ...recipe,
    id: makeRecipeId("recipe"),
    name: copyName,
    bakers: {
      ...recipe.bakers,
      flours: recipe.bakers.flours.map((f) => ({
        ...f,
        id: makeRecipeId("flour"),
        per100g: { ...f.per100g },
      })),
      preferment: { ...recipe.bakers.preferment },
      ...(recipe.bakers.otherDoughIngredients
        ? {
            otherDoughIngredients: recipe.bakers.otherDoughIngredients.map((a) => ({
              ...a,
              id: makeRecipeId("addin"),
              per100g: { ...a.per100g },
            })),
          }
        : {}),
      ...(recipe.bakers.toppings ? { toppings: recipe.bakers.toppings.map(cloneIngredient) } : {}),
    },
    updatedAt: nowIso,
  };
}

export function parseNumberInput(text: string): number | undefined {
  const cleaned = text.trim().replace(",", ".");
  if (!cleaned) return undefined;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function searchRecipeFoodCatalog(
  query: string,
  customFoods: readonly FoodItem[],
  recents: readonly RecentFood[],
  limit = 12,
): FoodItem[] {
  const seen = new Set<string>();
  const combined: FoodItem[] = [];

  for (const r of recents) {
    if (!seen.has(r.food.id)) {
      seen.add(r.food.id);
      combined.push(r.food);
    }
  }
  for (const f of customFoods) {
    if (!seen.has(f.id)) {
      seen.add(f.id);
      combined.push(f);
    }
  }
  for (const f of POLISH_FOOD_STAPLES) {
    if (!seen.has(f.id)) {
      seen.add(f.id);
      combined.push(f);
    }
  }

  return searchFoodsLocally(combined, query, limit);
}
