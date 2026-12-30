import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  BUNDLED_FOOD_CONCEPTS,
  BUNDLED_FOOD_GRAPH_EDGES,
  BUNDLED_FOOD_GRAPH_SNAPSHOT,
  buildPersonalCoOccurrenceIndex,
  FOOD_CONCEPT_IMAGE_KEYS,
  FoodGraphSnapshotSchema,
  mergeFoodGraphOverlay,
  POLISH_STAPLE_CONCEPT_MAP,
  resolveFoodConceptId,
  suggestFoodPairings,
} from "./foodGraph";
import { inferFoodHealthMetadata } from "./healthProfiles";
import { POLISH_FOOD_STAPLES } from "./polishFoods";
import type { FoodEntry, FoodItem } from "./schemas";

function getStaple(id: string): FoodItem {
  const item = POLISH_FOOD_STAPLES.find((f) => f.id === id);
  assert.ok(item, `Missing staple ${id}`);
  return item;
}

function makeEntry(
  overrides: Partial<FoodEntry> & { id: string; date: string; hour: number; foodId: string },
): FoodEntry {
  const staple = POLISH_FOOD_STAPLES.find((f) => f.id === overrides.foodId);
  const serving = staple?.servings.find((s) => s.id === (overrides.servingId ?? staple.defaultServingId)) ?? {
    id: "g",
    label: "g",
    grams: 1,
  };
  const amount = overrides.amount ?? staple?.defaultAmount ?? 100;
  const totalGrams = serving.grams * amount;
  return {
    name: staple?.name ?? overrides.foodId,
    source: staple?.source ?? "polish-staples",
    servingId: serving.id,
    servingLabel: serving.label,
    servingGrams: serving.grams,
    amount,
    totalGrams,
    kcal: Math.round(((staple?.per100g.kcal ?? 100) * totalGrams) / 100),
    protein: Math.round(((staple?.per100g.protein ?? 10) * totalGrams) / 10) / 10,
    fat: Math.round(((staple?.per100g.fat ?? 5) * totalGrams) / 10) / 10,
    carbs: Math.round(((staple?.per100g.carbs ?? 10) * totalGrams) / 10) / 10,
    loggedAt: `${overrides.date}T${String(overrides.hour).padStart(2, "0")}:00:00.000Z`,
    ...overrides,
  };
}

