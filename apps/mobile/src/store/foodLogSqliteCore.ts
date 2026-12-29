import {
  AllergenIdSchema,
  DateKeySchema,
  DEFAULT_HEALTH_PREFERENCES,
  DEFAULT_NUTRI_SCORE_SYSTEM,
  DEFAULT_SHOW_BOWEL_TRACKING,
  DEFAULT_SHOW_GLYCEMIC_INDEX,
  DEFAULT_STANDARD_DRINK_GRAMS,
  DietaryTagSchema,
  EntryStatusSchema,
  FoodSourceSchema,
  HealthPreferencesSchema,
  IngredientMetadataSourceSchema,
  isValidCalendarDateKey,
  normalizeDashboardLayout,
  normalizeGlycemicIndex,
  NovaGroupSchema,
  NutriScoreSystemSchema,
  StandardDrinkGramsSchema,
  type AllergenId,
  type DietaryTag,
  type FoodEntry,
  type Hour,
} from "@diana/contracts";
import type { FoodLogState } from "./foodLogEngine";
import type { LoadedStateResult } from "./foodLogRuntime";

export type SqlBindValue = string | number | null;

export type SqlitePreparedStatement = {
  run: (params: readonly SqlBindValue[]) => Promise<void>;
  finalize: () => Promise<void>;
};

export type SqliteAdapter = {
  exec: (sql: string) => Promise<void>;
  run: (sql: string, params?: readonly SqlBindValue[]) => Promise<void>;
  getFirst: <T>(sql: string, params?: readonly SqlBindValue[]) => Promise<T | null>;
  getAll: <T>(sql: string, params?: readonly SqlBindValue[]) => Promise<T[]>;
  prepare: (sql: string) => Promise<SqlitePreparedStatement>;
  withTransaction: (fn: () => Promise<void>) => Promise<void>;
};

export type LegacyAsyncStorageBridge = {
  readLegacyRaw: () => Promise<string | null>;
  removeLegacyRaw: () => Promise<void>;
  parseLegacyState: (rawJson: unknown) => FoodLogState | null;
};

export type LoadedFoodLogResult = LoadedStateResult<FoodLogState>;

export type FoodLogPersistenceDriver = {
  loadState: () => Promise<LoadedFoodLogResult>;
  persistState: (nextState: FoodLogState) => Promise<void>;
  wipeState: () => Promise<void>;
};

type EntryRow = {
  id: string;
  date: string;
  hour: number;
  status: string | null;
  meal_id: string | null;
  meal_label: string | null;
  food_id: string;
  name: string;
  brand: string | null;
  source: string;
  ai_recognized?: number | null;
  serving_id: string;
  serving_label: string;
  serving_grams: number;
  amount: number;
  total_grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number | null;
  sugars: number | null;
  saturated_fat: number | null;
  salt: number | null;
  glycemic_index?: number | null;
  alcohol?: number | null;
  nova_group?: number | null;
  allergens?: string | null;
  traces?: string | null;
  dietary_tags?: string | null;
  ingredient_metadata_source?: string | null;
  logged_at: string;
};

type TableInfoRow = {
  name: string;
};

type MetaRow = {
  value: string;
};

const META_KEY = "meta_v1";
const MIGRATED_KEY = "migrated_from_async_v1";

