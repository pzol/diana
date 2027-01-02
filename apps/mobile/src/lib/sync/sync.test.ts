import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BAKERS_RECIPE_TEMPLATES,
  createInitialMealMedalState,
  DEFAULT_DASHBOARD_CARD_ORDER,
  DIANA_API_VERSION_HEADER,
  evaluateMealMedalRoll,
  MEAL_MEDAL_SYNC_RECORD_ID,
  SyncPushRequestSchema,
  SyncRecordEnvelopeSchema,
  type BodyFatEntry,
  type BowelEntry,
  type FoodEntry,
  type FoodItem,
  type FoodPhoto,
  type GoalPlan,
  type LeanBodyMassEntry,
  type Recipe,
  type SavedMeal,
  type StandardRecipe,
  type SyncPushRequest,
  type SyncRecordEnvelope,
  type WeeklyReviewClaimRecord,
  type WeeklyReviewFocusRecord,
  type WeightEntry,
  type SyncServerRecord,
} from "@diana/contracts";
import {
  addFoodPhoto,
  claimWeeklyReview,
  createInitialFoodLogState,
  deleteBowelEntry,
  dismissWeeklyReview,
  logBowelEntry,
  removeFoodPhoto,
  reorderDashboardCards,
  setAlcoholTrackingStartDate,
  setDashboardCardVisible,
  setShowBowelTracking,
  setStoreAiFoodPhotos,
  updateBowelEntry,
  type FoodLogState,
} from "../../store/foodLogEngine";
import { diffFoodLogState, hasSyncableUserData, snapshotAllSyncRecords } from "./syncDiff";
import { applyServerSyncRecords } from "./syncPull";
import {
  BACKFILLED_KEY,
  KEEPALIVE_MAX_BATCH_BYTES,
  LAST_SERVER_SEQ_KEY,
  MAX_BATCH_BYTES,
  OWNER_ID_KEY,
  PULL_COOLDOWN_MS,
  SYNC_CAPS_KEY,
  SyncEngine,
  utf8ByteLength,
} from "./syncEngine";
import { CHUNK_SIZE, MAX_CHUNK_BYTES, SyncOutboxQueue, type KeyValueStorage } from "./syncQueue";

function createMemoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItem(key: string) {
      return data.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      data.set(key, value);
    },
    async removeItem(key: string) {
      data.delete(key);
    },
    async getAllKeys() {
      return Array.from(data.keys());
    },
  };
}

function makeCounterId(prefix = "mut"): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `${prefix}-${n}`;
  };
}

function sampleFoodEntry(id: string, kcal = 250): FoodEntry {
  return {
    id,
    date: "2026-12-25",
    hour: 8,
    foodId: `food-${id}`,
    name: `Owsianka ${id}`,
    source: "polish-staples",
    servingId: "100g",
    servingLabel: "100 g",
    servingGrams: 100,
    amount: 1,
    totalGrams: 100,
    kcal,
    protein: 10,
    fat: 5,
    carbs: 40,
    loggedAt: "2026-12-25T08:00:00.000Z",
    status: "eaten",
  };
}

function sampleWeightEntry(id: string, weightKg = 78.4): WeightEntry {
  return {
    id,
    date: "2026-12-25",
    weightKg,
    recordedAt: "2026-12-25T07:00:00.000Z",
    source: "manual",
  };
}

function sampleBodyFatEntry(id: string, percentage = 16.5): BodyFatEntry {
  return {
    id,
    date: "2026-12-25",
    percentage,
    recordedAt: "2026-12-25T07:05:00.000Z",
    source: "health-connect",
  };
}

function sampleLeanMassEntry(id: string, massKg = 65.2): LeanBodyMassEntry {
  return {
    id,
    date: "2026-12-25",
    massKg,
    recordedAt: "2026-12-25T07:05:00.000Z",
    source: "health-connect",
  };
}

function sampleCustomFood(id: string): FoodItem {
  return {
    id,
    name: `Custom ${id}`,
    source: "custom",
    per100g: { kcal: 200, protein: 20, fat: 5, carbs: 18 },
    servings: [{ id: "100g", label: "100 g", grams: 100 }],
    defaultServingId: "100g",
    defaultAmount: 1,
  };
}

function sampleSavedMeal(id: string): SavedMeal {
  return {
    id,
    title: `Meal ${id}`,
    typicalHour: 8,
    items: [
      {
        id: `item-${id}`,
        foodId: `food-${id}`,
        name: `Custom ${id}`,
        source: "custom",
        servingId: "100g",
        servingLabel: "100 g",
        servingGrams: 100,
        amount: 1,
        totalGrams: 100,
        kcal: 200,
        protein: 20,
        fat: 5,
        carbs: 18,
      },
    ],
    updatedAt: "2026-12-25T08:00:00.000Z",
  };
}

function sampleGoalPlan(): GoalPlan {
  return {
    currentWeightKg: 80,
    targetWeightKg: 75,
    targetDate: "2027-03-05",
    priority: "high-protein",
    activityLevel: "moderate",
    estimatedMaintenanceKcal: 2650,
    weeklyRateKg: -0.5,
    dailyDeltaKcal: -550,
    plannedTargets: { kcal: 2100, protein: 170, fat: 65, carbs: 210 },
    updatedAt: "2026-12-25T08:00:00.000Z",
  };
}

