import { importDatabaseFromAssetAsync, openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import {
  getBarcodeLookupCandidates,
  normalizePolish,
  pickExtendedNutrients,
  roundKcal,
  roundMacro,
  roundSalt,
  type FoodItem,
  type ServingOption,
} from "@diana/contracts";
import bundledFoodsDbAsset from "../../assets/data/foods-pl.db";

// Bump filename suffix whenever the bundled Polish SQLite catalog is rebuilt so upgrading
// users automatically copy the fresh catalog instead of keeping an older DB file.
const DB_NAME = "diana-foods-pl-b57.db";

export type LocalSqliteFoodStats = {
  available: boolean;
  productCount: number;
  updatedAt: string | null;
};

type SqliteFoodRow = {
  code: string;
  name: string;
  brand: string | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber_100g: number | null;
  sugars_100g: number | null;
  saturated_fat_100g: number | null;
  salt_100g: number | null;
  alcohol_100g: number | null;
  serving_grams: number | null;
  serving_label: string | null;
};

type OpenedNativeDb = {
  db: SQLiteDatabase;
  foodSelectCols: string;
};

const EXTENDED_SQLITE_COLUMNS = [
  "fiber_100g",
  "sugars_100g",
  "saturated_fat_100g",
  "salt_100g",
  "alcohol_100g",
] as const;

let activeDb: OpenedNativeDb | null = null;
let dbPromise: Promise<OpenedNativeDb | null> | null = null;
let opQueue: Promise<unknown> = Promise.resolve();

function escapeSqlLike(token: string): string {
  return token.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

async function openAndVerifyDb(forceOverwrite: boolean): Promise<OpenedNativeDb> {
  await importDatabaseFromAssetAsync(DB_NAME, {
    assetId: bundledFoodsDbAsset,
    forceOverwrite,
  });
  const db = await openDatabaseAsync(DB_NAME, { useNewConnection: true });
  try {
    await db.getFirstAsync<{ ok: number }>("SELECT 1 AS ok FROM foods LIMIT 1");
    const tableInfo = await db.getAllAsync<{ name: string }>("PRAGMA table_info(foods)");
    const colNames = new Set(tableInfo.map((col) => col.name));
    const extendedSelect = EXTENDED_SQLITE_COLUMNS.map((col) => (colNames.has(col) ? col : `NULL AS ${col}`)).join(
      ", ",
    );
    const foodSelectCols = `code, name, brand, kcal, protein, fat, carbs, ${extendedSelect}, serving_grams, serving_label`;
    return { db, foodSelectCols };
  } catch (error) {
    await db.closeAsync().catch(() => {});
    throw error;
  }
}

async function initNativeDb(forceOverwrite = false): Promise<OpenedNativeDb | null> {
  try {
    return await openAndVerifyDb(forceOverwrite);
  } catch {
    if (forceOverwrite) {
      return null;
    }
    // Recover once if an interrupted prior copy left a truncated/corrupt DB file on disk.
    try {
      return await openAndVerifyDb(true);
    } catch {
      return null;
    }
  }
}

function getNativeDb(forceReload = false): Promise<OpenedNativeDb | null> {
  if (!forceReload && dbPromise) {
    return dbPromise;
  }

  const next = opQueue.then(async (): Promise<OpenedNativeDb | null> => {
    if (!forceReload && activeDb) {
      return activeDb;
    }
    if (activeDb) {
      const prev = activeDb;
      activeDb = null;
      await prev.db.closeAsync().catch(() => {});
    }
    const opened = await initNativeDb(forceReload);
    activeDb = opened;
    if (!opened && dbPromise === next) {
      dbPromise = null;
    }
    return opened;
  });

  opQueue = next.catch(() => {});
  dbPromise = next;
  return next;
}

function mapRowToFoodItem(row: SqliteFoodRow): FoodItem | null {
  const code = typeof row.code === "string" ? row.code.trim() : "";
  const name = typeof row.name === "string" ? row.name.trim() : "";
  if (!code || !name) return null;

  const brand = typeof row.brand === "string" && row.brand.trim() ? row.brand.trim() : undefined;
  const kcal = typeof row.kcal === "number" && Number.isFinite(row.kcal) ? row.kcal : 0;
  const protein = typeof row.protein === "number" && Number.isFinite(row.protein) ? row.protein : 0;
  const fat = typeof row.fat === "number" && Number.isFinite(row.fat) ? row.fat : 0;
  const carbs = typeof row.carbs === "number" && Number.isFinite(row.carbs) ? row.carbs : 0;
  const servingGrams =
    typeof row.serving_grams === "number" && Number.isFinite(row.serving_grams) ? row.serving_grams : null;
  const servingLabel =
    typeof row.serving_label === "string" && row.serving_label.trim() ? row.serving_label.trim() : null;

  const servings: ServingOption[] = [{ id: "g", label: "g", grams: 1 }];
  if (servingGrams && servingGrams >= 5 && servingGrams <= 1500) {
    const rounded = Math.round(servingGrams);
    servings.push({
      id: "porcja",
      label: servingLabel || `porcja (${rounded} g)`,
      grams: rounded,
    });
  }

  const fiber =
    typeof row.fiber_100g === "number" && Number.isFinite(row.fiber_100g) && row.fiber_100g >= 0
      ? roundMacro(row.fiber_100g)
      : undefined;
  const sugars =
    typeof row.sugars_100g === "number" && Number.isFinite(row.sugars_100g) && row.sugars_100g >= 0
      ? roundMacro(row.sugars_100g)
      : undefined;
  const saturatedFat =
    typeof row.saturated_fat_100g === "number" && Number.isFinite(row.saturated_fat_100g) && row.saturated_fat_100g >= 0
      ? roundMacro(row.saturated_fat_100g)
      : undefined;
  const salt =
    typeof row.salt_100g === "number" && Number.isFinite(row.salt_100g) && row.salt_100g >= 0
      ? roundSalt(row.salt_100g)
      : undefined;
  const alcohol =
    typeof row.alcohol_100g === "number" && Number.isFinite(row.alcohol_100g) && row.alcohol_100g >= 0
      ? roundMacro(row.alcohol_100g)
      : undefined;

  return {
    id: `off-${code}`,
    name,
    ...(brand ? { brand } : {}),
    barcode: code,
    source: "openfoodfacts-pl",
    per100g: {
      kcal: roundKcal(kcal),
      protein: roundMacro(protein),
      fat: roundMacro(fat),
      carbs: roundMacro(carbs),
      ...pickExtendedNutrients({ fiber, sugars, saturatedFat, salt, alcohol }),
    },
    servings,
    defaultServingId: servings.length > 1 ? "porcja" : "g",
    defaultAmount: servings.length > 1 ? 1 : 100,
  };
}

export function preloadLocalSqliteFoods(): void {
  void getNativeDb(false);
}

export async function searchLocalSqliteFoods(query: string, limit = 20): Promise<FoodItem[]> {
  // Tokenize identically to foods-pl.db `search_text` (normalize Polish + split spaces, keep literal `%` escaped).
  const normTokens = normalizePolish(query)
    .replace(/[^\p{L}\p{N}%]+/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (normTokens.length === 0) return [];

  const opened = await getNativeDb(false);
  if (!opened) return [];

  const safeLimit = Math.max(1, Math.min(50, limit));
  const whereClauses = normTokens.map(() => "search_text LIKE ? ESCAPE '\\'").join(" AND ");
  const sql = `SELECT ${opened.foodSelectCols}
               FROM foods
               WHERE ${whereClauses}
               ORDER BY scans_n DESC
               LIMIT ?`;

  try {
    const rows = await opened.db.getAllAsync<SqliteFoodRow>(sql, [
      ...normTokens.map((t) => `%${escapeSqlLike(t)}%`),
      safeLimit,
    ]);
    return rows.map(mapRowToFoodItem).filter((item): item is FoodItem => item !== null);
  } catch {
    return [];
  }
}

export async function lookupLocalSqliteBarcode(barcode: string): Promise<FoodItem | null> {
  const codeList = getBarcodeLookupCandidates(barcode);
  if (codeList.length === 0) return null;

  const opened = await getNativeDb(false);
  if (!opened) return null;

  const placeholders = codeList.map(() => "?").join(", ");

  try {
    const row = await opened.db.getFirstAsync<SqliteFoodRow>(
      `SELECT ${opened.foodSelectCols}
       FROM foods
       WHERE code IN (${placeholders})
       LIMIT 1`,
      codeList,
    );
    return row ? mapRowToFoodItem(row) : null;
  } catch {
    return null;
  }
}

export async function getLocalSqliteFoodStats(forceReload = false): Promise<LocalSqliteFoodStats> {
  const opened = await getNativeDb(forceReload);
  if (!opened) {
    return { available: false, productCount: 0, updatedAt: null };
  }
  try {
    const countRow = await opened.db.getFirstAsync<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM foods");
    const metaRow = await opened.db.getFirstAsync<{ value: string }>("SELECT value FROM meta WHERE key = 'updated_at'");
    return {
      available: true,
      productCount: typeof countRow?.cnt === "number" ? countRow.cnt : 0,
      updatedAt: typeof metaRow?.value === "string" && metaRow.value.trim() ? metaRow.value.trim() : null,
    };
  } catch {
    return { available: false, productCount: 0, updatedAt: null };
  }
}
