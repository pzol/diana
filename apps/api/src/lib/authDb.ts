import crypto from "node:crypto";
import type { Client } from "@libsql/client";
import type { AuthUser, GoogleAuthExchangeResponse } from "@diana/contracts";
import type { VerifiedGoogleIdentity } from "./googleAuth";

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
] as const;

const initializedAuthClients = new WeakMap<Client, Promise<void>>();

export async function ensureAuthSchema(client: Client): Promise<void> {
  let initPromise = initializedAuthClients.get(client);
  if (!initPromise) {
    initPromise = (async () => {
      try {
        await client.execute("PRAGMA busy_timeout = 5000");
        await client.execute("PRAGMA journal_mode = WAL");
      } catch {
        // Remote Turso / libSQL HTTP endpoints ignore or reject local SQLite pragmas.
      }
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
    const existingResult = await tx.execute({
      sql: `SELECT google_sub, owner_id, created_at FROM owner_accounts WHERE google_sub = ?`,
      args: [identity.sub],
    });
    const existingRow = existingResult.rows[0];

    let ownerId: string;
    let boundAt: string;
    let adoptedExistingOwner: boolean;

    if (existingRow) {
      ownerId = String(existingRow.owner_id);
      boundAt = String(existingRow.created_at);
      adoptedExistingOwner = false;

      await tx.execute({
        sql: `UPDATE owner_accounts
              SET email = ?, name = ?, picture = ?, updated_at = ?
              WHERE google_sub = ?`,
        args: [identity.email, identity.name ?? null, identity.picture ?? null, nowIso, identity.sub],
      });
    } else {
      const candidateOwnerId = opts?.currentOwnerId?.trim();
      let canAdoptCandidate = false;
      if (candidateOwnerId && candidateOwnerId.length > 0) {
        const ownerCheck = await tx.execute({
          sql: `SELECT google_sub FROM owner_accounts WHERE owner_id = ? LIMIT 1`,
          args: [candidateOwnerId],
        });
        canAdoptCandidate = ownerCheck.rows.length === 0;
      }

      if (canAdoptCandidate && candidateOwnerId) {
        ownerId = candidateOwnerId;
        adoptedExistingOwner = true;
      } else {
        ownerId = crypto.randomUUID();
        adoptedExistingOwner = false;
      }
      boundAt = nowIso;

      await tx.execute({
        sql: `INSERT INTO owner_accounts (
                google_sub, owner_id, email, name, picture, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [identity.sub, ownerId, identity.email, identity.name ?? null, identity.picture ?? null, boundAt, nowIso],
      });
    }

    await tx.execute({
      sql: `INSERT INTO auth_sessions (
              token_hash, owner_id, google_sub, device_id, expires_at, created_at, last_used_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [tokenHash, ownerId, identity.sub, opts?.deviceId ?? null, expiresAt, nowIso, nowIso],
    });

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

  if (targetOwnerId && (await isOwnerBound(client, targetOwnerId))) {
    return { ok: false, status: 401, error: "Authentication required for bound owner" };
  }

  return { ok: true, mode: "anonymous" };
}
