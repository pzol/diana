import crypto from "node:crypto";
import type { Client, InStatement } from "@libsql/client";
import type {
  AuthExchangeResponse,
  AuthProvider,
  AuthUser,
  DeleteAccountResponse,
  GoogleAuthExchangeResponse,
} from "@diana/contracts";
import type { VerifiedGoogleIdentity } from "./googleAuth";
import { ensureAiCreditsSchema, hashProviderIdentityForCredits } from "./aiCreditsDb";
import { timingSafeEqualString } from "./jwksAuth";
import { DELETED_OWNERS_SCHEMA_SQL, DeletedOwnerError, ensureLocalSqlitePragmas, hashOwnerId } from "./syncDb";

export const SESSION_TOKEN_PREFIX = "diana_sess_";
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export class AuthConflictError extends Error {
  readonly status = 409 as const;

  constructor(message: string) {
    super(message);
    this.name = "AuthConflictError";
  }
}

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
  `CREATE TABLE IF NOT EXISTS owner_identities (
    provider TEXT NOT NULL,
    provider_sub TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    email TEXT,
    name TEXT,
    picture TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (provider, provider_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_owner_identities_owner_id ON owner_identities (owner_id)`,
  `INSERT OR IGNORE INTO owner_identities (
    provider, provider_sub, owner_id, email, name, picture, created_at, updated_at
  )
  SELECT 'google', google_sub, owner_id, email, name, picture, created_at, updated_at
  FROM owner_accounts`,
  // auth_sessions keeps the `google_sub` column name as the provider subject storage alongside `provider`
  // so existing Google session rows remain valid without table recreation.
  `CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'google',
    google_sub TEXT NOT NULL,
    device_id TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_auth_sessions_owner_id ON auth_sessions (owner_id)`,
  DELETED_OWNERS_SCHEMA_SQL,
  // Must stay last: its result tells ensureAuthSchema whether the legacy provider column migration is needed.
  `SELECT 1 AS present FROM pragma_table_info('auth_sessions') WHERE name = 'provider'`,
] as const;

const initializedAuthClients = new WeakMap<Client, Promise<void>>();

