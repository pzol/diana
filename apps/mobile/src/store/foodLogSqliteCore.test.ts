import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import {
  BAKERS_RECIPE_TEMPLATES,
  POLISH_FOOD_STAPLES,
  type FoodEntry,
  type FoodItem,
  type FoodPhoto,
  type StandardRecipe,
} from "@diana/contracts";
import {
  addFoodPhoto,
  claimWeeklyReview,
  createInitialFoodLogState,
  deleteAllFoodPhotos,
  deleteEntries,
  deleteRecipe,
  dismissWeeklyReview,
  logFoodItem,
  removeFoodPhoto,
  reorderDashboardCards,
  saveRecipe,
  setDashboardCardVisible,
  setLeaderboardSettings,
  setLogFoodLocation,
  setEntriesLocation,
  setNutriScoreSystem,
  setShowGlycemicIndex,
  setShowAlcohol,
  setStandardDrinkGrams,
  setStoreAiFoodPhotos,
  setAlcoholTrackingStartDate,
  toggleAllergen,
  toggleHealthProfile,
  updateEntry,
  updateTargets,
  type FoodLogState,
} from "./foodLogEngine";
import {
  computeEntryDiff,
  createSqliteFoodLogPersistence,
  type LegacyAsyncStorageBridge,
  type SqlBindValue,
  type SqliteAdapter,
} from "./foodLogSqliteCore";

type NodeSqliteStatement = {
  run: (...params: (string | number | null)[]) => unknown;
  get: (...params: (string | number | null)[]) => unknown;
  all: (...params: (string | number | null)[]) => unknown[];
};

type NodeSqliteDatabase = {
  exec: (sql: string) => void;
  prepare: (sql: string) => NodeSqliteStatement;
  close: () => void;
};

const requireFromHere = createRequire(import.meta.url);
const { DatabaseSync } = requireFromHere("node:sqlite") as {
  DatabaseSync: new (location: string) => NodeSqliteDatabase;
};