describe("foodGraph ontology & bundled data", () => {
  test("bundled snapshot passes FoodGraphSnapshotSchema and has valid referential integrity", () => {
    const parsed = FoodGraphSnapshotSchema.parse(BUNDLED_FOOD_GRAPH_SNAPSHOT);
    assert.ok(parsed.concepts.length >= 50 && parsed.concepts.length <= 100);
    assert.ok(parsed.edges.length >= 120);

    const imageKeySet = new Set<string>(FOOD_CONCEPT_IMAGE_KEYS);
    assert.equal(imageKeySet.size, 72);

    const conceptIds = new Set<string>();
    const stapleIds = new Set(POLISH_FOOD_STAPLES.map((s) => s.id));

    for (const concept of BUNDLED_FOOD_CONCEPTS) {
      assert.ok(!conceptIds.has(concept.id), `Duplicate concept id: ${concept.id}`);
      conceptIds.add(concept.id);
      assert.ok(imageKeySet.has(concept.imageKey), `Invalid imageKey ${concept.imageKey} on ${concept.id}`);
      assert.ok(
        stapleIds.has(concept.representativeFoodId),
        `Concept ${concept.id} representativeFoodId ${concept.representativeFoodId} not found in POLISH_FOOD_STAPLES`,
      );
    }

    const edgeKeys = new Set<string>();
    for (const edge of BUNDLED_FOOD_GRAPH_EDGES) {
      assert.ok(conceptIds.has(edge.sourceConceptId), `Unknown sourceConceptId: ${edge.sourceConceptId}`);
      assert.ok(conceptIds.has(edge.targetConceptId), `Unknown targetConceptId: ${edge.targetConceptId}`);
      assert.notEqual(edge.sourceConceptId, edge.targetConceptId, `Self-loop on ${edge.sourceConceptId}`);
      const key = `${edge.sourceConceptId}|${edge.relation}|${edge.targetConceptId}`;
      assert.ok(!edgeKeys.has(key), `Duplicate edge: ${key}`);
      edgeKeys.add(key);
    }
  });

  test("POLISH_STAPLE_CONCEPT_MAP covers 100% of POLISH_FOOD_STAPLES with valid concept IDs", () => {
    const conceptIds = new Set(BUNDLED_FOOD_CONCEPTS.map((c) => c.id));
    for (const staple of POLISH_FOOD_STAPLES) {
      const conceptId = POLISH_STAPLE_CONCEPT_MAP[staple.id];
      assert.ok(conceptId, `Missing POLISH_STAPLE_CONCEPT_MAP entry for ${staple.id} (${staple.name})`);
      assert.ok(conceptIds.has(conceptId), `Invalid conceptId ${conceptId} mapped for ${staple.id}`);
    }
  });

  test("resolveFoodConceptId resolves staples, Polish/English keywords, and category fallbacks", () => {
    assert.equal(resolveFoodConceptId(getStaple("pl-piers-z-kurczaka")), "poultry.lean");
    assert.equal(resolveFoodConceptId(getStaple("pl-brokuly")), "veg.cruciferous");

    assert.equal(resolveFoodConceptId({ id: "off-1", name: "Grilled Chicken Breast Fillet" }), "poultry.lean");
    assert.equal(resolveFoodConceptId({ id: "off-2", name: "Brokuły mrożone bio" }), "veg.cruciferous");
    assert.equal(resolveFoodConceptId({ id: "off-3", name: "Masło orzechowe crunchy 100%" }), "fat.peanut_butter");
    assert.equal(resolveFoodConceptId({ id: "off-4", name: "Napój owsiany Barista" }), "dairy.plant_milk");
    assert.equal(resolveFoodConceptId({ id: "off-5", name: "Ogórek kiszony domowy" }), "veg.fermented");
    assert.equal(
      resolveFoodConceptId({ id: "custom-1", name: "Tajemniczy produkt X", category: "Warzywa" }),
      "veg.leafy",
    );
    assert.equal(resolveFoodConceptId({ id: "custom-2", name: "XYZ 123 Unknown" }), null);

    // M4: Polish product names that previously mis-matched coffee/oil/soup/alcohol
    assert.equal(resolveFoodConceptId({ id: "off-pl-1", name: "Tuńczyk kawałki w sosie własnym" }), "fish.lean");
    assert.equal(resolveFoodConceptId({ id: "off-pl-2", name: "Filet z kurczaka kawałki" }), "poultry.lean");
    assert.equal(resolveFoodConceptId({ id: "off-pl-3", name: "Tuńczyk w oleju roślinnym" }), "fish.lean");
    assert.equal(resolveFoodConceptId({ id: "off-pl-4", name: "Sos pomidorowy" }), "veg.tomato_sauce");
    assert.equal(resolveFoodConceptId({ id: "off-pl-5", name: "Przecier pomidorowy" }), "veg.tomato_sauce");
    assert.equal(resolveFoodConceptId({ id: "off-pl-6", name: "Koncentrat pomidorowy" }), "veg.tomato_sauce");
    assert.equal(resolveFoodConceptId({ id: "off-pl-7", name: "Koktajl truskawkowy" }), "fruit.berries");

    // L10: Prototype-safe lookup
    assert.equal(resolveFoodConceptId({ id: "constructor", name: "XYZ Unknown" }), null);
    assert.equal(resolveFoodConceptId({ id: "__proto__", name: "XYZ Unknown" }), null);
  });

  test("resolveFoodConceptId resolves all 20 new fruit staples, pl-pomelo, and Polish/English fruit names", () => {
    const expectedStapleConcepts: ReadonlyArray<readonly [string, string]> = [
      ["pl-pomelo", "fruit.pomelo"],
      ["pl-ananas", "fruit.pineapple"],
      ["pl-mango", "fruit.mango"],
      ["pl-kiwi", "fruit.kiwi"],
      ["pl-grejpfrut", "fruit.grapefruit"],
      ["pl-cytryna", "fruit.lemon_lime"],
      ["pl-limonka", "fruit.lemon_lime"],
      ["pl-granat", "fruit.pomegranate"],
      ["pl-arbuz", "fruit.watermelon"],
      ["pl-melon", "fruit.melon"],
      ["pl-gruszka", "fruit.pear"],
      ["pl-brzoskwinia", "fruit.peach"],
      ["pl-nektarynka", "fruit.peach"],
      ["pl-sliwka", "fruit.plum"],
      ["pl-morela", "fruit.peach"],
      ["pl-czeresnie", "fruit.cherries"],
      ["pl-wisnie", "fruit.cherries"],
      ["pl-jezyny", "fruit.berries"],
      ["pl-porzeczki", "fruit.berries"],
      ["pl-agrest", "fruit.berries"],
      ["pl-jagody", "fruit.berries"],
    ];

    for (const [stapleId, expectedConcept] of expectedStapleConcepts) {
      assert.equal(resolveFoodConceptId(getStaple(stapleId)), expectedConcept, `Staple ${stapleId}`);
    }

    // Disambiguation: compound fruit names must not collide with shorter substrings
    assert.equal(resolveFoodConceptId({ id: "off-f1", name: "Fresh Pineapple Chunks" }), "fruit.pineapple");
    assert.equal(resolveFoodConceptId({ id: "off-f2", name: "Pink Grapefruit" }), "fruit.grapefruit");
    assert.equal(resolveFoodConceptId({ id: "off-f3", name: "Red Grapes Seedless" }), "fruit.grapes");
    assert.equal(resolveFoodConceptId({ id: "off-f4", name: "Watermelon Slice" }), "fruit.watermelon");
    assert.equal(resolveFoodConceptId({ id: "off-f5", name: "Cantaloupe Melon" }), "fruit.melon");
    assert.equal(resolveFoodConceptId({ id: "off-f6", name: "Conference Pear" }), "fruit.pear");
    assert.equal(resolveFoodConceptId({ id: "off-f7", name: "Świeże jabłko" }), "fruit.apple");
    assert.equal(resolveFoodConceptId({ id: "off-f8", name: "Pomelo miąższ" }), "fruit.pomelo");
    assert.equal(resolveFoodConceptId({ id: "off-f9", name: "Sweet Cherries" }), "fruit.cherries");
    assert.equal(resolveFoodConceptId({ id: "off-f10", name: "Pomegranate Arils" }), "fruit.pomegranate");
    assert.equal(resolveFoodConceptId({ id: "off-f11", name: "Fresh Lemon" }), "fruit.lemon_lime");
    assert.equal(resolveFoodConceptId({ id: "off-f12", name: "Lime Wedges" }), "fruit.lemon_lime");
    assert.equal(resolveFoodConceptId({ id: "off-f13", name: "Agrest zielony" }), "fruit.berries");
    assert.equal(resolveFoodConceptId({ id: "off-f14", name: "Wild Bilberries" }), "fruit.berries");
    assert.equal(resolveFoodConceptId({ id: "off-f15", name: "Fresh Gooseberry" }), "fruit.berries");
    assert.equal(resolveFoodConceptId({ id: "off-f16", name: "Śliwka węgierka" }), "fruit.plum");
    assert.equal(resolveFoodConceptId({ id: "off-f17", name: "Nectarine Fresh" }), "fruit.peach");
    assert.equal(resolveFoodConceptId({ id: "off-f18", name: "Apricot Fresh" }), "fruit.peach");
    assert.equal(resolveFoodConceptId({ id: "off-f19", name: "Mandarynka" }), "fruit.apple_citrus");
  });

  test("mergeFoodGraphOverlay merges updates, handles archived removals, and does not mutate inputs", () => {
    const originalConceptCount = BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length;
    const originalEdgeCount = BUNDLED_FOOD_GRAPH_SNAPSHOT.edges.length;

    const merged = mergeFoodGraphOverlay(BUNDLED_FOOD_GRAPH_SNAPSHOT, {
      updatedAt: "2026-12-29T12:00:00Z",
      concepts: [
        {
          id: "veg.cruciferous",
          label: "Broccoli & cauliflower",
          mealRole: "vegetable",
          flavorProfile: "savory",
          representativeFoodId: "pl-brokuly",
          typicalPortionGrams: 180,
          imageKey: "broccoli",
        },
        {
          id: "snack.savory",
          label: "Savory snacks",
          mealRole: "snack",
          flavorProfile: "savory",
          representativeFoodId: "pl-chipsy",
          typicalPortionGrams: 30,
          imageKey: "snack_drink",
          archived: true,
        },
        {
          id: "grain.quinoa",
          label: "Quinoa",
          mealRole: "carb",
          flavorProfile: "neutral",
          representativeFoodId: "pl-kasza-bulgur",
          typicalPortionGrams: 70,
          imageKey: "buckwheat",
        },
      ],
      edges: [
        {
          sourceConceptId: "protein.poultry",
          targetConceptId: "grain.quinoa",
          relation: "PAIRS_WITH",
          weight: 0.88,
        },
        {
          sourceConceptId: "protein.poultry",
          targetConceptId: "grain.rice",
          relation: "PAIRS_WITH",
          weight: 0.95,
          archived: true,
        },
      ],
    });

    // Inputs not mutated
    assert.equal(BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length, originalConceptCount);
    assert.equal(BUNDLED_FOOD_GRAPH_SNAPSHOT.edges.length, originalEdgeCount);
    assert.equal(BUNDLED_FOOD_GRAPH_SNAPSHOT.updatedAt, null);

    // Overlay applied
    assert.equal(merged.updatedAt, "2026-12-29T12:00:00Z");
    assert.equal(merged.concepts.find((c) => c.id === "veg.cruciferous")?.typicalPortionGrams, 180);
    assert.equal(
      merged.concepts.find((c) => c.id === "snack.savory"),
      undefined,
    );
    assert.ok(merged.concepts.some((c) => c.id === "grain.quinoa"));
    assert.ok(
      merged.edges.some((e) => e.sourceConceptId === "protein.poultry" && e.targetConceptId === "grain.quinoa"),
    );
    assert.ok(!merged.edges.some((e) => e.sourceConceptId === "protein.poultry" && e.targetConceptId === "grain.rice"));
    // Edges referencing archived snack.savory are pruned
    assert.ok(!merged.edges.some((e) => e.sourceConceptId === "snack.savory" || e.targetConceptId === "snack.savory"));
  });
});

