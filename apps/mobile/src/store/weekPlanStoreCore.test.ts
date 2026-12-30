import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createEmptyWeekPlan,
  type DateKey,
  type FoodEntry,
  type WeekPlan,
  type WeekPlanMealSnapshot,
} from "@diana/contracts";
import {
  applyWeekPlanEntries,
  confirmEntriesEaten,
  copyDayWithIds,
  copyEntriesWithIds,
  copyHour,
  createInitialFoodLogState,
  moveEntries,
  moveHour,
  removeWeekPlanEntries,
  undoWeekPlanEntries,
  updateEntry,
} from "./foodLogEngine";
import {
  createWeekPlanStore,
  WEEK_PLAN_STORAGE_KEY,
  type WeekPlanStorageLike,
  type WeekPlanUndoToken,
} from "./weekPlanStoreCore";

function makeMemoryStorage(initial?: Record<string, string>): WeekPlanStorageLike & {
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

function makeMeal(id: string, title: string, kcal = 500): WeekPlanMealSnapshot {
  return {
    id,
    title,
    sourceKind: "saved-meal",
    items: [
      {
        foodId: `food-${id}`,
        name: title,
        source: "polish-staples",
        servingId: "100g",
        servingLabel: "100 g",
        servingGrams: 100,
        amount: 2,
        totalGrams: 200,
        kcal,
        protein: 40,
        fat: 12,
        carbs: 55,
      },
    ],
    baseKcal: kcal,
    baseProtein: 40,
    baseFat: 12,
    baseCarbs: 55,
  };
}

function makePlanWithBreakfast(weekKey: DateKey, meal: WeekPlanMealSnapshot, isDraft = false): WeekPlan {
  const plan = createEmptyWeekPlan(weekKey, "2026-05-01T08:00:00.000Z");
  if (isDraft) {
    plan.isDraft = true;
  }
  plan.slots[0]!.rules.push({
    id: `rule-breakfast-${meal.id}`,
    meal,
    days: [0, 1, 2, 3, 4, 5, 6],
  });
  return plan;
}

function makeFoodEntry(overrides: Partial<FoodEntry> & Pick<FoodEntry, "id" | "date" | "hour">): FoodEntry {
  return {
    foodId: "food-generic",
    name: "Coffee",
    source: "polish-staples",
    servingId: "cup",
    servingLabel: "cup",
    servingGrams: 200,
    amount: 1,
    totalGrams: 200,
    kcal: 30,
    protein: 2,
    fat: 1,
    carbs: 3,
    loggedAt: "2026-05-04T08:00:00.000Z",
    ...overrides,
  };
}

describe("weekPlanStoreCore", () => {
  it("hydrates defensively on empty, corrupt, and partially malformed storage", async () => {
    const emptyStorage = makeMemoryStorage();
    const store1 = createWeekPlanStore(emptyStorage);
    assert.equal(store1.getSnapshot().hydrated, false);
    await store1.hydrate();
    assert.equal(store1.getSnapshot().hydrated, true);
    assert.deepEqual(store1.getSnapshot().plans, {});
    assert.deepEqual(store1.getSnapshot().drafts, {});
    assert.equal(store1.getSnapshot().lastApplyUndo, null);

    const corruptStorage = makeMemoryStorage({ [WEEK_PLAN_STORAGE_KEY]: "{bad-json" });
    const store2 = createWeekPlanStore(corruptStorage);
    await store2.hydrate();
    assert.deepEqual(store2.getSnapshot().plans, {});
    assert.deepEqual(store2.getSnapshot().drafts, {});

    const validPlan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats"));
    const validDraft = makePlanWithBreakfast("2026-05-11", makeMeal("m2", "Pancakes"), true);
    const partialStorage = makeMemoryStorage({
      [WEEK_PLAN_STORAGE_KEY]: JSON.stringify({
        plans: {
          "2026-05-04": validPlan,
          "2026-05-05": { ...validPlan, weekKey: "2026-05-05" }, // Tuesday -> invalid Monday
          "2026-05-18": { ...validPlan, weekKey: "2026-05-04" }, // key mismatch
        },
        drafts: {
          "2026-05-11": validDraft,
          "not-a-date": { broken: true },
        },
      }),
    });
    const store3 = createWeekPlanStore(partialStorage);
    await store3.hydrate();
    assert.deepEqual(Object.keys(store3.getSnapshot().plans), ["2026-05-04"]);
    assert.deepEqual(Object.keys(store3.getSnapshot().drafts), ["2026-05-11"]);
  });

  it("awaits hydrate before pre-hydration mutations so persisted plans are preserved", async () => {
    const existingPlan = makePlanWithBreakfast("2026-04-27", makeMeal("m0", "Eggs"));
    let resolveRead: (value: string | null) => void = () => {};
    const pendingRead = new Promise<string | null>((resolve) => {
      resolveRead = resolve;
    });
    const store = createWeekPlanStore({
      getItem: () => pendingRead,
      setItem: async () => {},
    });

    const hydrateTask = store.hydrate();
    const draft = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats"), true);
    const saveTask = store.saveDraft(draft);
    resolveRead(JSON.stringify({ plans: { "2026-04-27": existingPlan }, drafts: {} }));
    await Promise.all([hydrateTask, saveTask]);

    assert.ok(store.getSnapshot().plans["2026-04-27"]);
    assert.ok(store.getSnapshot().drafts["2026-05-04"]);
  });

  it("handles draft save/discard, commit + undo token lifecycle, and persistence round-trip", async () => {
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage);
    await store.hydrate();

    const draft = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats"));
    await store.saveDraft(draft);
    assert.equal(store.getSnapshot().drafts["2026-05-04"]?.isDraft, true);
    assert.equal(store.getSnapshot().plans["2026-05-04"], undefined);

    await store.discardDraft("2026-05-04");
    assert.equal(store.getSnapshot().drafts["2026-05-04"], undefined);

    await store.saveDraft(draft);
    const undoToken: WeekPlanUndoToken = {
      weekKey: "2026-05-04",
      appliedAt: "2026-05-04T07:00:00.000Z",
      addedEntryIds: ["planned-1"],
      removedEntries: [],
      previousPlan: null,
    };
    await store.commitPlan(draft, undoToken);

    assert.equal(store.getSnapshot().drafts["2026-05-04"], undefined);
    assert.equal(store.getSnapshot().plans["2026-05-04"]?.isDraft, undefined);
    const committedUndo = store.getSnapshot().lastApplyUndo;
    assert.ok(committedUndo);
    assert.equal(committedUndo.weekKey, undoToken.weekKey);
    assert.deepEqual(committedUndo.addedEntryIds, undoToken.addedEntryIds);
    assert.equal(committedUndo.committedDraft?.weekKey, "2026-05-04");

    const consumed = store.consumeUndo();
    assert.deepEqual(consumed, committedUndo);
    assert.equal(store.getSnapshot().lastApplyUndo, null);
    assert.equal(store.consumeUndo(), null);

    // clearUndo clears active token
    await store.commitPlan(draft, undoToken);
    store.clearUndo();
    assert.equal(store.getSnapshot().lastApplyUndo, null);

    // Re-hydrating a fresh store recovers live plan
    const store2 = createWeekPlanStore(storage);
    await store2.hydrate();
    assert.equal(store2.getSnapshot().plans["2026-05-04"]?.weekKey, "2026-05-04");
    assert.equal(store2.getSnapshot().lastApplyUndo, null);
  });

  it("records per-day skip overrides on live plans", async () => {
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage);
    await store.hydrate();

    const week2 = makePlanWithBreakfast("2026-04-27", makeMeal("m2", "Pancakes"));
    await store.updateLivePlan(week2);

    await store.recordPlanSlotSkip("2026-04-27", "breakfast", "2026-04-29");
    const updated = store.getSnapshot().plans["2026-04-27"];
    assert.deepEqual(updated?.slots[0]?.overrides["2026-04-29"], { kind: "skip" });

    // Unknown week or slot is a safe no-op
    await store.recordPlanSlotSkip("2026-06-01", "breakfast", "2026-06-02");
    await store.recordPlanSlotSkip("2026-04-27", "nonexistent", "2026-04-30");
    assert.equal(store.getSnapshot().plans["2026-04-27"]?.slots[0]?.overrides["2026-04-30"], undefined);
  });

  it("updates both live plans and drafts for recordPlanSlotSkip, clearPlanSlotSkip, and recordPlanSlotHandEdit", async () => {
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage);
    await store.hydrate();

    const livePlan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats", 500));
    const draftPlan = makePlanWithBreakfast("2026-05-04", makeMeal("m2", "Pancakes", 600), true);
    await store.commitPlan(livePlan, null);
    await store.saveDraft(draftPlan);

    // Full slot delete -> skip override written to BOTH live plan and draft
    await store.recordPlanSlotSkip("2026-05-04", "breakfast", "2026-05-06");
    assert.deepEqual(store.getSnapshot().plans["2026-05-04"]?.slots[0]?.overrides["2026-05-06"], { kind: "skip" });
    assert.deepEqual(store.getSnapshot().drafts["2026-05-04"]?.slots[0]?.overrides["2026-05-06"], { kind: "skip" });

    // Restoring entries -> clearPlanSlotSkip clears skip on BOTH live plan and draft
    await store.clearPlanSlotSkip("2026-05-04", "breakfast", "2026-05-06");
    assert.equal(store.getSnapshot().plans["2026-05-04"]?.slots[0]?.overrides["2026-05-06"], undefined);
    assert.equal(store.getSnapshot().drafts["2026-05-04"]?.slots[0]?.overrides["2026-05-06"], undefined);

    // Partial slot delete or hand edit -> handEdited replace override written to BOTH live plan and draft
    const remainingEntry = makeFoodEntry({
      id: "remaining-1",
      date: "2026-05-06",
      hour: 8,
      status: "planned",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      name: "Edited Oats",
      kcal: 420,
      protein: 32,
      fat: 10,
      carbs: 48,
      totalGrams: 170,
      amount: 1.7,
      servingGrams: 100,
    });
    await store.recordPlanSlotHandEdit("2026-05-04", "breakfast", "2026-05-06", [remainingEntry]);
    const liveOverride = store.getSnapshot().plans["2026-05-04"]?.slots[0]?.overrides["2026-05-06"];
    const draftOverride = store.getSnapshot().drafts["2026-05-04"]?.slots[0]?.overrides["2026-05-06"];
    assert.equal(liveOverride?.kind, "replace");
    assert.equal(liveOverride?.handEdited, true);
    assert.equal(liveOverride?.meal.items[0]?.kcal, 420);
    assert.equal(draftOverride?.kind, "replace");
    assert.equal(draftOverride?.handEdited, true);
    assert.equal(draftOverride?.meal.items[0]?.kcal, 420);
  });

  it("refuses to overwrite persisted storage when initial hydrate read failed (loadFailed guard)", async () => {
    let setItemCalls = 0;
    let removeItemCalls = 0;
    const flakyStorage: WeekPlanStorageLike = {
      getItem: async () => {
        throw new Error("Transient AsyncStorage read failure");
      },
      setItem: async () => {
        setItemCalls += 1;
      },
      removeItem: async () => {
        removeItemCalls += 1;
      },
    };

    const store = createWeekPlanStore(flakyStorage);
    await store.hydrate();
    assert.equal(store.getSnapshot().hydrated, true);

    const draft = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats"), true);
    const saved = await store.saveDraft(draft);
    assert.equal(saved, true);
    assert.equal(setItemCalls, 0, "must not overwrite persisted storage after hydrate read failure");

    await store.commitPlan(draft, null);
    assert.equal(setItemCalls, 0, "commitPlan must also respect loadFailed guard");

    // Explicit clear (account deletion) still removes persisted storage and resets guard
    await store.clear();
    assert.equal(removeItemCalls, 1);
  });

  it("validates WeekPlan before mutating state and returns false on invalid input", async () => {
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage);
    await store.hydrate();

    const invalidTuesdayPlan: WeekPlan = {
      ...makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats")),
      weekKey: "2026-05-05", // Tuesday -> invalid Monday
    };

    assert.equal(await store.saveDraft(invalidTuesdayPlan), false);
    assert.equal(await store.commitPlan(invalidTuesdayPlan, null), false);
    assert.equal(await store.updateLivePlan(invalidTuesdayPlan), false);
    assert.deepEqual(store.getSnapshot().plans, {});
    assert.deepEqual(store.getSnapshot().drafts, {});
    assert.equal(storage.data.size, 0);

    const validPlan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats"));
    assert.equal(await store.saveDraft(validPlan), true);
    assert.equal(await store.commitPlan(validPlan, null), true);
    assert.equal(await store.updateLivePlan(validPlan), true);
  });

  it("restores exact prior override on delete-then-restore (swapped override and 1-item partial delete)", async () => {
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage);
    await store.hydrate();

    const basePlan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats", 500));
    const swappedDinner = makeMeal("m-swap", "Grilled Salmon", 680);
    const dinnerSlot = basePlan.slots.find((s) => s.id === "dinner")!;
    dinnerSlot.rules.push({
      id: "rule-dinner-base",
      meal: makeMeal("m-base-dinner", "Chicken Bowl", 600),
      days: [0, 1, 2, 3, 4, 5, 6],
    });
    dinnerSlot.overrides["2026-05-07"] = {
      kind: "replace",
      meal: swappedDinner,
      handEdited: true,
    };

    await store.commitPlan(basePlan, null);

    // 1. Delete swapped dinner in Food Log -> skip with captureUndoSnapshot, then restore -> exact swapped override preserved
    await store.recordPlanSlotSkip("2026-05-04", "dinner", "2026-05-07", { captureUndoSnapshot: true });
    assert.deepEqual(
      store.getSnapshot().plans["2026-05-04"]?.slots.find((s) => s.id === "dinner")?.overrides["2026-05-07"],
      { kind: "skip" },
    );

    await store.restorePlanSlotAfterEntryRestore("2026-05-04", "dinner", "2026-05-07", []);
    const restoredDinnerOverride = store.getSnapshot().plans["2026-05-04"]?.slots.find((s) => s.id === "dinner")
      ?.overrides["2026-05-07"];
    assert.equal(restoredDinnerOverride?.kind, "replace");
    assert.equal(restoredDinnerOverride?.meal.id, "m-swap");
    assert.equal(restoredDinnerOverride?.handEdited, true);

    // 2. Partial 1-item delete on breakfast (prior override was undefined) -> handEdited override, then restore -> undefined
    const remainingBreakfastItem = makeFoodEntry({
      id: "b-remaining",
      date: "2026-05-06",
      hour: 8,
      status: "planned",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      name: "Oats",
      kcal: 250,
    });
    await store.recordPlanSlotHandEdit("2026-05-04", "breakfast", "2026-05-06", [remainingBreakfastItem], {
      captureUndoSnapshot: true,
    });
    assert.equal(
      store.getSnapshot().plans["2026-05-04"]?.slots.find((s) => s.id === "breakfast")?.overrides["2026-05-06"]?.kind,
      "replace",
    );

    await store.restorePlanSlotAfterEntryRestore("2026-05-04", "breakfast", "2026-05-06", [remainingBreakfastItem]);
    assert.equal(
      store.getSnapshot().plans["2026-05-04"]?.slots.find((s) => s.id === "breakfast")?.overrides["2026-05-06"],
      undefined,
    );
  });

  it("clears lastApplyUndo and bumps mutationVersion on recordPlanSlotSkip and recordPlanSlotHandEdit", async () => {
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage);
    await store.hydrate();

    const plan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats", 500));
    const undoToken: WeekPlanUndoToken = {
      weekKey: "2026-05-04",
      appliedAt: "2026-05-04T07:00:00.000Z",
      addedEntryIds: ["planned-1"],
      removedEntries: [],
      previousPlan: null,
    };

    const initialVersion = store.getSnapshot().mutationVersion;
    await store.commitPlan(plan, undoToken);
    const afterCommitVersion = store.getSnapshot().mutationVersion;
    assert.ok(afterCommitVersion > initialVersion);
    assert.deepEqual(store.getSnapshot().lastApplyUndo, undoToken);

    await store.recordPlanSlotSkip("2026-05-04", "breakfast", "2026-05-06");
    const afterSkipVersion = store.getSnapshot().mutationVersion;
    assert.ok(afterSkipVersion > afterCommitVersion);
    assert.equal(store.getSnapshot().lastApplyUndo, null);

    // Re-arm undo token and verify recordPlanSlotHandEdit also clears it and bumps mutationVersion
    await store.commitPlan(plan, undoToken);
    const afterReCommitVersion = store.getSnapshot().mutationVersion;
    assert.equal(store.getSnapshot().lastApplyUndo?.weekKey, undoToken.weekKey);
    assert.ok(store.getSnapshot().lastApplyUndo?.replacedDeletedId);

    const editedEntry = makeFoodEntry({
      id: "edited-1",
      date: "2026-05-07",
      hour: 8,
      status: "planned",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      name: "Oats",
      kcal: 450,
    });
    await store.recordPlanSlotHandEdit("2026-05-04", "breakfast", "2026-05-07", [editedEntry]);
    assert.ok(store.getSnapshot().mutationVersion > afterReCommitVersion);
    assert.equal(store.getSnapshot().lastApplyUndo, null);
  });
});

