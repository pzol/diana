import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { normalizePolish, roundKcal, roundMacro, type FoodItem, type ServingOption } from "@diana/contracts";

type SqliteFoodRow = {
  code: string;
  name: string;
  brand: string | null;
  category: string | null;
  kcal_100g: number;
  protein_100g: number;
  fat_100g: number;
  carbs_100g: number;
  serving_grams: number | null;
  serving_label: string | null;
};

export type SqliteFoodStats = {
  available: boolean;
  path: string;
  productCount: number;
  importedAt: string | null;
  countryFilter: string | null;
};

type CachedDb = {
  db: DatabaseSync;
  metaStmt: StatementSync;
  searchStmt: StatementSync;
  barcodeStmt: StatementSync;
};

const openDbs = new Map<string, CachedDb>();

const SEARCH_SQL = `
  SELECT
    f.code,
    f.name,
    f.brand,
    f.category,
    f.kcal_100g,
    f.protein_100g,
    f.fat_100g,
    f.carbs_100g,
    f.serving_grams,
    f.serving_label
  FROM foods_fts
  JOIN foods f ON f.rowid = foods_fts.rowid
  WHERE foods_fts MATCH ?
  ORDER BY (bm25(foods_fts, 4.0, 2.0, 1.0) - (CASE WHEN f.scans_n > 0 THEN 0.5 ELSE 0 END)) ASC, f.scans_n DESC
  LIMIT ?
`;

const BARCODE_SQL = `
  SELECT
    code,
    name,
    brand,
    category,
    kcal_100g,
    protein_100g,
    fat_100g,
    carbs_100g,
    serving_grams,
    serving_label
  FROM foods
  WHERE code = ?
  LIMIT 1
`;

function resolveSqlitePath(explicitPath?: string): string {
  if (explicitPath) return explicitPath;
  const envPath = process.env.DIANA_OFF_SQLITE_PATH?.trim();
  if (envPath) return envPath;

  const candidates = [
    path.join(process.cwd(), "data", "openfoodfacts-pl.sqlite"),
    path.join(process.cwd(), "apps", "api", "data", "openfoodfacts-pl.sqlite"),
  ];
  for (const candidate of candidates) {
    if (existsSync(/* turbopackIgnore: true */ candidate)) return candidate;
  }
  return candidates[0] ?? path.join(process.cwd(), "data", "openfoodfacts-pl.sqlite");
}

function getDb(dbPath: string): CachedDb | null {
  const cached = openDbs.get(dbPath);
  if (cached) return cached;
  if (!existsSync(/* turbopackIgnore: true */ dbPath)) return null;
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const entry: CachedDb = {
      db,
      metaStmt: db.prepare("SELECT key, value FROM meta"),
      searchStmt: db.prepare(SEARCH_SQL),
      barcodeStmt: db.prepare(BARCODE_SQL),
    };
    openDbs.set(dbPath, entry);
    return entry;
  } catch {
    return null;
  }
}

export function closeSqliteCaches(): void {
  for (const entry of openDbs.values()) {
    try {
      entry.db.close();
    } catch {
      // Ignore close errors.
    }
  }
  openDbs.clear();
}

function rowToFoodItem(row: SqliteFoodRow): FoodItem {
  const servings: ServingOption[] = [{ id: "g", label: "g", grams: 1 }];
  if (row.serving_grams && row.serving_grams >= 5 && row.serving_grams <= 1500) {
    const rounded = Math.round(row.serving_grams);
    servings.push({
      id: "porcja",
      label: row.serving_label || `porcja (${rounded} g)`,
      grams: rounded,
    });
  }

  return {
    id: `off-${row.code}`,
    name: row.name,
    ...(row.brand ? { brand: row.brand } : {}),
    ...(row.category ? { category: row.category } : {}),
    barcode: row.code,
    source: "openfoodfacts-pl",
    per100g: {
      kcal: roundKcal(row.kcal_100g),
      protein: roundMacro(row.protein_100g),
      fat: roundMacro(row.fat_100g),
      carbs: roundMacro(row.carbs_100g),
    },
    servings,
    defaultServingId: servings.length > 1 ? "porcja" : "g",
    defaultAmount: servings.length > 1 ? 1 : 100,
  };
}

function buildFtsMatchQuery(rawQuery: string): string | null {
  const normalized = normalizePolish(rawQuery);
  const tokens = normalized
    .split(" ")
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return null;
  return tokens.map((token) => `"${token}"*`).join(" AND ");
}

export function getSqliteStats(explicitPath?: string): SqliteFoodStats {
  const dbPath = resolveSqlitePath(explicitPath);
  const entry = getDb(dbPath);
  if (!entry) {
    return { available: false, path: dbPath, productCount: 0, importedAt: null, countryFilter: null };
  }
  try {
    const rows = entry.metaStmt.all() as Array<{ key: string; value: string }>;
    const meta = new Map(rows.map((r) => [r.key, r.value]));
    return {
      available: true,
      path: dbPath,
      productCount: Number(meta.get("product_count") ?? 0),
      importedAt: meta.get("imported_at") ?? null,
      countryFilter: meta.get("country_filter") ?? null,
    };
  } catch {
    return { available: false, path: dbPath, productCount: 0, importedAt: null, countryFilter: null };
  }
}

export function searchSqliteFoods(
  query: string,
  limit = 25,
  explicitPath?: string,
): { items: FoodItem[]; available: boolean } {
  const dbPath = resolveSqlitePath(explicitPath);
  const entry = getDb(dbPath);
  if (!entry) return { items: [], available: false };

  const ftsQuery = buildFtsMatchQuery(query);
  if (!ftsQuery) return { items: [], available: true };

  try {
    const rows = entry.searchStmt.all(ftsQuery, Math.max(1, Math.min(50, limit))) as SqliteFoodRow[];
    return { items: rows.map(rowToFoodItem), available: true };
  } catch {
    return { items: [], available: false };
  }
}

export function lookupSqliteBarcode(
  barcode: string,
  explicitPath?: string,
): { item: FoodItem | null; available: boolean } {
  const dbPath = resolveSqlitePath(explicitPath);
  const entry = getDb(dbPath);
  if (!entry) return { item: null, available: false };

  const clean = barcode.replace(/\D/g, "");
  if (clean.length < 4) return { item: null, available: true };

  // Match both 12-digit UPC-A and 0-prefixed 13-digit EAN-13 variants stored in Open Food Facts.
  const candidates = [clean];
  if (clean.length === 12) {
    candidates.push(`0${clean}`);
  } else if (clean.length === 13 && clean.startsWith("0")) {
    candidates.push(clean.slice(1));
  }

  try {
    for (const candidate of candidates) {
      const row = entry.barcodeStmt.get(candidate) as SqliteFoodRow | undefined;
      if (row) return { item: rowToFoodItem(row), available: true };
    }
    return { item: null, available: true };
  } catch {
    return { item: null, available: false };
  }
}
