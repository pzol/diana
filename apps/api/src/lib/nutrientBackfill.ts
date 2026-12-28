import type { Client, InStatement, InValue, ResultSet } from "@libsql/client";
import {
  EXTENDED_NUTRIENT_KEYS,
  LABEL_EXTENDED_NUTRIENT_KEYS,
  POLISH_FOOD_STAPLES,
  estimateAlcoholPer100g,
  pickExtendedNutrients,
  roundMacro,
  scaleExtendedNutrients,
  type ExtendedNutrients,
  type FoodItem,
} from "@diana/contracts";
import { lookupPolishBarcode } from "./openFoodFacts";
import { lookupSqliteBarcode } from "./sqliteFoods";
import { META_LAST_SERVER_SEQ_KEY, ensureSyncSchema } from "./syncDb";

export const BACKFILL_DEVICE_ID = "server-backfill-nutrients";

const WRITE_BATCH_CHUNK_SIZE = 200;
const DEFAULT_REMOTE_DELAY_MS = 150;
const BARCODE_DIGITS_RE = /^\d{8,14}$/;
const OFF_FOOD_ID_RE = /^off-(\d{8,14})$/;

export type BackfillEntityType = "food_entry" | "saved_meal" | "custom_food";
export type BackfillMatchSource = "staples" | "localSqlite" | "remoteOff" | "alcoholEstimate";

export type RemoteBarcodeLookupResult =
  FoodItem | null | { item: FoodItem | null; remoteStatus: "ok" | "degraded" | "skipped" };

export interface BackfillArgs {
  apply: boolean;
  remoteOff: boolean;
  ownerId?: string;
}

export interface BackfillOptions {
  apply?: boolean;
  ownerId?: string;
  remoteOff?: boolean;
  nowIso?: string;
  lookupLocalBarcode?: (barcode: string) => FoodItem | null;
  lookupRemoteBarcode?: (barcode: string) => Promise<RemoteBarcodeLookupResult>;
  remoteDelayMs?: number;
}

export interface BackfillSummary {
  apply: boolean;
  scanned: number;
  updated: number;
  unchanged: number;
  skippedInvalid: number;
  skippedConflict: number;
  remoteFailed: number;
  byEntityType: {
    food_entry: number;
    saved_meal: number;
    custom_food: number;
  };
  bySource: {
    staples: number;
    localSqlite: number;
    remoteOff: number;
    alcoholEstimate: number;
  };
  ownersAffected: number;
  lastServerSeq: number;
}

type BatchExecutor = {
  batch(stmts: InStatement[]): Promise<ResultSet[]>;
};

type PendingUpdate = {
  ownerId: string;
  entityType: BackfillEntityType;
  recordId: string;
  payloadJson: string;
  existingClientUpdatedAt: string;
  scannedServerSeq: number;
  sources: BackfillMatchSource[];
};

export function extractBarcodeFromFoodRef(foodId?: string, barcode?: string): string | null {
  const trimmedBarcode = barcode?.trim();
  if (trimmedBarcode && BARCODE_DIGITS_RE.test(trimmedBarcode)) {
    return trimmedBarcode;
  }

  const trimmedFoodId = foodId?.trim();
  if (trimmedFoodId) {
    const match = OFF_FOOD_ID_RE.exec(trimmedFoodId);
    if (match?.[1]) {
      return match[1];
    }
  }

  return null;
}