const MIGRATED_ENTRY_COLUMNS = [
  { name: "ai_recognized", type: "INTEGER" },
  { name: "fiber", type: "REAL" },
  { name: "sugars", type: "REAL" },
  { name: "saturated_fat", type: "REAL" },
  { name: "salt", type: "REAL" },
  { name: "glycemic_index", type: "INTEGER" },
  { name: "alcohol", type: "REAL" },
  { name: "nova_group", type: "INTEGER" },
  { name: "allergens", type: "TEXT" },
  { name: "traces", type: "TEXT" },
  { name: "dietary_tags", type: "TEXT" },
  { name: "ingredient_metadata_source", type: "TEXT" },
] as const;

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS entries (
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
  glycemic_index INTEGER,
  alcohol REAL,
  nova_group INTEGER,
  allergens TEXT,
  traces TEXT,
  dietary_tags TEXT,
  ingredient_metadata_source TEXT,
  logged_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entries_date ON entries(date);
CREATE INDEX IF NOT EXISTS idx_entries_food_logged ON entries(food_id, logged_at DESC);
CREATE TABLE IF NOT EXISTS kv_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

const UPSERT_ENTRY_SQL = `
INSERT INTO entries (
  id, date, hour, status, meal_id, meal_label, food_id, name, brand, source, ai_recognized,
  serving_id, serving_label, serving_grams, amount, total_grams,
  kcal, protein, fat, carbs, fiber, sugars, saturated_fat, salt, glycemic_index, alcohol,
  nova_group, allergens, traces, dietary_tags, ingredient_metadata_source, logged_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  date = excluded.date,
  hour = excluded.hour,
  status = excluded.status,
  meal_id = excluded.meal_id,
  meal_label = excluded.meal_label,
  food_id = excluded.food_id,
  name = excluded.name,
  brand = excluded.brand,
  source = excluded.source,
  ai_recognized = excluded.ai_recognized,
  serving_id = excluded.serving_id,
  serving_label = excluded.serving_label,
  serving_grams = excluded.serving_grams,
  amount = excluded.amount,
  total_grams = excluded.total_grams,
  kcal = excluded.kcal,
  protein = excluded.protein,
  fat = excluded.fat,
  carbs = excluded.carbs,
  fiber = excluded.fiber,
  sugars = excluded.sugars,
  saturated_fat = excluded.saturated_fat,
  salt = excluded.salt,
  glycemic_index = excluded.glycemic_index,
  alcohol = excluded.alcohol,
  nova_group = excluded.nova_group,
  allergens = excluded.allergens,
  traces = excluded.traces,
  dietary_tags = excluded.dietary_tags,
  ingredient_metadata_source = excluded.ingredient_metadata_source,
  logged_at = excluded.logged_at
`;

const DELETE_ENTRY_SQL = `DELETE FROM entries WHERE id = ?`;
const UPSERT_META_SQL = `INSERT OR REPLACE INTO kv_meta (key, value) VALUES (?, ?)`;

function entryToParams(e: FoodEntry): SqlBindValue[] {
  return [
    e.id,
    e.date,
    e.hour,
    e.status ?? null,
    e.mealId ?? null,
    e.mealLabel ?? null,
    e.foodId,
    e.name,
    e.brand ?? null,
    e.source,
    e.aiRecognized ? 1 : null,
    e.servingId,
    e.servingLabel,
    e.servingGrams,
    e.amount,
    e.totalGrams,
    e.kcal,
    e.protein,
    e.fat,
    e.carbs,
    e.fiber ?? null,
    e.sugars ?? null,
    e.saturatedFat ?? null,
    e.salt ?? null,
    e.glycemicIndex ?? null,
    e.alcohol ?? null,
    e.novaGroup ?? null,
    e.allergens && e.allergens.length > 0 ? JSON.stringify(e.allergens) : null,
    e.traces && e.traces.length > 0 ? JSON.stringify(e.traces) : null,
    e.dietaryTags && e.dietaryTags.length > 0 ? JSON.stringify(e.dietaryTags) : null,
    e.ingredientMetadataSource ?? null,
    e.loggedAt,
  ];
}

function optionalNonNegNumber(value: number | null | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function parseJsonStringArray<T>(
  raw: string | null | undefined,
  parseItem: (v: unknown) => { success: true; data: T } | { success: false },
): T[] | undefined {
  if (!raw) return undefined;
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(decoded)) return undefined;
  const out: T[] = [];
  for (const item of decoded) {
    const parsed = parseItem(item);
    if (parsed.success) out.push(parsed.data);
  }
  return out.length > 0 ? out : undefined;
}

function rowToEntry(row: EntryRow): FoodEntry | null {
  const dateParsed = DateKeySchema.safeParse(row.date);
  if (!dateParsed.success) return null;
  const sourceParsed = FoodSourceSchema.safeParse(row.source);
  if (!sourceParsed.success) return null;
  const statusParsed = row.status !== null ? EntryStatusSchema.safeParse(row.status) : null;
  const hour = Math.max(0, Math.min(23, Math.floor(row.hour))) as Hour;

  const fiber = optionalNonNegNumber(row.fiber);
  const sugars = optionalNonNegNumber(row.sugars);
  const saturatedFat = optionalNonNegNumber(row.saturated_fat);
  const salt = optionalNonNegNumber(row.salt);
  const glycemicIndex = normalizeGlycemicIndex(row.glycemic_index);
  const alcohol = optionalNonNegNumber(row.alcohol);
  const novaGroupParsed = row.nova_group != null ? NovaGroupSchema.safeParse(row.nova_group) : null;
  const allergens = parseJsonStringArray<AllergenId>(row.allergens, (v) => AllergenIdSchema.safeParse(v));
  const traces = parseJsonStringArray<AllergenId>(row.traces, (v) => AllergenIdSchema.safeParse(v));
  const dietaryTags = parseJsonStringArray<DietaryTag>(row.dietary_tags, (v) => DietaryTagSchema.safeParse(v));
  const metadataSourceParsed =
    row.ingredient_metadata_source != null
      ? IngredientMetadataSourceSchema.safeParse(row.ingredient_metadata_source)
      : null;

  return {
    id: row.id,
    date: dateParsed.data,
    hour,
    ...(statusParsed?.success ? { status: statusParsed.data } : {}),
    ...(row.meal_id ? { mealId: row.meal_id } : {}),
    ...(row.meal_label ? { mealLabel: row.meal_label } : {}),
    foodId: row.food_id,
    name: row.name,
    ...(row.brand ? { brand: row.brand } : {}),
    source: sourceParsed.data,
    ...(row.ai_recognized ? { aiRecognized: true } : {}),
    servingId: row.serving_id,
    servingLabel: row.serving_label,
    servingGrams: row.serving_grams,
    amount: row.amount,
    totalGrams: row.total_grams,
    kcal: row.kcal,
    protein: row.protein,
    fat: row.fat,
    carbs: row.carbs,
    ...(fiber !== undefined ? { fiber } : {}),
    ...(sugars !== undefined ? { sugars } : {}),
    ...(saturatedFat !== undefined ? { saturatedFat } : {}),
    ...(salt !== undefined ? { salt } : {}),
    ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
    ...(alcohol !== undefined ? { alcohol } : {}),
    ...(novaGroupParsed?.success ? { novaGroup: novaGroupParsed.data } : {}),
    ...(allergens ? { allergens } : {}),
    ...(traces ? { traces } : {}),
    ...(dietaryTags ? { dietaryTags } : {}),
    ...(metadataSourceParsed?.success ? { ingredientMetadataSource: metadataSourceParsed.data } : {}),
    loggedAt: row.logged_at,
  };
}

function stripEntriesForMeta(state: FoodLogState): Omit<FoodLogState, "entries"> {
  const { entries: _entries, ...meta } = state;
  return meta;
}

function hasMetaChanged(prev: FoodLogState | null, next: FoodLogState): boolean {
  if (!prev) return true;
  return (
    prev.recents !== next.recents ||
    prev.customFoods !== next.customFoods ||
    prev.savedMeals !== next.savedMeals ||
    prev.recipes !== next.recipes ||
    prev.hiddenMealSignatures !== next.hiddenMealSignatures ||
    prev.dayFlags !== next.dayFlags ||
    prev.targets !== next.targets ||
    prev.goalPlan !== next.goalPlan ||
    prev.timelineStartHour !== next.timelineStartHour ||
    prev.timelineEndHour !== next.timelineEndHour ||
    prev.showAllHours !== next.showAllHours ||
    prev.onlineFoodDbEnabled !== next.onlineFoodDbEnabled ||
    prev.usOnlineFoodDbEnabled !== next.usOnlineFoodDbEnabled ||
    prev.fatSecretOnlineFoodDbEnabled !== next.fatSecretOnlineFoodDbEnabled ||
    prev.nutriScoreSystem !== next.nutriScoreSystem ||
    prev.showGlycemicIndex !== next.showGlycemicIndex ||
    prev.healthPreferences !== next.healthPreferences ||
    prev.showAlcohol !== next.showAlcohol ||
    prev.standardDrinkGrams !== next.standardDrinkGrams ||
    prev.alcoholTrackingStartDate !== next.alcoholTrackingStartDate ||
    prev.showBowelTracking !== next.showBowelTracking ||
    prev.dashboardLayout !== next.dashboardLayout ||
    prev.bowelEntries !== next.bowelEntries ||
    prev.weightEntries !== next.weightEntries ||
    prev.bodyFatEntries !== next.bodyFatEntries ||
    prev.leanBodyMassEntries !== next.leanBodyMassEntries ||
    prev.healthConnectEnabled !== next.healthConnectEnabled ||
    prev.healthConnectLastSyncedAt !== next.healthConnectLastSyncedAt ||
    prev.liveActivityEnabled !== next.liveActivityEnabled ||
    prev.weeklyCheckIn !== next.weeklyCheckIn ||
    prev.lastDismissedReviewWeekKey !== next.lastDismissedReviewWeekKey ||
    prev.weeklyReviewClaims !== next.weeklyReviewClaims ||
    prev.weeklyReviewFocuses !== next.weeklyReviewFocuses ||
    prev.leaderboardOptIn !== next.leaderboardOptIn ||
    prev.leaderboardAlias !== next.leaderboardAlias ||
    prev.leaderboardOwnerId !== next.leaderboardOwnerId
  );
}

export type EntryDiff = {
  fullReplace: boolean;
  upserts: FoodEntry[];
  deleteIds: string[];
};

export function computeEntryDiff(
  prevEntries: readonly FoodEntry[] | null,
  nextEntries: readonly FoodEntry[],
): EntryDiff {
  if (prevEntries === null) {
    return { fullReplace: true, upserts: [...nextEntries], deleteIds: [] };
  }
  if (prevEntries === nextEntries) {
    return { fullReplace: false, upserts: [], deleteIds: [] };
  }
  if (nextEntries.length === 0) {
    return { fullReplace: true, upserts: [], deleteIds: [] };
  }

  const prevById = new Map<string, FoodEntry>();
  for (const entry of prevEntries) {
    prevById.set(entry.id, entry);
  }

  const nextIds = new Set<string>();
  const upserts: FoodEntry[] = [];
  for (const entry of nextEntries) {
    nextIds.add(entry.id);
    const prev = prevById.get(entry.id);
    if (!prev || prev !== entry) {
      upserts.push(entry);
    }
  }

  const deleteIds: string[] = [];
  for (const entry of prevEntries) {
    if (!nextIds.has(entry.id)) {
      deleteIds.push(entry.id);
    }
  }

  return { fullReplace: false, upserts, deleteIds };
}

function isCursorWindowOverflowError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /row too big|cursorwindow/i.test(message);
}

