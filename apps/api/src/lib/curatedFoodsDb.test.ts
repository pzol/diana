import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  archiveCuratedFood,
  clearCuratedFoodsCacheForTests,
  deleteCuratedFood,
  ensureCuratedFoodsSchema,
  getCuratedFoodsCatalog,
  listCuratedFoods,
  loadActiveCuratedFoodsCached,
  lookupCuratedFoodBarcode,
  searchCuratedFoods,
  upsertCuratedFood,
} from "./curatedFoodsDb";
import { createSyncDbClient } from "./syncDb";

describe("curatedFoodsDb", () => {
  let client: Client;

  beforeEach(() => {
    clearCuratedFoodsCacheForTests();
    client = createSyncDbClient(":memory:");
  });

  afterEach(() => {
    client.close();
  });

  it("initializes schema idempotently and supports upsert, list, archive, re-upsert, and delete", async () => {
    await ensureCuratedFoodsSchema(client);
    await ensureCuratedFoodsSchema(client);

    const created = await upsertCuratedFood(
      client,
      {
        id: "diana-mandarynka",
        name: "Mandarynka",
        category: "Owoce",
        aliases: ["tangerine", "klementynka"],
        per100g: { kcal: 53, protein: 0.8, fat: 0.3, carbs: 13.3, fiber: 1.8, sugars: 10.6 },
        servings: [{ id: "sztuka", label: "sztuka", grams: 80 }],
        defaultServingId: "sztuka",
        defaultAmount: 1,
      },
      "2026-12-27T10:00:00.000Z",
    );

    expect(created.item.source).toBe("polish-staples");
    expect(created.item.servings.map((s) => s.id)).toEqual(["g", "sztuka"]);
    expect(created.archived).toBe(false);

    const active = await listCuratedFoods(client);
    expect(active).toHaveLength(1);
    expect(active[0]?.item.per100g.fiber).toBe(1.8);

    const archivedOk = await archiveCuratedFood(client, "diana-mandarynka", "2026-12-27T11:00:00.000Z");
    expect(archivedOk).toBe(true);
    expect(await listCuratedFoods(client)).toHaveLength(0);
    const allRecords = await listCuratedFoods(client, { includeArchived: true });
    expect(allRecords).toHaveLength(1);
    expect(allRecords[0]?.archived).toBe(true);

    // Re-upserting unarchives the row and updates nutrients
    const restored = await upsertCuratedFood(
      client,
      {
        id: "diana-mandarynka",
        name: "Mandarynka świeża",
        per100g: { kcal: 50, protein: 0.8, fat: 0.3, carbs: 12.5 },
      },
      "2026-12-27T12:00:00.000Z",
    );
    expect(restored.archived).toBe(false);
    expect(restored.item.name).toBe("Mandarynka świeża");
    expect(await listCuratedFoods(client)).toHaveLength(1);

    expect(await deleteCuratedFood(client, "diana-mandarynka")).toBe(true);
    expect(await deleteCuratedFood(client, "diana-mandarynka")).toBe(false);
    expect(await listCuratedFoods(client, { includeArchived: true })).toHaveLength(0);
  });

  it("searches with Polish diacritic normalization, aliases, and excludes archived rows", async () => {
    await upsertCuratedFood(client, {
      id: "diana-pomelo",
      name: "Pomelo",
      category: "Owoce",
      aliases: ["pompela", "cytrus"],
      per100g: { kcal: 38, protein: 0.8, fat: 0, carbs: 9.6 },
    });
    await upsertCuratedFood(client, {
      id: "diana-zolty-ser",
      name: "Ser żółty długodojrzewający",
      brand: "Spomlek",
      per100g: { kcal: 360, protein: 26, fat: 28, carbs: 0.5 },
    });
    await upsertCuratedFood(client, {
      id: "diana-archived",
      name: "Pomelo archiwalne",
      per100g: { kcal: 40, protein: 1, fat: 0, carbs: 9 },
    });
    await archiveCuratedFood(client, "diana-archived");

    const pomeloHits = await searchCuratedFoods(client, "pomelo");
    expect(pomeloHits.map((i) => i.id)).toEqual(["diana-pomelo"]);

    const aliasHits = await searchCuratedFoods(client, "cytrus");
    expect(aliasHits.map((i) => i.id)).toEqual(["diana-pomelo"]);

    const diacriticHits = await searchCuratedFoods(client, "zolty spomlek");
    expect(diacriticHits.map((i) => i.id)).toEqual(["diana-zolty-ser"]);
  });

  it("looks up barcodes using EAN-13 / UPC-A candidates and ignores archived rows", async () => {
    await upsertCuratedFood(client, {
      id: "diana-upc",
      name: "Masło orzechowe",
      barcode: "0123456789012",
      per100g: { kcal: 610, protein: 27, fat: 50, carbs: 14 },
    });

    // 12-digit UPC-A matches 0-prefixed 13-digit EAN-13
    const found = await lookupCuratedFoodBarcode(client, "123456789012");
    expect(found?.id).toBe("diana-upc");

    await archiveCuratedFood(client, "diana-upc");
    expect(await lookupCuratedFoodBarcode(client, "0123456789012")).toBeNull();
  });

  it("computes deterministic weak ETag that changes on mutations", async () => {
    const empty1 = await getCuratedFoodsCatalog(client);
    const empty2 = await getCuratedFoodsCatalog(client);
    expect(empty1.catalog).toEqual({ items: [], updatedAt: null, count: 0 });
    expect(empty1.etag).toBe(empty2.etag);
    expect(empty1.etag).toMatch(/^W\/"[a-f0-9]{16}"$/);

    await upsertCuratedFood(
      client,
      {
        id: "diana-pomelo",
        name: "Pomelo",
        per100g: { kcal: 38, protein: 0.8, fat: 0, carbs: 9.6 },
      },
      "2026-12-27T10:00:00.000Z",
    );
    const afterAdd = await getCuratedFoodsCatalog(client);
    expect(afterAdd.catalog.count).toBe(1);
    expect(afterAdd.catalog.updatedAt).toBe("2026-12-27T10:00:00.000Z");
    expect(afterAdd.etag).not.toBe(empty1.etag);

    await archiveCuratedFood(client, "diana-pomelo", "2026-12-27T10:05:00.000Z");
    const afterArchive = await getCuratedFoodsCatalog(client);
    expect(afterArchive.catalog.count).toBe(0);
    expect(afterArchive.etag).toBe(empty1.etag);
  });

  it("rejects duplicate active barcodes across distinct ids (including UPC-A / EAN-13 equivalents)", async () => {
    await upsertCuratedFood(client, {
      id: "diana-bar-1",
      name: "Produkt A",
      barcode: "0123456789012",
      per100g: { kcal: 100, protein: 5, fat: 2, carbs: 15 },
    });

    // Different id with equivalent 12-digit UPC-A fails
    await expect(
      upsertCuratedFood(client, {
        id: "diana-bar-2",
        name: "Produkt B",
        barcode: "123456789012",
        per100g: { kcal: 120, protein: 6, fat: 3, carbs: 16 },
      }),
    ).rejects.toThrow(/Duplicate active barcode/);

    // Updating the same id with the same barcode succeeds
    await expect(
      upsertCuratedFood(client, {
        id: "diana-bar-1",
        name: "Produkt A (poprawiony)",
        barcode: "0123456789012",
        per100g: { kcal: 105, protein: 5, fat: 2, carbs: 15 },
      }),
    ).resolves.toMatchObject({ item: { id: "diana-bar-1", name: "Produkt A (poprawiony)" } });

    // Archiving diana-bar-1 frees the barcode for another id
    await archiveCuratedFood(client, "diana-bar-1");
    await expect(
      upsertCuratedFood(client, {
        id: "diana-bar-2",
        name: "Produkt B",
        barcode: "123456789012",
        per100g: { kcal: 120, protein: 6, fat: 3, carbs: 16 },
      }),
    ).resolves.toMatchObject({ item: { id: "diana-bar-2" } });
  });

  it("caches active overlay in-process, invalidates on mutations, and falls back on timeout/error", async () => {
    await upsertCuratedFood(client, {
      id: "diana-pomelo",
      name: "Pomelo",
      per100g: { kcal: 38, protein: 0.8, fat: 0, carbs: 9.6 },
    });

    const first = await loadActiveCuratedFoodsCached(client, { ttlMs: 30_000 });
    expect(first.map((i) => i.id)).toEqual(["diana-pomelo"]);

    // Mutation invalidates cache immediately
    await upsertCuratedFood(client, {
      id: "diana-mandarynka",
      name: "Mandarynka",
      per100g: { kcal: 53, protein: 0.8, fat: 0.3, carbs: 13.3 },
    });
    const second = await loadActiveCuratedFoodsCached(client, { ttlMs: 30_000 });
    expect(second.map((i) => i.id)).toEqual(["diana-mandarynka", "diana-pomelo"]);

    // Timeout returns last cached items without stalling
    const slowClient = new Proxy(client, {
      get(target, prop, receiver) {
        if (prop === "execute") {
          return () => new Promise(() => undefined);
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const fallback = await loadActiveCuratedFoodsCached(slowClient, { timeoutMs: 10 });
    expect(fallback).toEqual([]);
  });

  it("caps search tokens to 20 and warns when skipping corrupt rows", async () => {
    await upsertCuratedFood(client, {
      id: "diana-long",
      name: "Mandarynka świeża",
      per100g: { kcal: 53, protein: 0.8, fat: 0.3, carbs: 13.3 },
    });

    const longQuery = Array.from({ length: 40 }, (_, i) => `tok${i}`).join(" ");
    await expect(searchCuratedFoods(client, longQuery)).resolves.toEqual([]);

    // Insert a corrupt row directly via SQL and verify console.warn is called
    await client.execute({
      sql: `INSERT INTO curated_foods (
              id, name, aliases_json, kcal_100g, protein_100g, fat_100g, carbs_100g,
              servings_json, default_serving_id, default_amount, search_text, archived, updated_at
            ) VALUES ('corrupt-1', '', '[]', -10, 0, 0, 0, '[]', 'g', 100, 'corrupt', 0, '2026-12-27T10:00:00.000Z')`,
      args: [],
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const active = await listCuratedFoods(client);
      expect(active.map((r) => r.item.id)).toEqual(["diana-long"]);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Skipping invalid curated_foods row "corrupt-1"'),
        expect.anything(),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("persists and round-trips optional glycemicIndex across list, search, and barcode lookup", async () => {
    await upsertCuratedFood(client, {
      id: "diana-oats",
      name: "Płatki owsiane górskie",
      barcode: "5901234567890",
      per100g: { kcal: 366, protein: 11.9, fat: 7.2, carbs: 62.4, fiber: 6.9 },
      glycemicIndex: 55,
    });
    await upsertCuratedFood(client, {
      id: "diana-chicken",
      name: "Pierś z kurczaka",
      per100g: { kcal: 110, protein: 23, fat: 1.5, carbs: 0 },
      glycemicIndex: 0,
    });
    await upsertCuratedFood(client, {
      id: "diana-no-gi",
      name: "Produkt bez IG",
      per100g: { kcal: 200, protein: 5, fat: 5, carbs: 30 },
    });

    const all = await listCuratedFoods(client);
    const byId = new Map(all.map((record) => [record.item.id, record.item]));
    expect(byId.get("diana-oats")?.glycemicIndex).toBe(55);
    expect(byId.get("diana-chicken")?.glycemicIndex).toBe(0);
    expect(byId.get("diana-no-gi")?.glycemicIndex).toBeUndefined();
    expect("glycemicIndex" in (byId.get("diana-no-gi") ?? {})).toBe(false);

    const barcodeHit = await lookupCuratedFoodBarcode(client, "5901234567890");
    expect(barcodeHit?.glycemicIndex).toBe(55);

    const searchHits = await searchCuratedFoods(client, "owsiane");
    expect(searchHits[0]?.glycemicIndex).toBe(55);

    // Updating without glycemicIndex clears it cleanly
    await upsertCuratedFood(client, {
      id: "diana-oats",
      name: "Płatki owsiane górskie",
      barcode: "5901234567890",
      per100g: { kcal: 366, protein: 11.9, fat: 7.2, carbs: 62.4, fiber: 6.9 },
    });
    const cleared = await lookupCuratedFoodBarcode(client, "5901234567890");
    expect(cleared?.glycemicIndex).toBeUndefined();
  });

  it("migrates legacy curated_foods tables missing glycemic_index idempotently", async () => {
    await client.execute({
      sql: `CREATE TABLE curated_foods (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        brand TEXT,
        category TEXT,
        barcode TEXT,
        aliases_json TEXT NOT NULL DEFAULT '[]',
        kcal_100g REAL NOT NULL,
        protein_100g REAL NOT NULL,
        fat_100g REAL NOT NULL,
        carbs_100g REAL NOT NULL,
        fiber_100g REAL,
        sugars_100g REAL,
        saturated_fat_100g REAL,
        salt_100g REAL,
        servings_json TEXT NOT NULL,
        default_serving_id TEXT NOT NULL,
        default_amount REAL NOT NULL,
        search_text TEXT NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      )`,
      args: [],
    });
    await client.execute({
      sql: `INSERT INTO curated_foods (
        id, name, aliases_json, kcal_100g, protein_100g, fat_100g, carbs_100g,
        servings_json, default_serving_id, default_amount, search_text, archived, updated_at
      ) VALUES (
        'legacy-1', 'Stary produkt', '[]', 100, 5, 2, 15,
        '[{"id":"g","label":"g","grams":1}]', 'g', 100, 'stary produkt', 0, '2026-12-27T10:00:00.000Z'
      )`,
      args: [],
    });

    await ensureCuratedFoodsSchema(client);
    await ensureCuratedFoodsSchema(client);

    await upsertCuratedFood(client, {
      id: "migrated-gi",
      name: "Nowy produkt",
      per100g: { kcal: 150, protein: 4, fat: 2, carbs: 28 },
      glycemicIndex: 42,
    });

    const records = await listCuratedFoods(client);
    const byId = new Map(records.map((r) => [r.item.id, r.item]));
    expect(byId.get("legacy-1")?.glycemicIndex).toBeUndefined();
    expect(byId.get("migrated-gi")?.glycemicIndex).toBe(42);
  });

  it("migrates legacy curated_foods tables without alcohol_100g and round-trips alcohol", async () => {
    // Simulate a pre-existing table created before alcohol_100g was added.
    await client.execute(`CREATE TABLE curated_foods (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      brand TEXT,
      category TEXT,
      barcode TEXT,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      kcal_100g REAL NOT NULL,
      protein_100g REAL NOT NULL,
      fat_100g REAL NOT NULL,
      carbs_100g REAL NOT NULL,
      fiber_100g REAL,
      sugars_100g REAL,
      saturated_fat_100g REAL,
      salt_100g REAL,
      servings_json TEXT NOT NULL,
      default_serving_id TEXT NOT NULL,
      default_amount REAL NOT NULL,
      search_text TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )`);

    const saved = await upsertCuratedFood(
      client,
      {
        id: "diana-hazy-pale-ale",
        name: "Hazy Day Pale Ale",
        brand: "Greene King",
        per100g: { kcal: 42, protein: 0.4, fat: 0, carbs: 3.5, alcohol: 3.39 },
        servings: [{ id: "pint", label: "pint (568 ml)", grams: 568 }],
        defaultServingId: "pint",
        defaultAmount: 1,
      },
      "2026-12-27T12:00:00.000Z",
    );

    expect(saved.item.per100g.alcohol).toBe(3.39);
    const active = await listCuratedFoods(client);
    expect(active).toHaveLength(1);
    expect(active[0]?.item.per100g.alcohol).toBe(3.4);
  });
});