describe("buildPersonalCoOccurrenceIndex", () => {
  test("groups by mealId and ±1h window, applies recency decay, and tracks most frequent serving", () => {
    const entries: FoodEntry[] = [
      // Meal 1 (recent, shared mealId)
      makeEntry({ id: "e1", date: "2026-12-28", hour: 13, mealId: "m1", foodId: "pl-piers-z-kurczaka" }),
      makeEntry({
        id: "e2",
        date: "2026-12-28",
        hour: 13,
        mealId: "m1",
        foodId: "pl-oliwa-z-oliwek",
        servingId: "lyzka",
        amount: 1,
      }),
      // Meal 2 (recent, no mealId, within ±1h)
      makeEntry({ id: "e3", date: "2026-12-27", hour: 12, foodId: "pl-piers-z-kurczaka" }),
      makeEntry({
        id: "e4",
        date: "2026-12-27",
        hour: 13,
        foodId: "pl-oliwa-z-oliwek",
        servingId: "lyzka",
        amount: 1,
      }),
      // Separate evening snack (>1h later, should NOT co-occur with chicken)
      makeEntry({ id: "e5", date: "2026-12-27", hour: 20, foodId: "pl-czekolada-gorzka" }),
      // Older meal (60 days ago) with cucumber
      makeEntry({ id: "e6", date: "2026-10-29", hour: 13, mealId: "m2", foodId: "pl-piers-z-kurczaka" }),
      makeEntry({ id: "e7", date: "2026-10-29", hour: 13, mealId: "m2", foodId: "pl-ogorek-zielony" }),
      makeEntry({ id: "e8", date: "2026-10-30", hour: 13, mealId: "m3", foodId: "pl-piers-z-kurczaka" }),
      makeEntry({ id: "e9", date: "2026-10-30", hour: 13, mealId: "m3", foodId: "pl-ogorek-zielony" }),
    ];

    const index = buildPersonalCoOccurrenceIndex(entries, "2026-12-29");
    const chickenCompanions = index.pairingsByFoodId.get("pl-piers-z-kurczaka");
    assert.ok(chickenCompanions);

    const oil = chickenCompanions.get("pl-oliwa-z-oliwek");
    const cucumber = chickenCompanions.get("pl-ogorek-zielony");
    const chocolate = chickenCompanions.get("pl-czekolada-gorzka");

    assert.ok(oil && oil.coCount === 2);
    assert.ok(cucumber && cucumber.coCount === 2);
    assert.equal(chocolate, undefined);
    // Recent olive oil must outrank 60-day-old cucumber despite identical coCount
    assert.ok(oil.recencyScore > cucumber.recencyScore);

    const oilUsage = index.usageByFoodId.get("pl-oliwa-z-oliwek");
    assert.equal(oilUsage?.mostFrequentServingId, "lyzka");
    assert.equal(oilUsage?.mostFrequentAmount, 1);
  });

  test("skips planned entries and does not chain ungrouped entries beyond 1-hour cluster span", () => {
    const entries: FoodEntry[] = [
      // Planned entries must be ignored completely
      makeEntry({
        id: "p1",
        date: "2026-12-29",
        hour: 13,
        mealId: "planned-meal",
        status: "planned",
        foodId: "pl-piers-z-kurczaka",
      }),
      makeEntry({
        id: "p2",
        date: "2026-12-29",
        hour: 13,
        mealId: "planned-meal",
        status: "planned",
        foodId: "pl-brokuly",
      }),
      // Hourly ungrouped entries from 07:00 to 13:00 must NOT chain into one giant cluster
      makeEntry({ id: "h7", date: "2026-12-28", hour: 7, foodId: "pl-platki-owsiane" }),
      makeEntry({ id: "h8", date: "2026-12-28", hour: 8, foodId: "pl-banan" }),
      makeEntry({ id: "h9", date: "2026-12-28", hour: 9, foodId: "pl-jablko" }),
      makeEntry({ id: "h10", date: "2026-12-28", hour: 10, foodId: "pl-skyr-naturalny" }),
      makeEntry({ id: "h11", date: "2026-12-28", hour: 11, foodId: "pl-orzechy-wloskie" }),
      makeEntry({ id: "h12", date: "2026-12-28", hour: 12, foodId: "pl-ryz-ugotowany" }),
      makeEntry({ id: "h13", date: "2026-12-28", hour: 13, foodId: "pl-piers-z-kurczaka" }),
    ];

    const index = buildPersonalCoOccurrenceIndex(entries, "2026-12-29");

    // Planned meal did not produce co-occurrence or usage for broccoli
    assert.equal(index.usageByFoodId.get("pl-brokuly"), undefined);
    assert.equal(index.pairingsByFoodId.get("pl-piers-z-kurczaka")?.get("pl-brokuly"), undefined);

    // 07:00 oats and 08:00 banana share a cluster (span = 1h)
    assert.equal(index.pairingsByFoodId.get("pl-platki-owsiane")?.get("pl-banan")?.coCount, 1);
    // 07:00 oats must NOT co-occur with 09:00 apple or 13:00 chicken
    assert.equal(index.pairingsByFoodId.get("pl-platki-owsiane")?.get("pl-jablko"), undefined);
    assert.equal(index.pairingsByFoodId.get("pl-platki-owsiane")?.get("pl-piers-z-kurczaka"), undefined);
  });
});

