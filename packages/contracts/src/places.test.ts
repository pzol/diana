import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  DEFAULT_LOG_FOOD_LOCATION,
  FoodEntryLocationSchema,
  FoodEntryLocationSourceSchema,
  FoodEntrySchema,
} from "./schemas";
import {
  NearbyPlacesRequestSchema,
  NearbyPlacesResponseSchema,
  PlaceCandidateSchema,
  PlacesLookupStatusSchema,
  SearchPlacesRequestSchema,
  SearchPlacesResponseSchema,
  createManualFoodEntryLocation,
  placeCandidateToFoodEntryLocation,
} from "./places";

const BASE_FOOD_ENTRY = {
  id: "entry-1",
  date: "2026-12-31",
  hour: 13,
  foodId: "food-1",
  name: "Margherita Pizza",
  source: "custom" as const,
  servingId: "serving-1",
  servingLabel: "1 slice",
  servingGrams: 120,
  amount: 2,
  totalGrams: 240,
  kcal: 620,
  protein: 26,
  fat: 22,
  carbs: 78,
  loggedAt: "2026-12-31T13:15:00.000Z",
};

describe("FoodEntryLocation & FoodEntrySchema backwards compatibility", () => {
  test("DEFAULT_LOG_FOOD_LOCATION defaults to false", () => {
    assert.equal(DEFAULT_LOG_FOOD_LOCATION, false);
  });

  test("FoodEntryLocationSourceSchema accepts supported sources only", () => {
    assert.equal(FoodEntryLocationSourceSchema.parse("google-places"), "google-places");
    assert.equal(FoodEntryLocationSourceSchema.parse("manual"), "manual");
    assert.equal(FoodEntryLocationSourceSchema.parse("reverse-geocode"), "reverse-geocode");
    assert.equal(FoodEntryLocationSourceSchema.safeParse("gps").success, false);
  });

  test("FoodEntrySchema remains backwards compatible with legacy entries without location", () => {
    const parsed = FoodEntrySchema.parse(BASE_FOOD_ENTRY);
    assert.equal(parsed.location, undefined);
  });

  test("FoodEntrySchema accepts entries with a valid location", () => {
    const parsed = FoodEntrySchema.parse({
      ...BASE_FOOD_ENTRY,
      location: {
        placeId: "ChIJ123",
        name: "  Pizzeria Napoli  ",
        address: "  ul. Marszałkowska 1, Warszawa ",
        category: "restaurant",
        lat: 52.2297,
        lng: 21.0122,
        source: "google-places",
        resolvedAt: "2026-12-31T13:15:05.000Z",
      },
    });
    assert.deepEqual(parsed.location, {
      placeId: "ChIJ123",
      name: "Pizzeria Napoli",
      address: "ul. Marszałkowska 1, Warszawa",
      category: "restaurant",
      lat: 52.2297,
      lng: 21.0122,
      source: "google-places",
      resolvedAt: "2026-12-31T13:15:05.000Z",
    });
  });

  test("FoodEntryLocationSchema rejects empty names and out-of-range or non-finite coordinates", () => {
    assert.equal(FoodEntryLocationSchema.safeParse({ name: "   ", source: "manual" }).success, false);
    assert.equal(
      FoodEntryLocationSchema.safeParse({ name: "Cafe", lat: 91, lng: 21, source: "google-places" }).success,
      false,
    );
    assert.equal(
      FoodEntryLocationSchema.safeParse({ name: "Cafe", lat: -91, lng: 21, source: "google-places" }).success,
      false,
    );
    assert.equal(
      FoodEntryLocationSchema.safeParse({ name: "Cafe", lat: 52, lng: 181, source: "google-places" }).success,
      false,
    );
    assert.equal(
      FoodEntryLocationSchema.safeParse({ name: "Cafe", lat: Number.NaN, lng: 21, source: "google-places" }).success,
      false,
    );
    assert.equal(
      FoodEntryLocationSchema.safeParse({ name: "Cafe", lat: 52, lng: Number.POSITIVE_INFINITY, source: "manual" })
        .success,
      false,
    );
  });

  test("FoodEntrySchema tolerates an invalid or future-version location without dropping the entry", () => {
    const parsed = FoodEntrySchema.parse({
      ...BASE_FOOD_ENTRY,
      location: {
        name: "Future Place",
        source: "apple-maps",
      },
    });
    assert.equal(parsed.id, BASE_FOOD_ENTRY.id);
    assert.equal(parsed.location, undefined);
  });
});