describe("applyWeekPlanEntries & undoWeekPlanEntries", () => {
  it("applies plan entries safely without touching eaten entries, past days, or manual planned entries", () => {
    const plan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Protein Oats", 550));
    const eatenCoffeeAtBreakfastHour = makeFoodEntry({
      id: "eaten-coffee",
      date: "2026-05-06",
      hour: 8,
      status: "eaten",
      name: "Espresso",
    });
    const manualPlannedLunch = makeFoodEntry({
      id: "manual-lunch",
      date: "2026-05-06",
      hour: 13,
      status: "planned",
      name: "Manual Salad",
    });
    const oldPlanOwnedBreakfast = makeFoodEntry({
      id: "old-plan-wed",
      date: "2026-05-06",
      hour: 8,
      status: "planned",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      name: "Old Oats",
    });

    const initialState = {
      ...createInitialFoodLogState(),
      entries: [eatenCoffeeAtBreakfastHour, manualPlannedLunch, oldPlanOwnedBreakfast],
    };

    // Today is Wednesday 2026-05-06: Mon/Tue (04, 05) are past days and must be skipped.
    const applied = applyWeekPlanEntries(initialState, plan, "2026-05-06", {
      nowIso: "2026-05-06T07:00:00.000Z",
    });

    // Wed..Sun = 5 days; Wed replaces old-plan-wed, Thu..Sun add 4 new meals.
    assert.equal(applied.diff.replaces, 1);
    assert.equal(applied.diff.adds, 4);
    assert.equal(applied.diff.keepsLogged, 1);
    assert.equal(applied.diff.keepsManualPlanned, 1);
    assert.equal(applied.addedEntryIds.length, 5);
    assert.deepEqual(
      applied.removedEntries.map((e) => e.id),
      ["old-plan-wed"],
    );

    // Eaten coffee & manual planned lunch remain untouched; no entries created for Mon/Tue.
    assert.ok(applied.nextState.entries.some((e) => e.id === "eaten-coffee"));
    assert.ok(applied.nextState.entries.some((e) => e.id === "manual-lunch"));
    assert.equal(
      applied.nextState.entries.some((e) => e.date === "2026-05-04" || e.date === "2026-05-05"),
      false,
    );

    // Immediate Undo restores exact prior entries
    const undone = undoWeekPlanEntries(applied.nextState, {
      addedEntryIds: applied.addedEntryIds,
      removedEntries: applied.removedEntries,
    });
    assert.deepEqual(undone.entries.map((e) => e.id).sort(), ["eaten-coffee", "manual-lunch", "old-plan-wed"]);
  });

  it("never deletes entries confirmed eaten after apply and does not restore replaced entries for that slot", () => {
    const plan = makePlanWithBreakfast("2026-05-04", makeMeal("m2", "Protein Pancakes", 650));
    const oldWed = makeFoodEntry({
      id: "old-wed",
      date: "2026-05-06",
      hour: 8,
      status: "planned",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      name: "Old Wed Oats",
    });
    const oldThu = makeFoodEntry({
      id: "old-thu",
      date: "2026-05-07",
      hour: 8,
      status: "planned",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      name: "Old Thu Oats",
    });

    const initialState = {
      ...createInitialFoodLogState(),
      entries: [oldWed, oldThu],
    };

    const applied = applyWeekPlanEntries(initialState, plan, "2026-05-06", {
      nowIso: "2026-05-06T07:00:00.000Z",
    });

    const wedNewEntry = applied.nextState.entries.find((e) => e.date === "2026-05-06" && e.planSlotId === "breakfast");
    assert.ok(wedNewEntry);

    // User confirms Wednesday's new breakfast as eaten before tapping Undo
    const afterEatingWed = confirmEntriesEaten(applied.nextState, [wedNewEntry.id]);

    const undone = undoWeekPlanEntries(afterEatingWed, {
      addedEntryIds: applied.addedEntryIds,
      removedEntries: applied.removedEntries,
    });

    // Wednesday's eaten entry MUST stay, and old-wed MUST NOT be resurrected alongside it.
    assert.ok(undone.entries.some((e) => e.id === wedNewEntry.id && e.status === "eaten"));
    assert.equal(
      undone.entries.some((e) => e.id === "old-wed"),
      false,
    );

    // Thursday's untouched planned entry IS undone and old-thu IS restored.
    assert.ok(undone.entries.some((e) => e.id === "old-thu"));
    // Fri/Sat/Sun newly added entries are removed.
    assert.equal(undone.entries.length, 2);
  });

  it("does not resurrect a plan slot after recordPlanSlotSkip is applied", async () => {
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage);
    const plan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats", 500));
    await store.commitPlan(plan, null);

    const firstApply = applyWeekPlanEntries(createInitialFoodLogState(), plan, "2026-05-06");
    assert.equal(
      firstApply.nextState.entries.some((e) => e.date === "2026-05-06" && e.planSlotId === "breakfast"),
      true,
    );

    // Simulate user deleting Wed breakfast in Food Log -> recordPlanSlotSkip
    await store.recordPlanSlotSkip("2026-05-04", "breakfast", "2026-05-06");
    const updatedPlan = store.getSnapshot().plans["2026-05-04"]!;

    const secondApply = applyWeekPlanEntries(firstApply.nextState, updatedPlan, "2026-05-06");
    assert.equal(
      secondApply.nextState.entries.some((e) => e.date === "2026-05-06" && e.planSlotId === "breakfast"),
      false,
    );
    assert.equal(
      secondApply.nextState.entries.some((e) => e.date === "2026-05-07" && e.planSlotId === "breakfast"),
      true,
    );
  });

  it("never deletes hand-edited entries on Undo when appliedFingerprints are provided", () => {
    const plan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Protein Oats", 500));
    const oldWed = makeFoodEntry({
      id: "old-wed",
      date: "2026-05-06",
      hour: 8,
      status: "planned",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      name: "Old Wed Oats",
    });
    const oldThu = makeFoodEntry({
      id: "old-thu",
      date: "2026-05-07",
      hour: 8,
      status: "planned",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      name: "Old Thu Oats",
    });

    const initialState = {
      ...createInitialFoodLogState(),
      entries: [oldWed, oldThu],
    };

    const applied = applyWeekPlanEntries(initialState, plan, "2026-05-06", {
      nowIso: "2026-05-06T07:00:00.000Z",
    });
    assert.equal(applied.appliedFingerprints.length, 5);

    const wedNewEntry = applied.nextState.entries.find((e) => e.date === "2026-05-06" && e.planSlotId === "breakfast");
    assert.ok(wedNewEntry);

    // User hand-edits Wednesday's portion (still planned, not yet eaten)
    const afterHandEdit = updateEntry(applied.nextState, wedNewEntry.id, { amount: 3 });

    const undone = undoWeekPlanEntries(afterHandEdit, {
      addedEntryIds: applied.addedEntryIds,
      removedEntries: applied.removedEntries,
      appliedFingerprints: applied.appliedFingerprints,
    });

    // Wednesday's hand-edited entry MUST survive Undo, and old-wed MUST NOT be resurrected alongside it.
    const survivingWed = undone.entries.find((e) => e.id === wedNewEntry.id);
    assert.ok(survivingWed);
    assert.equal(survivingWed.amount, 3);
    assert.equal(
      undone.entries.some((e) => e.id === "old-wed"),
      false,
    );

    // Thursday's untouched entry IS undone and old-thu IS restored.
    assert.ok(undone.entries.some((e) => e.id === "old-thu"));
    assert.equal(undone.entries.length, 2);
  });

  it("strips planWeekKey and planSlotId on copy and cross-day move, while preserving them on same-day move", () => {
    const linked = makeFoodEntry({
      id: "plan-entry-1",
      date: "2026-05-06",
      hour: 8,
      status: "planned",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      name: "Oats",
    });
    const baseState = {
      ...createInitialFoodLogState(),
      entries: [linked],
    };

    // copyEntriesWithIds strips plan links
    const copiedEntries = copyEntriesWithIds(baseState, ["plan-entry-1"], "2026-05-07", 9);
    const clonedEntry = copiedEntries.state.entries.find((e) => e.id === copiedEntries.createdIds[0]);
    assert.ok(clonedEntry);
    assert.equal(clonedEntry.planWeekKey, undefined);
    assert.equal(clonedEntry.planSlotId, undefined);

    // copyDayWithIds strips plan links
    const copiedDay = copyDayWithIds(baseState, "2026-05-06", "2026-05-08");
    const clonedDayEntry = copiedDay.state.entries.find((e) => e.id === copiedDay.createdIds[0]);
    assert.ok(clonedDayEntry);
    assert.equal(clonedDayEntry.planWeekKey, undefined);
    assert.equal(clonedDayEntry.planSlotId, undefined);

    // copyHour strips plan links
    const copiedHourState = copyHour(baseState, "2026-05-06", 8, "2026-05-06", 10);
    const clonedHourEntry = copiedHourState.entries.find((e) => e.id !== "plan-entry-1");
    assert.ok(clonedHourEntry);
    assert.equal(clonedHourEntry.planWeekKey, undefined);
    assert.equal(clonedHourEntry.planSlotId, undefined);

    // Same-day moveEntries preserves plan links
    const sameDayMoved = moveEntries(baseState, ["plan-entry-1"], "2026-05-06", 9);
    assert.equal(sameDayMoved.entries[0]?.planWeekKey, "2026-05-04");
    assert.equal(sameDayMoved.entries[0]?.planSlotId, "breakfast");

    // Cross-day moveEntries strips plan links
    const crossDayMoved = moveEntries(baseState, ["plan-entry-1"], "2026-05-07", "keep");
    assert.equal(crossDayMoved.entries[0]?.date, "2026-05-07");
    assert.equal(crossDayMoved.entries[0]?.planWeekKey, undefined);
    assert.equal(crossDayMoved.entries[0]?.planSlotId, undefined);

    // Cross-day moveHour strips plan links
    const crossDayHourMoved = moveHour(baseState, "2026-05-06", 8, "2026-05-07", 9);
    assert.equal(crossDayHourMoved.entries[0]?.date, "2026-05-07");
    assert.equal(crossDayHourMoved.entries[0]?.planWeekKey, undefined);
    assert.equal(crossDayHourMoved.entries[0]?.planSlotId, undefined);

    // Cross-day updateEntry strips plan links
    const crossDayEdited = updateEntry(baseState, "plan-entry-1", { date: "2026-05-07" });
    assert.equal(crossDayEdited.entries[0]?.date, "2026-05-07");
    assert.equal(crossDayEdited.entries[0]?.planWeekKey, undefined);
    assert.equal(crossDayEdited.entries[0]?.planSlotId, undefined);
  });

  it("removeWeekPlanEntries removes uneaten and missed past planned entries while keeping eaten entries intact", () => {
    const missedPastPlanned = makeFoodEntry({
      id: "plan-past-missed",
      date: "2026-05-04",
      hour: 8,
      status: "planned",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      name: "Missed Monday Oats",
    });
    const futurePlanned = makeFoodEntry({
      id: "plan-future",
      date: "2026-05-08",
      hour: 13,
      status: "planned",
      planWeekKey: "2026-05-04",
      planSlotId: "lunch",
      name: "Planned Friday Chicken",
    });
    const eatenPlanEntry = makeFoodEntry({
      id: "plan-eaten",
      date: "2026-05-05",
      hour: 8,
      status: "eaten",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      name: "Eaten Tuesday Oats",
    });
    const otherWeekPlanned = makeFoodEntry({
      id: "other-week-plan",
      date: "2026-05-11",
      hour: 8,
      status: "planned",
      planWeekKey: "2026-05-11",
      planSlotId: "breakfast",
      name: "Next Week Oats",
    });
    const manualPlanned = makeFoodEntry({
      id: "manual-planned",
      date: "2026-05-06",
      hour: 18,
      status: "planned",
      name: "Manual Dinner",
    });

    const initialState = {
      ...createInitialFoodLogState(),
      entries: [missedPastPlanned, futurePlanned, eatenPlanEntry, otherWeekPlanned, manualPlanned],
    };

    const result = removeWeekPlanEntries(initialState, "2026-05-04");
    assert.equal(result.keptEatenCount, 1);
    assert.deepEqual(result.removedEntries.map((e) => e.id).sort(), ["plan-future", "plan-past-missed"]);
    assert.deepEqual(result.nextState.entries.map((e) => e.id).sort(), [
      "manual-planned",
      "other-week-plan",
      "plan-eaten",
    ]);

    // Removing a week with no uneaten entries returns same state reference and accurate keptEatenCount
    const secondPass = removeWeekPlanEntries(result.nextState, "2026-05-04");
    assert.equal(secondPass.nextState, result.nextState);
    assert.deepEqual(secondPass.removedEntries, []);
    assert.equal(secondPass.keptEatenCount, 1);
  });
});

