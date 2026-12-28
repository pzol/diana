import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALLERGEN_IDS,
  ALLERGEN_META,
  HEALTH_GUIDANCE_DISCLAIMER,
  HEALTH_PROFILE_IDS,
  HEALTH_PROFILE_META,
  classifyOffHealthMetadata,
  evaluateMealHealth,
  inferFoodHealthMetadata,
  pickFoodHealthMetadata,
  type MealHealthEntryInput,
} from "./healthProfiles";
import { POLISH_FOOD_STAPLES } from "./polishFoods";
import {
  DEFAULT_HEALTH_PREFERENCES,
  FoodEntrySchema,
  FoodItemSchema,
  HealthPreferencesSchema,
  SavedMealItemSchema,
} from "./schemas";

describe("Health profiles & allergens schemas and metadata", () => {
  it("provides default empty preferences and validates backward-compatible food schemas", () => {
    assert.deepEqual(DEFAULT_HEALTH_PREFERENCES, { enabledProfiles: [], enabledAllergens: [] });
    assert.deepEqual(HealthPreferencesSchema.parse({}), { enabledProfiles: [], enabledAllergens: [] });

    const parsedFood = FoodItemSchema.parse({
      id: "test-1",
      name: "Test",
      source: "custom",
      per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    });
    assert.equal(parsedFood.novaGroup, undefined);

    const parsedEntry = FoodEntrySchema.parse({
      id: "entry-1",
      date: "2026-12-28",
      hour: 13,
      foodId: "test-1",
      name: "Test",
      source: "custom",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 100,
      totalGrams: 100,
      kcal: 100,
      protein: 10,
      fat: 2,
      carbs: 10,
      novaGroup: 4,
      allergens: ["gluten"],
      traces: ["sesame"],
      dietaryTags: ["fodmap-wheat"],
      ingredientMetadataSource: "off-ingredients",
      loggedAt: "2026-12-28T13:00:00Z",
    });
    assert.equal(parsedEntry.novaGroup, 4);
    assert.deepEqual(parsedEntry.allergens, ["gluten"]);

    const parsedSaved = SavedMealItemSchema.parse({
      id: "saved-1",
      foodId: "test-1",
      name: "Test",
      source: "custom",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 100,
      totalGrams: 100,
      kcal: 100,
      protein: 10,
      fat: 2,
      carbs: 10,
      novaGroup: 1,
      ingredientMetadataSource: "curated",
    });
    assert.equal(parsedSaved.ingredientMetadataSource, "curated");
  });

  it("exposes all 5 profiles, all 10 allergens, and the required non-medical disclaimer", () => {
    assert.equal(HEALTH_PROFILE_IDS.length, 5);
    assert.equal(ALLERGEN_IDS.length, 10);
    for (const id of HEALTH_PROFILE_IDS) {
      assert.ok(HEALTH_PROFILE_META[id].label.length > 0);
    }
    for (const id of ALLERGEN_IDS) {
      assert.ok(ALLERGEN_META[id].label.length > 0);
    }
    assert.match(HEALTH_GUIDANCE_DISCLAIMER, /NOT medical advice/i);
    assert.match(HEALTH_GUIDANCE_DISCLAIMER, /consult a doctor/i);
    assert.match(HEALTH_GUIDANCE_DISCLAIMER, /packaging/i);
  });
});

