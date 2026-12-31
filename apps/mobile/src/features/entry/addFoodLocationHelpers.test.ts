import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FoodEntryLocation } from "@diana/contracts";
import {
  formatAddFoodLocationSubtitle,
  resolveInitialAddFoodLocationToggle,
  shouldRunAddFoodLocationLookup,
} from "./addFoodLocationHelpers";

const COSTA: FoodEntryLocation = {
  placeId: "place-costa",
  name: "Costa Coffee",
  address: "ul. Marszałkowska 1, Warszawa",
  source: "google-places",
};

describe("resolveInitialAddFoodLocationToggle", () => {
  it("returns true only when logFoodLocation is enabled and targetDate matches today", () => {
    assert.equal(
      resolveInitialAddFoodLocationToggle({
        logFoodLocation: true,
        targetDate: "2026-12-31",
        todayDateKey: "2026-12-31",
      }),
      true,
    );
  });

  it("returns false when logFoodLocation is disabled", () => {
    assert.equal(
      resolveInitialAddFoodLocationToggle({
        logFoodLocation: false,
        targetDate: "2026-12-31",
        todayDateKey: "2026-12-31",
      }),
      false,
    );
  });

  it("returns false for past or future dates even when logFoodLocation is enabled", () => {
    assert.equal(
      resolveInitialAddFoodLocationToggle({
        logFoodLocation: true,
        targetDate: "2026-12-30",
        todayDateKey: "2026-12-31",
      }),
      false,
    );
    assert.equal(
      resolveInitialAddFoodLocationToggle({
        logFoodLocation: true,
        targetDate: "2027-01-01",
        todayDateKey: "2026-12-31",
      }),
      false,
    );
  });
});

describe("formatAddFoodLocationSubtitle", () => {
  it("returns muted opt-out copy when disabled", () => {
    assert.equal(
      formatAddFoodLocationSubtitle({
        enabled: false,
        location: COSTA,
        loading: true,
        permissionMissing: false,
      }),
      "Not logging place for this item",
    );
  });

  it("returns place name with Change cue when a location is resolved or picked", () => {
    assert.equal(
      formatAddFoodLocationSubtitle({
        enabled: true,
        location: COSTA,
        loading: false,
        permissionMissing: false,
      }),
      "Costa Coffee · Change",
    );
  });

  it("returns loading copy while resolving nearby place", () => {
    assert.equal(
      formatAddFoodLocationSubtitle({
        enabled: true,
        location: null,
        loading: true,
        permissionMissing: false,
      }),
      "Finding place…",
    );
  });

  it("returns manual choose copy when permission is missing or no nearby place was found", () => {
    assert.equal(
      formatAddFoodLocationSubtitle({
        enabled: true,
        location: null,
        loading: false,
        permissionMissing: true,
      }),
      "Location off · Choose place",
    );
    assert.equal(
      formatAddFoodLocationSubtitle({
        enabled: true,
        location: null,
        loading: false,
        permissionMissing: false,
      }),
      "Choose place",
    );
  });
});

describe("shouldRunAddFoodLocationLookup", () => {
  const baseInput = {
    hasSelectedFood: true,
    enabled: true,
    isToday: true,
    hasSelectedLocation: false,
    lookupAttempted: false,
    permissionRequestInFlight: false,
  };

  it("returns true only when food is selected on today with toggle enabled, no resolved place, not attempted, and no permission request in flight", () => {
    assert.equal(shouldRunAddFoodLocationLookup(baseInput), true);
  });

  it("returns false when no food is selected, toggle is disabled, or target date is not today", () => {
    assert.equal(shouldRunAddFoodLocationLookup({ ...baseInput, hasSelectedFood: false }), false);
    assert.equal(shouldRunAddFoodLocationLookup({ ...baseInput, enabled: false }), false);
    assert.equal(shouldRunAddFoodLocationLookup({ ...baseInput, isToday: false }), false);
  });

  it("returns false after a lookup attempt or manual pick so quantity/serving edits never re-trigger GPS/Places", () => {
    assert.equal(shouldRunAddFoodLocationLookup({ ...baseInput, lookupAttempted: true }), false);
    assert.equal(shouldRunAddFoodLocationLookup({ ...baseInput, hasSelectedLocation: true }), false);
  });

  it("returns false while a foreground permission request is in flight to avoid colliding async flows", () => {
    assert.equal(shouldRunAddFoodLocationLookup({ ...baseInput, permissionRequestInFlight: true }), false);
  });
});
