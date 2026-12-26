import { importDatabaseFromAssetAsync, openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import { normalizePolish, roundKcal, roundMacro, type FoodItem, type ServingOption } from "@diana/contracts";
import bundledFoodsDbAsset from "../../assets/data/foods-pl.db";

// Bump filename suffix whenever the bundled Polish SQLite catalog is rebuilt so upgrading
// users automatically copy the fresh catalog instead of keeping an older DB file.
const DB_NAME = "diana-foods-pl-b16.db";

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
  serving_grams: number | null;
  serving_label: string | null;
};

let activeDb: SQLiteDatabase | null = null;
let dbPromise: Promise<SQLiteDatabase | null> | null = null;
let opQueue: Promise<unknown> = Promise.resolve();

function escapeSqlLike(token: string): string {
  return token.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

async function openAndVerifyDb(forceOverwrite: boolean): Promise<SQLiteDatabase> {
  await importDatabaseFromAssetAsync(DB_NAME, {
    assetId: bundledFoodsDbAsset,
    forceOverwrite,
  });
  const db = await openDatabaseAsync(DB_NAME, { useNewConnection: true });
  try {
    await db.getFirstAsync<{ ok: number }>("SELECT 1 AS ok FROM foods LIMIT 1");
    return db;
  } catch (error) {
    await db.closeAsync().catch(() => {});
    throw error;
  }
}

async function initNativeDb(forceOverwrite = false): Promise<SQLiteDatabase | null> {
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

function getNativeDb(forceReload = false): Promise<SQLiteDatabase | null> {
  if (!forceReload && dbPromise) {
    return dbPromise;
  }

  const next = opQueue.then(async (): Promise<SQLiteDatabase | null> => {
    if (!forceReload && activeDb) {
      return activeDb;
    }
    if (activeDb) {
      const prev = activeDb;
      activeDb = null;
      await prev.closeAsync().catch(() => {});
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

  const db = await getNativeDb(false);
  if (!db) return [];

  const safeLimit = Math.max(1, Math.min(50, limit));
  const whereClauses = normTokens.map(() => "search_text LIKE ? ESCAPE '\\'").join(" AND ");
  const sql = `SELECT code, name, brand, kcal, protein, fat, carbs, serving_grams, serving_label
               FROM foods
               WHERE ${whereClauses}
               ORDER BY scans_n DESC
               LIMIT ?`;

  try {
    const rows = await db.getAllAsync<SqliteFoodRow>(sql, [
      ...normTokens.map((t) => `%${escapeSqlLike(t)}%`),
      safeLimit,
    ]);
    return rows.map(mapRowToFoodItem).filter((item): item is FoodItem => item !== null);
  } catch {
    return [];
  }
}

export async function lookupLocalSqliteBarcode(barcode: string): Promise<FoodItem | null> {
  const clean = barcode.replace(/\D/g, "");
  if (clean.length < 4) return null;

  const db = await getNativeDb(false);
  if (!db) return null;

  // Match both 12-digit UPC-A and 0-prefixed 13-digit EAN-13 variants stored in Open Food Facts.
  const candidates = new Set<string>([clean]);
  if (clean.length === 12) candidates.add(`0${clean}`);
  if (clean.length === 13 && clean.startsWith("0")) candidates.add(clean.slice(1));
  const codeList = Array.from(candidates);
  const placeholders = codeList.map(() => "?").join(", ");

  try {
    const row = await db.getFirstAsync<SqliteFoodRow>(
      `SELECT code, name, brand, kcal, protein, fat, carbs, serving_grams, serving_label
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
  const db = await getNativeDb(forceReload);
  if (!db) {
    return { available: false, productCount: 0, updatedAt: null };
  }
  try {
    const countRow = await db.getFirstAsync<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM foods");
    const metaRow = await db.getFirstAsync<{ value: string }>("SELECT value FROM meta WHERE key = 'updated_at'");
    return {
      available: true,
      productCount: typeof countRow?.cnt === "number" ? countRow.cnt : 0,
      updatedAt: typeof metaRow?.value === "string" && metaRow.value.trim() ? metaRow.value.trim() : null,
    };
  } catch {
    return { available: false, productCount: 0, updatedAt: null };
  }
}
