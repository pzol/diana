import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
  WEEKLY_CHECK_IN_MAX_HISTORY,
  type WeeklyCheckInPreferences,
  type WeeklyCheckInRecord,
} from "@diana/contracts";
import {
  createWeeklyCheckInStore,
  WEEKLY_CHECK_IN_STORAGE_KEY,
  type WeeklyCheckInStorageLike,
} from "./weeklyCheckInStoreCore";

function makeMemoryStorage(initial?: Record<string, string>): WeeklyCheckInStorageLike & {
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    data,
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async (key) => {
      data.delete(key);
    },
  };
}

function makeRecord(weekNo: number, decision: "accepted" | "kept" = "accepted"): WeeklyCheckInRecord {
  const weekKey = `2026-W${String(weekNo).padStart(2, "0")}`;
  return {
    weekKey,
    date: "2026-12-21",
    decision,
    previousMaintenanceKcal: 2550,
    newMaintenanceKcal: 2640,
    previousTargets: { kcal: 2100, protein: 170, fat: 60, carbs: 220 },
    proposedTargets: { kcal: 2190, protein: 170, fat: 60, carbs: 243 },
    appliedTargets:
      decision === "accepted"
        ? { kcal: 2190, protein: 170, fat: 60, carbs: 243 }
        : { kcal: 2100, protein: 170, fat: 60, carbs: 220 },
    recordedAt: `2026-12-${String(Math.min(28, weekNo)).padStart(2, "0")}T09:00:00.000Z`,
  };
}

describe("weeklyCheckInStoreCore", () => {
  it("hydrates defaults on empty or corrupt storage, and filters malformed history items per item (L3)", async () => {
    const emptyStorage = makeMemoryStorage();
    const store1 = createWeeklyCheckInStore(emptyStorage);
    assert.equal(store1.getSnapshot().hydrated, false);
    await store1.hydrate();
    assert.equal(store1.getSnapshot().hydrated, true);
    assert.deepEqual(store1.getSnapshot().preferences, DEFAULT_WEEKLY_CHECK_IN_PREFERENCES);

    const corruptStorage = makeMemoryStorage({ [WEEKLY_CHECK_IN_STORAGE_KEY]: "{not-valid-json" });
    const store2 = createWeeklyCheckInStore(corruptStorage);
    await store2.hydrate();
    assert.deepEqual(store2.getSnapshot().preferences, DEFAULT_WEEKLY_CHECK_IN_PREFERENCES);

    // One bad history entry should be dropped without wiping valid preferences or valid history entries.
    const validRecord = makeRecord(51);
    const partialCorrupt = makeMemoryStorage({
      [WEEKLY_CHECK_IN_STORAGE_KEY]: JSON.stringify({
        enabled: true,
        weekday: 5,
        notifyEnabled: false,
        notifyHour: 8,
        lastCheckInWeekKey: "2026-W51",
        history: [validRecord, { weekKey: "bad-key", decision: "invalid" }],
      }),
    });
    const store3 = createWeeklyCheckInStore(partialCorrupt);
    await store3.hydrate();
    assert.equal(store3.getSnapshot().preferences.weekday, 5);
    assert.equal(store3.getSnapshot().preferences.notifyEnabled, false);
    assert.equal(store3.getSnapshot().preferences.lastCheckInWeekKey, "2026-W51");
    assert.deepEqual(store3.getSnapshot().preferences.history, [validRecord]);
  });

  it("persists preference updates, snooze, and decisions (capped at 12 weeks) and notifies onLocalChange", async () => {
    const storage = makeMemoryStorage();
    const localChanges: WeeklyCheckInPreferences[] = [];
    const store = createWeeklyCheckInStore(storage, {
      onLocalChange: (prefs) => localChanges.push(prefs),
    });
    await store.hydrate();

    await store.updatePreferences({ weekday: 5, notifyHour: 8, notifyEnabled: false });
    assert.equal(store.getSnapshot().preferences.weekday, 5);
    assert.equal(store.getSnapshot().preferences.notifyHour, 8);
    assert.equal(store.getSnapshot().preferences.notifyEnabled, false);

    await store.snoozeUntil("2026-12-22");
    assert.equal(store.getSnapshot().preferences.snoozedUntilDate, "2026-12-22");

    for (let w = 1; w <= 14; w += 1) {
      await store.recordDecision(makeRecord(w));
    }
    const prefs = store.getSnapshot().preferences;
    assert.equal(prefs.lastCheckInWeekKey, "2026-W14");
    assert.equal(prefs.snoozedUntilDate, undefined);
    assert.equal(prefs.history.length, WEEKLY_CHECK_IN_MAX_HISTORY);
    assert.equal(localChanges.length, 16);

    // applySyncedPreferences updates local storage without firing onLocalChange (prevents sync echo)
    const synced: WeeklyCheckInPreferences = { ...prefs, weekday: 2 };
    await store.applySyncedPreferences(synced);
    assert.equal(store.getSnapshot().preferences.weekday, 2);
    assert.equal(localChanges.length, 16);

    // Re-hydrating a fresh store instance reads back the persisted preferences
    const store2 = createWeeklyCheckInStore(storage);
    await store2.hydrate();
    assert.deepEqual(store2.getSnapshot().preferences, synced);
  });

  it("clears state and removes storage key, propagating errors when throwOnError is true", async () => {
    const storage = makeMemoryStorage();
    const store = createWeeklyCheckInStore(storage);
    await store.updatePreferences({ enabled: false, weekday: 0 });
    assert.ok(storage.data.has(WEEKLY_CHECK_IN_STORAGE_KEY));

    await store.clear({ throwOnError: true });
    assert.equal(storage.data.has(WEEKLY_CHECK_IN_STORAGE_KEY), false);
    assert.deepEqual(store.getSnapshot().preferences, DEFAULT_WEEKLY_CHECK_IN_PREFERENCES);

    const failingStore = createWeeklyCheckInStore({
      getItem: async () => null,
      setItem: async () => {},
      removeItem: async () => {
        throw new Error("disk error");
      },
    });
    await assert.rejects(() => failingStore.clear({ throwOnError: true }), /disk error/);
  });

  it("awaits hydrate before pre-hydration mutations so lastCheckInWeekKey and history are preserved (M5)", async () => {
    const existingRecord = makeRecord(51);
    let resolveRead: (value: string | null) => void = () => {};
    const pendingRead = new Promise<string | null>((resolve) => {
      resolveRead = resolve;
    });
    const store = createWeeklyCheckInStore({
      getItem: () => pendingRead,
      setItem: async () => {},
    });

    const hydrateTask = store.hydrate();
    const updateTask = store.updatePreferences({ weekday: 3 });
    resolveRead(
      JSON.stringify({
        ...DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
        weekday: 6,
        lastCheckInWeekKey: "2026-W51",
        snoozedUntilDate: "2026-12-23",
        history: [existingRecord],
      }),
    );
    await Promise.all([hydrateTask, updateTask]);

    assert.equal(store.getSnapshot().preferences.weekday, 3);
    assert.equal(store.getSnapshot().preferences.lastCheckInWeekKey, "2026-W51");
    assert.equal(store.getSnapshot().preferences.snoozedUntilDate, "2026-12-23");
    assert.deepEqual(store.getSnapshot().preferences.history, [existingRecord]);
  });
});
