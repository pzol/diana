import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { areDailyActivityEntriesEqual, mapHealthConnectDailyActivity, mergeDailyActivityEntries } from "./activitySync";
import { ACTIVITY_STORAGE_KEY, createActivityStore, type ActivityStorageLike } from "../store/activityStoreCore";

function createMemoryStorage(initial?: Record<string, string>): ActivityStorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    data,
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: async (key: string) => {
      data.delete(key);
    },
  };
}

describe("activitySync", () => {
  it("maps and combines daily steps and active calories, filtering invalid rows and sorting ascending", () => {
    const mapped = mapHealthConnectDailyActivity({
      steps: [
        { date: "2026-12-22", steps: 8420.6 },
        { date: "2026-12-20", steps: 6100.2 },
        { date: "2026-12-21", steps: 0 },
        { date: "2026-12-19", steps: -100 },
        { date: "2026-12-18", steps: Number.NaN },
        { date: "not-a-date", steps: 5000 },
        { date: "2026-02-30", steps: 5000 },
      ],
      activeCalories: [
        { date: "2026-12-22", activeKcal: 512.7 },
        { date: "2026-12-21", activeKcal: 340.4 },
        { date: "2026-12-20", activeKcal: 0 },
        { date: "2026-12-19", activeKcal: Number.POSITIVE_INFINITY },
      ],
      source: "health-connect",
    });

    assert.deepEqual(mapped, [
      { date: "2026-12-20", steps: 6100, source: "health-connect" },
      { date: "2026-12-21", activeKcal: 340, source: "health-connect" },
      { date: "2026-12-22", steps: 8421, activeKcal: 513, source: "health-connect" },
    ]);
  });

  it("preserves existing activeKcal when only steps are replaced in replaceWindow", () => {
    const existing = [
      { date: "2026-12-10", steps: 5000, activeKcal: 310, source: "health-connect" as const },
      { date: "2026-12-20", steps: 7000, activeKcal: 420, source: "health-connect" as const },
      { date: "2026-12-21", steps: 6000, activeKcal: 380, source: "health-connect" as const },
      { date: "2026-12-22", steps: 9000, source: "health-connect" as const },
    ];
    const incoming = [{ date: "2026-12-20", steps: 7500, source: "health-connect" as const }];

    const merged = mergeDailyActivityEntries(existing, incoming, {
      replaceWindow: { startDate: "2026-12-20", endDate: "2026-12-22" },
      replaceSteps: true,
      replaceActiveKcal: false,
    });

    assert.deepEqual(merged, [
      { date: "2026-12-10", steps: 5000, activeKcal: 310, source: "health-connect" },
      { date: "2026-12-20", steps: 7500, activeKcal: 420, source: "health-connect" },
      { date: "2026-12-21", activeKcal: 380, source: "health-connect" },
      // 2026-12-22 had only steps and was not in incoming, so it is dropped.
    ]);
  });

  it("preserves existing steps when only activeKcal are replaced in replaceWindow", () => {
    const existing = [
      { date: "2026-12-20", steps: 8200, activeKcal: 410, source: "apple-health" as const },
      { date: "2026-12-21", steps: 6400, activeKcal: 350, source: "apple-health" as const },
      { date: "2026-12-22", activeKcal: 290, source: "apple-health" as const },
    ];
    const incoming = [{ date: "2026-12-20", activeKcal: 485, source: "apple-health" as const }];

    const merged = mergeDailyActivityEntries(existing, incoming, {
      replaceWindow: { startDate: "2026-12-20", endDate: "2026-12-22" },
      replaceSteps: false,
      replaceActiveKcal: true,
    });

    assert.deepEqual(merged, [
      { date: "2026-12-20", steps: 8200, activeKcal: 485, source: "apple-health" },
      { date: "2026-12-21", steps: 6400, source: "apple-health" },
      // 2026-12-22 had only activeKcal and was not in incoming, so it is dropped.
    ]);
  });

  it("prunes entries older than retentionCutoffDate", () => {
    const existing = [
      { date: "2026-09-01", steps: 7000, source: "health-connect" as const },
      { date: "2026-09-23", steps: 7500, source: "health-connect" as const },
      { date: "2026-12-20", steps: 8000, source: "health-connect" as const },
    ];
    const incoming = [
      { date: "2026-09-10", steps: 6000, source: "health-connect" as const },
      { date: "2026-12-21", steps: 9000, source: "health-connect" as const },
    ];

    const merged = mergeDailyActivityEntries(existing, incoming, {
      retentionCutoffDate: "2026-09-23",
    });

    assert.deepEqual(
      merged.map((e) => e.date),
      ["2026-09-23", "2026-12-20", "2026-12-21"],
    );
  });

  it("clears all steps or activeKcal across all entries and drops entries with neither metric left", () => {
    const existing = [
      { date: "2026-10-01", steps: 5000, activeKcal: 310, source: "health-connect" as const },
      { date: "2026-12-20", steps: 7000, source: "health-connect" as const },
      { date: "2026-12-21", activeKcal: 420, source: "health-connect" as const },
    ];

    assert.deepEqual(mergeDailyActivityEntries(existing, [], { clearAllSteps: true }), [
      { date: "2026-10-01", activeKcal: 310, source: "health-connect" },
      { date: "2026-12-21", activeKcal: 420, source: "health-connect" },
    ]);

    assert.deepEqual(mergeDailyActivityEntries(existing, [], { clearAllActiveKcal: true }), [
      { date: "2026-10-01", steps: 5000, source: "health-connect" },
      { date: "2026-12-20", steps: 7000, source: "health-connect" },
    ]);

    assert.deepEqual(mergeDailyActivityEntries(existing, [], { clearAllSteps: true, clearAllActiveKcal: true }), []);
  });

  it("compares daily activity entry lists for equality", () => {
    const a = [
      { date: "2026-12-20", steps: 7000, activeKcal: 400, source: "health-connect" as const },
      { date: "2026-12-21", steps: 8000, source: "health-connect" as const },
    ];
    const b = [
      { date: "2026-12-20", steps: 7000, activeKcal: 400, source: "health-connect" as const },
      { date: "2026-12-21", steps: 8000, source: "health-connect" as const },
    ];
    const c = [
      { date: "2026-12-20", steps: 7000, activeKcal: 401, source: "health-connect" as const },
      { date: "2026-12-21", steps: 8000, source: "health-connect" as const },
    ];

    assert.equal(areDailyActivityEntriesEqual(a, b), true);
    assert.equal(areDailyActivityEntriesEqual(a, c), false);
    assert.equal(areDailyActivityEntriesEqual(a, a.slice(0, 1)), false);
  });
});