function makeEnvelope(
  overrides: Partial<SyncRecordEnvelope> & Pick<SyncRecordEnvelope, "entityType" | "recordId" | "mutationId">,
): SyncRecordEnvelope {
  const op = overrides.op ?? "upsert";
  return {
    ownerId: overrides.ownerId ?? "owner-1",
    updatedAt: overrides.updatedAt ?? "2026-12-25T08:00:00.000Z",
    ...(overrides.dateKey ? { dateKey: overrides.dateKey } : {}),
    ...(op === "upsert" ? { payload: overrides.payload ?? { ok: true } } : {}),
    ...overrides,
    op,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("syncDiff", () => {
  const ownerId = "owner-uuid-1";
  const nowIso = "2026-12-25T09:00:00.000Z";

  it("returns empty diff for identical or unchanged state", () => {
    const s1 = createInitialFoodLogState();
    const s2: FoodLogState = { ...s1, entries: [...s1.entries], targets: { ...s1.targets } };
    assert.deepEqual(diffFoodLogState(s1, s1, ownerId, nowIso, makeCounterId()), []);
    assert.deepEqual(diffFoodLogState(s1, s2, ownerId, nowIso, makeCounterId()), []);
  });

  it("emits upserts, edits, deletes, and singleton changes with ownerId attached", () => {
    const entry1 = sampleFoodEntry("e1", 300);
    const entry2 = sampleFoodEntry("e2", 400);
    const prev: FoodLogState = {
      ...createInitialFoodLogState(),
      entries: [entry1, entry2],
      weightEntries: [sampleWeightEntry("w1", 80)],
      goalPlan: sampleGoalPlan(),
    };
    const next: FoodLogState = {
      ...prev,
      // e1 edited, e2 deleted, e3 added
      entries: [{ ...entry1, kcal: 350 }, sampleFoodEntry("e3", 500)],
      // weight unchanged
      bodyFatEntries: [sampleBodyFatEntry("bf1")],
      leanBodyMassEntries: [sampleLeanMassEntry("lbm1")],
      savedMeals: [sampleSavedMeal("sm1")],
      customFoods: [sampleCustomFood("cf1")],
      targets: { ...prev.targets, kcal: 2100 },
      goalPlan: undefined,
      timelineStartHour: 7,
      hiddenMealSignatures: ["sig-1"],
    };

    const records = diffFoodLogState(prev, next, ownerId, nowIso, makeCounterId());

    for (const rec of records) {
      assert.equal(rec.ownerId, ownerId);
      assert.equal(rec.updatedAt, nowIso);
      assert.equal(SyncRecordEnvelopeSchema.safeParse(rec).success, true);
    }

    const byKey = new Map(records.map((r) => [`${r.entityType}:${r.recordId}`, r]));
    assert.equal(byKey.get("food_entry:e1")?.op, "upsert");
    assert.equal(byKey.get("food_entry:e1")?.dateKey, "2026-12-25");
    assert.equal(byKey.get("food_entry:e1")?.payload?.kcal, 350);
    assert.equal(byKey.get("food_entry:e3")?.op, "upsert");
    assert.equal(byKey.get("food_entry:e2")?.op, "delete");
    assert.equal(byKey.get("food_entry:e2")?.payload, undefined);
    assert.equal(byKey.has("weight_entry:w1"), false);
    assert.equal(byKey.get("body_fat_entry:bf1")?.op, "upsert");
    assert.equal(byKey.get("body_fat_entry:bf1")?.dateKey, "2026-12-25");
    assert.equal(byKey.get("lean_body_mass_entry:lbm1")?.op, "upsert");
    assert.equal(byKey.get("saved_meal:sm1")?.op, "upsert");
    assert.equal(byKey.get("custom_food:cf1")?.op, "upsert");
    assert.equal(byKey.get("daily_targets:singleton")?.op, "upsert");
    assert.equal(byKey.get("daily_targets:singleton")?.payload?.kcal, 2100);
    assert.equal(byKey.get("goal_plan:singleton")?.op, "delete");
    assert.equal(byKey.get("preferences:singleton")?.op, "upsert");
    assert.equal(byKey.get("preferences:singleton")?.payload?.timelineStartHour, 7);
    assert.deepEqual(byKey.get("preferences:singleton")?.payload?.hiddenMealSignatures, ["sig-1"]);
  });

  it("snapshots all syncable records for backfill", () => {
    const empty = createInitialFoodLogState();
    assert.equal(hasSyncableUserData(empty), false);

    const populated: FoodLogState = {
      ...empty,
      entries: [sampleFoodEntry("e1")],
      weightEntries: [sampleWeightEntry("w1")],
      bodyFatEntries: [sampleBodyFatEntry("bf1")],
      leanBodyMassEntries: [sampleLeanMassEntry("lbm1")],
      savedMeals: [sampleSavedMeal("sm1")],
      customFoods: [sampleCustomFood("cf1")],
      goalPlan: sampleGoalPlan(),
    };
    assert.equal(hasSyncableUserData(populated), true);

    const snapshot = snapshotAllSyncRecords(populated, ownerId, nowIso, makeCounterId());
    assert.equal(snapshot.length, 9);
    for (const rec of snapshot) {
      assert.equal(rec.ownerId, ownerId);
      assert.equal(rec.op, "upsert");
      assert.equal(SyncRecordEnvelopeSchema.safeParse(rec).success, true);
    }
  });
});

describe("applyServerSyncRecords", () => {
  type EntityType = SyncServerRecord["entityType"];

  function serverUpsert(
    entityType: EntityType,
    item: object,
    recordId = (item as { id: string }).id,
  ): SyncServerRecord {
    return {
      ownerId: "owner-1",
      entityType,
      recordId,
      op: "upsert",
      dateKey: null,
      payload: { ...item },
      clientUpdatedAt: "2026-12-25T08:00:00.000Z",
      serverSeq: 1,
      deviceId: "device-2",
      updatedAt: "2026-12-25T08:00:00.000Z",
    };
  }

  function serverDelete(entityType: EntityType, recordId: string): SyncServerRecord {
    return { ...serverUpsert(entityType, {}, recordId), op: "delete", payload: null };
  }

  function ids(list: readonly { id: string }[]): string[] {
    return list.map((x) => x.id);
  }

  it("preserves exact order for mixed inserts, in-place updates and deletes in one batch", () => {
    const prev: FoodLogState = {
      ...createInitialFoodLogState(),
      entries: ["a", "b", "c", "d"].map((id) => sampleFoodEntry(id)),
    };
    Object.freeze(prev.entries);

    const { state, appliedCount } = applyServerSyncRecords(
      prev,
      [
        serverUpsert("food_entry", sampleFoodEntry("e")),
        serverUpsert("food_entry", sampleFoodEntry("b", 999)), // updates in place
        serverDelete("food_entry", "a"),
        serverUpsert("food_entry", sampleFoodEntry("f")),
        serverDelete("food_entry", "missing"), // no-op tombstone still counts as applied
        serverDelete("food_entry", "c"),
        serverUpsert("food_entry", sampleFoodEntry("c", 111)), // re-insert after delete goes to the end
        serverUpsert("food_entry", sampleFoodEntry("e", 222)), // updates a row inserted by this batch
        serverUpsert("food_entry", { id: "bad" }), // invalid payload is skipped
        serverDelete("food_entry", "d"), // pending locally, skipped
      ],
      new Set(["food_entry:d"]),
    );

    assert.equal(appliedCount, 8);
    assert.deepEqual(state.entries, [
      sampleFoodEntry("b", 999),
      sampleFoodEntry("d"),
      sampleFoodEntry("e", 222),
      sampleFoodEntry("f"),
      sampleFoodEntry("c", 111),
    ]);
    assert.deepEqual(ids(prev.entries), ["a", "b", "c", "d"]);
  });

  it("applies an interleaved batch to every collection independently", () => {
    const base = createInitialFoodLogState();
    const prev: FoodLogState = {
      ...base,
      entries: [sampleFoodEntry("1"), sampleFoodEntry("2")],
      customFoods: [sampleCustomFood("1"), sampleCustomFood("2")],
      savedMeals: [sampleSavedMeal("1"), sampleSavedMeal("2")],
      weightEntries: [sampleWeightEntry("1"), sampleWeightEntry("2")],
      bodyFatEntries: [sampleBodyFatEntry("1"), sampleBodyFatEntry("2")],
      leanBodyMassEntries: [sampleLeanMassEntry("1"), sampleLeanMassEntry("2")],
      goalPlan: sampleGoalPlan(),
    };
    const lists = [
      prev.entries,
      prev.customFoods,
      prev.savedMeals,
      prev.weightEntries,
      prev.bodyFatEntries,
      prev.leanBodyMassEntries,
    ];
    for (const list of lists) Object.freeze(list);

    // Same record ids everywhere: collections must not leak into each other.
    const samples: [EntityType, (id: string) => { id: string }][] = [
      ["food_entry", (id) => sampleFoodEntry(id, 777)],
      ["custom_food", (id) => ({ ...sampleCustomFood(id), name: "Updated" })],
      ["saved_meal", (id) => ({ ...sampleSavedMeal(id), title: "Updated" })],
      ["weight_entry", (id) => sampleWeightEntry(id, 70)],
      ["body_fat_entry", (id) => sampleBodyFatEntry(id, 12)],
      ["lean_body_mass_entry", (id) => sampleLeanMassEntry(id, 60)],
    ];
    const { state, appliedCount } = applyServerSyncRecords(prev, [
      ...samples.map(([type, make]) => serverUpsert(type, make("3"))),
      ...samples.map(([type, make]) => serverUpsert(type, make("2"))),
      ...samples.map(([type]) => serverDelete(type, "1")),
      serverUpsert("weight_entry", { ...sampleWeightEntry("early"), date: "2026-12-01" }),
      serverDelete("goal_plan", "current"),
      serverUpsert("preferences", { showAllHours: !base.showAllHours }, "current"),
    ]);

    assert.equal(appliedCount, 21);
    assert.deepEqual(state.entries, [sampleFoodEntry("2", 777), sampleFoodEntry("3", 777)]);
    assert.deepEqual(ids(state.customFoods), ["2", "3"]);
    assert.ok(state.customFoods.every((f) => f.name === "Updated"));
    assert.deepEqual(ids(state.savedMeals), ["2", "3"]);
    assert.ok(state.savedMeals.every((m) => m.title === "Updated"));
    // Body metrics are sorted by date; equal dates keep merge order.
    assert.deepEqual(state.weightEntries, [
      { ...sampleWeightEntry("early"), date: "2026-12-01" },
      sampleWeightEntry("2", 70),
      sampleWeightEntry("3", 70),
    ]);
    assert.deepEqual(state.bodyFatEntries, [sampleBodyFatEntry("2", 12), sampleBodyFatEntry("3", 12)]);
    assert.deepEqual(state.leanBodyMassEntries, [sampleLeanMassEntry("2", 60), sampleLeanMassEntry("3", 60)]);
    assert.equal("goalPlan" in state, false);
    assert.equal(state.showAllHours, !base.showAllHours);
  });

  it("keeps references of untouched collections and returns prev when nothing applies", () => {
    const prev: FoodLogState = {
      ...createInitialFoodLogState(),
      entries: [sampleFoodEntry("a")],
      savedMeals: [sampleSavedMeal("m")],
      customFoods: [sampleCustomFood("c")],
    };
    const { state } = applyServerSyncRecords(prev, [serverUpsert("food_entry", sampleFoodEntry("b"))]);
    assert.equal(state.savedMeals, prev.savedMeals);
    assert.equal(state.customFoods, prev.customFoods);

    const skipped = applyServerSyncRecords(prev, [serverUpsert("food_entry", { id: "bad" })]);
    assert.equal(skipped.state, prev);
    assert.equal(skipped.appliedCount, 0);
  });

  it("diffs and pulls nutriScoreSystem in preferences and extended nutrients on food_entry and saved_meal", () => {
    const base = createInitialFoodLogState();
    const richEntry: FoodEntry = {
      ...sampleFoodEntry("e-rich", 370),
      fiber: 10,
      sugars: 1.2,
      saturatedFat: 1.3,
      salt: 0.02,
    };
    const richMeal: SavedMeal = {
      ...sampleSavedMeal("sm-rich"),
      items: [
        {
          ...sampleSavedMeal("sm-rich").items[0]!,
          fiber: 8.5,
          sugars: 4.1,
          saturatedFat: 2.0,
          salt: 0.4,
        },
      ],
    };

    const next: FoodLogState = {
      ...base,
      nutriScoreSystem: "nutriscore-2023",
      entries: [richEntry],
      savedMeals: [richMeal],
    };

    const diff = diffFoodLogState(base, next, "owner-1", "2026-12-27T10:00:00.000Z", makeCounterId());
    const prefsRec = diff.find((r) => r.entityType === "preferences");
    assert.equal(prefsRec?.payload?.nutriScoreSystem, "nutriscore-2023");

    const entryRec = diff.find((r) => r.entityType === "food_entry" && r.recordId === "e-rich");
    assert.equal(entryRec?.payload?.fiber, 10);
    assert.equal(entryRec?.payload?.salt, 0.02);

    const mealRec = diff.find((r) => r.entityType === "saved_meal" && r.recordId === "sm-rich");
    assert.equal((mealRec?.payload?.items as { fiber?: number }[])[0]?.fiber, 8.5);

    // Pull those records into a fresh client
    const pulled = applyServerSyncRecords(base, [
      serverUpsert("preferences", { nutriScoreSystem: "nutriscore-2023" }, "singleton"),
      serverUpsert("food_entry", richEntry),
      serverUpsert("saved_meal", richMeal),
    ]);
    assert.equal(pulled.appliedCount, 3);
    assert.equal(pulled.state.nutriScoreSystem, "nutriscore-2023");
    assert.equal(pulled.state.entries[0]?.fiber, 10);
    assert.equal(pulled.state.entries[0]?.saturatedFat, 1.3);
    assert.equal(pulled.state.savedMeals[0]?.items[0]?.fiber, 8.5);
    assert.equal(pulled.state.savedMeals[0]?.items[0]?.salt, 0.4);

    // Older remote payload omitting nutriScoreSystem or containing an unknown system leaves local value intact
    const olderPayload = applyServerSyncRecords(pulled.state, [
      serverUpsert("preferences", { showAllHours: true }, "singleton"),
    ]);
    assert.equal(olderPayload.state.showAllHours, true);
    assert.equal(olderPayload.state.nutriScoreSystem, "nutriscore-2023");

    const unknownSystem = applyServerSyncRecords(pulled.state, [
      serverUpsert("preferences", { showAllHours: false, nutriScoreSystem: "future-system" }, "singleton"),
    ]);
    assert.equal(unknownSystem.state.showAllHours, false);
    assert.equal(unknownSystem.state.nutriScoreSystem, "nutriscore-2023");
  });

  it("diffs and pulls showGlycemicIndex in preferences and glycemicIndex on food_entry and saved_meal", () => {
    const base = createInitialFoodLogState();
    const giEntry: FoodEntry = {
      ...sampleFoodEntry("e-gi", 185),
      glycemicIndex: 55,
    };
    const giMeal: SavedMeal = {
      ...sampleSavedMeal("sm-gi"),
      items: [
        {
          ...sampleSavedMeal("sm-gi").items[0]!,
          glycemicIndex: 42,
        },
      ],
    };

    const next: FoodLogState = {
      ...base,
      showGlycemicIndex: false,
      entries: [giEntry],
      savedMeals: [giMeal],
    };

    const diff = diffFoodLogState(base, next, "owner-1", "2026-12-27T10:00:00.000Z", makeCounterId());
    const prefsRec = diff.find((r) => r.entityType === "preferences");
    assert.equal(prefsRec?.payload?.showGlycemicIndex, false);

    const entryRec = diff.find((r) => r.entityType === "food_entry" && r.recordId === "e-gi");
    assert.equal(entryRec?.payload?.glycemicIndex, 55);

    const mealRec = diff.find((r) => r.entityType === "saved_meal" && r.recordId === "sm-gi");
    assert.equal((mealRec?.payload?.items as { glycemicIndex?: number }[])[0]?.glycemicIndex, 42);

    const pulled = applyServerSyncRecords(base, [
      serverUpsert("preferences", { showGlycemicIndex: false }, "singleton"),
      serverUpsert("food_entry", giEntry),
      serverUpsert("saved_meal", giMeal),
    ]);
    assert.equal(pulled.appliedCount, 3);
    assert.equal(pulled.state.showGlycemicIndex, false);
    assert.equal(pulled.state.entries[0]?.glycemicIndex, 55);
    assert.equal(pulled.state.savedMeals[0]?.items[0]?.glycemicIndex, 42);

    // Older remote payload omitting showGlycemicIndex preserves local setting
    const olderPayload = applyServerSyncRecords(pulled.state, [
      serverUpsert("preferences", { showAllHours: true }, "singleton"),
    ]);
    assert.equal(olderPayload.state.showAllHours, true);
    assert.equal(olderPayload.state.showGlycemicIndex, false);
  });

  it("diffs and pulls weeklyCheckIn preferences while staying backward-compatible with payloads omitting it", () => {
    const base = createInitialFoodLogState();
    const prefs = {
      enabled: true,
      weekday: 5,
      notifyEnabled: false,
      notifyHour: 8,
      lastCheckInWeekKey: "2026-W52",
      history: [],
    };
    const next: FoodLogState = { ...base, weeklyCheckIn: prefs };
    let seq = 0;
    const diff = diffFoodLogState(base, next, "owner-1", "2026-12-27T10:00:00.000Z", () => `m-${++seq}`);
    assert.equal(diff.length, 1);
    assert.equal(diff[0]?.entityType, "preferences");
    assert.deepEqual(diff[0]?.payload?.weeklyCheckIn, prefs);

    // Pulling preferences with weeklyCheckIn applies it
    const pulled = applyServerSyncRecords(base, [serverUpsert("preferences", { weeklyCheckIn: prefs }, "singleton")]);
    assert.equal(pulled.appliedCount, 1);
    assert.deepEqual(pulled.state.weeklyCheckIn, prefs);

    // Pulling older preferences payload without weeklyCheckIn preserves existing weeklyCheckIn
    const legacyPull = applyServerSyncRecords(pulled.state, [
      serverUpsert("preferences", { showAllHours: true }, "singleton"),
    ]);
    assert.equal(legacyPull.appliedCount, 1);
    assert.equal(legacyPull.state.showAllHours, true);
    assert.deepEqual(legacyPull.state.weeklyCheckIn, prefs);
  });

  it("diffs and pulls usOnlineFoodDbEnabled while staying backward-compatible with older payloads", () => {
    const base = createInitialFoodLogState();
    assert.equal(base.usOnlineFoodDbEnabled, false);

    const next: FoodLogState = { ...base, usOnlineFoodDbEnabled: true };
    const diff = diffFoodLogState(base, next, "owner-1", "2026-12-27T10:00:00.000Z", makeCounterId());
    assert.equal(diff.length, 1);
    assert.equal(diff[0]?.entityType, "preferences");
    assert.equal(diff[0]?.payload?.usOnlineFoodDbEnabled, true);

    const pulled = applyServerSyncRecords(base, [
      serverUpsert("preferences", { usOnlineFoodDbEnabled: true }, "singleton"),
    ]);
    assert.equal(pulled.appliedCount, 1);
    assert.equal(pulled.state.usOnlineFoodDbEnabled, true);

    // Older payload omitting usOnlineFoodDbEnabled preserves local value.
    const legacyPull = applyServerSyncRecords(pulled.state, [
      serverUpsert("preferences", { showAllHours: true }, "singleton"),
    ]);
    assert.equal(legacyPull.appliedCount, 1);
    assert.equal(legacyPull.state.showAllHours, true);
    assert.equal(legacyPull.state.usOnlineFoodDbEnabled, true);
  });

  it("diffs and pulls fatSecretOnlineFoodDbEnabled while staying backward-compatible with older payloads", () => {
    const base = createInitialFoodLogState();
    assert.equal(base.fatSecretOnlineFoodDbEnabled, false);

    const next: FoodLogState = { ...base, fatSecretOnlineFoodDbEnabled: true };
    const diff = diffFoodLogState(base, next, "owner-1", "2026-12-27T10:00:00.000Z", makeCounterId());
    assert.equal(diff.length, 1);
    assert.equal(diff[0]?.entityType, "preferences");
    assert.equal(diff[0]?.payload?.fatSecretOnlineFoodDbEnabled, true);

    const pulled = applyServerSyncRecords(base, [
      serverUpsert("preferences", { fatSecretOnlineFoodDbEnabled: true }, "singleton"),
    ]);
    assert.equal(pulled.appliedCount, 1);
    assert.equal(pulled.state.fatSecretOnlineFoodDbEnabled, true);

    // Older payload omitting fatSecretOnlineFoodDbEnabled preserves local value.
    const legacyPull = applyServerSyncRecords(pulled.state, [
      serverUpsert("preferences", { showAllHours: true }, "singleton"),
    ]);
    assert.equal(legacyPull.appliedCount, 1);
    assert.equal(legacyPull.state.showAllHours, true);
    assert.equal(legacyPull.state.fatSecretOnlineFoodDbEnabled, true);
  });

  it("diffs and pulls alcoholTrackingStartDate when set, cleared, omitted, or malformed", () => {
    const initial = createInitialFoodLogState();
    const withStart = setAlcoholTrackingStartDate(initial, "2026-12-01");

    const setRecords = diffFoodLogState(
      initial,
      withStart,
      "owner-1",
      "2026-12-28T08:00:00.000Z",
      makeCounterId("alc-set"),
    );
    const setPrefRec = setRecords.find((r) => r.entityType === "preferences");
    assert.ok(setPrefRec && setPrefRec.op === "upsert" && setPrefRec.payload);
    assert.equal(SyncRecordEnvelopeSchema.safeParse(setPrefRec).success, true);
    assert.equal(setPrefRec.payload.alcoholTrackingStartDate, "2026-12-01");

    const pulledSet = applyServerSyncRecords(initial, [
      serverUpsert("preferences", setPrefRec.payload, setPrefRec.recordId),
    ]);
    assert.equal(pulledSet.appliedCount, 1);
    assert.equal(pulledSet.state.alcoholTrackingStartDate, "2026-12-01");

    // Legacy preferences payload omitting alcoholTrackingStartDate leaves local value intact
    const pulledLegacy = applyServerSyncRecords(pulledSet.state, [
      serverUpsert("preferences", { showAlcohol: false }, "singleton"),
    ]);
    assert.equal(pulledLegacy.appliedCount, 1);
    assert.equal(pulledLegacy.state.showAlcohol, false);
    assert.equal(pulledLegacy.state.alcoholTrackingStartDate, "2026-12-01");

    // Malformed / impossible calendar date keeps previous value without dropping other prefs
    const pulledMalformed = applyServerSyncRecords(pulledLegacy.state, [
      serverUpsert("preferences", { showAlcohol: true, alcoholTrackingStartDate: "2026-02-31" }, "singleton"),
    ]);
    assert.equal(pulledMalformed.appliedCount, 1);
    assert.equal(pulledMalformed.state.showAlcohol, true);
    assert.equal(pulledMalformed.state.alcoholTrackingStartDate, "2026-12-01");

    // Diff detects clearing alcoholTrackingStartDate back to null and pull clears it
    const cleared = setAlcoholTrackingStartDate(withStart, null);
    const clearRecords = diffFoodLogState(
      withStart,
      cleared,
      "owner-1",
      "2026-12-28T08:05:00.000Z",
      makeCounterId("alc-clear"),
    );
    const clearPrefRec = clearRecords.find((r) => r.entityType === "preferences");
    assert.ok(clearPrefRec && clearPrefRec.op === "upsert" && clearPrefRec.payload);
    assert.equal(clearPrefRec.payload.alcoholTrackingStartDate, null);

    const pulledClear = applyServerSyncRecords(pulledSet.state, [
      serverUpsert("preferences", clearPrefRec.payload, clearPrefRec.recordId),
    ]);
    assert.equal(pulledClear.appliedCount, 1);
    assert.equal(pulledClear.state.alcoholTrackingStartDate, null);
  });

  it("diffs and pulls weeklyReviewClaims, weeklyReviewFocuses, and lastDismissedReviewWeekKey defensively", () => {
    const base = createInitialFoodLogState();
    const dismissed = dismissWeeklyReview(base, "2026-12-21");

    const dismissDiff = diffFoodLogState(base, dismissed, "owner-1", "2026-12-28T08:00:00.000Z", makeCounterId());
    assert.equal(dismissDiff.length, 1);
    assert.equal(dismissDiff[0]?.entityType, "preferences");
    assert.equal(dismissDiff[0]?.payload?.lastDismissedReviewWeekKey, "2026-12-21");
    assert.equal("weeklyReviewClaims" in (dismissDiff[0]?.payload ?? {}), false);
    assert.equal("weeklyReviewFocuses" in (dismissDiff[0]?.payload ?? {}), false);

    const focus: WeeklyReviewFocusRecord = {
      weekKey: "2026-12-28",
      kind: "protein-days",
      targetValue: 5,
      title: "Hit ≥90% protein on 5+ days",
      lockedAt: "2026-12-28T08:05:00.000Z",
    };
    const claimed = claimWeeklyReview(base, {
      weekKey: "2026-12-21",
      stampIds: ["perfect-week", "protein-anchor"],
      claimedAt: "2026-12-28T08:05:00.000Z",
      nextWeekFocus: focus,
    });
    const expectedClaim: WeeklyReviewClaimRecord = {
      weekKey: "2026-12-21",
      claimedAt: "2026-12-28T08:05:00.000Z",
      stampIds: ["perfect-week", "protein-anchor"],
    };

    const claimDiff = diffFoodLogState(base, claimed, "owner-1", "2026-12-28T08:05:00.000Z", makeCounterId());
    assert.equal(claimDiff.length, 1);
    assert.equal(claimDiff[0]?.entityType, "preferences");
    assert.equal(claimDiff[0]?.payload?.lastDismissedReviewWeekKey, "2026-12-21");
    assert.deepEqual(claimDiff[0]?.payload?.weeklyReviewClaims, { "2026-12-21": expectedClaim });
    assert.deepEqual(claimDiff[0]?.payload?.weeklyReviewFocuses, { "2026-12-28": focus });

    // Round-trip via applyServerSyncRecords
    const pulled = applyServerSyncRecords(base, [serverUpsert("preferences", claimDiff[0]!.payload!, "singleton")]);
    assert.equal(pulled.appliedCount, 1);
    assert.equal(pulled.state.lastDismissedReviewWeekKey, "2026-12-21");
    assert.deepEqual(pulled.state.weeklyReviewClaims, { "2026-12-21": expectedClaim });
    assert.deepEqual(pulled.state.weeklyReviewFocuses, { "2026-12-28": focus });

    // Defensively filters malformed keys/records while keeping valid entries
    const mixedPull = applyServerSyncRecords(base, [
      serverUpsert(
        "preferences",
        {
          lastDismissedReviewWeekKey: "not-a-date",
          weeklyReviewClaims: {
            "bad-key": expectedClaim,
            "2026-12-14": { weekKey: "2026-12-14", claimedAt: "", stampIds: ["unknown-stamp"] },
            "2026-12-21": expectedClaim,
          },
          weeklyReviewFocuses: {
            "not-a-date": focus,
            "2026-12-21": { weekKey: "2026-12-21", kind: "bogus", targetValue: 5, title: "x", lockedAt: "now" },
            "2026-12-28": focus,
          },
        },
        "singleton",
      ),
    ]);
    assert.equal(mixedPull.appliedCount, 1);
    assert.equal(mixedPull.state.lastDismissedReviewWeekKey, undefined);
    assert.deepEqual(mixedPull.state.weeklyReviewClaims, { "2026-12-21": expectedClaim });
    assert.deepEqual(mixedPull.state.weeklyReviewFocuses, { "2026-12-28": focus });

    // Older server payload omitting these fields preserves existing local values
    const legacyPull = applyServerSyncRecords(pulled.state, [
      serverUpsert("preferences", { showAllHours: true }, "singleton"),
    ]);
    assert.equal(legacyPull.appliedCount, 1);
    assert.equal(legacyPull.state.showAllHours, true);
    assert.equal(legacyPull.state.lastDismissedReviewWeekKey, "2026-12-21");
    assert.deepEqual(legacyPull.state.weeklyReviewClaims, { "2026-12-21": expectedClaim });
    assert.deepEqual(legacyPull.state.weeklyReviewFocuses, { "2026-12-28": focus });

    // Completely malformed values do not wipe existing local values
    const malformedPull = applyServerSyncRecords(pulled.state, [
      serverUpsert(
        "preferences",
        {
          lastDismissedReviewWeekKey: 12345,
          weeklyReviewClaims: "not-an-object",
          weeklyReviewFocuses: ["not-a-record"],
        },
        "singleton",
      ),
    ]);
    assert.equal(malformedPull.appliedCount, 1);
    assert.equal(malformedPull.state.lastDismissedReviewWeekKey, "2026-12-21");
    assert.deepEqual(malformedPull.state.weeklyReviewClaims, { "2026-12-21": expectedClaim });
    assert.deepEqual(malformedPull.state.weeklyReviewFocuses, { "2026-12-28": focus });
  });

  it("diffs and pulls nutri-grade-days weeklyReviewFocuses including minGrade", () => {
    const base = createInitialFoodLogState();
    const nutriFocus: WeeklyReviewFocusRecord = {
      weekKey: "2026-12-28",
      kind: "nutri-grade-days",
      targetValue: 5,
      minGrade: "B",
      title: "Hit Nutri-Score B+ on 5+ days",
      lockedAt: "2026-12-28T08:05:00.000Z",
    };
    const claimed = claimWeeklyReview(base, {
      weekKey: "2026-12-21",
      stampIds: ["perfect-week"],
      claimedAt: "2026-12-28T08:05:00.000Z",
      nextWeekFocus: nutriFocus,
    });

    const diff = diffFoodLogState(base, claimed, "owner-1", "2026-12-28T08:05:00.000Z", makeCounterId());
    assert.equal(diff.length, 1);
    assert.equal(diff[0]?.entityType, "preferences");
    assert.equal(SyncRecordEnvelopeSchema.safeParse(diff[0]).success, true);
    assert.deepEqual(diff[0]?.payload?.weeklyReviewFocuses, { "2026-12-28": nutriFocus });

    const pulled = applyServerSyncRecords(base, [serverUpsert("preferences", diff[0]!.payload!, "singleton")]);
    assert.equal(pulled.appliedCount, 1);
    assert.deepEqual(pulled.state.weeklyReviewFocuses, { "2026-12-28": nutriFocus });

    // Invalid minGrade on a remote record is safely filtered out while preserving valid records
    const mixedPull = applyServerSyncRecords(base, [
      serverUpsert(
        "preferences",
        {
          weeklyReviewFocuses: {
            "2026-12-21": {
              ...nutriFocus,
              weekKey: "2026-12-21",
              minGrade: "Z",
            },
            "2026-12-28": nutriFocus,
          },
        },
        "singleton",
      ),
    ]);
    assert.equal(mixedPull.appliedCount, 1);
    assert.deepEqual(mixedPull.state.weeklyReviewFocuses, { "2026-12-28": nutriFocus });
  });

  it("merges weeklyReviewClaims and weeklyReviewFocuses monotonically and rejects mismatched map keys", () => {
    const localClaim = {
      weekKey: "2026-12-21" as const,
      stampIds: ["perfect-week" as const],
      claimedAt: "2026-12-28T10:00:00.000Z",
    };
    const localFocus = {
      weekKey: "2026-12-28" as const,
      kind: "protein-days" as const,
      targetValue: 5,
      title: "Hit ≥90% protein on 5+ days",
      lockedAt: "2026-12-28T10:00:00.000Z",
    };
    const local = claimWeeklyReview(createInitialFoodLogState(), {
      weekKey: "2026-12-21",
      stampIds: ["perfect-week"],
      claimedAt: "2026-12-28T10:00:00.000Z",
      nextWeekFocus: localFocus,
    });

    const olderRemoteClaim = {
      weekKey: "2026-12-14" as const,
      stampIds: ["clean-week" as const],
      claimedAt: "2026-12-21T08:00:00.000Z",
    };
    const staleOverwriteClaim = {
      weekKey: "2026-12-21" as const,
      stampIds: ["on-pace" as const],
      claimedAt: "2026-12-28T09:00:00.000Z", // older than localClaim
    };
    const newerFocusForSameWeek = {
      weekKey: "2026-12-28" as const,
      kind: "steps-avg" as const,
      targetValue: 6000,
      title: "Average 6,000+ steps / day",
      lockedAt: "2026-12-28T11:00:00.000Z", // newer than localFocus
    };
    const mismatchedFocus = {
      weekKey: "2026-12-07" as const, // does not match map key "2026-12-14"
      kind: "log-all-days" as const,
      targetValue: 7,
      title: "Log all 7 days",
      lockedAt: "2026-12-14T08:00:00.000Z",
    };

    const merged = applyServerSyncRecords(local, [
      serverUpsert(
        "preferences",
        {
          lastDismissedReviewWeekKey: "2026-12-14", // older than local "2026-12-21"
          weeklyReviewClaims: {
            "2026-12-14": olderRemoteClaim,
            "2026-12-21": staleOverwriteClaim,
          },
          weeklyReviewFocuses: {
            "2026-12-28": newerFocusForSameWeek,
            "2026-12-14": mismatchedFocus,
          },
        },
        "singleton",
      ),
    ]);

    assert.equal(merged.appliedCount, 1);
    // Monotonic dismissal keeps later week key
    assert.equal(merged.state.lastDismissedReviewWeekKey, "2026-12-21");
    // Disjoint claim added, newer local claim preserved over stale remote overwrite
    assert.deepEqual(merged.state.weeklyReviewClaims, {
      "2026-12-21": localClaim,
      "2026-12-14": olderRemoteClaim,
    });
    // Newer remote focus wins for 2026-12-28, mismatched key 2026-12-14 rejected
    assert.deepEqual(merged.state.weeklyReviewFocuses, {
      "2026-12-28": newerFocusForSameWeek,
    });
  });
});

describe("SyncOutboxQueue", () => {
  it("persists in chunks of 20 and hydrates back cleanly", async () => {
    const storage = createMemoryStorage();
    const queue = new SyncOutboxQueue(storage);
    await queue.hydrate();

    const total = CHUNK_SIZE * 2 + 5;
    for (let i = 1; i <= total; i += 1) {
      queue.enqueue(
        makeEnvelope({
          entityType: "food_entry",
          recordId: `e-${i}`,
          mutationId: `m-${i}`,
          dateKey: "2026-12-25",
          payload: { id: `e-${i}`, kcal: i * 10 },
        }),
      );
    }
    await queue.flushPersistence();

    const indexRaw = storage.data.get("diana.sync.q.index");
    assert.ok(indexRaw);
    const chunkIds = JSON.parse(indexRaw) as number[];
    assert.equal(chunkIds.length, 3);

    const rehydrated = new SyncOutboxQueue(storage);
    await rehydrated.hydrate();
    assert.equal(rehydrated.size, total);
    assert.equal(rehydrated.peekBatch(total)[0]?.recordId, "e-1");
    assert.equal(rehydrated.peekBatch(total)[total - 1]?.recordId, `e-${total}`);

    await rehydrated.clear();
    assert.equal(rehydrated.size, 0);
    assert.equal(storage.data.size, 0);
  });

  it("coalesces rapid edits by (entityType, recordId) and preserves newer in-flight edits on removeAcked", async () => {
    const storage = createMemoryStorage();
    const queue = new SyncOutboxQueue(storage);

    queue.enqueue(
      makeEnvelope({
        entityType: "food_entry",
        recordId: "e-1",
        mutationId: "m-1",
        payload: { kcal: 100 },
      }),
    );
    queue.enqueue(
      makeEnvelope({
        entityType: "food_entry",
        recordId: "e-1",
        mutationId: "m-2",
        payload: { kcal: 200 },
      }),
    );
    assert.equal(queue.size, 1);
    assert.equal(queue.peekBatch(10)[0]?.mutationId, "m-2");
    assert.equal(queue.peekBatch(10)[0]?.payload?.kcal, 200);

    // Simulate m-2 in flight while user edits e-1 again -> m-3
    const inflightBatch = queue.peekBatch(10);
    assert.equal(inflightBatch[0]?.mutationId, "m-2");

    queue.enqueue(
      makeEnvelope({
        entityType: "food_entry",
        recordId: "e-1",
        mutationId: "m-3",
        payload: { kcal: 300 },
      }),
    );

    // Server ACKs m-2: queue MUST keep m-3!
    const removed = queue.removeAcked(["m-2"]);
    assert.equal(removed, 0);
    assert.equal(queue.size, 1);
    assert.equal(queue.peekBatch(10)[0]?.mutationId, "m-3");

    // Server ACKs m-3: now removed.
    assert.equal(queue.removeAcked(["m-3"]), 1);
    assert.equal(queue.size, 0);
    await queue.flushPersistence();
  });

  describe("hydrate write avoidance", () => {
    const envelope = (i: number) =>
      makeEnvelope({ entityType: "food_entry", recordId: `h-${i}`, mutationId: `hm-${i}`, payload: { i } });

    function countingStorage() {
      const storage = createMemoryStorage();
      const counts = { setItem: 0, removeItem: 0 };
      const counted: KeyValueStorage & { data: Map<string, string> } = {
        ...storage,
        async setItem(key, value) {
          counts.setItem += 1;
          await storage.setItem(key, value);
        },
        async removeItem(key) {
          counts.removeItem += 1;
          await storage.removeItem(key);
        },
      };
      return { storage: counted, counts, reset: () => Object.assign(counts, { setItem: 0, removeItem: 0 }) };
    }

    async function persistItems(storage: KeyValueStorage, total: number): Promise<void> {
      const seed = new SyncOutboxQueue(storage);
      await seed.hydrate();
      for (let i = 1; i <= total; i += 1) seed.enqueue(envelope(i));
      await seed.flushPersistence();
    }

    it("does no writes when the in-memory queue is empty and persisted chunks are valid", async () => {
      const { storage, counts, reset } = countingStorage();
      await persistItems(storage, 50);
      const before = new Map(storage.data);
      reset();

      const queue = new SyncOutboxQueue(storage);
      await queue.hydrate();
      assert.deepEqual(counts, { setItem: 0, removeItem: 0 });
      assert.deepEqual(storage.data, before);
      assert.equal(queue.size, 50);
      assert.equal(queue.peekBatch(50)[49]?.recordId, "h-50");

      // Tail persists after a write-free hydrate still use the existing chunk layout correctly.
      queue.enqueue(envelope(51));
      queue.enqueue(makeEnvelope({ entityType: "food_entry", recordId: "h-2", mutationId: "hm-2b" }));
      await queue.flushPersistence();
      const reloaded = new SyncOutboxQueue(storage);
      await reloaded.hydrate();
      assert.equal(reloaded.size, 51);
      assert.equal(reloaded.peekBatch(51)[1]?.mutationId, "hm-2b");
      assert.equal(reloaded.peekBatch(51)[50]?.recordId, "h-51");
    });

    it("still rewrites when items were enqueued before hydration", async () => {
      const { storage, counts, reset } = countingStorage();
      await persistItems(storage, 50);
      reset();

      const queue = new SyncOutboxQueue(storage);
      queue.enqueue(envelope(51));
      await queue.hydrate();
      assert.ok(counts.setItem > 0);
      assert.equal(queue.size, 51);

      const reloaded = new SyncOutboxQueue(storage);
      await reloaded.hydrate();
      assert.equal(reloaded.size, 51);
      assert.equal(reloaded.peekBatch(51)[50]?.recordId, "h-51");
    });

    it("rewrites when a persisted chunk is corrupted or partially invalid", async () => {
      const { storage, counts, reset } = countingStorage();
      await persistItems(storage, 45);
      const ids = JSON.parse(storage.data.get("diana.sync.q.index")!) as number[];
      const firstKey = `diana.sync.q.c.${ids[0]}`;
      const first = JSON.parse(storage.data.get(firstKey)!) as unknown[];
      storage.data.set(firstKey, JSON.stringify([{ bogus: true }, ...first.slice(1)]));
      reset();

      const queue = new SyncOutboxQueue(storage);
      await queue.hydrate();
      assert.ok(counts.setItem > 0);
      assert.equal(queue.size, 44);

      // The rewritten layout is chunk-aligned again, so the next hydrate is write-free.
      reset();
      const reloaded = new SyncOutboxQueue(storage);
      await reloaded.hydrate();
      assert.equal(reloaded.size, 44);
      assert.deepEqual(counts, { setItem: 0, removeItem: 0 });
    });
  });
});

describe("SyncEngine", () => {
  it("flushes after idle debounce and validates SyncPushRequest contract", async () => {
    const storage = createMemoryStorage();
    const sent: SyncPushRequest[] = [];
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000/",
      syncToken: () => "secret-token",
      platform: "android",
      appVersion: "1.0.0",
      build: 42,
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 40,
      maxWaitMs: 300,
      fetchFn: (async (url, init) => {
        assert.equal(String(url), "http://100.93.140.117:8000/api/sync/push");
        const headers = init?.headers as Record<string, string>;
        assert.equal(headers.Authorization, "Bearer secret-token");
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        assert.equal(SyncPushRequestSchema.safeParse(body).success, true);
        sent.push(body);
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId: body.ownerId,
            serverSeq: 1,
            applied: body.records.length,
            ignoredStale: 0,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            serverTime: "2026-12-25T09:00:00.000Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as typeof fetch,
    });

    await engine.init();
    engine.enqueue([
      makeEnvelope({
        ownerId: engine.getOwnerId(),
        entityType: "food_entry",
        recordId: "e-1",
        mutationId: "m-1",
      }),
    ]);

    assert.equal(sent.length, 0);
    await sleep(90);
    assert.equal(sent.length, 1);
    assert.equal(engine.getQueueSize(), 0);
    assert.equal(engine.getStatus().lastStatus, 200);
    assert.equal(engine.getStatus().lastSyncedCount, 1);
    assert.equal(engine.getStatus().lastError, null);
    engine.dispose();
  });

  it("flushes within maxWaitMs even under continuous mutations that keep resetting idle debounce", async () => {
    const storage = createMemoryStorage();
    let flushCount = 0;
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "android",
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 60,
      maxWaitMs: 130,
      fetchFn: (async (_url, init) => {
        flushCount += 1;
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId: body.ownerId,
            serverSeq: flushCount,
            applied: body.records.length,
            ignoredStale: 0,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            serverTime: "2026-12-25T09:00:00.000Z",
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    await engine.init();
    // Enqueue every 35ms (less than 60ms idle debounce) over ~175ms (> 130ms maxWaitMs).
    for (let i = 1; i <= 5; i += 1) {
      engine.enqueue([
        makeEnvelope({
          ownerId: engine.getOwnerId(),
          entityType: "food_entry",
          recordId: `e-${i}`,
          mutationId: `m-${i}`,
        }),
      ]);
      await sleep(35);
    }

    assert.ok(flushCount >= 1, `expected max-wait flush to fire, got ${flushCount}`);
    engine.dispose();
  });

  it("flushes immediately on background and with keepalive on web visibility hidden", async () => {
    const storage = createMemoryStorage();
    const calls: { keepalive: boolean | undefined; count: number }[] = [];
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "web",
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: (async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        calls.push({ keepalive: init?.keepalive, count: body.records.length });
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId: body.ownerId,
            serverSeq: calls.length,
            applied: body.records.length,
            ignoredStale: 0,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            serverTime: "2026-12-25T09:00:00.000Z",
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    await engine.init();
    engine.enqueue([
      makeEnvelope({ ownerId: engine.getOwnerId(), entityType: "food_entry", recordId: "e-bg", mutationId: "m-bg" }),
    ]);
    engine.onAppStateChange("background");
    await sleep(25);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.keepalive, undefined);

    engine.enqueue([
      makeEnvelope({ ownerId: engine.getOwnerId(), entityType: "food_entry", recordId: "e-web", mutationId: "m-web" }),
    ]);
    engine.onWebVisibilityChange(true);
    await sleep(25);
    assert.equal(calls.length, 2);
    assert.equal(calls[1]?.keepalive, true);
    engine.dispose();
  });

  it("backs off on network/5xx errors, resets on recovery, and drops only rejected batch on non-429 4xx", async () => {
    const storage = createMemoryStorage();
    let attempt = 0;
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "android",
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      backoffStepsMs: [35, 70],
      fetchFn: (async (_url, init) => {
        attempt += 1;
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        if (attempt === 1) {
          throw new Error("Offline");
        }
        if (attempt === 2) {
          return new Response("Server Busy", { status: 503 });
        }
        if (attempt === 3) {
          return new Response(
            JSON.stringify({
              ok: true,
              ownerId: body.ownerId,
              serverSeq: 1,
              applied: body.records.length,
              ignoredStale: 0,
              ackedMutationIds: body.records.map((r) => r.mutationId),
              serverTime: "2026-12-25T09:00:00.000Z",
            }),
            { status: 200 },
          );
        }
        return new Response("Invalid record", { status: 400 });
      }) as typeof fetch,
    });

    await engine.init();
    engine.enqueue([
      makeEnvelope({ ownerId: engine.getOwnerId(), entityType: "food_entry", recordId: "e-1", mutationId: "m-1" }),
    ]);

    // Attempt 1: network error -> stays queued, backoff scheduled (35ms)
    await engine.flush();
    assert.equal(engine.getQueueSize(), 1);
    assert.equal(engine.getStatus().lastError, "Offline");

    // Wait for attempt 2 (503) and attempt 3 (200) via backoff timers
    await sleep(160);
    assert.equal(attempt, 3);
    assert.equal(engine.getQueueSize(), 0);
    assert.equal(engine.getStatus().lastError, null);
    assert.equal(engine.getStatus().lastStatus, 200);

    // Attempt 4: 400 Bad Request -> drops rejected batch and records lastError
    engine.enqueue([
      makeEnvelope({ ownerId: engine.getOwnerId(), entityType: "food_entry", recordId: "e-bad", mutationId: "m-bad" }),
    ]);
    await engine.flush();
    assert.equal(engine.getQueueSize(), 0);
    assert.equal(engine.getStatus().lastStatus, 400);
    assert.match(engine.getStatus().lastError ?? "", /HTTP 400/);
    engine.dispose();
  });

  it("halves oversized batches to stay within 1 MB UTF-8 cap", async () => {
    const storage = createMemoryStorage();
    const sentByteSizes: number[] = [];
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "android",
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: (async (_url, init) => {
        const raw = String(init?.body);
        sentByteSizes.push(utf8ByteLength(raw));
        const body = JSON.parse(raw) as SyncPushRequest;
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId: body.ownerId,
            serverSeq: sentByteSizes.length,
            applied: body.records.length,
            ignoredStale: 0,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            serverTime: "2026-12-25T09:00:00.000Z",
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    await engine.init();
    const bigBlob = "x".repeat(150_000);
    const records: SyncRecordEnvelope[] = [];
    for (let i = 1; i <= 10; i += 1) {
      records.push(
        makeEnvelope({
          ownerId: engine.getOwnerId(),
          entityType: "food_entry",
          recordId: `big-${i}`,
          mutationId: `m-big-${i}`,
          payload: { blob: bigBlob },
        }),
      );
    }
    engine.enqueue(records);
    await engine.flush();

    assert.equal(sentByteSizes.length, 1);
    assert.ok((sentByteSizes[0] ?? Infinity) <= MAX_BATCH_BYTES);
    assert.ok(engine.getQueueSize() > 0, "remaining records stay queued for next batch");
    engine.dispose();
  });

  it("persists ownerId across restarts and runs maybeInitialBackfill only once", async () => {
    const storage = createMemoryStorage();
    const makeEngine = () =>
      new SyncEngine({
        storage,
        serverUrl: () => "http://100.93.140.117:8000",
        platform: "android",
        randomUUID: makeCounterId("uuid"),
        idleDebounceMs: 10_000,
        maxWaitMs: 60_000,
        fetchFn: (async () => new Response("{}", { status: 500 })) as typeof fetch,
      });

    const e1 = makeEngine();
    await e1.init();
    const firstOwner = e1.getOwnerId();
    assert.equal(storage.data.get(OWNER_ID_KEY), firstOwner);

    await e1.maybeInitialBackfill(
      () => true,
      (ownerId, nowIso, makeId) => [
        makeEnvelope({ ownerId, updatedAt: nowIso, entityType: "food_entry", recordId: "bf-1", mutationId: makeId() }),
      ],
    );
    assert.equal(e1.getQueueSize(), 1);
    await e1.waitForStorage();
    e1.dispose();

    const e2 = makeEngine();
    await e2.init();
    assert.equal(e2.getOwnerId(), firstOwner);
    assert.equal(e2.getQueueSize(), 1);

    let backfillCalledAgain = false;
    await e2.maybeInitialBackfill(
      () => true,
      () => {
        backfillCalledAgain = true;
        return [];
      },
    );
    assert.equal(backfillCalledAgain, false);
    e2.dispose();
  });

  it("retains queued records on 401/404 and isolates a single bad record on 400", async () => {
    const storage = createMemoryStorage();
    let mode: "401" | "split-400" = "401";
    const accepted: string[] = [];

    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "android",
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      backoffStepsMs: [10_000],
      fetchFn: (async (_url, init) => {
        if (mode === "401") return new Response("Unauthorized", { status: 401 });
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        if (body.records.some((r) => r.recordId === "bad-rec")) {
          return new Response("Bad record", { status: 400 });
        }
        for (const r of body.records) accepted.push(r.recordId);
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId: body.ownerId,
            serverSeq: accepted.length,
            applied: body.records.length,
            ignoredStale: 0,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            serverTime: "2026-12-25T09:00:00.000Z",
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    await engine.init();
    engine.enqueue([
      makeEnvelope({ ownerId: engine.getOwnerId(), entityType: "food_entry", recordId: "good-1", mutationId: "m-1" }),
      makeEnvelope({ ownerId: engine.getOwnerId(), entityType: "food_entry", recordId: "bad-rec", mutationId: "m-2" }),
      makeEnvelope({ ownerId: engine.getOwnerId(), entityType: "food_entry", recordId: "good-2", mutationId: "m-3" }),
    ]);

    await engine.flush();
    assert.equal(engine.getQueueSize(), 3, "401 must never drop queued records");

    mode = "split-400";
    await engine.flush({ drainAll: true, manual: true });
    assert.equal(engine.getQueueSize(), 0);
    assert.deepEqual(accepted.sort(), ["good-1", "good-2"]);
    engine.dispose();
  });

  it("pulls newer server deltas on activation without overwriting pending local edits", async () => {
    const storage = createMemoryStorage();
    let localState = createInitialFoodLogState();
    localState = {
      ...localState,
      entries: [
        {
          id: "local-pending",
          date: "2026-12-25",
          hour: 8,
          foodId: "f1",
          name: "Local Edited Oats",
          source: "custom",
          servingId: "g",
          servingLabel: "g",
          servingGrams: 1,
          amount: 100,
          totalGrams: 100,
          kcal: 400,
          protein: 20,
          fat: 10,
          carbs: 55,
          loggedAt: "2026-12-25T08:00:00.000Z",
        },
      ],
    };

    const paths: string[] = [];
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "android",
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: (async (url) => {
        paths.push(new URL(String(url)).pathname);
        return new Response(
          JSON.stringify({
            ownerId: engine.getOwnerId(),
            serverSeq: 5,
            hasMore: false,
            records: [
              {
                ownerId: engine.getOwnerId(),
                entityType: "food_entry",
                recordId: "local-pending",
                op: "upsert",
                dateKey: "2026-12-25",
                payload: { ...localState.entries[0]!, name: "Stale Server Copy" },
                clientUpdatedAt: "2026-12-25T07:00:00.000Z",
                serverSeq: 4,
                deviceId: "other-dev",
                updatedAt: "2026-12-25T07:00:00.000Z",
              },
              {
                ownerId: engine.getOwnerId(),
                entityType: "food_entry",
                recordId: "from-mcp",
                op: "upsert",
                dateKey: "2026-12-25",
                payload: { ...localState.entries[0]!, id: "from-mcp", name: "MCP Protein Shake", kcal: 220 },
                clientUpdatedAt: "2026-12-25T09:00:00.000Z",
                serverSeq: 5,
                deviceId: "diana-mcp",
                updatedAt: "2026-12-25T09:00:00.000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    await engine.init();
    engine.enqueue([
      makeEnvelope({
        ownerId: engine.getOwnerId(),
        entityType: "food_entry",
        recordId: "local-pending",
        mutationId: "m-local",
      }),
    ]);

    const res = await engine.pullIfNewer((records, pendingKeys) => {
      const applied = applyServerSyncRecords(localState, records, pendingKeys);
      localState = applied.state;
      return applied.appliedCount;
    });

    assert.deepEqual(paths, ["/api/sync/pull"]);
    assert.equal(res.pulled, 1);
    assert.equal(res.serverSeq, 5);
    assert.equal(engine.getLastServerSeq(), 5);
    assert.equal(localState.entries.find((e) => e.id === "local-pending")?.name, "Local Edited Oats");
    assert.equal(localState.entries.find((e) => e.id === "from-mcp")?.name, "MCP Protein Shake");
    engine.dispose();
  });

  it("adoptAuthenticatedOwner switches ownerId on a second device, rewrites queued records, resets lastServerSeq, and prefers session Bearer token", async () => {
    const storage = createMemoryStorage();
    storage.data.set(OWNER_ID_KEY, "device-2-anon-owner");
    storage.data.set(LAST_SERVER_SEQ_KEY, "12");

    const seenRequests: { url: string; authHeader: string | undefined; pushBody?: SyncPushRequest }[] = [];
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      syncToken: () => "static-fallback-token",
      platform: "android",
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: (async (url, init) => {
        const u = String(url);
        const headers = init?.headers as Record<string, string> | undefined;
        const authHeader = headers?.Authorization;
        if (u.includes("/api/sync/push")) {
          const body = JSON.parse(String(init?.body)) as SyncPushRequest;
          seenRequests.push({ url: u, authHeader, pushBody: body });
          return new Response(
            JSON.stringify({
              ok: true,
              ownerId: body.ownerId,
              serverSeq: 20,
              applied: body.records.length,
              ignoredStale: 0,
              ackedMutationIds: body.records.map((r) => r.mutationId),
              serverTime: "2026-12-25T09:10:00.000Z",
            }),
            { status: 200 },
          );
        }
        seenRequests.push({ url: u, authHeader });
        return new Response(
          JSON.stringify({
            ownerId: "canonical-owner-1",
            serverSeq: 20,
            hasMore: false,
            records: [],
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    await engine.init();
    assert.equal(engine.getOwnerId(), "device-2-anon-owner");
    assert.equal(engine.getLastServerSeq(), 12);

    // Enqueue a record under the anonymous owner before signing in.
    engine.enqueue([
      makeEnvelope({
        ownerId: "device-2-anon-owner",
        entityType: "food_entry",
        recordId: "e-local",
        mutationId: "m-local",
      }),
    ]);

    const result = await engine.adoptAuthenticatedOwner("canonical-owner-1", "diana_sess_live_token");
    assert.equal(result.switchedOwner, true);
    assert.equal(engine.getOwnerId(), "canonical-owner-1");
    assert.equal(storage.data.get(OWNER_ID_KEY), "canonical-owner-1");
    assert.equal(engine.getLastServerSeq(), 0);
    assert.equal(storage.data.get(`${LAST_SERVER_SEQ_KEY}.canonical-owner-1`), "0");

    // Pull should start from sinceSeq=0 using the session Bearer token.
    await engine.pullIfNewer(() => 0);
    const pullReq = seenRequests.find((r) => r.url.includes("/api/sync/pull"));
    assert.equal(pullReq?.authHeader, "Bearer diana_sess_live_token");
    assert.ok(pullReq?.url.includes("ownerId=canonical-owner-1"));
    assert.ok(pullReq?.url.includes("sinceSeq=0"));

    // Push should use the session Bearer token and send the rewritten ownerId on queued records.
    await engine.flush({ drainAll: true });
    const pushReq = seenRequests.find((r) => r.url.includes("/api/sync/push"));
    assert.equal(pushReq?.authHeader, "Bearer diana_sess_live_token");
    assert.equal(pushReq?.pushBody?.ownerId, "canonical-owner-1");
    assert.equal(pushReq?.pushBody?.records[0]?.ownerId, "canonical-owner-1");
    engine.dispose();
  });

  it("adoptAuthenticatedOwner preserves lastServerSeq when claiming the same existing ownerId and clearAuthToken keeps local data", async () => {
    const storage = createMemoryStorage();
    storage.data.set(OWNER_ID_KEY, "existing-owner-1");
    storage.data.set(LAST_SERVER_SEQ_KEY, "9");

    const seenAuthHeaders: (string | undefined)[] = [];
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "ios",
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: (async (_url, init) => {
        const headers = init?.headers as Record<string, string> | undefined;
        seenAuthHeaders.push(headers?.Authorization);
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId: body.ownerId,
            serverSeq: 10,
            applied: body.records.length,
            ignoredStale: 0,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            serverTime: "2026-12-25T09:15:00.000Z",
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    await engine.init();
    assert.equal(engine.getLastServerSeq(), 9);

    const res = await engine.adoptAuthenticatedOwner("existing-owner-1", "diana_sess_same_owner");
    assert.equal(res.switchedOwner, false);
    assert.equal(engine.getLastServerSeq(), 9);
    assert.equal(storage.data.get(LAST_SERVER_SEQ_KEY), "9");

    engine.enqueue([
      makeEnvelope({ ownerId: "existing-owner-1", entityType: "food_entry", recordId: "e-1", mutationId: "m-1" }),
    ]);
    await engine.flush();
    assert.equal(seenAuthHeaders[0], "Bearer diana_sess_same_owner");

    // Signing out clears the auth token while preserving ownerId, lastServerSeq, and queued records.
    engine.enqueue([
      makeEnvelope({ ownerId: "existing-owner-1", entityType: "food_entry", recordId: "e-2", mutationId: "m-2" }),
    ]);
    engine.clearAuthToken();
    assert.equal(engine.getOwnerId(), "existing-owner-1");
    assert.equal(engine.getLastServerSeq(), 10);
    assert.equal(engine.getQueueSize(), 1);

    await engine.flush();
    assert.equal(seenAuthHeaders[1], undefined);
    engine.dispose();
  });

  it("adoptAuthenticatedOwner ignores stale in-flight push ACKs and stale pull cursors from the prior owner epoch", async () => {
    const storage = createMemoryStorage();
    storage.data.set(OWNER_ID_KEY, "old-anon-owner");

    let resolveOldPush!: (res: Response) => void;
    let resolveOldPull!: (res: Response) => void;
    let pushCalls = 0;

    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "android",
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: ((url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.includes("/api/sync/push")) {
          pushCalls += 1;
          if (pushCalls === 1) {
            return new Promise<Response>((resolve) => {
              resolveOldPush = resolve;
            });
          }
          const body = JSON.parse(String(init?.body)) as SyncPushRequest;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                ok: true,
                ownerId: body.ownerId,
                serverSeq: 5,
                applied: body.records.length,
                ignoredStale: 0,
                ackedMutationIds: body.records.map((r) => r.mutationId),
                serverTime: "2026-12-25T09:20:00.000Z",
              }),
              { status: 200 },
            ),
          );
        }
        return new Promise<Response>((resolve) => {
          resolveOldPull = resolve;
        });
      }) as typeof fetch,
    });

    await engine.init();
    engine.enqueue([
      makeEnvelope({ ownerId: "old-anon-owner", entityType: "food_entry", recordId: "r-1", mutationId: "m-1" }),
    ]);

    const oldFlush = engine.flush();
    const oldPull = engine.pullIfNewer(() => 0);

    // Switch owner while both old push and old pull are in flight
    await engine.adoptAuthenticatedOwner("canonical-owner-2", "diana_sess_new");

    // Resolve the stale old requests
    resolveOldPush(
      new Response(
        JSON.stringify({
          ok: true,
          ownerId: "old-anon-owner",
          serverSeq: 99,
          applied: 1,
          ignoredStale: 0,
          ackedMutationIds: ["m-1"],
          serverTime: "2026-12-25T09:19:00.000Z",
        }),
        { status: 200 },
      ),
    );
    resolveOldPull(
      new Response(
        JSON.stringify({
          ownerId: "old-anon-owner",
          serverSeq: 500,
          hasMore: false,
          records: [],
        }),
        { status: 200 },
      ),
    );

    await Promise.all([oldFlush, oldPull]);

    // The rewritten record must still be queued and the canonical cursor must remain 0
    assert.equal(engine.getQueueSize(), 1);
    assert.equal(engine.getLastServerSeq(), 0);

    // Now a fresh flush delivers it to canonical-owner-2
    await engine.flush();
    assert.equal(engine.getQueueSize(), 0);
    engine.dispose();
  });
});

describe("SyncEngine self-push fast-forward and pull cooldown", () => {
  const OWNER = "owner-ff";
  const SEQ_KEY = `${LAST_SERVER_SEQ_KEY}.${OWNER}`;

  async function setup(startSeq: number, push: { serverSeq: number; applied: number; ignoredStale: number }) {
    const storage = createMemoryStorage();
    storage.data.set(OWNER_ID_KEY, OWNER);
    storage.data.set(SEQ_KEY, String(startSeq));
    storage.data.set(
      `${SYNC_CAPS_KEY}.${OWNER}`,
      JSON.stringify(["recipe", "bowel_entry", "food_photo", "meal_medal"]),
    );
    const server = { seq: push.serverSeq, pullCode: 200, invalidPull: false };
    const clock = { ms: Date.parse("2026-12-26T08:00:00.000Z") };
    const calls = { status: 0, pullSince: [] as string[] };
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://sync.test",
      platform: "ios",
      randomUUID: makeCounterId("uuid"),
      now: () => clock.ms,
      fetchFn: (async (url, init) => {
        const u = new URL(String(url));
        if (u.pathname === "/api/sync/push") {
          const body = JSON.parse(String(init?.body)) as SyncPushRequest;
          return Response.json({
            ok: true,
            ownerId: OWNER,
            ...push,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            serverTime: "2026-12-26T08:00:00.000Z",
          });
        }
        if (u.pathname === "/api/sync/status") {
          calls.status += 1;
          return new Response(null, { status: 500 });
        }
        assert.equal(u.pathname, "/api/sync/pull");
        assert.equal(init?.method, "GET");
        assert.equal(u.searchParams.get("limit"), "500");
        calls.pullSince.push(u.searchParams.get("sinceSeq") ?? "");
        return Response.json(
          server.invalidPull ? {} : { ownerId: OWNER, serverSeq: server.seq, hasMore: false, records: [] },
          { status: server.pullCode },
        );
      }) as typeof fetch,
    });
    await engine.init();
    const pushOnce = async () => {
      engine.enqueue([
        makeEnvelope({ ownerId: OWNER, entityType: "food_entry", recordId: "r-1", mutationId: "m-1" }),
        makeEnvelope({ ownerId: OWNER, entityType: "food_entry", recordId: "r-2", mutationId: "m-2" }),
      ]);
      await engine.flush();
      assert.equal(engine.getQueueSize(), 0);
    };
    return { engine, storage, server, clock, calls, pushOnce };
  }

  it("fast-forwards and persists the cursor after a contiguous push, so the next pull downloads nothing", async () => {
    const t = await setup(10, { serverSeq: 12, applied: 2, ignoredStale: 0 });
    await t.pushOnce();
    assert.equal(t.engine.getLastServerSeq(), 12);
    assert.equal(t.storage.data.get(SEQ_KEY), "12");
    await t.engine.pullIfNewer(() => 0);
    assert.equal(t.calls.status, 0);
    assert.deepEqual(t.calls.pullSince, ["12"]);
    t.engine.dispose();
  });

  const skipped = [
    { name: "the cursor is 0", startSeq: 0, push: { serverSeq: 2, applied: 2, ignoredStale: 0 } },
    { name: "a record was ignored as stale", startSeq: 10, push: { serverSeq: 11, applied: 1, ignoredStale: 1 } },
    { name: "another device wrote in between", startSeq: 10, push: { serverSeq: 13, applied: 2, ignoredStale: 0 } },
    { name: "nothing was applied", startSeq: 10, push: { serverSeq: 10, applied: 0, ignoredStale: 0 } },
  ];
  for (const { name, startSeq, push } of skipped) {
    it(`does not fast-forward when ${name}`, async () => {
      const t = await setup(startSeq, push);
      await t.pushOnce();
      assert.equal(t.engine.getLastServerSeq(), startSeq);
      assert.equal(t.storage.data.get(SEQ_KEY), String(startSeq));
      await t.engine.pullIfNewer(() => 0);
      assert.deepEqual(t.calls.pullSince, [String(startSeq)]);
      t.engine.dispose();
    });
  }

  it("skips automatic pulls within the cooldown, lets force through, and resumes afterwards", async () => {
    const t = await setup(10, { serverSeq: 10, applied: 0, ignoredStale: 0 });
    await t.engine.pullIfNewer(() => 0);
    t.server.seq = 11;
    t.clock.ms += PULL_COOLDOWN_MS - 1;
    assert.deepEqual(await t.engine.pullIfNewer(() => 0), { pulled: 0, serverSeq: 10 });
    assert.equal(t.calls.pullSince.length, 1);

    assert.equal((await t.engine.pullIfNewer(() => 0, { force: true })).serverSeq, 11);
    assert.equal(t.calls.pullSince.length, 2);

    await t.engine.pullIfNewer(() => 0);
    assert.equal(t.calls.pullSince.length, 2);
    t.clock.ms += PULL_COOLDOWN_MS;
    await t.engine.pullIfNewer(() => 0);
    assert.equal(t.calls.pullSince.length, 3);
    t.engine.dispose();
  });

  it("uses one pull request when the foreground cursor is up to date", async () => {
    const t = await setup(10, { serverSeq: 10, applied: 0, ignoredStale: 0 });
    const result = await t.engine.pullIfNewer(() => assert.fail("An empty page should not be applied"));

    assert.deepEqual(result, { pulled: 0, serverSeq: 10 });
    assert.equal(t.calls.status, 0);
    assert.deepEqual(t.calls.pullSince, ["10"]);
    assert.equal(t.engine.getStatus().lastStatus, 200);
    assert.equal(t.engine.getStatus().lastSyncAt, new Date(t.clock.ms).toISOString());
    t.engine.dispose();
  });

  it("reports HTTP and schema errors and retries immediately after a failed forced pull", async () => {
    const t = await setup(10, { serverSeq: 10, applied: 0, ignoredStale: 0 });
    await t.engine.pullIfNewer(() => 0);
    const lastSyncAt = t.engine.getStatus().lastSyncAt;
    const notifications: ReturnType<SyncEngine["getStatus"]>[] = [];
    const unsubscribe = t.engine.subscribe(() => notifications.push(t.engine.getStatus()));

    t.clock.ms += 1;
    t.server.seq = 11;
    t.server.pullCode = 503;
    assert.deepEqual(await t.engine.pullIfNewer(() => 0, { force: true }), { pulled: 0, serverSeq: 10 });
    assert.equal(notifications.at(-1)?.lastStatus, 503);
    assert.equal(notifications.at(-1)?.lastError, "Pull HTTP 503");
    assert.equal(notifications.at(-1)?.lastSyncAt, lastSyncAt);

    t.server.pullCode = 200;
    t.server.invalidPull = true;
    assert.deepEqual(await t.engine.pullIfNewer(() => 0), { pulled: 0, serverSeq: 10 });
    assert.equal(t.engine.getStatus().lastStatus, 200);
    assert.equal(t.engine.getStatus().lastError, "Invalid pull response");
    assert.equal(t.engine.getStatus().lastSyncAt, lastSyncAt);
    assert.equal(t.storage.data.get(SEQ_KEY), "10");

    t.server.invalidPull = false;
    assert.deepEqual(await t.engine.pullIfNewer(() => 0), { pulled: 0, serverSeq: 11 });
    assert.equal(t.engine.getStatus().lastStatus, 200);
    assert.equal(t.engine.getStatus().lastError, null);
    assert.equal(t.engine.getStatus().lastSyncAt, new Date(t.clock.ms).toISOString());
    assert.equal(t.storage.data.get(SEQ_KEY), "11");
    assert.deepEqual(t.calls.pullSince, ["10", "10", "10", "10"]);
    assert.equal(t.calls.status, 0);
    unsubscribe();
    t.engine.dispose();
  });

  it("clears the cooldown when an authenticated owner is adopted", async () => {
    const t = await setup(10, { serverSeq: 10, applied: 0, ignoredStale: 0 });
    await t.engine.pullIfNewer(() => 0);
    await t.engine.adoptAuthenticatedOwner(OWNER, "session-token");
    await t.engine.pullIfNewer(() => 0);
    assert.equal(t.calls.pullSince.length, 2);
    t.engine.dispose();
  });

  it("discards a partial pull when page two fails and retries both pages from the saved cursor", async (t) => {
    const storage = createMemoryStorage();
    storage.data.set(OWNER_ID_KEY, OWNER);
    storage.data.set(SEQ_KEY, "10");
    storage.data.set(
      `${SYNC_CAPS_KEY}.${OWNER}`,
      JSON.stringify(["recipe", "bowel_entry", "food_photo", "meal_medal"]),
    );
    const pullSince: string[] = [];
    const timestamp = "2026-12-26T08:00:00.000Z";
    let now = Date.parse(timestamp);
    let paginate = false;
    let failSecondPage = true;
    const records: SyncServerRecord[] = [11, 12].map((serverSeq) => {
      const entry = sampleFoodEntry(`remote-${serverSeq}`);
      return {
        ownerId: OWNER,
        entityType: "food_entry",
        recordId: entry.id,
        op: "upsert",
        dateKey: entry.date,
        payload: entry,
        clientUpdatedAt: timestamp,
        serverSeq,
        deviceId: "other-device",
        updatedAt: timestamp,
      };
    });
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://sync.test",
      platform: "ios",
      randomUUID: makeCounterId("uuid"),
      now: () => now,
      fetchFn: async (url) => {
        const u = new URL(String(url));
        assert.equal(u.pathname, "/api/sync/pull");
        const sinceSeq = u.searchParams.get("sinceSeq") ?? "";
        pullSince.push(sinceSeq);
        if (!paginate) return Response.json({ ownerId: OWNER, serverSeq: 10, hasMore: false, records: [] });
        if (sinceSeq === "10") {
          return Response.json({ ownerId: OWNER, serverSeq: 11, hasMore: true, records: records.slice(0, 1) });
        }
        assert.equal(sinceSeq, "11");
        if (failSecondPage) return new Response(null, { status: 500 });
        return Response.json({ ownerId: OWNER, serverSeq: 12, hasMore: false, records: records.slice(1) });
      },
    });
    t.after(() => engine.dispose());
    const applyRecords = t.mock.fn((batch: readonly SyncServerRecord[]) => batch.length);

    assert.deepEqual(await engine.pullIfNewer(applyRecords), { pulled: 0, serverSeq: 10 });
    assert.equal(engine.getStatus().lastSyncAt, timestamp);
    assert.equal(engine["lastPullCompletedAt"], now);

    paginate = true;
    now += PULL_COOLDOWN_MS;
    assert.deepEqual(await engine.pullIfNewer(applyRecords), { pulled: 0, serverSeq: 10 });
    assert.deepEqual(pullSince, ["10", "10", "11"]);
    assert.equal(applyRecords.mock.callCount(), 0);
    assert.equal(engine.getLastServerSeq(), 10);
    assert.equal(storage.data.get(SEQ_KEY), "10");
    const status = engine.getStatus();
    assert.equal(status.lastSyncAt, timestamp);
    assert.equal(engine["lastPullCompletedAt"], Date.parse(timestamp));
    assert.equal(status.lastStatus, 500);
    assert.equal(status.lastError, "Pull HTTP 500");

    failSecondPage = false;
    assert.deepEqual(await engine.pullIfNewer(applyRecords), { pulled: 2, serverSeq: 12 });
    assert.deepEqual(pullSince, ["10", "10", "11", "10", "11"]);
    assert.equal(applyRecords.mock.callCount(), 1);
    assert.deepEqual(applyRecords.mock.calls[0]?.arguments[0], records);
    assert.equal(storage.data.get(SEQ_KEY), "12");
    assert.equal(engine.getStatus().lastStatus, 200);
    assert.equal(engine.getStatus().lastError, null);
    assert.equal(engine.getStatus().lastSyncAt, new Date(now).toISOString());
    assert.equal(engine["lastPullCompletedAt"], now);
  });
});

describe("SyncEngine.resetForAccountDeletion", () => {
  it("clears pending queue, rotates ownerId, resets cursors/backfill/authToken, aborts in-flight push, and does not re-sync old owner records", async (t) => {
    const storage = createMemoryStorage();
    const oldOwnerId = "owner-deleted-1";
    const oldOwnerSeqKey = `${LAST_SERVER_SEQ_KEY}.${oldOwnerId}`;
    storage.data.set(OWNER_ID_KEY, oldOwnerId);
    storage.data.set(oldOwnerSeqKey, "42");
    storage.data.set(LAST_SERVER_SEQ_KEY, "17");
    storage.data.set(BACKFILLED_KEY, "1");

    const seenPushes: { auth: string | null; body: SyncPushRequest }[] = [];
    let pushStartedResolve!: () => void;
    const pushStarted = new Promise<void>((resolve) => {
      pushStartedResolve = resolve;
    });
    let inFlightAborted = false;
    let firstPush = true;

    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://sync.test",
      platform: "ios",
      randomUUID: makeCounterId("fresh-uuid"),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: async (_url, init) => {
        const headers = new Headers(init?.headers);
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        seenPushes.push({ auth: headers.get("authorization"), body });

        if (firstPush) {
          firstPush = false;
          pushStartedResolve();
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              inFlightAborted = true;
              reject(new DOMException("Aborted", "AbortError"));
            });
          });
        }

        return Response.json({
          ok: true,
          ackedMutationIds: body.records.map((r) => r.mutationId),
          applied: body.records.length,
          ignoredStale: 0,
          serverSeq: 1,
        });
      },
    });
    t.after(() => engine.dispose());

    await engine.init();
    engine.setAuthToken("diana_sess_old_token");
    assert.equal(engine.getOwnerId(), oldOwnerId);
    assert.equal(engine.getLastServerSeq(), 42);

    // Enqueue old-owner records and start an in-flight push.
    engine.enqueue([
      makeEnvelope({
        ownerId: oldOwnerId,
        entityType: "food_entry",
        recordId: "old-entry-1",
        mutationId: "mut-old-1",
      }),
    ]);
    await engine.waitForStorage();
    const inflightFlush = engine.flush();
    await pushStarted;

    // Reset for account deletion while push is in flight.
    await engine.resetForAccountDeletion();
    await inflightFlush;

    assert.equal(inFlightAborted, true, "in-flight push should be aborted");
    assert.equal(engine.getQueueSize(), 0, "queue should be cleared");
    assert.notEqual(engine.getOwnerId(), oldOwnerId, "ownerId should rotate to a fresh UUID");
    const newOwnerId = engine.getOwnerId();
    assert.equal(storage.data.get(OWNER_ID_KEY), newOwnerId, "new ownerId should be persisted");
    assert.equal(engine.getLastServerSeq(), 0, "lastServerSeq should reset to 0");
    assert.equal(storage.data.has(oldOwnerSeqKey), false, "old per-owner seq key should be removed");
    assert.equal(storage.data.has(LAST_SERVER_SEQ_KEY), false, "legacy seq key should be removed");
    assert.equal(storage.data.has(BACKFILLED_KEY), false, "backfilled flag should be removed");
    assert.equal(engine.getStatus().lastError, null);
    assert.equal(engine.getStatus().lastStatus, null);
    assert.equal(engine.getStatus().lastSyncAt, null);

    // Flushing now should not send anything since the queue is empty.
    await engine.flush();
    assert.equal(seenPushes.length, 1, "no push should occur for old owner records after reset");

    // Enqueuing a new record and flushing should use the new ownerId and NO old auth token.
    engine.enqueue([
      makeEnvelope({
        ownerId: newOwnerId,
        entityType: "food_entry",
        recordId: "new-entry-1",
        mutationId: "mut-new-1",
      }),
    ]);
    await engine.flush();
    assert.equal(seenPushes.length, 2);
    assert.equal(seenPushes[1]?.auth, null, "old session auth token must be cleared");
    assert.equal(seenPushes[1]?.body.ownerId, newOwnerId);
    assert.deepEqual(
      seenPushes[1]?.body.records.map((r) => r.recordId),
      ["new-entry-1"],
    );
  });

  it("rotates ownerId synchronously before any await so a concurrent pull cannot use the deleted ownerId", async (t) => {
    const storage = createMemoryStorage();
    const oldOwnerId = "owner-deleted-sync-check";
    storage.data.set(OWNER_ID_KEY, oldOwnerId);

    const pulledOwnerIds: string[] = [];
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://sync.test",
      platform: "ios",
      randomUUID: makeCounterId("rotated-uuid"),
      fetchFn: async (url) => {
        const parsed = new URL(String(url));
        pulledOwnerIds.push(parsed.searchParams.get("ownerId") ?? "");
        return Response.json({
          ownerId: parsed.searchParams.get("ownerId") ?? "",
          serverSeq: 0,
          hasMore: false,
          records: [],
        });
      },
    });
    t.after(() => engine.dispose());

    await engine.init();
    assert.equal(engine.getOwnerId(), oldOwnerId);

    const resetPromise = engine.resetForAccountDeletion();
    // Immediately after calling resetForAccountDeletion (before awaiting), ownerId must already be rotated.
    const rotatedOwnerId = engine.getOwnerId();
    assert.notEqual(rotatedOwnerId, oldOwnerId);

    // A concurrent pull started in this window must use the new ownerId, never the deleted one.
    const pullPromise = engine.pullIfNewer(() => 0, { force: true });
    await Promise.all([resetPromise, pullPromise]);

    assert.equal(pulledOwnerIds.length, 1);
    assert.equal(pulledOwnerIds[0], rotatedOwnerId);
  });

  it("propagates storage failures during resetForAccountDeletion so pending-wipe recovery stays armed", async (t) => {
    const base = createMemoryStorage();
    let failOwnerWrite = false;
    let failQueueRemove = false;
    const storage: KeyValueStorage & { data: Map<string, string> } = {
      ...base,
      async setItem(key, value) {
        if (failOwnerWrite && key === OWNER_ID_KEY) {
          throw new Error("Simulated OWNER_ID write failure");
        }
        await base.setItem(key, value);
      },
      async removeItem(key) {
        if (failQueueRemove && key.startsWith("diana.sync.q.")) {
          throw new Error("Simulated queue remove failure");
        }
        await base.removeItem(key);
      },
    };
    base.data.set(OWNER_ID_KEY, "owner-fail-wipe");

    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://sync.test",
      platform: "ios",
      randomUUID: makeCounterId("rotated-fail"),
      fetchFn: async () => Response.json({ ok: true }),
    });
    t.after(() => engine.dispose());

    await engine.init();
    engine.enqueue([
      makeEnvelope({
        ownerId: "owner-fail-wipe",
        entityType: "food_entry",
        recordId: "entry-1",
        mutationId: "mut-1",
      }),
    ]);

    failQueueRemove = true;
    await assert.rejects(() => engine.resetForAccountDeletion(), /queue remove failure/);
    failQueueRemove = false;

    failOwnerWrite = true;
    await assert.rejects(() => engine.resetForAccountDeletion(), /OWNER_ID write failure/);
    failOwnerWrite = false;

    await engine.resetForAccountDeletion();
    assert.equal(base.data.get(OWNER_ID_KEY), engine.getOwnerId());
  });

  it("diffs and pulls daily_targets.dayBudgetSchedule round-trip cleanly", () => {
    const prev = createInitialFoodLogState();
    const next: FoodLogState = {
      ...prev,
      targets: {
        ...prev.targets,
        dayBudgetSchedule: {
          mode: "custom",
          dayOffsetsKcal: [-150, -150, -150, -150, 200, 200, 200],
        },
      },
    };

    const records = diffFoodLogState(prev, next, "owner-1", "2026-12-27T12:00:00.000Z", makeCounterId("sched"));
    const targetRec = records.find((r) => r.entityType === "daily_targets");
    assert.ok(targetRec && targetRec.op === "upsert" && targetRec.payload);

    const serverRec: SyncServerRecord = {
      ownerId: "owner-1",
      entityType: "daily_targets",
      recordId: targetRec.recordId,
      op: "upsert",
      dateKey: null,
      payload: targetRec.payload,
      clientUpdatedAt: targetRec.updatedAt,
      serverSeq: 1,
      deviceId: "dev-2",
      updatedAt: targetRec.updatedAt,
    };

    const pulled = applyServerSyncRecords(createInitialFoodLogState(), [serverRec]);
    assert.equal(pulled.appliedCount, 1);
    assert.deepEqual(pulled.state.targets.dayBudgetSchedule, next.targets.dayBudgetSchedule);
  });

  it("diffs, snapshots, and pulls recipes (Standard and Baker's) with delete tombstones and pendingKeys guard", () => {
    const stdRecipe: StandardRecipe = {
      kind: "standard",
      id: "rec-sync-std",
      name: "Oatmeal",
      servingsCount: 2,
      servingLabel: "bowl",
      ingredients: [
        {
          id: "ing-oats",
          foodId: "food-oats",
          name: "Oats",
          source: "custom",
          per100g: { kcal: 380, protein: 13, fat: 7, carbs: 66 },
          grams: 100,
        },
      ],
      updatedAt: "2026-12-27T10:00:00.000Z",
    };
    const bakersRecipe: Recipe = {
      ...BAKERS_RECIPE_TEMPLATES[0]!,
      id: "rec-sync-bakers",
      updatedAt: "2026-12-27T11:00:00.000Z",
    };

    const empty = createInitialFoodLogState();
    assert.equal(hasSyncableUserData(empty), false);

    const withRecipes: FoodLogState = { ...empty, recipes: [stdRecipe, bakersRecipe] };
    assert.equal(hasSyncableUserData(withRecipes), true);

    // Diff insert
    const insertDiff = diffFoodLogState(
      empty,
      withRecipes,
      "owner-1",
      "2026-12-27T12:00:00.000Z",
      makeCounterId("rec"),
    );
    const recipeUpserts = insertDiff.filter((r) => r.entityType === "recipe");
    assert.equal(recipeUpserts.length, 2);
    for (const rec of recipeUpserts) {
      assert.equal(SyncRecordEnvelopeSchema.safeParse(rec).success, true);
    }

    // Snapshot includes recipes
    const snapshot = snapshotAllSyncRecords(withRecipes, "owner-1", "2026-12-27T12:00:00.000Z", makeCounterId("snap"));
    assert.equal(snapshot.filter((r) => r.entityType === "recipe").length, 2);

    // Pull upserts onto empty state (plus an invalid payload that should be ignored)
    const serverUpserts: SyncServerRecord[] = [
      ...recipeUpserts.map((r, i) => ({
        ownerId: "owner-1",
        entityType: r.entityType,
        recordId: r.recordId,
        op: r.op,
        dateKey: null,
        payload: r.payload ?? null,
        clientUpdatedAt: r.updatedAt,
        serverSeq: i + 1,
        deviceId: "dev-2",
        updatedAt: r.updatedAt,
      })),
      {
        ownerId: "owner-1",
        entityType: "recipe",
        recordId: "rec-invalid",
        op: "upsert",
        dateKey: null,
        payload: { kind: "unknown-kind", id: "rec-invalid" },
        clientUpdatedAt: "2026-12-27T12:00:00.000Z",
        serverSeq: 3,
        deviceId: "dev-2",
        updatedAt: "2026-12-27T12:00:00.000Z",
      },
    ];

    const pulled = applyServerSyncRecords(empty, serverUpserts);
    assert.equal(pulled.appliedCount, 2);
    assert.deepEqual(pulled.state.recipes, [stdRecipe, bakersRecipe]);

    // Diff delete
    const withoutStd: FoodLogState = { ...withRecipes, recipes: [bakersRecipe] };
    const deleteDiff = diffFoodLogState(
      withRecipes,
      withoutStd,
      "owner-1",
      "2026-12-27T12:05:00.000Z",
      makeCounterId("del"),
    );
    assert.equal(deleteDiff.length, 1);
    assert.equal(deleteDiff[0]?.entityType, "recipe");
    assert.equal(deleteDiff[0]?.op, "delete");
    assert.equal(deleteDiff[0]?.recordId, "rec-sync-std");

    const deleteServerRec: SyncServerRecord = {
      ownerId: "owner-1",
      entityType: "recipe",
      recordId: "rec-sync-std",
      op: "delete",
      dateKey: null,
      payload: null,
      clientUpdatedAt: "2026-12-27T12:05:00.000Z",
      serverSeq: 4,
      deviceId: "dev-2",
      updatedAt: "2026-12-27T12:05:00.000Z",
    };

    // Pending key blocks delete
    const blocked = applyServerSyncRecords(pulled.state, [deleteServerRec], new Set(["recipe:rec-sync-std"]));
    assert.equal(blocked.appliedCount, 0);
    assert.equal(blocked.state.recipes.length, 2);

    // Without pending key, delete tombstone removes recipe
    const afterDelete = applyServerSyncRecords(pulled.state, [deleteServerRec]);
    assert.equal(afterDelete.appliedCount, 1);
    assert.deepEqual(afterDelete.state.recipes, [bakersRecipe]);
  });

  it("sends syncCaps=recipe on pull and ignores unknown future entityType records without failing", async (t) => {
    const storage = createMemoryStorage();
    const seenUrls: string[] = [];
    const appliedRecords: SyncServerRecord[] = [];
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://sync.test",
      platform: "ios",
      randomUUID: makeCounterId("caps-uuid"),
      fetchFn: async (url) => {
        seenUrls.push(String(url));
        const parsed = new URL(String(url));
        return Response.json({
          ownerId: parsed.searchParams.get("ownerId") ?? "",
          serverSeq: 2,
          hasMore: false,
          records: [
            {
              ownerId: parsed.searchParams.get("ownerId") ?? "",
              entityType: "future_entity_v99",
              recordId: "future-1",
              op: "upsert",
              dateKey: null,
              payload: { hello: "world" },
              clientUpdatedAt: "2026-12-27T12:00:00.000Z",
              serverSeq: 1,
              deviceId: "dev-future",
              updatedAt: "2026-12-27T12:00:00.000Z",
            },
            {
              ownerId: parsed.searchParams.get("ownerId") ?? "",
              entityType: "food_entry",
              recordId: "known-1",
              op: "upsert",
              dateKey: "2026-12-27",
              payload: sampleFoodEntry("known-1", 320),
              clientUpdatedAt: "2026-12-27T12:01:00.000Z",
              serverSeq: 2,
              deviceId: "dev-2",
              updatedAt: "2026-12-27T12:01:00.000Z",
            },
          ],
        });
      },
    });
    t.after(() => engine.dispose());

    await engine.init();
    const res = await engine.pullIfNewer((records) => {
      appliedRecords.push(...records);
      return records.length;
    });

    assert.equal(seenUrls.length, 1);
    const pullUrl = new URL(seenUrls[0]!);
    assert.equal(pullUrl.searchParams.get("syncCaps"), "recipe,bowel_entry,food_photo,meal_medal");
    assert.equal(res.pulled, 1);
    assert.equal(res.serverSeq, 2);
    assert.equal(appliedRecords.length, 1);
    assert.equal(appliedRecords[0]?.entityType, "food_entry");
    assert.equal(appliedRecords[0]?.recordId, "known-1");
    assert.deepEqual(JSON.parse(storage.data.get(`${SYNC_CAPS_KEY}.${engine.getOwnerId()}`) ?? "[]"), [
      "recipe",
      "bowel_entry",
      "food_photo",
    ]);
  });

  it("catches up pre-upgrade recipes when upgraded device has lastServerSeq > 0 without stored recipe cap", async (t) => {
    const storage = createMemoryStorage();
    const ownerId = "owner-upgraded";
    storage.data.set(OWNER_ID_KEY, ownerId);
    storage.data.set(`${LAST_SERVER_SEQ_KEY}.${ownerId}`, "2");
    storage.data.set(`${SYNC_CAPS_KEY}.${ownerId}`, JSON.stringify(["bowel_entry", "food_photo", "meal_medal"]));

    const preUpgradeRecipe: StandardRecipe = {
      kind: "standard",
      id: "rec-pre-upgrade",
      name: "Pre-Upgrade Chili",
      servingsCount: 4,
      servingLabel: "bowl",
      ingredients: [
        {
          id: "ing-1",
          foodId: "food-beef",
          name: "Beef",
          source: "custom",
          per100g: { kcal: 150, protein: 22, fat: 7, carbs: 0 },
          grams: 500,
        },
      ],
      updatedAt: "2026-12-27T09:00:00.000Z",
    };

    const seenUrls: string[] = [];
    const appliedRecords: SyncServerRecord[] = [];
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://sync.test",
      platform: "ios",
      randomUUID: makeCounterId("upgrade-uuid"),
      fetchFn: async (url) => {
        seenUrls.push(String(url));
        const parsed = new URL(String(url));
        if (parsed.searchParams.get("entityType") === "recipe") {
          assert.equal(parsed.searchParams.get("sinceSeq"), "0");
          return Response.json({
            ownerId,
            serverSeq: 1,
            hasMore: false,
            records: [
              {
                ownerId,
                entityType: "recipe",
                recordId: preUpgradeRecipe.id,
                op: "upsert",
                dateKey: null,
                payload: preUpgradeRecipe,
                clientUpdatedAt: preUpgradeRecipe.updatedAt,
                serverSeq: 1,
                deviceId: "dev-other",
                updatedAt: preUpgradeRecipe.updatedAt,
              },
            ],
          });
        }
        assert.equal(parsed.searchParams.get("sinceSeq"), "2");
        assert.equal(parsed.searchParams.get("syncCaps"), "recipe,bowel_entry,food_photo,meal_medal");
        return Response.json({
          ownerId,
          serverSeq: 2,
          hasMore: false,
          records: [],
        });
      },
    });
    t.after(() => engine.dispose());

    await engine.init();
    const res = await engine.pullIfNewer((records) => {
      appliedRecords.push(...records);
      return records.length;
    });

    assert.equal(seenUrls.length, 2);
    assert.equal(new URL(seenUrls[0]!).searchParams.get("entityType"), "recipe");
    assert.equal(new URL(seenUrls[0]!).searchParams.get("sinceSeq"), "0");
    assert.equal(new URL(seenUrls[1]!).searchParams.get("entityType"), null);
    assert.equal(new URL(seenUrls[1]!).searchParams.get("sinceSeq"), "2");
    assert.equal(res.pulled, 1);
    assert.equal(res.serverSeq, 2);
    assert.equal(appliedRecords.length, 1);
    assert.equal(appliedRecords[0]?.entityType, "recipe");
    assert.equal(appliedRecords[0]?.recordId, preUpgradeRecipe.id);
    assert.deepEqual(JSON.parse(storage.data.get(`${SYNC_CAPS_KEY}.${ownerId}`) ?? "[]"), [
      "bowel_entry",
      "food_photo",
      "meal_medal",
      "recipe",
    ]);

    // Subsequent forced pull must NOT re-fetch entityType=recipe since the cap is now recorded.
    seenUrls.length = 0;
    const res2 = await engine.pullIfNewer(() => 0, { force: true });
    assert.equal(res2.pulled, 0);
    assert.equal(seenUrls.length, 1);
    assert.equal(new URL(seenUrls[0]!).searchParams.get("entityType"), null);
    assert.equal(new URL(seenUrls[0]!).searchParams.get("sinceSeq"), "2");
  });

  it("catches up pre-upgrade bowel_entry and preferences when upgraded device has lastServerSeq > 0 without stored bowel_entry cap", async (t) => {
    const storage = createMemoryStorage();
    const ownerId = "owner-upgraded-bowel";
    storage.data.set(OWNER_ID_KEY, ownerId);
    storage.data.set(`${LAST_SERVER_SEQ_KEY}.${ownerId}`, "5");
    storage.data.set(`${SYNC_CAPS_KEY}.${ownerId}`, JSON.stringify(["recipe", "food_photo", "meal_medal"]));

    const preUpgradeBowel = {
      id: "bowel-pre-upgrade",
      date: "2026-12-28",
      hour: 8,
      minute: 15,
      bristolType: 4,
      createdAt: "2026-12-28T08:15:00.000Z",
      updatedAt: "2026-12-28T08:15:00.000Z",
    };

    const seenUrls: string[] = [];
    const appliedRecords: SyncServerRecord[] = [];
    const engine = new SyncEngine({
      storage,
      serverUrl: () => "http://sync.test",
      platform: "ios",
      randomUUID: makeCounterId("bowel-upgrade-uuid"),
      fetchFn: async (url) => {
        seenUrls.push(String(url));
        const parsed = new URL(String(url));
        const et = parsed.searchParams.get("entityType");
        if (et === "bowel_entry") {
          assert.equal(parsed.searchParams.get("sinceSeq"), "0");
          return Response.json({
            ownerId,
            serverSeq: 3,
            hasMore: false,
            records: [
              {
                ownerId,
                entityType: "bowel_entry",
                recordId: preUpgradeBowel.id,
                op: "upsert",
                dateKey: preUpgradeBowel.date,
                payload: preUpgradeBowel,
                clientUpdatedAt: preUpgradeBowel.updatedAt,
                serverSeq: 3,
                deviceId: "dev-other",
                updatedAt: preUpgradeBowel.updatedAt,
              },
            ],
          });
        }
        if (et === "preferences") {
          assert.equal(parsed.searchParams.get("sinceSeq"), "0");
          return Response.json({
            ownerId,
            serverSeq: 4,
            hasMore: false,
            records: [
              {
                ownerId,
                entityType: "preferences",
                recordId: "singleton",
                op: "upsert",
                dateKey: null,
                payload: { showBowelTracking: true },
                clientUpdatedAt: "2026-12-28T08:16:00.000Z",
                serverSeq: 4,
                deviceId: "dev-other",
                updatedAt: "2026-12-28T08:16:00.000Z",
              },
            ],
          });
        }
        assert.equal(parsed.searchParams.get("sinceSeq"), "5");
        assert.equal(parsed.searchParams.get("syncCaps"), "recipe,bowel_entry,food_photo,meal_medal");
        return Response.json({
          ownerId,
          serverSeq: 5,
          hasMore: false,
          records: [],
        });
      },
    });
    t.after(() => engine.dispose());

    await engine.init();
    const res = await engine.pullIfNewer((records) => {
      appliedRecords.push(...records);
      return records.length;
    });

    assert.equal(seenUrls.length, 3);
    assert.equal(new URL(seenUrls[0]!).searchParams.get("entityType"), "bowel_entry");
    assert.equal(new URL(seenUrls[1]!).searchParams.get("entityType"), "preferences");
    assert.equal(new URL(seenUrls[2]!).searchParams.get("entityType"), null);
    assert.equal(res.pulled, 2);
    assert.equal(res.serverSeq, 5);
    assert.deepEqual(
      appliedRecords.map((r) => r.entityType),
      ["bowel_entry", "preferences"],
    );
    assert.deepEqual(JSON.parse(storage.data.get(`${SYNC_CAPS_KEY}.${ownerId}`) ?? "[]"), [
      "recipe",
      "food_photo",
      "meal_medal",
      "bowel_entry",
    ]);

    // Subsequent forced pull must NOT re-fetch entityType=bowel_entry or preferences.
    seenUrls.length = 0;
    await engine.pullIfNewer(() => 0, { force: true });
    assert.equal(seenUrls.length, 1);
    assert.equal(new URL(seenUrls[0]!).searchParams.get("entityType"), null);
  });
});

