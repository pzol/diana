import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import {
  classifyOffHealthMetadata,
  getBarcodeLookupCandidates,
  normalizePolish,
  pickFoodHealthMetadata,
  roundKcal,
  roundMacro,
  roundSalt,
  type FoodItem,
  type ServingOption,
} from "@diana/contracts";

type SqliteFoodRow = {
  code: string;
  name: string;
  brand: string | null;
  category: string | null;
  kcal_100g: number;
  protein_100g: number;
  fat_100g: number;
  carbs_100g: number;
  fiber_100g: number | null;
  sugars_100g: number | null;
  saturated_fat_100g: number | null;
  salt_100g: number | null;
  alcohol_100g: number | null;
  nova_group: number | string | null;
  allergens_tags: string | null;
  traces_tags: string | null;
  ingredients_text_pl: string | null;
  ingredients_text: string | null;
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

function buildExtendedColumnsSql(columns: ReadonlySet<string>, prefix = ""): string {
  const cols = [
    "fiber_100g",
    "sugars_100g",
    "saturated_fat_100g",
    "salt_100g",
    "alcohol_100g",
    "nova_group",
    "allergens_tags",
    "traces_tags",
    "ingredients_text_pl",
    "ingredients_text",
  ] as const;
  return cols.map((col) => (columns.has(col) ? `${prefix}${col}` : `NULL AS ${col}`)).join(",\n    ");
}

function buildSearchSql(columns: ReadonlySet<string>): string {
  return `
  SELECT
    f.code,
    f.name,
    f.brand,
    f.category,
    f.kcal_100g,
    f.protein_100g,
    f.fat_100g,
    f.carbs_100g,
    ${buildExtendedColumnsSql(columns, "f.")},
    f.serving_grams,
    f.serving_label
  FROM foods_fts
  JOIN foods f ON f.rowid = foods_fts.rowid
  WHERE foods_fts MATCH ?
  ORDER BY (bm25(foods_fts, 4.0, 2.0, 1.0) - (CASE WHEN f.scans_n > 0 THEN 0.5 ELSE 0 END)) ASC, f.scans_n DESC
  LIMIT ?
`;
}

function buildBarcodeSql(columns: ReadonlySet<string>): string {
  return `
  SELECT
    code,
    name,
    brand,
    category,
    kcal_100g,
    protein_100g,
    fat_100g,
    carbs_100g,
    ${buildExtendedColumnsSql(columns)},
    serving_grams,
    serving_label
  FROM foods
  WHERE code = ?
  LIMIT 1
`;
}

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
    const tableInfo = db.prepare("PRAGMA table_info(foods)").all() as Array<{ name: string }>;
    const columns = new Set(tableInfo.map((col) => col.name));
    const entry: CachedDb = {
      db,
      metaStmt: db.prepare("SELECT key, value FROM meta"),
      searchStmt: db.prepare(buildSearchSql(columns)),
      barcodeStmt: db.prepare(buildBarcodeSql(columns)),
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

function optionalNutrient(value: number | null | undefined, roundFn: (v: number) => number): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? roundFn(value) : undefined;
}

function parseOptionalTagColumn(raw: string | null | undefined): string | string[] | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === "string");
      }
    } catch {
      // Fall through to comma-separated string parsing in classifyOffHealthMetadata.
    }
  }
  return trimmed;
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

  const fiber = optionalNutrient(row.fiber_100g, roundMacro);
  const sugars = optionalNutrient(row.sugars_100g, roundMacro);
  const saturatedFat = optionalNutrient(row.saturated_fat_100g, roundMacro);
  const salt = optionalNutrient(row.salt_100g, roundSalt);
  const alcohol = optionalNutrient(row.alcohol_100g, roundMacro);

  const ingredientsText =
    typeof row.ingredients_text_pl === "string" && row.ingredients_text_pl.trim().length > 0
      ? row.ingredients_text_pl
      : typeof row.ingredients_text === "string" && row.ingredients_text.trim().length > 0
        ? row.ingredients_text
        : undefined;
  const allergensTags = parseOptionalTagColumn(row.allergens_tags);
  const tracesTags = parseOptionalTagColumn(row.traces_tags);
  const hasNovaGroup =
    typeof row.nova_group === "number"
      ? Number.isFinite(row.nova_group)
      : typeof row.nova_group === "string" && row.nova_group.trim().length > 0;
  const hasHealthColumns =
    hasNovaGroup || allergensTags !== undefined || tracesTags !== undefined || ingredientsText !== undefined;

  const healthMeta = hasHealthColumns
    ? classifyOffHealthMetadata({
        novaGroup: row.nova_group,
        allergensTags,
        tracesTags,
        ingredientsText,
        name: row.name,
        ...(row.category ? { category: row.category } : {}),
      })
    : undefined;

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
      ...(fiber !== undefined ? { fiber } : {}),
      ...(sugars !== undefined ? { sugars } : {}),
      ...(saturatedFat !== undefined ? { saturatedFat } : {}),
      ...(salt !== undefined ? { salt } : {}),
      ...(alcohol !== undefined ? { alcohol } : {}),
    },
    ...pickFoodHealthMetadata(healthMeta),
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

  const candidates = getBarcodeLookupCandidates(barcode);
  if (candidates.length === 0) return { item: null, available: true };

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
