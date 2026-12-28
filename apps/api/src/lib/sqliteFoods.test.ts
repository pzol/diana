import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeSqliteCaches, getSqliteStats, lookupSqliteBarcode, searchSqliteFoods } from "./sqliteFoods";

describe("SQLite FTS5 Polish food search", () => {
  let tmpDir: string;
  let dbPath: string;

  beforeAll(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "diana-off-test-"));
    dbPath = path.join(tmpDir, "openfoodfacts-pl.sqlite");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE foods (
        rowid INTEGER PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        brand TEXT,
        category TEXT,
        name_norm TEXT NOT NULL,
        brand_norm TEXT NOT NULL,
        kcal_100g REAL NOT NULL,
        protein_100g REAL NOT NULL,
        fat_100g REAL NOT NULL,
        carbs_100g REAL NOT NULL,
        serving_grams REAL,
        serving_label TEXT,
        scans_n INTEGER NOT NULL DEFAULT 0,
        completeness REAL NOT NULL DEFAULT 0
      );
      CREATE VIRTUAL TABLE foods_fts USING fts5(
        name_norm, brand_norm, code, content='foods', content_rowid='rowid', tokenize='unicode61'
      );
      INSERT INTO foods (
        code, name, brand, category, name_norm, brand_norm,
        kcal_100g, protein_100g, fat_100g, carbs_100g, serving_grams, serving_label, scans_n
      ) VALUES
        ('5900512320105', 'Skyr naturalny', 'Piątnica', 'Nabiał', 'skyr naturalny', 'piatnica', 64, 12, 0, 4.1, 150, 'porcja (150 g)', 1200),
        ('5900512320999', 'Twaróg półtłusty klinek', 'Mlekovita', 'Nabiał', 'twarog poltlusty klinek', 'mlekovita', 133, 18.7, 4.7, 3.7, 250, 'porcja (250 g)', 450);
      INSERT INTO foods_fts(foods_fts) VALUES('rebuild');
      INSERT INTO meta(key, value) VALUES
        ('product_count', '2'),
        ('country_filter', 'en:poland'),
        ('imported_at', '2026-12-20T12:00:00Z');
    `);
    db.close();
  });

  afterAll(() => {
    closeSqliteCaches();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("reads metadata stats from SQLite", () => {
    const stats = getSqliteStats(dbPath);
    expect(stats.available).toBe(true);
    expect(stats.productCount).toBe(2);
    expect(stats.countryFilter).toBe("en:poland");
  });

  it("matches Polish diacritics insensitively via FTS5 on legacy schema without extended columns", () => {
    const res = searchSqliteFoods("twarog mlekovita", 10, dbPath);
    expect(res.available).toBe(true);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.name).toBe("Twaróg półtłusty klinek");
    expect(res.items[0]?.per100g.kcal).toBe(133);
    expect(res.items[0]?.per100g.fiber).toBeUndefined();
    expect(res.items[0]?.per100g.sugars).toBeUndefined();
    expect(res.items[0]?.per100g.saturatedFat).toBeUndefined();
    expect(res.items[0]?.per100g.salt).toBeUndefined();
    expect(res.items[0]?.per100g.alcohol).toBeUndefined();
    expect(res.items[0]?.novaGroup).toBeUndefined();
    expect(res.items[0]?.allergens).toBeUndefined();
    expect(res.items[0]?.traces).toBeUndefined();
    expect(res.items[0]?.dietaryTags).toBeUndefined();
    expect(res.items[0]?.ingredientMetadataSource).toBeUndefined();
  });

  it("resolves exact Polish EAN barcode from SQLite on legacy schema", () => {
    const res = lookupSqliteBarcode("5900512320105", dbPath);
    expect(res.available).toBe(true);
    expect(res.item?.name).toBe("Skyr naturalny");
    expect(res.item?.brand).toBe("Piątnica");
    expect(res.item?.defaultServingId).toBe("porcja");
    expect(res.item?.per100g.fiber).toBeUndefined();
    expect(res.item?.per100g.salt).toBeUndefined();
    expect(res.item?.novaGroup).toBeUndefined();
    expect(res.item?.allergens).toBeUndefined();
    expect(res.item?.traces).toBeUndefined();
    expect(res.item?.dietaryTags).toBeUndefined();
    expect(res.item?.ingredientMetadataSource).toBeUndefined();
  });

  it("matches equivalent 12-digit UPC-A and 0-prefixed 13-digit EAN-13 barcodes", () => {
    const upcDir = mkdtempSync(path.join(os.tmpdir(), "diana-off-upc-test-"));
    const upcDbPath = path.join(upcDir, "openfoodfacts-pl.sqlite");
    const db = new DatabaseSync(upcDbPath);
    db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE foods (
        rowid INTEGER PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        brand TEXT,
        category TEXT,
        name_norm TEXT NOT NULL,
        brand_norm TEXT NOT NULL,
        kcal_100g REAL NOT NULL,
        protein_100g REAL NOT NULL,
        fat_100g REAL NOT NULL,
        carbs_100g REAL NOT NULL,
        serving_grams REAL,
        serving_label TEXT,
        scans_n INTEGER NOT NULL DEFAULT 0,
        completeness REAL NOT NULL DEFAULT 0
      );
      CREATE VIRTUAL TABLE foods_fts USING fts5(
        name_norm, brand_norm, code, content='foods', content_rowid='rowid', tokenize='unicode61'
      );
      INSERT INTO foods (
        code, name, brand, category, name_norm, brand_norm,
        kcal_100g, protein_100g, fat_100g, carbs_100g, serving_grams, serving_label, scans_n
      ) VALUES
        ('012345678905', 'Masło orzechowe UPC', 'Sante', 'Smarowidła', 'maslo orzechowe upc', 'sante', 590, 26, 48, 12, 20, 'porcja (20 g)', 100),
        ('0098765432109', 'Batony owsiane EAN', 'Bakalland', 'Przekąski', 'batony owsiane ean', 'bakalland', 420, 8, 15, 62, 40, 'porcja (40 g)', 80);
      INSERT INTO foods_fts(foods_fts) VALUES('rebuild');
    `);
    db.close();

    try {
      const viaEan13 = lookupSqliteBarcode("0012345678905", upcDbPath);
      expect(viaEan13.available).toBe(true);
      expect(viaEan13.item?.name).toBe("Masło orzechowe UPC");
      expect(viaEan13.item?.barcode).toBe("012345678905");

      const viaUpcA = lookupSqliteBarcode("098765432109", upcDbPath);
      expect(viaUpcA.available).toBe(true);
      expect(viaUpcA.item?.name).toBe("Batony owsiane EAN");
      expect(viaUpcA.item?.barcode).toBe("0098765432109");
    } finally {
      closeSqliteCaches();
      rmSync(upcDir, { recursive: true, force: true });
    }
  });

  it("reads optional extended nutrient columns when present in SQLite schema", () => {
    const extDir = mkdtempSync(path.join(os.tmpdir(), "diana-off-ext-test-"));
    const extDbPath = path.join(extDir, "openfoodfacts-pl.sqlite");
    const db = new DatabaseSync(extDbPath);
    db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE foods (
        rowid INTEGER PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        brand TEXT,
        category TEXT,
        name_norm TEXT NOT NULL,
        brand_norm TEXT NOT NULL,
        kcal_100g REAL NOT NULL,
        protein_100g REAL NOT NULL,
        fat_100g REAL NOT NULL,
        carbs_100g REAL NOT NULL,
        fiber_100g REAL,
        sugars_100g REAL,
        saturated_fat_100g REAL,
        salt_100g REAL,
        alcohol_100g REAL,
        serving_grams REAL,
        serving_label TEXT,
        scans_n INTEGER NOT NULL DEFAULT 0,
        completeness REAL NOT NULL DEFAULT 0
      );
      CREATE VIRTUAL TABLE foods_fts USING fts5(
        name_norm, brand_norm, code, content='foods', content_rowid='rowid', tokenize='unicode61'
      );
      INSERT INTO foods (
        code, name, brand, category, name_norm, brand_norm,
        kcal_100g, protein_100g, fat_100g, carbs_100g,
        fiber_100g, sugars_100g, saturated_fat_100g, salt_100g, alcohol_100g,
        serving_grams, serving_label, scans_n
      ) VALUES
        ('5901111111111', 'Płatki owsiane górskie', 'Melvit', 'Zboża', 'platki owsiane gorskie', 'melvit', 366, 11.9, 7.2, 62.4, 10.6, 1.0, 1.2, 0.01, NULL, 50, 'porcja (50 g)', 500),
        ('5902222222222', 'Produkt częściowy', 'Test', 'Inne', 'produkt czesciowy', 'test', 150, 10, 5, 16, NULL, 3.2, -1, NULL, -2, NULL, NULL, 10),
        ('5903333333333', 'Piwo jasne pełne', 'Żywiec', 'Piwa', 'piwo jasne pelne', 'zywiec', 45, 0.5, 0, 3.6, 0, 0.2, 0, 0.01, 4.42, 500, 'porcja (500 g)', 900);
      INSERT INTO foods_fts(foods_fts) VALUES('rebuild');
    `);
    db.close();

    try {
      const searchRes = searchSqliteFoods("platki owsiane", 10, extDbPath);
      expect(searchRes.available).toBe(true);
      expect(searchRes.items).toHaveLength(1);
      expect(searchRes.items[0]?.per100g).toEqual({
        kcal: 366,
        protein: 11.9,
        fat: 7.2,
        carbs: 62.4,
        fiber: 10.6,
        sugars: 1,
        saturatedFat: 1.2,
        salt: 0.01,
      });

      const barcodeRes = lookupSqliteBarcode("5902222222222", extDbPath);
      expect(barcodeRes.available).toBe(true);
      expect(barcodeRes.item?.per100g).toEqual({
        kcal: 150,
        protein: 10,
        fat: 5,
        carbs: 16,
        sugars: 3.2,
      });

      const beerRes = lookupSqliteBarcode("5903333333333", extDbPath);
      expect(beerRes.available).toBe(true);
      expect(beerRes.item?.per100g).toEqual({
        kcal: 45,
        protein: 0.5,
        fat: 0,
        carbs: 3.6,
        fiber: 0,
        sugars: 0.2,
        saturatedFat: 0,
        salt: 0.01,
        alcohol: 4.4,
      });
    } finally {
      closeSqliteCaches();
      rmSync(extDir, { recursive: true, force: true });
    }
  });

  it("reads optional health metadata columns when present in SQLite schema and leaves unpopulated rows unset", () => {
    const healthDir = mkdtempSync(path.join(os.tmpdir(), "diana-off-health-test-"));
    const healthDbPath = path.join(healthDir, "openfoodfacts-pl.sqlite");
    const db = new DatabaseSync(healthDbPath);
    db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE foods (
        rowid INTEGER PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        brand TEXT,
        category TEXT,
        name_norm TEXT NOT NULL,
        brand_norm TEXT NOT NULL,
        kcal_100g REAL NOT NULL,
        protein_100g REAL NOT NULL,
        fat_100g REAL NOT NULL,
        carbs_100g REAL NOT NULL,
        nova_group INTEGER,
        allergens_tags TEXT,
        traces_tags TEXT,
        ingredients_text_pl TEXT,
        ingredients_text TEXT,
        serving_grams REAL,
        serving_label TEXT,
        scans_n INTEGER NOT NULL DEFAULT 0,
        completeness REAL NOT NULL DEFAULT 0
      );
      CREATE VIRTUAL TABLE foods_fts USING fts5(
        name_norm, brand_norm, code, content='foods', content_rowid='rowid', tokenize='unicode61'
      );
      INSERT INTO foods (
        code, name, brand, category, name_norm, brand_norm,
        kcal_100g, protein_100g, fat_100g, carbs_100g,
        nova_group, allergens_tags, traces_tags, ingredients_text_pl, ingredients_text,
        serving_grams, serving_label, scans_n
      ) VALUES
        (
          '5904444444441', 'Sos pomidorowy z czosnkiem', 'Pudliszki', 'Sosy',
          'sos pomidorowy z czosnkiem', 'pudliszki',
          80, 2, 1.5, 13,
          4, 'en:gluten,en:milk', '["en:nuts"]', 'Pomidory, mąka pszenna, mleko, czosnek', NULL,
          120, 'porcja (120 g)', 300
        ),
        (
          '5904444444442', 'Baton sojowy', 'Sante', 'Przekąski',
          'baton sojowy', 'sante',
          410, 20, 14, 48,
          3, '["en:soybeans"]', 'en:sesame-seeds', NULL, NULL,
          45, 'porcja (45 g)', 120
        ),
        (
          '5904444444443', 'Chleb pszenny bez metadanych', 'Piekarnia', 'Pieczywo',
          'chleb pszenny bez metadanych', 'piekarnia',
          250, 8, 1.5, 50,
          NULL, NULL, NULL, NULL, NULL,
          35, 'kromka (35 g)', 50
        );
      INSERT INTO foods_fts(foods_fts) VALUES('rebuild');
    `);
    db.close();

    try {
      const searchRes = searchSqliteFoods("sos pomidorowy", 10, healthDbPath);
      expect(searchRes.available).toBe(true);
      expect(searchRes.items).toHaveLength(1);
      expect(searchRes.items[0]?.novaGroup).toBe(4);
      expect(searchRes.items[0]?.allergens).toEqual(["gluten", "dairy", "lactose"]);
      expect(searchRes.items[0]?.traces).toEqual(["tree-nuts"]);
      expect(searchRes.items[0]?.dietaryTags).toEqual(
        expect.arrayContaining(["fodmap-onion-garlic", "fodmap-wheat", "fodmap-lactose"]),
      );
      expect(searchRes.items[0]?.ingredientMetadataSource).toBe("off-tags");

      const tagsOnlyRes = lookupSqliteBarcode("5904444444442", healthDbPath);
      expect(tagsOnlyRes.available).toBe(true);
      expect(tagsOnlyRes.item?.novaGroup).toBe(3);
      expect(tagsOnlyRes.item?.allergens).toEqual(["soy"]);
      expect(tagsOnlyRes.item?.traces).toEqual(["sesame"]);
      expect(tagsOnlyRes.item?.ingredientMetadataSource).toBe("off-tags");

      const unpopulatedRes = lookupSqliteBarcode("5904444444443", healthDbPath);
      expect(unpopulatedRes.available).toBe(true);
      expect(unpopulatedRes.item?.name).toBe("Chleb pszenny bez metadanych");
      expect(unpopulatedRes.item?.novaGroup).toBeUndefined();
      expect(unpopulatedRes.item?.allergens).toBeUndefined();
      expect(unpopulatedRes.item?.traces).toBeUndefined();
      expect(unpopulatedRes.item?.dietaryTags).toBeUndefined();
      expect(unpopulatedRes.item?.ingredientMetadataSource).toBeUndefined();
    } finally {
      closeSqliteCaches();
      rmSync(healthDir, { recursive: true, force: true });
    }
  });
});