describe("activityStoreCore", () => {
  it("hydrates defensively from corrupted or mixed persisted payloads", async () => {
    const corruptedStorage = createMemoryStorage({
      [ACTIVITY_STORAGE_KEY]: "{not-valid-json",
    });
    const corruptedStore = createActivityStore(corruptedStorage);
    await corruptedStore.hydrate();
    assert.deepEqual(corruptedStore.getSnapshot(), { hydrated: true, entries: [] });

    const mixedStorage = createMemoryStorage({
      [ACTIVITY_STORAGE_KEY]: JSON.stringify({
        entries: [
          { date: "2026-12-21", steps: 8500, activeKcal: 420, source: "health-connect" },
          { date: "bad-date", steps: 5000, source: "health-connect" },
          { date: "2026-12-20", steps: -5, source: "health-connect" },
          { date: "2026-12-19", steps: 7200, source: "apple-health" },
          null,
        ],
      }),
    });
    const mixedStore = createActivityStore(mixedStorage);
    await mixedStore.hydrate();
    assert.deepEqual(mixedStore.getSnapshot(), {
      hydrated: true,
      entries: [
        { date: "2026-12-19", steps: 7200, source: "apple-health" },
        { date: "2026-12-21", steps: 8500, activeKcal: 420, source: "health-connect" },
      ],
    });
  });

  it("persists merged activity updates, skips unchanged writes, and clears storage", async () => {
    let setItemCalls = 0;
    const baseStorage = createMemoryStorage();
    const storage: ActivityStorageLike & { data: Map<string, string> } = {
      ...baseStorage,
      setItem: async (key: string, value: string) => {
        setItemCalls += 1;
        await baseStorage.setItem(key, value);
      },
    };
    const store = createActivityStore(storage);
    let notifications = 0;
    const unsubscribe = store.subscribe(() => {
      notifications += 1;
    });

    await store.hydrate();
    assert.equal(notifications, 1);

    await store.mergeSyncedActivity([{ date: "2026-12-22", steps: 9100, activeKcal: 530, source: "health-connect" }]);
    assert.equal(notifications, 2);
    assert.equal(setItemCalls, 1);
    assert.equal(store.getSnapshot().entries.length, 1);
    assert.ok(storage.data.has(ACTIVITY_STORAGE_KEY));

    // Re-merging identical data should be a no-op with no notification or storage write.
    await store.mergeSyncedActivity([{ date: "2026-12-22", steps: 9100, activeKcal: 530, source: "health-connect" }]);
    assert.equal(notifications, 2);
    assert.equal(setItemCalls, 1);

    await store.clear();
    assert.equal(notifications, 3);
    assert.deepEqual(store.getSnapshot(), { hydrated: true, entries: [] });
    assert.equal(storage.data.has(ACTIVITY_STORAGE_KEY), false);

    unsubscribe();
  });

  it("rethrows storage errors on clear only when throwOnError is true", async () => {
    const failingStorage: ActivityStorageLike = {
      getItem: async () => null,
      setItem: async () => {},
      removeItem: async () => {
        throw new Error("disk error");
      },
    };
    const store = createActivityStore(failingStorage);

    await store.clear();
    await assert.rejects(() => store.clear({ throwOnError: true }), /disk error/);
  });
});