describe("classifyOffHealthMetadata", () => {
  it("extracts nova_group, allergens_tags, traces_tags, and lactose-free handling", () => {
    const dairyProduct = classifyOffHealthMetadata({
      novaGroup: 3,
      allergensTags: ["en:milk", "en:gluten"],
      tracesTags: ["en:milk", "en:nuts", "en:sesame-seeds"],
      name: "Jogurt z musli",
    });
    assert.equal(dairyProduct.novaGroup, 3);
    assert.deepEqual(dairyProduct.allergens, ["gluten", "dairy", "lactose"]);
    // Milk is already confirmed so it must not be duplicated in traces
    assert.deepEqual(dairyProduct.traces, ["tree-nuts", "sesame"]);
    assert.equal(dairyProduct.ingredientMetadataSource, "off-tags");

    const lactoseFree = classifyOffHealthMetadata({
      novaGroup: "1",
      allergensTags: ["en:milk"],
      name: "Mleko bez laktozy 2%",
    });
    assert.equal(lactoseFree.novaGroup, 1);
    assert.deepEqual(lactoseFree.allergens, ["dairy"]);
    assert.equal(lactoseFree.allergens?.includes("lactose"), false);
    assert.equal(lactoseFree.dietaryTags?.includes("fodmap-lactose") ?? false, false);
  });

  it("maps all 10 OFF allergen taxonomies including Polish equivalents", () => {
    const allTen = classifyOffHealthMetadata({
      allergensTags: [
        "en:gluten",
        "pl:mleko",
        "en:eggs",
        "en:soybeans",
        "en:peanuts",
        "en:nuts",
        "pl:ryby",
        "en:crustaceans",
        "en:sesame-seeds",
      ],
    });
    assert.deepEqual(allTen.allergens, [
      "gluten",
      "dairy",
      "lactose",
      "eggs",
      "soy",
      "peanuts",
      "tree-nuts",
      "fish",
      "shellfish",
      "sesame",
    ]);
  });

  it("scans Polish & English ingredients_text for allergens and FODMAP/dietary tags", () => {
    const sauce = classifyOffHealthMetadata({
      novaGroup: 4,
      ingredientsText: "pomidory 65%, woda, cebula, czosnek 2%, cukier, sól, sorbitol",
      name: "Sos pomidorowy z czosnkiem",
    });
    assert.equal(sauce.novaGroup, 4);
    assert.equal(sauce.ingredientMetadataSource, "off-ingredients");
    assert.equal(sauce.allergens, undefined);
    assert.ok(sauce.dietaryTags?.includes("fodmap-onion-garlic"));
    assert.ok(sauce.dietaryTags?.includes("fodmap-polyols"));
  });

  it("leaves ingredientMetadataSource undefined when OFF has empty tags and no ingredients text", () => {
    const sparse = classifyOffHealthMetadata({
      novaGroup: 4,
      allergensTags: [],
      tracesTags: [],
      name: "Mystery Snack",
    });
    assert.equal(sparse.novaGroup, 4);
    assert.equal(sparse.ingredientMetadataSource, undefined);
  });
});

