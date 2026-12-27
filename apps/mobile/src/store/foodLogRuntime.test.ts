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
});
