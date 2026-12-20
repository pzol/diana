#!/usr/bin/env node
/**
 * Builds the slim gzipped Polish food SQLite database (`apps/mobile/public/data/foods-pl.sqlite.gz`)
 * for in-browser SQLite-WASM (`sql.js`) offline search on GitHub Pages / PWA.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";

const root = path.resolve(import.meta.dirname, "..");
const srcPath = path.join(root, "apps", "api", "data", "openfoodfacts-pl.sqlite");
const outDir = path.join(root, "apps", "mobile", "public", "data");
const tmpSqlite = path.join(outDir, "foods-pl.sqlite.tmp");
const outGz = path.join(outDir, "foods-pl.sqlite.gz");

if (!existsSync(srcPath)) {
  console.error(`Source SQLite DB not found at ${srcPath}. Run apps/api/scripts/import-off-sqlite.py first.`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
if (existsSync(tmpSqlite)) rmSync(tmpSqlite);

const src = new DatabaseSync(srcPath, { readOnly: true });
const dst = new DatabaseSync(tmpSqlite);

dst.exec(`
  PRAGMA page_size = 4096;
  PRAGMA journal_mode = OFF;
  PRAGMA synchronous = OFF;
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
    `SELECT code, name, brand, trim(name_norm || ' ' || brand_norm) AS search_text,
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
dst.exec("COMMIT");
dst.exec("CREATE INDEX idx_foods_scans ON foods(scans_n DESC); VACUUM;");

src.close();
dst.close();

const rawBytes = readFileSync(tmpSqlite);
const gzBytes = gzipSync(rawBytes, { level: 9 });
writeFileSync(outGz, gzBytes);
rmSync(tmpSqlite);

console.log(
  `Exported ${rows.length} Polish foods -> ${path.relative(root, outGz)} ` +
    `(raw ${(rawBytes.length / 1e6).toFixed(2)} MB, gzip ${(statSync(outGz).size / 1e6).toFixed(2)} MB)`,
);
