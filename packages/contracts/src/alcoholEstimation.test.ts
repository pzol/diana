import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { estimateAlcoholPer100g } from "./alcoholEstimation";
import { POLISH_FOOD_STAPLES } from "./polishFoods";

describe("estimateAlcoholPer100g", () => {
  it("matches spec worked examples accurately", () => {
    // Defender IPA (Brooklyn Brewery, per 100g: 46 kcal, P 0.4, F 0.1, C 3.6) -> 4.2
    assert.equal(
      estimateAlcoholPer100g({
        name: "Defender IPA",
        brand: "Brooklyn Brewery",
        kcal: 46,
        protein: 0.4,
        fat: 0.1,
        carbs: 3.6,
      }),
      4.2,
    );

    // Negroni Cocktail (per 100g: 189 kcal, P 0, F 0, C 12) -> 20.1
    assert.equal(
      estimateAlcoholPer100g({
        name: "Negroni Cocktail",
        kcal: 189,
        protein: 0,
        fat: 0,
        carbs: 12,
      }),
      20.1,
    );

    // Beer (per 100g: 43.1 kcal, P 0.57, F 0, C 3.43) -> 3.9
    assert.equal(
      estimateAlcoholPer100g({
        name: "Beer",
        kcal: 43.1,
        protein: 0.57,
        fat: 0,
        carbs: 3.43,
      }),
      3.9,
    );

    // Łomża piwo bezalkoholowe -> 0
    assert.equal(
      estimateAlcoholPer100g({
        name: "Łomża piwo bezalkoholowe",
        brand: "Łomża",
        kcal: 24,
        protein: 0.3,
        fat: 0,
        carbs: 5.5,
      }),
      0,
    );
  });

  it("handles explicit non-alcoholic indicators across Polish and English labels", () => {
    const cases = [
      { name: "Piwo 0%", kcal: 24, protein: 0.3, fat: 0, carbs: 5.5 },
      { name: "Lech Free 0,0%", brand: "Lech", kcal: 22, protein: 0, fat: 0, carbs: 5.2 },
      { name: "Heineken 0.0%", brand: "Heineken", kcal: 21, protein: 0, fat: 0, carbs: 4.8 },
      { name: "Non-Alcoholic IPA", kcal: 26, protein: 0.2, fat: 0, carbs: 6 },
      { name: "Alcohol-Free Prosecco", kcal: 18, protein: 0, fat: 0, carbs: 4.5 },
      { name: "Tyskie Zero", brand: "Tyskie", kcal: 25, protein: 0.2, fat: 0, carbs: 5.8 },
      { name: "Piwo Free!", kcal: 20, protein: 0, fat: 0, carbs: 5 },
    ];
    for (const input of cases) {
      assert.equal(estimateAlcoholPer100g(input), 0, `Expected 0 for ${input.name}`);
    }
  });

  it("uses explicit ABV% from name or category and respects drink-class ceilings", () => {
    assert.equal(estimateAlcoholPer100g({ name: "Warka Radler 2%", kcal: 36, protein: 0, fat: 0, carbs: 6 }), 1.6);
    assert.equal(estimateAlcoholPer100g({ name: "Baltic Porter 9,5%", kcal: 85, protein: 0.5, fat: 0, carbs: 6 }), 7.5);
    assert.equal(
      estimateAlcoholPer100g({
        name: "Wino czerwone",
        category: "Wina 13%",
        kcal: 85,
        protein: 0.1,
        fat: 0,
        carbs: 2.5,
      }),
      10.3,
    );
    // High-proof spirit (>45% ABV) uses 65.0 ceiling instead of 36.0
    assert.equal(estimateAlcoholPer100g({ name: "Absynt 70%", kcal: 390, protein: 0, fat: 0, carbs: 0 }), 55.2);
    // Radler ceiling clamps absurd ABV
    assert.equal(estimateAlcoholPer100g({ name: "Warka Radler 10%", kcal: 80, protein: 0, fat: 0, carbs: 5 }), 2.8);
  });

  it("estimates alcohol across drink classes (rtd, cocktail, spirits, liqueur, wine, strong-beer, beer)", () => {
    // RTD spirit + mixer clamped to 8.0
    assert.equal(estimateAlcoholPer100g({ name: "Jack Daniel's & Cola", kcal: 70, protein: 0, fat: 0, carbs: 9 }), 4.9);
    assert.equal(
      estimateAlcoholPer100g({ name: "Garage Strawberry Margarita", kcal: 68, protein: 0, fat: 0, carbs: 8 }),
      5.1,
    );
    assert.equal(estimateAlcoholPer100g({ name: "Gin & Tonic", kcal: 140, protein: 0, fat: 0, carbs: 5 }), 8);

    // Liqueur (Sambuca)
    assert.equal(estimateAlcoholPer100g({ name: "Sambuca", kcal: 334, protein: 0, fat: 0, carbs: 30 }), 30.6);

    // Spirits (Vodka / Żubrówka)
    assert.equal(
      estimateAlcoholPer100g({ name: "Żubrówka Bison Grass", kcal: 220, protein: 0, fat: 0, carbs: 0 }),
      31.4,
    );

    // Wine
    assert.equal(estimateAlcoholPer100g({ name: "Prosecco Brut", kcal: 71, protein: 0.1, fat: 0, carbs: 2.5 }), 8.7);

    // Strong beer via brand + "strong"
    assert.equal(estimateAlcoholPer100g({ name: "Warka Strong", kcal: 59, protein: 0.5, fat: 0, carbs: 4.5 }), 5.6);

    // Beer with omitted macros (P=0, F=0, C=0) subtracts 14 kcal residual beer carbs
    assert.equal(estimateAlcoholPer100g({ name: "Heineken", kcal: 43, protein: 0, fat: 0, carbs: 0 }), 4.1);

    // Category-only fallback
    assert.equal(
      estimateAlcoholPer100g({
        name: "House Special Drink",
        category: "Alcoholic beverages",
        kcal: 78,
        protein: 0,
        fat: 0,
        carbs: 6,
      }),
      7.7,
    );
  });

  it("returns null when residual kcal is below 10", () => {
    assert.equal(estimateAlcoholPer100g({ name: "Heineken", kcal: 0, protein: 0, fat: 0, carbs: 0 }), null);
    assert.equal(estimateAlcoholPer100g({ name: "Warka Radler", kcal: 36, protein: 0, fat: 0, carbs: 8 }), null);
  });

  it("rejects non-alcoholic foods and false-positive trap names", () => {
    const traps = [
      { name: "Nestle Fitness Multipack", kcal: 370, protein: 8, fat: 2, carbs: 60 },
      { name: "Pipas Sunflower Seeds", kcal: 580, protein: 20, fat: 45, carbs: 10 },
      { name: "Apple Cider Vinegar", kcal: 21, protein: 0, fat: 0, carbs: 0.9 },
      { name: "Winerki wieprzowe", kcal: 260, protein: 14, fat: 20, carbs: 1 },
      { name: "Whiskas Cat Food", kcal: 90, protein: 8, fat: 4, carbs: 1 },
      { name: "Creatine Monohydrate", kcal: 50, protein: 0, fat: 0, carbs: 0 },
      { name: "Kreatyna 100%", kcal: 50, protein: 0, fat: 0, carbs: 0 },
      { name: "Żurawina suszona", kcal: 325, protein: 0.2, fat: 1, carbs: 70 },
      { name: "iPad Pro", kcal: 100, protein: 0, fat: 0, carbs: 0 },
      { name: "Alesto Almonds", kcal: 600, protein: 20, fat: 50, carbs: 5 },
      { name: "Ginger Ale", kcal: 34, protein: 0, fat: 0, carbs: 8.5 },
      { name: "Ginger Ale Zero", kcal: 0, protein: 0, fat: 0, carbs: 0 },
      { name: "Chleb pszeniczny", kcal: 250, protein: 8, fat: 1, carbs: 45 },
      { name: "Zupa krupnik", kcal: 55, protein: 2, fat: 2, carbs: 6 },
      { name: "Czekolada z rumem", kcal: 520, protein: 5, fat: 30, carbs: 45 },
      { name: "Sos BBQ z bourbonem", kcal: 180, protein: 1, fat: 0, carbs: 35 },
      { name: "Herbata malinowa", kcal: 40, protein: 0, fat: 0, carbs: 2 },
      { name: "Rumianek ekspresowy", kcal: 40, protein: 0, fat: 0, carbs: 0 },
      { name: "Sport Drink", kcal: 50, protein: 0, fat: 0, carbs: 6 },
      { name: "Hummus klasyczny", brand: "Perla", kcal: 245, protein: 7.5, fat: 18, carbs: 11 },
      { name: "Vodka Schokolade", kcal: 416, protein: 4, fat: 24, carbs: 42 },
      { name: "Whisky Sweets", kcal: 390, protein: 2, fat: 12, carbs: 66 },
      { name: "Potato Flakes", kcal: 350, protein: 7, fat: 1, carbs: 74 },
      { name: "Koktajl bananowy", kcal: 95, protein: 2.5, fat: 1.5, carbs: 16 },
      { name: "Krupnik", kcal: 62, protein: 2, fat: 2, carbs: 7 },
      { name: "Lech Yogurt", kcal: 88, protein: 3.8, fat: 2.5, carbs: 10 },
      { name: "Red Wine Risotto", kcal: 160, protein: 4, fat: 5, carbs: 22 },
    ];

    for (const input of traps) {
      assert.equal(estimateAlcoholPer100g(input), null, `Expected null for trap "${input.name}"`);
    }
  });

  it("does not misread trailing 0% in X,0% or X.0% ABV labels as alcohol-free", () => {
    assert.equal(estimateAlcoholPer100g({ name: "Piwo jasne 5,0%", kcal: 43, protein: 0.5, fat: 0, carbs: 3.6 }), 3.9);
    assert.equal(estimateAlcoholPer100g({ name: "Wino 12.0%", kcal: 82, protein: 0.1, fat: 0, carbs: 2.6 }), 9.5);
    assert.equal(estimateAlcoholPer100g({ name: "Vodka 40.0%", kcal: 231, protein: 0, fat: 0, carbs: 0 }), 31.6);
    assert.equal(estimateAlcoholPer100g({ name: "IPA 6.0% vol", kcal: 52, protein: 0.5, fat: 0, carbs: 4.0 }), 4.7);
  });

  it("ignores unrelated non-ABV percentages like juice or reduced sugar", () => {
    assert.equal(estimateAlcoholPer100g({ name: "Sangria 10% soku", kcal: 70, protein: 0, fat: 0, carbs: 8 }), 5.4);
    assert.equal(
      estimateAlcoholPer100g({ name: "Cider 30% mniej cukru", kcal: 38, protein: 0, fat: 0, carbs: 3.0 }),
      3.7,
    );
  });

  it("does not treat Zero Sugar / Coke Zero spirit RTDs or 0% sugar labels as alcohol-free", () => {
    assert.equal(
      estimateAlcoholPer100g({
        name: "Jack Daniel's & Coca-Cola Zero Sugar",
        kcal: 40,
        protein: 0,
        fat: 0,
        carbs: 0,
      }),
      5.7,
    );
    assert.equal(
      estimateAlcoholPer100g({
        name: "Vodka & Coke Zero",
        kcal: 42,
        protein: 0,
        fat: 0,
        carbs: 0,
      }),
      6,
    );
    assert.equal(
      estimateAlcoholPer100g({
        name: "Piwo 4,5% 0% cukru",
        kcal: 38,
        protein: 0.4,
        fat: 0,
        carbs: 2.5,
      }),
      3.6,
    );
    assert.equal(
      estimateAlcoholPer100g({
        name: "Wódka 40%, 0% cukru",
        kcal: 231,
        protein: 0,
        fat: 0,
        carbs: 0,
      }),
      31.6,
    );
    assert.equal(
      estimateAlcoholPer100g({
        name: "Hard Seltzer 0% sugar 4.5%",
        kcal: 29,
        protein: 0,
        fat: 0,
        carbs: 0.8,
      }),
      3.6,
    );
    assert.equal(
      estimateAlcoholPer100g({
        name: "Piwo 0,00%",
        kcal: 24,
        protein: 0.3,
        fat: 0,
        carbs: 5.5,
      }),
      0,
    );
    assert.equal(
      estimateAlcoholPer100g({
        name: "Virgin Mojito",
        kcal: 35,
        protein: 0,
        fat: 0,
        carbs: 5,
      }),
      0,
    );
  });

  it("recognizes real drinks with flavor words and aligns beer/brand classification", () => {
    assert.equal(estimateAlcoholPer100g({ name: "Kasztelan", kcal: 43, protein: 0.5, fat: 0, carbs: 3.5 }), 3.9);
    assert.equal(
      estimateAlcoholPer100g({ name: "Espresso Martini", kcal: 155, protein: 0.2, fat: 0, carbs: 10 }),
      16.3,
    );
    assert.equal(estimateAlcoholPer100g({ name: "Long Island Iced Tea", kcal: 130, protein: 0, fat: 0, carbs: 8 }), 14);
    assert.equal(estimateAlcoholPer100g({ name: "Chocolate Stout", kcal: 56, protein: 0.5, fat: 0, carbs: 4.5 }), 5.1);
    assert.equal(estimateAlcoholPer100g({ name: "Cranberry Vodka", kcal: 95, protein: 0, fat: 0, carbs: 8 }), 9);
    assert.equal(
      estimateAlcoholPer100g({ name: "Kahlua Coffee Liqueur", kcal: 270, protein: 0, fat: 0, carbs: 40 }),
      15.7,
    );
    assert.equal(
      estimateAlcoholPer100g({
        name: "Desperados Original Tequila",
        brand: "Desperados",
        kcal: 59,
        protein: 0,
        fat: 0,
        carbs: 0,
      }),
      5.5,
    );
    assert.equal(
      estimateAlcoholPer100g({
        name: "Kozel cerny",
        brand: "Kompania Piwowarska",
        kcal: 36,
        protein: 0,
        fat: 0.1,
        carbs: 0,
      }),
      3,
    );
    assert.equal(estimateAlcoholPer100g({ name: "Franziskaner", kcal: 45, protein: 0.5, fat: 0, carbs: 3.5 }), 4.1);
    assert.equal(
      estimateAlcoholPer100g({ name: "Zatecky Svetly Lezak", kcal: 42, protein: 0.7, fat: 0, carbs: 2.8 }),
      4,
    );
    assert.equal(
      estimateAlcoholPer100g({ name: "Grimbergen Blanche", kcal: 47, protein: 0.5, fat: 0, carbs: 3.8 }),
      4.3,
    );
  });

  it("verifies all alcoholic beverages in POLISH_FOOD_STAPLES already have alcohol set", () => {
    const missing = POLISH_FOOD_STAPLES.filter((item) => {
      if (item.per100g.alcohol !== undefined) return false;
      const estimated = estimateAlcoholPer100g({
        name: item.name,
        brand: item.brand,
        category: item.category,
        kcal: item.per100g.kcal,
        protein: item.per100g.protein,
        fat: item.per100g.fat,
        carbs: item.per100g.carbs,
      });
      return estimated !== null;
    });
    assert.deepEqual(
      missing.map((m) => m.id),
      [],
    );
  });
});