export function parseBackfillArgs(argv: readonly string[]): BackfillArgs {
  let sawApply = false;
  let sawDryRun = false;
  let remoteOff = false;
  let ownerId: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;

    if (arg === "--apply") {
      sawApply = true;
      continue;
    }
    if (arg === "--dry-run") {
      sawDryRun = true;
      continue;
    }
    if (arg === "--remote-off") {
      remoteOff = true;
      continue;
    }
    if (arg === "--owner") {
      const value = argv[i + 1]?.trim();
      if (!value || value.startsWith("-")) {
        throw new Error("Missing value for --owner");
      }
      ownerId = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("--owner=")) {
      const value = arg.slice("--owner=".length).trim();
      if (!value) {
        throw new Error("Missing value for --owner");
      }
      ownerId = value;
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  if (sawApply && sawDryRun) {
    throw new Error("Cannot combine --apply and --dry-run");
  }

  return {
    apply: sawApply,
    remoteOff,
    ...(ownerId !== undefined ? { ownerId } : {}),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function maybeEstimateAlcoholForMeasuredItem(item: Record<string, unknown>, totalGrams: number): boolean {
  if (item.alcohol !== undefined || item.source === "quick-add") {
    return false;
  }
  const name = typeof item.name === "string" ? item.name.trim() : "";
  if (
    !name ||
    !isFiniteNumber(item.kcal) ||
    !isFiniteNumber(item.protein) ||
    !isFiniteNumber(item.fat) ||
    !isFiniteNumber(item.carbs)
  ) {
    return false;
  }
  const factor = 100 / totalGrams;
  const estPer100g = estimateAlcoholPer100g({
    name,
    brand: typeof item.brand === "string" ? item.brand : undefined,
    kcal: item.kcal * factor,
    protein: item.protein * factor,
    fat: item.fat * factor,
    carbs: item.carbs * factor,
  });
  if (estPer100g === null) {
    return false;
  }
  item.alcohol = roundMacro(estPer100g * (totalGrams / 100));
  return true;
}

function maybeEstimateAlcoholForCustomFood(parsed: Record<string, unknown>, per100g: Record<string, unknown>): boolean {
  if (per100g.alcohol !== undefined) {
    return false;
  }
  const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
  if (
    !name ||
    !isFiniteNumber(per100g.kcal) ||
    !isFiniteNumber(per100g.protein) ||
    !isFiniteNumber(per100g.fat) ||
    !isFiniteNumber(per100g.carbs)
  ) {
    return false;
  }
  const estPer100g = estimateAlcoholPer100g({
    name,
    brand: typeof parsed.brand === "string" ? parsed.brand : undefined,
    category: typeof parsed.category === "string" ? parsed.category : undefined,
    kcal: per100g.kcal,
    protein: per100g.protein,
    fat: per100g.fat,
    carbs: per100g.carbs,
  });
  if (estPer100g === null) {
    return false;
  }
  per100g.alcohol = estPer100g;
  return true;
}

function hasAnyExtendedNutrient(source: ExtendedNutrients | undefined): boolean {
  if (!source) return false;
  return Object.keys(pickExtendedNutrients(source)).length > 0;
}

function hasAllLabelNutrients(target: Record<string, unknown>): boolean {
  for (const key of LABEL_EXTENDED_NUTRIENT_KEYS) {
    if (target[key] === undefined) {
      return false;
    }
  }
  return true;
}

function hasAllExtendedNutrients(target: Record<string, unknown>): boolean {
  for (const key of EXTENDED_NUTRIENT_KEYS) {
    if (target[key] === undefined) {
      return false;
    }
  }
  return true;
}

function mergeMissingExtendedNutrients(target: Record<string, unknown>, incoming: ExtendedNutrients): boolean {
  let changed = false;
  for (const key of EXTENDED_NUTRIENT_KEYS) {
    if (target[key] !== undefined) {
      continue;
    }
    const value = incoming[key];
    if (value !== undefined) {
      target[key] = value;
      changed = true;
    }
  }
  return changed;
}

function computeStampedClientUpdatedAt(existingIso: string, nowIso: string): string {
  const existingMs = Date.parse(existingIso);
  if (Number.isFinite(existingMs)) {
    return new Date(existingMs + 1).toISOString();
  }
  return nowIso;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseSeqValue(raw: unknown): number {
  const parsed = Number.parseInt(String(raw ?? "0"), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function isBackfillEntityType(value: string): value is BackfillEntityType {
  return value === "food_entry" || value === "saved_meal" || value === "custom_food";
}

async function readCurrentServerSeq(executor: BatchExecutor): Promise<number> {
  const [metaResult, maxResult] = await executor.batch([
    { sql: "SELECT value FROM sync_meta WHERE key = ?", args: [META_LAST_SERVER_SEQ_KEY] },
    { sql: "SELECT COALESCE(MAX(server_seq), 0) AS max_seq FROM sync_records", args: [] },
  ]);
  const metaSeq = parseSeqValue(metaResult?.rows[0]?.value);
  const maxSeq = parseSeqValue(maxResult?.rows[0]?.max_seq);
  return Math.max(metaSeq, maxSeq);
}

export async function backfillExtendedNutrients(client: Client, options?: BackfillOptions): Promise<BackfillSummary> {
  await ensureSyncSchema(client);

  const apply = options?.apply ?? false;
  const remoteOff = options?.remoteOff ?? false;
  const ownerFilter = options?.ownerId?.trim() || undefined;
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const remoteDelayMs = options?.remoteDelayMs ?? (options?.lookupRemoteBarcode ? 0 : DEFAULT_REMOTE_DELAY_MS);

  const staplesById = new Map<string, FoodItem>();
  for (const staple of POLISH_FOOD_STAPLES) {
    staplesById.set(staple.id, staple);
  }

  const localBarcodeCache = new Map<string, FoodItem | null>();
  const remoteBarcodeCache = new Map<string, FoodItem | null>();
  let remoteLookupCount = 0;
  let remoteFailed = 0;

  const lookupLocal = (barcode: string): FoodItem | null => {
    if (localBarcodeCache.has(barcode)) {
      return localBarcodeCache.get(barcode) ?? null;
    }
    const item = options?.lookupLocalBarcode ? options.lookupLocalBarcode(barcode) : lookupSqliteBarcode(barcode).item;
    localBarcodeCache.set(barcode, item);
    return item;
  };

  const lookupRemote = async (barcode: string): Promise<FoodItem | null> => {
    if (remoteBarcodeCache.has(barcode)) {
      return remoteBarcodeCache.get(barcode) ?? null;
    }
    if (remoteLookupCount > 0 && remoteDelayMs > 0) {
      await sleep(remoteDelayMs);
    }
    remoteLookupCount += 1;
    try {
      if (options?.lookupRemoteBarcode) {
        const res = await options.lookupRemoteBarcode(barcode);
        if (res !== null && "remoteStatus" in res) {
          if (res.remoteStatus === "degraded") {
            remoteFailed += 1;
          }
          remoteBarcodeCache.set(barcode, res.item);
          return res.item;
        }
        remoteBarcodeCache.set(barcode, res);
        return res;
      }
      const res = await lookupPolishBarcode(barcode, { skipSqlite: true, skipCurated: true });
      if (res.remoteStatus === "degraded") {
        remoteFailed += 1;
      }
      remoteBarcodeCache.set(barcode, res.item);
      return res.item;
    } catch {
      remoteFailed += 1;
      remoteBarcodeCache.set(barcode, null);
      return null;
    }
  };

  const applyExtendedNutrientsFromSources = async (
    target: Record<string, unknown>,
    scaleFactor: number,
    foodId?: string,
    barcode?: string,
  ): Promise<BackfillMatchSource[]> => {
    if (hasAllExtendedNutrients(target)) {
      return [];
    }

    const matchedSources: BackfillMatchSource[] = [];

    if (foodId) {
      const staple = staplesById.get(foodId);
      if (staple && hasAnyExtendedNutrient(staple.per100g)) {
        const scaled = scaleExtendedNutrients(staple.per100g, scaleFactor);
        if (mergeMissingExtendedNutrients(target, scaled)) {
          matchedSources.push("staples");
        }
      }
      if (hasAllExtendedNutrients(target)) {
        return matchedSources;
      }
    }

    const extractedBarcode = extractBarcodeFromFoodRef(foodId, barcode);
    if (!extractedBarcode) {
      return matchedSources;
    }

    const localItem = lookupLocal(extractedBarcode);
    if (localItem && hasAnyExtendedNutrient(localItem.per100g)) {
      const scaled = scaleExtendedNutrients(localItem.per100g, scaleFactor);
      if (mergeMissingExtendedNutrients(target, scaled)) {
        matchedSources.push("localSqlite");
      }
    }
    // Keep the 4-key nutrition-label gate for remote Open Food Facts lookups so non-alcoholic foods
    // that legitimately omit `alcohol` do not trigger unnecessary remote fetches.
    if (hasAllLabelNutrients(target)) {
      return matchedSources;
    }

    if (remoteOff) {
      const remoteItem = await lookupRemote(extractedBarcode);
      if (remoteItem && hasAnyExtendedNutrient(remoteItem.per100g)) {
        const scaled = scaleExtendedNutrients(remoteItem.per100g, scaleFactor);
        if (mergeMissingExtendedNutrients(target, scaled)) {
          matchedSources.push("remoteOff");
        }
      }
    }

    return matchedSources;
  };

  const backfillMeasuredFoodItem = async (item: Record<string, unknown>): Promise<BackfillMatchSource[]> => {
    if (hasAllExtendedNutrients(item)) {
      return [];
    }
    const totalGrams =
      typeof item.totalGrams === "number" && Number.isFinite(item.totalGrams) && item.totalGrams > 0
        ? item.totalGrams
        : undefined;
    if (totalGrams === undefined) {
      return [];
    }
    const foodId = typeof item.foodId === "string" ? item.foodId : undefined;
    const matchedSources = foodId ? await applyExtendedNutrientsFromSources(item, totalGrams / 100, foodId) : [];
    if (maybeEstimateAlcoholForMeasuredItem(item, totalGrams)) {
      matchedSources.push("alcoholEstimate");
    }
    return matchedSources;
  };

  const queryArgs: InValue[] = [];
  let sql = `SELECT owner_id, entity_type, record_id, payload_json, client_updated_at, server_seq
             FROM sync_records
             WHERE op = 'upsert'
               AND entity_type IN ('food_entry', 'saved_meal', 'custom_food')`;
  if (ownerFilter) {
    sql += " AND owner_id = ?";
    queryArgs.push(ownerFilter);
  }
  sql += " ORDER BY server_seq ASC";

  const rowsResult = await client.execute({ sql, args: queryArgs });

  const pendingUpdates: PendingUpdate[] = [];
  let unchanged = 0;
  let skippedInvalid = 0;

  for (const row of rowsResult.rows) {
    const ownerId = String(row.owner_id);
    const entityTypeRaw = String(row.entity_type);
    const recordId = String(row.record_id);
    const payloadRaw = row.payload_json;
    const existingClientUpdatedAt = String(row.client_updated_at);
    const scannedServerSeq = parseSeqValue(row.server_seq);

    if (!isBackfillEntityType(entityTypeRaw) || typeof payloadRaw !== "string") {
      skippedInvalid += 1;
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadRaw);
    } catch {
      skippedInvalid += 1;
      continue;
    }

    if (!isPlainObject(parsed)) {
      skippedInvalid += 1;
      continue;
    }

    const sources: BackfillMatchSource[] = [];

    if (entityTypeRaw === "food_entry") {
      sources.push(...(await backfillMeasuredFoodItem(parsed)));
    } else if (entityTypeRaw === "saved_meal") {
      if (!Array.isArray(parsed.items)) {
        skippedInvalid += 1;
        continue;
      }
      for (const item of parsed.items) {
        if (!isPlainObject(item)) {
          continue;
        }
        sources.push(...(await backfillMeasuredFoodItem(item)));
      }
    } else {
      if (!isPlainObject(parsed.per100g)) {
        skippedInvalid += 1;
        continue;
      }
      const foodId = typeof parsed.id === "string" ? parsed.id : undefined;
      const barcode = typeof parsed.barcode === "string" ? parsed.barcode : undefined;
      sources.push(...(await applyExtendedNutrientsFromSources(parsed.per100g, 1, foodId, barcode)));
      if (maybeEstimateAlcoholForCustomFood(parsed, parsed.per100g)) {
        sources.push("alcoholEstimate");
      }
    }

    if (sources.length > 0) {
      pendingUpdates.push({
        ownerId,
        entityType: entityTypeRaw,
        recordId,
        payloadJson: JSON.stringify(parsed),
        existingClientUpdatedAt,
        scannedServerSeq,
        sources,
      });
    } else {
      unchanged += 1;
    }
  }

  const byEntityType = {
    food_entry: 0,
    saved_meal: 0,
    custom_food: 0,
  };
  const bySource = {
    staples: 0,
    localSqlite: 0,
    remoteOff: 0,
    alcoholEstimate: 0,
  };
  const affectedOwners = new Set<string>();
  let updated = 0;
  let skippedConflict = 0;
  let lastServerSeq: number;

  const recordAppliedUpdate = (update: PendingUpdate): void => {
    updated += 1;
    byEntityType[update.entityType] += 1;
    for (const source of update.sources) {
      bySource[source] += 1;
    }
    affectedOwners.add(update.ownerId);
  };

  if (apply && pendingUpdates.length > 0) {
    const tx = await client.transaction("write");
    try {
      const startingSeq = await readCurrentServerSeq(tx);
      let nextSeq = startingSeq;
      let highestWrittenSeq = startingSeq;

      for (let offset = 0; offset < pendingUpdates.length; offset += WRITE_BATCH_CHUNK_SIZE) {
        const chunk = pendingUpdates.slice(offset, offset + WRITE_BATCH_CHUNK_SIZE);
        const chunkSeqs: number[] = [];
        const chunkStatements: InStatement[] = [];

        for (const update of chunk) {
          nextSeq += 1;
          chunkSeqs.push(nextSeq);
          const stampedClientUpdatedAt = computeStampedClientUpdatedAt(update.existingClientUpdatedAt, nowIso);
          chunkStatements.push({
            sql: `UPDATE sync_records
                  SET payload_json = ?,
                      client_updated_at = ?,
                      server_seq = ?,
                      device_id = ?,
                      updated_at = ?
                  WHERE owner_id = ?
                    AND entity_type = ?
                    AND record_id = ?
                    AND op = 'upsert'
                    AND server_seq = ?`,
            args: [
              update.payloadJson,
              stampedClientUpdatedAt,
              nextSeq,
              BACKFILL_DEVICE_ID,
              nowIso,
              update.ownerId,
              update.entityType,
              update.recordId,
              update.scannedServerSeq,
            ],
          });
        }

        const results = await tx.batch(chunkStatements);
        for (let i = 0; i < chunk.length; i += 1) {
          const update = chunk[i];
          const seq = chunkSeqs[i];
          const rowsAffected = results[i]?.rowsAffected ?? 0;
          if (update && seq !== undefined && rowsAffected > 0) {
            recordAppliedUpdate(update);
            highestWrittenSeq = seq;
          } else {
            skippedConflict += 1;
          }
        }
      }

      if (highestWrittenSeq > startingSeq) {
        await tx.execute({
          sql: `INSERT INTO sync_meta (key, value) VALUES (?, ?)
                ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
          args: [META_LAST_SERVER_SEQ_KEY, String(highestWrittenSeq)],
        });
      }

      await tx.commit();
      lastServerSeq = highestWrittenSeq;
    } catch (error) {
      await tx.rollback();
      throw error;
    } finally {
      tx.close();
    }
  } else {
    for (const update of pendingUpdates) {
      recordAppliedUpdate(update);
    }
    lastServerSeq = await readCurrentServerSeq(client);
  }

  return {
    apply,
    scanned: rowsResult.rows.length,
    updated,
    unchanged,
    skippedInvalid,
    skippedConflict,
    remoteFailed,
    byEntityType,
    bySource,
    ownersAffected: affectedOwners.size,
    lastServerSeq,
  };
}