describe("weekPlanStoreCore (Spec 0145 management, soft-delete, onboarding)", () => {
  it("stamps preAdd: true on draft overrides (preserving preAdd: false starter skips), snapshots committedSlots, and archives a replaced live plan", async () => {
    let nowIso = "2026-05-04T09:00:00.000Z";
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage, { now: () => nowIso });
    await store.hydrate();

    const firstDraft = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats", 500), true);
    firstDraft.slots[0]!.overrides["2026-05-04"] = { kind: "skip", preAdd: false };
    firstDraft.slots[0]!.overrides["2026-05-05"] = { kind: "skip" };
    firstDraft.slots[0]!.overrides["2026-05-06"] = {
      kind: "replace",
      meal: makeMeal("m-swap", "Eggs", 480),
    };
    await store.commitPlan(firstDraft, null);

    const committed = store.getSnapshot().plans["2026-05-04"]!;
    assert.equal(committed.slots[0]?.overrides["2026-05-04"]?.preAdd, false);
    assert.equal(committed.slots[0]?.overrides["2026-05-05"]?.preAdd, true);
    assert.equal(committed.slots[0]?.overrides["2026-05-06"]?.preAdd, true);
    assert.ok(committed.committedSlots);
    assert.equal(committed.committedSlots[0]?.overrides["2026-05-04"]?.preAdd, false);
    assert.equal(committed.committedSlots[0]?.overrides["2026-05-06"]?.preAdd, true);
    assert.equal(store.getSnapshot().deletedPlans.length, 0);

    // Replacing an existing live plan archives the previous live plan with reason "replaced"
    nowIso = "2026-05-04T10:00:00.000Z";
    const replacementDraft = makePlanWithBreakfast("2026-05-04", makeMeal("m2", "Pancakes", 600), true);
    await store.commitPlan(replacementDraft, null);

    assert.equal(store.getSnapshot().plans["2026-05-04"]?.slots[0]?.rules[0]?.meal.title, "Pancakes");
    assert.equal(store.getSnapshot().deletedPlans.length, 1);
    assert.equal(store.getSnapshot().deletedPlans[0]?.reason, "replaced");
    assert.equal(store.getSnapshot().deletedPlans[0]?.plan.slots[0]?.rules[0]?.meal.title, "Oats");
  });

  it("H5: undoLastApply restores committed draft and removes phantom replaced entry; draft overwrites archive existing drafts", async () => {
    let nowIso = "2026-05-04T09:00:00.000Z";
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage, { now: () => nowIso });
    await store.hydrate();

    // 1. Commit fresh draft -> Undo restores the draft and clears live plan
    const draft1 = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats", 500), true);
    await store.saveDraft(draft1);
    await store.commitPlan(draft1, {
      weekKey: "2026-05-04",
      appliedAt: nowIso,
      addedEntryIds: ["e-1"],
      removedEntries: [],
      previousPlan: null,
    });
    assert.equal(store.getSnapshot().drafts["2026-05-04"], undefined);
    assert.ok(store.getSnapshot().plans["2026-05-04"]);

    const undone1 = await store.undoLastApply();
    assert.ok(undone1);
    assert.equal(store.getSnapshot().plans["2026-05-04"], undefined);
    assert.equal(store.getSnapshot().drafts["2026-05-04"]?.slots[0]?.rules[0]?.meal.title, "Oats");
    assert.equal(store.getSnapshot().lastApplyUndo, null);
    assert.equal(store.getSnapshot().deletedPlans.length, 0);

    // 2. Commit live plan, then replace it with a new draft -> Undo restores BOTH previous live plan & new draft AND removes phantom "replaced" entry
    await store.commitPlan(draft1, null);
    const livePlanBefore = store.getSnapshot().plans["2026-05-04"]!;
    nowIso = "2026-05-04T10:00:00.000Z";
    const draft2 = makePlanWithBreakfast("2026-05-04", makeMeal("m2", "Pancakes", 600), true);
    await store.saveDraft(draft2);
    await store.commitPlan(draft2, {
      weekKey: "2026-05-04",
      appliedAt: nowIso,
      addedEntryIds: ["e-2"],
      removedEntries: [],
      previousPlan: livePlanBefore,
    });
    assert.equal(store.getSnapshot().deletedPlans.length, 1);
    assert.equal(store.getSnapshot().deletedPlans[0]?.reason, "replaced");

    const undone2 = await store.undoLastApply();
    assert.ok(undone2);
    assert.equal(store.getSnapshot().plans["2026-05-04"]?.slots[0]?.rules[0]?.meal.title, "Oats");
    assert.equal(store.getSnapshot().drafts["2026-05-04"]?.slots[0]?.rules[0]?.meal.title, "Pancakes");
    assert.equal(store.getSnapshot().deletedPlans.length, 0);

    // 3. saveDraft with archiveExistingDraft: true archives the previous draft
    nowIso = "2026-05-04T11:00:00.000Z";
    const draft3 = makePlanWithBreakfast("2026-05-04", makeMeal("m3", "Toast", 450), true);
    await store.saveDraft(draft3, { archiveExistingDraft: true });
    assert.equal(store.getSnapshot().drafts["2026-05-04"]?.slots[0]?.rules[0]?.meal.title, "Toast");
    assert.equal(store.getSnapshot().deletedPlans.length, 1);
    assert.equal(store.getSnapshot().deletedPlans[0]?.plan.slots[0]?.rules[0]?.meal.title, "Pancakes");

    // 4. removePlanFromFoodLog when a draft already exists archives the old draft
    nowIso = "2026-05-04T12:00:00.000Z";
    await store.removePlanFromFoodLog("2026-05-04");
    assert.equal(store.getSnapshot().plans["2026-05-04"], undefined);
    assert.equal(store.getSnapshot().drafts["2026-05-04"]?.slots[0]?.rules[0]?.meal.title, "Oats");
    assert.equal(store.getSnapshot().deletedPlans.length, 2);
    assert.equal(store.getSnapshot().deletedPlans[0]?.reason, "replaced");
    assert.equal(store.getSnapshot().deletedPlans[0]?.plan.slots[0]?.rules[0]?.meal.title, "Toast");

    // 5. restoreDeletedPlan overwriting an existing draft archives the old draft
    const pancakesDeletedId = store
      .getSnapshot()
      .deletedPlans.find((d) => d.plan.slots[0]?.rules[0]?.meal.title === "Pancakes")!.id;
    nowIso = "2026-05-04T13:00:00.000Z";
    const restoreRes = await store.restoreDeletedPlan(pancakesDeletedId, { overwriteTarget: true });
    assert.equal(restoreRes.status, "restored");
    assert.equal(store.getSnapshot().drafts["2026-05-04"]?.slots[0]?.rules[0]?.meal.title, "Pancakes");
    assert.equal(store.getSnapshot().deletedPlans[0]?.reason, "replaced");
    assert.equal(store.getSnapshot().deletedPlans[0]?.plan.slots[0]?.rules[0]?.meal.title, "Oats");
  });

  it("renamePlan updates live and draft titles and clears title on empty or whitespace string", async () => {
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage);
    await store.hydrate();

    const livePlan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats"));
    const draftPlan = makePlanWithBreakfast("2026-05-11", makeMeal("m2", "Eggs"), true);
    await store.commitPlan(livePlan, null);
    await store.saveDraft(draftPlan);

    assert.equal(await store.renamePlan("2026-05-04", "  Cut Week 1  "), true);
    assert.equal(store.getSnapshot().plans["2026-05-04"]?.title, "Cut Week 1");

    assert.equal(await store.renamePlan("2026-05-11", "Travel Draft"), true);
    assert.equal(store.getSnapshot().drafts["2026-05-11"]?.title, "Travel Draft");

    assert.equal(await store.renamePlan("2026-05-04", "   "), true);
    assert.equal(store.getSnapshot().plans["2026-05-04"]?.title, undefined);

    assert.equal(await store.renamePlan("2026-06-01", "Missing"), false);
  });

  it("removePlanFromFoodLog demotes live plan to draft without adding to deletedPlans", async () => {
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage);
    await store.hydrate();

    const livePlan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats"));
    await store.commitPlan(livePlan, null);

    const demoted = await store.removePlanFromFoodLog("2026-05-04");
    assert.ok(demoted);
    assert.equal(demoted.isDraft, true);
    assert.equal(store.getSnapshot().plans["2026-05-04"], undefined);
    assert.equal(store.getSnapshot().drafts["2026-05-04"]?.isDraft, true);
    assert.equal(store.getSnapshot().deletedPlans.length, 0);

    // Calling again on non-live week returns null
    assert.equal(await store.removePlanFromFoodLog("2026-05-04"), null);
  });

  it("supports deletePlan, undoDeletePlan, restoreDeletedPlan (conflict + overwrite), and 7-day TTL pruning", async () => {
    let nowIso = "2026-05-04T12:00:00.000Z";
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage, { now: () => nowIso });
    await store.hydrate();

    const livePlan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats"));
    await store.commitPlan(livePlan, null);

    const deleted = await store.deletePlan("2026-05-04");
    assert.ok(deleted);
    assert.equal(deleted.reason, "deleted");
    assert.equal(store.getSnapshot().plans["2026-05-04"], undefined);
    assert.equal(store.getSnapshot().deletedPlans.length, 1);

    // Immediate undoDeletePlan restores back to live plans
    const undone = await store.undoDeletePlan(deleted.id, true);
    assert.equal(undone, true);
    assert.ok(store.getSnapshot().plans["2026-05-04"]);
    assert.equal(store.getSnapshot().plans["2026-05-04"]?.isDraft, undefined);
    assert.equal(store.getSnapshot().deletedPlans.length, 0);

    // Delete again and restore safely as draft (Not in Food Log yet)
    const deletedAgain = await store.deletePlan("2026-05-04");
    assert.ok(deletedAgain);
    const restored = await store.restoreDeletedPlan(deletedAgain.id);
    assert.equal(restored.status, "restored");
    if (restored.status === "restored") {
      assert.equal(restored.plan.isDraft, true);
    }
    assert.equal(store.getSnapshot().plans["2026-05-04"], undefined);
    assert.equal(store.getSnapshot().drafts["2026-05-04"]?.isDraft, true);
    assert.equal(store.getSnapshot().deletedPlans.length, 0);

    // Conflict detection when target week is occupied, and overwriteTarget archiving replaced live plan
    await store.commitPlan(makePlanWithBreakfast("2026-05-04", makeMeal("m-new", "Eggs")), null);
    const deletedOld = await store.deletePlan("2026-05-04");
    assert.ok(deletedOld);
    await store.commitPlan(makePlanWithBreakfast("2026-05-04", makeMeal("m-occupier", "Toast")), null);

    const conflict = await store.restoreDeletedPlan(deletedOld.id);
    assert.deepEqual(conflict, { status: "conflict", existingWeekKey: "2026-05-04" });

    const overwritten = await store.restoreDeletedPlan(deletedOld.id, { overwriteTarget: true });
    assert.equal(overwritten.status, "restored");
    assert.equal(store.getSnapshot().plans["2026-05-04"], undefined);
    assert.equal(store.getSnapshot().drafts["2026-05-04"]?.slots[0]?.rules[0]?.meal.title, "Eggs");
    assert.equal(store.getSnapshot().deletedPlans.length, 1);
    assert.equal(store.getSnapshot().deletedPlans[0]?.reason, "replaced");
    assert.equal(store.getSnapshot().deletedPlans[0]?.plan.slots[0]?.rules[0]?.meal.title, "Toast");

    // 7-day TTL pruning on hydrate
    const futureStore = createWeekPlanStore(storage, { now: () => "2026-05-12T12:00:00.000Z" });
    await futureStore.hydrate();
    assert.equal(futureStore.getSnapshot().deletedPlans.length, 0);
  });

  it("deletePlan on a week with BOTH live plan and draft archives both into deletedPlans", async () => {
    const storage = makeMemoryStorage();
    const store = createWeekPlanStore(storage, { now: () => "2026-05-04T12:00:00.000Z" });
    await store.hydrate();

    const livePlan = makePlanWithBreakfast("2026-05-04", makeMeal("m-live", "Live Oats"));
    const draftPlan = makePlanWithBreakfast("2026-05-04", makeMeal("m-draft", "Draft Pancakes"), true);
    await store.commitPlan(livePlan, null);
    await store.saveDraft(draftPlan);

    const primary = await store.deletePlan("2026-05-04");
    assert.ok(primary);
    assert.equal(primary.plan.slots[0]?.rules[0]?.meal.title, "Live Oats");
    assert.equal(store.getSnapshot().plans["2026-05-04"], undefined);
    assert.equal(store.getSnapshot().drafts["2026-05-04"], undefined);
    assert.equal(store.getSnapshot().deletedPlans.length, 2);
    const archivedTitles = store
      .getSnapshot()
      .deletedPlans.map((entry) => entry.plan.slots[0]?.rules[0]?.meal.title)
      .sort();
    assert.deepEqual(archivedTitles, ["Draft Pancakes", "Live Oats"]);
  });

  it("persists hasSeenPostCommitOnboarding, defaults to true for legacy live plans, and resets on clear", async () => {
    // 1. Fresh empty storage -> false
    const emptyStorage = makeMemoryStorage();
    const freshStore = createWeekPlanStore(emptyStorage);
    await freshStore.hydrate();
    assert.equal(freshStore.getSnapshot().hasSeenPostCommitOnboarding, false);

    await freshStore.markPostCommitOnboardingSeen();
    assert.equal(freshStore.getSnapshot().hasSeenPostCommitOnboarding, true);

    const reloaded = createWeekPlanStore(emptyStorage);
    await reloaded.hydrate();
    assert.equal(reloaded.getSnapshot().hasSeenPostCommitOnboarding, true);

    // clear() resets deletedPlans and hasSeenPostCommitOnboarding
    await reloaded.clear();
    assert.equal(reloaded.getSnapshot().hasSeenPostCommitOnboarding, false);
    assert.deepEqual(reloaded.getSnapshot().deletedPlans, []);

    // 2. Legacy payload with live plans and no hasSeenPostCommitOnboarding field -> migrates to true
    const legacyPlan = makePlanWithBreakfast("2026-05-04", makeMeal("m1", "Oats"));
    const legacyStorage = makeMemoryStorage({
      [WEEK_PLAN_STORAGE_KEY]: JSON.stringify({
        plans: { "2026-05-04": legacyPlan },
        drafts: {},
      }),
    });
    const migratedStore = createWeekPlanStore(legacyStorage);
    await migratedStore.hydrate();
    assert.equal(migratedStore.getSnapshot().hasSeenPostCommitOnboarding, true);
  });
});
