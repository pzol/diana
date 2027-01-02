import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FoodEntry, MealMedalAward } from "@diana/contracts";
import { medalColors } from "../../ui/tokens";
import {
  buildShareableEntriesForAward,
  findMealMedalAwardForSlot,
  formatCompactXp,
  formatTierLabel,
  formatXpLabel,
  getMedalTierPalette,
} from "./medalDisplayHelpers";

function makeAward(overrides: Partial<MealMedalAward> = {}): MealMedalAward {
  return {
    id: "medal:2027-01-02:13:protein-anchor",
    medalId: "protein-anchor",
    seasonKey: "2027-Q1",
    date: "2027-01-02",
    hour: 13,
    slotKey: "2027-01-02:13",
    rarity: "common",
    tier: "silver",
    previousTier: "bronze",
    seasonCount: 3,
    lifetimeCount: 3,
    prestigeStars: 0,
    isNewSeasonDiscovery: false,
    xpAwarded: 80,
    xpBreakdown: [{ reason: "medal-common", label: "Meal medal", xp: 10 }],
    mealKcal: 685,
    mealLabel: "Lunch",
    reasonDetail: "46g protein at 13:00",
    awardedAt: "2027-01-02T13:05:00.000Z",
    seenAt: null,
    ...overrides,
  };
}

function makeEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: "e-1",
    date: "2027-01-02",
    hour: 13,
    status: "eaten",
    foodId: "chicken",
    name: "Chicken Breast",
    source: "polish-staples",
    servingId: "100g",
    servingLabel: "100 g",
    servingGrams: 100,
    amount: 2,
    totalGrams: 200,
    kcal: 330,
    protein: 62,
    fat: 7,
    carbs: 0,
    loggedAt: "2027-01-02T13:00:00.000Z",
    ...overrides,
  };
}

describe("getMedalTierPalette", () => {
  it("returns distinct metallic palettes for each tier with patina accent", () => {
    const bronze = getMedalTierPalette("bronze", "frost");
    const silver = getMedalTierPalette("silver", "verdant");
    const gold = getMedalTierPalette("gold", "solar");
    const prismatic = getMedalTierPalette("prismatic", "ember");

    assert.notEqual(bronze.fillMid, silver.fillMid);
    assert.notEqual(silver.fillMid, gold.fillMid);
    assert.notEqual(gold.fillMid, prismatic.fillMid);

    assert.equal(bronze.patinaAccent, medalColors.patinaAccents.frost);
    assert.equal(silver.patinaAccent, medalColors.patinaAccents.verdant);
    assert.equal(gold.patinaAccent, medalColors.patinaAccents.solar);
    assert.equal(prismatic.patinaAccent, medalColors.patinaAccents.ember);
  });

  it("returns locked silhouette palette when locked or tier is null", () => {
    const locked = getMedalTierPalette("gold", "solar", true);
    const nullTier = getMedalTierPalette(null, "frost", false);
    assert.equal(locked.fillMid, medalColors.locked.fillMid);
    assert.equal(nullTier.fillMid, medalColors.locked.fillMid);
  });
});

describe("XP & tier formatters", () => {
  it("formats signed and unsigned XP labels with thousands separators", () => {
    assert.equal(formatXpLabel(80, { signed: true }), "+80 XP");
    assert.equal(formatXpLabel(13530), "13,530 XP");
    assert.equal(formatXpLabel(-10), "0 XP");
    assert.equal(formatCompactXp(13530), "13.5k XP");
    assert.equal(formatCompactXp(420), "420 XP");
  });

  it("formats tier labels cleanly", () => {
    assert.equal(formatTierLabel("bronze"), "Bronze");
    assert.equal(formatTierLabel("silver"), "Silver");
    assert.equal(formatTierLabel("gold"), "Gold");
    assert.equal(formatTierLabel("prismatic"), "Prismatic Foil");
  });
});

describe("findMealMedalAwardForSlot", () => {
  it("matches exact hour slot and AI meal group slot", () => {
    const hourAward = makeAward();
    const aiAward = makeAward({
      id: "medal:ai:grp-1:photo-chef",
      medalId: "photo-chef",
      slotKey: "ai:grp-1",
      awardedAt: "2027-01-02T13:10:00.000Z",
    });

    assert.equal(findMealMedalAwardForSlot([hourAward, aiAward], "2027-01-02", 13, "grp-1")?.id, aiAward.id);
    assert.equal(findMealMedalAwardForSlot([hourAward, aiAward], "2027-01-02", 13)?.id, hourAward.id);
    assert.equal(findMealMedalAwardForSlot([aiAward], "2027-01-02", 13)?.id, aiAward.id);
    assert.equal(findMealMedalAwardForSlot([hourAward], "2027-01-02", 18), null);
  });
});

describe("buildShareableEntriesForAward", () => {
  it("returns only eaten entries for the award's date & hour", () => {
    const entries = [
      makeEntry({ id: "e1", hour: 13, status: "eaten" }),
      makeEntry({ id: "e2", hour: 13, status: "planned" }),
      makeEntry({ id: "e3", hour: 18, status: "eaten" }),
      makeEntry({ id: "e4", date: "2027-01-01", hour: 13, status: "eaten" }),
    ];

    const result = buildShareableEntriesForAward(entries, makeAward());
    assert.deepEqual(
      result.map((e) => e.id),
      ["e1"],
    );
  });

  it("scopes to matching mealId/photoId when award slotKey is an AI meal group", () => {
    const entries = [
      makeEntry({ id: "e1", hour: 13, mealId: "grp-1" }),
      makeEntry({ id: "e2", hour: 13, mealId: "grp-2" }),
    ];
    const aiAward = makeAward({ slotKey: "ai:grp-1" });
    const result = buildShareableEntriesForAward(entries, aiAward);
    assert.deepEqual(
      result.map((e) => e.id),
      ["e1"],
    );
  });
});
