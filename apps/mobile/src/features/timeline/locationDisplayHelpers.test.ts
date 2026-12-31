import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FoodEntry, FoodEntryLocation } from "@diana/contracts";
import {
  areSameFoodEntryLocation,
  formatDistanceMeters,
  formatPlaceCategory,
  resolveHourLocationDisplay,
} from "./locationDisplayHelpers";

function makeEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: "e1",
    date: "2026-12-31",
    hour: 12,
    foodId: "food-1",
    name: "Margherita Pizza",
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 200,
    totalGrams: 200,
    kcal: 500,
    protein: 20,
    fat: 18,
    carbs: 60,
    loggedAt: "2026-12-31T12:00:00.000Z",
    ...overrides,
  };
}

const NAPOLI: FoodEntryLocation = {
  placeId: "place-napoli",
  name: "Pizzeria Napoli",
  address: "ul. Mokotowska 12, Warszawa",
  category: "restaurant",
  source: "google-places",
};

const STARBUCKS: FoodEntryLocation = {
  placeId: "place-starbucks",
  name: "Starbucks",
  address: "ul. Marszałkowska 1, Warszawa",
  category: "cafe",
  source: "google-places",
};

const HOME: FoodEntryLocation = {
  name: "Home",
  source: "manual",
};

describe("areSameFoodEntryLocation", () => {
  it("matches by placeId when both locations have placeId", () => {
    const renamed: FoodEntryLocation = {
      ...NAPOLI,
      name: "Pizzeria Napoli Express",
    };
    assert.equal(areSameFoodEntryLocation(NAPOLI, renamed), true);
    assert.equal(areSameFoodEntryLocation(NAPOLI, STARBUCKS), false);
  });

  it("falls back to case-insensitive trimmed name when either lacks placeId", () => {
    const homeLower: FoodEntryLocation = { name: "  home  ", source: "manual" };
    assert.equal(areSameFoodEntryLocation(HOME, homeLower), true);

    const napoliManual: FoodEntryLocation = { name: "pizzeria napoli", source: "manual" };
    assert.equal(areSameFoodEntryLocation(NAPOLI, napoliManual), true);

    const office: FoodEntryLocation = { name: "Office", source: "manual" };
    assert.equal(areSameFoodEntryLocation(HOME, office), false);
  });
});

describe("resolveHourLocationDisplay", () => {
  it("returns null header and false per-entry for empty list", () => {
    assert.deepEqual(resolveHourLocationDisplay([]), {
      headerLocation: null,
      showPerEntryLocation: false,
    });
  });

  it("returns null header and false per-entry when no entries have a location", () => {
    const entries = [makeEntry({ id: "e1" }), makeEntry({ id: "e2" })];
    assert.deepEqual(resolveHourLocationDisplay(entries), {
      headerLocation: null,
      showPerEntryLocation: false,
    });
  });

  it("hoists location to header for a single entry with a location", () => {
    const entries = [makeEntry({ id: "e1", location: NAPOLI })];
    assert.deepEqual(resolveHourLocationDisplay(entries), {
      headerLocation: NAPOLI,
      showPerEntryLocation: false,
    });
  });

  it("hoists location to header when all entries share the same placeId", () => {
    const entries = [
      makeEntry({ id: "e1", location: NAPOLI }),
      makeEntry({ id: "e2", location: { ...NAPOLI, name: "Napoli" } }),
    ];
    assert.deepEqual(resolveHourLocationDisplay(entries), {
      headerLocation: NAPOLI,
      showPerEntryLocation: false,
    });
  });

  it("hoists location to header when all entries share the same manual name (case-insensitive)", () => {
    const entries = [
      makeEntry({ id: "e1", location: HOME }),
      makeEntry({ id: "e2", location: { name: "  home ", source: "manual" } }),
    ];
    assert.deepEqual(resolveHourLocationDisplay(entries), {
      headerLocation: HOME,
      showPerEntryLocation: false,
    });
  });

  it("shows per-entry location when entries have different places", () => {
    const entries = [makeEntry({ id: "e1", location: NAPOLI }), makeEntry({ id: "e2", location: STARBUCKS })];
    assert.deepEqual(resolveHourLocationDisplay(entries), {
      headerLocation: null,
      showPerEntryLocation: true,
    });
  });

  it("shows per-entry location when only a subset of entries have a location", () => {
    const entries = [makeEntry({ id: "e1", location: NAPOLI }), makeEntry({ id: "e2" })];
    assert.deepEqual(resolveHourLocationDisplay(entries), {
      headerLocation: null,
      showPerEntryLocation: true,
    });
  });

  it("shows per-entry location when first entry has no location and second has one", () => {
    const entries = [makeEntry({ id: "e1" }), makeEntry({ id: "e2", location: HOME })];
    assert.deepEqual(resolveHourLocationDisplay(entries), {
      headerLocation: null,
      showPerEntryLocation: true,
    });
  });
});

describe("formatDistanceMeters", () => {
  it("returns null for undefined, negative, or non-finite values", () => {
    assert.equal(formatDistanceMeters(undefined), null);
    assert.equal(formatDistanceMeters(-1), null);
    assert.equal(formatDistanceMeters(Number.NaN), null);
    assert.equal(formatDistanceMeters(Number.POSITIVE_INFINITY), null);
  });

  it("formats distances under 1000m in rounded meters", () => {
    assert.equal(formatDistanceMeters(0), "0 m");
    assert.equal(formatDistanceMeters(12.4), "12 m");
    assert.equal(formatDistanceMeters(950), "950 m");
  });

  it("formats distances >= 1000m in kilometers", () => {
    assert.equal(formatDistanceMeters(999.6), "1.0 km");
    assert.equal(formatDistanceMeters(1000), "1.0 km");
    assert.equal(formatDistanceMeters(1234), "1.2 km");
    assert.equal(formatDistanceMeters(12400), "12 km");
  });
});

describe("formatPlaceCategory", () => {
  it("returns null for empty or undefined category", () => {
    assert.equal(formatPlaceCategory(undefined), null);
    assert.equal(formatPlaceCategory("   "), null);
  });

  it("humanizes snake_case Google Places categories", () => {
    assert.equal(formatPlaceCategory("grocery_store"), "Grocery store");
    assert.equal(formatPlaceCategory("cafe"), "Cafe");
  });
});
