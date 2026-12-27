import crypto from "node:crypto";
import type { Client, InStatement, InValue, Row } from "@libsql/client";
import {
  CuratedFoodCatalogResponseSchema,
  FoodItemSchema,
  buildCuratedFoodSearchText,
  getBarcodeLookupCandidates,
  normalizeCuratedFoodItem,
  normalizePolish,
  roundMacro,
  searchFoodsLocally,
  type CuratedFoodCatalogResponse,
  type CuratedFoodUpsertInput,
  type FoodItem,
} from "@diana/contracts";
import { ensureLocalSqlitePragmas } from "./syncDb";

export interface CuratedFoodRecord {
  item: FoodItem;
  archived: boolean;
  updatedAt: string;
}

export interface CuratedFoodsCatalogResult {
  catalog: CuratedFoodCatalogResponse;
  etag: string;
}

const DEFAULT_CACHE_TTL_MS = 30_000;
const DEFAULT_CACHE_TIMEOUT_MS = 400;
const MAX_SEARCH_TOKENS = 20;

const CURATED_FOODS_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS curated_foods (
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
    alcohol_100g REAL,
    glycemic_index INTEGER,
    servings_json TEXT NOT NULL,
    default_serving_id TEXT NOT NULL,
    default_amount REAL NOT NULL,
    search_text TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_curated_foods_barcode ON curated_foods (barcode)`,
  `CREATE INDEX IF NOT EXISTS idx_curated_foods_active ON curated_foods (archived, updated_at)`,
  // Must stay last: its result tells ensureCuratedFoodsSchema whether the legacy alcohol_100g migration is needed.
  `SELECT 1 AS present FROM pragma_table_info('curated_foods') WHERE name = 'alcohol_100g'`,
] as const;

const SELECT_COLUMNS = `
  id,
  name,
  brand,
  category,
  barcode,
  aliases_json,
  kcal_100g,
  protein_100g,
  fat_100g,
  carbs_100g,
  fiber_100g,
  sugars_100g,
  saturated_fat_100g,
  salt_100g,
  alcohol_100g,
  glycemic_index,
  servings_json,
  default_serving_id,
  default_amount,
  archived,
  updated_at
`;

const UPSERT_SQL = `INSERT INTO curated_foods (
    id, name, brand, category, barcode, aliases_json,
    kcal_100g, protein_100g, fat_100g, carbs_100g,
    fiber_100g, sugars_100g, saturated_fat_100g, salt_100g, alcohol_100g, glycemic_index,
    servings_json, default_serving_id, default_amount,
    search_text, archived, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  ON CONFLICT (id) DO UPDATE SET
    name = excluded.name,
    brand = excluded.brand,
    category = excluded.category,
    barcode = excluded.barcode,
    aliases_json = excluded.aliases_json,
    kcal_100g = excluded.kcal_100g,
    protein_100g = excluded.protein_100g,
    fat_100g = excluded.fat_100g,
    carbs_100g = excluded.carbs_100g,
    fiber_100g = excluded.fiber_100g,
    sugars_100g = excluded.sugars_100g,
    saturated_fat_100g = excluded.saturated_fat_100g,
    salt_100g = excluded.salt_100g,
    alcohol_100g = excluded.alcohol_100g,
    glycemic_index = excluded.glycemic_index,
    servings_json = excluded.servings_json,
    default_serving_id = excluded.default_serving_id,
    default_amount = excluded.default_amount,
    search_text = excluded.search_text,
    archived = 0,
    updated_at = excluded.updated_at`;

const initializedClients = new WeakMap<Client, Promise<void>>();

type ActiveOverlayCacheEntry = {
  items: FoodItem[];
  fetchedAt: number;
};

let activeOverlayCache = new WeakMap<Client, ActiveOverlayCacheEntry>();
let activeOverlayInflight = new WeakMap<Client, Promise<FoodItem[]>>();

export function clearCuratedFoodsCacheForTests(): void {
  activeOverlayCache = new WeakMap<Client, ActiveOverlayCacheEntry>();
  activeOverlayInflight = new WeakMap<Client, Promise<FoodItem[]>>();
}

function invalidateActiveOverlayCache(client: Client): void {
  activeOverlayCache.delete(client);
  activeOverlayInflight.delete(client);
}

async function ensureGlycemicIndexColumn(client: Client): Promise<void> {
  const tableInfo = await client.execute({
    sql: `PRAGMA table_info(curated_foods)`,
    args: [],
  });
  const hasColumn = tableInfo.rows.some((row) => String(row.name ?? "") === "glycemic_index");
  if (!hasColumn) {
    try {
      await client.execute({
        sql: `ALTER TABLE curated_foods ADD COLUMN glycemic_index INTEGER`,
        args: [],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/duplicate column name/i.test(message)) {
        throw error;
      }
    }
  }
}

export async function ensureCuratedFoodsSchema(client: Client): Promise<void> {
  let initPromise = initializedClients.get(client);
  if (!initPromise) {
    initPromise = (async () => {
      await ensureLocalSqlitePragmas(client);
      const results = await client.batch(
        CURATED_FOODS_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
      const alcoholCheck = results[results.length - 1];
      if (!alcoholCheck || alcoholCheck.rows.length === 0) {
        try {
          await client.execute(`ALTER TABLE curated_foods ADD COLUMN alcohol_100g REAL`);
        } catch (error) {
          // A concurrent cold start may have added the column between our check and the ALTER.
          if (!/duplicate column/i.test(String(error))) {
            throw error;
          }
        }
      }
      await ensureGlycemicIndexColumn(client);
    })();
    initializedClients.set(client, initPromise);
    initPromise.catch(() => {
      initializedClients.delete(client);
    });
  }
  await initPromise;
}

function optionalFiniteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined) return undefined;
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function optionalNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseJsonArray(raw: unknown): unknown[] {
  if (typeof raw !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function rowToCuratedFoodRecord(row: Row): CuratedFoodRecord | null {
  const brand = optionalNonEmptyString(row.brand);
  const category = optionalNonEmptyString(row.category);
  const barcode = optionalNonEmptyString(row.barcode);
  const rawAliases = parseJsonArray(row.aliases_json)
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim());
  const servings = parseJsonArray(row.servings_json);

  const fiber = optionalFiniteNumber(row.fiber_100g);
  const sugars = optionalFiniteNumber(row.sugars_100g);
  const saturatedFat = optionalFiniteNumber(row.saturated_fat_100g);
  const salt = optionalFiniteNumber(row.salt_100g);
  const alcoholRaw = optionalFiniteNumber(row.alcohol_100g);
  const alcohol = alcoholRaw !== undefined ? (alcoholRaw >= 0 ? roundMacro(alcoholRaw) : alcoholRaw) : undefined;
  const glycemicIndex = optionalFiniteNumber(row.glycemic_index);

  const parsed = FoodItemSchema.safeParse({
    id: String(row.id),
    name: String(row.name),
    ...(brand ? { brand } : {}),
    ...(barcode ? { barcode } : {}),
    source: "polish-staples",
    ...(category ? { category } : {}),
    ...(rawAliases.length > 0 ? { aliases: rawAliases } : {}),
    per100g: {
      kcal: Number(row.kcal_100g),
      protein: Number(row.protein_100g),
      fat: Number(row.fat_100g),
      carbs: Number(row.carbs_100g),
      ...(fiber !== undefined ? { fiber } : {}),
      ...(sugars !== undefined ? { sugars } : {}),
      ...(saturatedFat !== undefined ? { saturatedFat } : {}),
      ...(salt !== undefined ? { salt } : {}),
      ...(alcohol !== undefined ? { alcohol } : {}),
    },
    ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
    servings,
    defaultServingId: String(row.default_serving_id),
    defaultAmount: Number(row.default_amount),
  });

  if (!parsed.success) {
    console.warn(`[curatedFoodsDb] Skipping invalid curated_foods row "${String(row.id)}":`, parsed.error.issues);
    return null;
  }

  return {
    item: parsed.data,
    archived: Number(row.archived) !== 0,
    updatedAt: String(row.updated_at),
  };
}

function escapeLikePattern(token: string): string {
  return token.replace(/[\\%_]/g, "\\$&");
}

function buildUpsertStatement(item: FoodItem, nowIso: string): InStatement {
  const searchText = buildCuratedFoodSearchText(item);
  return {
    sql: UPSERT_SQL,
    args: [
      item.id,
      item.name,
      item.brand ?? null,
      item.category ?? null,
      item.barcode ?? null,
      JSON.stringify(item.aliases ?? []),
      item.per100g.kcal,
      item.per100g.protein,
      item.per100g.fat,
      item.per100g.carbs,
      item.per100g.fiber ?? null,
      item.per100g.sugars ?? null,
      item.per100g.saturatedFat ?? null,
      item.per100g.salt ?? null,
      item.per100g.alcohol ?? null,
      item.glycemicIndex ?? null,
      JSON.stringify(item.servings),
      item.defaultServingId,
      item.defaultAmount,
      searchText,
      nowIso,
    ],
  };
}

async function assertNoActiveBarcodeConflict(client: Client, items: ReadonlyArray<FoodItem>): Promise<void> {
  // Check duplicates within the incoming batch itself (using final state per id).
  const byId = new Map<string, FoodItem>();
  for (const item of items) {
    byId.set(item.id, item);
  }

  const batchBarcodeOwner = new Map<string, string>();
  const allCandidates = new Set<string>();
  const incomingIds = new Set<string>(byId.keys());

  for (const item of byId.values()) {
    if (!item.barcode) continue;
    const candidates = getBarcodeLookupCandidates(item.barcode);
    for (const candidate of candidates) {
      const existingOwner = batchBarcodeOwner.get(candidate);
      if (existingOwner && existingOwner !== item.id) {
        throw new Error(
          `Duplicate active barcode "${item.barcode}": assigned to both "${existingOwner}" and "${item.id}"`,
        );
      }
      batchBarcodeOwner.set(candidate, item.id);
      allCandidates.add(candidate);
    }
  }

  if (allCandidates.size === 0) return;

  const candidateList = Array.from(allCandidates);
  const placeholders = candidateList.map(() => "?").join(", ");
  const result = await client.execute({
    sql: `SELECT id, barcode FROM curated_foods WHERE archived = 0 AND barcode IN (${placeholders})`,
    args: candidateList,
  });

  for (const row of result.rows) {
    const existingId = String(row.id);
    if (incomingIds.has(existingId)) continue;
    const existingBarcode = String(row.barcode ?? "");
    const existingCandidates = getBarcodeLookupCandidates(existingBarcode);
    for (const candidate of existingCandidates) {
      const conflictingIncomingId = batchBarcodeOwner.get(candidate);
      if (conflictingIncomingId) {
        throw new Error(
          `Duplicate active barcode "${existingBarcode}": already assigned to curated food "${existingId}" (conflicts with "${conflictingIncomingId}")`,
        );
      }
    }
  }
}

export async function listCuratedFoods(
  client: Client,
  options?: { includeArchived?: boolean },
): Promise<CuratedFoodRecord[]> {
  await ensureCuratedFoodsSchema(client);
  const where = options?.includeArchived ? "" : "WHERE archived = 0";
  const result = await client.execute({
    sql: `SELECT ${SELECT_COLUMNS} FROM curated_foods ${where} ORDER BY id ASC`,
    args: [],
  });
  const records: CuratedFoodRecord[] = [];
  for (const row of result.rows) {
    const record = rowToCuratedFoodRecord(row);
    if (record) records.push(record);
  }
  return records;
}

export async function loadActiveCuratedFoodsCached(
  client: Client,
  options?: { ttlMs?: number; timeoutMs?: number },
): Promise<FoodItem[]> {
  const ttlMs = options?.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_CACHE_TIMEOUT_MS;
  const cached = activeOverlayCache.get(client);
  if (cached && Date.now() - cached.fetchedAt < ttlMs) {
    return cached.items;
  }

  let loadPromise = activeOverlayInflight.get(client);
  if (!loadPromise) {
    const startedPromise = listCuratedFoods(client, { includeArchived: false })
      .then((records) => {
        const items = records.map((record) => record.item);
        activeOverlayCache.set(client, { items, fetchedAt: Date.now() });
        return items;
      })
      .finally(() => {
        if (activeOverlayInflight.get(client) === startedPromise) {
          activeOverlayInflight.delete(client);
        }
      });
    // Attach no-op rejection handler so a timeout does not trigger unhandledRejection if the DB call later fails.
    startedPromise.catch(() => undefined);
    activeOverlayInflight.set(client, startedPromise);
    loadPromise = startedPromise;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutSentinel = Symbol("timeout");
  const timeoutPromise = new Promise<typeof timeoutSentinel>((resolve) => {
    timer = setTimeout(() => resolve(timeoutSentinel), Math.max(1, timeoutMs));
  });

  try {
    const winner = await Promise.race([loadPromise, timeoutPromise]);
    if (winner === timeoutSentinel) {
      return cached?.items ?? [];
    }
    return winner;
  } catch {
    return cached?.items ?? [];
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function searchCuratedFoods(client: Client, query: string, limit = 25): Promise<FoodItem[]> {
  await ensureCuratedFoodsSchema(client);
  const clampedLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  const trimmed = query.trim();
  if (!trimmed) {
    const result = await client.execute({
      sql: `SELECT ${SELECT_COLUMNS} FROM curated_foods WHERE archived = 0 ORDER BY name ASC, id ASC LIMIT ?`,
      args: [clampedLimit],
    });
    const items: FoodItem[] = [];
    for (const row of result.rows) {
      const record = rowToCuratedFoodRecord(row);
      if (record) items.push(record.item);
    }
    return items;
  }

  const normalized = normalizePolish(trimmed);
  const tokens = normalized.split(" ").filter(Boolean).slice(0, MAX_SEARCH_TOKENS);
  if (tokens.length === 0) {
    return [];
  }

  const likeClauses = tokens.map(() => "search_text LIKE ? ESCAPE '\\'");
  const args: InValue[] = tokens.map((token) => `%${escapeLikePattern(token)}%`);

  const barcodeDigits = trimmed.replace(/\D/g, "");
  let filterSql = `(${likeClauses.join(" AND ")})`;
  if (barcodeDigits.length >= 4 && barcodeDigits === trimmed) {
    filterSql = `(${filterSql} OR barcode = ?)`;
    args.push(barcodeDigits);
  }

  const result = await client.execute({
    sql: `SELECT ${SELECT_COLUMNS} FROM curated_foods WHERE archived = 0 AND ${filterSql}`,
    args,
  });

  const candidates: FoodItem[] = [];
  for (const row of result.rows) {
    const record = rowToCuratedFoodRecord(row);
    if (record) candidates.push(record.item);
  }

  return searchFoodsLocally(candidates, trimmed, clampedLimit);
}

export async function lookupCuratedFoodBarcode(client: Client, barcode: string): Promise<FoodItem | null> {
  await ensureCuratedFoodsSchema(client);
  const candidates = getBarcodeLookupCandidates(barcode);
  if (candidates.length === 0) {
    return null;
  }

  const placeholders = candidates.map(() => "?").join(", ");
  const result = await client.execute({
    sql: `SELECT ${SELECT_COLUMNS}
          FROM curated_foods
          WHERE archived = 0 AND barcode IN (${placeholders})
          ORDER BY updated_at DESC, id ASC`,
    args: candidates,
  });

  if (result.rows.length === 0) {
    return null;
  }

  // Prefer the exact candidate order returned by getBarcodeLookupCandidates.
  for (const candidate of candidates) {
    const match = result.rows.find((row) => String(row.barcode ?? "") === candidate);
    if (match) {
      const parsed = rowToCuratedFoodRecord(match);
      if (parsed) return parsed.item;
    }
  }
  return null;
}

export async function upsertCuratedFood(
  client: Client,
  input: CuratedFoodUpsertInput,
  nowIso: string = new Date().toISOString(),
): Promise<CuratedFoodRecord> {
  await ensureCuratedFoodsSchema(client);
  const item = normalizeCuratedFoodItem(input);
  await assertNoActiveBarcodeConflict(client, [item]);
  await client.execute(buildUpsertStatement(item, nowIso));
  invalidateActiveOverlayCache(client);

  return {
    item,
    archived: false,
    updatedAt: nowIso,
  };
}

export async function upsertCuratedFoodsBatch(
  client: Client,
  inputs: ReadonlyArray<CuratedFoodUpsertInput>,
  nowIso: string = new Date().toISOString(),
): Promise<CuratedFoodRecord[]> {
  await ensureCuratedFoodsSchema(client);
  if (inputs.length === 0) return [];
  const items = inputs.map((input) => normalizeCuratedFoodItem(input));
  await assertNoActiveBarcodeConflict(client, items);

  const statements = items.map((item) => buildUpsertStatement(item, nowIso));
  await client.batch(statements, "write");
  invalidateActiveOverlayCache(client);

  return items.map((item) => ({
    item,
    archived: false,
    updatedAt: nowIso,
  }));
}

export async function archiveCuratedFood(
  client: Client,
  id: string,
  nowIso: string = new Date().toISOString(),
): Promise<boolean> {
  await ensureCuratedFoodsSchema(client);
  const trimmed = id.trim();
  if (!trimmed) return false;
  const result = await client.execute({
    sql: `UPDATE curated_foods SET archived = 1, updated_at = ? WHERE id = ?`,
    args: [nowIso, trimmed],
  });
  invalidateActiveOverlayCache(client);
  return result.rowsAffected > 0;
}

export async function deleteCuratedFood(client: Client, id: string): Promise<boolean> {
  await ensureCuratedFoodsSchema(client);
  const trimmed = id.trim();
  if (!trimmed) return false;
  const result = await client.execute({
    sql: `DELETE FROM curated_foods WHERE id = ?`,
    args: [trimmed],
  });
  invalidateActiveOverlayCache(client);
  return result.rowsAffected > 0;
}

export async function getCuratedFoodsCatalog(client: Client): Promise<CuratedFoodsCatalogResult> {
  const records = await listCuratedFoods(client, { includeArchived: false });
  const items = records.map((record) => record.item);
  let updatedAt: string | null = null;
  for (const record of records) {
    if (updatedAt === null || record.updatedAt > updatedAt) {
      updatedAt = record.updatedAt;
    }
  }

  const catalog = CuratedFoodCatalogResponseSchema.parse({
    items,
    updatedAt,
    count: items.length,
  });

  const digest = crypto.createHash("sha256").update(JSON.stringify(catalog), "utf8").digest("hex").slice(0, 16);
  const etag = `W/"${digest}"`;

  return { catalog, etag };
}