describe("bowel_entry & showBowelTracking sync", () => {
  it("diffs bowel entry upserts, updates, delete tombstones, snapshotAllSyncRecords, hasSyncableUserData, and showBowelTracking preference", () => {
    const base = createInitialFoodLogState();
    assert.equal(hasSyncableUserData(base), false);

    const withToggle = setShowBowelTracking(base, true);
    const toggleDiff = diffFoodLogState(base, withToggle, "owner-1", "2026-12-29T08:00:00.000Z", makeCounterId("mut"));
    assert.equal(toggleDiff.length, 1);
    assert.equal(toggleDiff[0]?.entityType, "preferences");
    assert.equal(toggleDiff[0]?.payload?.showBowelTracking, true);

    const logged = logBowelEntry(
      withToggle,
      {
        id: "bowel-1",
        date: "2026-12-29",
        hour: 8,
        minute: 15,
        bristolType: 4,
        volume: "medium",
        symptoms: ["bloating"],
      },
      "2026-12-29T08:15:00.000Z",
    );
    assert.equal(hasSyncableUserData(logged.state), true);

    const insertDiff = diffFoodLogState(
      withToggle,
      logged.state,
      "owner-1",
      "2026-12-29T08:15:00.000Z",
      makeCounterId("mut"),
    );
    assert.equal(insertDiff.length, 1);
    assert.equal(insertDiff[0]?.entityType, "bowel_entry");
    assert.equal(insertDiff[0]?.recordId, "bowel-1");
    assert.equal(insertDiff[0]?.op, "upsert");
    assert.equal(insertDiff[0]?.dateKey, "2026-12-29");
    assert.equal(SyncRecordEnvelopeSchema.safeParse(insertDiff[0]).success, true);

    const updated = updateBowelEntry(
      logged.state,
      "bowel-1",
      { bristolType: 6, urgency: "urgent", blood: true },
      "2026-12-29T08:20:00.000Z",
    );
    const updateDiff = diffFoodLogState(
      logged.state,
      updated,
      "owner-1",
      "2026-12-29T08:20:00.000Z",
      makeCounterId("mut"),
    );
    assert.equal(updateDiff.length, 1);
    assert.equal(updateDiff[0]?.entityType, "bowel_entry");
    assert.equal(updateDiff[0]?.op, "upsert");
    assert.equal(updateDiff[0]?.payload?.bristolType, 6);

    const snapshot = snapshotAllSyncRecords(updated, "owner-1", "2026-12-29T08:20:00.000Z", makeCounterId("snap"));
    const snapBowel = snapshot.find((r) => r.entityType === "bowel_entry" && r.recordId === "bowel-1");
    assert.ok(snapBowel);
    assert.equal(snapBowel.dateKey, "2026-12-29");
    const snapPrefs = snapshot.find((r) => r.entityType === "preferences");
    assert.equal(snapPrefs?.payload?.showBowelTracking, true);

    const deleted = deleteBowelEntry(updated, "bowel-1");
    const deleteDiff = diffFoodLogState(updated, deleted, "owner-1", "2026-12-29T08:25:00.000Z", makeCounterId("mut"));
    assert.equal(deleteDiff.length, 1);
    assert.equal(deleteDiff[0]?.entityType, "bowel_entry");
    assert.equal(deleteDiff[0]?.recordId, "bowel-1");
    assert.equal(deleteDiff[0]?.op, "delete");
    assert.equal(deleteDiff[0]?.dateKey, "2026-12-29");
  });

  it("pulls bowel_entry upserts, rejects invalid payloads, applies delete tombstones, respects pendingKeys, and pulls showBowelTracking", () => {
    const initial = createInitialFoodLogState();
    const validEntry: BowelEntry = {
      id: "bowel-pull-1",
      date: "2026-12-29",
      hour: 9,
      minute: 30,
      bristolType: 4,
      volume: "medium",
      createdAt: "2026-12-29T09:30:00.000Z",
      updatedAt: "2026-12-29T09:30:00.000Z",
    };
    const earlierEntry: BowelEntry = {
      id: "bowel-pull-0",
      date: "2026-12-29",
      hour: 7,
      minute: 10,
      bristolType: 3,
      createdAt: "2026-12-29T07:10:00.000Z",
      updatedAt: "2026-12-29T07:10:00.000Z",
    };

    const records: SyncServerRecord[] = [
      {
        ownerId: "owner-1",
        entityType: "bowel_entry",
        recordId: validEntry.id,
        op: "upsert",
        dateKey: validEntry.date,
        payload: validEntry as unknown as Record<string, unknown>,
        clientUpdatedAt: validEntry.updatedAt,
        serverSeq: 1,
        deviceId: "dev-2",
        updatedAt: validEntry.updatedAt,
      },
      {
        ownerId: "owner-1",
        entityType: "bowel_entry",
        recordId: earlierEntry.id,
        op: "upsert",
        dateKey: earlierEntry.date,
        payload: earlierEntry as unknown as Record<string, unknown>,
        clientUpdatedAt: earlierEntry.updatedAt,
        serverSeq: 2,
        deviceId: "dev-2",
        updatedAt: earlierEntry.updatedAt,
      },
      {
        ownerId: "owner-1",
        entityType: "bowel_entry",
        recordId: "bowel-invalid",
        op: "upsert",
        dateKey: "2026-12-29",
        payload: { id: "bowel-invalid", date: "2026-12-29", hour: 8, bristolType: 9 },
        clientUpdatedAt: "2026-12-29T08:00:00.000Z",
        serverSeq: 3,
        deviceId: "dev-2",
        updatedAt: "2026-12-29T08:00:00.000Z",
      },
      {
        ownerId: "owner-1",
        entityType: "preferences",
        recordId: "singleton",
        op: "upsert",
        dateKey: null,
        payload: { showBowelTracking: true },
        clientUpdatedAt: "2026-12-29T09:35:00.000Z",
        serverSeq: 4,
        deviceId: "dev-2",
        updatedAt: "2026-12-29T09:35:00.000Z",
      },
    ];

    const pulled = applyServerSyncRecords(initial, records);
    assert.equal(pulled.appliedCount, 3);
    assert.equal(pulled.state.showBowelTracking, true);
    assert.deepEqual(
      pulled.state.bowelEntries.map((e) => e.id),
      ["bowel-pull-0", "bowel-pull-1"],
    );

    // Pending key prevents server tombstone from clobbering local unsent edit
    const deleteRecord: SyncServerRecord = {
      ownerId: "owner-1",
      entityType: "bowel_entry",
      recordId: "bowel-pull-1",
      op: "delete",
      dateKey: "2026-12-29",
      payload: null,
      clientUpdatedAt: "2026-12-29T10:00:00.000Z",
      serverSeq: 5,
      deviceId: "dev-2",
      updatedAt: "2026-12-29T10:00:00.000Z",
    };

    const skipped = applyServerSyncRecords(pulled.state, [deleteRecord], new Set(["bowel_entry:bowel-pull-1"]));
    assert.equal(skipped.appliedCount, 0);
    assert.equal(skipped.state.bowelEntries.length, 2);

    // Applying delete tombstone without pending key removes the entry
    const deleted = applyServerSyncRecords(pulled.state, [deleteRecord]);
    assert.equal(deleted.appliedCount, 1);
    assert.deepEqual(
      deleted.state.bowelEntries.map((e) => e.id),
      ["bowel-pull-0"],
    );
  });
});