describe("inferFoodHealthMetadata & curated Polish staples", () => {
  it("preserves verified sources and enriches missing dietary tags without downgrading", () => {
    const verified = inferFoodHealthMetadata({
      name: "Łosoś pieczony",
      novaGroup: 1,
      allergens: ["fish"],
      ingredientMetadataSource: "off-tags",
    });
    assert.equal(verified.ingredientMetadataSource, "off-tags");
    assert.deepEqual(verified.allergens, ["fish"]);
    assert.ok(verified.dietaryTags?.includes("thyroid-omega3"));
    assert.ok(verified.dietaryTags?.includes("thyroid-selenium"));
  });

  it("infers Polish & English allergens and dietary tags accurately without false positives", () => {
    const oatMilk = inferFoodHealthMetadata({ name: "Napój owsiany bez cukru", category: "Nabiał i jaja" });
    assert.equal(oatMilk.ingredientMetadataSource, "name-inferred");
    assert.deepEqual(oatMilk.allergens, ["gluten"]);

    const peanutButter = inferFoodHealthMetadata({ name: "Masło orzechowe 100%" });
    assert.deepEqual(peanutButter.allergens, ["peanuts"]);

    const brazilNuts = inferFoodHealthMetadata({ name: "Orzechy brazylijskie" });
    assert.deepEqual(brazilNuts.allergens, ["tree-nuts"]);
    assert.ok(brazilNuts.dietaryTags?.includes("thyroid-selenium"));

    const pumpkinSeeds = inferFoodHealthMetadata({ name: "Pestki dyni" });
    assert.ok(pumpkinSeeds.dietaryTags?.includes("thyroid-zinc"));

    const gfBread = inferFoodHealthMetadata({ name: "Chleb bezglutenowy" });
    assert.equal(gfBread.allergens?.includes("gluten"), undefined);

    const hummus = inferFoodHealthMetadata({ name: "Hummus klasyczny" });
    assert.deepEqual(hummus.allergens, ["sesame"]);
    assert.ok(hummus.dietaryTags?.includes("fodmap-legumes"));
    assert.ok(hummus.dietaryTags?.includes("fodmap-onion-garlic"));
  });

  it("tags curated Polish staples accurately and keeps variable composite staples as name-inferred", () => {
    assert.ok(POLISH_FOOD_STAPLES.length > 50);
    for (const staple of POLISH_FOOD_STAPLES) {
      assert.ok(
        staple.ingredientMetadataSource === "curated" || staple.ingredientMetadataSource === "name-inferred",
        `${staple.id} should have curated or name-inferred source`,
      );
      if (staple.novaGroup === 4) {
        assert.equal(staple.ingredientMetadataSource, "name-inferred", `NOVA 4 ${staple.id} should be name-inferred`);
      }
      assert.ok(
        staple.novaGroup === 1 || staple.novaGroup === 2 || staple.novaGroup === 3 || staple.novaGroup === 4,
        `${staple.id} should have valid novaGroup`,
      );
    }

    for (const pureId of ["pl-losos-swiezy", "pl-jajko-kurze", "pl-mleko-2", "pl-ryz-basmati", "pl-oliwa-z-oliwek"]) {
      const pure = POLISH_FOOD_STAPLES.find((f) => f.id === pureId);
      assert.ok(pure, `Expected staple ${pureId}`);
      assert.equal(pure.ingredientMetadataSource, "curated", `${pureId} should be curated`);
    }

    const salmon = POLISH_FOOD_STAPLES.find((f) => f.id === "pl-losos-swiezy");
    assert.ok(salmon);
    assert.equal(salmon.novaGroup, 1);
    assert.deepEqual(salmon.allergens, ["fish"]);
    assert.ok(salmon.dietaryTags?.includes("thyroid-omega3"));

    const oatDrink = POLISH_FOOD_STAPLES.find((f) => f.id === "pl-napoj-owsiany");
    assert.ok(oatDrink);
    assert.deepEqual(oatDrink.allergens, ["gluten"]);

    const oats = POLISH_FOOD_STAPLES.find((f) => f.id === "pl-platki-owsiane");
    assert.ok(oats);
    assert.deepEqual(oats.allergens, ["gluten"]);

    const scrambledEggs = POLISH_FOOD_STAPLES.find((f) => f.id === "pl-jajecznica");
    assert.ok(scrambledEggs);
    assert.deepEqual(scrambledEggs.allergens, ["dairy", "lactose", "eggs"]);

    const kabanosy = POLISH_FOOD_STAPLES.find((f) => f.id === "pl-kabanosy");
    assert.ok(kabanosy);
    assert.equal(kabanosy.novaGroup, 4);
    assert.equal(kabanosy.ingredientMetadataSource, "name-inferred");
    assert.ok(kabanosy.dietaryTags?.includes("processed-meat"));
  });
});

