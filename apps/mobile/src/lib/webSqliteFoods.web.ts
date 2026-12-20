import Constants from "expo-constants";
import {
  normalizePolish,
  roundKcal,
  roundMacro,
  splitOffSearchTokens,
  type FoodItem,
  type ServingOption,
} from "@diana/contracts";

type SqlJsStatement = {
  bind: (params: (string | number | null)[]) => boolean;
  step: () => boolean;
  getAsObject: () => Record<string, unknown>;
  free: () => boolean;
};

type SqlJsDatabase = {
  prepare: (sql: string) => SqlJsStatement;
  close: () => void;
};

type SqlJsStatic = {
  Database: new (data: Uint8Array) => SqlJsDatabase;
};

type InitSqlJsFn = (config: { locateFile: (file: string) => string }) => Promise<SqlJsStatic>;

type GlobalWithSqlJs = typeof globalThis & {
  initSqlJs?: InitSqlJsFn;
  document?: Document;
  DecompressionStream?: new (format: string) => TransformStream<Uint8Array, Uint8Array>;
};

let dbPromise: Promise<SqlJsDatabase | null> | null = null;
let scriptLoadPromise: Promise<InitSqlJsFn | null> | null = null;

function resolveBasePrefix(): string {
  const configured = (Constants.expoConfig?.experiments as { baseUrl?: string } | undefined)?.baseUrl ?? "";
  return configured.replace(/\/+$/, "");
}

function assetUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, "");
  const prefix = resolveBasePrefix();
  return prefix ? `${prefix}/${clean}` : `/${clean}`;
}

function loadSqlJsScript(): Promise<InitSqlJsFn | null> {
  const g = globalThis as GlobalWithSqlJs;
  if (typeof g.initSqlJs === "function") {
    return Promise.resolve(g.initSqlJs);
  }
  if (scriptLoadPromise) return scriptLoadPromise;
  const doc = g.document;
  if (!doc) return Promise.resolve(null);

  scriptLoadPromise = new Promise((resolve) => {
    const script = doc.createElement("script");
    script.src = assetUrl("wasm/sql-wasm.js");
    script.async = true;
    script.onload = () => {
      resolve(typeof g.initSqlJs === "function" ? g.initSqlJs : null);
    };
    script.onerror = () => {
      resolve(null);
    };
    doc.head.appendChild(script);
  });
  return scriptLoadPromise;
}

async function maybeGunzip(bytes: Uint8Array): Promise<Uint8Array> {
  // Check gzip magic bytes (0x1f 0x8b); if already plain SQLite ("SQLite format 3"), return directly.
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return bytes;
  }
  const DecompCtor = (globalThis as GlobalWithSqlJs).DecompressionStream;
  if (!DecompCtor) {
    throw new Error("DecompressionStream unavailable");
  }
  const stream = new Blob([bytes.buffer as ArrayBuffer]).stream().pipeThrough(new DecompCtor("gzip"));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function initWebDb(): Promise<SqlJsDatabase | null> {
  try {
    const initSqlJs = await loadSqlJsScript();
    if (!initSqlJs) return null;

    const [SQL, dbRes] = await Promise.all([
      initSqlJs({ locateFile: (file) => assetUrl(`wasm/${file}`) }),
      fetch(assetUrl("data/foods-pl.sqlite.gz")),
    ]);
    if (!dbRes.ok) return null;

    const rawBytes = new Uint8Array(await dbRes.arrayBuffer());
    const sqliteBytes = await maybeGunzip(rawBytes);
    return new SQL.Database(sqliteBytes);
  } catch {
    return null;
  }
}

function getWebDb(): Promise<SqlJsDatabase | null> {
  if (!dbPromise) {
    dbPromise = initWebDb();
  }
  return dbPromise;
}

function mapRowToFoodItem(row: Record<string, unknown>): FoodItem | null {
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

export function preloadWebSqliteFoods(): void {
  void getWebDb();
}

export async function searchWebSqliteFoods(query: string, limit = 20): Promise<FoodItem[]> {
  const normTokens = splitOffSearchTokens(query)
    .map((t) => normalizePolish(t).replace(/[%_]/g, ""))
    .filter((t) => t.length > 0);
  if (normTokens.length === 0) return [];

  const db = await getWebDb();
  if (!db) return [];

  const safeLimit = Math.max(1, Math.min(50, limit));
  const whereClauses = normTokens.map(() => "search_text LIKE ?").join(" AND ");
  const sql = `SELECT code, name, brand, kcal, protein, fat, carbs, serving_grams, serving_label
               FROM foods
               WHERE ${whereClauses}
               ORDER BY scans_n DESC
               LIMIT ?`;

  const stmt = db.prepare(sql);
  try {
    stmt.bind([...normTokens.map((t) => `%${t}%`), safeLimit]);
    const out: FoodItem[] = [];
    while (stmt.step()) {
      const item = mapRowToFoodItem(stmt.getAsObject());
      if (item) out.push(item);
    }
    return out;
  } catch {
    return [];
  } finally {
    stmt.free();
  }
}

export async function lookupWebSqliteBarcode(barcode: string): Promise<FoodItem | null> {
  const clean = barcode.replace(/\D/g, "");
  if (clean.length < 4) return null;

  const db = await getWebDb();
  if (!db) return null;

  const stmt = db.prepare(
    `SELECT code, name, brand, kcal, protein, fat, carbs, serving_grams, serving_label
     FROM foods
     WHERE code = ?
     LIMIT 1`,
  );
  try {
    stmt.bind([clean]);
    if (!stmt.step()) return null;
    return mapRowToFoodItem(stmt.getAsObject());
  } catch {
    return null;
  } finally {
    stmt.free();
  }
}