describe("dashboardLayout preferences sync", () => {
  it("diffs dashboardLayout changes, includes it in snapshotAllSyncRecords, and pulls valid/forward-compatible layouts while ignoring malformed payloads", () => {
    const initial = createInitialFoodLogState();
    const hidden = setDashboardCardVisible(initial, "weekly_review", false);
    const customized = reorderDashboardCards(hidden, 2, 0);

    const diff = diffFoodLogState(initial, customized, "owner-1", "2026-12-29T10:00:00.000Z", makeCounterId("mut"));
    assert.equal(diff.length, 1);
    assert.equal(diff[0]?.entityType, "preferences");
    assert.deepEqual(diff[0]?.payload?.dashboardLayout, customized.dashboardLayout);
    assert.equal(SyncRecordEnvelopeSchema.safeParse(diff[0]).success, true);

    // No-op diff when layout is unchanged
    assert.deepEqual(
      diffFoodLogState(customized, customized, "owner-1", "2026-12-29T10:01:00.000Z", makeCounterId("mut")),
      [],
    );

    // snapshotAllSyncRecords includes dashboardLayout in preferences
    const snapshot = snapshotAllSyncRecords(customized, "owner-1", "2026-12-29T10:02:00.000Z", makeCounterId("snap"));
    const snapPrefs = snapshot.find((r) => r.entityType === "preferences");
    assert.deepEqual(snapPrefs?.payload?.dashboardLayout, customized.dashboardLayout);

    // Pull valid layout including unknown future card IDs from a newer client
    const pullFutureRecord: SyncServerRecord = {
      ownerId: "owner-1",
      entityType: "preferences",
      recordId: "singleton",
      op: "upsert",
      dateKey: null,
      payload: {
        dashboardLayout: {
          order: ["weight_trend", "future_sleep_card_v2", "today_macros"],
          hidden: ["future_sleep_card_v2", "activity"],
        },
      },
      clientUpdatedAt: "2026-12-29T10:05:00.000Z",
      serverSeq: 10,
      deviceId: "dev-newer",
      updatedAt: "2026-12-29T10:05:00.000Z",
    };

    const pulled = applyServerSyncRecords(initial, [pullFutureRecord]);
    assert.equal(pulled.appliedCount, 1);
    assert.equal(pulled.state.dashboardLayout.order.length, DEFAULT_DASHBOARD_CARD_ORDER.length);
    assert.equal(pulled.state.dashboardLayout.order[0], "weight_trend");
    assert.equal(pulled.state.dashboardLayout.order[1], "today_macros");
    assert.deepEqual(pulled.state.dashboardLayout.hidden, ["activity"]);

    // Malformed non-object or unrelated payloads leave existing dashboardLayout untouched
    const malformedPayloads: unknown[] = [null, 42, "weight_trend", true, ["today_macros"], { unrelated: true }];
    for (let i = 0; i < malformedPayloads.length; i += 1) {
      const badRecord: SyncServerRecord = {
        ownerId: "owner-1",
        entityType: "preferences",
        recordId: "singleton",
        op: "upsert",
        dateKey: null,
        payload: { dashboardLayout: malformedPayloads[i] },
        clientUpdatedAt: "2026-12-29T10:06:00.000Z",
        serverSeq: 11 + i,
        deviceId: "dev-bad",
        updatedAt: "2026-12-29T10:06:00.000Z",
      };
      const next = applyServerSyncRecords(pulled.state, [badRecord]);
      assert.deepEqual(next.state.dashboardLayout, pulled.state.dashboardLayout);
    }
  });
});