describe("evaluateMealHealth", () => {
  it("returns null when preferences are empty or entries are empty", () => {
    const sampleEntry: MealHealthEntryInput = {
      name: "Jabłko",
      totalGrams: 180,
      kcal: 94,
      protein: 0.5,
      fat: 0.4,
      carbs: 24.8,
      fiber: 4.3,
      sugars: 18.7,
      ingredientMetadataSource: "curated",
    };

    assert.equal(evaluateMealHealth({ entries: [sampleEntry], preferences: DEFAULT_HEALTH_PREFERENCES }), null);
    assert.equal(
      evaluateMealHealth({
        entries: [],
        preferences: { enabledProfiles: ["hashimoto"], enabledAllergens: [] },
      }),
      null,
    );
  });

  it("matches Spec 0128 Worked Example A (pasta + NOVA 4 garlic sauce + chicken breast)", () => {
    const entries: MealHealthEntryInput[] = [
      {
        name: "Makaron pszenny",
        totalGrams: 90,
        kcal: 320,
        protein: 11.2,
        fat: 1.4,
        carbs: 64.4,
        fiber: 2.9,
        sugars: 2.4,
        saturatedFat: 0.3,
        salt: 0.02,
        glycemicIndex: 50,
        novaGroup: 1,
        allergens: ["gluten"],
        dietaryTags: ["fodmap-wheat", "refined-grain"],
        ingredientMetadataSource: "curated",
      },
      {
        name: "Sos pomidorowy z czosnkiem",
        totalGrams: 120,
        kcal: 95,
        protein: 1.8,
        fat: 3.5,
        carbs: 13.6,
        fiber: 1.1,
        sugars: 11,
        saturatedFat: 0.5,
        salt: 2.4,
        glycemicIndex: 55,
        novaGroup: 4,
        dietaryTags: ["fodmap-onion-garlic"],
        ingredientMetadataSource: "off-ingredients",
      },
      {
        name: "Pierś z kurczaka",
        totalGrams: 120,
        kcal: 125,
        protein: 29,
        fat: 4.1,
        carbs: 0,
        fiber: 0,
        sugars: 0,
        saturatedFat: 1.2,
        salt: 0.18,
        glycemicIndex: 0,
        novaGroup: 1,
        dietaryTags: ["thyroid-zinc"],
        ingredientMetadataSource: "curated",
      },
    ];

    const summary = evaluateMealHealth({
      entries,
      preferences: {
        enabledProfiles: ["hashimoto", "insulin-resistance", "ibs", "hypertension"],
        enabledAllergens: [],
      },
      mealGlycemic: {
        mealGI: 51,
        mealGL: 24,
        giBand: "low",
        glBand: "high",
        totalAvailableCarbs: 70,
        coveredAvailableCarbs: 70,
        carbCoveragePct: 100,
        isEstimated: false,
        items: [],
      },
    });

    assert.ok(summary);
    const byId = Object.fromEntries(summary.profileRatings.map((r) => [r.profileId, r]));
    assert.equal(byId["insulin-resistance"]?.status, "limit");
    assert.equal(byId["ibs"]?.status, "limit");
    assert.equal(byId["hypertension"]?.status, "limit");
    assert.equal(byId["hashimoto"]?.status, "moderate");
    assert.equal(summary.badge.tone, "danger");
    assert.equal(summary.badge.label, "3 Limit");
    assert.equal(summary.hasUnverifiedItems, false);
    assert.ok(summary.metadataSummary.includes("Curated staples"));
    assert.ok(summary.metadataSummary.includes("OFF ingredients"));
    for (const rating of summary.profileRatings) {
      assert.ok(rating.drivers.length >= 1 && rating.drivers.length <= 3);
      assert.ok(rating.recommendations.length >= 1 && rating.recommendations.length <= 2);
    }
  });

  it("matches Spec 0128 Worked Example B (baked salmon + broccoli + olive oil)", () => {
    const entries: MealHealthEntryInput[] = [
      {
        name: "Łosoś pieczony",
        totalGrams: 150,
        kcal: 300,
        protein: 30,
        fat: 20,
        carbs: 0,
        fiber: 0,
        sugars: 0,
        saturatedFat: 3.1,
        salt: 0.25,
        glycemicIndex: 0,
        novaGroup: 1,
        allergens: ["fish"],
        dietaryTags: ["thyroid-omega3", "thyroid-selenium", "heart-whole-food"],
        ingredientMetadataSource: "curated",
      },
      {
        name: "Brokuły",
        totalGrams: 150,
        kcal: 51,
        protein: 4.2,
        fat: 0.6,
        carbs: 9,
        fiber: 4.5,
        sugars: 2,
        saturatedFat: 0.1,
        salt: 0.15,
        glycemicIndex: 15,
        novaGroup: 1,
        dietaryTags: ["heart-whole-food"],
        ingredientMetadataSource: "curated",
      },
      {
        name: "Oliwa z oliwek",
        totalGrams: 10,
        kcal: 88,
        protein: 0,
        fat: 10,
        carbs: 0,
        fiber: 0,
        sugars: 0,
        saturatedFat: 1.3,
        salt: 0,
        glycemicIndex: 0,
        novaGroup: 2,
        dietaryTags: ["heart-whole-food"],
        ingredientMetadataSource: "curated",
      },
    ];

    const fitSummary = evaluateMealHealth({
      entries,
      preferences: {
        enabledProfiles: ["hashimoto", "insulin-resistance", "hypertension"],
        enabledAllergens: [],
      },
    });
    assert.ok(fitSummary);
    assert.ok(fitSummary.profileRatings.every((r) => r.status === "supportive"));
    assert.equal(fitSummary.badge.tone, "success");
    assert.equal(fitSummary.badge.label, "✓ Fit");

    const fishAllergySummary = evaluateMealHealth({
      entries,
      preferences: {
        enabledProfiles: ["hashimoto"],
        enabledAllergens: ["fish"],
      },
    });
    assert.ok(fishAllergySummary);
    assert.equal(fishAllergySummary.allergenAlerts[0]?.status, "contains");
    assert.deepEqual(fishAllergySummary.allergenAlerts[0]?.triggerItems, ["Łosoś pieczony"]);
    assert.equal(fishAllergySummary.badge.tone, "danger");
    assert.equal(fishAllergySummary.badge.label, "! Fish");
  });

  it("enforces honesty rule: marks unverified when any item lacks curated/OFF ingredient data", () => {
    const customSoup: MealHealthEntryInput = {
      name: "Zupa dnia z restauracji",
      totalGrams: 300,
      kcal: 180,
      protein: 8,
      fat: 6,
      carbs: 22,
      source: "custom",
    };

    const summary = evaluateMealHealth({
      entries: [customSoup],
      preferences: {
        enabledProfiles: ["celiac"],
        enabledAllergens: ["dairy"],
      },
    });
    assert.ok(summary);
    assert.equal(summary.hasUnverifiedItems, true);

    const glutenAlert = summary.allergenAlerts.find((a) => a.allergenId === "gluten");
    const dairyAlert = summary.allergenAlerts.find((a) => a.allergenId === "dairy");
    assert.equal(glutenAlert?.status, "unverified");
    assert.deepEqual(glutenAlert?.unverifiedItems, ["Zupa dnia z restauracji"]);
    assert.equal(dairyAlert?.status, "unverified");

    const celiacRating = summary.profileRatings.find((r) => r.profileId === "celiac");
    assert.equal(celiacRating?.status, "check-label");
    assert.equal(summary.badge.tone, "warning");
    assert.equal(summary.badge.label, "? Check");
    assert.ok(summary.metadataSummary.includes("Includes items without ingredient labels"));
  });

  it("reports celiac safe and allergen clear when all items are verified allergen-free", () => {
    const entries: MealHealthEntryInput[] = [
      {
        name: "Ryż basmati",
        totalGrams: 150,
        kcal: 195,
        protein: 4,
        fat: 0.4,
        carbs: 42,
        novaGroup: 1,
        ingredientMetadataSource: "curated",
      },
      {
        name: "Pierś z kurczaka",
        totalGrams: 150,
        kcal: 150,
        protein: 32,
        fat: 2,
        carbs: 0,
        novaGroup: 1,
        ingredientMetadataSource: "curated",
      },
    ];

    const summary = evaluateMealHealth({
      entries,
      preferences: {
        enabledProfiles: ["celiac"],
        enabledAllergens: ["peanuts"],
      },
    });
    assert.ok(summary);
    assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "gluten")?.status, "clear");
    assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "peanuts")?.status, "clear");
    assert.equal(summary.profileRatings[0]?.status, "safe");
    assert.equal(summary.badge.tone, "success");
    assert.equal(summary.badge.label, "✓ Fit");
  });

  it("prioritizes badge roll-up across multiple alerts, traces, single-profile limit/watch", () => {
    const multiAllergenMeal: MealHealthEntryInput[] = [
      {
        name: "Kanapka z masłem orzechowym",
        totalGrams: 100,
        kcal: 350,
        protein: 12,
        fat: 18,
        carbs: 34,
        allergens: ["gluten", "peanuts"],
        ingredientMetadataSource: "off-tags",
      },
    ];
    const multiContains = evaluateMealHealth({
      entries: multiAllergenMeal,
      preferences: { enabledProfiles: [], enabledAllergens: ["gluten", "peanuts"] },
    });
    assert.equal(multiContains?.badge.tone, "danger");
    assert.equal(multiContains?.badge.label, "! 2 alerts");

    const traceMeal: MealHealthEntryInput[] = [
      {
        name: "Czekolada gorzka",
        totalGrams: 30,
        kcal: 165,
        protein: 2.5,
        fat: 12,
        carbs: 10,
        traces: ["tree-nuts"],
        ingredientMetadataSource: "off-tags",
      },
    ];
    const singleTrace = evaluateMealHealth({
      entries: traceMeal,
      preferences: { enabledProfiles: [], enabledAllergens: ["tree-nuts"] },
    });
    assert.equal(singleTrace?.allergenAlerts[0]?.status, "traces");
    assert.equal(singleTrace?.badge.tone, "warning");
    assert.equal(singleTrace?.badge.label, "? Tree Nuts");

    const singleWatch = evaluateMealHealth({
      entries: [
        {
          name: "Jabłko",
          totalGrams: 180,
          kcal: 94,
          protein: 0.5,
          fat: 0.4,
          carbs: 24.8,
          dietaryTags: ["fodmap-fructose"],
          ingredientMetadataSource: "curated",
        },
      ],
      preferences: { enabledProfiles: ["ibs"], enabledAllergens: [] },
    });
    assert.equal(singleWatch?.badge.tone, "warning");
    assert.equal(singleWatch?.badge.label, "IBS · Watch");
  });
});

