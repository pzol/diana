import crypto from "node:crypto";
import type { Client, InStatement } from "@libsql/client";
import type { AuthUser, DeleteAccountResponse, GoogleAuthExchangeResponse } from "@diana/contracts";
import type { VerifiedGoogleIdentity } from "./googleAuth";
import { DELETED_OWNERS_SCHEMA_SQL, ensureLocalSqlitePragmas, hashOwnerId } from "./syncDb";

export const SESSION_TOKEN_PREFIX = "diana_sess_";
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;

const AUTH_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS owner_accounts (
    google_sub TEXT PRIMARY KEY,
    owner_id TEXT UNIQUE NOT NULL,
    email TEXT NOT NULL,
    name TEXT,
    picture TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    google_sub TEXT NOT NULL,
    device_id TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_auth_sessions_owner_id ON auth_sessions (owner_id)`,
  DELETED_OWNERS_SCHEMA_SQL,
] as const;

const initializedAuthClients = new WeakMap<Client, Promise<void>>();

export async function ensureAuthSchema(client: Client): Promise<void> {
  let initPromise = initializedAuthClients.get(client);
  if (!initPromise) {
    initPromise = (async () => {
      // Shared with ensureSyncSchema: runs at most once per client and is skipped on Turso.
      await ensureLocalSqlitePragmas(client);
      await client.batch(
        AUTH_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
    })();
    initializedAuthClients.set(client, initPromise);
    initPromise.catch(() => {
      initializedAuthClients.delete(client);
    });
  }
  await initPromise;
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : null;
}

function timingSafeMatches(expected: string, provided: string): boolean {
  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

export interface BindGoogleAccountOptions {
  currentOwnerId?: string;
  deviceId?: string;
  now?: Date;
}

export async function bindGoogleAccountAndCreateSession(
  client: Client,
  identity: VerifiedGoogleIdentity,
  opts?: BindGoogleAccountOptions,
): Promise<GoogleAuthExchangeResponse> {
  await ensureAuthSchema(client);

  const nowDate = opts?.now ?? new Date();
  const nowIso = nowDate.toISOString();
  const expiresAt = new Date(nowDate.getTime() + SESSION_TTL_MS).toISOString();
  const sessionToken = `${SESSION_TOKEN_PREFIX}${crypto.randomBytes(32).toString("hex")}`;
  const tokenHash = hashSessionToken(sessionToken);

  const tx = await client.transaction("write");
  try {
    const candidateOwnerId = opts?.currentOwnerId?.trim();
    const { rows } = await tx.execute(
      candidateOwnerId
        ? {
            sql: `SELECT owner_id, google_sub, email, name AS display_name, picture AS avatar_url, created_at, 0 AS is_deleted
                  FROM owner_accounts WHERE google_sub = ? OR owner_id = ?
                  UNION ALL
                  SELECT ? AS owner_id, '' AS google_sub, '' AS email, NULL AS display_name, NULL AS avatar_url, '' AS created_at, 1 AS is_deleted
                  FROM deleted_owners WHERE owner_id_hash = ?`,
            args: [identity.sub, candidateOwnerId, candidateOwnerId, hashOwnerId(candidateOwnerId)],
          }
        : {
            sql: `SELECT owner_id, google_sub, email, name AS display_name, picture AS avatar_url, created_at, 0 AS is_deleted
                  FROM owner_accounts WHERE google_sub = ?`,
            args: [identity.sub],
          },
    );
    const existingRow = rows.find((row) => Number(row.is_deleted) === 0 && String(row.google_sub) === identity.sub);
    const candidateTaken = Boolean(candidateOwnerId) && rows.some((row) => String(row.owner_id) === candidateOwnerId);

    let ownerId: string;
    let boundAt: string;
    let adoptedExistingOwner: boolean;
    let accountWrite: InStatement;

    if (existingRow) {
      ownerId = String(existingRow.owner_id);
      boundAt = String(existingRow.created_at);
      adoptedExistingOwner = false;

      accountWrite = {
        sql: `UPDATE owner_accounts
              SET email = ?, name = ?, picture = ?, updated_at = ?
              WHERE google_sub = ?`,
        args: [identity.email, identity.name ?? null, identity.picture ?? null, nowIso, identity.sub],
      };
    } else {
      if (candidateOwnerId && !candidateTaken) {
        ownerId = candidateOwnerId;
        adoptedExistingOwner = true;
      } else {
        ownerId = crypto.randomUUID();
        adoptedExistingOwner = false;
      }
      boundAt = nowIso;

      accountWrite = {
        sql: `INSERT INTO owner_accounts (
                google_sub, owner_id, email, name, picture, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [identity.sub, ownerId, identity.email, identity.name ?? null, identity.picture ?? null, boundAt, nowIso],
      };
    }

    await tx.batch([
      accountWrite,
      {
        sql: `INSERT INTO auth_sessions (
                token_hash, owner_id, google_sub, device_id, expires_at, created_at, last_used_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [tokenHash, ownerId, identity.sub, opts?.deviceId ?? null, expiresAt, nowIso, nowIso],
      },
    ]);

    await tx.commit();

    return {
      ok: true,
      sessionToken,
      expiresAt,
      user: {
        ownerId,
        googleSub: identity.sub,
        email: identity.email,
        ...(identity.name ? { name: identity.name } : {}),
        ...(identity.picture ? { picture: identity.picture } : {}),
        boundAt,
      },
      adoptedExistingOwner,
    };
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

/**
 * Minimum age of `auth_sessions.last_used_at` before a successful lookup refreshes it. Keeps read-only
 * authenticated requests from turning into a DB write on every call.
 */
export const SESSION_LAST_USED_THROTTLE_MS = 5 * 60_000;

export interface GetAuthSessionOptions {
  /** Override the `last_used_at` refresh window (defaults to {@link SESSION_LAST_USED_THROTTLE_MS}). */
  lastUsedThrottleMs?: number;
}

export async function getAuthSessionByToken(
  client: Client,
  rawToken: string,
  now?: Date,
  opts?: GetAuthSessionOptions,
): Promise<AuthUser | null> {
  await ensureAuthSchema(client);

  if (!rawToken.startsWith(SESSION_TOKEN_PREFIX)) {
    return null;
  }

  const tokenHash = hashSessionToken(rawToken);
  const result = await client.execute({
    sql: `SELECT s.owner_id, s.google_sub, s.expires_at, s.last_used_at,
                 a.email, a.name, a.picture, a.created_at AS bound_at
          FROM auth_sessions s
          INNER JOIN owner_accounts a ON a.google_sub = s.google_sub
          WHERE s.token_hash = ?
          LIMIT 1`,
    args: [tokenHash],
  });

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  const nowDate = now ?? new Date();
  const expiresMs = Date.parse(String(row.expires_at));
  if (Number.isNaN(expiresMs) || expiresMs <= nowDate.getTime()) {
    return null;
  }

  const throttleMs = opts?.lastUsedThrottleMs ?? SESSION_LAST_USED_THROTTLE_MS;
  const lastUsedMs = row.last_used_at == null ? Number.NaN : Date.parse(String(row.last_used_at));
  if (Number.isNaN(lastUsedMs) || nowDate.getTime() - lastUsedMs >= throttleMs) {
    await client.execute({
      sql: `UPDATE auth_sessions SET last_used_at = ? WHERE token_hash = ?`,
      args: [nowDate.toISOString(), tokenHash],
    });
  }

  const name = row.name == null ? undefined : String(row.name);
  const picture = row.picture == null ? undefined : String(row.picture);

  return {
    ownerId: String(row.owner_id),
    googleSub: String(row.google_sub),
    email: String(row.email),
    ...(name ? { name } : {}),
    ...(picture ? { picture } : {}),
    boundAt: String(row.bound_at),
  };
}

export async function revokeAuthSession(client: Client, rawToken: string): Promise<boolean> {
  await ensureAuthSchema(client);

  if (!rawToken.startsWith(SESSION_TOKEN_PREFIX)) {
    return false;
  }

  const tokenHash = hashSessionToken(rawToken);
  const result = await client.execute({
    sql: `DELETE FROM auth_sessions WHERE token_hash = ?`,
    args: [tokenHash],
  });
  return result.rowsAffected > 0;
}

type DeleteCountKey = "syncRecords" | "syncDevices" | "authSessions" | "oauthTokens" | "sharedMeals";

interface AccountDeleteTarget {
  table: string;
  ownerColumn: string;
  countKey?: DeleteCountKey;
  optional?: boolean;
}

const ACCOUNT_DELETE_TARGETS: readonly AccountDeleteTarget[] = [
  { table: "owner_accounts", ownerColumn: "owner_id" },
  { table: "auth_sessions", ownerColumn: "owner_id", countKey: "authSessions" },
  { table: "owner_identities", ownerColumn: "owner_id", optional: true },
  { table: "sync_records", ownerColumn: "owner_id", countKey: "syncRecords", optional: true },
  { table: "sync_devices", ownerColumn: "owner_id", countKey: "syncDevices", optional: true },
  { table: "oauth_auth_codes", ownerColumn: "owner_id", countKey: "oauthTokens", optional: true },
  { table: "oauth_access_tokens", ownerColumn: "owner_id", countKey: "oauthTokens", optional: true },
  { table: "oauth_refresh_tokens", ownerColumn: "owner_id", countKey: "oauthTokens", optional: true },
  { table: "shared_meals", ownerColumn: "created_by_owner_id", countKey: "sharedMeals", optional: true },
];

export async function deleteAccountByOwnerId(client: Client, ownerId: string): Promise<DeleteAccountResponse> {
  await ensureAuthSchema(client);

  const tx = await client.transaction("write");
  try {
    const optionalTables = ACCOUNT_DELETE_TARGETS.filter((t) => t.optional).map((t) => t.table);
    const placeholders = optionalTables.map(() => "?").join(", ");
    const tableResult = await tx.execute({
      sql: `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${placeholders})`,
      args: optionalTables,
    });
    const existingTables = new Set(tableResult.rows.map((row) => String(row.name)));

    const deleteStatements: Array<{ countKey?: DeleteCountKey; stmt: InStatement }> = [];
    for (const target of ACCOUNT_DELETE_TARGETS) {
      if (target.optional && !existingTables.has(target.table)) {
        continue;
      }
      deleteStatements.push({
        ...(target.countKey ? { countKey: target.countKey } : {}),
        stmt: { sql: `DELETE FROM ${target.table} WHERE ${target.ownerColumn} = ?`, args: [ownerId] },
      });
    }

    const tombstoneStmt: InStatement = {
      sql: `INSERT OR REPLACE INTO deleted_owners (owner_id_hash, deleted_at) VALUES (?, ?)`,
      args: [hashOwnerId(ownerId), new Date().toISOString()],
    };

    const results = await tx.batch([...deleteStatements.map((entry) => entry.stmt), tombstoneStmt]);
    await tx.commit();

    const deleted: Record<DeleteCountKey, number> = {
      syncRecords: 0,
      syncDevices: 0,
      authSessions: 0,
      oauthTokens: 0,
      sharedMeals: 0,
    };

    for (let i = 0; i < deleteStatements.length; i++) {
      const entry = deleteStatements[i];
      const result = results[i];
      if (entry?.countKey && result) {
        deleted[entry.countKey] += result.rowsAffected;
      }
    }

    return {
      ok: true,
      deletedOwnerId: ownerId,
      deleted,
    };
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

export async function isOwnerDeleted(client: Client, ownerId: string): Promise<boolean> {
  await ensureAuthSchema(client);

  const result = await client.execute({
    sql: `SELECT 1 FROM deleted_owners WHERE owner_id_hash = ? LIMIT 1`,
    args: [hashOwnerId(ownerId)],
  });
  return result.rows.length > 0;
}

export async function isOwnerBound(client: Client, ownerId: string): Promise<boolean> {
  await ensureAuthSchema(client);

  const result = await client.execute({
    sql: `SELECT 1 FROM owner_accounts WHERE owner_id = ? LIMIT 1`,
    args: [ownerId],
  });
  return result.rows.length > 0;
}

export type SyncAuthResult =
  | { ok: true; mode: "session" | "admin" | "anonymous"; ownerId?: string }
  | { ok: false; status: 401 | 403; error: string };

export async function authorizeSyncRequest(
  client: Client,
  request: Request,
  targetOwnerId?: string,
): Promise<SyncAuthResult> {
  const bearerToken = extractBearerToken(request);
  const adminToken = process.env.DIANA_SYNC_TOKEN?.trim() || undefined;

  if (bearerToken) {
    if (bearerToken.startsWith(SESSION_TOKEN_PREFIX)) {
      const session = await getAuthSessionByToken(client, bearerToken);
      if (!session) {
        return { ok: false, status: 401, error: "Invalid or expired session token" };
      }
      if (targetOwnerId && targetOwnerId !== session.ownerId) {
        return { ok: false, status: 403, error: "Forbidden: session does not match target ownerId" };
      }
      return { ok: true, mode: "session", ownerId: session.ownerId };
    }

    if (adminToken && timingSafeMatches(adminToken, bearerToken)) {
      return { ok: true, mode: "admin" };
    }

    return { ok: false, status: 401, error: "Unauthorized" };
  }

  if (process.env.DIANA_REQUIRE_AUTH === "true") {
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  if (targetOwnerId && (await isOwnerDeleted(client, targetOwnerId))) {
    return { ok: false, status: 401, error: "Account has been deleted" };
  }

  if (targetOwnerId && (await isOwnerBound(client, targetOwnerId))) {
    return { ok: false, status: 401, error: "Authentication required for bound owner" };
  }

  return { ok: true, mode: "anonymous" };
}