describe("Places API schemas", () => {
  test("PlacesLookupStatusSchema validates allowed statuses", () => {
    assert.equal(PlacesLookupStatusSchema.parse("ok"), "ok");
    assert.equal(PlacesLookupStatusSchema.parse("unavailable"), "unavailable");
    assert.equal(PlacesLookupStatusSchema.parse("degraded"), "degraded");
    assert.equal(PlacesLookupStatusSchema.safeParse("error").success, false);
  });

  test("PlaceCandidateSchema validates and trims candidate fields", () => {
    const parsed = PlaceCandidateSchema.parse({
      placeId: "ChIJabc",
      name: "  Starbucks  ",
      address: "  Nowy Świat 5 ",
      category: " cafe ",
      lat: 52.23,
      lng: 21.02,
      distanceMeters: 42,
    });
    assert.deepEqual(parsed, {
      placeId: "ChIJabc",
      name: "Starbucks",
      address: "Nowy Świat 5",
      category: "cafe",
      lat: 52.23,
      lng: 21.02,
      distanceMeters: 42,
    });

    assert.equal(PlaceCandidateSchema.safeParse({ placeId: "", name: "Starbucks" }).success, false);
    assert.equal(PlaceCandidateSchema.safeParse({ placeId: "ChIJabc", name: "  " }).success, false);
    assert.equal(
      PlaceCandidateSchema.safeParse({ placeId: "ChIJabc", name: "Starbucks", distanceMeters: -1 }).success,
      false,
    );
    assert.equal(
      PlaceCandidateSchema.safeParse({ placeId: "ChIJabc", name: "Starbucks", distanceMeters: 100_001 }).success,
      false,
    );
  });

  test("NearbyPlacesRequestSchema and NearbyPlacesResponseSchema validate payloads", () => {
    const req = NearbyPlacesRequestSchema.parse({
      lat: 52.2297,
      lng: 21.0122,
      languageCode: " pl ",
    });
    assert.deepEqual(req, { lat: 52.2297, lng: 21.0122, languageCode: "pl" });

    assert.equal(NearbyPlacesRequestSchema.safeParse({ lat: 95, lng: 21 }).success, false);
    assert.equal(NearbyPlacesRequestSchema.safeParse({ lat: 52, lng: -181 }).success, false);
    assert.equal(NearbyPlacesRequestSchema.safeParse({ lat: 52, lng: 21, languageCode: "p" }).success, false);

    const candidate = { placeId: "p1", name: "Bistro" };
    const res = NearbyPlacesResponseSchema.parse({
      ok: true,
      status: "ok",
      bestMatch: candidate,
      candidates: [candidate],
    });
    assert.equal(res.bestMatch?.name, "Bistro");
    assert.equal(res.candidates.length, 1);

    const degraded = NearbyPlacesResponseSchema.parse({
      ok: true,
      status: "unavailable",
      bestMatch: null,
      candidates: [],
    });
    assert.equal(degraded.bestMatch, null);

    const tooMany = Array.from({ length: 11 }, (_, i) => ({ placeId: `p${i}`, name: `Place ${i}` }));
    assert.equal(
      NearbyPlacesResponseSchema.safeParse({
        ok: true,
        status: "ok",
        bestMatch: null,
        candidates: tooMany,
      }).success,
      false,
    );
  });

  test("SearchPlacesRequestSchema and SearchPlacesResponseSchema validate payloads", () => {
    const req = SearchPlacesRequestSchema.parse({
      query: "  ramen  ",
      lat: 52.23,
      lng: 21.01,
      languageCode: "en-US",
    });
    assert.deepEqual(req, { query: "ramen", lat: 52.23, lng: 21.01, languageCode: "en-US" });

    assert.equal(SearchPlacesRequestSchema.safeParse({ query: "   " }).success, false);
    assert.equal(SearchPlacesRequestSchema.safeParse({ query: "a".repeat(121) }).success, false);
    assert.equal(SearchPlacesRequestSchema.safeParse({ query: "ramen", lat: 100 }).success, false);

    const res = SearchPlacesResponseSchema.parse({
      ok: true,
      status: "ok",
      candidates: [{ placeId: "p1", name: "Vegan Ramen Shop" }],
    });
    assert.equal(res.candidates[0]?.name, "Vegan Ramen Shop");
  });
});

describe("Places helper functions", () => {
  test("placeCandidateToFoodEntryLocation maps candidate fields and sets source to google-places", () => {
    const location = placeCandidateToFoodEntryLocation(
      {
        placeId: "ChIJxyz",
        name: "  Bakery  ",
        address: "ul. Mokotowska 12",
        category: "bakery",
        lat: 52.222,
        lng: 21.021,
        distanceMeters: 18,
      },
      "2026-12-31T08:30:00.000Z",
    );

    assert.deepEqual(location, {
      placeId: "ChIJxyz",
      name: "Bakery",
      address: "ul. Mokotowska 12",
      category: "bakery",
      lat: 52.222,
      lng: 21.021,
      source: "google-places",
      resolvedAt: "2026-12-31T08:30:00.000Z",
    });
  });

  test("placeCandidateToFoodEntryLocation omits undefined optional fields", () => {
    const location = placeCandidateToFoodEntryLocation(
      {
        placeId: "ChIJminimal",
        name: "Minimal Cafe",
      },
      "2026-12-31T09:00:00.000Z",
    );

    assert.deepEqual(location, {
      placeId: "ChIJminimal",
      name: "Minimal Cafe",
      source: "google-places",
      resolvedAt: "2026-12-31T09:00:00.000Z",
    });
    assert.equal("address" in location, false);
    assert.equal("lat" in location, false);
  });

  test("createManualFoodEntryLocation trims name and handles optional resolvedAt", () => {
    assert.deepEqual(createManualFoodEntryLocation("  Home  "), {
      name: "Home",
      source: "manual",
    });
    assert.deepEqual(createManualFoodEntryLocation("Office", "2026-12-31T12:00:00.000Z"), {
      name: "Office",
      source: "manual",
      resolvedAt: "2026-12-31T12:00:00.000Z",
    });
    assert.throws(() => createManualFoodEntryLocation("   "));
  });
});