export async function ensureAuthSchema(client: Client): Promise<void> {
  let initPromise = initializedAuthClients.get(client);
  if (!initPromise) {
    initPromise = (async () => {
      // Shared with ensureSyncSchema: runs at most once per client and is skipped on Turso.
      await ensureLocalSqlitePragmas(client);
      const results = await client.batch(
        AUTH_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
      const providerCheck = results[results.length - 1];
      if (!providerCheck || providerCheck.rows.length === 0) {
        try {
          await client.execute(`ALTER TABLE auth_sessions ADD COLUMN provider TEXT NOT NULL DEFAULT 'google'`);
        } catch (error) {
          // A concurrent cold start may have added the column between our check and the ALTER.
          if (!/duplicate column/i.test(String(error))) {
            throw error;
          }
        }
      }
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

function normalizeOptionalString(value: unknown): string | undefined {
  if (value == null) return undefined;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseProvider(value: unknown): AuthProvider {
  return value === "apple" ? "apple" : "google";
}

function buildAuthUser(params: {
  ownerId: string;
  provider: AuthProvider;
  providerSub: string;
  email?: string;
  name?: string;
  picture?: string;
  boundAt: string;
}): AuthUser {
  return {
    ownerId: params.ownerId,
    provider: params.provider,
    providerSub: params.providerSub,
    ...(params.provider === "google" ? { googleSub: params.providerSub } : { appleSub: params.providerSub }),
    ...(params.email ? { email: params.email } : {}),
    ...(params.name ? { name: params.name } : {}),
    ...(params.picture ? { picture: params.picture } : {}),
    boundAt: params.boundAt,
  };
}

export interface VerifiedProviderIdentity {
  provider: AuthProvider;
  sub: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface BindProviderAccountOptions {
  currentOwnerId?: string;
  authenticatedOwnerId?: string;
  deviceId?: string;
  now?: Date;
}

export type BindGoogleAccountOptions = BindProviderAccountOptions;

export async function bindProviderAccountAndCreateSession(
  client: Client,
  identity: VerifiedProviderIdentity,
  opts?: BindProviderAccountOptions,
): Promise<AuthExchangeResponse> {
  await ensureAuthSchema(client);

  const nowDate = opts?.now ?? new Date();
  const nowIso = nowDate.toISOString();
  const expiresAt = new Date(nowDate.getTime() + SESSION_TTL_MS).toISOString();
  const sessionToken = `${SESSION_TOKEN_PREFIX}${crypto.randomBytes(32).toString("hex")}`;
  const tokenHash = hashSessionToken(sessionToken);

  const tx = await client.transaction("write");
  try {
    const candidateOwnerId = opts?.currentOwnerId?.trim() || undefined;
    const authenticatedOwnerId = opts?.authenticatedOwnerId?.trim() || undefined;

    const queryParts: string[] = [
      `SELECT provider, provider_sub, owner_id, email, name, picture, created_at, 0 AS is_deleted
       FROM owner_identities
       WHERE (provider = ? AND provider_sub = ?)${candidateOwnerId ? " OR owner_id = ?" : ""}`,
    ];
    const queryArgs: string[] = candidateOwnerId
      ? [identity.provider, identity.sub, candidateOwnerId]
      : [identity.provider, identity.sub];

    const ownerIdsToCheckDeleted = new Set<string>();
    if (candidateOwnerId) ownerIdsToCheckDeleted.add(candidateOwnerId);
    if (authenticatedOwnerId) ownerIdsToCheckDeleted.add(authenticatedOwnerId);

    for (const checkOwnerId of ownerIdsToCheckDeleted) {
      queryParts.push(
        `SELECT '' AS provider, '' AS provider_sub, ? AS owner_id, NULL AS email, NULL AS name, NULL AS picture, '' AS created_at, 1 AS is_deleted
         FROM deleted_owners
         WHERE owner_id_hash = ?`,
      );
      queryArgs.push(checkOwnerId, hashOwnerId(checkOwnerId));
    }

    const { rows } = await tx.execute({
      sql: queryParts.join("\nUNION ALL\n"),
      args: queryArgs,
    });

    if (
      authenticatedOwnerId &&
      rows.some((row) => Number(row.is_deleted) === 1 && String(row.owner_id) === authenticatedOwnerId)
    ) {
      throw new DeletedOwnerError(authenticatedOwnerId);
    }

    const existingRow = rows.find(
      (row) =>
        Number(row.is_deleted) === 0 &&
        String(row.provider) === identity.provider &&
        String(row.provider_sub) === identity.sub,
    );
    const candidateTaken = Boolean(candidateOwnerId && rows.some((row) => String(row.owner_id) === candidateOwnerId));

    const incomingEmail = normalizeOptionalString(identity.email);
    const incomingName = normalizeOptionalString(identity.name);
    const incomingPicture = normalizeOptionalString(identity.picture);

    let ownerId: string;
    let boundAt: string;
    let adoptedExistingOwner: boolean;
    let resolvedEmail: string | undefined;
    let resolvedName: string | undefined;
    let resolvedPicture: string | undefined;
    const statements: InStatement[] = [];

    if (existingRow) {
      const existingOwnerId = String(existingRow.owner_id);
      if (authenticatedOwnerId && existingOwnerId !== authenticatedOwnerId) {
        throw new AuthConflictError("This account is already linked to a different Diana owner");
      }

      ownerId = existingOwnerId;
      boundAt = String(existingRow.created_at);
      adoptedExistingOwner = false;

      // Preserve stored profile fields when a provider (notably Apple on repeat sign-ins) omits them.
      resolvedEmail = incomingEmail ?? normalizeOptionalString(existingRow.email);
      resolvedName = incomingName ?? normalizeOptionalString(existingRow.name);
      resolvedPicture = incomingPicture ?? normalizeOptionalString(existingRow.picture);

      statements.push({
        sql: `UPDATE owner_identities
              SET email = ?, name = ?, picture = ?, updated_at = ?
              WHERE provider = ? AND provider_sub = ?`,
        args: [
          resolvedEmail ?? null,
          resolvedName ?? null,
          resolvedPicture ?? null,
          nowIso,
          identity.provider,
          identity.sub,
        ],
      });
    } else {
      if (authenticatedOwnerId) {
        ownerId = authenticatedOwnerId;
        adoptedExistingOwner = true;
      } else if (candidateOwnerId && !candidateTaken) {
        ownerId = candidateOwnerId;
        adoptedExistingOwner = true;
      } else {
        ownerId = crypto.randomUUID();
        adoptedExistingOwner = false;
      }
      boundAt = nowIso;
      resolvedEmail = incomingEmail;
      resolvedName = incomingName;
      resolvedPicture = incomingPicture;

      statements.push({
        sql: `INSERT INTO owner_identities (
                provider, provider_sub, owner_id, email, name, picture, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          identity.provider,
          identity.sub,
          ownerId,
          resolvedEmail ?? null,
          resolvedName ?? null,
          resolvedPicture ?? null,
          boundAt,
          nowIso,
        ],
      });
    }

    statements.push({
      sql: `INSERT INTO auth_sessions (
              token_hash, owner_id, provider, google_sub, device_id, expires_at, created_at, last_used_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [tokenHash, ownerId, identity.provider, identity.sub, opts?.deviceId ?? null, expiresAt, nowIso, nowIso],
    });

    await tx.batch(statements);
    await tx.commit();

    return {
      ok: true,
      sessionToken,
      expiresAt,
      user: buildAuthUser({
        ownerId,
        provider: identity.provider,
        providerSub: identity.sub,
        email: resolvedEmail,
        name: resolvedName,
        picture: resolvedPicture,
        boundAt,
      }),
      adoptedExistingOwner,
    };
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

export async function bindGoogleAccountAndCreateSession(
  client: Client,
  identity: VerifiedGoogleIdentity,
  opts?: BindGoogleAccountOptions,
): Promise<GoogleAuthExchangeResponse> {
  return bindProviderAccountAndCreateSession(
    client,
    {
      provider: "google",
      sub: identity.sub,
      email: identity.email,
      name: identity.name,
      picture: identity.picture,
    },
    opts,
  );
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
    sql: `SELECT s.owner_id, s.provider, s.google_sub AS provider_sub, s.expires_at, s.last_used_at,
                 a.email, a.name, a.picture, a.created_at AS bound_at
          FROM auth_sessions s
          INNER JOIN owner_identities a ON a.provider = s.provider AND a.provider_sub = s.google_sub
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

  const provider = parseProvider(row.provider);
  const providerSub = String(row.provider_sub);
  const email = normalizeOptionalString(row.email);
  const name = normalizeOptionalString(row.name);
  const picture = normalizeOptionalString(row.picture);

  return buildAuthUser({
    ownerId: String(row.owner_id),
    provider,
    providerSub,
    email,
    name,
    picture,
    boundAt: String(row.bound_at),
  });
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
  { table: "owner_identities", ownerColumn: "owner_id" },
  { table: "auth_sessions", ownerColumn: "owner_id", countKey: "authSessions" },
  { table: "sync_records", ownerColumn: "owner_id", countKey: "syncRecords", optional: true },
  { table: "sync_devices", ownerColumn: "owner_id", countKey: "syncDevices", optional: true },
  { table: "oauth_auth_codes", ownerColumn: "owner_id", countKey: "oauthTokens", optional: true },
  { table: "oauth_access_tokens", ownerColumn: "owner_id", countKey: "oauthTokens", optional: true },
  { table: "oauth_refresh_tokens", ownerColumn: "owner_id", countKey: "oauthTokens", optional: true },
  { table: "shared_meals", ownerColumn: "created_by_owner_id", countKey: "sharedMeals", optional: true },
  { table: "ai_credit_requests", ownerColumn: "owner_id", optional: true },
  { table: "ai_credit_ledger", ownerColumn: "owner_id", optional: true },
  { table: "ai_credit_accounts", ownerColumn: "owner_id", optional: true },
  { table: "leaderboard_entries", ownerColumn: "owner_id", optional: true },
  { table: "shopping_list_shares", ownerColumn: "owner_id", optional: true },
  { table: "shopping_list_shares", ownerColumn: "member_owner_id", optional: true },
  { table: "shared_shopping_lists", ownerColumn: "owner_id", optional: true },
  { table: "shared_shopping_owner_state", ownerColumn: "owner_id", optional: true },
  { table: "friendships", ownerColumn: "requester_owner_id", optional: true },
  { table: "friendships", ownerColumn: "recipient_owner_id", optional: true },
  { table: "friend_invite_links", ownerColumn: "creator_owner_id", optional: true },
  { table: "friend_invite_links", ownerColumn: "used_by_owner_id", optional: true },
  { table: "in_app_notifications", ownerColumn: "recipient_owner_id", optional: true },
  { table: "in_app_notifications", ownerColumn: "sender_owner_id", optional: true },
  { table: "push_device_tokens", ownerColumn: "owner_id", optional: true },
];

export async function deleteAccountByOwnerId(client: Client, ownerId: string): Promise<DeleteAccountResponse> {
  await ensureAuthSchema(client);
  await ensureAiCreditsSchema(client);

  const tx = await client.transaction("write");
  try {
    const nowIso = new Date().toISOString();

    const optionalTables = Array.from(new Set(ACCOUNT_DELETE_TARGETS.filter((t) => t.optional).map((t) => t.table)));
    const placeholders = optionalTables.map(() => "?").join(", ");
    const tableResult = await tx.execute({
      sql: `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${placeholders})`,
      args: optionalTables,
    });
    const existingTables = new Set(tableResult.rows.map((row) => String(row.name)));

    const claimStatements: InStatement[] = [];
    if (existingTables.has("ai_credit_accounts")) {
      const creditAccountRes = await tx.execute({
        sql: `SELECT 1 FROM ai_credit_accounts WHERE owner_id = ? AND total_granted > 0 LIMIT 1`,
        args: [ownerId],
      });
      if (creditAccountRes.rows.length > 0) {
        const identitiesResult = await tx.execute({
          sql: `SELECT provider, provider_sub FROM owner_identities WHERE owner_id = ?`,
          args: [ownerId],
        });
        for (const row of identitiesResult.rows) {
          const identityHash = hashProviderIdentityForCredits(String(row.provider), String(row.provider_sub));
          claimStatements.push({
            sql: `INSERT OR IGNORE INTO ai_starter_grant_claims (identity_hash, claimed_at) VALUES (?, ?)`,
            args: [identityHash, nowIso],
          });
        }
      }
    }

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
      args: [hashOwnerId(ownerId), nowIso],
    };

    const results = await tx.batch([...deleteStatements.map((entry) => entry.stmt), ...claimStatements, tombstoneStmt]);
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
    sql: `SELECT 1 FROM owner_identities WHERE owner_id = ? LIMIT 1`,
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

    if (adminToken && timingSafeEqualString(adminToken, bearerToken)) {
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