export function createSqliteFoodLogPersistence(
  adapter: SqliteAdapter,
  legacy: LegacyAsyncStorageBridge,
): FoodLogPersistenceDriver {
  let schemaReady = false;
  let loadCompleted = false;
  let pendingLegacyCleanup = false;
  let legacyOverflowSkipped = false;
  let lastPersistedState: FoodLogState | null = null;

  async function ensureSchema(): Promise<void> {
    if (schemaReady) return;
    await adapter.exec(SCHEMA_SQL);
    const cols = await adapter.getAll<TableInfoRow>("PRAGMA table_info(entries)");
    const existing = new Set(cols.map((c) => c.name));
    for (const col of MIGRATED_ENTRY_COLUMNS) {
      if (!existing.has(col.name)) {
        await adapter.exec(`ALTER TABLE entries ADD COLUMN ${col.name} ${col.type}`);
      }
    }
    schemaReady = true;
  }

  async function writeFullState(state: FoodLogState): Promise<void> {
    const metaJson = JSON.stringify(stripEntriesForMeta(state));
    const shouldMarkMigrated = !legacyOverflowSkipped || state.entries.length > 0;
    await adapter.withTransaction(async () => {
      await adapter.run("DELETE FROM entries");
      if (state.entries.length > 0) {
        const stmt = await adapter.prepare(UPSERT_ENTRY_SQL);
        try {
          for (const entry of state.entries) {
            await stmt.run(entryToParams(entry));
          }
        } finally {
          await stmt.finalize();
        }
      }
      await adapter.run(UPSERT_META_SQL, [META_KEY, metaJson]);
      if (shouldMarkMigrated) {
        await adapter.run(UPSERT_META_SQL, [MIGRATED_KEY, "1"]);
      }
    });
    if (shouldMarkMigrated) {
      legacyOverflowSkipped = false;
    }
  }

  async function loadState(): Promise<LoadedFoodLogResult> {
    await ensureSchema();

    const migratedRow = await adapter.getFirst<MetaRow>("SELECT value FROM kv_meta WHERE key = ?", [MIGRATED_KEY]);

    if (!migratedRow) {
      let legacyRaw: string | null = null;
      try {
        legacyRaw = await legacy.readLegacyRaw();
      } catch (err) {
        if (isCursorWindowOverflowError(err)) {
          // On Android, reading a >2 MB legacy AsyncStorage row throws CursorWindow overflow.
          // Fall through to SQLite so any metadata/entries already saved after a prior overflow
          // survive relaunch, without setting MIGRATED_KEY until non-empty entries are persisted.
          legacyOverflowSkipped = true;
        } else {
          // Transient legacy read error: leave loadCompleted false so MIGRATED_KEY is never
          // set and legacy AsyncStorage migration is retried on the next launch.
          throw err;
        }
      }
      if (!legacyOverflowSkipped) {
        if (legacyRaw) {
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(legacyRaw);
          } catch {
            return { status: "corrupt" };
          }
          const recovered = legacy.parseLegacyState(parsedJson);
          if (!recovered) {
            return { status: "corrupt" };
          }
          loadCompleted = true;
          try {
            await writeFullState(recovered);
            lastPersistedState = recovered;
            pendingLegacyCleanup = false;
            await legacy.removeLegacyRaw().catch(() => {
              // Non-fatal cleanup error; SQLite already holds the migrated data.
            });
          } catch {
            // Migration write failed (e.g. transient SQLITE_BUSY / disk full): still return
            // the valid recovered state so the user never sees an empty log, and retry full
            // persistence + legacy cleanup on the next persistState call.
            lastPersistedState = null;
            pendingLegacyCleanup = true;
          }
          return { status: "ok", state: recovered };
        }

        // Fresh install (no SQLite state and no legacy AsyncStorage state).
        loadCompleted = true;
        return { status: "empty" };
      }
    }

    const metaRow = await adapter.getFirst<MetaRow>("SELECT value FROM kv_meta WHERE key = ?", [META_KEY]);
    if (!metaRow) {
      loadCompleted = true;
      return { status: "empty" };
    }

    let parsedMetaJson: unknown;
    try {
      parsedMetaJson = JSON.parse(metaRow.value);
    } catch {
      return { status: "corrupt" };
    }

    const baseState = legacy.parseLegacyState(parsedMetaJson);
    if (!baseState) {
      return { status: "corrupt" };
    }
    const parsedNutriScoreSystem = NutriScoreSystemSchema.safeParse(baseState.nutriScoreSystem);
    const parsedHealthPreferences = HealthPreferencesSchema.safeParse(baseState.healthPreferences);
    const parsedStandardDrinkGrams = StandardDrinkGramsSchema.safeParse(baseState.standardDrinkGrams);
    const alcoholTrackingStartDate =
      typeof baseState.alcoholTrackingStartDate === "string" &&
      isValidCalendarDateKey(baseState.alcoholTrackingStartDate)
        ? baseState.alcoholTrackingStartDate
        : null;

    const rows = await adapter.getAll<EntryRow>("SELECT * FROM entries ORDER BY rowid ASC");
    const entries: FoodEntry[] = [];
    for (const row of rows) {
      const entry = rowToEntry(row);
      if (entry) entries.push(entry);
    }

    const state: FoodLogState = {
      ...baseState,
      nutriScoreSystem: parsedNutriScoreSystem.success ? parsedNutriScoreSystem.data : DEFAULT_NUTRI_SCORE_SYSTEM,
      showGlycemicIndex:
        typeof baseState.showGlycemicIndex === "boolean" ? baseState.showGlycemicIndex : DEFAULT_SHOW_GLYCEMIC_INDEX,
      healthPreferences: parsedHealthPreferences.success
        ? parsedHealthPreferences.data
        : {
            enabledProfiles: [...DEFAULT_HEALTH_PREFERENCES.enabledProfiles],
            enabledAllergens: [...DEFAULT_HEALTH_PREFERENCES.enabledAllergens],
          },
      showAlcohol: typeof baseState.showAlcohol === "boolean" ? baseState.showAlcohol : true,
      standardDrinkGrams: parsedStandardDrinkGrams.success
        ? parsedStandardDrinkGrams.data
        : DEFAULT_STANDARD_DRINK_GRAMS,
      alcoholTrackingStartDate,
      showBowelTracking:
        typeof baseState.showBowelTracking === "boolean" ? baseState.showBowelTracking : DEFAULT_SHOW_BOWEL_TRACKING,
      dashboardLayout: normalizeDashboardLayout(baseState.dashboardLayout),
      entries,
    };
    lastPersistedState = state;
    loadCompleted = true;
    return { status: "ok", state };
  }

  async function persistState(nextState: FoodLogState): Promise<void> {
    if (!loadCompleted) {
      // Never write an optimistic/fallback state or set MIGRATED_KEY if initial load/migration
      // did not complete (e.g. DB open failed or storage was corrupt) — avoids stranding legacy data.
      throw new Error("Skipping SQLite persist before initial load completed");
    }

    await ensureSchema();

    const diff = computeEntryDiff(lastPersistedState?.entries ?? null, nextState.entries);
    const metaChanged = hasMetaChanged(lastPersistedState, nextState);

    if (!diff.fullReplace && diff.upserts.length === 0 && diff.deleteIds.length === 0 && !metaChanged) {
      return;
    }

    if (diff.fullReplace && lastPersistedState === null) {
      await writeFullState(nextState);
      lastPersistedState = nextState;
      if (pendingLegacyCleanup) {
        pendingLegacyCleanup = false;
        await legacy.removeLegacyRaw().catch(() => {
          // Non-fatal cleanup error.
        });
      }
      return;
    }

    const metaJson = metaChanged ? JSON.stringify(stripEntriesForMeta(nextState)) : null;
    const shouldMarkMigrated = !legacyOverflowSkipped || nextState.entries.length > 0;

    await adapter.withTransaction(async () => {
      if (diff.fullReplace) {
        await adapter.run("DELETE FROM entries");
      } else if (diff.deleteIds.length > 0) {
        if (diff.deleteIds.length === 1) {
          await adapter.run(DELETE_ENTRY_SQL, [diff.deleteIds[0]!]);
        } else {
          const delStmt = await adapter.prepare(DELETE_ENTRY_SQL);
          try {
            for (const id of diff.deleteIds) {
              await delStmt.run([id]);
            }
          } finally {
            await delStmt.finalize();
          }
        }
      }

      if (diff.upserts.length === 1) {
        await adapter.run(UPSERT_ENTRY_SQL, entryToParams(diff.upserts[0]!));
      } else if (diff.upserts.length > 1) {
        const insStmt = await adapter.prepare(UPSERT_ENTRY_SQL);
        try {
          for (const entry of diff.upserts) {
            await insStmt.run(entryToParams(entry));
          }
        } finally {
          await insStmt.finalize();
        }
      }

      if (metaJson !== null) {
        await adapter.run(UPSERT_META_SQL, [META_KEY, metaJson]);
      }
      if (shouldMarkMigrated) {
        await adapter.run(UPSERT_META_SQL, [MIGRATED_KEY, "1"]);
      }
    });

    if (shouldMarkMigrated) {
      legacyOverflowSkipped = false;
    }
    lastPersistedState = nextState;
  }

  async function wipeState(): Promise<void> {
    await ensureSchema();
    await adapter.withTransaction(async () => {
      await adapter.run("DELETE FROM entries");
      await adapter.run("DELETE FROM kv_meta");
      await adapter.run(UPSERT_META_SQL, [MIGRATED_KEY, "1"]);
    });
    await legacy.removeLegacyRaw();
    loadCompleted = true;
    pendingLegacyCleanup = false;
    legacyOverflowSkipped = false;
    lastPersistedState = null;
  }

  return {
    loadState,
    persistState,
    wipeState,
  };
}
