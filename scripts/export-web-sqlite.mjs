#!/usr/bin/env node
/**
 * Builds the slim Polish food SQLite database (`apps/mobile/assets/data/foods-pl.db`)
 * bundled natively inside the Android/iOS APK via `expo-sqlite` for instant offline search & barcode lookup.
 */
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(import.meta.dirname, "..");
const srcPath = path.join(root, "apps", "api", "data", "openfoodfacts-pl.sqlite");
const outDir = path.join(root, "apps", "mobile", "assets", "data");
const outDb = path.join(outDir, "foods-pl.db");

if (!existsSync(srcPath)) {
  console.error(`Source SQLite DB not found at ${srcPath}. Run apps/api/scripts/import-off-sqlite.py first.`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
if (existsSync(outDb)) rmSync(outDb);

const src = new DatabaseSync(srcPath, { readOnly: true });
const dst = new DatabaseSync(outDb);

let importedAt = new Date().toISOString();
try {
  const metaRow = src.prepare("SELECT value FROM meta WHERE key = 'imported_at'").get();
  if (metaRow && typeof metaRow.value === "string" && metaRow.value.trim()) {
    importedAt = metaRow.value.trim();
  }
} catch {
  // Source DB may not have meta table; use export timestamp.
}

dst.exec(`
  PRAGMA page_size = 4096;
  PRAGMA journal_mode = OFF;
  PRAGMA synchronous = OFF;
  CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE foods (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    brand TEXT,
    search_text TEXT NOT NULL,
    kcal REAL NOT NULL,
    protein REAL NOT NULL,
    fat REAL NOT NULL,
    carbs REAL NOT NULL,
    serving_grams REAL,
    serving_label TEXT,
    scans_n INTEGER NOT NULL DEFAULT 0
  );
`);

const rows = src
  .prepare(
    `SELECT code, name, brand, trim(COALESCE(name_norm, '') || ' ' || COALESCE(brand_norm, '')) AS search_text,
            kcal_100g, protein_100g, fat_100g, carbs_100g, serving_grams, serving_label, scans_n
     FROM foods
     ORDER BY scans_n DESC`,
  )
  .all();

const insert = dst.prepare(
  `INSERT INTO foods (code, name, brand, search_text, kcal, protein, fat, carbs, serving_grams, serving_label, scans_n)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

dst.exec("BEGIN");
for (const r of rows) {
  insert.run(
    r.code,
    r.name,
    r.brand,
    r.search_text,
    r.kcal_100g,
    r.protein_100g,
    r.fat_100g,
    r.carbs_100g,
    r.serving_grams,
    r.serving_label,
    r.scans_n,
  );
}
const insertMeta = dst.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
insertMeta.run("updated_at", importedAt);
insertMeta.run("product_count", String(rows.length));
dst.exec("COMMIT");
dst.exec("CREATE INDEX idx_foods_scans ON foods(scans_n DESC); VACUUM;");

src.close();
dst.close();

console.log(
  `Exported ${rows.length} Polish foods (updated ${importedAt}) -> ${path.relative(root, outDb)} ` +
    `(${(statSync(outDb).size / 1e6).toFixed(2)} MB)`,
);
