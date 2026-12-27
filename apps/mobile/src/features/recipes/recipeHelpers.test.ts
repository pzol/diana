import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BAKERS_RECIPE_TEMPLATES, type Recipe, type StandardRecipe } from "@diana/contracts";
import {
  createEmptyStandardRecipe,
  createRecipeFromBakersTemplate,
  duplicateRecipe,
  filterRecipes,
  formatGramsClean,
  formatRecipeSummaryLine,
} from "./recipeHelpers";

const SAMPLE_STANDARD: StandardRecipe = {
  kind: "standard",
  id: "rec-kurczak",
  name: "Kurczak z ryżem i brokułami",
  notes: "Świetny obiad po treningu",
  ingredients: [
    {
      id: "ing-1",
      foodId: "pl-piers-z-kurczaka",
      name: "Pierś z kurczaka (surowa)",
      source: "polish-staples",
      per100g: { kcal: 99, protein: 21.5, fat: 1.3, carbs: 0 },
      grams: 500,
    },
    {
      id: "ing-2",
      foodId: "pl-ryz-bialy",
      name: "Ryż biały suchy",
      source: "polish-staples",
      per100g: { kcal: 344, protein: 6.7, fat: 0.7, carbs: 78.9 },
      grams: 360,
    },
  ],
  servingsCount: 4,
  servingLabel: "serving",
  cookedWeightGrams: 1200,
  updatedAt: "2026-04-01T10:00:00.000Z",
};

describe("formatGramsClean", () => {
  it("formats weights >= 20g as rounded integers", () => {
    assert.equal(formatGramsClean(186.4), "186 g");
    assert.equal(formatGramsClean(186.6), "187 g");
    assert.equal(formatGramsClean(20), "20 g");
  });

  it("formats small weights < 20g with up to 1 decimal place", () => {
    assert.equal(formatGramsClean(17.34), "17.3 g");
    assert.equal(formatGramsClean(1.24), "1.2 g");
    assert.equal(formatGramsClean(5), "5 g");
    assert.equal(formatGramsClean(0.25), "0.3 g");
  });

  it("handles zero, negative, and non-finite inputs safely", () => {
    assert.equal(formatGramsClean(0), "0 g");
    assert.equal(formatGramsClean(-5), "0 g");
    assert.equal(formatGramsClean(Number.NaN), "0 g");
  });
});

describe("formatRecipeSummaryLine", () => {
  it("formats standard recipe with cooked weight and raw weight", () => {
    assert.equal(formatRecipeSummaryLine(SAMPLE_STANDARD), "4 servings · 1200 g cooked (raw 860 g)");
  });

  it("formats standard recipe without cooked weight", () => {
    const noCooked: StandardRecipe = { ...SAMPLE_STANDARD, cookedWeightGrams: undefined, servingsCount: 1 };
    assert.equal(formatRecipeSummaryLine(noCooked), "1 serving · 860 g total");
  });

  it("formats baker's recipe with poolish preferment", () => {
    const poolish = createRecipeFromBakersTemplate(0, "2026-04-01T10:00:00.000Z");
    assert.equal(formatRecipeSummaryLine(poolish), "4 × 260 g pizzas · 65% hydr · 30% poolish");
  });

  it("formats baker's direct dough recipe", () => {
    const direct = createRecipeFromBakersTemplate(1, "2026-04-01T10:00:00.000Z");
    assert.equal(formatRecipeSummaryLine(direct), "4 × 250 g pizzas · 62% hydr · direct");
  });
});

describe("filterRecipes", () => {
  const poolish = createRecipeFromBakersTemplate(0, "2026-04-01T10:00:00.000Z");
  const sourdough = createRecipeFromBakersTemplate(3, "2026-04-01T10:00:00.000Z");
  const all: Recipe[] = [SAMPLE_STANDARD, poolish, sourdough];

  it("filters by kind", () => {
    assert.equal(filterRecipes(all, { kindFilter: "all", query: "" }).length, 3);
    assert.deepEqual(
      filterRecipes(all, { kindFilter: "standard", query: "" }).map((r) => r.id),
      [SAMPLE_STANDARD.id],
    );
    assert.deepEqual(
      filterRecipes(all, { kindFilter: "bakers", query: "" }).map((r) => r.id),
      [poolish.id, sourdough.id],
    );
  });

  it("matches diacritic-insensitively via normalizePolish", () => {
    const byName = filterRecipes(all, { kindFilter: "all", query: "ryzem brokulami" });
    assert.deepEqual(
      byName.map((r) => r.id),
      [SAMPLE_STANDARD.id],
    );

    const byFlour = filterRecipes(all, { kindFilter: "bakers", query: "zytnia" });
    assert.deepEqual(
      byFlour.map((r) => r.id),
      [sourdough.id],
    );

    const byPreferment = filterRecipes(all, { kindFilter: "all", query: "poolish" });
    assert.deepEqual(
      byPreferment.map((r) => r.id),
      [poolish.id],
    );
  });
});

describe("createEmptyStandardRecipe & createRecipeFromBakersTemplate", () => {
  it("creates an empty standard recipe draft with the provided timestamp", () => {
    const now = "2026-05-01T12:00:00.000Z";
    const empty = createEmptyStandardRecipe(now);
    assert.equal(empty.kind, "standard");
    assert.equal(empty.name, "");
    assert.equal(empty.ingredients.length, 0);
    assert.equal(empty.servingsCount, 4);
    assert.equal(empty.servingLabel, "serving");
    assert.equal(empty.updatedAt, now);
    assert.ok(empty.id.length > 0);
  });

  it("clones a baker's template with fresh IDs and falls back safely on out-of-range index", () => {
    const now = "2026-05-01T12:00:00.000Z";
    const first = createRecipeFromBakersTemplate(0, now);
    const tpl0 = BAKERS_RECIPE_TEMPLATES[0];
    assert.ok(tpl0);
    assert.equal(first.kind, "bakers");
    assert.notEqual(first.id, tpl0.id);
    assert.equal(first.name, tpl0.name);
    assert.equal(first.updatedAt, now);
    assert.notEqual(first.bakers.flours[0]?.id, tpl0.bakers.flours[0]?.id);

    const fallback = createRecipeFromBakersTemplate(999, now);
    assert.equal(fallback.name, tpl0.name);
  });
});

describe("duplicateRecipe", () => {
  it("duplicates both standard and baker's recipes with new IDs and (Copy) suffix", () => {
    const now = "2026-05-02T09:00:00.000Z";
    const dupStd = duplicateRecipe(SAMPLE_STANDARD, now);
    assert.equal(dupStd.kind, "standard");
    assert.notEqual(dupStd.id, SAMPLE_STANDARD.id);
    assert.equal(dupStd.name, `${SAMPLE_STANDARD.name} (Copy)`);
    assert.equal(dupStd.updatedAt, now);
    assert.notEqual(dupStd.ingredients[0]?.id, SAMPLE_STANDARD.ingredients[0]?.id);

    const bakers = createRecipeFromBakersTemplate(2, "2026-04-01T00:00:00.000Z");
    const dupBakers = duplicateRecipe(bakers, now);
    assert.equal(dupBakers.kind, "bakers");
    assert.notEqual(dupBakers.id, bakers.id);
    assert.equal(dupBakers.name, `${bakers.name} (Copy)`);
    assert.equal(dupBakers.updatedAt, now);
    assert.notEqual(dupBakers.bakers.flours[0]?.id, bakers.bakers.flours[0]?.id);
  });
});
