import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createInitialFoodLogState,
  logManualWeight as engineLogManualWeight,
  planMealBundle as enginePlanMealBundle,
  restoreEntries as engineRestoreEntries,
  type FoodLogState,
  type FrequentMealBundle,
} from "./foodLogEngine";
import { createFoodLogRuntime } from "./foodLogRuntime";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeHarness(readRaw: () => Promise<string | null>, writeRawImpl?: (payload: string) => Promise<void>) {
  let state: FoodLogState = createInitialFoodLogState();
  let loading = true;
  const writes: string[] = [];
  const widgetSyncs: FoodLogState[] = [];
  const diffs: { prev: FoodLogState; next: FoodLogState }[] = [];

  const runtime = createFoodLogRuntime<FoodLogState, { id: string; weightKg: number }>({
    readRaw,
    writeRaw: async (payload) => {
      if (writeRawImpl) {
        await writeRawImpl(payload);
      }
      writes.push(payload);
    },
    parsePersistedState: (rawJson) => {
      if (!rawJson || typeof rawJson !== "object" || Array.isArray(rawJson)) return null;
      return { ...createInitialFoodLogState(), ...(rawJson as Partial<FoodLogState>) };
    },
    createInitialState: createInitialFoodLogState,
    applyServerSyncRecords: (prev, records) => {
      if (records.length === 0) return { state: prev, appliedCount: 0 };
      const added = records.map((r) => ({
        id: r.id,
        date: "2026-12-25",
        recordedAt: "2026-12-25T08:00:00.000Z",
        weightKg: r.weightKg,
        source: "manual" as const,
      }));
      return {
        state: { ...prev, weightEntries: [...prev.weightEntries, ...added] },
        appliedCount: added.length,
      };
    },
    syncWidget: (s) => widgetSyncs.push(s),
    enqueueStateDiff: (prev, next) => diffs.push({ prev, next }),
    getState: () => state,
    setState: (next, opts) => {
      state = next;
      if (opts?.loading !== undefined) loading = opts.loading;
    },
  });

  return {
    runtime,
    getState: () => state,
    isLoading: () => loading,
    writes,
    widgetSyncs,
    diffs,
  };
}

