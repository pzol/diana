import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { API_VERSION_UNSUPPORTED_MESSAGE, type FoodEntry, type FoodEntryLocation } from "@diana/contracts";
import {
  captureAndAttachFoodLocation,
  findReusableMealLocation,
  shouldCaptureLocationForEntries,
} from "./foodLocationCapture";

function makeEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: overrides.id ?? "entry-1",
    date: overrides.date ?? "2026-12-31",
    hour: overrides.hour ?? 13,
    foodId: "food-1",
    name: "Pizza Margherita",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 300,
    totalGrams: 300,
    kcal: 720,
    protein: 28,
    fat: 24,
    carbs: 96,
    loggedAt: overrides.loggedAt ?? "2026-12-31T13:10:00.000Z",
    ...overrides,
  };
}

const NAPOLI_LOCATION: FoodEntryLocation = {
  placeId: "place-napoli",
  name: "Pizzeria Napoli",
  address: "ul. Marszałkowska 10",
  category: "restaurant",
  lat: 52.2297,
  lng: 21.0122,
  source: "google-places",
  resolvedAt: "2026-12-31T13:05:00.000Z",
};

describe("shouldCaptureLocationForEntries", () => {
  it("returns empty array when logFoodLocation is disabled", () => {
    const ids = shouldCaptureLocationForEntries({
      logFoodLocation: false,
      entries: [makeEntry()],
      todayDateKey: "2026-12-31",
    });
    assert.deepEqual(ids, []);
  });

  it("includes only today's eaten entries without an existing location", () => {
    const ids = shouldCaptureLocationForEntries({
      logFoodLocation: true,
      todayDateKey: "2026-12-31",
      entries: [
        makeEntry({ id: "ok-default-status", date: "2026-12-31" }),
        makeEntry({ id: "ok-explicit-eaten", date: "2026-12-31", status: "eaten" }),
        makeEntry({ id: "skip-planned", date: "2026-12-31", status: "planned" }),
        makeEntry({ id: "skip-yesterday", date: "2026-12-30", status: "eaten" }),
        makeEntry({ id: "skip-tomorrow", date: "2027-01-01", status: "eaten" }),
        makeEntry({ id: "skip-has-location", date: "2026-12-31", location: NAPOLI_LOCATION }),
      ],
    });
    assert.deepEqual(ids, ["ok-default-status", "ok-explicit-eaten"]);
  });
});

describe("findReusableMealLocation", () => {
  const nowMs = Date.parse("2026-12-31T13:15:00.000Z");

  it("reuses the most recent resolved location from the same date and hour within 20 minutes", () => {
    const olderLoc: FoodEntryLocation = { ...NAPOLI_LOCATION, name: "Older Cafe" };
    const newerLoc: FoodEntryLocation = { ...NAPOLI_LOCATION, name: "Pizzeria Napoli" };

    const found = findReusableMealLocation(
      [
        makeEntry({ id: "e1", date: "2026-12-31", hour: 13, loggedAt: "2026-12-31T13:00:00.000Z", location: olderLoc }),
        makeEntry({ id: "e2", date: "2026-12-31", hour: 13, loggedAt: "2026-12-31T13:10:00.000Z", location: newerLoc }),
      ],
      "2026-12-31",
      13,
      nowMs,
    );
    assert.deepEqual(found, newerLoc);
  });

  it("ignores entries older than 20 minutes, different hour/date, or planned entries", () => {
    const found = findReusableMealLocation(
      [
        makeEntry({
          id: "stale",
          date: "2026-12-31",
          hour: 13,
          loggedAt: "2026-12-31T12:50:00.000Z",
          location: NAPOLI_LOCATION,
        }),
        makeEntry({
          id: "diff-hour",
          date: "2026-12-31",
          hour: 12,
          loggedAt: "2026-12-31T13:12:00.000Z",
          location: NAPOLI_LOCATION,
        }),
        makeEntry({
          id: "diff-date",
          date: "2026-12-30",
          hour: 13,
          loggedAt: "2026-12-31T13:12:00.000Z",
          location: NAPOLI_LOCATION,
        }),
        makeEntry({
          id: "planned",
          date: "2026-12-31",
          hour: 13,
          status: "planned",
          loggedAt: "2026-12-31T13:12:00.000Z",
          location: NAPOLI_LOCATION,
        }),
      ],
      "2026-12-31",
      13,
      nowMs,
    );
    assert.equal(found, null);
  });
});

