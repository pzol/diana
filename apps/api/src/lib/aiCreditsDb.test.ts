import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClient, type Client } from "@libsql/client";
import { bindGoogleAccountAndCreateSession, deleteAccountByOwnerId } from "./authDb";
import {
  createAiCreditRequest,
  deductAiCredit,
  ensureAiCreditsSchema,
  getAiCreditsDailyUsage,
  getInitialFreeCredits,
  getOrCreateAiCredits,
  getPendingAiCreditRequest,
  grantAiCredits,
  hashProviderIdentityForCredits,
  listAiCreditRequests,
  refundAiCredit,
  resolveAiCreditRequest,
} from "./aiCreditsDb";

describe("aiCreditsDb", () => {
  let client: Client;
  const originalInitialCredits = process.env.DIANA_AI_INITIAL_FREE_CREDITS;

  beforeEach(async () => {
    delete process.env.DIANA_AI_INITIAL_FREE_CREDITS;
    client = createClient({ url: ":memory:" });
    await ensureAiCreditsSchema(client);
  });

  afterEach(() => {
    client.close();
    if (originalInitialCredits === undefined) {
      delete process.env.DIANA_AI_INITIAL_FREE_CREDITS;
    } else {
      process.env.DIANA_AI_INITIAL_FREE_CREDITS = originalInitialCredits;
    }
  });

  it("reads DIANA_AI_INITIAL_FREE_CREDITS with default 100 and accepts 0", () => {
    expect(getInitialFreeCredits()).toBe(100);
    process.env.DIANA_AI_INITIAL_FREE_CREDITS = "25";
    expect(getInitialFreeCredits()).toBe(25);
    process.env.DIANA_AI_INITIAL_FREE_CREDITS = "0";
    expect(getInitialFreeCredits()).toBe(0);
    process.env.DIANA_AI_INITIAL_FREE_CREDITS = "-5";
    expect(getInitialFreeCredits()).toBe(100);
    process.env.DIANA_AI_INITIAL_FREE_CREDITS = "abc";
    expect(getInitialFreeCredits()).toBe(100);
  });

  it("lazily grants 100 initial free credits once and never double-grants on repeat or concurrent calls", async () => {
    const [first, second, third] = await Promise.all([
      getOrCreateAiCredits(client, "owner-1"),
      getOrCreateAiCredits(client, "owner-1"),
      getOrCreateAiCredits(client, "owner-1"),
    ]);

    expect(first).toEqual({ balance: 100, totalGranted: 100, totalSpent: 0, initialFreeGrant: 100 });
    expect(second).toEqual({ balance: 100, totalGranted: 100, totalSpent: 0, initialFreeGrant: 100 });
    expect(third).toEqual({ balance: 100, totalGranted: 100, totalSpent: 0, initialFreeGrant: 100 });

    const ledgerRows = await client.execute({
      sql: `SELECT delta, reason, balance_after FROM ai_credit_ledger WHERE owner_id = ?`,
      args: ["owner-1"],
    });
    expect(ledgerRows.rows).toHaveLength(1);
    expect(ledgerRows.rows[0]).toMatchObject({
      delta: 100,
      reason: "initial_free_grant",
      balance_after: 100,
    });
  });

  it("atomically deducts credits down to 0 and rejects further deductions", async () => {
    process.env.DIANA_AI_INITIAL_FREE_CREDITS = "2";

    const d1 = await deductAiCredit(client, "owner-deduct", "food_photo_snap", "snap-1");
    expect(d1).toEqual({ ok: true, balance: 1 });

    const d2 = await deductAiCredit(client, "owner-deduct", "food_photo_snap", "snap-2");
    expect(d2).toEqual({ ok: true, balance: 0 });

    const d3 = await deductAiCredit(client, "owner-deduct", "food_photo_snap", "snap-3");
    expect(d3).toEqual({ ok: false, balance: 0 });

    const balance = await getOrCreateAiCredits(client, "owner-deduct");
    expect(balance).toEqual({
      balance: 0,
      totalGranted: 2,
      totalSpent: 2,
      initialFreeGrant: 2,
    });
  });

  it("refunds a credit idempotently by refId, floors total_spent at 0, and never recreates deleted accounts", async () => {
    process.env.DIANA_AI_INITIAL_FREE_CREDITS = "5";

    const deducted = await deductAiCredit(client, "owner-refund");
    expect(deducted).toEqual({ ok: true, balance: 4 });

    const refunded = await refundAiCredit(client, "owner-refund", "refund_upstream_error", "refund:req-1");
    expect(refunded).toEqual({ refunded: true, balance: 5 });

    // Replaying the same refId is idempotent
    const duplicateRefund = await refundAiCredit(client, "owner-refund", "refund_upstream_error", "refund:req-1");
    expect(duplicateRefund).toEqual({ refunded: false, alreadyRefunded: true, balance: 5 });

    // Extra refund with distinct ref floors total_spent at 0
    const refundedAgain = await refundAiCredit(client, "owner-refund", "refund_upstream_error", "refund:req-2");
    expect(refundedAgain).toEqual({ refunded: true, balance: 6 });

    const status = await getOrCreateAiCredits(client, "owner-refund");
    expect(status).toEqual({
      balance: 6,
      totalGranted: 5,
      totalSpent: 0,
      initialFreeGrant: 5,
    });

    // Refund for a non-existent / deleted account must NOT recreate rows
    const missingRefund = await refundAiCredit(client, "owner-deleted-never-existed", "refund_upstream_error", "ref-x");
    expect(missingRefund).toEqual({ refunded: false, balance: 0 });
    const recreated = await client.execute({
      sql: `SELECT * FROM ai_credit_accounts WHERE owner_id = ?`,
      args: ["owner-deleted-never-existed"],
    });
    expect(recreated.rows).toHaveLength(0);
  });

  it("idempotently grants purchased credits with refId and revenueUsd", async () => {
    const first = await grantAiCredits(client, "owner-buy", 50, "purchase_pack", {
      refId: "receipt-abc-123",
      revenueUsd: 2.5,
    });
    expect(first).toEqual({ balance: 150, alreadyApplied: false });

    // Replaying the same refId must not double-credit
    const replay = await grantAiCredits(client, "owner-buy", 50, "purchase_pack", {
      refId: "receipt-abc-123",
      revenueUsd: 2.5,
    });
    expect(replay).toEqual({ balance: 150, alreadyApplied: true });

    const status = await getOrCreateAiCredits(client, "owner-buy");
    expect(status).toEqual({
      balance: 150,
      totalGranted: 150,
      totalSpent: 0,
      initialFreeGrant: 100,
    });

    const ledger = await client.execute({
      sql: `SELECT delta, reason, ref_id, revenue_usd, balance_after FROM ai_credit_ledger
            WHERE owner_id = ? AND reason = 'purchase_pack'`,
      args: ["owner-buy"],
    });
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]).toMatchObject({
      delta: 50,
      reason: "purchase_pack",
      ref_id: "receipt-abc-123",
      revenue_usd: 2.5,
      balance_after: 150,
    });
  });

  it("deletes credit account and ledger rows atomically via deleteAccountByOwnerId", async () => {
    await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-credits-del", email: "credits@example.com", name: "Credits User" },
      { currentOwnerId: "owner-del-account" },
    );
    await getOrCreateAiCredits(client, "owner-del-account");
    await deductAiCredit(client, "owner-del-account");

    // Also create another owner's credits to verify isolation
    await getOrCreateAiCredits(client, "owner-keep");

    await deleteAccountByOwnerId(client, "owner-del-account");

    const deletedAcc = await client.execute({
      sql: `SELECT * FROM ai_credit_accounts WHERE owner_id = ?`,
      args: ["owner-del-account"],
    });
    const deletedLedger = await client.execute({
      sql: `SELECT * FROM ai_credit_ledger WHERE owner_id = ?`,
      args: ["owner-del-account"],
    });
    const keptAcc = await client.execute({
      sql: `SELECT balance FROM ai_credit_accounts WHERE owner_id = ?`,
      args: ["owner-keep"],
    });
    const claimRows = await client.execute({
      sql: `SELECT * FROM ai_starter_grant_claims WHERE identity_hash = ?`,
      args: [hashProviderIdentityForCredits("google", "sub-credits-del")],
    });

    expect(deletedAcc.rows).toHaveLength(0);
    expect(deletedLedger.rows).toHaveLength(0);
    expect(keptAcc.rows).toHaveLength(1);
    expect(keptAcc.rows[0]?.balance).toBe(100);
    expect(claimRows.rows).toHaveLength(1);
  });

  it("does not record a starter-grant claim when deleting an account that never claimed AI credits", async () => {
    const firstSession = await bindGoogleAccountAndCreateSession(client, {
      sub: "sub-never-used-ai",
      email: "no-ai@example.com",
      name: "No AI User",
    });

    // Delete without ever calling getOrCreateAiCredits / deductAiCredit / grantAiCredits
    await deleteAccountByOwnerId(client, firstSession.user.ownerId);

    const claimRows = await client.execute({
      sql: `SELECT * FROM ai_starter_grant_claims WHERE identity_hash = ?`,
      args: [hashProviderIdentityForCredits("google", "sub-never-used-ai")],
    });
    expect(claimRows.rows).toHaveLength(0);

    // Re-signing up with the same identity still receives the 100 free starter credits
    const secondSession = await bindGoogleAccountAndCreateSession(client, {
      sub: "sub-never-used-ai",
      email: "no-ai@example.com",
      name: "No AI User",
    });
    expect(secondSession.user.ownerId).not.toBe(firstSession.user.ownerId);

    const credits = await getOrCreateAiCredits(client, secondSession.user.ownerId);
    expect(credits).toEqual({ balance: 100, totalGranted: 100, totalSpent: 0, initialFreeGrant: 100 });
  });

  it("prevents starter-grant farming across account deletion and re-registration", async () => {
    // User signs in with Google (google, sub-1) -> gets 100 credits
    const firstSession = await bindGoogleAccountAndCreateSession(client, {
      sub: "sub-1",
      email: "user@example.com",
      name: "Starter User",
    });
    const firstOwnerId = firstSession.user.ownerId;

    const initial = await getOrCreateAiCredits(client, firstOwnerId);
    expect(initial).toEqual({ balance: 100, totalGranted: 100, totalSpent: 0, initialFreeGrant: 100 });

    // Spends 5 credits
    for (let i = 0; i < 5; i++) {
      const res = await deductAiCredit(client, firstOwnerId, "food_photo_snap", `snap-${i}`);
      expect(res.ok).toBe(true);
    }

    // Deletes account via deleteAccountByOwnerId
    await deleteAccountByOwnerId(client, firstOwnerId);

    // Signs in again with the same Google identity (gets a new ownerId)
    const secondSession = await bindGoogleAccountAndCreateSession(client, {
      sub: "sub-1",
      email: "user@example.com",
      name: "Starter User",
    });
    const secondOwnerId = secondSession.user.ownerId;
    expect(secondOwnerId).not.toBe(firstOwnerId);

    // Must receive 0 starter credits (both initial creation and fast-path repeat read)
    const afterRebind = await getOrCreateAiCredits(client, secondOwnerId);
    expect(afterRebind).toEqual({ balance: 0, totalGranted: 0, totalSpent: 0, initialFreeGrant: 0 });

    const fastPathRead = await getOrCreateAiCredits(client, secondOwnerId);
    expect(fastPathRead).toEqual({ balance: 0, totalGranted: 0, totalSpent: 0, initialFreeGrant: 0 });
  });

  it("does not deadlock the per-client write queue when transaction('write') fails with SQLITE_BUSY", async () => {
    const dbPath = path.join(os.tmpdir(), `diana-ai-credits-lock-${crypto.randomUUID()}.sqlite`);
    const clientA = createClient({ url: `file:${dbPath}`, timeout: 50 });
    const clientB = createClient({ url: `file:${dbPath}`, timeout: 50 });

    try {
      await ensureAiCreditsSchema(clientA);
      await ensureAiCreditsSchema(clientB);
      // Keep the lock-contention test fast (ensureLocalSqlitePragmas sets busy_timeout = 5000)
      await clientB.execute("PRAGMA busy_timeout = 50");

      // Client A holds an open BEGIN IMMEDIATE write lock
      const lockTx = await clientA.transaction("write");
      try {
        await lockTx.execute({
          sql: `INSERT INTO ai_starter_grant_claims (identity_hash, claimed_at) VALUES (?, ?)`,
          args: ["lock-probe", new Date().toISOString()],
        });

        // Client B's credits call must reject with busy/locked rather than hanging forever
        await expect(getOrCreateAiCredits(clientB, "owner-after-busy")).rejects.toThrow(/busy|locked/i);
      } finally {
        await lockTx.rollback();
        lockTx.close();
      }

      // After Client A releases the lock, Client B's next credits call must succeed cleanly
      const recovered = await getOrCreateAiCredits(clientB, "owner-after-busy");
      expect(recovered).toEqual({ balance: 100, totalGranted: 100, totalSpent: 0, initialFreeGrant: 100 });
    } finally {
      clientA.close();
      clientB.close();
      for (const suffix of ["", "-wal", "-shm"]) {
        try {
          fs.rmSync(`${dbPath}${suffix}`, { force: true });
        } catch {
          // Best-effort: on Windows libsql keeps the file locked until the process exits (EPERM).
        }
      }
    }
  });

  it("getAiCreditsDailyUsage returns 7 zero-filled days oldest-to-today for empty history", async () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    const usage = await getAiCreditsDailyUsage(client, "owner-empty-usage", { now });

    expect(usage).toEqual([
      { date: "2026-12-21", creditsUsed: 0 },
      { date: "2026-12-22", creditsUsed: 0 },
      { date: "2026-12-23", creditsUsed: 0 },
      { date: "2026-12-24", creditsUsed: 0 },
      { date: "2026-12-25", creditsUsed: 0 },
      { date: "2026-12-26", creditsUsed: 0 },
      { date: "2026-12-27", creditsUsed: 0 },
    ]);
  });

  it("getAiCreditsDailyUsage nets deductions and refunds (flooring at 0), excludes grants, and isolates owners", async () => {
    const now = new Date("2026-12-27T15:00:00.000Z");

    // Initial grant + purchased pack on Dec 26 should not count as usage
    await getOrCreateAiCredits(client, "owner-usage", new Date("2026-12-21T08:00:00.000Z"));
    await grantAiCredits(client, "owner-usage", 50, "purchase_pack", {
      refId: "pack-1",
      revenueUsd: 2.5,
      now: new Date("2026-12-26T09:00:00.000Z"),
    });

    // Activity before the 7-day window (Dec 20) should be excluded
    await deductAiCredit(client, "owner-usage", "food_photo_snap", "old-snap", new Date("2026-12-20T23:59:59.000Z"));

    // Dec 26: 3 deductions + 1 refund => net 2
    await deductAiCredit(client, "owner-usage", "food_photo_snap", "s1", new Date("2026-12-26T10:00:00.000Z"));
    await deductAiCredit(client, "owner-usage", "food_photo_snap", "s2", new Date("2026-12-26T12:00:00.000Z"));
    await deductAiCredit(client, "owner-usage", "food_photo_snap", "s3", new Date("2026-12-26T14:00:00.000Z"));
    await refundAiCredit(client, "owner-usage", "refund_upstream_error", "r1", new Date("2026-12-26T14:01:00.000Z"));

    // Dec 25: 1 deduction + 2 refunds => floored at 0
    await deductAiCredit(client, "owner-usage", "food_photo_snap", "s4", new Date("2026-12-25T10:00:00.000Z"));
    await refundAiCredit(client, "owner-usage", "refund_upstream_error", "r2", new Date("2026-12-25T10:01:00.000Z"));
    await refundAiCredit(client, "owner-usage", "refund_manual", "r3", new Date("2026-12-25T10:02:00.000Z"));

    // Dec 27: 1 deduction
    await deductAiCredit(client, "owner-usage", "food_photo_snap", "s5", new Date("2026-12-27T11:00:00.000Z"));

    // Another owner's deductions must not leak into owner-usage
    await deductAiCredit(client, "owner-other", "food_photo_snap", "other-s1", new Date("2026-12-27T11:00:00.000Z"));
    await deductAiCredit(client, "owner-other", "food_photo_snap", "other-s2", new Date("2026-12-27T12:00:00.000Z"));

    const usage = await getAiCreditsDailyUsage(client, "owner-usage", { now });
    expect(usage).toEqual([
      { date: "2026-12-21", creditsUsed: 0 },
      { date: "2026-12-22", creditsUsed: 0 },
      { date: "2026-12-23", creditsUsed: 0 },
      { date: "2026-12-24", creditsUsed: 0 },
      { date: "2026-12-25", creditsUsed: 0 },
      { date: "2026-12-26", creditsUsed: 2 },
      { date: "2026-12-27", creditsUsed: 1 },
    ]);
  });

  it("getAiCreditsDailyUsage shifts day boundaries accurately using tzOffsetMinutes", async () => {
    const now = new Date("2026-12-27T23:30:00.000Z");

    // 2026-12-26T23:30:00Z is Dec 26 in UTC, Dec 27 in UTC+1 (+60), and Dec 26 in UTC-5 (-300)
    await deductAiCredit(client, "owner-tz", "food_photo_snap", "tz-1", new Date("2026-12-26T23:30:00.000Z"));
    // 2026-12-27T01:00:00Z is Dec 27 in UTC, Dec 27 in UTC+1 (+60), and Dec 26 in UTC-5 (-300)
    await deductAiCredit(client, "owner-tz", "food_photo_snap", "tz-2", new Date("2026-12-27T01:00:00.000Z"));

    // UTC+1: now is 2026-12-28T00:30 local -> window is Dec 22..Dec 28, both snaps fall on Dec 27
    const usageUtcPlus1 = await getAiCreditsDailyUsage(client, "owner-tz", { now, tzOffsetMinutes: 60 });
    expect(usageUtcPlus1).toEqual([
      { date: "2026-12-22", creditsUsed: 0 },
      { date: "2026-12-23", creditsUsed: 0 },
      { date: "2026-12-24", creditsUsed: 0 },
      { date: "2026-12-25", creditsUsed: 0 },
      { date: "2026-12-26", creditsUsed: 0 },
      { date: "2026-12-27", creditsUsed: 2 },
      { date: "2026-12-28", creditsUsed: 0 },
    ]);

    // UTC-5: now is 2026-12-27T18:30 local -> window is Dec 21..Dec 27, both snaps fall on Dec 26
    const usageUtcMinus5 = await getAiCreditsDailyUsage(client, "owner-tz", { now, tzOffsetMinutes: -300 });
    expect(usageUtcMinus5).toEqual([
      { date: "2026-12-21", creditsUsed: 0 },
      { date: "2026-12-22", creditsUsed: 0 },
      { date: "2026-12-23", creditsUsed: 0 },
      { date: "2026-12-24", creditsUsed: 0 },
      { date: "2026-12-25", creditsUsed: 0 },
      { date: "2026-12-26", creditsUsed: 2 },
      { date: "2026-12-27", creditsUsed: 0 },
    ]);
  });

  it("creates a pending AI credit request, normalizes whitespace notes to null, and returns alreadyPending on duplicates", async () => {
    const t1 = new Date("2026-12-29T10:00:00.000Z");
    const t2 = new Date("2026-12-29T10:05:00.000Z");

    expect(await getPendingAiCreditRequest(client, "owner-req-1")).toBeNull();

    const created = await createAiCreditRequest(client, "owner-req-1", 100, {
      note: "  logging lunches daily  ",
      now: t1,
    });
    expect(created.alreadyPending).toBe(false);
    expect(created.request).toMatchObject({
      requestedAmount: 100,
      note: "logging lunches daily",
      createdAt: t1.toISOString(),
    });
    expect(created.request.id.length).toBeGreaterThan(0);

    // Reading pending returns the same request
    const fetched = await getPendingAiCreditRequest(client, "owner-req-1");
    expect(fetched).toEqual(created.request);

    // Duplicate call (even with different amount/note) returns existing pending request
    const duplicate = await createAiCreditRequest(client, "owner-req-1", 200, {
      note: "second attempt",
      now: t2,
    });
    expect(duplicate).toEqual({
      alreadyPending: true,
      request: created.request,
    });

    // Whitespace-only note normalizes to null
    const blankNote = await createAiCreditRequest(client, "owner-req-2", 50, {
      note: "   ",
      now: t1,
    });
    expect(blankNote.alreadyPending).toBe(false);
    expect(blankNote.request.note).toBeNull();

    // Concurrent calls for the same owner only insert one pending row
    const [c1, c2] = await Promise.all([
      createAiCreditRequest(client, "owner-req-race", 50, { now: t1 }),
      createAiCreditRequest(client, "owner-req-race", 200, { now: t1 }),
    ]);
    expect(c1.request.id).toBe(c2.request.id);
    expect([c1.alreadyPending, c2.alreadyPending].sort()).toEqual([false, true]);
  });

  it("lists pending and recent resolved AI credit requests both with and without owner_identities table", async () => {
    const t1 = new Date("2026-12-29T09:00:00.000Z");
    const t2 = new Date("2026-12-29T10:00:00.000Z");
    const t3 = new Date("2026-12-29T11:00:00.000Z");

    // Works in fresh DB before ensureAuthSchema has created owner_identities
    const r1 = await createAiCreditRequest(client, "owner-no-auth", 50, { note: "first", now: t1 });
    const listWithoutAuth = await listAiCreditRequests(client);
    expect(listWithoutAuth.pending).toHaveLength(1);
    expect(listWithoutAuth.pending[0]).toMatchObject({
      id: r1.request.id,
      ownerId: "owner-no-auth",
      email: null,
      displayName: null,
      balance: 0,
      totalSpent: 0,
      requestedAmount: 50,
      note: "first",
      status: "pending",
      grantedAmount: null,
      resolvedAt: null,
    });
    expect(listWithoutAuth.recentResolved).toEqual([]);

    // Now create a bound Google user with credits + spend
    const session = await bindGoogleAccountAndCreateSession(client, {
      sub: "sub-list-user",
      email: "alice@example.com",
      name: "Alice",
    });
    const aliceOwner = session.user.ownerId;
    await getOrCreateAiCredits(client, aliceOwner, t1);
    await deductAiCredit(client, aliceOwner, "food_photo_snap", "snap-a1", t1);

    const r2 = await createAiCreditRequest(client, aliceOwner, 100, { note: "more snaps", now: t2 });
    await resolveAiCreditRequest(client, r1.request.id, "decline", { now: t3 });

    const listWithAuth = await listAiCreditRequests(client);
    expect(listWithAuth.pending).toHaveLength(1);
    expect(listWithAuth.pending[0]).toMatchObject({
      id: r2.request.id,
      ownerId: aliceOwner,
      email: "alice@example.com",
      displayName: "Alice",
      balance: 99,
      totalSpent: 1,
      requestedAmount: 100,
      note: "more snaps",
      status: "pending",
      grantedAmount: null,
      resolvedAt: null,
    });
    expect(listWithAuth.recentResolved).toHaveLength(1);
    expect(listWithAuth.recentResolved[0]).toMatchObject({
      id: r1.request.id,
      status: "declined",
      resolvedAt: t3.toISOString(),
    });
  });

  it("atomically approves requests with default or custom grantAmount, declines, and treats double-resolve as a safe no-op", async () => {
    process.env.DIANA_AI_INITIAL_FREE_CREDITS = "10";
    const t1 = new Date("2026-12-29T10:00:00.000Z");
    const t2 = new Date("2026-12-29T11:00:00.000Z");
    const t3 = new Date("2026-12-29T12:00:00.000Z");

    // Missing request returns not_found
    expect(await resolveAiCreditRequest(client, "missing-id", "approve")).toEqual({
      ok: false,
      reason: "not_found",
    });

    // 1. Approve with default requestedAmount (100)
    await getOrCreateAiCredits(client, "owner-approve-default", t1);
    const reqDefault = await createAiCreditRequest(client, "owner-approve-default", 100, { now: t1 });
    const approvedDefault = await resolveAiCreditRequest(client, reqDefault.request.id, "approve", { now: t2 });
    expect(approvedDefault).toEqual({
      ok: true,
      requestId: reqDefault.request.id,
      ownerId: "owner-approve-default",
      status: "approved",
      grantedAmount: 100,
      balance: 110,
      resolvedAt: t2.toISOString(),
    });

    // Pending is now cleared
    expect(await getPendingAiCreditRequest(client, "owner-approve-default")).toBeNull();

    // Ledger row has exact reason and idempotent ref_id
    const ledgerDefault = await client.execute({
      sql: `SELECT delta, reason, ref_id, balance_after FROM ai_credit_ledger
            WHERE owner_id = ? AND reason = 'manual_request_grant'`,
      args: ["owner-approve-default"],
    });
    expect(ledgerDefault.rows).toHaveLength(1);
    expect(ledgerDefault.rows[0]).toMatchObject({
      delta: 100,
      reason: "manual_request_grant",
      ref_id: `credit_req:${reqDefault.request.id}`,
      balance_after: 110,
    });

    // Double-resolve is a safe no-op and does NOT double-grant
    const secondResolve = await resolveAiCreditRequest(client, reqDefault.request.id, "approve", { now: t3 });
    expect(secondResolve).toEqual({
      ok: false,
      reason: "not_pending",
      status: "approved",
    });
    expect((await getOrCreateAiCredits(client, "owner-approve-default")).balance).toBe(110);

    // 2. Approve with custom grantAmount (50 instead of requested 200)
    const reqCustom = await createAiCreditRequest(client, "owner-approve-custom", 200, { now: t1 });
    const approvedCustom = await resolveAiCreditRequest(client, reqCustom.request.id, "approve", {
      grantAmount: 50,
      now: t2,
    });
    expect(approvedCustom).toEqual({
      ok: true,
      requestId: reqCustom.request.id,
      ownerId: "owner-approve-custom",
      status: "approved",
      grantedAmount: 50,
      balance: 60, // 10 initial + 50 granted
      resolvedAt: t2.toISOString(),
    });

    // 3. Decline does not modify credits and allows a new request later
    const reqDecline = await createAiCreditRequest(client, "owner-decline", 100, { now: t1 });
    const declined = await resolveAiCreditRequest(client, reqDecline.request.id, "decline", { now: t2 });
    expect(declined).toEqual({
      ok: true,
      requestId: reqDecline.request.id,
      ownerId: "owner-decline",
      status: "declined",
      resolvedAt: t2.toISOString(),
    });
    expect(await resolveAiCreditRequest(client, reqDecline.request.id, "approve", { now: t3 })).toEqual({
      ok: false,
      reason: "not_pending",
      status: "declined",
    });
    const followUp = await createAiCreditRequest(client, "owner-decline", 50, { now: t3 });
    expect(followUp.alreadyPending).toBe(false);
    expect(followUp.request.id).not.toBe(reqDecline.request.id);
  });

  it("deletes ai_credit_requests rows when deleting an account via deleteAccountByOwnerId", async () => {
    const session = await bindGoogleAccountAndCreateSession(client, {
      sub: "sub-req-del",
      email: "delreq@example.com",
      name: "Del Req",
    });
    const delOwner = session.user.ownerId;
    await createAiCreditRequest(client, delOwner, 100, { note: "please" });
    await createAiCreditRequest(client, "owner-req-keep", 50, { note: "keep" });

    await deleteAccountByOwnerId(client, delOwner);

    const deletedRows = await client.execute({
      sql: `SELECT * FROM ai_credit_requests WHERE owner_id = ?`,
      args: [delOwner],
    });
    const keptRows = await client.execute({
      sql: `SELECT * FROM ai_credit_requests WHERE owner_id = ?`,
      args: ["owner-req-keep"],
    });
    expect(deletedRows.rows).toHaveLength(0);
    expect(keptRows.rows).toHaveLength(1);
  });
});