describe("suggestFoodPairings", () => {
  test("surfaces personal oftenWith and Nutri-Score boosters for chicken + white rice in both scoring systems", () => {
    const chicken = getStaple("pl-piers-z-kurczaka");
    const whiteRice = getStaple("pl-ryz-ugotowany");

    const entries: FoodEntry[] = [
      makeEntry({ id: "e1", date: "2026-12-28", hour: 13, mealId: "m1", foodId: "pl-piers-z-kurczaka" }),
      makeEntry({ id: "e2", date: "2026-12-28", hour: 13, mealId: "m1", foodId: "pl-oliwa-z-oliwek" }),
      makeEntry({ id: "e3", date: "2026-12-27", hour: 13, mealId: "m2", foodId: "pl-piers-z-kurczaka" }),
      makeEntry({ id: "e4", date: "2026-12-27", hour: 13, mealId: "m2", foodId: "pl-oliwa-z-oliwek" }),
    ];

    for (const system of ["satiety", "nutriscore-2023"] as const) {
      const result = suggestFoodPairings({
        contextItems: [
          { food: chicken, servingId: "g", amount: 150 },
          { food: whiteRice, servingId: "g", amount: 150 },
        ],
        entries,
        catalogFoods: POLISH_FOOD_STAPLES,
        nutriScoreSystem: system,
        nowDate: "2026-12-29",
      });

      assert.ok(result.currentMealNutriScore !== null);
      assert.equal(result.oftenWith.length, 1);
      assert.equal(result.oftenWith[0]?.food.id, "pl-oliwa-z-oliwek");
      assert.equal(result.oftenWith[0]?.reasonLabel, "2× together");

      assert.ok(result.nutriBoosters.length > 0, `Expected boosters for ${system}`);
      const boosterIds = new Set(result.nutriBoosters.map((b) => b.food.id));
      assert.ok(!boosterIds.has("pl-piers-z-kurczaka"));
      assert.ok(!boosterIds.has("pl-ryz-ugotowany"));
      assert.ok(!boosterIds.has("pl-oliwa-z-oliwek"));

      // Must include a savory vegetable booster in satiety, and strictly improve score in both systems
      if (system === "satiety") {
        assert.ok(
          result.nutriBoosters.some((b) => b.conceptId === "veg.cruciferous" || b.conceptId === "veg.leafy"),
          `Expected cruciferous or leafy booster in satiety, got ${result.nutriBoosters.map((b) => b.conceptId).join(", ")}`,
        );
      }

      // No sweet items paired with savory chicken + rice
      for (const booster of result.nutriBoosters) {
        assert.ok(booster.reasonLabel.length > 0);
        assert.ok(booster.projectedNutriScore);
        const concept = BUNDLED_FOOD_CONCEPTS.find((c) => c.id === booster.conceptId);
        assert.notEqual(concept?.flavorProfile, "sweet");
      }
    }

    // Under nutriscore-2023, a higher-calorie / lower-fiber savory meal (schabowy + ziemniaki) gets vegetable boosters
    const ns2023Result = suggestFoodPairings({
      contextItems: [
        { food: getStaple("pl-kotlet-schabowy"), servingId: "g", amount: 150 },
        { food: getStaple("pl-ziemniaki"), servingId: "g", amount: 200 },
      ],
      entries: [],
      catalogFoods: POLISH_FOOD_STAPLES,
      nutriScoreSystem: "nutriscore-2023",
    });
    assert.ok(ns2023Result.currentMealNutriScore !== null);
    assert.ok(
      ns2023Result.nutriBoosters.some(
        (b) => b.conceptId === "veg.cruciferous" || b.conceptId === "veg.leafy" || b.conceptId === "veg.cucumber",
      ),
      `Expected savory vegetable booster under nutriscore-2023, got ${ns2023Result.nutriBoosters.map((b) => b.conceptId).join(", ")}`,
    );
    for (const booster of ns2023Result.nutriBoosters) {
      assert.ok(booster.projectedNutriScore);
      assert.ok(booster.projectedNutriScore.score < ns2023Result.currentMealNutriScore.score);
    }
  });

  test("prefers user recent food in a neighbor concept and respects allergen exclusions", () => {
    const oats = getStaple("pl-platki-owsiane");
    const banana = getStaple("pl-banan");
    const customBerries: FoodItem = {
      ...getStaple("pl-maliny"),
      id: "recent-organic-raspberries",
      name: "Maliny ekologiczne",
    };

    const resultWithRecent = suggestFoodPairings({
      contextItems: [
        { food: oats, servingId: "g", amount: 60 },
        { food: banana, servingId: "g", amount: 120 },
      ],
      entries: [],
      catalogFoods: POLISH_FOOD_STAPLES,
      recentFoods: [{ food: customBerries, lastServingId: "g", lastAmount: 100 }],
      nutriScoreSystem: "satiety",
      maxBoosters: 10,
    });

    const berryBooster = resultWithRecent.nutriBoosters.find((b) => b.conceptId === "fruit.berries");
    assert.ok(berryBooster, "Expected fruit.berries booster for oats + banana");
    assert.equal(berryBooster.food.id, "recent-organic-raspberries");

    // With dairy allergen enabled, no dairy booster (skyr/yogurt/milk) may appear
    const dairyFreeResult = suggestFoodPairings({
      contextItems: [
        { food: oats, servingId: "g", amount: 60 },
        { food: banana, servingId: "g", amount: 120 },
      ],
      entries: [],
      catalogFoods: POLISH_FOOD_STAPLES,
      nutriScoreSystem: "satiety",
      healthPreferences: {
        enabledProfiles: [],
        enabledAllergens: ["dairy"],
      },
    });

    for (const booster of dairyFreeResult.nutriBoosters) {
      const meta = inferFoodHealthMetadata(booster.food);
      assert.ok(!meta.allergens?.includes("dairy"), `Dairy booster ${booster.food.id} should have been excluded`);
    }
  });

  test("returns empty nutriBoosters when nutriScoreSystem is off", () => {
    const result = suggestFoodPairings({
      contextItems: [{ food: getStaple("pl-piers-z-kurczaka"), servingId: "g", amount: 150 }],
      entries: [],
      catalogFoods: POLISH_FOOD_STAPLES,
      nutriScoreSystem: "off",
    });
    assert.equal(result.currentMealNutriScore, null);
    assert.deepEqual(result.nutriBoosters, []);
  });

  test("M1: excludes IS_A ancestor concepts of context items and resolves IS_A descendant recent foods", () => {
    // Roasted chicken (poultry.lean) + rice must never suggest protein.poultry (raw chicken breast)
    const roastedChickenResult = suggestFoodPairings({
      contextItems: [
        { food: getStaple("pl-piers-kurczaka-pieczona"), servingId: "g", amount: 150 },
        { food: getStaple("pl-ryz-ugotowany"), servingId: "g", amount: 150 },
      ],
      entries: [],
      catalogFoods: POLISH_FOOD_STAPLES,
      nutriScoreSystem: "satiety",
      maxBoosters: 10,
    });
    assert.ok(
      !roastedChickenResult.nutriBoosters.some(
        (b) => b.conceptId === "protein.poultry" || b.food.id === "pl-piers-z-kurczaka",
      ),
      "Roasted chicken + rice must not suggest raw chicken breast via protein.poultry ancestor",
    );

    // Smoked salmon (fish.fatty) + potatoes must never suggest protein.fish (fresh salmon)
    const smokedSalmonResult = suggestFoodPairings({
      contextItems: [
        { food: getStaple("pl-losos-wedzony"), servingId: "g", amount: 120 },
        { food: getStaple("pl-ziemniaki"), servingId: "g", amount: 200 },
      ],
      entries: [],
      catalogFoods: POLISH_FOOD_STAPLES,
      nutriScoreSystem: "satiety",
      maxBoosters: 10,
    });
    assert.ok(
      !smokedSalmonResult.nutriBoosters.some((b) => b.conceptId === "protein.fish" || b.food.id === "pl-losos-swiezy"),
      "Smoked salmon + potatoes must not suggest fresh salmon via protein.fish ancestor",
    );

    // Rice with a recent turkey in poultry.lean resolves neighbor protein.poultry to user's recent turkey
    const turkey = getStaple("pl-piers-z-indyka");
    const riceWithRecentTurkey = suggestFoodPairings({
      contextItems: [{ food: getStaple("pl-ryz-ugotowany"), servingId: "g", amount: 200 }],
      entries: [],
      catalogFoods: POLISH_FOOD_STAPLES,
      recentFoods: [{ food: turkey, lastServingId: "g", lastAmount: 150 }],
      nutriScoreSystem: "satiety",
      maxBoosters: 10,
    });
    const poultryBooster = riceWithRecentTurkey.nutriBoosters.find((b) => b.conceptId === "protein.poultry");
    assert.ok(poultryBooster, "Expected protein.poultry booster for white rice");
    assert.equal(poultryBooster.food.id, "pl-piers-z-indyka");
  });

  test("M2 & L2: counts distinct meal clusters for multi-item context and accepts memoized coOccurrenceIndex", () => {
    const entries: FoodEntry[] = [
      makeEntry({ id: "e1", date: "2026-12-28", hour: 13, mealId: "m1", foodId: "pl-piers-z-kurczaka" }),
      makeEntry({ id: "e2", date: "2026-12-28", hour: 13, mealId: "m1", foodId: "pl-ryz-ugotowany" }),
      makeEntry({ id: "e3", date: "2026-12-28", hour: 13, mealId: "m1", foodId: "pl-oliwa-z-oliwek" }),
    ];

    const coIndex = buildPersonalCoOccurrenceIndex(entries, "2026-12-29");
    const result = suggestFoodPairings({
      contextItems: [
        { food: getStaple("pl-piers-z-kurczaka"), servingId: "g", amount: 150 },
        { food: getStaple("pl-ryz-ugotowany"), servingId: "g", amount: 150 },
      ],
      entries: [],
      coOccurrenceIndex: coIndex,
      catalogFoods: POLISH_FOOD_STAPLES,
      nutriScoreSystem: "satiety",
      nowDate: "2026-12-29",
    });

    assert.equal(result.oftenWith.length, 1);
    assert.equal(result.oftenWith[0]?.food.id, "pl-oliwa-z-oliwek");
    assert.equal(result.oftenWith[0]?.coCount, 1);
    assert.equal(result.oftenWith[0]?.reasonLabel, "1× together");
  });

  test("M5: includes quickContextNutrition in currentMealNutriScore and booster simulation", () => {
    const rice = getStaple("pl-ryz-ugotowany");
    const withoutQuick = suggestFoodPairings({
      contextItems: [{ food: rice, servingId: "g", amount: 150 }],
      entries: [],
      catalogFoods: POLISH_FOOD_STAPLES,
      nutriScoreSystem: "nutriscore-2023",
    });

    const withHeavyQuick = suggestFoodPairings({
      contextItems: [{ food: rice, servingId: "g", amount: 150 }],
      quickContextNutrition: [
        {
          kcal: 500,
          protein: 2,
          fat: 28,
          carbs: 60,
          totalGrams: 120,
          sugars: 40,
          saturatedFat: 15,
          salt: 2.5,
        },
      ],
      entries: [],
      catalogFoods: POLISH_FOOD_STAPLES,
      nutriScoreSystem: "nutriscore-2023",
    });

    assert.ok(withoutQuick.currentMealNutriScore !== null);
    assert.ok(withHeavyQuick.currentMealNutriScore !== null);
    assert.ok(
      withHeavyQuick.currentMealNutriScore.score > withoutQuick.currentMealNutriScore.score,
      "Heavy quick-add nutrition should worsen nutriscore-2023 score",
    );
    assert.ok(withHeavyQuick.nutriBoosters.length > 0);
    for (const booster of withHeavyQuick.nutriBoosters) {
      assert.ok(booster.projectedNutriScore);
      assert.ok(booster.projectedNutriScore.score < withHeavyQuick.currentMealNutriScore.score);
    }
  });

  test("M6: excludes candidate boosters with traces matching celiac/active allergen set", () => {
    const traceBerries: FoodItem = {
      ...getStaple("pl-maliny"),
      id: "recent-trace-gluten-berries",
      name: "Maliny pakowane",
      traces: ["gluten"],
    };

    const result = suggestFoodPairings({
      contextItems: [
        { food: getStaple("pl-skyr-naturalny"), servingId: "g", amount: 150 },
        { food: getStaple("pl-banan"), servingId: "g", amount: 120 },
      ],
      entries: [],
      catalogFoods: POLISH_FOOD_STAPLES,
      recentFoods: [{ food: traceBerries, lastServingId: "g", lastAmount: 100 }],
      nutriScoreSystem: "satiety",
      healthPreferences: {
        enabledProfiles: ["celiac"],
        enabledAllergens: [],
      },
      maxBoosters: 10,
    });

    assert.ok(
      !result.nutriBoosters.some((b) => b.food.id === "recent-trace-gluten-berries"),
      "Food with gluten traces must be excluded when celiac is enabled",
    );
  });

  test("L9: leaves imageKey undefined on oftenWith suggestions with unknown concept", () => {
    const mysteryFood: FoodItem = {
      id: "custom-mystery-xyz",
      name: "XYZ Mystery Item",
      source: "custom",
      per100g: { kcal: 120, protein: 5, fat: 4, carbs: 16 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    };

    const entries: FoodEntry[] = [
      makeEntry({ id: "e1", date: "2026-12-28", hour: 13, mealId: "m1", foodId: "pl-piers-z-kurczaka" }),
      makeEntry({
        id: "e2",
        date: "2026-12-28",
        hour: 13,
        mealId: "m1",
        foodId: mysteryFood.id,
        name: mysteryFood.name,
        source: "custom",
      }),
    ];

    const result = suggestFoodPairings({
      contextItems: [{ food: getStaple("pl-piers-z-kurczaka"), servingId: "g", amount: 150 }],
      entries,
      catalogFoods: POLISH_FOOD_STAPLES,
      customFoods: [mysteryFood],
      nutriScoreSystem: "satiety",
      nowDate: "2026-12-29",
    });

    const mysterySuggestion = result.oftenWith.find((s) => s.food.id === mysteryFood.id);
    assert.ok(mysterySuggestion);
    assert.equal(mysterySuggestion.conceptId, null);
    assert.equal(mysterySuggestion.imageKey, undefined);
  });

  test("rerouted fruit concepts inherit IS_A pairings and boosters in both directions", () => {
    for (const fruitId of ["pl-pomelo", "pl-mango", "pl-ananas", "pl-gruszka"]) {
      const fromFruit = suggestFoodPairings({
        contextItems: [{ food: getStaple(fruitId), servingId: "g", amount: 150 }],
        entries: [],
        catalogFoods: POLISH_FOOD_STAPLES,
        nutriScoreSystem: "satiety",
        maxBoosters: 10,
      });
      assert.ok(
        fromFruit.nutriBoosters.length > 0,
        `Expected Nutri-Score boosters for ${fruitId} via fruit.apple_citrus IS_A inheritance`,
      );
    }

    const skyrWithRecentPomelo = suggestFoodPairings({
      contextItems: [{ food: getStaple("pl-skyr-naturalny"), servingId: "g", amount: 150 }],
      entries: [],
      catalogFoods: POLISH_FOOD_STAPLES,
      recentFoods: [
        { food: getStaple("pl-pomelo"), lastServingId: "g", lastAmount: 150 },
        { food: getStaple("pl-mango"), lastServingId: "g", lastAmount: 150 },
      ],
      nutriScoreSystem: "satiety",
      maxBoosters: 10,
    });
    assert.ok(
      skyrWithRecentPomelo.nutriBoosters.some((b) => b.food.id === "pl-pomelo" || b.food.id === "pl-mango"),
      "Expected recent pomelo or mango to be suggested as a booster for skyr",
    );
  });

  test("fruit keyword rules handle plurals, blends, applesauce, and lemonade/limeade cleanly", () => {
    assert.equal(resolveFoodConceptId({ id: "off-1", name: "Applesauce" }), "fruit.apple");
    assert.equal(resolveFoodConceptId({ id: "off-2", name: "Mus jabłko-mango" }), "fruit.apple");
    assert.equal(resolveFoodConceptId({ id: "off-3", name: "Lemonade" }), "drink.soft");
    assert.equal(resolveFoodConceptId({ id: "off-4", name: "Limeade" }), "drink.soft");
    assert.equal(resolveFoodConceptId({ id: "off-5", name: "Mangoes" }), "fruit.mango");
    assert.equal(resolveFoodConceptId({ id: "off-6", name: "Kiwifruit" }), "fruit.kiwi");
    assert.equal(resolveFoodConceptId({ id: "off-7", name: "Pomelos" }), "fruit.pomelo");
    assert.equal(resolveFoodConceptId({ id: "off-8", name: "Blackcurrant" }), "fruit.berries");
    assert.equal(resolveFoodConceptId({ id: "off-9", name: "Redcurrants" }), "fruit.berries");
  });
});