describe("createFoodLogRuntime", () => {
  it("preserves exact IDs for pre-hydration logManualWeight and planMealBundle across replay without wiping storage", async () => {
    const deferredRead = createDeferred<string | null>();
    const h = makeHarness(() => deferredRead.promise);

    // Pre-hydration manual weight commit with replayUpdater preserving minted ID
    let createdWeightId = "";
    let createdWeightRecordedAt = "";
    h.runtime.commit(
      (prev) => {
        const res = engineLogManualWeight(prev, { weightKg: 81.2, date: "2026-12-26" });
        createdWeightId = res.entry.id;
        createdWeightRecordedAt = res.entry.recordedAt;
        return res.state;
      },
      (prev) =>
        engineLogManualWeight(prev, {
          weightKg: 81.2,
          date: "2026-12-26",
          id: createdWeightId,
          recordedAt: createdWeightRecordedAt,
        }).state,
    );

    // Pre-hydration planMealBundle commit with replayUpdater preserving minted entry IDs
    const bundle: FrequentMealBundle = {
      id: "bundle-oats",
      signature: "sig-oats",
      saved: false,
      title: "Oats",
      typicalHour: 8,
      timesLogged: 3,
      lastLoggedDate: "2026-12-24",
      totals: { kcal: 350, protein: 15, fat: 8, carbs: 55 },
      items: [
        {
          foodId: "pl-oats",
          name: "Oats",
          source: "polish-staples",
          servingId: "g",
          servingLabel: "g",
          servingGrams: 1,
          amount: 100,
          totalGrams: 100,
          kcal: 350,
          protein: 15,
          fat: 8,
          carbs: 55,
        },
      ],
    };
    let createdPlanEntries = createInitialFoodLogState().entries;
    h.runtime.commit(
      (prev) => {
        const res = enginePlanMealBundle(prev, { date: "2026-12-26", bundle });
        createdPlanEntries = res.entries;
        return res.state;
      },
      (prev) => engineRestoreEntries(prev, createdPlanEntries),
    );

    // Also pull a sync record before hydration finishes
    h.runtime.applyPulledSyncRecords([{ id: "pulled-w-1", weightKg: 80.5 }], new Set());

    // Nothing persisted yet while hydration is pending
    assert.equal(h.writes.length, 0);

    // Resolve disk storage with an existing persisted weight entry
    const persisted = engineLogManualWeight(createInitialFoodLogState(), {
      id: "persisted-w-1",
      weightKg: 82.0,
      date: "2026-12-20",
      recordedAt: "2026-12-20T07:00:00.000Z",
    }).state;
    deferredRead.resolve(JSON.stringify(persisted));
    await h.runtime.hydrate();
    await h.runtime.waitForPersist();

    assert.equal(h.isLoading(), false);
    const weightIds = h.getState().weightEntries.map((w) => w.id);
    assert.ok(weightIds.includes("persisted-w-1"), "existing persisted data must not be wiped");
    assert.ok(weightIds.includes(createdWeightId), "replayed weight must keep exact minted ID");
    assert.ok(weightIds.includes("pulled-w-1"), "pulled sync record must be replayed");

    assert.equal(h.getState().entries.length, 1);
    assert.equal(h.getState().entries[0]?.id, createdPlanEntries[0]?.id, "replayed plan entry must keep exact ID");
    // Only the 2 commit() mutations are enqueued to outbound sync (not the syncPull)
    assert.equal(h.diffs.length, 2);
    assert.equal(h.writes.length, 1);
    assert.equal(h.widgetSyncs.length, 1);
  });

  it("never overwrites corrupted JSON on disk, but still flushes widget and sync diffs for optimistic commits", async () => {
    const deferredRead = createDeferred<string | null>();
    const h = makeHarness(() => deferredRead.promise);

    h.runtime.commit(
      (prev) => engineLogManualWeight(prev, { id: "opt-w-1", weightKg: 79.4, date: "2026-12-26" }).state,
    );

    deferredRead.resolve("{not-valid-json");
    await h.runtime.hydrate();
    await h.runtime.waitForPersist();

    assert.equal(h.isLoading(), false);
    assert.equal(h.writes.length, 0, "corrupted storage on disk must not be overwritten");
    assert.equal(h.getState().weightEntries.length, 1);
    assert.equal(h.getState().weightEntries[0]?.id, "opt-w-1");
    assert.equal(h.widgetSyncs.length, 1, "widget must receive optimistic pre-hydration state");
    assert.equal(h.diffs.length, 1, "outbound sync queue must receive optimistic pre-hydration diff");
  });

  it("serializes concurrent persist writes so slower earlier writes cannot overwrite newer state", async () => {
    const firstWriteGate = createDeferred<void>();
    const observedOrder: number[] = [];
    let writeCount = 0;

    const h = makeHarness(
      () => Promise.resolve(null),
      async (payload) => {
        writeCount += 1;
        const callIndex = writeCount;
        if (callIndex === 2) {
          // Hold the first post-hydration commit write until released
          await firstWriteGate.promise;
        }
        const parsed = JSON.parse(payload) as FoodLogState;
        observedOrder.push(parsed.targets.kcal);
      },
    );

    await h.runtime.hydrate();
    h.runtime.commit((prev) => ({ ...prev, targets: { ...prev.targets, kcal: 2100 } }));
    h.runtime.commit((prev) => ({ ...prev, targets: { ...prev.targets, kcal: 2400 } }));

    firstWriteGate.resolve(undefined);
    await h.runtime.waitForPersist();

    assert.deepEqual(observedOrder.slice(-2), [2100, 2400]);
  });

  it("supports structured loadState and persistState drivers for ok, empty, and corrupt paths", async () => {
    let state = createInitialFoodLogState();
    const persistedStates: FoodLogState[] = [];
    const baseLoaded = { ...createInitialFoodLogState(), targets: { kcal: 1950, protein: 165, fat: 60, carbs: 185 } };

    const runtime = createFoodLogRuntime<FoodLogState, never>({
      readRaw: async () => null,
      writeRaw: async () => {
        throw new Error("writeRaw must not be called when persistState is provided");
      },
      parsePersistedState: () => null,
      loadState: async () => ({ status: "ok", state: baseLoaded }),
      persistState: async (next) => {
        persistedStates.push(next);
      },
      createInitialState: createInitialFoodLogState,
      applyServerSyncRecords: (prev) => ({ state: prev, appliedCount: 0 }),
      syncWidget: () => {},
      enqueueStateDiff: () => {},
      getState: () => state,
      setState: (next) => {
        state = next;
      },
    });

    runtime.commit((prev) => ({ ...prev, showAllHours: true }));
    await runtime.hydrate();
    await runtime.waitForPersist();

    assert.equal(state.targets.kcal, 1950);
    assert.equal(state.showAllHours, true);
    assert.equal(persistedStates.length, 1);
    assert.equal(persistedStates[0]?.targets.kcal, 1950);
    assert.equal(persistedStates[0]?.showAllHours, true);

    // Corrupt loadState must NOT overwrite storage via persistState
    let corruptWrites = 0;
    let corruptState = createInitialFoodLogState();
    const corruptRuntime = createFoodLogRuntime<FoodLogState, never>({
      readRaw: async () => null,
      writeRaw: async () => {},
      parsePersistedState: () => null,
      loadState: async () => ({ status: "corrupt" }),
      persistState: async () => {
        corruptWrites += 1;
      },
      createInitialState: createInitialFoodLogState,
      applyServerSyncRecords: (prev) => ({ state: prev, appliedCount: 0 }),
      syncWidget: () => {},
      enqueueStateDiff: () => {},
      getState: () => corruptState,
      setState: (next) => {
        corruptState = next;
      },
    });

    corruptRuntime.commit((prev) => ({ ...prev, showAllHours: true }));
    await corruptRuntime.hydrate();
    await corruptRuntime.waitForPersist();
    assert.equal(corruptWrites, 0);
    assert.equal(corruptState.showAllHours, true);

    // Empty loadState persists initial state + replayed pre-hydration commits
    const emptyPersisted: FoodLogState[] = [];
    let emptyState = createInitialFoodLogState();
    const emptyRuntime = createFoodLogRuntime<FoodLogState, never>({
      readRaw: async () => null,
      writeRaw: async () => {},
      parsePersistedState: () => null,
      loadState: async () => ({ status: "empty" }),
      persistState: async (next) => {
        emptyPersisted.push(next);
      },
      createInitialState: createInitialFoodLogState,
      applyServerSyncRecords: (prev) => ({ state: prev, appliedCount: 0 }),
      syncWidget: () => {},
      enqueueStateDiff: () => {},
      getState: () => emptyState,
      setState: (next) => {
        emptyState = next;
      },
    });

    emptyRuntime.commit((prev) => ({ ...prev, showAllHours: true }));
    await emptyRuntime.hydrate();
    await emptyRuntime.waitForPersist();
    assert.equal(emptyPersisted.length, 1);
    assert.equal(emptyPersisted[0]?.showAllHours, true);
  });

  it("resetStateWithoutSync resets to initial state, persists it, updates widget, and never enqueues sync diffs", async () => {
    const populated = engineLogManualWeight(
      {
        ...createInitialFoodLogState(),
        targets: { kcal: 1850, protein: 160, fat: 55, carbs: 175 },
        showAllHours: true,
      },
      { id: "w-populated", weightKg: 77.5, date: "2026-12-25" },
    ).state;
    const h = makeHarness(() => Promise.resolve(JSON.stringify(populated)));

    await h.runtime.hydrate();
    await h.runtime.waitForPersist();
    assert.equal(h.getState().weightEntries.length, 1);
    assert.equal(h.getState().targets.kcal, 1850);

    const writesBefore = h.writes.length;
    const widgetSyncsBefore = h.widgetSyncs.length;
    const diffsBefore = h.diffs.length;

    await h.runtime.resetStateWithoutSync();

    const initial = createInitialFoodLogState();
    assert.equal(h.isLoading(), false);
    assert.deepEqual(h.getState(), initial);
    assert.equal(h.writes.length, writesBefore + 1, "reset state must be persisted");
    assert.deepEqual(JSON.parse(h.writes.at(-1)!), initial);
    assert.equal(h.widgetSyncs.length, widgetSyncsBefore + 1, "widget must be updated with initial state");
    assert.deepEqual(h.widgetSyncs.at(-1), initial);
    assert.equal(h.diffs.length, diffsBefore, "resetStateWithoutSync must not enqueue outbound sync diffs");
  });

  it("resetStateWithoutSync discards pending pre-hydration mutations and ignores late hydration results", async () => {
    const deferredRead = createDeferred<string | null>();
    const h = makeHarness(() => deferredRead.promise);

    h.runtime.commit((prev) => engineLogManualWeight(prev, { id: "pre-w", weightKg: 80, date: "2026-12-26" }).state);
    await h.runtime.resetStateWithoutSync();

    // Late hydration resolves with stale persisted data after account deletion reset.
    const stalePersisted = engineLogManualWeight(createInitialFoodLogState(), {
      id: "stale-w",
      weightKg: 85,
      date: "2026-12-20",
    }).state;
    deferredRead.resolve(JSON.stringify(stalePersisted));
    await h.runtime.hydrate();
    await h.runtime.waitForPersist();

    assert.deepEqual(h.getState(), createInitialFoodLogState());
    assert.equal(h.diffs.length, 0);
  });

  it("resetStateWithoutSync calls wipeState when provided and propagates storage errors without reporting fake success", async () => {
    let state = engineLogManualWeight(createInitialFoodLogState(), {
      id: "w-keep-on-fail",
      weightKg: 79.1,
      date: "2026-12-26",
    }).state;
    const widgetSyncs: FoodLogState[] = [];
    let wipeCalls = 0;
    let shouldFailWipe = true;

    const runtime = createFoodLogRuntime<FoodLogState, never>({
      readRaw: async () => null,
      writeRaw: async () => {
        throw new Error("writeRaw must not be called when wipeState is provided");
      },
      parsePersistedState: () => null,
      loadState: async () => ({ status: "ok", state }),
      persistState: async () => {},
      wipeState: async () => {
        wipeCalls += 1;
        if (shouldFailWipe) {
          throw new Error("Simulated SQLite wipe failure");
        }
      },
      createInitialState: createInitialFoodLogState,
      applyServerSyncRecords: (prev) => ({ state: prev, appliedCount: 0 }),
      syncWidget: (s) => widgetSyncs.push(s),
      enqueueStateDiff: () => {},
      getState: () => state,
      setState: (next) => {
        state = next;
      },
    });

    await runtime.hydrate();
    const widgetSyncsBefore = widgetSyncs.length;

    await assert.rejects(() => runtime.resetStateWithoutSync(), /SQLite wipe failure/);
    assert.equal(wipeCalls, 1);
    assert.equal(state.weightEntries.length, 1, "in-memory state must not report fake reset on wipe failure");
    assert.equal(widgetSyncs.length, widgetSyncsBefore, "widget must not be reset when wipe fails");

    shouldFailWipe = false;
    await runtime.resetStateWithoutSync();
    assert.equal(wipeCalls, 2);
    assert.deepEqual(state, createInitialFoodLogState());
    assert.equal(widgetSyncs.length, widgetSyncsBefore + 1);
  });

  it("resetStateWithoutSync propagates writeRaw errors when wipeState is absent", async () => {
    const populated = engineLogManualWeight(createInitialFoodLogState(), {
      id: "w-raw-fail",
      weightKg: 80.2,
      date: "2026-12-26",
    }).state;
    let failWrite = false;
    const h = makeHarness(
      () => Promise.resolve(JSON.stringify(populated)),
      async () => {
        if (failWrite) throw new Error("Simulated AsyncStorage write failure");
      },
    );

    await h.runtime.hydrate();
    failWrite = true;
    await assert.rejects(() => h.runtime.resetStateWithoutSync(), /AsyncStorage write failure/);
    assert.equal(h.getState().weightEntries.length, 1);
  });

  it("ignores concurrent commits during resetStateWithoutSync so deleted data cannot be re-persisted", async () => {
    const populated = engineLogManualWeight(createInitialFoodLogState(), {
      id: "w-old",
      weightKg: 82,
      date: "2026-12-25",
    }).state;
    const deferredWipe = createDeferred<void>();
    const persistedPayloads: FoodLogState[] = [];
    let state = createInitialFoodLogState();

    const runtime = createFoodLogRuntime<FoodLogState, never>({
      readRaw: async () => JSON.stringify(populated),
      writeRaw: async (payload) => {
        persistedPayloads.push(JSON.parse(payload) as FoodLogState);
      },
      parsePersistedState: (raw) => raw as FoodLogState,
      wipeState: async () => {
        await deferredWipe.promise;
        persistedPayloads.length = 0;
      },
      createInitialState: createInitialFoodLogState,
      applyServerSyncRecords: (prev) => ({ state: prev, appliedCount: 0 }),
      syncWidget: () => {},
      enqueueStateDiff: () => {},
      getState: () => state,
      setState: (next) => {
        state = next;
      },
    });

    await runtime.hydrate();
    assert.equal(state.weightEntries.length, 1);

    const resetPromise = runtime.resetStateWithoutSync();
    // Simulate a background Health Connect commit arriving while the disk wipe is in flight.
    runtime.commit((prev) => engineLogManualWeight(prev, { id: "w-hc", weightKg: 81.5, date: "2026-12-26" }).state);

    deferredWipe.resolve();
    await resetPromise;
    await runtime.waitForPersist();

    assert.equal(state.weightEntries.length, 0);
    assert.equal(persistedPayloads.length, 0, "concurrent commit must not re-persist old state after wipe");
  });

  it("didHydrateCleanly is false on read failure/corrupt JSON and resetStateWithoutSync supports post-delete override", async () => {
    const failed = makeHarness(() => Promise.reject(new Error("read failed")));
    await failed.runtime.hydrate();
    assert.equal(failed.runtime.didHydrateCleanly(), false);
    assert.equal(failed.writes.length, 0);

    const corrupt = makeHarness(() => Promise.resolve("{bad-json"));
    await corrupt.runtime.hydrate();
    assert.equal(corrupt.runtime.didHydrateCleanly(), false);
    assert.equal(corrupt.writes.length, 0);

    const ok = makeHarness(() => Promise.resolve(null));
    await ok.runtime.hydrate();
    assert.equal(ok.runtime.didHydrateCleanly(), true);

    const base = createInitialFoodLogState();
    const override: FoodLogState = {
      ...base,
      mealMedals: {
        ...base.mealMedals,
        founderSealChecked: true,
        activatedAtDate: "2027-01-02",
      },
    };
    await ok.runtime.resetStateWithoutSync(override);
    assert.equal(ok.getState().mealMedals.founderSealChecked, true);
    assert.equal(ok.getState().mealMedals.activatedAtDate, "2027-01-02");
    assert.equal(ok.diffs.length, 0);
  });
});
