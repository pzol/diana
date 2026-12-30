import crypto from "node:crypto";
import type { Client } from "@libsql/client";
import { buildShareDeepLink, SharedMealPayloadSchema, ShareIdSchema, type SharedMealPayload } from "@diana/contracts";

const SHARE_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS shared_meals (
    share_id TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    created_by_owner_id TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shared_meals_created_at ON shared_meals (created_at)`,
] as const;

const initializedShareClients = new WeakMap<Client, Promise<void>>();

export async function ensureShareSchema(client: Client): Promise<void> {
  let pending = initializedShareClients.get(client);
  if (!pending) {
    pending = (async () => {
      for (const sql of SHARE_SCHEMA_STATEMENTS) {
        await client.execute(sql);
      }
    })();
    initializedShareClients.set(client, pending);
  }
  try {
    await pending;
  } catch (err) {
    initializedShareClients.delete(client);
    throw err;
  }
}

export function generateOpaqueShareId(): string {
  // 16 bytes = 128 bits of CSPRNG entropy -> 22 URL-safe base64url characters.
  return crypto.randomBytes(16).toString("base64url");
}

export interface CreatedShareRecord {
  shareId: string;
  url: string;
  createdAt: string;
}

export interface FetchedShareRecord {
  shareId: string;
  meal: SharedMealPayload;
  createdAt: string;
}

export function buildInsertSharedMealStatement(params: {
  shareId: string;
  meal: SharedMealPayload;
  createdByOwnerId?: string | null;
  createdAt: string;
}): { sql: string; args: [string, string, string | null, string] } {
  return {
    sql: `INSERT INTO shared_meals (share_id, payload_json, created_by_owner_id, created_at)
          VALUES (?, ?, ?, ?)`,
    args: [params.shareId, JSON.stringify(params.meal), params.createdByOwnerId ?? null, params.createdAt],
  };
}

export async function createSharedMeal(
  client: Client,
  rawMeal: SharedMealPayload,
  options?: { createdByOwnerId?: string; nowIso?: string },
): Promise<CreatedShareRecord> {
  await ensureShareSchema(client);
  const meal = SharedMealPayloadSchema.parse(rawMeal);
  const shareId = generateOpaqueShareId();
  const createdAt = options?.nowIso ?? new Date().toISOString();

  await client.execute(
    buildInsertSharedMealStatement({
      shareId,
      meal,
      createdByOwnerId: options?.createdByOwnerId ?? null,
      createdAt,
    }),
  );

  return {
    shareId,
    url: buildShareDeepLink(shareId),
    createdAt,
  };
}

export async function getSharedMeal(client: Client, rawShareId: string): Promise<FetchedShareRecord | null> {
  const parsedId = ShareIdSchema.safeParse(rawShareId);
  if (!parsedId.success) {
    return null;
  }

  await ensureShareSchema(client);
  const res = await client.execute({
    sql: `SELECT share_id, payload_json, created_at
          FROM shared_meals
          WHERE share_id = ?
          LIMIT 1`,
    args: [parsedId.data],
  });

  const row = res.rows[0];
  if (!row) return null;

  const payloadJson = typeof row.payload_json === "string" ? row.payload_json : null;
  const createdAt = typeof row.created_at === "string" ? row.created_at : null;
  if (!payloadJson || !createdAt) return null;

  let decoded: unknown;
  try {
    decoded = JSON.parse(payloadJson);
  } catch {
    return null;
  }

  const parsedMeal = SharedMealPayloadSchema.safeParse(decoded);
  if (!parsedMeal.success) return null;

  return {
    shareId: parsedId.data,
    meal: parsedMeal.data,
    createdAt,
  };
}
