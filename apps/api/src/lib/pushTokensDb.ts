import type { Client, Row } from "@libsql/client";
import {
  ApnsEnvironmentSchema,
  PushPlatformSchema,
  RegisterPushTokenRequestSchema,
  type ApnsEnvironment,
  type PushPlatform,
  type RegisterPushTokenRequest,
} from "@diana/contracts";
import { ensureAuthSchema } from "./authDb";
import { optionalNonEmptyString } from "./friendsDb";
import { ensureLocalSqlitePragmas, hashOwnerId } from "./syncDb";

export const MAX_PUSH_TOKENS_PER_OWNER = 20;

export interface StoredPushDeviceToken {
  token: string;
  ownerId: string;
  platform: PushPlatform;
  apnsEnvironment?: ApnsEnvironment;
  deviceId?: string;
  appVersion?: string;
  createdAt: string;
  updatedAt: string;
}

const PUSH_TOKENS_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS push_device_tokens (
    token TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    apns_environment TEXT,
    device_id TEXT,
    app_version TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_push_device_tokens_owner_updated
    ON push_device_tokens (owner_id, updated_at DESC)`,
] as const;

const initializedPushTokenClients = new WeakMap<Client, Promise<void>>();

export async function ensurePushTokensSchema(client: Client): Promise<void> {
  let pending = initializedPushTokenClients.get(client);
  if (!pending) {
    pending = (async () => {
      await ensureLocalSqlitePragmas(client);
      await client.batch(
        PUSH_TOKENS_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
    })();
    initializedPushTokenClients.set(client, pending);
    pending.catch(() => {
      initializedPushTokenClients.delete(client);
    });
  }
  await pending;
}

function rowToStoredPushDeviceToken(row: Row): StoredPushDeviceToken | null {
  const platformParsed = PushPlatformSchema.safeParse(row.platform);
  if (!platformParsed.success) {
    return null;
  }

  const token = optionalNonEmptyString(row.token);
  const ownerId = optionalNonEmptyString(row.owner_id);
  const createdAt = optionalNonEmptyString(row.created_at);
  const updatedAt = optionalNonEmptyString(row.updated_at);
  if (!token || !ownerId || !createdAt || !updatedAt) {
    return null;
  }

  const apnsParsed =
    platformParsed.data === "ios" ? ApnsEnvironmentSchema.safeParse(row.apns_environment) : { success: false as const };
  const deviceId = optionalNonEmptyString(row.device_id);
  const appVersion = optionalNonEmptyString(row.app_version);

  return {
    token,
    ownerId,
    platform: platformParsed.data,
    ...(apnsParsed.success ? { apnsEnvironment: apnsParsed.data } : {}),
    ...(deviceId !== undefined ? { deviceId } : {}),
    ...(appVersion !== undefined ? { appVersion } : {}),
    createdAt,
    updatedAt,
  };
}

export async function upsertPushDeviceToken(
  client: Client,
  ownerId: string,
  input: RegisterPushTokenRequest,
  opts?: { nowIso?: string },
): Promise<void> {
  const validated = RegisterPushTokenRequestSchema.parse(input);
  await Promise.all([ensurePushTokensSchema(client), ensureAuthSchema(client)]);

  const nowIso = opts?.nowIso ?? new Date().toISOString();
  const apnsEnvironment = validated.platform === "ios" ? (validated.apnsEnvironment ?? null) : null;
  const ownerHash = hashOwnerId(ownerId);

  const tx = await client.transaction("write");
  try {
    const deletedCheck = await tx.execute({
      sql: `SELECT 1 FROM deleted_owners WHERE owner_id_hash = ? LIMIT 1`,
      args: [ownerHash],
    });
    if (deletedCheck.rows.length > 0) {
      await tx.commit();
      return;
    }

    await tx.batch([
      {
        sql: `INSERT INTO push_device_tokens (
                token, owner_id, platform, apns_environment, device_id, app_version, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(token) DO UPDATE SET
                owner_id = excluded.owner_id,
                platform = excluded.platform,
                apns_environment = excluded.apns_environment,
                device_id = excluded.device_id,
                app_version = excluded.app_version,
                updated_at = excluded.updated_at`,
        args: [
          validated.token,
          ownerId,
          validated.platform,
          apnsEnvironment,
          validated.deviceId ?? null,
          validated.appVersion ?? null,
          nowIso,
          nowIso,
        ],
      },
      {
        sql: `DELETE FROM push_device_tokens
              WHERE token IN (
                SELECT token FROM push_device_tokens
                WHERE owner_id = ?
                ORDER BY updated_at DESC, token DESC
                LIMIT -1 OFFSET ?
              )`,
        args: [ownerId, MAX_PUSH_TOKENS_PER_OWNER],
      },
    ]);
    await tx.commit();
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

export async function deletePushDeviceToken(client: Client, ownerId: string, token: string): Promise<boolean> {
  const trimmedToken = token.trim();
  if (!trimmedToken) {
    return false;
  }

  await ensurePushTokensSchema(client);
  const res = await client.execute({
    sql: `DELETE FROM push_device_tokens WHERE token = ? AND owner_id = ?`,
    args: [trimmedToken, ownerId],
  });
  return res.rowsAffected > 0;
}

export async function listPushDeviceTokensForOwner(client: Client, ownerId: string): Promise<StoredPushDeviceToken[]> {
  await ensurePushTokensSchema(client);

  const res = await client.execute({
    sql: `SELECT token, owner_id, platform, apns_environment, device_id, app_version, created_at, updated_at
          FROM push_device_tokens
          WHERE owner_id = ?
          ORDER BY updated_at DESC, token DESC
          LIMIT ?`,
    args: [ownerId, MAX_PUSH_TOKENS_PER_OWNER],
  });

  const tokens: StoredPushDeviceToken[] = [];
  for (const row of res.rows) {
    const parsed = rowToStoredPushDeviceToken(row);
    if (parsed) {
      tokens.push(parsed);
    }
  }
  return tokens;
}

export async function deletePushDeviceTokensByTokens(client: Client, tokens: readonly string[]): Promise<number> {
  const uniqueTokens = Array.from(new Set(tokens.map((t) => t.trim()).filter((t) => t.length > 0)));
  if (uniqueTokens.length === 0) {
    return 0;
  }

  await ensurePushTokensSchema(client);
  const placeholders = uniqueTokens.map(() => "?").join(", ");
  const res = await client.execute({
    sql: `DELETE FROM push_device_tokens WHERE token IN (${placeholders})`,
    args: uniqueTokens,
  });
  return res.rowsAffected;
}