describe("captureAndAttachFoodLocation", () => {
  const fixedNowMs = Date.parse("2026-12-31T13:15:00.000Z");

  it("reuses recent meal location without touching GPS or Places API", async () => {
    let gpsChecked = false;
    let placesCalled = false;
    const attached: { ids: string[]; location: FoodEntryLocation }[] = [];

    const result = await captureAndAttachFoodLocation({
      entries: [makeEntry({ id: "new-1", date: "2026-12-31", hour: 13 })],
      todayDateKey: "2026-12-31",
      existingEntries: [
        makeEntry({
          id: "prev-1",
          date: "2026-12-31",
          hour: 13,
          loggedAt: "2026-12-31T13:05:00.000Z",
          location: NAPOLI_LOCATION,
        }),
      ],
      logFoodLocation: true,
      onAttach: (ids, location) => attached.push({ ids, location }),
      deps: {
        nowMs: () => fixedNowMs,
        getForegroundPermissions: async () => {
          gpsChecked = true;
          return { granted: true };
        },
        lookupNearby: async () => {
          placesCalled = true;
          return { ok: true, data: { ok: true, status: "ok", bestMatch: null, candidates: [] } };
        },
      },
    });

    assert.equal(gpsChecked, false);
    assert.equal(placesCalled, false);
    assert.deepEqual(result, NAPOLI_LOCATION);
    assert.deepEqual(attached, [{ ids: ["new-1"], location: NAPOLI_LOCATION }]);
  });

  it("uses fresh last-known position and attaches bestMatch from Places API", async () => {
    let currentPosCalled = false;
    const attached: { ids: string[]; location: FoodEntryLocation }[] = [];

    const result = await captureAndAttachFoodLocation({
      entries: [
        makeEntry({ id: "new-1", date: "2026-12-31", hour: 13 }),
        makeEntry({ id: "new-2", date: "2026-12-31", hour: 13 }),
      ],
      todayDateKey: "2026-12-31",
      existingEntries: [],
      logFoodLocation: true,
      onAttach: (ids, location) => attached.push({ ids, location }),
      deps: {
        nowMs: () => fixedNowMs,
        getForegroundPermissions: async () => ({ granted: true }),
        getLastKnownPosition: async () => ({ lat: 52.2297, lng: 21.0122, timestamp: fixedNowMs - 30_000 }),
        getCurrentPosition: async () => {
          currentPosCalled = true;
          return null;
        },
        lookupNearby: async (req) => {
          assert.deepEqual(req, { lat: 52.2297, lng: 21.0122 });
          return {
            ok: true,
            data: {
              ok: true,
              status: "ok",
              bestMatch: {
                placeId: "place-napoli",
                name: "Pizzeria Napoli",
                address: "ul. Marszałkowska 10",
                category: "restaurant",
                lat: 52.2297,
                lng: 21.0122,
              },
              candidates: [],
            },
          };
        },
      },
    });

    assert.equal(currentPosCalled, false);
    assert.equal(result?.name, "Pizzeria Napoli");
    assert.equal(result?.source, "google-places");
    assert.equal(attached.length, 1);
    assert.deepEqual(attached[0]?.ids, ["new-1", "new-2"]);
    assert.equal(attached[0]?.location.placeId, "place-napoli");
  });

  it("falls back to getCurrentPosition when last-known position is stale", async () => {
    let currentPosCalled = false;
    const attached: { ids: string[]; location: FoodEntryLocation }[] = [];

    await captureAndAttachFoodLocation({
      entries: [makeEntry({ id: "new-1", date: "2026-12-31", hour: 13 })],
      todayDateKey: "2026-12-31",
      existingEntries: [],
      logFoodLocation: true,
      onAttach: (ids, location) => attached.push({ ids, location }),
      deps: {
        nowMs: () => fixedNowMs,
        getForegroundPermissions: async () => ({ granted: true }),
        getLastKnownPosition: async () => ({ lat: 50.0, lng: 20.0, timestamp: fixedNowMs - 5 * 60_000 }),
        getCurrentPosition: async () => {
          currentPosCalled = true;
          return { lat: 52.23, lng: 21.01 };
        },
        lookupNearby: async (req) => {
          assert.deepEqual(req, { lat: 52.23, lng: 21.01 });
          return {
            ok: true,
            data: {
              ok: true,
              status: "ok",
              bestMatch: { placeId: "p-2", name: "Cafe Nero" },
              candidates: [],
            },
          };
        },
      },
    });

    assert.equal(currentPosCalled, true);
    assert.equal(attached[0]?.location.name, "Cafe Nero");
  });

  it("silently no-ops when permission is denied, offline, or server is older (api_version_unsupported)", async () => {
    const attached: unknown[] = [];

    const noPerm = await captureAndAttachFoodLocation({
      entries: [makeEntry()],
      todayDateKey: "2026-12-31",
      existingEntries: [],
      logFoodLocation: true,
      onAttach: () => attached.push("attached"),
      deps: {
        nowMs: () => fixedNowMs,
        getForegroundPermissions: async () => ({ granted: false }),
      },
    });
    assert.equal(noPerm, null);

    const unsupported = await captureAndAttachFoodLocation({
      entries: [makeEntry()],
      todayDateKey: "2026-12-31",
      existingEntries: [],
      logFoodLocation: true,
      onAttach: () => attached.push("attached"),
      deps: {
        nowMs: () => fixedNowMs,
        getForegroundPermissions: async () => ({ granted: true }),
        getLastKnownPosition: async () => ({ lat: 52.23, lng: 21.01, timestamp: fixedNowMs }),
        lookupNearby: async () => ({
          ok: false,
          code: "api_version_unsupported",
          message: API_VERSION_UNSUPPORTED_MESSAGE,
        }),
      },
    });
    assert.equal(unsupported, null);

    const thrown = await captureAndAttachFoodLocation({
      entries: [makeEntry()],
      todayDateKey: "2026-12-31",
      existingEntries: [],
      logFoodLocation: true,
      onAttach: () => attached.push("attached"),
      deps: {
        nowMs: () => fixedNowMs,
        getForegroundPermissions: async () => {
          throw new Error("OS error");
        },
      },
    });
    assert.equal(thrown, null);
    assert.equal(attached.length, 0);
  });
});