describe("SyncEngine offline gating", () => {
  it("skips push and pull cleanly while offline without calling fetch or setting lastError, then flushes and pulls when online", async (t) => {
    const storage = createMemoryStorage();
    let online = false;
    let fetchCalls = 0;
    let errorCallbacks = 0;
    const pushedMutationIds: string[] = [];

    const engine = new SyncEngine({
      storage,
      serverUrl: () => "https://diana.example.com",
      platform: "ios",
      randomUUID: makeCounterId("offline-id"),
      idleDebounceMs: 60_000,
      maxWaitMs: 60_000,
      isOnline: () => online,
      onSyncError: () => {
        errorCallbacks += 1;
      },
      fetchFn: async (input, init) => {
        fetchCalls += 1;
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/sync/push")) {
          const parsed = SyncPushRequestSchema.parse(JSON.parse(String(init?.body ?? "{}")));
          const acked = parsed.records.map((r) => r.mutationId);
          pushedMutationIds.push(...acked);
          return Response.json({
            ok: true,
            ownerId: parsed.ownerId,
            ackedMutationIds: acked,
            applied: acked.length,
            ignoredStale: 0,
            serverSeq: 1,
            serverTime: "2026-12-25T10:00:00.000Z",
          });
        }
        const ownerId = new URL(url).searchParams.get("ownerId") ?? "owner-1";
        return Response.json({
          ownerId,
          serverSeq: 2,
          hasMore: false,
          records: [
            {
              ownerId,
              entityType: "food_entry",
              recordId: "pulled-after-reconnect",
              op: "upsert",
              dateKey: "2026-12-25",
              payload: sampleFoodEntry("pulled-after-reconnect", 420) as unknown as Record<string, unknown>,
              clientUpdatedAt: "2026-12-25T10:00:00.000Z",
              serverSeq: 2,
              deviceId: "dev-other",
              updatedAt: "2026-12-25T10:00:00.000Z",
            },
          ],
        });
      },
    });
    t.after(() => engine.dispose());

    await engine.init();
    engine.enqueue([
      makeEnvelope({
        ownerId: engine.getOwnerId(),
        entityType: "food_entry",
        recordId: "offline-entry-1",
        mutationId: "mut-offline-1",
      }),
    ]);

    assert.equal(engine.getQueueSize(), 1);

    // Offline flush must not call fetchFn, must not set lastError, and must preserve queued records.
    await engine.flush({ drainAll: true });
    assert.equal(fetchCalls, 0);
    assert.equal(errorCallbacks, 0);
    assert.equal(engine.getStatus().lastError, null);
    assert.equal(engine.getQueueSize(), 1);

    // Offline pull must not call fetchFn, must not set lastError, and must return 0 pulled.
    const offlinePull = await engine.pullIfNewer(() => 0, { force: true });
    assert.deepEqual(offlinePull, { pulled: 0, serverSeq: 0 });
    assert.equal(fetchCalls, 0);
    assert.equal(errorCallbacks, 0);
    assert.equal(engine.getStatus().lastError, null);

    // Transitioning online via handleOnline pushes queued records and pulls fresh records cleanly.
    online = true;
    const pulledIds: string[] = [];
    await engine.handleOnline((records) => {
      pulledIds.push(...records.map((r) => r.recordId));
      return records.length;
    });

    assert.equal(engine.getQueueSize(), 0);
    assert.deepEqual(pushedMutationIds, ["mut-offline-1"]);
    assert.deepEqual(pulledIds, ["pulled-after-reconnect"]);
    assert.equal(engine.getStatus().lastError, null);
    assert.equal(errorCallbacks, 0);
    assert.equal(engine.getLastServerSeq(), 2);
  });

  it("M1: dropping offline mid-push and mid-pull leaves lastError null, skips onSyncError, and preserves queue/retry", async (t) => {
    const storage = createMemoryStorage();
    let online = true;
    let errorCallbacks = 0;
    let pullAttempts = 0;

    const engine = new SyncEngine({
      storage,
      serverUrl: () => "https://diana.example.com",
      platform: "ios",
      randomUUID: makeCounterId("m1-id"),
      idleDebounceMs: 60_000,
      maxWaitMs: 60_000,
      backoffStepsMs: [50],
      isOnline: () => online,
      onSyncError: () => {
        errorCallbacks += 1;
      },
      fetchFn: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/sync/push")) {
          // Drop offline mid-push before fetch rejects with a network error.
          online = false;
          throw new TypeError("Network request failed");
        }
        pullAttempts += 1;
        if (pullAttempts === 1) {
          // Drop offline mid-pull before fetch rejects with a network error.
          online = false;
          throw new TypeError("Network request failed");
        }
        const ownerId = new URL(url).searchParams.get("ownerId") ?? "owner-1";
        return Response.json({
          ownerId,
          serverSeq: 3,
          hasMore: false,
          records: [
            {
              ownerId,
              entityType: "food_entry",
              recordId: "pulled-after-retry",
              op: "upsert",
              dateKey: "2026-12-25",
              payload: sampleFoodEntry("pulled-after-retry", 300) as unknown as Record<string, unknown>,
              clientUpdatedAt: "2026-12-25T10:00:00.000Z",
              serverSeq: 3,
              deviceId: "dev-other",
              updatedAt: "2026-12-25T10:00:00.000Z",
            },
          ],
        });
      },
    });
    t.after(() => engine.dispose());

    await engine.init();
    engine.enqueue([
      makeEnvelope({
        ownerId: engine.getOwnerId(),
        entityType: "food_entry",
        recordId: "mid-push-entry",
        mutationId: "mut-mid-push",
      }),
    ]);

    // Mid-push offline failure must not set lastError, must not call onSyncError, and must preserve the queue.
    await engine.flush({ drainAll: true });
    assert.equal(engine.getStatus().lastError, null);
    assert.equal(errorCallbacks, 0);
    assert.equal(engine.getQueueSize(), 1);

    // Mid-pull offline failure must not set lastError, must not call onSyncError, and must keep pullNeedsRetry set.
    online = true;
    const failedPull = await engine.pullIfNewer(() => 0, { force: true });
    assert.deepEqual(failedPull, { pulled: 0, serverSeq: 0 });
    assert.equal(engine.getStatus().lastError, null);
    assert.equal(errorCallbacks, 0);

    // Because pullNeedsRetry remained true, a non-forced pull once online again retries immediately.
    online = true;
    const retriedPull = await engine.pullIfNewer((records) => records.length);
    assert.equal(retriedPull.pulled, 1);
    assert.equal(retriedPull.serverSeq, 3);
    assert.equal(errorCallbacks, 0);
  });

  it("L1: handleOnline waits for an in-flight failing pull and then executes a fresh pull", async (t) => {
    const storage = createMemoryStorage();
    let pullAttempts = 0;
    const firstPullControl: { reject?: (err: Error) => void } = {};

    const engine = new SyncEngine({
      storage,
      serverUrl: () => "https://diana.example.com",
      platform: "ios",
      randomUUID: makeCounterId("l1-id"),
      idleDebounceMs: 60_000,
      maxWaitMs: 60_000,
      isOnline: () => true,
      fetchFn: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        pullAttempts += 1;
        if (pullAttempts === 1) {
          return await new Promise<Response>((_resolve, reject) => {
            firstPullControl.reject = reject;
          });
        }
        const ownerId = new URL(url).searchParams.get("ownerId") ?? "owner-1";
        return Response.json({
          ownerId,
          serverSeq: 7,
          hasMore: false,
          records: [
            {
              ownerId,
              entityType: "food_entry",
              recordId: "fresh-after-inflight-fail",
              op: "upsert",
              dateKey: "2026-12-25",
              payload: sampleFoodEntry("fresh-after-inflight-fail", 510) as unknown as Record<string, unknown>,
              clientUpdatedAt: "2026-12-25T10:00:00.000Z",
              serverSeq: 7,
              deviceId: "dev-other",
              updatedAt: "2026-12-25T10:00:00.000Z",
            },
          ],
        });
      },
    });
    t.after(() => engine.dispose());

    await engine.init();

    // Start an initial pull that will hang and then fail.
    const firstPullPromise = engine.pullIfNewer(() => 0, { force: true });
    while (!firstPullControl.reject) {
      await new Promise((r) => setImmediate(r));
    }

    // Reconnect arrives while the first pull is still in flight.
    const pulledIds: string[] = [];
    const reconnectPromise = engine.handleOnline((records) => {
      pulledIds.push(...records.map((r) => r.recordId));
      return records.length;
    });

    // Now the stale in-flight pull fails.
    firstPullControl.reject(new TypeError("Stale socket closed"));
    await firstPullPromise;
    await reconnectPromise;

    assert.equal(pullAttempts, 2);
    assert.deepEqual(pulledIds, ["fresh-after-inflight-fail"]);
    assert.equal(engine.getLastServerSeq(), 7);
    assert.equal(engine.getStatus().lastError, null);
  });

  it("diffs, snapshots, and pulls food_photo upserts/deletes and storeAiFoodPhotos preference", () => {
    const ownerId = "owner-photo-sync";
    const nowIso = "2026-12-29T12:00:00.000Z";
    const photo1: FoodPhoto = {
      id: "photo-sync-1",
      date: "2026-12-29",
      mimeType: "image/jpeg",
      width: 480,
      height: 360,
      imageBase64: "/9j/4AAQSkZJRg==",
      createdAt: nowIso,
    };

    const initial = createInitialFoodLogState();
    assert.equal(hasSyncableUserData(initial), false);

    // Adding a photo + toggling storeAiFoodPhotos emits food_photo upsert + preferences upsert
    const withPhoto = setStoreAiFoodPhotos(addFoodPhoto(initial, photo1), false);
    assert.equal(hasSyncableUserData(withPhoto), true);

    const diffAdded = diffFoodLogState(initial, withPhoto, ownerId, nowIso, makeCounterId());
    const addedByKey = new Map(diffAdded.map((r) => [`${r.entityType}:${r.recordId}`, r]));
    assert.equal(addedByKey.get("food_photo:photo-sync-1")?.op, "upsert");
    assert.equal(addedByKey.get("food_photo:photo-sync-1")?.dateKey, "2026-12-29");
    assert.equal(addedByKey.get("preferences:singleton")?.payload?.storeAiFoodPhotos, false);
    for (const rec of diffAdded) {
      assert.equal(SyncRecordEnvelopeSchema.safeParse(rec).success, true);
    }

    // snapshotAllSyncRecords includes food_photo and storeAiFoodPhotos
    const snap = snapshotAllSyncRecords(withPhoto, ownerId, nowIso, makeCounterId());
    assert.equal(
      snap.some((r) => r.entityType === "food_photo" && r.recordId === "photo-sync-1" && r.dateKey === "2026-12-29"),
      true,
    );
    const prefSnap = snap.find((r) => r.entityType === "preferences");
    assert.equal(prefSnap?.payload?.storeAiFoodPhotos, false);

    // Removing photo emits food_photo delete tombstone
    const afterRemove = removeFoodPhoto(withPhoto, photo1.id);
    const diffRemoved = diffFoodLogState(withPhoto, afterRemove, ownerId, nowIso, makeCounterId());
    assert.equal(diffRemoved.length, 1);
    assert.equal(diffRemoved[0]?.entityType, "food_photo");
    assert.equal(diffRemoved[0]?.recordId, "photo-sync-1");
    assert.equal(diffRemoved[0]?.op, "delete");
    assert.equal(diffRemoved[0]?.dateKey, "2026-12-29");

    // Pull upserts food_photo + preference on a second device (and ignores invalid food_photo payload)
    const entryWithPhoto: FoodEntry = { ...sampleFoodEntry("e-with-photo", 420), photoId: photo1.id };
    const deviceBBase: FoodLogState = { ...createInitialFoodLogState(), entries: [entryWithPhoto] };
    const pullUpsertRecords: SyncServerRecord[] = [
      {
        ownerId,
        entityType: "food_photo",
        recordId: photo1.id,
        op: "upsert",
        dateKey: photo1.date,
        payload: photo1 as unknown as Record<string, unknown>,
        clientUpdatedAt: nowIso,
        serverSeq: 1,
        deviceId: "dev-a",
        updatedAt: nowIso,
      },
      {
        ownerId,
        entityType: "food_photo",
        recordId: "invalid-photo",
        op: "upsert",
        dateKey: "2026-12-29",
        payload: { id: "invalid-photo", mimeType: "image/png" },
        clientUpdatedAt: nowIso,
        serverSeq: 2,
        deviceId: "dev-a",
        updatedAt: nowIso,
      },
      {
        ownerId,
        entityType: "preferences",
        recordId: "singleton",
        op: "upsert",
        dateKey: null,
        payload: { storeAiFoodPhotos: false, logFoodLocation: true },
        clientUpdatedAt: nowIso,
        serverSeq: 3,
        deviceId: "dev-a",
        updatedAt: nowIso,
      },
    ];
    const pulled = applyServerSyncRecords(deviceBBase, pullUpsertRecords);
    assert.equal(pulled.appliedCount, 2);
    assert.deepEqual(pulled.state.foodPhotos, [photo1]);
    assert.equal(pulled.state.storeAiFoodPhotos, false);
    assert.equal(pulled.state.logFoodLocation, true);

    // Pull delete tombstone removes food_photo AND strips dangling photoId from local entries
    const pullDeleteRecords: SyncServerRecord[] = [
      {
        ownerId,
        entityType: "food_photo",
        recordId: photo1.id,
        op: "delete",
        dateKey: photo1.date,
        payload: null,
        clientUpdatedAt: "2026-12-29T13:00:00.000Z",
        serverSeq: 4,
        deviceId: "dev-a",
        updatedAt: "2026-12-29T13:00:00.000Z",
      },
    ];
    const afterPullDelete = applyServerSyncRecords(pulled.state, pullDeleteRecords);
    assert.equal(afterPullDelete.appliedCount, 1);
    assert.deepEqual(afterPullDelete.state.foodPhotos, []);
    assert.equal(afterPullDelete.state.entries[0]?.photoId, undefined);
  });

  it("prunes orphaned FoodPhoto when pulling food_entry delete tombstone, unless another entry references it", () => {
    const ownerId = "owner-orphan-pull";
    const nowIso = "2026-12-29T12:00:00.000Z";
    const photo1: FoodPhoto = {
      id: "photo-orphan-1",
      date: "2026-12-29",
      mimeType: "image/jpeg",
      width: 480,
      height: 360,
      imageBase64: "/9j/4AAQSkZJRg==",
      createdAt: nowIso,
    };
    const entryA: FoodEntry = { ...sampleFoodEntry("e-a", 300), photoId: photo1.id };
    const entryB: FoodEntry = { ...sampleFoodEntry("e-b", 200), photoId: photo1.id };
    const baseState: FoodLogState = {
      ...createInitialFoodLogState(),
      entries: [entryA, entryB],
      foodPhotos: [photo1],
    };

    // Deleting only entryA keeps photo1 because entryB still references it
    const afterFirstDelete = applyServerSyncRecords(baseState, [
      {
        ownerId,
        entityType: "food_entry",
        recordId: "e-a",
        op: "delete",
        dateKey: entryA.date,
        payload: null,
        clientUpdatedAt: nowIso,
        serverSeq: 1,
        deviceId: "dev-a",
        updatedAt: nowIso,
      },
    ]);
    assert.equal(afterFirstDelete.state.entries.length, 1);
    assert.deepEqual(afterFirstDelete.state.foodPhotos, [photo1]);

    // Deleting entryB removes the last reference, so orphaned photo1 is pruned
    const afterSecondDelete = applyServerSyncRecords(afterFirstDelete.state, [
      {
        ownerId,
        entityType: "food_entry",
        recordId: "e-b",
        op: "delete",
        dateKey: entryB.date,
        payload: null,
        clientUpdatedAt: "2026-12-29T13:00:00.000Z",
        serverSeq: 2,
        deviceId: "dev-a",
        updatedAt: "2026-12-29T13:00:00.000Z",
      },
    ]);
    assert.equal(afterSecondDelete.state.entries.length, 0);
    assert.deepEqual(afterSecondDelete.state.foodPhotos, []);
  });

  it("advertises food_photo capability and runs catch-up pulls on upgrade from older cursor", async () => {
    const storage = createMemoryStorage();
    const ownerId = "owner-cap-upgrade";
    await storage.setItem(OWNER_ID_KEY, ownerId);
    await storage.setItem(`${LAST_SERVER_SEQ_KEY}.${ownerId}`, "42");
    await storage.setItem(`${SYNC_CAPS_KEY}.${ownerId}`, JSON.stringify(["recipe", "bowel_entry", "meal_medal"]));

    const requestedUrls: string[] = [];
    const engine = new SyncEngine({
      storage,
      fetchFn: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        requestedUrls.push(url);
        return new Response(JSON.stringify({ ownerId, serverSeq: 42, records: [], hasMore: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
      serverUrl: () => "https://diana.example",
      platform: "ios",
      randomUUID: makeCounterId("uuid"),
    });

    await engine.pullIfNewer(() => 0, { force: true });

    const catchUpTypes = requestedUrls
      .filter((u) => u.includes("entityType="))
      .map((u) => new URL(u).searchParams.get("entityType"));
    assert.deepEqual(catchUpTypes, ["food_photo", "food_entry", "preferences"]);

    const incrementalUrl = requestedUrls.find((u) => u.includes("syncCaps="));
    assert.ok(incrementalUrl);
    assert.equal(new URL(incrementalUrl).searchParams.get("syncCaps"), "recipe,bowel_entry,food_photo,meal_medal");

    const storedCaps = JSON.parse((await storage.getItem(`${SYNC_CAPS_KEY}.${ownerId}`)) ?? "[]") as string[];
    assert.equal(storedCaps.includes("food_photo"), true);
    engine.dispose();
  });

  it("splits large food_photo mutations in SyncOutboxQueue into <= 256 KB chunks and drains cleanly", async () => {
    const storage = createMemoryStorage();
    const queue = new SyncOutboxQueue(storage);
    await queue.hydrate();

    const largeBase64 = `/9j/${"A".repeat(100_000)}`;
    const records: SyncRecordEnvelope[] = Array.from({ length: 6 }, (_, i) => ({
      mutationId: `mut-photo-${i}`,
      ownerId: "owner-q-bytes",
      entityType: "food_photo" as const,
      recordId: `photo-big-${i}`,
      op: "upsert" as const,
      dateKey: "2026-12-29",
      payload: {
        id: `photo-big-${i}`,
        date: "2026-12-29",
        mimeType: "image/jpeg",
        width: 480,
        height: 360,
        imageBase64: largeBase64,
        createdAt: "2026-12-29T12:00:00.000Z",
      },
      updatedAt: "2026-12-29T12:00:00.000Z",
    }));

    queue.enqueueMany(records);
    await queue.flushPersistence();

    const chunkEntries = Array.from(storage.data.entries()).filter(([k]) => k.startsWith("diana.sync.q.c."));
    assert.ok(chunkEntries.length >= 3, `expected >= 3 byte-bounded chunks, got ${chunkEntries.length}`);
    for (const [, value] of chunkEntries) {
      assert.ok(
        utf8ByteLength(value) <= MAX_CHUNK_BYTES,
        `chunk exceeded MAX_CHUNK_BYTES: ${utf8ByteLength(value)} > ${MAX_CHUNK_BYTES}`,
      );
    }

    // Hydrate into a fresh queue instance and drain all records
    const queue2 = new SyncOutboxQueue(storage);
    await queue2.hydrate();
    assert.equal(queue2.size, 6);
    assert.deepEqual(
      queue2.all().map((r) => r.recordId),
      records.map((r) => r.recordId),
    );
    queue2.removeAcked(records.map((r) => r.mutationId));
    await queue2.flushPersistence();
    assert.equal(queue2.size, 0);
  });

  it("skips oversized >60 KB food_photo records during web keepalive flush so smaller records still flush", async () => {
    const storage = createMemoryStorage();
    const sentPayloads: SyncPushRequest[] = [];
    const sentByteSizes: number[] = [];

    const engine = new SyncEngine({
      storage,
      fetchFn: async (_input, init) => {
        const bodyStr = typeof init?.body === "string" ? init.body : "";
        sentByteSizes.push(utf8ByteLength(bodyStr));
        const parsed = JSON.parse(bodyStr) as SyncPushRequest;
        sentPayloads.push(parsed);
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId: parsed.ownerId,
            ackedMutationIds: parsed.records.map((r) => r.mutationId),
            applied: parsed.records.length,
            ignoredStale: 0,
            serverSeq: 10,
            serverTime: "2026-12-29T12:00:05.000Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
      serverUrl: () => "https://diana.example",
      platform: "web",
      randomUUID: makeCounterId("uuid"),
    });

    await engine.init();
    const ownerId = engine.getOwnerId();

    const oversizedPhotoRecord: SyncRecordEnvelope = {
      mutationId: "mut-big-photo",
      ownerId,
      entityType: "food_photo",
      recordId: "photo-oversized",
      op: "upsert",
      dateKey: "2026-12-29",
      payload: {
        id: "photo-oversized",
        date: "2026-12-29",
        mimeType: "image/jpeg",
        width: 480,
        height: 360,
        imageBase64: `/9j/${"A".repeat(80_000)}`,
        createdAt: "2026-12-29T12:00:00.000Z",
      },
      updatedAt: "2026-12-29T12:00:00.000Z",
    };

    const smallEntryRecord: SyncRecordEnvelope = {
      mutationId: "mut-small-entry",
      ownerId,
      entityType: "food_entry",
      recordId: "entry-small",
      op: "upsert",
      dateKey: "2026-12-29",
      payload: sampleFoodEntry("entry-small", 350) as unknown as Record<string, unknown>,
      updatedAt: "2026-12-29T12:00:01.000Z",
    };

    engine.enqueue([oversizedPhotoRecord, smallEntryRecord]);
    await engine.flush({ keepalive: true });

    // Only the small entry was sent during keepalive, staying under KEEPALIVE_MAX_BATCH_BYTES
    assert.equal(sentPayloads.length, 1);
    assert.ok(sentByteSizes[0]! <= KEEPALIVE_MAX_BATCH_BYTES);
    assert.deepEqual(
      sentPayloads[0]!.records.map((r) => r.mutationId),
      ["mut-small-entry"],
    );
    // The oversized photo stays queued for the next normal flush
    assert.equal(engine.getQueueSize(), 1);

    // Normal flush now sends the oversized photo cleanly
    await engine.flush({ drainAll: true });
    assert.equal(sentPayloads.length, 2);
    assert.deepEqual(
      sentPayloads[1]!.records.map((r) => r.mutationId),
      ["mut-big-photo"],
    );
    assert.equal(engine.getQueueSize(), 0);
    engine.dispose();
  });

  it("defers food_photo payloads in SyncOutboxQueue under a 5 MB quota and hydrates real base64 on flush", async () => {
    const QUOTA_BYTES = 5 * 1024 * 1024;
    const data = new Map<string, string>();
    const totalStoredBytes = () => {
      let sum = 0;
      for (const [k, v] of data.entries()) {
        sum += utf8ByteLength(k) + utf8ByteLength(v);
      }
      return sum;
    };
    const quotaStorage: KeyValueStorage = {
      async getItem(key) {
        return data.get(key) ?? null;
      },
      async setItem(key, value) {
        const prev = data.get(key);
        const delta = utf8ByteLength(value) - (prev !== undefined ? utf8ByteLength(prev) : -utf8ByteLength(key));
        if (totalStoredBytes() + delta > QUOTA_BYTES) {
          throw new Error("QuotaExceededError");
        }
        data.set(key, value);
      },
      async removeItem(key) {
        data.delete(key);
      },
      async getAllKeys() {
        return Array.from(data.keys());
      },
    };

    const localPhotos = new Map<string, FoodPhoto>();
    const photoBase64 = `/9j/${"B".repeat(50_000)}`;
    for (let i = 0; i < 120; i += 1) {
      const id = `deferred-photo-${i}`;
      localPhotos.set(id, {
        id,
        date: "2026-12-29",
        mimeType: "image/jpeg",
        width: 480,
        height: 360,
        imageBase64: photoBase64,
        createdAt: "2026-12-29T12:00:00.000Z",
      });
    }

    const flushedPhotoIds: string[] = [];
    const engine = new SyncEngine({
      storage: quotaStorage,
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as SyncPushRequest;
        for (const rec of body.records) {
          if (rec.entityType === "food_photo" && rec.op === "upsert") {
            assert.equal(rec.payload?.__deferredPhoto, undefined);
            assert.equal(rec.payload?.imageBase64, photoBase64);
            flushedPhotoIds.push(rec.recordId);
          }
        }
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId: body.ownerId,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            applied: body.records.length,
            ignoredStale: 0,
            serverSeq: flushedPhotoIds.length,
            serverTime: "2026-12-29T12:05:00.000Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
      serverUrl: () => "https://diana.example",
      platform: "web",
      randomUUID: makeCounterId("uuid"),
      resolveFoodPhotoPayload: (photoId) => {
        const photo = localPhotos.get(photoId);
        return photo ? { ...photo } : null;
      },
    });

    await engine.init();
    const ownerId = engine.getOwnerId();

    const envelopes: SyncRecordEnvelope[] = Array.from(localPhotos.values(), (photo, idx) => ({
      mutationId: `mut-def-${idx}`,
      ownerId,
      entityType: "food_photo",
      recordId: photo.id,
      op: "upsert",
      dateKey: photo.date,
      payload: { ...photo },
      updatedAt: "2026-12-29T12:00:00.000Z",
    }));

    engine.enqueue(envelopes);
    await engine.waitForStorage();

    // 120 x 50 KB = ~6 MB raw, but deferred stubs stay well under 50 KB in storage!
    const storedBytes = totalStoredBytes();
    assert.ok(storedBytes < 50 * 1024, `expected < 50 KB stored, got ${storedBytes} bytes`);

    // Delete one photo locally before flush: its stale queued mutation must be dropped without sending.
    localPhotos.delete("deferred-photo-0");

    await engine.flush({ drainAll: true });
    assert.equal(engine.getQueueSize(), 0);
    assert.equal(flushedPhotoIds.length, 119);
    assert.equal(flushedPhotoIds.includes("deferred-photo-0"), false);
    engine.dispose();
  });

  it("rolls back newly written chunks on storage quota failure mid-persistFullNow and sweeps orphan chunks on hydrate", async () => {
    const data = new Map<string, string>();
    let failOnChunkWriteNumber: number | null = null;
    let chunkWriteCount = 0;

    const flakyStorage: KeyValueStorage = {
      async getItem(key) {
        return data.get(key) ?? null;
      },
      async setItem(key, value) {
        if (key.startsWith("diana.sync.q.c.")) {
          chunkWriteCount += 1;
          if (failOnChunkWriteNumber !== null && chunkWriteCount === failOnChunkWriteNumber) {
            throw new Error("QuotaExceededError");
          }
        }
        data.set(key, value);
      },
      async removeItem(key) {
        data.delete(key);
      },
      async getAllKeys() {
        return Array.from(data.keys());
      },
    };

    const queue = new SyncOutboxQueue(flakyStorage);
    await queue.hydrate();

    // Seed 50 records -> 3 chunks (20, 20, 10).
    const records: SyncRecordEnvelope[] = Array.from({ length: 50 }, (_, i) =>
      makeEnvelope({
        entityType: "food_entry",
        recordId: `entry-rb-${i}`,
        mutationId: `mut-rb-${i}`,
      }),
    );
    queue.enqueueMany(records);
    await queue.flushPersistence();

    const indexBefore = data.get("diana.sync.q.index");
    assert.ok(indexBefore);
    const chunkKeysBefore = Array.from(data.keys())
      .filter((k) => k.startsWith("diana.sync.q.c."))
      .sort();
    assert.equal(chunkKeysBefore.length, 3);

    // Trigger persistFullNow via removeAcked(1 item), failing on the 2nd new chunk write.
    chunkWriteCount = 0;
    failOnChunkWriteNumber = 2;
    queue.removeAcked(["mut-rb-0"]);
    await queue.flushPersistence();

    // Newly written chunk #1 must have been rolled back; index and chunk keys must stay consistent!
    assert.equal(data.get("diana.sync.q.index"), indexBefore);
    const chunkKeysAfterFailure = Array.from(data.keys())
      .filter((k) => k.startsWith("diana.sync.q.c."))
      .sort();
    assert.deepEqual(chunkKeysAfterFailure, chunkKeysBefore);

    // Recover storage, inject a stray orphan chunk from a simulated crash, drain all remaining items, and restart.
    failOnChunkWriteNumber = null;
    data.set("diana.sync.q.c.9999", "[]");
    queue.removeAcked(records.slice(1).map((r) => r.mutationId));
    await queue.flushPersistence();
    assert.equal(queue.size, 0);

    // Hydrate a fresh queue instance -> startup sweep removes any orphan chunks.
    const queue2 = new SyncOutboxQueue(flakyStorage);
    await queue2.hydrate();
    assert.equal(queue2.size, 0);
    const remainingChunkKeys = Array.from(data.keys()).filter((k) => k.startsWith("diana.sync.q.c."));
    assert.deepEqual(remainingChunkKeys, []);
  });

  it("recovers on-disk chunks on failed index read so subsequent enqueues never lose existing items", async () => {
    const data = new Map<string, string>();
    let failIndexRead = false;

    const storage: KeyValueStorage = {
      async getItem(key) {
        if (key === "diana.sync.q.index" && failIndexRead) {
          throw new Error("Transient AsyncStorage read failure");
        }
        return data.get(key) ?? null;
      },
      async setItem(key, value) {
        data.set(key, value);
      },
      async removeItem(key) {
        data.delete(key);
      },
      async getAllKeys() {
        return Array.from(data.keys());
      },
    };

    const q1 = new SyncOutboxQueue(storage);
    await q1.hydrate();
    q1.enqueueMany([
      makeEnvelope({ entityType: "food_entry", recordId: "e-keep-1", mutationId: "m-keep-1" }),
      makeEnvelope({ entityType: "food_entry", recordId: "e-keep-2", mutationId: "m-keep-2" }),
    ]);
    await q1.flushPersistence();

    // Failed index read recovers chunks via getAllKeys and preserves them even when a new item is enqueued.
    failIndexRead = true;
    const q2 = new SyncOutboxQueue(storage);
    await q2.hydrate();
    assert.equal(q2.size, 2);
    q2.enqueue(makeEnvelope({ entityType: "food_entry", recordId: "e-keep-3", mutationId: "m-keep-3" }));
    await q2.flushPersistence();

    // Next healthy launch recovers all 3 queued items intact.
    failIndexRead = false;
    const q3 = new SyncOutboxQueue(storage);
    await q3.hydrate();
    assert.equal(q3.size, 3);
    assert.deepEqual(
      q3.peekBatch(10).map((r) => r.recordId),
      ["e-keep-1", "e-keep-2", "e-keep-3"],
    );
  });

  it("stays unhydrated without deleting chunks when a chunk read persistently throws during hydrate", async () => {
    const data = new Map<string, string>();
    let failChunkReadKey: string | null = null;

    const storage: KeyValueStorage = {
      async getItem(key) {
        if (key === failChunkReadKey) {
          throw new Error("Transient chunk read failure");
        }
        return data.get(key) ?? null;
      },
      async setItem(key, value) {
        data.set(key, value);
      },
      async removeItem(key) {
        data.delete(key);
      },
      async getAllKeys() {
        return Array.from(data.keys());
      },
    };

    const q1 = new SyncOutboxQueue(storage);
    await q1.hydrate();
    const batch = Array.from({ length: 25 }, (_, i) =>
      makeEnvelope({ entityType: "food_entry", recordId: `e-chunk-${i}`, mutationId: `m-chunk-${i}` }),
    );
    q1.enqueueMany(batch);
    await q1.flushPersistence();

    const firstChunkKey = Array.from(data.keys())
      .filter((k) => k.startsWith("diana.sync.q.c."))
      .sort()[0]!;
    failChunkReadKey = firstChunkKey;

    const q2 = new SyncOutboxQueue(storage);
    await q2.hydrate();
    assert.equal(data.has(firstChunkKey), true);

    failChunkReadKey = null;
    const q3 = new SyncOutboxQueue(storage);
    await q3.hydrate();
    assert.equal(q3.size, 25);
  });

  it("keeps queued food_photo in the outbox when photo load failed (resolver returns undefined)", async () => {
    const storage = createMemoryStorage();
    storage.data.set(OWNER_ID_KEY, "owner-photo-load-fail");

    let pushCount = 0;
    let photosLoadedCleanly = false;
    const photoPayload = {
      id: "photo-keep-1",
      date: "2026-12-29",
      mimeType: "image/jpeg",
      width: 480,
      height: 360,
      imageBase64: "/9j/4AAQSkZJRg==",
      createdAt: "2026-12-29T12:00:00.000Z",
    };

    const engine = new SyncEngine({
      storage,
      serverUrl: () => "https://sync.example",
      platform: "web",
      randomUUID: () => "uuid-photo-fail",
      resolveFoodPhotoPayload: (photoId) => {
        if (!photosLoadedCleanly) return undefined;
        return photoId === photoPayload.id ? photoPayload : null;
      },
      fetchFn: (async (_url, init) => {
        pushCount += 1;
        const body = JSON.parse(String(init?.body)) as { ownerId: string; records: SyncRecordEnvelope[] };
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId: body.ownerId,
            serverSeq: 1,
            applied: body.records.length,
            ignoredStale: 0,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            serverTime: "2026-12-29T12:01:00.000Z",
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    await engine.init();
    engine.enqueue([
      makeEnvelope({
        ownerId: "owner-photo-load-fail",
        entityType: "food_photo",
        recordId: photoPayload.id,
        mutationId: "mut-photo-keep-1",
        dateKey: photoPayload.date,
        payload: photoPayload,
      }),
    ]);

    // Flush while photosLoadFailed (resolver returns undefined) -> must NOT drop the queued photo.
    await engine.flush();
    assert.equal(pushCount, 0);
    assert.equal(engine.getQueueSize(), 1);

    // Once photos load cleanly, the next flush sends the real payload and drains the queue.
    photosLoadedCleanly = true;
    await engine.flush();
    assert.equal(pushCount, 1);
    assert.equal(engine.getQueueSize(), 0);
    engine.dispose();
  });

  it("requireAuth gates push, pull, reconnect, and lifecycle flushes until authenticated while keeping local queue durable", async () => {
    const storage = createMemoryStorage();
    let fetchCalls = 0;
    const syncErrors: unknown[] = [];

    const engine = new SyncEngine({
      storage,
      serverUrl: () => "https://sync.example",
      requireAuth: true,
      platform: "ios",
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 20,
      maxWaitMs: 50,
      backoffStepsMs: [20],
      onSyncError: (info) => syncErrors.push(info),
      fetchFn: (async (url, init) => {
        fetchCalls += 1;
        const urlStr = String(url);
        if (urlStr.includes("/api/sync/pull")) {
          return new Response(JSON.stringify({ ownerId: "canon-1", serverSeq: 5, records: [], hasMore: false }), {
            status: 200,
          });
        }
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId: body.ownerId,
            serverSeq: 6,
            applied: body.records.length,
            ignoredStale: 0,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            serverTime: "2026-12-31T08:00:00.000Z",
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    await engine.init();
    engine.enqueue([
      makeEnvelope({
        ownerId: engine.getOwnerId(),
        entityType: "food_entry",
        recordId: "e-local-1",
        mutationId: "m-1",
      }),
    ]);

    await engine.flush({ drainAll: true });
    await engine.pullIfNewer(() => 0, { force: true });
    await engine.handleOnline(() => 0);
    engine.onAppStateChange("background");
    engine.onAppStateChange("active");
    engine.onWebVisibilityChange(true);
    engine.onWebVisibilityChange(false);

    await new Promise((r) => setTimeout(r, 40));

    assert.equal(fetchCalls, 0, "must never fire sync HTTP requests when signed out");
    assert.equal(syncErrors.length, 0, "must not emit sync_error analytics while signed out");
    assert.equal(engine.getStatus().lastError, null);
    assert.equal(engine.getQueueSize(), 1, "local mutations must remain durably queued");

    // Once authenticated, queued records flush and pull succeeds.
    await engine.adoptAuthenticatedOwner("canon-1", "diana_sess_valid");
    await engine.flush({ drainAll: true });
    const pullRes = await engine.pullIfNewer(() => 0, { force: true });
    assert.equal(engine.getQueueSize(), 0);
    assert.equal(pullRes.serverSeq, 5);
    assert.equal(fetchCalls, 2);

    // Signing out stops further syncs and clears stale status while preserving local queue.
    engine.clearAuthToken();
    engine.enqueue([
      makeEnvelope({ ownerId: "canon-1", entityType: "food_entry", recordId: "e-local-2", mutationId: "m-2" }),
    ]);
    await engine.flush({ drainAll: true });
    await engine.pullIfNewer(() => 0, { force: true });
    assert.equal(fetchCalls, 2, "must not fire sync requests after clearAuthToken");
    assert.equal(engine.getQueueSize(), 1);
    assert.equal(engine.getStatus().lastError, null);
    assert.equal(engine.getStatus().lastStatus, null);
    engine.dispose();
  });

  it("stops automatic backoff loops and unforced pulls on 401/403 until auth is refreshed", async () => {
    const storage = createMemoryStorage();
    let fetchCalls = 0;
    let rejectAuth = true;

    const engine = new SyncEngine({
      storage,
      serverUrl: () => "https://sync.example",
      requireAuth: true,
      platform: "android",
      randomUUID: makeCounterId("uuid"),
      idleDebounceMs: 15,
      maxWaitMs: 30,
      backoffStepsMs: [15],
      fetchFn: (async (url, init) => {
        fetchCalls += 1;
        if (rejectAuth) {
          return new Response("Session expired", { status: 401 });
        }
        const urlStr = String(url);
        if (urlStr.includes("/api/sync/pull")) {
          return new Response(JSON.stringify({ ownerId: "canon-2", serverSeq: 2, records: [], hasMore: false }), {
            status: 200,
          });
        }
        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId: body.ownerId,
            serverSeq: 2,
            applied: body.records.length,
            ignoredStale: 0,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            serverTime: "2026-12-31T08:05:00.000Z",
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });

    await engine.adoptAuthenticatedOwner("canon-2", "expired_token");
    engine.enqueue([
      makeEnvelope({ ownerId: "canon-2", entityType: "food_entry", recordId: "e-exp-1", mutationId: "m-exp-1" }),
    ]);

    await engine.flush({ drainAll: true });
    assert.equal(fetchCalls, 1);
    assert.equal(engine.getQueueSize(), 1, "401 must keep queued record");
    assert.equal(engine.getStatus().lastStatus, 401);
    assert.equal(engine.getStatus().lastError, "HTTP 401");

    // Wait longer than backoffStepsMs and trigger enqueue/lifecycle/pull/reconnect — must NOT retry automatically.
    engine.enqueue([
      makeEnvelope({ ownerId: "canon-2", entityType: "food_entry", recordId: "e-exp-2", mutationId: "m-exp-2" }),
    ]);
    engine.onAppStateChange("background");
    engine.onAppStateChange("active");
    engine.onWebVisibilityChange(true);
    engine.onWebVisibilityChange(false);
    await new Promise((r) => setTimeout(r, 45));
    await engine.pullIfNewer(() => 0);
    await engine.handleOnline(() => 0);
    assert.equal(fetchCalls, 1, "must not spin on 401 via backoff, enqueue, app state, web visibility, or pull");

    // Explicit manual flush is still allowed through.
    await engine.flush({ drainAll: true, manual: true });
    assert.equal(fetchCalls, 2, "manual flush must be allowed even after 401");

    // Re-authenticating clears 401 status and allows push + pull to succeed.
    rejectAuth = false;
    await engine.adoptAuthenticatedOwner("canon-2", "fresh_token");
    assert.equal(engine.getStatus().lastStatus, null);
    assert.equal(engine.getStatus().lastError, null);

    await engine.flush({ drainAll: true });
    assert.equal(engine.getQueueSize(), 0);
    assert.equal(fetchCalls, 3);
    engine.dispose();
  });

  it("diffs, snapshots, and merges meal_medal state across devices cleanly", () => {
    const empty = createInitialFoodLogState();
    const rolled = evaluateMealMedalRoll({
      state: createInitialMealMedalState(),
      date: "2027-01-02",
      hour: 13,
      kcal: 620,
      protein: 45,
      fat: 18,
      carbs: 68,
      fiber: 11,
      distinctItemCount: 3,
      nutriScoreGrade: "A",
      loggedAtIso: "2027-01-02T13:05:00.000Z",
      randomFn: () => 0.1,
    });
    const withMedals: FoodLogState = {
      ...empty,
      showMealMedals: false,
      mealMedals: rolled.state,
    };

    assert.equal(hasSyncableUserData(withMedals), true);
    const diff = diffFoodLogState(empty, withMedals, "owner-medal", "2027-01-02T13:05:00.000Z", makeCounterId("mm"));
    const medalRec = diff.find((r) => r.entityType === "meal_medal");
    assert.ok(medalRec && medalRec.op === "upsert" && medalRec.recordId === MEAL_MEDAL_SYNC_RECORD_ID);

    const snap = snapshotAllSyncRecords(withMedals, "owner-medal", "2027-01-02T13:05:00.000Z", makeCounterId("snap"));
    assert.equal(
      snap.some((r) => r.entityType === "meal_medal"),
      true,
    );

    const serverRecords: SyncServerRecord[] = diff.map((r, i) => ({
      ownerId: "owner-medal",
      entityType: r.entityType,
      recordId: r.recordId,
      op: r.op,
      dateKey: r.dateKey ?? null,
      payload: r.payload ?? null,
      clientUpdatedAt: r.updatedAt,
      serverSeq: i + 1,
      deviceId: "dev-a",
      updatedAt: r.updatedAt,
    }));

    const pulled = applyServerSyncRecords(createInitialFoodLogState(), serverRecords);
    assert.equal(pulled.state.showMealMedals, false);
    assert.equal(pulled.state.mealMedals.awards.length, 1);
    assert.equal(pulled.state.mealMedals.totalXp, rolled.state.totalXp);
  });

  it("merges incoming server meal_medal with pending local meal_medal without dropping either device's awards or XP", () => {
    // Device A earned starter medal at 08:00 locally (still pending in outbox).
    const devARoll = evaluateMealMedalRoll({
      state: createInitialMealMedalState(),
      date: "2027-01-02",
      hour: 8,
      kcal: 550,
      protein: 38,
      fat: 16,
      carbs: 62,
      fiber: 8,
      distinctItemCount: 3,
      nutriScoreGrade: "A",
      loggedAtIso: "2027-01-02T08:05:00.000Z",
      randomFn: () => 0.0,
    });
    const localState: FoodLogState = {
      ...createInitialFoodLogState(),
      mealMedals: devARoll.state,
    };

    // Device B (on server) earned a different seasonal medal at 13:00 after starter was already claimed.
    const devBBase = {
      ...createInitialMealMedalState(),
      starterClaimed: true,
      mealsSinceLastWin: 6,
    };
    const devBRoll = evaluateMealMedalRoll({
      state: devBBase,
      date: "2027-01-02",
      hour: 13,
      kcal: 640,
      protein: 45,
      fat: 20,
      carbs: 68,
      fiber: 12,
      distinctItemCount: 3,
      nutriScoreGrade: "A",
      loggedAtIso: "2027-01-02T13:05:00.000Z",
      randomFn: () => 0.2,
    });
    assert.ok(devARoll.award);
    assert.ok(devBRoll.award);
    assert.notEqual(devARoll.award.id, devBRoll.award.id);

    const serverRec: SyncServerRecord = {
      ownerId: "owner-two-device",
      entityType: "meal_medal",
      recordId: MEAL_MEDAL_SYNC_RECORD_ID,
      op: "upsert",
      dateKey: null,
      payload: devBRoll.state as unknown as Record<string, unknown>,
      clientUpdatedAt: "2027-01-02T13:05:00.000Z",
      serverSeq: 12,
      deviceId: "dev-b",
      updatedAt: "2027-01-02T13:05:00.000Z",
    };

    // Even when meal_medal:state is in pendingKeys, pull MUST merge instead of skipping!
    const pendingKeys = new Set<string>([`meal_medal:${MEAL_MEDAL_SYNC_RECORD_ID}`]);
    const pulled = applyServerSyncRecords(localState, [serverRec], pendingKeys);

    assert.equal(pulled.appliedCount, 1);
    const mergedIds = pulled.state.mealMedals.awards.map((a) => a.id);
    assert.ok(mergedIds.includes(devARoll.award.id), "local pending award must be preserved");
    assert.ok(mergedIds.includes(devBRoll.award.id), "remote server award must be merged in");
    assert.equal(pulled.state.mealMedals.awards.length, 2);
    assert.equal(
      pulled.state.mealMedals.totalXp,
      devARoll.award.xpAwarded + devBRoll.award.xpAwarded,
      "merged totalXp must equal the sum of both devices' awards",
    );
  });

  it("defers meal_medal push & pull cleanly against an older API (v3) while continuing to sync food_entry", async () => {
    const storage = createMemoryStorage();
    const ownerId = "owner-forward-safe";
    await storage.setItem(OWNER_ID_KEY, ownerId);
    await storage.setItem(`${LAST_SERVER_SEQ_KEY}.${ownerId}`, "5");
    await storage.setItem(`${SYNC_CAPS_KEY}.${ownerId}`, JSON.stringify(["recipe", "bowel_entry", "food_photo"]));

    let serverApiVersion = 3;
    const pushedTypes: string[][] = [];

    const engine = new SyncEngine({
      storage,
      serverUrl: () => "https://diana.example",
      platform: "ios",
      randomUUID: makeCounterId("fs"),
      fetchFn: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const headers = {
          "Content-Type": "application/json",
          [DIANA_API_VERSION_HEADER]: String(serverApiVersion),
        };
        if (url.includes("/api/sync/pull")) {
          const parsed = new URL(url);
          if (parsed.searchParams.get("entityType") === "meal_medal" && serverApiVersion < 4) {
            return new Response(JSON.stringify({ ok: false, error: "Invalid entityType query parameter" }), {
              status: 400,
              headers,
            });
          }
          return new Response(
            JSON.stringify({
              ownerId,
              serverSeq: 5,
              hasMore: false,
              records: [],
            }),
            { status: 200, headers },
          );
        }

        const body = JSON.parse(String(init?.body)) as SyncPushRequest;
        pushedTypes.push(body.records.map((r) => r.entityType));
        if (serverApiVersion < 4 && body.records.some((r) => r.entityType === "meal_medal")) {
          return new Response(JSON.stringify({ ok: false, error: "Invalid sync push payload" }), {
            status: 400,
            headers,
          });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            ownerId,
            serverSeq: 6,
            applied: body.records.length,
            ignoredStale: 0,
            ackedMutationIds: body.records.map((r) => r.mutationId),
            serverTime: "2027-01-02T13:10:00.000Z",
          }),
          { status: 200, headers },
        );
      },
    });

    await engine.init();
    // 1. Pull against older v3 API: meal_medal catch-up gets 400, must skip gracefully with no error
    const pullRes = await engine.pullIfNewer(() => 0, { force: true });
    assert.equal(pullRes.serverSeq, 5);
    assert.equal(engine.getStatus().lastError, null);
    assert.equal(engine.getServerApiVersion(), 3);

    // 2. Push mixed food_entry + meal_medal against older v3 API: food_entry syncs, meal_medal stays deferred
    engine.enqueue([
      makeEnvelope({ ownerId, entityType: "food_entry", recordId: "fe-1", mutationId: "m-fe-1" }),
      makeEnvelope({
        ownerId,
        entityType: "meal_medal",
        recordId: MEAL_MEDAL_SYNC_RECORD_ID,
        mutationId: "m-mm-1",
        payload: createInitialMealMedalState() as unknown as Record<string, unknown>,
      }),
    ]);
    await engine.flush({ drainAll: true });
    assert.deepEqual(pushedTypes, [["food_entry"]]);
    assert.equal(engine.getQueueSize(), 1, "meal_medal record must remain safely deferred in queue");
    assert.equal(engine.getStatus().lastError, null);

    // 3. Once server upgrades to API v4, pull updates serverApiVersion and meal_medal flushes cleanly
    serverApiVersion = 4;
    await engine.pullIfNewer(() => 0, { force: true });
    assert.equal(engine.getServerApiVersion(), 4);
    await engine.flush({ drainAll: true });
    assert.equal(engine.getQueueSize(), 0);
    assert.deepEqual(pushedTypes[pushedTypes.length - 1], ["meal_medal"]);
    engine.dispose();
  });

  it("fresh install founder check does not mark state as syncable user data or emit sync diff", () => {
    const initial = createInitialFoodLogState();
    const afterCheck: FoodLogState = {
      ...initial,
      mealMedals: {
        ...initial.mealMedals,
        founderSealChecked: true,
        activatedAtDate: "2027-01-02",
        updatedAt: "2027-01-02T12:00:00.000Z",
      },
    };
    assert.equal(hasSyncableUserData(afterCheck), false);
    assert.deepEqual(
      diffFoodLogState(initial, afterCheck, "owner-fresh", "2027-01-02T12:00:00.000Z", makeCounterId("fresh")),
      [],
    );
  });
});