function createNodeSqliteAdapter(db: NodeSqliteDatabase): {
  adapter: SqliteAdapter;
  stats: { runs: number; prepares: number };
} {
  const stats = { runs: 0, prepares: 0 };
  const adapter: SqliteAdapter = {
    async exec(sql) {
      db.exec(sql);
    },
    async run(sql, params = []) {
      stats.runs += 1;
      db.prepare(sql).run(...(params as (string | number | null)[]));
    },
    async getFirst<T>(sql: string, params: readonly SqlBindValue[] = []) {
      const row = db.prepare(sql).get(...(params as (string | number | null)[])) as T | undefined;
      return row ?? null;
    },
    async getAll<T>(sql: string, params: readonly SqlBindValue[] = []) {
      return db.prepare(sql).all(...(params as (string | number | null)[])) as T[];
    },
    async prepare(sql) {
      stats.prepares += 1;
      const stmt = db.prepare(sql);
      return {
        async run(params) {
          stats.runs += 1;
          stmt.run(...(params as (string | number | null)[]));
        },
        async finalize() {
          // node:sqlite StatementSync has no finalize method.
        },
      };
    },
    async withTransaction(fn) {
      db.exec("BEGIN");
      try {
        await fn();
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return { adapter, stats };
}

function makeLegacyBridge(initialRaw: string | null): {
  bridge: LegacyAsyncStorageBridge;
  getRaw: () => string | null;
} {
  let raw = initialRaw;
  return {
    getRaw: () => raw,
    bridge: {
      readLegacyRaw: async () => raw,
      removeLegacyRaw: async () => {
        raw = null;
      },
      parseLegacyState: (parsed) => {
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
        return { ...createInitialFoodLogState(), ...(parsed as Partial<FoodLogState>) };
      },
    },
  };
}

describe("foodLogSqliteCore", () => {
  it("migrates legacy AsyncStorage state once into SQLite and cleans up legacy key", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);

    const food = POLISH_FOOD_STAPLES[0]!;
    let legacyState = createInitialFoodLogState();
    legacyState = logFoodItem(legacyState, {
      food,
      date: "2026-12-25",
      hour: 8,
      id: "entry-legacy-1",
      nowIso: "2026-12-25T08:00:00.000Z",
    }).state;
    legacyState = {
      ...legacyState,
      entries: legacyState.entries.map((e) => ({
        ...e,
        status: "planned",
        mealId: "meal-1",
        mealLabel: "Breakfast",
        brand: "Mlekovita",
      })),
    };
    legacyState = updateTargets(legacyState, { kcal: 2100, protein: 175, fat: 65, carbs: 205 });

    const legacy = makeLegacyBridge(JSON.stringify(legacyState));
    const store = createSqliteFoodLogPersistence(adapter, legacy.bridge);

    const loaded = await store.loadState();
    assert.equal(loaded.status, "ok");
    assert.equal(loaded.state.entries.length, 1);
    assert.deepEqual(loaded.state.entries[0], legacyState.entries[0]);
    assert.deepEqual(loaded.state.targets, { kcal: 2100, protein: 175, fat: 65, carbs: 205 });
    // Legacy key removed after successful atomic migration
    assert.equal(legacy.getRaw(), null);

    // Reloading in a fresh persistence instance reads directly from SQLite
    const store2 = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.entries.length, 1);
    assert.deepEqual(reloaded.state.entries[0], legacyState.entries[0]);
    assert.deepEqual(reloaded.state.targets, { kcal: 2100, protein: 175, fat: 65, carbs: 205 });
    db.close();
  });

  it("returns corrupt and preserves legacy AsyncStorage when legacy JSON is malformed", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    const legacy = makeLegacyBridge("{not-valid-json");
    const store = createSqliteFoodLogPersistence(adapter, legacy.bridge);

    const loaded = await store.loadState();
    assert.equal(loaded.status, "corrupt");
    assert.equal(legacy.getRaw(), "{not-valid-json");
    db.close();
  });

  it("persists incremental entry inserts, updates, deletes, and metadata-only edits without rewriting all rows", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter, stats } = createNodeSqliteAdapter(db);
    const store = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);

    const empty = await store.loadState();
    assert.equal(empty.status, "empty");

    const foodA = POLISH_FOOD_STAPLES[0]!;
    const foodB = POLISH_FOOD_STAPLES[1]!;

    let state = createInitialFoodLogState();
    const log1 = logFoodItem(state, { food: foodA, date: "2026-12-26", hour: 8, id: "e-1" });
    state = log1.state;
    const log2 = logFoodItem(state, { food: foodB, date: "2026-12-26", hour: 12, id: "e-2" });
    state = log2.state;
    await store.persistState(state);

    // Log 1 more item -> should only upsert 1 entry row (plus meta + migrated)
    stats.runs = 0;
    const log3 = logFoodItem(state, { food: foodA, date: "2026-12-26", hour: 18, id: "e-3" });
    state = log3.state;
    await store.persistState(state);
    assert.equal(stats.runs, 3); // 1 upsert entry + 1 meta + 1 migrated flag

    // Edit 1 entry -> only updates that entry (meta unchanged!)
    stats.runs = 0;
    state = updateEntry(state, "e-2", { amount: 2 });
    await store.persistState(state);
    assert.equal(stats.runs, 2); // 1 upsert entry + 1 migrated flag (meta unchanged)

    // Update targets only -> 0 entry writes!
    stats.runs = 0;
    state = updateTargets(state, { kcal: 1900, protein: 160, fat: 60, carbs: 180 });
    await store.persistState(state);
    assert.equal(stats.runs, 2); // 1 meta + 1 migrated flag

    // Delete 1 entry -> 1 delete statement
    stats.runs = 0;
    state = deleteEntries(state, ["e-1"]);
    await store.persistState(state);
    assert.equal(stats.runs, 2); // 1 delete + 1 migrated flag

    // Verify disk contents in fresh instance
    const store2 = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.deepEqual(
      reloaded.state.entries.map((e) => e.id),
      ["e-2", "e-3"],
    );
    assert.equal(reloaded.state.entries[0]?.amount, 2);
    assert.equal(reloaded.state.targets.kcal, 1900);
    db.close();
  });

  it("retries missed mutations if a previous SQLite transaction fails", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    let failNextTx = false;
    const flakyAdapter: SqliteAdapter = {
      ...adapter,
      async withTransaction(fn) {
        if (failNextTx) {
          failNextTx = false;
          throw new Error("Simulated transient SQLITE_BUSY");
        }
        return adapter.withTransaction(fn);
      },
    };

    const store = createSqliteFoodLogPersistence(flakyAdapter, makeLegacyBridge(null).bridge);
    await store.loadState();

    const food = POLISH_FOOD_STAPLES[0]!;
    let state = createInitialFoodLogState();
    state = logFoodItem(state, { food, date: "2026-12-26", hour: 8, id: "e-ok" }).state;
    await store.persistState(state);

    // Next write fails
    failNextTx = true;
    state = logFoodItem(state, { food, date: "2026-12-26", hour: 9, id: "e-missed" }).state;
    await assert.rejects(() => store.persistState(state), /SQLITE_BUSY/);

    // Subsequent write succeeds and must include BOTH e-missed and e-after
    state = logFoodItem(state, { food, date: "2026-12-26", hour: 10, id: "e-after" }).state;
    await store.persistState(state);

    const reloaded = await createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge).loadState();
    assert.equal(reloaded.status, "ok");
    assert.deepEqual(
      reloaded.state.entries.map((e) => e.id),
      ["e-ok", "e-missed", "e-after"],
    );
    db.close();
  });

  it("computeEntryDiff short-circuits on identical references and handles full clear", () => {
    const entry: FoodEntry = {
      id: "e-1",
      date: "2026-12-26",
      hour: 8,
      foodId: "pl-1",
      name: "Skyr",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 150,
      totalGrams: 150,
      kcal: 96,
      protein: 18,
      fat: 0,
      carbs: 6,
      loggedAt: "2026-12-26T08:00:00.000Z",
    };
    const arr = [entry];
    assert.deepEqual(computeEntryDiff(arr, arr), { fullReplace: false, upserts: [], deleteIds: [] });
    assert.deepEqual(computeEntryDiff(arr, []), { fullReplace: true, upserts: [], deleteIds: [] });
  });

  it("recovers gracefully when migration write fails and retries migration + cleanup on next persist", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    let failFirstTx = true;
    const flakyAdapter: SqliteAdapter = {
      ...adapter,
      async withTransaction(fn) {
        if (failFirstTx) {
          failFirstTx = false;
          throw new Error("Simulated SQLITE_BUSY during migration");
        }
        return adapter.withTransaction(fn);
      },
    };

    const food = POLISH_FOOD_STAPLES[0]!;
    const legacyState = logFoodItem(createInitialFoodLogState(), {
      food,
      date: "2026-12-25",
      hour: 8,
      id: "e-legacy",
    }).state;
    const legacy = makeLegacyBridge(JSON.stringify(legacyState));
    const store = createSqliteFoodLogPersistence(flakyAdapter, legacy.bridge);

    // Migration write fails, but user still gets their recovered state and legacy key is preserved
    const loaded = await store.loadState();
    assert.equal(loaded.status, "ok");
    assert.equal(loaded.state.entries.length, 1);
    assert.equal(loaded.state.entries[0]?.id, "e-legacy");
    assert.notEqual(legacy.getRaw(), null, "legacy key must stay intact until SQLite migration commits");

    // Next persist succeeds: writes full state, sets migrated flag, and cleans up legacy key
    const updated = logFoodItem(loaded.state, { food, date: "2026-12-26", hour: 9, id: "e-new" }).state;
    await store.persistState(updated);
    assert.equal(legacy.getRaw(), null, "legacy key should be removed once SQLite write commits");

    const reloaded = await createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge).loadState();
    assert.equal(reloaded.status, "ok");
    assert.deepEqual(
      reloaded.state.entries.map((e) => e.id),
      ["e-legacy", "e-new"],
    );
    db.close();
  });

  it("refuses to persist or mark migrated when initial load failed before completing", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    let failExec = true;
    const flakyAdapter: SqliteAdapter = {
      ...adapter,
      async exec(sql) {
        if (failExec) {
          failExec = false;
          throw new Error("Simulated open failure");
        }
        return adapter.exec(sql);
      },
    };

    const food = POLISH_FOOD_STAPLES[0]!;
    const legacyState = logFoodItem(createInitialFoodLogState(), {
      food,
      date: "2026-12-25",
      hour: 8,
      id: "e-safe",
    }).state;
    const legacy = makeLegacyBridge(JSON.stringify(legacyState));
    const store = createSqliteFoodLogPersistence(flakyAdapter, legacy.bridge);

    await assert.rejects(() => store.loadState(), /open failure/);
    // Subsequent persist on fallback state must NOT write or mark migrated
    await assert.rejects(() => store.persistState(createInitialFoodLogState()), /before initial load completed/);
    assert.notEqual(legacy.getRaw(), null);

    // Next launch succeeds and migrates the untouched legacy data
    const store2 = createSqliteFoodLogPersistence(adapter, legacy.bridge);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.entries[0]?.id, "e-safe");
    db.close();
  });

  it("does not strand legacy data when readLegacyRaw fails with a transient error", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    const food = POLISH_FOOD_STAPLES[0]!;
    const legacyState = logFoodItem(createInitialFoodLogState(), {
      food,
      date: "2026-12-25",
      hour: 8,
      id: "e-transient",
    }).state;
    const legacy = makeLegacyBridge(JSON.stringify(legacyState));
    let failRead = true;
    const flakyLegacy: LegacyAsyncStorageBridge = {
      ...legacy.bridge,
      async readLegacyRaw() {
        if (failRead) {
          failRead = false;
          throw new Error("Simulated AsyncStorage I/O error");
        }
        return legacy.bridge.readLegacyRaw();
      },
    };

    const store = createSqliteFoodLogPersistence(adapter, flakyLegacy);
    await assert.rejects(() => store.loadState(), /AsyncStorage I\/O error/);
    await assert.rejects(() => store.persistState(createInitialFoodLogState()), /before initial load completed/);
    assert.notEqual(legacy.getRaw(), null);

    // Next launch succeeds and migrates the untouched legacy data
    const store2 = createSqliteFoodLogPersistence(adapter, flakyLegacy);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.entries[0]?.id, "e-transient");
    db.close();
  });

  it("recovers cleanly on Android CursorWindow overflow without setting migrated flag on empty state", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    const overflowLegacy: LegacyAsyncStorageBridge = {
      ...makeLegacyBridge(null).bridge,
      async readLegacyRaw() {
        throw new Error("Row too big to fit into CursorWindow requiredPos=0, totalRows=1");
      },
    };

    const store = createSqliteFoodLogPersistence(adapter, overflowLegacy);
    const loaded = await store.loadState();
    assert.equal(loaded.status, "empty");

    // Persisting an empty initial state must not set MIGRATED_KEY
    const initial = createInitialFoodLogState();
    await store.persistState(initial);
    const migratedBefore = await adapter.getFirst<{ value: string }>("SELECT value FROM kv_meta WHERE key = ?", [
      "migrated_from_async_v1",
    ]);
    assert.equal(migratedBefore, null);

    // Metadata/settings edits with zero entries must survive relaunch even while MIGRATED_KEY stays unset
    const updatedSettings = {
      ...initial,
      targets: { ...initial.targets, kcal: 2345 },
    };
    await store.persistState(updatedSettings);
    const migratedAfterSettings = await adapter.getFirst<{ value: string }>("SELECT value FROM kv_meta WHERE key = ?", [
      "migrated_from_async_v1",
    ]);
    assert.equal(migratedAfterSettings, null);

    const relaunchedStore = createSqliteFoodLogPersistence(adapter, overflowLegacy);
    const reloaded = await relaunchedStore.loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.targets.kcal, 2345);

    // Once real entries are synced/logged, MIGRATED_KEY is set and entries persist
    const food = POLISH_FOOD_STAPLES[0]!;
    const synced = logFoodItem(reloaded.state, {
      food,
      date: "2026-12-26",
      hour: 12,
      id: "e-restored",
    }).state;
    await relaunchedStore.persistState(synced);
    const migratedAfter = await adapter.getFirst<{ value: string }>("SELECT value FROM kv_meta WHERE key = ?", [
      "migrated_from_async_v1",
    ]);
    assert.equal(migratedAfter?.value, "1");
    db.close();
  });

  it("wipeState clears both tables, sets migrated flag, removes legacy key, bypasses load guard, and allows subsequent persists", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    const food = POLISH_FOOD_STAPLES[0]!;
    const legacyState = logFoodItem(createInitialFoodLogState(), {
      food,
      date: "2026-12-25",
      hour: 8,
      id: "e-legacy-wipe",
    }).state;
    const legacy = makeLegacyBridge(JSON.stringify(legacyState));

    // Seed SQLite with an entry and metadata first.
    const seededStore = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);
    await seededStore.loadState();
    await seededStore.persistState(legacyState);

    // Fresh store where loadState has NOT been called (simulating corrupt/failed/unloaded guard).
    const freshStore = createSqliteFoodLogPersistence(adapter, legacy.bridge);
    await freshStore.wipeState();

    // Legacy AsyncStorage key must be removed.
    assert.equal(legacy.getRaw(), null);

    // SQLite entries and meta_v1 must be empty, while migrated_from_async_v1 is set to "1".
    const remainingEntries = await adapter.getAll<{ id: string }>("SELECT id FROM entries");
    assert.equal(remainingEntries.length, 0);
    const metaRow = await adapter.getFirst<{ value: string }>("SELECT value FROM kv_meta WHERE key = ?", ["meta_v1"]);
    assert.equal(metaRow, null);
    const migratedRow = await adapter.getFirst<{ value: string }>("SELECT value FROM kv_meta WHERE key = ?", [
      "migrated_from_async_v1",
    ]);
    assert.equal(migratedRow?.value, "1");

    // Subsequent persistState must succeed without throwing the loadCompleted guard.
    const newState = logFoodItem(createInitialFoodLogState(), {
      food,
      date: "2026-12-27",
      hour: 9,
      id: "e-after-wipe",
    }).state;
    await freshStore.persistState(newState);

    const reloaded = await createSqliteFoodLogPersistence(adapter, legacy.bridge).loadState();
    assert.equal(reloaded.status, "ok");
    assert.deepEqual(
      reloaded.state.entries.map((e) => e.id),
      ["e-after-wipe"],
    );
    db.close();
  });

  it("wipeState propagates SQLite and legacy removal errors instead of swallowing them", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    const failingSqlite: SqliteAdapter = {
      ...adapter,
      async withTransaction() {
        throw new Error("Simulated SQLite wipe error");
      },
    };
    const store1 = createSqliteFoodLogPersistence(failingSqlite, makeLegacyBridge("legacy-data").bridge);
    await assert.rejects(() => store1.wipeState(), /SQLite wipe error/);

    const failingLegacy: LegacyAsyncStorageBridge = {
      ...makeLegacyBridge("legacy-data").bridge,
      async removeLegacyRaw() {
        throw new Error("Simulated AsyncStorage remove error");
      },
    };
    const store2 = createSqliteFoodLogPersistence(adapter, failingLegacy);
    await assert.rejects(() => store2.wipeState(), /AsyncStorage remove error/);
    db.close();
  });

  it("round-trips extended nutrients on entries and nutriScoreSystem in kv_meta", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    const store = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);
    await store.loadState();

    const richFood = {
      id: "custom-rich",
      name: "Owsianka",
      source: "custom" as const,
      per100g: {
        kcal: 370,
        protein: 13,
        fat: 7,
        carbs: 60,
        fiber: 10.2,
        sugars: 1.4,
        saturatedFat: 1.3,
        salt: 0,
      },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    };
    const plainFood = {
      id: "custom-plain",
      name: "Plain",
      source: "custom" as const,
      per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    };

    let state = createInitialFoodLogState();
    state = logFoodItem(state, { food: richFood, date: "2026-12-27", hour: 8, id: "e-rich" }).state;
    state = logFoodItem(state, { food: plainFood, date: "2026-12-27", hour: 9, id: "e-plain" }).state;
    await store.persistState(state);

    // Updating only nutriScoreSystem must trigger kv_meta persistence
    state = setNutriScoreSystem(state, "nutriscore-2023");
    await store.persistState(state);

    const reloaded = await createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge).loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.nutriScoreSystem, "nutriscore-2023");

    const richEntry = reloaded.state.entries.find((e) => e.id === "e-rich")!;
    assert.equal(richEntry.fiber, 10.2);
    assert.equal(richEntry.sugars, 1.4);
    assert.equal(richEntry.saturatedFat, 1.3);
    assert.equal(richEntry.salt, 0);

    const plainEntry = reloaded.state.entries.find((e) => e.id === "e-plain")!;
    assert.equal(plainEntry.fiber, undefined);
    assert.equal(plainEntry.sugars, undefined);
    assert.equal(plainEntry.saturatedFat, undefined);
    assert.equal(plainEntry.salt, undefined);
    db.close();
  });

  it("upgrades a legacy entries table lacking extended nutrient columns and defaults missing nutriScoreSystem", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`
      CREATE TABLE entries (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        hour INTEGER NOT NULL,
        status TEXT,
        meal_id TEXT,
        meal_label TEXT,
        food_id TEXT NOT NULL,
        name TEXT NOT NULL,
        brand TEXT,
        source TEXT NOT NULL,
        serving_id TEXT NOT NULL,
        serving_label TEXT NOT NULL,
        serving_grams REAL NOT NULL,
        amount REAL NOT NULL,
        total_grams REAL NOT NULL,
        kcal REAL NOT NULL,
        protein REAL NOT NULL,
        fat REAL NOT NULL,
        carbs REAL NOT NULL,
        logged_at TEXT NOT NULL
      );
      CREATE TABLE kv_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    db.prepare(
      `INSERT INTO entries (
        id, date, hour, status, meal_id, meal_label, food_id, name, brand, source,
        serving_id, serving_label, serving_grams, amount, total_grams,
        kcal, protein, fat, carbs, logged_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "e-old",
      "2026-12-20",
      8,
      "eaten",
      null,
      null,
      "pl-skyr",
      "Skyr",
      null,
      "polish-staples",
      "g",
      "g",
      1,
      150,
      150,
      96,
      18,
      0,
      6,
      "2026-12-20T08:00:00.000Z",
    );
    // Legacy meta_v1 without nutriScoreSystem
    const { nutriScoreSystem: _omitted, entries: _e, ...legacyMeta } = createInitialFoodLogState();
    void _omitted;
    void _e;
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("meta_v1", JSON.stringify(legacyMeta));
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("migrated_from_async_v1", "1");

    const { adapter } = createNodeSqliteAdapter(db);
    const store = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);

    const loaded = await store.loadState();
    assert.equal(loaded.status, "ok");
    assert.equal(loaded.state.nutriScoreSystem, "satiety");
    assert.equal(loaded.state.entries.length, 1);
    assert.equal(loaded.state.entries[0]?.id, "e-old");
    assert.equal(loaded.state.entries[0]?.fiber, undefined);

    // Persisting a new entry with extended nutrients works seamlessly after migration
    const nextState = logFoodItem(loaded.state, {
      food: {
        id: "new-food",
        name: "Berries",
        source: "custom",
        per100g: { kcal: 57, protein: 0.7, fat: 0.3, carbs: 14.5, fiber: 2.4, sugars: 10, saturatedFat: 0, salt: 0 },
        servings: [{ id: "g", label: "g", grams: 1 }],
        defaultServingId: "g",
        defaultAmount: 100,
      },
      date: "2026-12-27",
      hour: 10,
      id: "e-new",
    }).state;
    await store.persistState(nextState);

    const reloaded = await createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge).loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.entries.length, 2);
    const upgraded = reloaded.state.entries.find((e) => e.id === "e-new")!;
    assert.equal(upgraded.fiber, 2.4);
    assert.equal(upgraded.sugars, 10);
    db.close();
  });

  it("persists and reloads lastDismissedReviewWeekKey via metadata round-trip", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    const legacy = makeLegacyBridge(null).bridge;
    const store1 = createSqliteFoodLogPersistence(adapter, legacy);

    const initialLoad = await store1.loadState();
    assert.equal(initialLoad.status, "empty");

    const dismissed = dismissWeeklyReview(createInitialFoodLogState(), "2026-12-14");
    await store1.persistState(dismissed);

    const store2 = createSqliteFoodLogPersistence(adapter, legacy);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.lastDismissedReviewWeekKey, "2026-12-14");
    db.close();
  });

  it("persists aiRecognized across SQLite save/reload and migrates pre-existing entries table without ai_recognized column", async () => {
    const db = new DatabaseSync(":memory:");
    // Simulate a pre-existing database created before the ai_recognized column existed
    db.exec(`
      CREATE TABLE entries (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        hour INTEGER NOT NULL,
        status TEXT,
        meal_id TEXT,
        meal_label TEXT,
        food_id TEXT NOT NULL,
        name TEXT NOT NULL,
        brand TEXT,
        source TEXT NOT NULL,
        serving_id TEXT NOT NULL,
        serving_label TEXT NOT NULL,
        serving_grams REAL NOT NULL,
        amount REAL NOT NULL,
        total_grams REAL NOT NULL,
        kcal REAL NOT NULL,
        protein REAL NOT NULL,
        fat REAL NOT NULL,
        carbs REAL NOT NULL,
        logged_at TEXT NOT NULL
      );
      CREATE TABLE kv_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    const initialMeta = createInitialFoodLogState();
    const { entries: _unused, ...metaWithoutEntries } = initialMeta;
    void _unused;
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("meta_v1", JSON.stringify(metaWithoutEntries));
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("migrated_from_async_v1", "1");
    db.prepare(
      `INSERT INTO entries (
        id, date, hour, status, meal_id, meal_label, food_id, name, brand, source,
        serving_id, serving_label, serving_grams, amount, total_grams,
        kcal, protein, fat, carbs, logged_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "e-preexisting",
      "2026-12-26",
      8,
      "eaten",
      null,
      null,
      "pl-skyr",
      "Skyr",
      null,
      "polish-staples",
      "g",
      "g",
      1,
      150,
      150,
      96,
      18,
      0,
      6,
      "2026-12-26T08:00:00.000Z",
    );

    const { adapter } = createNodeSqliteAdapter(db);
    const store = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);
    const loaded = await store.loadState();
    assert.equal(loaded.status, "ok");
    assert.equal(loaded.state.entries.length, 1);
    assert.equal(loaded.state.entries[0]?.aiRecognized, undefined);

    // Log an AI-recognized food and a regular food, then persist and reload in a fresh store
    const aiFood = {
      id: "ai-grilled-chicken-1",
      name: "Grilled Chicken Breast",
      source: "custom" as const,
      aiRecognized: true,
      per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 180,
    };
    const regularFood = POLISH_FOOD_STAPLES[0]!;

    let nextState = logFoodItem(loaded.state, {
      food: aiFood,
      date: "2026-12-27",
      hour: 13,
      id: "e-ai-1",
      nowIso: "2026-12-27T13:00:00.000Z",
    }).state;
    nextState = logFoodItem(nextState, {
      food: regularFood,
      date: "2026-12-27",
      hour: 14,
      id: "e-reg-1",
      nowIso: "2026-12-27T14:00:00.000Z",
    }).state;

    await store.persistState(nextState);

    const store2 = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");

    const aiEntry = reloaded.state.entries.find((e) => e.id === "e-ai-1");
    const regEntry = reloaded.state.entries.find((e) => e.id === "e-reg-1");
    const preEntry = reloaded.state.entries.find((e) => e.id === "e-preexisting");

    assert.equal(aiEntry?.aiRecognized, true);
    assert.equal(regEntry?.aiRecognized, undefined);
    assert.equal("aiRecognized" in (regEntry ?? {}), false);
    assert.equal(preEntry?.aiRecognized, undefined);
    db.close();
  });

  it("round-trips Standard and Baker's recipes through SQLite meta persistence", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    const store = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);

    const empty = await store.loadState();
    assert.equal(empty.status, "empty");

    const stdRecipe: StandardRecipe = {
      kind: "standard",
      id: "rec-std-1",
      name: "Chicken Rice Bowl",
      servingsCount: 2,
      servingLabel: "bowl",
      cookedWeightGrams: 600,
      ingredients: [
        {
          id: "ing-1",
          foodId: POLISH_FOOD_STAPLES[0]!.id,
          name: POLISH_FOOD_STAPLES[0]!.name,
          source: POLISH_FOOD_STAPLES[0]!.source,
          per100g: { ...POLISH_FOOD_STAPLES[0]!.per100g },
          grams: 200,
        },
      ],
      updatedAt: "2026-12-27T10:00:00.000Z",
    };
    const bakersRecipe = {
      ...BAKERS_RECIPE_TEMPLATES[0]!,
      id: "rec-bakers-1",
      updatedAt: "2026-12-27T11:00:00.000Z",
    };

    let state = createInitialFoodLogState();
    state = saveRecipe(state, stdRecipe);
    state = saveRecipe(state, bakersRecipe);
    await store.persistState(state);

    // Reload in a fresh persistence instance
    const store2 = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.recipes.length, 2);
    assert.deepEqual(reloaded.state.recipes, [bakersRecipe, stdRecipe]);

    // Delete one recipe and verify meta update persists
    const afterDelete = deleteRecipe(reloaded.state, "rec-std-1");
    await store2.persistState(afterDelete);

    const store3 = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);
    const reloadedAfterDelete = await store3.loadState();
    assert.equal(reloadedAfterDelete.status, "ok");
    assert.deepEqual(reloadedAfterDelete.state.recipes, [bakersRecipe]);
    db.close();
  });

  it("persists glycemicIndex on entries, round-trips showGlycemicIndex in kv_meta, and migrates legacy tables", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`
      CREATE TABLE entries (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        hour INTEGER NOT NULL,
        status TEXT,
        meal_id TEXT,
        meal_label TEXT,
        food_id TEXT NOT NULL,
        name TEXT NOT NULL,
        brand TEXT,
        source TEXT NOT NULL,
        ai_recognized INTEGER,
        serving_id TEXT NOT NULL,
        serving_label TEXT NOT NULL,
        serving_grams REAL NOT NULL,
        amount REAL NOT NULL,
        total_grams REAL NOT NULL,
        kcal REAL NOT NULL,
        protein REAL NOT NULL,
        fat REAL NOT NULL,
        carbs REAL NOT NULL,
        fiber REAL,
        sugars REAL,
        saturated_fat REAL,
        salt REAL,
        logged_at TEXT NOT NULL
      );
      CREATE TABLE kv_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    const { showGlycemicIndex: _omittedGiPref, entries: _e, ...legacyMeta } = createInitialFoodLogState();
    void _omittedGiPref;
    void _e;
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("meta_v1", JSON.stringify(legacyMeta));
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("migrated_from_async_v1", "1");

    const { adapter } = createNodeSqliteAdapter(db);
    const store = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);
    const loaded = await store.loadState();
    assert.equal(loaded.status, "ok");
    assert.equal(loaded.state.showGlycemicIndex, true);

    const oatsFood = {
      id: "custom-oats-gi",
      name: "Oats",
      source: "custom" as const,
      glycemicIndex: 55,
      per100g: { kcal: 370, protein: 13, fat: 7, carbs: 60 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 50,
    };
    const chickenFood = {
      id: "custom-chicken-gi",
      name: "Chicken",
      source: "custom" as const,
      glycemicIndex: 0,
      per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 150,
    };
    const unannotatedFood = {
      id: "custom-no-gi",
      name: "Mystery Snack",
      source: "custom" as const,
      per100g: { kcal: 200, protein: 5, fat: 8, carbs: 28 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    };

    let state = loaded.state;
    state = logFoodItem(state, { food: oatsFood, date: "2026-12-27", hour: 8, id: "e-oats-gi" }).state;
    state = logFoodItem(state, { food: chickenFood, date: "2026-12-27", hour: 13, id: "e-chicken-gi" }).state;
    state = logFoodItem(state, { food: unannotatedFood, date: "2026-12-27", hour: 16, id: "e-no-gi" }).state;
    await store.persistState(state);

    // Updating only showGlycemicIndex must trigger kv_meta persistence
    state = setShowGlycemicIndex(state, false);
    await store.persistState(state);

    const reloaded = await createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge).loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.showGlycemicIndex, false);

    const oatsEntry = reloaded.state.entries.find((e) => e.id === "e-oats-gi")!;
    assert.equal(oatsEntry.glycemicIndex, 55);

    const chickenEntry = reloaded.state.entries.find((e) => e.id === "e-chicken-gi")!;
    assert.equal(chickenEntry.glycemicIndex, 0);

    const noGiEntry = reloaded.state.entries.find((e) => e.id === "e-no-gi")!;
    assert.equal(noGiEntry.glycemicIndex, undefined);
    assert.equal("glycemicIndex" in noGiEntry, false);

    // Clearing glycemicIndex via updateEntry persists NULL and omits the property on reload
    const cleared = updateEntry(reloaded.state, "e-oats-gi", { glycemicIndex: null });
    await store.persistState(cleared);
    const reloadedCleared = await createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge).loadState();
    assert.equal(reloadedCleared.status, "ok");
    const clearedOats = reloadedCleared.state.entries.find((e) => e.id === "e-oats-gi")!;
    assert.equal(clearedOats.glycemicIndex, undefined);
    assert.equal("glycemicIndex" in clearedOats, false);
    db.close();
  });

  it("round-trips alcohol on entries plus showAlcohol and standardDrinkGrams in kv_meta and migrates legacy DBs", async () => {
    const db = new DatabaseSync(":memory:");
    // Pre-existing DB without alcohol column or alcohol preferences in meta_v1
    db.exec(`
      CREATE TABLE entries (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        hour INTEGER NOT NULL,
        status TEXT,
        meal_id TEXT,
        meal_label TEXT,
        food_id TEXT NOT NULL,
        name TEXT NOT NULL,
        brand TEXT,
        source TEXT NOT NULL,
        serving_id TEXT NOT NULL,
        serving_label TEXT NOT NULL,
        serving_grams REAL NOT NULL,
        amount REAL NOT NULL,
        total_grams REAL NOT NULL,
        kcal REAL NOT NULL,
        protein REAL NOT NULL,
        fat REAL NOT NULL,
        carbs REAL NOT NULL,
        logged_at TEXT NOT NULL
      );
      CREATE TABLE kv_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    const {
      showAlcohol: _sa,
      standardDrinkGrams: _sdg,
      alcoholTrackingStartDate: _atsd,
      entries: _e,
      ...legacyMeta
    } = createInitialFoodLogState();
    void _sa;
    void _sdg;
    void _atsd;
    void _e;
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("meta_v1", JSON.stringify(legacyMeta));
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("migrated_from_async_v1", "1");

    const { adapter } = createNodeSqliteAdapter(db);
    const store = createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge);

    const loaded = await store.loadState();
    assert.equal(loaded.status, "ok");
    assert.equal(loaded.state.showAlcohol, true);
    assert.equal(loaded.state.standardDrinkGrams, 10);
    assert.equal(loaded.state.alcoholTrackingStartDate, null);

    const wine = {
      id: "custom-red-wine",
      name: "Dry Red Wine",
      source: "custom" as const,
      per100g: { kcal: 85, protein: 0.1, fat: 0, carbs: 2.6, alcohol: 10.3 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 150,
    };

    let state = logFoodItem(loaded.state, {
      food: wine,
      date: "2026-12-27",
      hour: 20,
      id: "e-wine",
    }).state;
    await store.persistState(state);

    // Metadata-only preference updates must persist cleanly
    state = setShowAlcohol(state, false);
    state = setStandardDrinkGrams(state, 14);
    state = setAlcoholTrackingStartDate(state, "2026-12-01");
    await store.persistState(state);

    const reloaded = await createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge).loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.showAlcohol, false);
    assert.equal(reloaded.state.standardDrinkGrams, 14);
    assert.equal(reloaded.state.alcoholTrackingStartDate, "2026-12-01");
    const wineEntry = reloaded.state.entries.find((e) => e.id === "e-wine");
    assert.equal(wineEntry?.alcohol, 15.5);

    // Clearing alcoholTrackingStartDate back to null persists cleanly as a metadata-only update
    const cleared = setAlcoholTrackingStartDate(reloaded.state, null);
    await store.persistState(cleared);
    const reloadedCleared = await createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge).loadState();
    assert.equal(reloadedCleared.status, "ok");
    assert.equal(reloadedCleared.state.alcoholTrackingStartDate, null);

    // Corrupted/invalid alcoholTrackingStartDate in kv_meta falls back safely to null
    const rawMeta = db.prepare("SELECT value FROM kv_meta WHERE key = ?").get("meta_v1") as { value: string };
    const corruptedMeta = {
      ...(JSON.parse(rawMeta.value) as Record<string, unknown>),
      alcoholTrackingStartDate: "bad",
    };
    db.prepare("INSERT OR REPLACE INTO kv_meta (key, value) VALUES (?, ?)").run(
      "meta_v1",
      JSON.stringify(corruptedMeta),
    );
    const reloadedCorrupt = await createSqliteFoodLogPersistence(adapter, makeLegacyBridge(null).bridge).loadState();
    assert.equal(reloadedCorrupt.status, "ok");
    assert.equal(reloadedCorrupt.state.alcoholTrackingStartDate, null);
    db.close();
  });

  it("persists and reloads weeklyReviewClaims, weeklyReviewFocuses, leaderboardOptIn, and leaderboardAlias via metadata-only updates", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter, stats } = createNodeSqliteAdapter(db);
    const legacy = makeLegacyBridge(null).bridge;
    const store1 = createSqliteFoodLogPersistence(adapter, legacy);

    const initialLoad = await store1.loadState();
    assert.equal(initialLoad.status, "empty");

    let state = createInitialFoodLogState();
    await store1.persistState(state);

    // Metadata-only update for weeklyReviewClaims + weeklyReviewFocuses
    stats.runs = 0;
    state = claimWeeklyReview(state, {
      weekKey: "2026-12-21",
      stampIds: ["perfect-week", "protein-anchor"],
      claimedAt: "2026-12-28T08:30:00.000Z",
      nextWeekFocus: {
        weekKey: "2026-12-28",
        kind: "steps-avg",
        targetValue: 5000,
        title: "Average 5,000+ steps/day",
        lockedAt: "2026-12-28T08:30:00.000Z",
      },
    });
    await store1.persistState(state);
    assert.equal(stats.runs, 2); // 1 kv_meta upsert + 1 migrated flag (0 entry writes)

    // Metadata-only update for leaderboard settings
    stats.runs = 0;
    state = setLeaderboardSettings(state, { optIn: true, alias: "pzol_1300", ownerId: "owner-123" });
    await store1.persistState(state);
    assert.equal(stats.runs, 2);

    const store2 = createSqliteFoodLogPersistence(adapter, legacy);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.lastDismissedReviewWeekKey, "2026-12-21");
    assert.deepEqual(reloaded.state.weeklyReviewClaims?.["2026-12-21"], {
      weekKey: "2026-12-21",
      claimedAt: "2026-12-28T08:30:00.000Z",
      stampIds: ["perfect-week", "protein-anchor"],
    });
    assert.deepEqual(reloaded.state.weeklyReviewFocuses?.["2026-12-28"], {
      weekKey: "2026-12-28",
      kind: "steps-avg",
      targetValue: 5000,
      title: "Average 5,000+ steps/day",
      lockedAt: "2026-12-28T08:30:00.000Z",
    });
    assert.equal(reloaded.state.leaderboardOptIn, true);
    assert.equal(reloaded.state.leaderboardAlias, "pzol_1300");
    assert.equal(reloaded.state.leaderboardOwnerId, "owner-123");
    db.close();
  });

  it("persists and reloads healthPreferences and entry health metadata in SQLite", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter, stats } = createNodeSqliteAdapter(db);
    const legacy = makeLegacyBridge(null).bridge;
    const store1 = createSqliteFoodLogPersistence(adapter, legacy);

    const initialLoad = await store1.loadState();
    assert.equal(initialLoad.status, "empty");

    const food: FoodItem = {
      id: "off-salmon-bowl",
      name: "Łosoś pieczony",
      source: "openfoodfacts-pl",
      per100g: { kcal: 208, protein: 20, fat: 13, carbs: 0, salt: 0.3 },
      novaGroup: 1,
      allergens: ["fish"],
      traces: ["sesame"],
      dietaryTags: ["thyroid-omega3", "thyroid-selenium", "heart-whole-food"],
      ingredientMetadataSource: "off-tags",
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 150,
    };

    let state = createInitialFoodLogState();
    state = logFoodItem(state, { food, date: "2026-12-28", hour: 19, servingId: "g", amount: 150 }).state;
    await store1.persistState(state);

    // Metadata-only update for healthPreferences should not rewrite entries
    stats.runs = 0;
    state = toggleHealthProfile(state, "hashimoto");
    state = toggleHealthProfile(state, "celiac");
    state = toggleAllergen(state, "fish");
    await store1.persistState(state);
    assert.equal(stats.runs, 2); // 1 kv_meta upsert + 1 migrated flag

    const store2 = createSqliteFoodLogPersistence(adapter, legacy);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.deepEqual(reloaded.state.healthPreferences, {
      enabledProfiles: ["hashimoto", "celiac"],
      enabledAllergens: ["fish"],
    });
    assert.equal(reloaded.state.entries.length, 1);
    const entry = reloaded.state.entries[0]!;
    assert.equal(entry.novaGroup, 1);
    assert.deepEqual(entry.allergens, ["fish"]);
    assert.deepEqual(entry.traces, ["sesame"]);
    assert.deepEqual(entry.dietaryTags, ["thyroid-omega3", "thyroid-selenium", "heart-whole-food"]);
    assert.equal(entry.ingredientMetadataSource, "off-tags");
    db.close();
  });

  it("persists and reloads dashboardLayout-only updates in SQLite without rewriting entries", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter, stats } = createNodeSqliteAdapter(db);
    const legacy = makeLegacyBridge(null).bridge;
    const store1 = createSqliteFoodLogPersistence(adapter, legacy);

    const initialLoad = await store1.loadState();
    assert.equal(initialLoad.status, "empty");

    const food = POLISH_FOOD_STAPLES[0]!;
    let state = createInitialFoodLogState();
    state = logFoodItem(state, { food, date: "2026-12-29", hour: 9, id: "e-dash-1" }).state;
    await store1.persistState(state);

    // Layout-only change should trigger kv_meta write without touching food_entries
    stats.runs = 0;
    state = reorderDashboardCards(state, 2, 0);
    state = setDashboardCardVisible(state, "activity", false);
    await store1.persistState(state);
    assert.equal(stats.runs, 2); // 1 kv_meta upsert + 1 migrated flag

    const store2 = createSqliteFoodLogPersistence(adapter, legacy);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.dashboardLayout.order[0], "weight_trend");
    assert.deepEqual(reloaded.state.dashboardLayout.hidden, ["activity"]);
    assert.equal(reloaded.state.entries.length, 1);
    db.close();
  });

  it("persists foodPhotos in dedicated table, entry.photoId, and storeAiFoodPhotos with differential updates", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter, stats } = createNodeSqliteAdapter(db);
    const legacy = makeLegacyBridge(null).bridge;
    const store1 = createSqliteFoodLogPersistence(adapter, legacy);

    const initialLoad = await store1.loadState();
    assert.equal(initialLoad.status, "empty");

    const food = POLISH_FOOD_STAPLES[0]!;
    const photo1: FoodPhoto = {
      id: "photo-sql-1",
      date: "2026-12-29",
      mimeType: "image/jpeg",
      width: 480,
      height: 360,
      imageBase64: "/9j/4AAQSkZJRg==",
      createdAt: "2026-12-29T12:00:00.000Z",
    };
    const photo2: FoodPhoto = {
      id: "photo-sql-2",
      date: "2026-12-29",
      mimeType: "image/jpeg",
      width: 320,
      height: 240,
      imageBase64: "/9j/4AAQSkZJRgAB",
      createdAt: "2026-12-29T18:00:00.000Z",
    };

    let state = createInitialFoodLogState();
    state = addFoodPhoto(state, photo1);
    state = logFoodItem(state, { food, date: "2026-12-29", hour: 12, id: "e-p1", photoId: photo1.id }).state;
    await store1.persistState(state);

    // kv_meta must NOT store foodPhotos base64
    const metaRow = (await adapter.getFirst<{ value: string }>("SELECT value FROM kv_meta WHERE key = ?", [
      "meta_v1",
    ]))!;
    assert.equal(metaRow.value.includes("foodPhotos"), false);
    assert.equal(metaRow.value.includes("/9j/4AAQSkZJRg=="), false);

    // Adding a second photo only writes that photo + migrated flag (no entry or kv_meta rewrite)
    stats.runs = 0;
    state = addFoodPhoto(state, photo2);
    await store1.persistState(state);
    assert.equal(stats.runs, 2); // 1 photo upsert + 1 migrated flag

    // Toggling storeAiFoodPhotos only writes kv_meta + migrated flag (no entry or photo rewrite)
    stats.runs = 0;
    state = setStoreAiFoodPhotos(state, false);
    await store1.persistState(state);
    assert.equal(stats.runs, 2); // 1 kv_meta upsert + 1 migrated flag

    // Removing photo2 only deletes that photo + migrated flag
    stats.runs = 0;
    state = removeFoodPhoto(state, photo2.id);
    await store1.persistState(state);
    assert.equal(stats.runs, 2); // 1 photo delete + 1 migrated flag

    // Reload from a fresh persistence instance
    const store2 = createSqliteFoodLogPersistence(adapter, legacy);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.storeAiFoodPhotos, false);
    assert.deepEqual(reloaded.state.foodPhotos, [photo1]);
    assert.equal(reloaded.state.entries[0]?.photoId, photo1.id);

    // deleteAllFoodPhotos clears food_photos table and strips entry.photoId
    state = deleteAllFoodPhotos(reloaded.state);
    await store2.persistState(state);
    const store3 = createSqliteFoodLogPersistence(adapter, legacy);
    const reloadedAfterDelete = await store3.loadState();
    assert.equal(reloadedAfterDelete.status, "ok");
    assert.deepEqual(reloadedAfterDelete.state.foodPhotos, []);
    assert.equal(reloadedAfterDelete.state.entries[0]?.photoId, undefined);
    db.close();
  });

  it("migrates existing SQLite DB lacking entries.photo_id and food_photos table", async () => {
    const db = new DatabaseSync(":memory:");
    // Simulate an older schema without photo_id column and without food_photos table
    db.exec(`
      CREATE TABLE entries (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        hour INTEGER NOT NULL,
        status TEXT,
        meal_id TEXT,
        meal_label TEXT,
        food_id TEXT NOT NULL,
        name TEXT NOT NULL,
        brand TEXT,
        source TEXT NOT NULL,
        serving_id TEXT NOT NULL,
        serving_label TEXT NOT NULL,
        serving_grams REAL NOT NULL,
        amount REAL NOT NULL,
        total_grams REAL NOT NULL,
        kcal REAL NOT NULL,
        protein REAL NOT NULL,
        fat REAL NOT NULL,
        carbs REAL NOT NULL,
        logged_at TEXT NOT NULL
      );
      CREATE TABLE kv_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    db.prepare(
      `INSERT INTO entries (id, date, hour, food_id, name, source, serving_id, serving_label, serving_grams, amount, total_grams, kcal, protein, fat, carbs, logged_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "old-entry-1",
      "2026-12-20",
      9,
      "f-1",
      "Jajko",
      "polish-staples",
      "100g",
      "100 g",
      100,
      1,
      100,
      155,
      13,
      11,
      1,
      "2026-12-20T09:00:00.000Z",
    );
    const oldMeta = { targets: { kcal: 2000, protein: 150, fat: 65, carbs: 200 } };
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("meta_v1", JSON.stringify(oldMeta));
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("migrated_from_async_v1", "1");

    const { adapter } = createNodeSqliteAdapter(db);
    const legacy = makeLegacyBridge(null).bridge;
    const store = createSqliteFoodLogPersistence(adapter, legacy);

    const loaded = await store.loadState();
    assert.equal(loaded.status, "ok");
    assert.equal(loaded.state.storeAiFoodPhotos, true); // defaults to true when missing
    assert.deepEqual(loaded.state.foodPhotos, []);
    assert.equal(loaded.state.entries.length, 1);
    assert.equal(loaded.state.entries[0]?.photoId, undefined);

    // Persisting a new photo + entry with photoId succeeds on the migrated DB
    const photo: FoodPhoto = {
      id: "photo-mig-1",
      date: "2026-12-29",
      mimeType: "image/jpeg",
      width: 480,
      height: 360,
      imageBase64: "/9j/4AAQSkZJRgAC",
      createdAt: "2026-12-29T10:00:00.000Z",
    };
    const next = logFoodItem(addFoodPhoto(loaded.state, photo), {
      food: POLISH_FOOD_STAPLES[0]!,
      date: "2026-12-29",
      hour: 10,
      id: "new-entry-1",
      photoId: photo.id,
    }).state;
    await store.persistState(next);

    const store2 = createSqliteFoodLogPersistence(adapter, legacy);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.deepEqual(reloaded.state.foodPhotos, [photo]);
    assert.equal(reloaded.state.entries.find((e) => e.id === "new-entry-1")?.photoId, photo.id);
    db.close();
  });

  it("round-trips planWeekKey and planSlotId across SQLite save/reload and migrates pre-existing entries table", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`
      CREATE TABLE entries (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        hour INTEGER NOT NULL,
        status TEXT,
        meal_id TEXT,
        meal_label TEXT,
        food_id TEXT NOT NULL,
        name TEXT NOT NULL,
        brand TEXT,
        source TEXT NOT NULL,
        serving_id TEXT NOT NULL,
        serving_label TEXT NOT NULL,
        serving_grams REAL NOT NULL,
        amount REAL NOT NULL,
        total_grams REAL NOT NULL,
        kcal REAL NOT NULL,
        protein REAL NOT NULL,
        fat REAL NOT NULL,
        carbs REAL NOT NULL,
        logged_at TEXT NOT NULL
      );
      CREATE TABLE kv_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    db.prepare(
      `INSERT INTO entries (
        id, date, hour, status, meal_id, meal_label, food_id, name, brand, source,
        serving_id, serving_label, serving_grams, amount, total_grams,
        kcal, protein, fat, carbs, logged_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "e-pre-plan",
      "2026-05-04",
      8,
      "eaten",
      null,
      null,
      "pl-skyr",
      "Skyr",
      null,
      "polish-staples",
      "g",
      "g",
      1,
      150,
      150,
      96,
      18,
      0,
      6,
      "2026-05-04T08:00:00.000Z",
    );
    const { entries: _e, foodPhotos: _p, ...meta } = createInitialFoodLogState();
    void _e;
    void _p;
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("meta_v1", JSON.stringify(meta));
    db.prepare("INSERT INTO kv_meta (key, value) VALUES (?, ?)").run("migrated_from_async_v1", "1");

    const { adapter } = createNodeSqliteAdapter(db);
    const legacy = makeLegacyBridge(null).bridge;
    const store = createSqliteFoodLogPersistence(adapter, legacy);

    const loaded = await store.loadState();
    assert.equal(loaded.status, "ok");
    assert.equal(loaded.state.entries.length, 1);
    assert.equal(loaded.state.entries[0]?.planWeekKey, undefined);
    assert.equal(loaded.state.entries[0]?.planSlotId, undefined);

    const plannedEntry: FoodEntry = {
      id: "e-plan-linked",
      date: "2026-05-06",
      hour: 8,
      status: "planned",
      mealId: "plan:2026-05-04:breakfast:2026-05-06",
      mealLabel: "Protein Oats",
      planWeekKey: "2026-05-04",
      planSlotId: "breakfast",
      foodId: "pl-oats",
      name: "Płatki owsiane",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 80,
      totalGrams: 80,
      kcal: 300,
      protein: 10,
      fat: 6,
      carbs: 50,
      loggedAt: "2026-05-06T07:00:00.000Z",
    };

    await store.persistState({
      ...loaded.state,
      entries: [...loaded.state.entries, plannedEntry],
    });

    const reloaded = await createSqliteFoodLogPersistence(adapter, legacy).loadState();
    assert.equal(reloaded.status, "ok");
    const restoredLinked = reloaded.state.entries.find((e) => e.id === "e-plan-linked");
    assert.ok(restoredLinked);
    assert.equal(restoredLinked.planWeekKey, "2026-05-04");
    assert.equal(restoredLinked.planSlotId, "breakfast");
    const restoredUnlinked = reloaded.state.entries.find((e) => e.id === "e-pre-plan");
    assert.equal(restoredUnlinked?.planWeekKey, undefined);
    assert.equal(restoredUnlinked?.planSlotId, undefined);
    db.close();
  });

  it("persists logFoodLocation in kv_meta and entry.location in entries.location column", async () => {
    const db = new DatabaseSync(":memory:");
    const { adapter } = createNodeSqliteAdapter(db);
    const legacy = makeLegacyBridge(null).bridge;
    const store1 = createSqliteFoodLogPersistence(adapter, legacy);
    assert.equal((await store1.loadState()).status, "empty");

    const food = POLISH_FOOD_STAPLES[0]!;
    let state = setLogFoodLocation(createInitialFoodLogState(), true);
    state = logFoodItem(state, { food, date: "2026-12-31", hour: 13, id: "e-loc-sql" }).state;
    const location = {
      placeId: "place-sql-1",
      name: "Bistro Warszawa",
      address: "ul. Złota 5",
      category: "restaurant",
      lat: 52.23,
      lng: 21.01,
      source: "google-places" as const,
      resolvedAt: "2026-12-31T13:02:00.000Z",
    };
    state = setEntriesLocation(state, ["e-loc-sql"], location);
    await store1.persistState(state);

    const store2 = createSqliteFoodLogPersistence(adapter, legacy);
    const reloaded = await store2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.logFoodLocation, true);
    assert.deepEqual(reloaded.state.entries.find((e) => e.id === "e-loc-sql")?.location, location);

    // Clearing location persists cleanly as NULL
    const cleared = setEntriesLocation(reloaded.state, ["e-loc-sql"], undefined);
    await store2.persistState(cleared);
    const reloadedCleared = await createSqliteFoodLogPersistence(adapter, legacy).loadState();
    assert.equal(reloadedCleared.status, "ok");
    assert.equal(reloadedCleared.state.entries.find((e) => e.id === "e-loc-sql")?.location, undefined);
    db.close();
  });
});
