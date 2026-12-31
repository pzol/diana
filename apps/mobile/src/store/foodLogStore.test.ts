import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { beforeEach, test } from "node:test";
import { DEFAULT_DASHBOARD_CARD_ORDER, toDateKey } from "@diana/contracts";
import type * as WidgetSnapshotModule from "@/lib/widgetSnapshot";
import { createInitialFoodLogState, logManualBodyFat as engineLogManualBodyFat } from "./foodLogEngine";
import type * as FoodLogStoreModule from "./foodLogStore";

const STORAGE_KEY = "diana.foodlog.v1";
const ACTIVITY_STORAGE_KEY = "diana.activity.v1";
const STORE_PATH = "./foodLogStore";
const ACTIVITY_STORE_PATH = "./activityStore";
const TODAY = toDateKey(new Date());

const calls = { compute: 0, widget: 0, liveUpdate: 0, liveStart: 0, persist: 0, syncDiff: 0 };
const capturedLocationCalls: { entryIds: string[]; logFoodLocation: boolean }[] = [];
const native = { widgetOk: true, liveActive: true };
let lastWidgetJson: string | null = null;
const disk = new Map<string, string>();

const storage = {
  getItem: async (key: string) => disk.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    if (key === STORAGE_KEY) calls.persist += 1;
    disk.set(key, value);
  },
  removeItem: async (key: string) => {
    disk.delete(key);
  },
  getAllKeys: async () => Array.from(disk.keys()),
};

/** The real client pushes queued records to the sync server, so tests must never load it. */
const syncClientStub = {
  enqueueStateDiff: () => {
    calls.syncDiff += 1;
  },
  setFoodPhotoPayloadResolver: () => {},
};

const stubs: Record<string, unknown> = {
  "@react-native-async-storage/async-storage": { __esModule: true, default: storage },
  "../../modules/diana-widget": {
    syncWidgetSnapshot: (json: string) => {
      calls.widget += 1;
      lastWidgetJson = json;
      return native.widgetOk;
    },
    updateLiveActivity: async () => {
      calls.liveUpdate += 1;
      return native.liveActive;
    },
    startLiveActivity: async () => {
      calls.liveStart += 1;
      native.liveActive = true;
      return true;
    },
    endLiveActivity: async () => {
      native.liveActive = false;
      return true;
    },
  },
};

// The store imports native modules that cannot load in Node, so stub them at the CommonJS loader.
type Loader = { _load: (this: unknown, id: string, ...rest: unknown[]) => unknown };
const loader = Module as unknown as Loader;
const originalLoad = loader._load;
loader._load = function (id, ...rest) {
  if (id in stubs) return stubs[id];
  if (/foodLogSqlite(\.ts)?$/.test(id)) return { createNativeFoodLogPersistence: () => null };
  if (/lib\/sync\/syncClient(\.ts)?$/.test(id)) return syncClientStub;
  if (/lib\/foodLocationCapture(\.ts)?$/.test(id)) {
    return {
      captureAndAttachFoodLocation: async (input: { entries: readonly { id: string }[]; logFoodLocation: boolean }) => {
        capturedLocationCalls.push({
          entryIds: input.entries.map((e) => e.id),
          logFoodLocation: input.logFoodLocation,
        });
        return null;
      },
    };
  }
  const loaded = originalLoad.call(this, id, ...rest);
  if (!/lib\/widgetSnapshot(\.ts)?$/.test(id)) return loaded;
  const real = loaded as typeof WidgetSnapshotModule;
  return {
    ...real,
    computeWidgetSnapshot: (input: Parameters<typeof real.computeWidgetSnapshot>[0]) => {
      calls.compute += 1;
      return real.computeWidgetSnapshot(input);
    },
  };
};

globalThis.fetch = () => Promise.reject(new Error("Network access is not allowed in this test"));

const requireFresh = createRequire(__filename);
let store: typeof FoodLogStoreModule;

function resetCalls() {
  Object.assign(calls, { compute: 0, widget: 0, liveUpdate: 0, liveStart: 0, persist: 0, syncDiff: 0 });
  capturedLocationCalls.length = 0;
}

