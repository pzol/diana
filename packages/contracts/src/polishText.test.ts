import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { POLISH_FOOD_STAPLES } from "./polishFoods";
import { normalizePolish, scoreFoodMatch, searchFoodsLocally } from "./polishText";
import type { FoodItem } from "./schemas";

/** The uncached scorer as it was before normalization was cached; the oracle for ranking parity. */
function referenceScore(item: FoodItem, rawQuery: string): number {
  const query = normalizePolish(rawQuery);
  if (!query) return 1;

  const name = normalizePolish(item.name);
  const brand = item.brand ? normalizePolish(item.brand) : "";
  const category = item.category ? normalizePolish(item.category) : "";
  const aliases = (item.aliases ?? []).map(normalizePolish);
  const barcode = item.barcode?.trim() ?? "";

  if (barcode && barcode === rawQuery.trim()) return 200;
  if (name === query) return 150;
  if (name.startsWith(query)) return 120;

  const tokens = query.split(" ").filter(Boolean);
  const haystack = [name, brand, category, ...aliases].filter(Boolean).join(" ");
  if (!tokens.every((token) => haystack.includes(token))) return 0;

  let score = 50;
  const nameTokens = name.split(" ");
  const aliasTokens = aliases.flatMap((alias) => alias.split(" ")).filter(Boolean);
  for (const token of tokens) {
    if (nameTokens.some((nt) => nt.startsWith(token))) score += 20;
    else if (name.includes(token)) score += 10;
    else if (aliases.some((alias) => alias === token)) score += 16;
    else if (aliasTokens.some((at) => at.startsWith(token))) score += 10;
    else if (brand.includes(token)) score += 6;
    else if (aliases.some((alias) => alias.includes(token))) score += 4;
  }
  return score;
}

function referenceSearch(items: ReadonlyArray<FoodItem>, query: string, limit = 30): FoodItem[] {
  const trimmed = query.trim();
  if (!trimmed) return items.slice(0, limit);
  return items
    .map((item) => ({ item, score: referenceScore(item, trimmed) }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name, "pl"))
    .slice(0, limit)
    .map((hit) => hit.item);
}

function makeItem(overrides: Partial<FoodItem> = {}): FoodItem {
  return {
    id: "test-item",
    name: "Twaróg półtłusty",
    brand: "Piątnica",
    category: "Nabiał",
    aliases: ["ser biały"],
    source: "custom",
    per100g: { kcal: 100, protein: 10, fat: 5, carbs: 3 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
    ...overrides,
  };
}

describe("cached Polish food search", () => {
  test("ranks exactly like the uncached scorer, on cold and warm caches", () => {
    const items = [
      ...POLISH_FOOD_STAPLES,
      makeItem(),
      makeItem({ id: "barcode", name: "Skyr naturalny", barcode: " 5900531000010 " }),
      makeItem({ id: "bare", name: "Żółty ser", brand: undefined, category: undefined, aliases: undefined }),
    ];
    const queries = [
      "",
      "   ",
      "!!!",
      "a",
      "twaróg",
      "TWAROG",
      "  ser   żółty ",
      "biały ser",
      "piatnica twarog",
      "nabiał",
      "mleko 2%",
      "łosoś wędzony",
      "chicken",
      "kurczak pierś",
      "5900531000010",
      "zzz nie istnieje",
    ];
    for (const pass of ["cold", "warm"]) {
      for (const query of queries) {
        for (const limit of [3, 30]) {
          assert.deepEqual(
            searchFoodsLocally(items, query, limit).map((item) => item.id),
            referenceSearch(items, query, limit).map((item) => item.id),
            `${pass} ranking for "${query}" (limit ${limit})`,
          );
        }
        for (const item of items) {
          assert.equal(scoreFoodMatch(item, query), referenceScore(item, query), `${pass} ${item.id} / "${query}"`);
        }
      }
    }
  });

  const mutations: Array<{ field: string; before: string; after: string; mutate: (item: FoodItem) => void }> = [
    { field: "name", before: "twarog", after: "kefir", mutate: (item) => (item.name = "Kefir") },
    { field: "brand", before: "piatnica", after: "laciate", mutate: (item) => (item.brand = "Łaciate") },
    { field: "category", before: "nabial", after: "sniadanie", mutate: (item) => (item.category = "Śniadanie") },
    { field: "aliases (replaced)", before: "bialy", after: "quark", mutate: (item) => (item.aliases = ["quark"]) },
    {
      field: "aliases (element assigned)",
      before: "bialy",
      after: "quark",
      mutate: (item) => item.aliases?.splice(0, 1, "quark"),
    },
  ];

  for (const { field, before, after, mutate } of mutations) {
    test(`recomputes when ${field} is mutated in place`, () => {
      const item = makeItem();
      assert.equal(searchFoodsLocally([item], before).length, 1);
      assert.equal(searchFoodsLocally([item], after).length, 0);

      mutate(item);

      assert.equal(searchFoodsLocally([item], before).length, 0);
      assert.equal(searchFoodsLocally([item], after).length, 1);
      assert.equal(scoreFoodMatch(item, after), referenceScore(item, after));
    });
  }

  test("recomputes when an alias is pushed onto the same array", () => {
    const item = makeItem();
    assert.equal(searchFoodsLocally([item], "quark").length, 0);
    item.aliases?.push("quark");
    assert.equal(searchFoodsLocally([item], "quark").length, 1);
  });
});
