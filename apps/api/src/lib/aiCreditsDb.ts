import crypto from "node:crypto";
import type { Client, Transaction } from "@libsql/client";
import { AI_DEFAULT_INITIAL_FREE_CREDITS, clampTzOffsetMinutes, type AiCreditsDailyUsagePoint } from "@diana/contracts";
import { ensureLocalSqlitePragmas } from "./syncDb";

const AI_CREDITS_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS ai_credit_accounts (
    owner_id TEXT PRIMARY KEY,
    balance INTEGER NOT NULL,
    total_granted INTEGER NOT NULL,
    total_spent INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_credit_ledger (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    delta INTEGER NOT NULL,
    reason TEXT NOT NULL,
    ref_id TEXT,
    revenue_usd REAL NOT NULL DEFAULT 0,
    balance_after INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_credit_ledger_ref_id
   ON ai_credit_ledger(ref_id) WHERE ref_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_ai_credit_ledger_owner_created
   ON ai_credit_ledger(owner_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_credit_ledger_created
   ON ai_credit_ledger(created_at)`,
  `CREATE TABLE IF NOT EXISTS ai_starter_grant_claims (
    identity_hash TEXT PRIMARY KEY,
    claimed_at TEXT NOT NULL
  )`,
] as const;

const initializedAiCreditsClients = new WeakMap<Client, Promise<void>>();
const clientTxQueues = new WeakMap<Client, Promise<void>>();

function isStaleLibsqlCommitError(error: unknown): boolean {
  return error instanceof Error && /cannot commit transaction - SQL statements in progress/i.test(error.message);
}

async function withWriteTransaction<T>(client: Client, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  const previous = clientTxQueues.get(client) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  clientTxQueues.set(
    client,
    previous.then(() => current),
  );

  await previous;
  try {
    const runAttempt = async (borrowFreshConnection: boolean): Promise<T> => {
      // Workaround for @libsql/client local sqlite3 pooling bug: after a failed BEGIN IMMEDIATE
      // (SQLITE_BUSY), the pooled connection retains an unreset statement and fails on COMMIT.
      // Borrowing a read tx first forces the pool to allocate a fresh connection, and closing the
      // read tx before commit leaves the healthy connection on top of the LIFO pool.
      const hold = borrowFreshConnection ? await client.transaction("read") : null;
      let tx: Transaction;
      try {
        tx = await client.transaction("write");
      } catch (error) {
        hold?.close();
        throw error;
      }
      hold?.close();
      try {
        const result = await fn(tx);
        await tx.commit();
        return result;
      } catch (error) {
        try {
          await tx.rollback();
        } catch {
          // Best-effort rollback; preserve original error.
        }
        throw error;
      } finally {
        tx.close();
      }
    };

    try {
      return await runAttempt(false);
    } catch (error) {
      if (isStaleLibsqlCommitError(error)) {
        return await runAttempt(true);
      }
      throw error;
    }
  } finally {
    release();
  }
}

export async function ensureAiCreditsSchema(client: Client): Promise<void> {
  let initPromise = initializedAiCreditsClients.get(client);
  if (!initPromise) {
    initPromise = (async () => {
      await ensureLocalSqlitePragmas(client);
      await client.batch(
        AI_CREDITS_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
    })();
    initializedAiCreditsClients.set(client, initPromise);
    initPromise.catch(() => {
      initializedAiCreditsClients.delete(client);
    });
  }
  await initPromise;
}

export function getInitialFreeCredits(): number {
  const raw = process.env.DIANA_AI_INITIAL_FREE_CREDITS?.trim();
  if (!raw) return AI_DEFAULT_INITIAL_FREE_CREDITS;
  if (!/^\d+$/.test(raw)) return AI_DEFAULT_INITIAL_FREE_CREDITS;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : AI_DEFAULT_INITIAL_FREE_CREDITS;
}

export function hashProviderIdentityForCredits(provider: string, providerSubject: string): string {
  const key =
    process.env.DIANA_OWNER_HASH_SECRET?.trim() || process.env.DIANA_SYNC_TOKEN?.trim() || "diana-ai-starter-grant-v1";
  return crypto
    .createHmac("sha256", key)
    .update(`${provider.trim().toLowerCase()}:${providerSubject.trim()}`, "utf8")
    .digest("hex");
}

export interface AiCreditsBalance {
  balance: number;
  totalGranted: number;
  totalSpent: number;
  initialFreeGrant: number;
}

export interface DeductAiCreditResult {
  ok: boolean;
  balance: number;
}

export interface RefundAiCreditResult {
  refunded: boolean;
  alreadyRefunded?: boolean;
  balance: number;
}

export interface GrantAiCreditsOptions {
  refId?: string;
  revenueUsd?: number;
  now?: Date;
}

export interface GrantAiCreditsResult {
  balance: number;
  alreadyApplied: boolean;
}

export interface GetAiCreditsDailyUsageOptions {
  days?: number;
  tzOffsetMinutes?: number;
  now?: Date;
}

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

function formatUtcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export async function getAiCreditsDailyUsage(
  client: Client,
  ownerId: string,
  opts?: GetAiCreditsDailyUsageOptions,
): Promise<AiCreditsDailyUsagePoint[]> {
  await ensureAiCreditsSchema(client);

  const rawDays = opts?.days ?? 7;
  const days = Number.isInteger(rawDays) && rawDays > 0 ? rawDays : 7;
  const tzOffsetMinutes = clampTzOffsetMinutes(opts?.tzOffsetMinutes ?? 0);

  const now = opts?.now ?? new Date();
  const offsetMs = tzOffsetMinutes * MS_PER_MINUTE;
  const localNow = new Date(now.getTime() + offsetMs);
  const todayLocalMidnightMs = Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate());
  const earliestLocalMidnightMs = todayLocalMidnightMs - (days - 1) * MS_PER_DAY;
  const minCreatedAtIso = new Date(earliestLocalMidnightMs - offsetMs).toISOString();

  const dates: string[] = [];
  const buckets = new Map<string, { deductions: number; refunds: number }>();
  for (let i = 0; i < days; i++) {
    const dateKey = formatUtcDateKey(earliestLocalMidnightMs + i * MS_PER_DAY);
    dates.push(dateKey);
    buckets.set(dateKey, { deductions: 0, refunds: 0 });
  }

  const result = await client.execute({
    sql: `SELECT delta, reason, created_at
          FROM ai_credit_ledger
          WHERE owner_id = ? AND created_at >= ?`,
    args: [ownerId, minCreatedAtIso],
  });

  for (const row of result.rows) {
    const createdMs = Date.parse(String(row.created_at ?? ""));
    if (!Number.isFinite(createdMs)) continue;

    const localDateKey = formatUtcDateKey(createdMs + offsetMs);
    const bucket = buckets.get(localDateKey);
    if (!bucket) continue;

    const delta = Number(row.delta ?? 0);
    if (!Number.isFinite(delta)) continue;

    const reason = String(row.reason ?? "");
    if (delta < 0) {
      bucket.deductions += -delta;
    } else if (delta > 0 && reason.startsWith("refund_")) {
      bucket.refunds += delta;
    }
  }

  return dates.map((date) => {
    const bucket = buckets.get(date);
    const creditsUsed = bucket ? Math.max(0, Math.round(bucket.deductions - bucket.refunds)) : 0;
    return { date, creditsUsed };
  });
}

async function ensureAccountRowInTx(
  tx: Transaction,
  ownerId: string,
  configuredFreeCredits: number,
  nowIso: string,
): Promise<void> {
  const existing = await tx.execute({
    sql: `SELECT 1 FROM ai_credit_accounts WHERE owner_id = ? LIMIT 1`,
    args: [ownerId],
  });
  if (existing.rows.length > 0) {
    return;
  }

  let identityHashes: string[] = [];
  const identitiesTable = await tx.execute({
    sql: `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'owner_identities' LIMIT 1`,
    args: [],
  });
  if (identitiesTable.rows.length > 0) {
    const identitiesRes = await tx.execute({
      sql: `SELECT provider, provider_sub FROM owner_identities WHERE owner_id = ?`,
      args: [ownerId],
    });
    identityHashes = identitiesRes.rows.map((row) =>
      hashProviderIdentityForCredits(String(row.provider), String(row.provider_sub)),
    );
  }

  let alreadyClaimed = false;
  if (identityHashes.length > 0) {
    const placeholders = identityHashes.map(() => "?").join(", ");
    const claimRes = await tx.execute({
      sql: `SELECT 1 FROM ai_starter_grant_claims WHERE identity_hash IN (${placeholders}) LIMIT 1`,
      args: identityHashes,
    });
    alreadyClaimed = claimRes.rows.length > 0;
  }

  const grantAmount = alreadyClaimed ? 0 : configuredFreeCredits;

  const insertResult = await tx.execute({
    sql: `INSERT OR IGNORE INTO ai_credit_accounts (
            owner_id, balance, total_granted, total_spent, created_at, updated_at
          ) VALUES (?, ?, ?, 0, ?, ?)`,
    args: [ownerId, grantAmount, grantAmount, nowIso, nowIso],
  });

  if (insertResult.rowsAffected > 0 && grantAmount > 0) {
    await tx.execute({
      sql: `INSERT INTO ai_credit_ledger (
              id, owner_id, delta, reason, ref_id, revenue_usd, balance_after, created_at
            ) VALUES (?, ?, ?, 'initial_free_grant', NULL, 0, ?, ?)`,
      args: [crypto.randomUUID(), ownerId, grantAmount, grantAmount, nowIso],
    });

    for (const hash of identityHashes) {
      await tx.execute({
        sql: `INSERT OR IGNORE INTO ai_starter_grant_claims (identity_hash, claimed_at) VALUES (?, ?)`,
        args: [hash, nowIso],
      });
    }
  }
}

export async function getOrCreateAiCredits(client: Client, ownerId: string, now?: Date): Promise<AiCreditsBalance> {
  await ensureAiCreditsSchema(client);

  const configuredFreeCredits = getInitialFreeCredits();

  // Fast read-only path when the credit account already exists (avoids write lock).
  const existingResult = await client.execute({
    sql: `SELECT balance, total_granted, total_spent FROM ai_credit_accounts WHERE owner_id = ? LIMIT 1`,
    args: [ownerId],
  });
  const existingRow = existingResult.rows[0];
  if (existingRow) {
    const totalGranted = Number(existingRow.total_granted ?? 0);
    return {
      balance: Number(existingRow.balance ?? 0),
      totalGranted,
      totalSpent: Number(existingRow.total_spent ?? 0),
      initialFreeGrant: totalGranted === 0 ? 0 : configuredFreeCredits,
    };
  }

  const nowIso = (now ?? new Date()).toISOString();

  return withWriteTransaction(client, async (tx) => {
    await ensureAccountRowInTx(tx, ownerId, configuredFreeCredits, nowIso);
    const result = await tx.execute({
      sql: `SELECT balance, total_granted, total_spent FROM ai_credit_accounts WHERE owner_id = ? LIMIT 1`,
      args: [ownerId],
    });

    const row = result.rows[0];
    const totalGranted = Number(row?.total_granted ?? 0);
    return {
      balance: Number(row?.balance ?? 0),
      totalGranted,
      totalSpent: Number(row?.total_spent ?? 0),
      initialFreeGrant: totalGranted === 0 ? 0 : configuredFreeCredits,
    };
  });
}

export async function deductAiCredit(
  client: Client,
  ownerId: string,
  reason = "food_photo_snap",
  refId?: string,
  now?: Date,
): Promise<DeductAiCreditResult> {
  await ensureAiCreditsSchema(client);

  const initialFreeGrant = getInitialFreeCredits();
  const nowIso = (now ?? new Date()).toISOString();

  return withWriteTransaction(client, async (tx) => {
    await ensureAccountRowInTx(tx, ownerId, initialFreeGrant, nowIso);

    const updateResult = await tx.execute({
      sql: `UPDATE ai_credit_accounts
            SET balance = balance - 1, total_spent = total_spent + 1, updated_at = ?
            WHERE owner_id = ? AND balance >= 1`,
      args: [nowIso, ownerId],
    });

    if (updateResult.rowsAffected === 0) {
      return { ok: false, balance: 0 };
    }

    const balanceResult = await tx.execute({
      sql: `SELECT balance FROM ai_credit_accounts WHERE owner_id = ? LIMIT 1`,
      args: [ownerId],
    });
    const newBalance = Number(balanceResult.rows[0]?.balance ?? 0);

    await tx.execute({
      sql: `INSERT INTO ai_credit_ledger (
              id, owner_id, delta, reason, ref_id, revenue_usd, balance_after, created_at
            ) VALUES (?, ?, -1, ?, ?, 0, ?, ?)`,
      args: [crypto.randomUUID(), ownerId, reason, refId ?? null, newBalance, nowIso],
    });

    return { ok: true, balance: newBalance };
  });
}

export async function refundAiCredit(
  client: Client,
  ownerId: string,
  reason = "refund_upstream_error",
  refId?: string,
  now?: Date,
): Promise<RefundAiCreditResult> {
  await ensureAiCreditsSchema(client);

  const nowIso = (now ?? new Date()).toISOString();
  const trimmedRefId = refId?.trim() || null;

  return withWriteTransaction(client, async (tx) => {
    if (trimmedRefId) {
      const existingRef = await tx.execute({
        sql: `SELECT 1 FROM ai_credit_ledger WHERE ref_id = ? LIMIT 1`,
        args: [trimmedRefId],
      });
      if (existingRef.rows.length > 0) {
        const balanceResult = await tx.execute({
          sql: `SELECT balance FROM ai_credit_accounts WHERE owner_id = ? LIMIT 1`,
          args: [ownerId],
        });
        return {
          refunded: false,
          alreadyRefunded: true,
          balance: Number(balanceResult.rows[0]?.balance ?? 0),
        };
      }
    }

    const updateResult = await tx.execute({
      sql: `UPDATE ai_credit_accounts
            SET balance = balance + 1,
                total_spent = MAX(0, total_spent - 1),
                updated_at = ?
            WHERE owner_id = ?`,
      args: [nowIso, ownerId],
    });

    if (updateResult.rowsAffected === 0) {
      return { refunded: false, balance: 0 };
    }

    const balanceResult = await tx.execute({
      sql: `SELECT balance FROM ai_credit_accounts WHERE owner_id = ? LIMIT 1`,
      args: [ownerId],
    });
    const newBalance = Number(balanceResult.rows[0]?.balance ?? 0);

    await tx.execute({
      sql: `INSERT INTO ai_credit_ledger (
              id, owner_id, delta, reason, ref_id, revenue_usd, balance_after, created_at
            ) VALUES (?, ?, 1, ?, ?, 0, ?, ?)`,
      args: [crypto.randomUUID(), ownerId, reason, trimmedRefId, newBalance, nowIso],
    });

    return { refunded: true, balance: newBalance };
  });
}

export async function grantAiCredits(
  client: Client,
  ownerId: string,
  amount: number,
  reason: string,
  opts?: GrantAiCreditsOptions,
): Promise<GrantAiCreditsResult> {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new RangeError("grantAiCredits amount must be a positive integer");
  }

  const revenueUsd = opts?.revenueUsd ?? 0;
  if (!Number.isFinite(revenueUsd) || revenueUsd < 0) {
    throw new RangeError("grantAiCredits revenueUsd must be a non-negative finite number");
  }

  await ensureAiCreditsSchema(client);

  const initialFreeGrant = getInitialFreeCredits();
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const refId = opts?.refId?.trim() || null;

  return withWriteTransaction(client, async (tx) => {
    await ensureAccountRowInTx(tx, ownerId, initialFreeGrant, nowIso);

    if (refId) {
      const existingRef = await tx.execute({
        sql: `SELECT 1 FROM ai_credit_ledger WHERE ref_id = ? LIMIT 1`,
        args: [refId],
      });
      if (existingRef.rows.length > 0) {
        const balanceResult = await tx.execute({
          sql: `SELECT balance FROM ai_credit_accounts WHERE owner_id = ? LIMIT 1`,
          args: [ownerId],
        });
        return {
          balance: Number(balanceResult.rows[0]?.balance ?? 0),
          alreadyApplied: true,
        };
      }
    }

    await tx.execute({
      sql: `UPDATE ai_credit_accounts
            SET balance = balance + ?, total_granted = total_granted + ?, updated_at = ?
            WHERE owner_id = ?`,
      args: [amount, amount, nowIso, ownerId],
    });

    const balanceResult = await tx.execute({
      sql: `SELECT balance FROM ai_credit_accounts WHERE owner_id = ? LIMIT 1`,
      args: [ownerId],
    });
    const newBalance = Number(balanceResult.rows[0]?.balance ?? 0);

    await tx.execute({
      sql: `INSERT INTO ai_credit_ledger (
              id, owner_id, delta, reason, ref_id, revenue_usd, balance_after, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [crypto.randomUUID(), ownerId, amount, reason, refId, revenueUsd, newBalance, nowIso],
    });

    return { balance: newBalance, alreadyApplied: false };
  });
}