/** Lets the Live Activity promise chain drain. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function loadFreshStore() {
  delete requireFresh.cache[requireFresh.resolve(ACTIVITY_STORE_PATH)];
  delete requireFresh.cache[requireFresh.resolve(STORE_PATH)];
  store = requireFresh(STORE_PATH) as typeof FoodLogStoreModule;
  const lib = requireFresh("../lib/widgetSnapshot") as typeof WidgetSnapshotModule;
  lib.resetWidgetPayloadCache();
  lastWidgetJson = null;
}

beforeEach(async () => {
  disk.clear();
  Object.assign(native, { widgetOk: true, liveActive: true });
  loadFreshStore();
  await store.hydrateFoodLog();
  await settle();
  resetCalls();
});

function quickAdd(kcal: number, date = TODAY) {
  store.foodLogActions.logMealBatch({
    date,
    hour: 8,
    items: [{ kind: "quick", key: "q", kcal, protein: 0, fat: 0, carbs: 0 }],
  });
}

test("hydration computes and delivers the widget once", async () => {
  loadFreshStore();
  await store.hydrateFoodLog();
  assert.equal(calls.compute, 1);
  assert.equal(calls.widget, 1);
});

test("a no-op commit has no side effects", () => {
  const before = store.getFoodLogStateSnapshot();
  store.foodLogActions.setDayFlag(TODAY, null);
  store.foodLogActions.deleteEntries([]);
  assert.equal(store.getFoodLogStateSnapshot(), before);
  assert.deepEqual(calls, { compute: 0, widget: 0, liveUpdate: 0, liveStart: 0, persist: 0, syncDiff: 0 });
});

test("a no-op commit before hydration does not discard the stored log", async () => {
  quickAdd(400);
  await settle();
  loadFreshStore();
  store.foodLogActions.setDayFlag(TODAY, null);
  await store.hydrateFoodLog();
  assert.equal(store.getFoodLogStateSnapshot().entries.length, 1);
});

test("a widget-irrelevant commit before hydration still syncs the widget", async () => {
  loadFreshStore();
  store.foodLogActions.updateTimelinePrefs({ showAllHours: true });
  await store.hydrateFoodLog();
  assert.equal(calls.widget, 1);
});

test("widget-irrelevant mutations persist immediately but skip the widget", async () => {
  store.foodLogActions.updateTimelinePrefs({ showAllHours: true });
  store.foodLogActions.updateTimelinePrefs({ onlineFoodDbEnabled: false });
  store.foodLogActions.hideFrequentMeal("sig");
  await settle();
  assert.equal(calls.persist, 3);
  assert.equal(calls.syncDiff, 3);
  assert.equal(calls.compute, 0);
  assert.equal(calls.widget, 0);
});

test("every widget-relevant slice recomputes the widget", () => {
  const { foodLogActions: actions } = store;
  const mutations: Record<string, () => void> = {
    entries: () => quickAdd(300),
    targets: () => actions.updateTargets({ ...store.getFoodLogStateSnapshot().targets, kcal: 1777 }),
    weightEntries: () => void actions.logManualWeight({ weightKg: 81 }),
    dayFlags: () => actions.setDayFlag(TODAY, "fasting"),
  };
  for (const [slice, mutate] of Object.entries(mutations)) {
    resetCalls();
    mutate();
    assert.equal(calls.compute, 1, slice);
  }
});

test("an unchanged payload is not sent again, and a changed one is", () => {
  const { targets } = store.getFoodLogStateSnapshot();
  store.foodLogActions.updateTargets({ ...targets });
  assert.equal(calls.compute, 1);
  assert.equal(calls.widget, 0);
  store.foodLogActions.updateTargets({ ...targets, kcal: targets.kcal + 100 });
  assert.equal(calls.widget, 1);
});

test("a payload the native widget rejected is retried", () => {
  native.widgetOk = false;
  quickAdd(300);
  native.widgetOk = true;
  store.syncFoodLogWidget();
  store.syncFoodLogWidget();
  assert.equal(calls.widget, 2);
});

test("Live Activity skips identical payloads but receives changed ones", async () => {
  await store.foodLogActions.setLiveActivityEnabled(true);
  await settle();
  assert.equal(calls.liveStart, 1);
  assert.equal(calls.liveUpdate, 0);
  store.foodLogActions.updateTargets({ ...store.getFoodLogStateSnapshot().targets });
  await settle();
  assert.equal(calls.liveUpdate, 0);
  quickAdd(300);
  await settle();
  assert.equal(calls.liveUpdate, 1);
});

test("foregrounding restarts a dismissed Live Activity even when the payload is unchanged", async () => {
  await store.foodLogActions.setLiveActivityEnabled(true);
  await settle();
  native.liveActive = false;
  resetCalls();
  store.syncFoodLogWidget();
  await settle();
  assert.equal(calls.liveStart, 1);
  assert.equal(calls.widget, 0);
});

test("disabling and re-enabling Live Activity delivers the same payload again", async () => {
  await store.foodLogActions.setLiveActivityEnabled(true);
  await store.foodLogActions.setLiveActivityEnabled(false);
  assert.equal(native.liveActive, false);
  assert.equal(await store.foodLogActions.setLiveActivityEnabled(true), true);
  assert.equal(calls.liveStart, 2);
  assert.equal(native.liveActive, true);
});

test("copyEntries returns exact created IDs for Undo and [] for unknown IDs", () => {
  quickAdd(350);
  quickAdd(170);
  const initialEntries = store.getFoodLogStateSnapshot().entries;
  assert.equal(initialEntries.length, 2);
  const sourceIds = initialEntries.map((e) => e.id);

  const createdIds = store.foodLogActions.copyEntries(sourceIds, "2026-12-28", 8);
  assert.equal(createdIds.length, 2);
  assert.notEqual(createdIds[0], sourceIds[0]);
  assert.notEqual(createdIds[1], sourceIds[1]);

  const afterCopy = store.getFoodLogStateSnapshot().entries;
  assert.equal(afterCopy.length, 4);
  const copied = afterCopy.filter((e) => createdIds.includes(e.id));
  assert.equal(copied.length, 2);
  assert.ok(copied.every((e) => e.date === "2026-12-28" && e.hour === 8));

  // Deleting returned IDs leaves the original entries intact
  store.foodLogActions.deleteEntries(createdIds);
  const afterUndo = store.getFoodLogStateSnapshot().entries;
  assert.deepEqual(
    afterUndo.map((e) => e.id),
    sourceIds,
  );

  // Unknown IDs return [] without modifying entries
  assert.deepEqual(store.foodLogActions.copyEntries(["non-existent-id"], "2026-12-28", 8), []);
  assert.equal(store.getFoodLogStateSnapshot().entries.length, 2);
});

test("usOnlineFoodDbEnabled defaults to false, hydrates defensively, and persists via updateTimelinePrefs", async () => {
  assert.equal(store.getFoodLogStateSnapshot().usOnlineFoodDbEnabled, false);

  // Legacy persisted payload omitting usOnlineFoodDbEnabled (or with non-boolean) falls back to false.
  disk.set(STORAGE_KEY, JSON.stringify({ onlineFoodDbEnabled: true, usOnlineFoodDbEnabled: "yes" }));
  loadFreshStore();
  await store.hydrateFoodLog();
  assert.equal(store.getFoodLogStateSnapshot().usOnlineFoodDbEnabled, false);

  resetCalls();
  store.foodLogActions.updateTimelinePrefs({ usOnlineFoodDbEnabled: true });
  await settle();
  assert.equal(store.getFoodLogStateSnapshot().usOnlineFoodDbEnabled, true);
  assert.equal(calls.persist, 1);
  assert.equal(calls.syncDiff, 1);
  assert.equal(calls.widget, 0);

  // Reload from persisted storage preserves true.
  loadFreshStore();
  await store.hydrateFoodLog();
  assert.equal(store.getFoodLogStateSnapshot().usOnlineFoodDbEnabled, true);
});

test("fatSecretOnlineFoodDbEnabled defaults to false, hydrates defensively, and persists via updateTimelinePrefs", async () => {
  assert.equal(store.getFoodLogStateSnapshot().fatSecretOnlineFoodDbEnabled, false);

  // Legacy persisted payload omitting fatSecretOnlineFoodDbEnabled (or with non-boolean) falls back to false.
  disk.set(STORAGE_KEY, JSON.stringify({ onlineFoodDbEnabled: true, fatSecretOnlineFoodDbEnabled: "yes" }));
  loadFreshStore();
  await store.hydrateFoodLog();
  assert.equal(store.getFoodLogStateSnapshot().fatSecretOnlineFoodDbEnabled, false);

  resetCalls();
  store.foodLogActions.updateTimelinePrefs({ fatSecretOnlineFoodDbEnabled: true });
  await settle();
  assert.equal(store.getFoodLogStateSnapshot().fatSecretOnlineFoodDbEnabled, true);
  assert.equal(calls.persist, 1);
  assert.equal(calls.syncDiff, 1);
  assert.equal(calls.widget, 0);

  // Reload from persisted storage preserves true.
  loadFreshStore();
  await store.hydrateFoodLog();
  assert.equal(store.getFoodLogStateSnapshot().fatSecretOnlineFoodDbEnabled, true);
});

test("bowel tracking defaults off, hydrates defensively, returns created entry id, and preserves data when toggled off", async () => {
  assert.equal(store.getFoodLogStateSnapshot().showBowelTracking, false);
  assert.deepEqual(store.getFoodLogStateSnapshot().bowelEntries, []);

  // Legacy persisted payload omitting bowel fields (or with malformed items) hydrates safely
  disk.set(
    STORAGE_KEY,
    JSON.stringify({
      showBowelTracking: "invalid",
      bowelEntries: [{ id: "bad", bristolType: 99 }],
    }),
  );
  loadFreshStore();
  await store.hydrateFoodLog();
  assert.equal(store.getFoodLogStateSnapshot().showBowelTracking, false);
  assert.deepEqual(store.getFoodLogStateSnapshot().bowelEntries, []);

  resetCalls();
  store.foodLogActions.setShowBowelTracking(true);
  const created = store.foodLogActions.logBowelEntry(
    { date: TODAY, hour: 9, minute: 10, bristolType: 4, volume: "medium" },
    "2026-12-29T09:10:00.000Z",
  );
  await settle();
  assert.ok(created.id.length > 0);
  assert.equal(store.getFoodLogStateSnapshot().bowelEntries.length, 1);
  assert.equal(calls.persist, 2);
  assert.equal(calls.syncDiff, 2);

  // Turning off hides UI without deleting stored entries
  store.foodLogActions.setShowBowelTracking(false);
  await settle();
  loadFreshStore();
  await store.hydrateFoodLog();
  assert.equal(store.getFoodLogStateSnapshot().showBowelTracking, false);
  assert.equal(store.getFoodLogStateSnapshot().bowelEntries.length, 1);
  assert.equal(store.getFoodLogStateSnapshot().bowelEntries[0]?.id, created.id);

  // 1-tap undo delete removes the entry
  store.foodLogActions.deleteBowelEntry(created.id);
  await settle();
  assert.equal(store.getFoodLogStateSnapshot().bowelEntries.length, 0);
});

test("dashboardLayout hydrates missing or malformed payloads safely and persists layout changes", async () => {
  // Missing dashboardLayout in legacy persisted payload falls back to default
  disk.set(STORAGE_KEY, JSON.stringify({ showAllHours: true }));
  loadFreshStore();
  await store.hydrateFoodLog();
  assert.deepEqual(store.getFoodLogStateSnapshot().dashboardLayout, {
    order: [...DEFAULT_DASHBOARD_CARD_ORDER],
    hidden: [],
  });

  // Malformed dashboardLayout payload falls back safely / strips unknown IDs
  disk.set(STORAGE_KEY, JSON.stringify({ dashboardLayout: "corrupt-value" }));
  loadFreshStore();
  await store.hydrateFoodLog();
  assert.deepEqual(store.getFoodLogStateSnapshot().dashboardLayout, {
    order: [...DEFAULT_DASHBOARD_CARD_ORDER],
    hidden: [],
  });

  disk.set(
    STORAGE_KEY,
    JSON.stringify({
      dashboardLayout: {
        order: ["weight_trend", "unknown_future_card", "weight_trend"],
        hidden: ["activity", "bogus_id"],
      },
    }),
  );
  loadFreshStore();
  await store.hydrateFoodLog();
  const hydratedPartial = store.getFoodLogStateSnapshot().dashboardLayout;
  assert.equal(hydratedPartial.order[0], "weight_trend");
  assert.equal(hydratedPartial.order.length, DEFAULT_DASHBOARD_CARD_ORDER.length);
  assert.deepEqual(hydratedPartial.hidden, ["activity"]);

  // Persists hide + reorder + reset round-trip
  resetCalls();
  store.foodLogActions.setDashboardCardVisible("dynamic_tdee", false);
  store.foodLogActions.moveDashboardCard("weight_trend", "down");
  await settle();
  assert.equal(calls.persist, 2);
  assert.equal(calls.syncDiff, 2);

  loadFreshStore();
  await store.hydrateFoodLog();
  const reloaded = store.getFoodLogStateSnapshot().dashboardLayout;
  assert.equal(reloaded.order[1], "weight_trend");
  assert.deepEqual(reloaded.hidden, ["activity", "dynamic_tdee"]);

  store.foodLogActions.resetDashboardLayout();
  await settle();
  loadFreshStore();
  await store.hydrateFoodLog();
  assert.deepEqual(store.getFoodLogStateSnapshot().dashboardLayout, {
    order: [...DEFAULT_DASHBOARD_CARD_ORDER],
    hidden: [],
  });
});

test("cold-start hydration loads persisted activity before first widget delivery", async () => {
  disk.set(
    ACTIVITY_STORAGE_KEY,
    JSON.stringify({
      entries: [{ date: TODAY, steps: 7250, activeKcal: 365, source: "apple-health" }],
    }),
  );
  loadFreshStore();
  resetCalls();
  await store.hydrateFoodLog();
  await settle();

  assert.equal(calls.widget, 1);
  assert.ok(lastWidgetJson);
  const parsed = JSON.parse(lastWidgetJson) as { todaySteps: number | null; todayActiveKcal: number | null };
  assert.equal(parsed.todaySteps, 7250);
  assert.equal(parsed.todayActiveKcal, 365);
});

test("activity merge updates widget without resetting Live Activity cache, and clear wipes widget activity", async () => {
  const activityStore = requireFresh(ACTIVITY_STORE_PATH) as typeof import("./activityStore");
  store.foodLogActions.setLiveActivityEnabled(true);
  await settle();
  resetCalls();

  // Merging new activity refreshes widget once.
  await activityStore.activityStoreActions.mergeSyncedActivity([
    { date: TODAY, steps: 6420, activeKcal: 320, source: "health-connect" },
  ]);
  await settle();
  assert.equal(calls.widget, 1);
  assert.ok(lastWidgetJson);
  const afterMerge = JSON.parse(lastWidgetJson) as { todaySteps: number | null; todayActiveKcal: number | null };
  assert.equal(afterMerge.todaySteps, 6420);
  assert.equal(afterMerge.todayActiveKcal, 320);

  // Merging identical activity is a no-op (no widget push, no Live Activity re-delivery).
  resetCalls();
  await activityStore.activityStoreActions.mergeSyncedActivity([
    { date: TODAY, steps: 6420, activeKcal: 320, source: "health-connect" },
  ]);
  await settle();
  assert.equal(calls.widget, 0);
  assert.equal(calls.liveUpdate, 0);
  assert.equal(calls.liveStart, 0);

  // Account deletion: resetFoodLog followed by clearing activity wipes widget steps & active burn.
  await store.resetLocalFoodLogForAccountDeletion();
  await activityStore.activityStoreActions.clear();
  await settle();
  assert.ok(lastWidgetJson);
  const afterClear = JSON.parse(lastWidgetJson) as { todaySteps: number | null; todayActiveKcal: number | null };
  assert.equal(afterClear.todaySteps, null);
  assert.equal(afterClear.todayActiveKcal, null);
});

test("setEntriesLocation batch-sets and batch-clears location in a single persist/sync pass", async () => {
  quickAdd(250);
  quickAdd(350);
  await settle();
  const ids = store.getFoodLogStateSnapshot().entries.map((e) => e.id);
  assert.equal(ids.length, 2);
  resetCalls();

  const cafe = {
    placeId: "place-costa",
    name: "Costa Coffee",
    address: "ul. Mokotowska 1, Warszawa",
    source: "google-places" as const,
  };
  store.foodLogActions.setEntriesLocation(ids, cafe);
  await settle();
  assert.equal(calls.persist, 1);
  assert.equal(calls.syncDiff, 1);
  assert.ok(store.getFoodLogStateSnapshot().entries.every((e) => e.location?.name === "Costa Coffee"));

  resetCalls();
  store.foodLogActions.setEntriesLocation(ids, undefined);
  await settle();
  assert.equal(calls.persist, 1);
  assert.equal(calls.syncDiff, 1);
  assert.ok(store.getFoodLogStateSnapshot().entries.every((e) => e.location === undefined));
});

test("skipLocationCapture suppresses automatic background location capture on logFoodItem and logMealBatch", async () => {
  store.foodLogActions.setLogFoodLocation(true);
  resetCalls();

  const sampleFood = {
    id: "food-banana",
    name: "Banana",
    source: "custom" as const,
    per100g: { kcal: 89, protein: 1.1, fat: 0.3, carbs: 22.8 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };

  store.foodLogActions.logFoodItem({
    food: sampleFood,
    date: TODAY,
    hour: 9,
    skipLocationCapture: true,
  });
  assert.equal(capturedLocationCalls.length, 0);

  store.foodLogActions.logFoodItem({
    food: sampleFood,
    date: TODAY,
    hour: 9,
  });
  assert.equal(capturedLocationCalls.length, 1);

  resetCalls();
  store.foodLogActions.logMealBatch({
    date: TODAY,
    hour: 12,
    items: [
      { kind: "food", key: "k1", food: sampleFood, servingId: "g", amount: 100, skipLocationCapture: true },
      { kind: "food", key: "k2", food: sampleFood, servingId: "g", amount: 120 },
    ],
  });
  assert.equal(capturedLocationCalls.length, 1);
  assert.equal(capturedLocationCalls[0]?.entryIds.length, 1);
  const allEntries = store.getFoodLogStateSnapshot().entries;
  const skippedEntry = allEntries[allEntries.length - 2];
  const capturedEntry = allEntries[allEntries.length - 1];
  assert.equal(capturedLocationCalls[0]?.entryIds[0], capturedEntry?.id);
  assert.notEqual(capturedLocationCalls[0]?.entryIds[0], skippedEntry?.id);
});

test("explicit location passes through logFoodItem and logMealBatch onto saved entries", async () => {
  const sampleFood = {
    id: "food-oatmeal",
    name: "Oatmeal",
    source: "custom" as const,
    per100g: { kcal: 389, protein: 16.9, fat: 6.9, carbs: 66.3 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };
  const cafe = {
    placeId: "place-costa",
    name: "Costa Coffee",
    address: "ul. Mokotowska 1, Warszawa",
    source: "google-places" as const,
  };
  const home = {
    name: "Home",
    source: "manual" as const,
  };

  store.foodLogActions.logFoodItem({
    food: sampleFood,
    date: TODAY,
    hour: 8,
    location: cafe,
  });

  store.foodLogActions.logMealBatch({
    date: TODAY,
    hour: 13,
    items: [{ kind: "food", key: "k-home", food: sampleFood, servingId: "g", amount: 80, location: home }],
  });

  const entries = store.getFoodLogStateSnapshot().entries;
  assert.deepEqual(entries[entries.length - 2]?.location, cafe);
  assert.deepEqual(entries[entries.length - 1]?.location, home);
});

test("forceLocationCapture triggers background capture even when global logFoodLocation is false", async () => {
  store.foodLogActions.setLogFoodLocation(false);
  resetCalls();

  const sampleFood = {
    id: "food-apple",
    name: "Apple",
    source: "custom" as const,
    per100g: { kcal: 52, protein: 0.3, fat: 0.2, carbs: 13.8 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };

  store.foodLogActions.logFoodItem({
    food: sampleFood,
    date: TODAY,
    hour: 10,
  });
  assert.equal(capturedLocationCalls.length, 0);

  store.foodLogActions.logFoodItem({
    food: sampleFood,
    date: TODAY,
    hour: 10,
    forceLocationCapture: true,
  });
  assert.equal(capturedLocationCalls.length, 1);
  assert.equal(capturedLocationCalls[0]?.logFoodLocation, true);

  resetCalls();
  store.foodLogActions.logMealBatch({
    date: TODAY,
    hour: 14,
    items: [
      { kind: "food", key: "k-forced", food: sampleFood, servingId: "g", amount: 150, forceLocationCapture: true },
      { kind: "food", key: "k-default", food: sampleFood, servingId: "g", amount: 100 },
    ],
  });
  assert.equal(capturedLocationCalls.length, 1);
  assert.equal(capturedLocationCalls[0]?.logFoodLocation, true);
  assert.equal(capturedLocationCalls[0]?.entryIds.length, 1);
  const entries = store.getFoodLogStateSnapshot().entries;
  const forcedEntry = entries[entries.length - 2];
  assert.equal(capturedLocationCalls[0]?.entryIds[0], forcedEntry?.id);
});

test("engine logManualBodyFat clamps, rounds, derives date/recordedAt, and overwrites same-day reading", () => {
  const initial = createInitialFoodLogState();

  const first = engineLogManualBodyFat(initial, {
    percentage: 18.26,
    date: "2026-12-30",
    recordedAt: "2026-12-30T08:00:00.000Z",
    id: "bf-1",
  });
  assert.deepEqual(first.entry, {
    id: "bf-1",
    date: "2026-12-30",
    recordedAt: "2026-12-30T08:00:00.000Z",
    percentage: 18.3,
    source: "manual",
  });
  assert.equal(first.state.bodyFatEntries.length, 1);

  // Same-day later entry replaces earlier reading on the same date
  const sameDayUpdate = engineLogManualBodyFat(first.state, {
    percentage: 17.94,
    date: "2026-12-30",
    recordedAt: "2026-12-30T19:30:00.000Z",
    id: "bf-2",
  });
  assert.equal(sameDayUpdate.state.bodyFatEntries.length, 1);
  assert.equal(sameDayUpdate.state.bodyFatEntries[0]?.id, "bf-2");
  assert.equal(sameDayUpdate.state.bodyFatEntries[0]?.percentage, 17.9);

  // Clamping boundaries and non-finite fallback
  const low = engineLogManualBodyFat(initial, { percentage: 0.2, date: "2026-12-28" });
  assert.equal(low.entry.percentage, 1);
  assert.equal(low.entry.recordedAt, "2026-12-28T12:00:00.000Z");

  const high = engineLogManualBodyFat(initial, { percentage: 99.9, date: "2026-12-29" });
  assert.equal(high.entry.percentage, 75);

  const nonFinite = engineLogManualBodyFat(initial, { percentage: Number.NaN, date: "2026-12-31" });
  assert.equal(nonFinite.entry.percentage, 18);
  assert.ok(nonFinite.entry.id.startsWith("bodyfat-"));
});

test("store logManualBodyFat persists, overwrites same-day readings, and replays deterministically before hydration", async () => {
  // Seed a prior day entry and persist it
  const existing = store.foodLogActions.logManualBodyFat({
    percentage: 19.2,
    date: "2026-12-20",
    recordedAt: "2026-12-20T08:00:00.000Z",
  });
  await settle();
  assert.equal(existing.source, "manual");
  assert.equal(store.getFoodLogStateSnapshot().bodyFatEntries.length, 1);
  assert.equal(calls.persist, 1);
  assert.equal(calls.syncDiff, 1);

  // Reload store and log a new body fat entry BEFORE hydration finishes to exercise deterministic replay
  loadFreshStore();
  const pending = store.foodLogActions.logManualBodyFat({
    percentage: 18.4,
    date: "2026-12-31",
    recordedAt: "2026-12-31T08:00:00.000Z",
  });
  await store.hydrateFoodLog();
  await settle();

  const afterHydrate = store.getFoodLogStateSnapshot().bodyFatEntries;
  assert.equal(afterHydrate.length, 2);
  assert.equal(afterHydrate[0]?.id, existing.id);
  assert.deepEqual(afterHydrate[1], pending);

  // Same-day overwrite in store replaces the earlier entry for 2026-12-31
  const updated = store.foodLogActions.logManualBodyFat({
    percentage: 18.1,
    date: "2026-12-31",
    recordedAt: "2026-12-31T20:00:00.000Z",
  });
  await settle();
  const afterUpdate = store.getFoodLogStateSnapshot().bodyFatEntries;
  assert.equal(afterUpdate.length, 2);
  assert.deepEqual(afterUpdate[1], updated);
});