describe("Stage 3 review regressions (H1-H4, M2, M3, M5)", () => {
  it("H1: evaluates exclusions per clause so free-from or plant-milk clauses never mask explicit allergens", () => {
    const riceNoodlesWithSoySauce = classifyOffHealthMetadata({
      ingredientsText: "makaron ryżowy, sos sojowy (woda, soja, pszenica)",
      name: "Danie azjatyckie",
    });
    assert.deepEqual(riceNoodlesWithSoySauce.allergens, ["gluten", "soy"]);
    assert.equal(riceNoodlesWithSoySauce.ingredientMetadataSource, "off-ingredients");

    const coconutWithWhey = classifyOffHealthMetadata({
      ingredientsText: "mleko kokosowe, serwatka w proszku",
      name: "Krem kokosowy",
    });
    assert.deepEqual(coconutWithWhey.allergens, ["dairy", "lactose"]);
  });

  it("H2: detects EN/PL/DE allergen stems and keeps off-ingredients unverified for unmatched allergens", () => {
    assert.deepEqual(classifyOffHealthMetadata({ ingredientsText: "skim milk" }).allergens, ["dairy", "lactose"]);
    assert.deepEqual(classifyOffHealthMetadata({ ingredientsText: "MILK" }).allergens, ["dairy", "lactose"]);
    assert.deepEqual(classifyOffHealthMetadata({ ingredientsText: "białka mleka" }).allergens, ["dairy", "lactose"]);
    assert.deepEqual(classifyOffHealthMetadata({ ingredientsText: "lecytyny (z soi)" }).allergens, ["soy"]);
    assert.deepEqual(classifyOffHealthMetadata({ ingredientsText: "masa jajowa" }).allergens, ["eggs"]);
    assert.deepEqual(classifyOffHealthMetadata({ ingredientsText: "słód" }).allergens, ["gluten"]);
    assert.deepEqual(classifyOffHealthMetadata({ ingredientsText: "płatki owsiane" }).allergens, ["gluten"]);
    assert.deepEqual(classifyOffHealthMetadata({ ingredientsText: "Vollmilchpulver, Eier" }).allergens, [
      "dairy",
      "lactose",
      "eggs",
    ]);
    assert.deepEqual(classifyOffHealthMetadata({ ingredientsText: "Haselnüsse, Mandeln, Weizenmehl" }).allergens, [
      "gluten",
      "tree-nuts",
    ]);

    // Text-only off-ingredients MUST NOT mark unmatched allergens as "clear"
    const summary = evaluateMealHealth({
      entries: [
        {
          name: "Sos pomidorowy",
          totalGrams: 100,
          kcal: 60,
          protein: 1.5,
          fat: 2,
          carbs: 8,
          allergens: [],
          ingredientMetadataSource: "off-ingredients",
        },
      ],
      preferences: {
        enabledProfiles: ["celiac"],
        enabledAllergens: ["peanuts"],
      },
    });
    assert.ok(summary);
    assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "gluten")?.status, "unverified");
    assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "peanuts")?.status, "unverified");
    assert.equal(summary.profileRatings.find((r) => r.profileId === "celiac")?.status, "check-label");
  });

  it("H3: never lets traces_tags alone set off-tags and merges name allergens for OFF sources", () => {
    const breadWithSesameTraces = classifyOffHealthMetadata({
      name: "Chleb pszenny",
      tracesTags: ["en:sesame-seeds"],
    });
    assert.deepEqual(breadWithSesameTraces.allergens, ["gluten"]);
    assert.deepEqual(breadWithSesameTraces.traces, ["sesame"]);
    assert.equal(breadWithSesameTraces.ingredientMetadataSource, undefined);

    const inferredOffTags = inferFoodHealthMetadata({
      name: "Chleb pszenny",
      allergens: ["sesame"],
      ingredientMetadataSource: "off-tags",
    });
    assert.deepEqual(inferredOffTags.allergens, ["gluten", "sesame"]);
    assert.equal(inferredOffTags.ingredientMetadataSource, "off-tags");
  });

  it("H4: composite staples report unverified/check-label for non-detected allergens", () => {
    const darkChocolate = POLISH_FOOD_STAPLES.find((f) => f.id === "pl-czekolada-gorzka");
    assert.ok(darkChocolate);
    const summary = evaluateMealHealth({
      entries: [
        {
          name: darkChocolate.name,
          category: darkChocolate.category,
          totalGrams: 30,
          kcal: 167,
          protein: 2.5,
          fat: 12.3,
          carbs: 10.2,
          ...pickFoodHealthMetadata(darkChocolate),
        },
      ],
      preferences: {
        enabledProfiles: ["celiac"],
        enabledAllergens: ["tree-nuts"],
      },
    });
    assert.ok(summary);
    assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "gluten")?.status, "unverified");
    assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "tree-nuts")?.status, "unverified");
    assert.equal(summary.profileRatings.find((r) => r.profileId === "celiac")?.status, "check-label");
  });

  it("M2: does not report missing salt/sugar nutrients as low", () => {
    const summary = evaluateMealHealth({
      entries: [
        {
          name: "Zupka instant",
          totalGrams: 70,
          kcal: 310,
          protein: 6,
          fat: 12,
          carbs: 44,
          source: "custom",
        },
      ],
      preferences: {
        enabledProfiles: ["hypertension", "hashimoto"],
        enabledAllergens: [],
      },
    });
    assert.ok(summary);
    const hypertension = summary.profileRatings.find((r) => r.profileId === "hypertension");
    assert.ok(hypertension);
    assert.equal(hypertension.status, "moderate");
    assert.ok(hypertension.drivers.some((d) => /Salt data missing/i.test(d)));
    assert.ok(hypertension.drivers.every((d) => !/low sodium/i.test(d)));

    const hashimoto = summary.profileRatings.find((r) => r.profileId === "hashimoto");
    assert.ok(hashimoto);
    assert.ok(hashimoto.drivers.every((d) => !/Low sugar/i.test(d)));
  });

  it("M3: pickFoodHealthMetadata returns only defined non-empty fields", () => {
    assert.deepEqual(pickFoodHealthMetadata(null), {});
    assert.deepEqual(pickFoodHealthMetadata({ allergens: [], traces: [] }), {});
    assert.deepEqual(
      pickFoodHealthMetadata({
        novaGroup: 3,
        allergens: ["gluten"],
        traces: [],
        ingredientMetadataSource: "off-tags",
      }),
      {
        novaGroup: 3,
        allergens: ["gluten"],
        ingredientMetadataSource: "off-tags",
      },
    );
  });

  it("M5: avoids false contains alerts for cocoa butter, wasabi, butternut squash, trace clauses, and Polish pasta spreads", () => {
    const cocoaButter = classifyOffHealthMetadata({ ingredientsText: "cukier, masło kakaowe, kakao" });
    assert.equal(cocoaButter.allergens, undefined);

    const wasabi = inferFoodHealthMetadata({ name: "Wasabi" });
    assert.equal(wasabi.allergens, undefined);

    const butternut = inferFoodHealthMetadata({ name: "Butternut squash soup" });
    assert.equal(butternut.allergens, undefined);

    const mayContainNuts = classifyOffHealthMetadata({
      ingredientsText: "cukier, kakao. Może zawierać orzechy",
      name: "Czekolada",
    });
    assert.equal(mayContainNuts.allergens, undefined);
    assert.deepEqual(mayContainNuts.traces, ["tree-nuts"]);

    const eggSpread = inferFoodHealthMetadata({ name: "Pasta jajeczna" });
    assert.deepEqual(eggSpread.allergens, ["eggs"]);
  });

  it("Stage 3 re-check regressions: same-clause exclusions, trace sentence boundaries, lactic acid, composite staples, and DE traces", () => {
    // 1. Same-clause exclusions must not hide a second allergen
    const peanutsAndHazelnuts = classifyOffHealthMetadata({
      ingredientsText: "orzechy ziemne i orzechy laskowe",
      allergensTags: ["en:peanuts"],
    });
    assert.deepEqual(peanutsAndHazelnuts.allergens, ["peanuts", "tree-nuts"]);

    const peanutsAndAlmonds = classifyOffHealthMetadata({ ingredientsText: "peanuts and almonds" });
    assert.deepEqual(peanutsAndAlmonds.allergens, ["peanuts", "tree-nuts"]);

    const riceAndWheat = classifyOffHealthMetadata({ ingredientsText: "makaron ryżowy i mąka pszenna" });
    assert.deepEqual(riceAndWheat.allergens, ["gluten"]);

    const coconutAndWhey = classifyOffHealthMetadata({ ingredientsText: "mleko kokosowe i serwatka" });
    assert.deepEqual(coconutAndWhey.allergens, ["dairy", "lactose"]);

    // 2. Trace note ends at sentence/line boundary and preserves subsequent contains + FODMAP tags
    const traceThenIngredients = classifyOffHealthMetadata({
      ingredientsText: "May contain nuts. Ingredients: wheat flour, milk",
    });
    assert.deepEqual(traceThenIngredients.allergens, ["gluten", "dairy", "lactose"]);
    assert.deepEqual(traceThenIngredients.traces, ["tree-nuts"]);
    assert.ok(traceThenIngredients.dietaryTags?.includes("fodmap-wheat"));

    // 3. Lactic acid must not trigger dairy/lactose
    assert.equal(
      classifyOffHealthMetadata({ ingredientsText: "ogórki, woda, sól, kwas mlekowy" }).allergens,
      undefined,
    );
    assert.equal(classifyOffHealthMetadata({ ingredientsText: "produkt fermentacji mlekowej" }).allergens, undefined);
    assert.equal(classifyOffHealthMetadata({ ingredientsText: "Wasser, Salz, Milchsäure" }).allergens, undefined);

    // 4. Composite / NOVA 4 Polish staples stay name-inferred (unverified for unlisted allergens)
    for (const id of [
      "pl-paczek",
      "pl-zurek",
      "pl-rosol",
      "pl-czekolada-mleczna",
      "pl-szynka-wieprzowa",
      "pl-golabki",
    ]) {
      const food = POLISH_FOOD_STAPLES.find((f) => f.id === id);
      assert.ok(food, `Expected staple ${id}`);
      assert.equal(food.ingredientMetadataSource, "name-inferred", `${id} should be name-inferred`);
    }

    // 5. Free-from / coconut cream / Chipsy paczka / German trace notes
    assert.equal(inferFoodHealthMetadata({ name: "Lody bez mleka" }).allergens, undefined);
    assert.equal(inferFoodHealthMetadata({ name: "Dairy free yogurt" }).allergens, undefined);
    assert.equal(inferFoodHealthMetadata({ name: "Majonez bez jaj" }).allergens, undefined);
    assert.equal(inferFoodHealthMetadata({ name: "Soy free sauce" }).allergens, undefined);
    assert.equal(inferFoodHealthMetadata({ name: "Coconut cream" }).allergens, undefined);
    assert.equal(inferFoodHealthMetadata({ name: "Chipsy paczka" }).allergens, undefined);

    const germanNutsTrace = classifyOffHealthMetadata({ ingredientsText: "Zucker. Kann Spuren von Nüssen enthalten" });
    assert.equal(germanNutsTrace.allergens, undefined);
    assert.deepEqual(germanNutsTrace.traces, ["tree-nuts"]);

    const germanMilkTrace = classifyOffHealthMetadata({ ingredientsText: "Zucker. Spuren: Milch" });
    assert.equal(germanMilkTrace.allergens, undefined);
    assert.deepEqual(germanMilkTrace.traces, ["dairy", "lactose"]);
  });
});
