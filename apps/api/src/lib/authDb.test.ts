import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client, TransactionMode } from "@libsql/client";
import { SYNC_SCHEMA_VERSION, type SyncPushRequest } from "@diana/contracts";
import {
  AuthConflictError,
  authorizeSyncRequest,
  bindGoogleAccountAndCreateSession,
  bindProviderAccountAndCreateSession,
  deleteAccountByOwnerId,
  ensureAuthSchema,
  getAuthSessionByToken,
  hashSessionToken,
  isOwnerBound,
  isOwnerDeleted,
  revokeAuthSession,
  SESSION_LAST_USED_THROTTLE_MS,
  SESSION_TOKEN_PREFIX,
} from "./authDb";
import {
  AppleAuthError,
  resetAppleJwksCacheForTests,
  setAppleTokenVerifierForTests,
  verifyAppleIdentityToken,
} from "./appleAuth";
import {
  GoogleAuthError,
  resetGoogleJwksCacheForTests,
  setGoogleTokenVerifierForTests,
  verifyGoogleIdToken,
} from "./googleAuth";
import { resetRateLimiterForTests } from "./rateLimit";
import {
  applySyncPush,
  closeSyncDbForTests,
  createSyncDbClient,
  DeletedOwnerError,
  ensureSyncSchema,
  hashOwnerId,
} from "./syncDb";
import { ensureMcpOAuthSchema } from "./mcpOAuth";
import { getOrCreateAiCredits, grantAiCredits, hashProviderIdentityForCredits } from "./aiCreditsDb";
import { createSharedMeal, ensureShareSchema, getSharedMeal } from "./shareDb";
import { upsertLeaderboardEntry } from "./leaderboardDb";
import { listPushDeviceTokensForOwner, upsertPushDeviceToken } from "./pushTokensDb";
import { OPTIONS as appleOptions, POST as applePost } from "@/app/api/auth/apple/route";
import { OPTIONS as googleOptions, POST as googlePost } from "@/app/api/auth/google/route";
import { GET as meGet, OPTIONS as meOptions } from "@/app/api/auth/me/route";
import { OPTIONS as logoutOptions, POST as logoutPost } from "@/app/api/auth/logout/route";
import { POST as syncPushPost } from "@/app/api/sync/push/route";
import { GET as syncPullGet } from "@/app/api/sync/pull/route";
import { GET as syncStatusGet } from "@/app/api/sync/status/route";

interface GeneratedKeyPair {
  kid: string;
  privateKey: crypto.KeyObject;
  jwk: crypto.JsonWebKey & { kid: string; alg: string; use: string };
}

function generateRsaKeyPair(kid: string): GeneratedKeyPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const exported = publicKey.export({ format: "jwk" });
  return {
    kid,
    privateKey,
    jwk: {
      ...exported,
      kid,
      alg: "RS256",
      use: "sig",
    },
  };
}

function signTestJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
): string {
  const headerB64 = Buffer.from(JSON.stringify(header), "utf8").toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${headerB64}.${payloadB64}`);
  signer.end();
  const sigB64 = signer.sign(privateKey).toString("base64url");
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

function makeJwksFetch(keys: Array<crypto.JsonWebKey & { kid: string }>): typeof fetch {
  return vi.fn(async () => {
    return new Response(JSON.stringify({ keys }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof fetch;
}

function makePushBody(ownerId: string, recordId = "food-1"): SyncPushRequest {
  return {
    schemaVersion: SYNC_SCHEMA_VERSION,
    ownerId,
    deviceId: "device-1",
    platform: "android",
    records: [
      {
        mutationId: `mut-${ownerId}-${recordId}`,
        ownerId,
        entityType: "food_entry",
        recordId,
        op: "upsert",
        updatedAt: "2026-12-25T10:00:00.000Z",
        dateKey: "2026-12-25",
        payload: { name: "Owsianka", kcal: 350 },
      },
    ],
  };
}

describe("googleAuth", () => {
  const key1 = generateRsaKeyPair("kid-1");
  const key2 = generateRsaKeyPair("kid-2");
  const fixedNowMs = Date.parse("2026-12-25T12:00:00.000Z");
  const validExp = Math.floor(fixedNowMs / 1000) + 3600;
  const originalClientIds = process.env.DIANA_GOOGLE_CLIENT_IDS;

  beforeEach(() => {
    resetGoogleJwksCacheForTests();
    setGoogleTokenVerifierForTests(null);
    delete process.env.DIANA_GOOGLE_CLIENT_IDS;
  });

  afterEach(() => {
    resetGoogleJwksCacheForTests();
    setGoogleTokenVerifierForTests(null);
    if (originalClientIds === undefined) {
      delete process.env.DIANA_GOOGLE_CLIENT_IDS;
    } else {
      process.env.DIANA_GOOGLE_CLIENT_IDS = originalClientIds;
    }
  });

  it("verifies a valid RS256 Google ID token and validates claims without network calls", async () => {
    const fetchFn = makeJwksFetch([key1.jwk]);
    const token = signTestJwt(
      { alg: "RS256", kid: key1.kid, typ: "JWT" },
      {
        iss: "https://accounts.google.com",
        aud: "client-web.apps.googleusercontent.com",
        sub: "google-sub-123",
        email: "alice@example.com",
        email_verified: true,
        name: "Alice",
        picture: "https://lh3.googleusercontent.com/a/alice",
        exp: validExp,
      },
      key1.privateKey,
    );

    const identity = await verifyGoogleIdToken(token, {
      allowedClientIds: ["client-web.apps.googleusercontent.com"],
      fetchFn,
      nowMs: fixedNowMs,
    });

    expect(identity).toEqual({
      sub: "google-sub-123",
      email: "alice@example.com",
      name: "Alice",
      picture: "https://lh3.googleusercontent.com/a/alice",
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("caches JWKS within TTL and refreshes once when an unknown kid appears", async () => {
    let callCount = 0;
    const fetchFn = vi.fn(async () => {
      callCount += 1;
      const keys = callCount === 1 ? [key1.jwk] : [key1.jwk, key2.jwk];
      return new Response(JSON.stringify({ keys }), { status: 200 });
    }) as unknown as typeof fetch;

    const basePayload = {
      iss: "accounts.google.com",
      aud: "client-1",
      sub: "sub-1",
      email: "bob@example.com",
      email_verified: true,
      exp: validExp,
    };

    const token1 = signTestJwt({ alg: "RS256", kid: key1.kid }, basePayload, key1.privateKey);
    await verifyGoogleIdToken(token1, { allowedClientIds: ["client-1"], fetchFn, nowMs: fixedNowMs });
    await verifyGoogleIdToken(token1, { allowedClientIds: ["client-1"], fetchFn, nowMs: fixedNowMs + 60_000 });
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const token2 = signTestJwt({ alg: "RS256", kid: key2.kid }, basePayload, key2.privateKey);
    const id2 = await verifyGoogleIdToken(token2, {
      allowedClientIds: ["client-1"],
      fetchFn,
      nowMs: fixedNowMs + 120_000,
    });
    expect(id2.sub).toBe("sub-1");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("rejects tampered signatures, wrong aud/iss, expired tokens, and unverified emails", async () => {
    const fetchFn = makeJwksFetch([key1.jwk]);
    const basePayload = {
      iss: "https://accounts.google.com",
      aud: "expected-client",
      sub: "sub-1",
      email: "user@example.com",
      email_verified: true,
      exp: validExp,
    };

    // Tampered signature (signed with key2 but claims kid-1)
    const badSig = signTestJwt({ alg: "RS256", kid: key1.kid }, basePayload, key2.privateKey);
    await expect(
      verifyGoogleIdToken(badSig, { allowedClientIds: ["expected-client"], fetchFn, nowMs: fixedNowMs }),
    ).rejects.toThrow(GoogleAuthError);

    // Wrong issuer
    const badIss = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      { ...basePayload, iss: "https://evil.example.com" },
      key1.privateKey,
    );
    await expect(
      verifyGoogleIdToken(badIss, { allowedClientIds: ["expected-client"], fetchFn, nowMs: fixedNowMs }),
    ).rejects.toThrow(/issuer/i);

    // Expired
    const expired = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      { ...basePayload, exp: Math.floor(fixedNowMs / 1000) - 10 },
      key1.privateKey,
    );
    await expect(
      verifyGoogleIdToken(expired, { allowedClientIds: ["expected-client"], fetchFn, nowMs: fixedNowMs }),
    ).rejects.toThrow(/expired/i);

    // Unverified email
    const unverified = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      { ...basePayload, email_verified: false },
      key1.privateKey,
    );
    await expect(
      verifyGoogleIdToken(unverified, { allowedClientIds: ["expected-client"], fetchFn, nowMs: fixedNowMs }),
    ).rejects.toThrow(/verified/i);

    // Audience mismatch via DIANA_GOOGLE_CLIENT_IDS env var
    process.env.DIANA_GOOGLE_CLIENT_IDS = "client-a, client-b";
    const badAud = signTestJwt({ alg: "RS256", kid: key1.kid }, basePayload, key1.privateKey);
    await expect(verifyGoogleIdToken(badAud, { fetchFn, nowMs: fixedNowMs })).rejects.toThrow(/audience/i);

    // Future nbf rejected
    const futureNbf = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      { ...basePayload, nbf: Math.floor(fixedNowMs / 1000) + 300 },
      key1.privateKey,
    );
    await expect(
      verifyGoogleIdToken(futureNbf, { allowedClientIds: ["expected-client"], fetchFn, nowMs: fixedNowMs }),
    ).rejects.toThrow(/not yet valid/i);
  });

  it("rejects with 503 when DIANA_GOOGLE_CLIENT_IDS is unset and sanitizes oversized name/invalid picture", async () => {
    const fetchFn = makeJwksFetch([key1.jwk]);
    const token = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      {
        iss: "https://accounts.google.com",
        aud: "client-1",
        sub: "sub-1",
        email: "alice@example.com",
        email_verified: true,
        name: "A".repeat(250),
        picture: "not-a-valid-url",
        exp: validExp,
      },
      key1.privateKey,
    );

    // Unset allowlist fails closed with 503 before fetching JWKS
    let caught: unknown;
    try {
      await verifyGoogleIdToken(token, { fetchFn, nowMs: fixedNowMs });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(GoogleAuthError);
    expect((caught as GoogleAuthError).status).toBe(503);
    expect(fetchFn).not.toHaveBeenCalled();

    // With allowlist configured, oversized name is truncated and invalid picture URL is dropped
    const verified = await verifyGoogleIdToken(token, {
      allowedClientIds: ["client-1"],
      fetchFn,
      nowMs: fixedNowMs,
    });
    expect(verified.name?.length).toBe(200);
    expect(verified.picture).toBeUndefined();
  });
});

describe("authDb", () => {
  let client: Client;
  const originalSyncToken = process.env.DIANA_SYNC_TOKEN;
  const originalRequireAuth = process.env.DIANA_REQUIRE_AUTH;
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;

  beforeEach(() => {
    client = createSyncDbClient(":memory:");
    resetRateLimiterForTests();
    delete process.env.DIANA_SYNC_TOKEN;
    delete process.env.DIANA_REQUIRE_AUTH;
    delete process.env.DIANA_SYNC_DB_URL;
    setGoogleTokenVerifierForTests(null);
    setAppleTokenVerifierForTests(null);
  });

  afterEach(() => {
    client.close();
    closeSyncDbForTests();
    setGoogleTokenVerifierForTests(null);
    setAppleTokenVerifierForTests(null);
    if (originalSyncToken === undefined) {
      delete process.env.DIANA_SYNC_TOKEN;
    } else {
      process.env.DIANA_SYNC_TOKEN = originalSyncToken;
    }
    if (originalRequireAuth === undefined) {
      delete process.env.DIANA_REQUIRE_AUTH;
    } else {
      process.env.DIANA_REQUIRE_AUTH = originalRequireAuth;
    }
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
  });

  it.each(["returning", "new"] as const)("binds a %s Google user in two transaction calls", async (scenario) => {
    const identity = { sub: "sub-alice", email: "alice@example.com" };
    if (scenario === "returning") {
      await bindGoogleAccountAndCreateSession(client, identity, { currentOwnerId: "owner-alice" });
    }

    const transaction = client.transaction.bind(client);
    const calls: string[] = [];
    vi.spyOn(client, "transaction").mockImplementationOnce(async (mode?: TransactionMode) => {
      const tx = await transaction(mode);
      const execute = tx.execute.bind(tx);
      const batch = tx.batch.bind(tx);
      vi.spyOn(tx, "execute").mockImplementation((...args) => {
        calls.push("execute");
        return execute(...args);
      });
      vi.spyOn(tx, "batch").mockImplementation((statements) => {
        calls.push("batch");
        return batch(statements);
      });
      return tx;
    });

    const result = await bindGoogleAccountAndCreateSession(client, identity, { currentOwnerId: "candidate-owner" });

    expect(calls).toEqual(["execute", "batch"]);
    expect(result.user.ownerId).toBe(scenario === "returning" ? "owner-alice" : "candidate-owner");
    expect(await getAuthSessionByToken(client, result.sessionToken)).toEqual(result.user);
  });

  it("uses the returning user's canonical owner when the candidate belongs to a different Google account", async () => {
    const bob = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-bob", email: "bob@example.com" },
      { currentOwnerId: "owner-bob" },
    );
    const alice = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-alice", email: "alice@example.com" },
      { currentOwnerId: "owner-alice" },
    );

    const returning = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-alice", email: "alice+new@example.com" },
      { currentOwnerId: "owner-bob" },
    );

    expect(returning.adoptedExistingOwner).toBe(false);
    expect(returning.user).toEqual({ ...alice.user, email: "alice+new@example.com" });
    expect(await getAuthSessionByToken(client, returning.sessionToken)).toEqual(returning.user);
    expect(await getAuthSessionByToken(client, bob.sessionToken)).toEqual(bob.user);
  });

  it("claims unbound currentOwnerId on first sign-in, returns canonical ownerId on second device, and blocks hijacking", async () => {
    const t0 = new Date("2026-12-25T10:00:00.000Z");

    // 1. First device signs in with existing anonymous ownerId -> claims it
    const first = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-alice", email: "alice@example.com", name: "Alice" },
      { currentOwnerId: "anon-owner-1", deviceId: "phone-1", now: t0 },
    );

    expect(first.ok).toBe(true);
    expect(first.adoptedExistingOwner).toBe(true);
    expect(first.user.ownerId).toBe("anon-owner-1");
    expect(first.sessionToken.startsWith(SESSION_TOKEN_PREFIX)).toBe(true);
    expect(await isOwnerBound(client, "anon-owner-1")).toBe(true);

    // Ensure raw token is NOT stored in DB, only SHA-256 hash
    const storedRows = await client.execute("SELECT token_hash FROM auth_sessions");
    expect(storedRows.rows).toHaveLength(1);
    expect(String(storedRows.rows[0]?.token_hash)).toBe(hashSessionToken(first.sessionToken));
    expect(String(storedRows.rows[0]?.token_hash)).not.toBe(first.sessionToken);

    // 2. Second device signs in with same Google account -> gets canonical ownerId
    const t1 = new Date("2026-12-25T11:00:00.000Z");
    const second = await bindGoogleAccountAndCreateSession(
      client,
      {
        sub: "sub-alice",
        email: "alice+new@example.com",
        name: "Alice Updated",
        picture: "https://example.com/avatar.png",
      },
      { currentOwnerId: "anon-owner-device-2", deviceId: "tablet-2", now: t1 },
    );

    expect(second.adoptedExistingOwner).toBe(false);
    expect(second.user.ownerId).toBe("anon-owner-1");
    expect(second.user.email).toBe("alice+new@example.com");
    expect(second.user.name).toBe("Alice Updated");
    expect(second.user.boundAt).toBe(t0.toISOString());

    // 3. Another Google account trying to claim already-bound "anon-owner-1" cannot hijack it
    const bob = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-bob", email: "bob@example.com" },
      { currentOwnerId: "anon-owner-1", deviceId: "bob-phone", now: t1 },
    );

    expect(bob.adoptedExistingOwner).toBe(false);
    expect(bob.user.ownerId).not.toBe("anon-owner-1");
    expect(bob.user.ownerId).toMatch(/^[a-f0-9-]{36}$/);
    expect(await getAuthSessionByToken(client, bob.sessionToken, t1)).toEqual(bob.user);

    // Session lookup respects expiry
    const activeUser = await getAuthSessionByToken(client, first.sessionToken, t1);
    expect(activeUser?.ownerId).toBe("anon-owner-1");
    expect(activeUser?.email).toBe("alice+new@example.com");

    const afterExpiry = new Date(Date.parse(first.expiresAt) + 1000);
    const expiredUser = await getAuthSessionByToken(client, first.sessionToken, afterExpiry);
    expect(expiredUser).toBeNull();
  });

  describe("last_used_at throttling", () => {
    const t0Ms = Date.parse("2026-12-25T10:00:00.000Z");

    function countUpdates(target: Client): { updates: () => number } {
      const realExecute = target.execute.bind(target) as (stmt: unknown) => ReturnType<Client["execute"]>;
      let updates = 0;
      vi.spyOn(target, "execute").mockImplementation(((stmt: string | { sql: string }) => {
        const sql = typeof stmt === "string" ? stmt : stmt.sql;
        if (/^\s*UPDATE\s+auth_sessions\s+SET\s+last_used_at/i.test(sql)) updates += 1;
        return realExecute(stmt);
      }) as Client["execute"]);
      return { updates: () => updates };
    }

    async function readLastUsedAt(token: string): Promise<string> {
      const result = await client.execute({
        sql: `SELECT last_used_at FROM auth_sessions WHERE token_hash = ?`,
        args: [hashSessionToken(token)],
      });
      return String(result.rows[0]?.last_used_at);
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("does not write last_used_at for repeated lookups within the 5-minute window", async () => {
      expect(SESSION_LAST_USED_THROTTLE_MS).toBe(5 * 60_000);
      const session = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice", email: "alice@example.com" },
        { currentOwnerId: "owner-alice", now: new Date(t0Ms) },
      );
      const counter = countUpdates(client);

      for (let i = 0; i < 20; i++) {
        const user = await getAuthSessionByToken(client, session.sessionToken, new Date(t0Ms + i * 3000));
        expect(user?.ownerId).toBe("owner-alice");
      }
      const justInside = await getAuthSessionByToken(
        client,
        session.sessionToken,
        new Date(t0Ms + SESSION_LAST_USED_THROTTLE_MS - 1),
      );
      expect(justInside?.ownerId).toBe("owner-alice");

      expect(counter.updates()).toBe(0);
      expect(await readLastUsedAt(session.sessionToken)).toBe(new Date(t0Ms).toISOString());
    });

    it("refreshes last_used_at once the window has elapsed, then throttles again from the new value", async () => {
      const session = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice", email: "alice@example.com" },
        { currentOwnerId: "owner-alice", now: new Date(t0Ms) },
      );
      const counter = countUpdates(client);

      const t1 = new Date(t0Ms + SESSION_LAST_USED_THROTTLE_MS);
      expect((await getAuthSessionByToken(client, session.sessionToken, t1))?.ownerId).toBe("owner-alice");
      expect(counter.updates()).toBe(1);
      expect(await readLastUsedAt(session.sessionToken)).toBe(t1.toISOString());

      await getAuthSessionByToken(client, session.sessionToken, new Date(t1.getTime() + 60_000));
      expect(counter.updates()).toBe(1);

      const t2 = new Date(t1.getTime() + SESSION_LAST_USED_THROTTLE_MS + 1);
      await getAuthSessionByToken(client, session.sessionToken, t2);
      expect(counter.updates()).toBe(2);
      expect(await readLastUsedAt(session.sessionToken)).toBe(t2.toISOString());
    });

    it("honours a custom lastUsedThrottleMs and refreshes an invalid last_used_at", async () => {
      const session = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice", email: "alice@example.com" },
        { currentOwnerId: "owner-alice", now: new Date(t0Ms) },
      );
      const counter = countUpdates(client);

      await getAuthSessionByToken(client, session.sessionToken, new Date(t0Ms + 1000), { lastUsedThrottleMs: 0 });
      expect(counter.updates()).toBe(1);

      await client.execute({
        sql: `UPDATE auth_sessions SET last_used_at = 'not-a-date' WHERE token_hash = ?`,
        args: [hashSessionToken(session.sessionToken)],
      });
      const tInvalid = new Date(t0Ms + 2000);
      expect((await getAuthSessionByToken(client, session.sessionToken, tInvalid))?.ownerId).toBe("owner-alice");
      // 1 (throttle 0) + 1 (the corrupting UPDATE above) + 1 (refresh of the invalid value)
      expect(counter.updates()).toBe(3);
      expect(await readLastUsedAt(session.sessionToken)).toBe(tInvalid.toISOString());
    });

    it("still rejects expired and revoked sessions without writing last_used_at", async () => {
      const session = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice", email: "alice@example.com" },
        { currentOwnerId: "owner-alice", now: new Date(t0Ms) },
      );
      const counter = countUpdates(client);

      const expiresMs = Date.parse(session.expiresAt);
      expect(await getAuthSessionByToken(client, session.sessionToken, new Date(expiresMs))).toBeNull();
      expect(await getAuthSessionByToken(client, session.sessionToken, new Date(expiresMs + 1000))).toBeNull();
      expect(counter.updates()).toBe(0);

      expect(await revokeAuthSession(client, session.sessionToken)).toBe(true);
      expect(await getAuthSessionByToken(client, session.sessionToken, new Date(t0Ms + 1000))).toBeNull();
      expect(
        await getAuthSessionByToken(client, session.sessionToken, new Date(t0Ms + SESSION_LAST_USED_THROTTLE_MS * 2)),
      ).toBeNull();
      expect(counter.updates()).toBe(0);
    });
  });

  it("enforces per-owner authorization, admin token, bound-owner anonymous rejection, and logout revocation", async () => {
    const alice = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-alice", email: "alice@example.com" },
      { currentOwnerId: "owner-alice" },
    );
    const bob = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-bob", email: "bob@example.com" },
      { currentOwnerId: "owner-bob" },
    );

    // Anonymous request against bound owner -> 401
    const anonBound = await authorizeSyncRequest(
      client,
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-alice"),
      "owner-alice",
    );
    expect(anonBound).toEqual({
      ok: false,
      status: 401,
      error: "Authentication required for bound owner",
    });

    // Anonymous request against unbound owner -> allowed when DIANA_SYNC_TOKEN and DIANA_REQUIRE_AUTH unset
    const anonUnbound = await authorizeSyncRequest(
      client,
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-anon"),
      "owner-anon",
    );
    expect(anonUnbound).toEqual({ ok: true, mode: "anonymous" });

    // DIANA_REQUIRE_AUTH=true rejects anonymous even for unbound owner
    process.env.DIANA_REQUIRE_AUTH = "true";
    const anonRequired = await authorizeSyncRequest(
      client,
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-anon"),
      "owner-anon",
    );
    expect(anonRequired.ok).toBe(false);
    if (!anonRequired.ok) expect(anonRequired.status).toBe(401);
    delete process.env.DIANA_REQUIRE_AUTH;

    // Cross-owner session -> 403
    const crossOwner = await authorizeSyncRequest(
      client,
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-alice", {
        headers: { Authorization: `Bearer ${bob.sessionToken}` },
      }),
      "owner-alice",
    );
    expect(crossOwner.ok).toBe(false);
    if (!crossOwner.ok) expect(crossOwner.status).toBe(403);

    // Own session -> ok
    const ownSession = await authorizeSyncRequest(
      client,
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-alice", {
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
      "owner-alice",
    );
    expect(ownSession).toEqual({ ok: true, mode: "session", ownerId: "owner-alice" });

    // Admin DIANA_SYNC_TOKEN -> ok for any owner, and does not block unbound anonymous mobile sync
    process.env.DIANA_SYNC_TOKEN = "admin-secret";
    const adminAuth = await authorizeSyncRequest(
      client,
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-alice", {
        headers: { Authorization: "Bearer admin-secret" },
      }),
      "owner-alice",
    );
    expect(adminAuth).toEqual({ ok: true, mode: "admin" });

    const unboundWithAdminConfigured = await authorizeSyncRequest(
      client,
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-anon"),
      "owner-anon",
    );
    expect(unboundWithAdminConfigured).toEqual({ ok: true, mode: "anonymous" });

    // Unknown bearer token -> 401
    const badBearer = await authorizeSyncRequest(
      client,
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-alice", {
        headers: { Authorization: "Bearer wrong-token" },
      }),
      "owner-alice",
    );
    expect(badBearer.ok).toBe(false);
    if (!badBearer.ok) expect(badBearer.status).toBe(401);

    // Revoke Alice's session -> 401
    expect(await revokeAuthSession(client, alice.sessionToken)).toBe(true);
    expect(await revokeAuthSession(client, alice.sessionToken)).toBe(false);

    const revokedAuth = await authorizeSyncRequest(
      client,
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-alice", {
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
      "owner-alice",
    );
    expect(revokedAuth.ok).toBe(false);
    if (!revokedAuth.ok) expect(revokedAuth.status).toBe(401);
  });

  it("wires /api/auth/{google,me,logout} and /api/sync/{push,pull,status} end-to-end", async () => {
    process.env.DIANA_SYNC_DB_URL = ":memory:";

    expect(googleOptions().status).toBe(204);
    expect(meOptions().status).toBe(204);
    expect(logoutOptions().status).toBe(204);

    setGoogleTokenVerifierForTests(async (idToken) => {
      if (idToken === "valid-token-alice") {
        return { sub: "sub-alice", email: "alice@example.com", name: "Alice" };
      }
      if (idToken === "valid-token-bob") {
        return { sub: "sub-bob", email: "bob@example.com", name: "Bob" };
      }
      throw new GoogleAuthError("Invalid Google token", 401);
    });

    // Bad token -> 401
    const badRes = await googlePost(
      new Request("http://localhost:8000/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: "invalid-token-value" }),
      }),
    );
    expect(badRes.status).toBe(401);

    // Alice signs in claiming "owner-alice"
    const aliceAuthRes = await googlePost(
      new Request("http://localhost:8000/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idToken: "valid-token-alice",
          currentOwnerId: "owner-alice",
          deviceId: "dev-a",
          platform: "android",
        }),
      }),
    );
    expect(aliceAuthRes.status).toBe(200);
    const aliceAuth = (await aliceAuthRes.json()) as {
      ok: boolean;
      sessionToken: string;
      adoptedExistingOwner: boolean;
      user: { ownerId: string; email: string };
    };
    expect(aliceAuth.adoptedExistingOwner).toBe(true);
    expect(aliceAuth.user.ownerId).toBe("owner-alice");

    // Bob signs in
    const bobAuthRes = await googlePost(
      new Request("http://localhost:8000/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: "valid-token-bob", currentOwnerId: "owner-bob" }),
      }),
    );
    const bobAuth = (await bobAuthRes.json()) as { sessionToken: string };

    // GET /api/auth/me with Alice's token
    const meRes = await meGet(
      new Request("http://localhost:8000/api/auth/me", {
        headers: { Authorization: `Bearer ${aliceAuth.sessionToken}` },
      }),
    );
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as { authenticated: boolean; user: { ownerId: string } | null };
    expect(meBody.authenticated).toBe(true);
    expect(meBody.user?.ownerId).toBe("owner-alice");

    // Anonymous push to Alice's bound owner -> 401
    const anonPush = await syncPushPost(
      new Request("http://localhost:8000/api/sync/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(makePushBody("owner-alice")),
      }),
    );
    expect(anonPush.status).toBe(401);

    // Bob pushing to Alice's owner -> 403
    const bobPushToAlice = await syncPushPost(
      new Request("http://localhost:8000/api/sync/push", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${bobAuth.sessionToken}`,
        },
        body: JSON.stringify(makePushBody("owner-alice")),
      }),
    );
    expect(bobPushToAlice.status).toBe(403);

    // Alice pushing, pulling, and checking status -> 200
    const alicePush = await syncPushPost(
      new Request("http://localhost:8000/api/sync/push", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${aliceAuth.sessionToken}`,
        },
        body: JSON.stringify(makePushBody("owner-alice")),
      }),
    );
    expect(alicePush.status).toBe(200);

    const alicePull = await syncPullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-alice", {
        headers: { Authorization: `Bearer ${aliceAuth.sessionToken}` },
      }),
    );
    expect(alicePull.status).toBe(200);
    const pullData = (await alicePull.json()) as { records: Array<{ recordId: string }> };
    expect(pullData.records).toHaveLength(1);

    const aliceStatus = await syncStatusGet(
      new Request("http://localhost:8000/api/sync/status", {
        headers: { Authorization: `Bearer ${aliceAuth.sessionToken}` },
      }),
    );
    expect(aliceStatus.status).toBe(200);
    const statusData = (await aliceStatus.json()) as { ownerId?: string; totalRecords: number };
    expect(statusData.ownerId).toBe("owner-alice");
    expect(statusData.totalRecords).toBe(1);

    // Bob pulling Alice's records -> 403
    const bobPullAlice = await syncPullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-alice", {
        headers: { Authorization: `Bearer ${bobAuth.sessionToken}` },
      }),
    );
    expect(bobPullAlice.status).toBe(403);

    // Alice logs out -> /api/auth/me returns authenticated: false, sync returns 401
    const logoutRes = await logoutPost(
      new Request("http://localhost:8000/api/auth/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${aliceAuth.sessionToken}` },
      }),
    );
    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({ ok: true, revoked: true });

    const meAfterLogout = await meGet(
      new Request("http://localhost:8000/api/auth/me", {
        headers: { Authorization: `Bearer ${aliceAuth.sessionToken}` },
      }),
    );
    expect(await meAfterLogout.json()).toEqual({ authenticated: false, user: null });

    const pullAfterLogout = await syncPullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-alice", {
        headers: { Authorization: `Bearer ${aliceAuth.sessionToken}` },
      }),
    );
    expect(pullAfterLogout.status).toBe(401);
  });

  describe("deleteAccountByOwnerId", () => {
    it("succeeds on a minimal database where optional tables do not exist yet", async () => {
      const alice = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice", email: "alice@example.com" },
        { currentOwnerId: "owner-alice" },
      );

      const result = await deleteAccountByOwnerId(client, "owner-alice");

      expect(result).toEqual({
        ok: true,
        deletedOwnerId: "owner-alice",
        deleted: {
          syncRecords: 0,
          syncDevices: 0,
          authSessions: 1,
          oauthTokens: 0,
          sharedMeals: 0,
        },
      });
      expect(await getAuthSessionByToken(client, alice.sessionToken)).toBeNull();
      expect(await isOwnerBound(client, "owner-alice")).toBe(false);
    });

    it("atomically deletes all target owner rows across every table while leaving other owners untouched", async () => {
      await ensureSyncSchema(client);
      await ensureMcpOAuthSchema(client);
      await ensureShareSchema(client);

      const nowIso = "2026-12-27T10:00:00.000Z";
      const futureIso = "2027-12-27T10:00:00.000Z";

      // Create two sessions for Alice (phone + tablet) and one session for Bob
      const alice1 = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice", email: "alice@example.com" },
        { currentOwnerId: "owner-alice", deviceId: "alice-phone" },
      );
      const alice2 = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice", email: "alice@example.com" },
        { deviceId: "alice-tablet" },
      );
      const bob = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-bob", email: "bob@example.com" },
        { currentOwnerId: "owner-bob", deviceId: "bob-phone" },
      );

      // Insert Apple owner_identities rows for both owners
      await client.batch(
        [
          {
            sql: `INSERT INTO owner_identities (provider, provider_sub, owner_id, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?)`,
            args: ["apple", "apple-alice", "owner-alice", nowIso, nowIso],
          },
          {
            sql: `INSERT INTO owner_identities (provider, provider_sub, owner_id, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?)`,
            args: ["apple", "apple-bob", "owner-bob", nowIso, nowIso],
          },
        ],
        "write",
      );

      // Push sync records & devices for both Alice (2 records across 2 devices) and Bob (1 record, 1 device)
      await applySyncPush(client, {
        ...makePushBody("owner-alice", "food-a1"),
        deviceId: "alice-phone",
      });
      await applySyncPush(client, {
        ...makePushBody("owner-alice", "food-a2"),
        deviceId: "alice-tablet",
      });
      await applySyncPush(client, {
        ...makePushBody("owner-bob", "food-b1"),
        deviceId: "bob-phone",
      });

      // Seed OAuth auth codes, access tokens, and refresh tokens for Alice (3 total) and Bob (3 total)
      await client.batch(
        [
          {
            sql: `INSERT INTO oauth_auth_codes (code_hash, client_id, redirect_uri, code_challenge, owner_id, google_sub, scope, expires_at, created_at)
                  VALUES (?, 'c1', 'http://localhost/cb', 'ch', ?, ?, 'diana:mcp', ?, ?)`,
            args: ["code-alice", "owner-alice", "sub-alice", futureIso, nowIso],
          },
          {
            sql: `INSERT INTO oauth_access_tokens (token_hash, client_id, owner_id, google_sub, scope, expires_at, created_at, last_used_at)
                  VALUES (?, 'c1', ?, ?, 'diana:mcp', ?, ?, ?)`,
            args: ["at-alice", "owner-alice", "sub-alice", futureIso, nowIso, nowIso],
          },
          {
            sql: `INSERT INTO oauth_refresh_tokens (token_hash, client_id, owner_id, google_sub, scope, expires_at, created_at)
                  VALUES (?, 'c1', ?, ?, 'diana:mcp', ?, ?)`,
            args: ["rt-alice", "owner-alice", "sub-alice", futureIso, nowIso],
          },
          {
            sql: `INSERT INTO oauth_auth_codes (code_hash, client_id, redirect_uri, code_challenge, owner_id, google_sub, scope, expires_at, created_at)
                  VALUES (?, 'c1', 'http://localhost/cb', 'ch', ?, ?, 'diana:mcp', ?, ?)`,
            args: ["code-bob", "owner-bob", "sub-bob", futureIso, nowIso],
          },
          {
            sql: `INSERT INTO oauth_access_tokens (token_hash, client_id, owner_id, google_sub, scope, expires_at, created_at, last_used_at)
                  VALUES (?, 'c1', ?, ?, 'diana:mcp', ?, ?, ?)`,
            args: ["at-bob", "owner-bob", "sub-bob", futureIso, nowIso, nowIso],
          },
          {
            sql: `INSERT INTO oauth_refresh_tokens (token_hash, client_id, owner_id, google_sub, scope, expires_at, created_at)
                  VALUES (?, 'c1', ?, ?, 'diana:mcp', ?, ?)`,
            args: ["rt-bob", "owner-bob", "sub-bob", futureIso, nowIso],
          },
        ],
        "write",
      );

      // Seed shared meals for Alice (2) and Bob (1)
      const sampleMeal = {
        title: "Owsianka",
        typicalHour: 8,
        items: [
          {
            foodId: "food-oats",
            name: "Oats",
            source: "polish-staples" as const,
            servingId: "g-100",
            servingLabel: "100 g",
            servingGrams: 100,
            amount: 0.8,
            totalGrams: 80,
            kcal: 300,
            protein: 10,
            carbs: 50,
            fat: 6,
          },
        ],
      };
      const aliceShare1 = await createSharedMeal(client, sampleMeal, { createdByOwnerId: "owner-alice" });
      const aliceShare2 = await createSharedMeal(client, sampleMeal, { createdByOwnerId: "owner-alice" });
      const bobShare = await createSharedMeal(client, sampleMeal, { createdByOwnerId: "owner-bob" });

      // Delete Alice's account
      const result = await deleteAccountByOwnerId(client, "owner-alice");

      expect(result).toEqual({
        ok: true,
        deletedOwnerId: "owner-alice",
        deleted: {
          syncRecords: 2,
          syncDevices: 2,
          authSessions: 2,
          oauthTokens: 3,
          sharedMeals: 2,
        },
      });

      // Alice's sessions, account binding, identities, and shares are gone
      expect(await getAuthSessionByToken(client, alice1.sessionToken)).toBeNull();
      expect(await getAuthSessionByToken(client, alice2.sessionToken)).toBeNull();
      expect(await isOwnerBound(client, "owner-alice")).toBe(false);
      expect(await getSharedMeal(client, aliceShare1.shareId)).toBeNull();
      expect(await getSharedMeal(client, aliceShare2.shareId)).toBeNull();

      const remainingAliceIdentities = await client.execute({
        sql: `SELECT * FROM owner_identities WHERE owner_id = ?`,
        args: ["owner-alice"],
      });
      expect(remainingAliceIdentities.rows).toHaveLength(0);

      // Bob's account, session, identities, sync records, devices, OAuth tokens, and shares are untouched
      expect(await getAuthSessionByToken(client, bob.sessionToken)).toEqual(bob.user);
      expect(await isOwnerBound(client, "owner-bob")).toBe(true);
      expect(await getSharedMeal(client, bobShare.shareId)).not.toBeNull();

      const bobIdentities = await client.execute({
        sql: `SELECT * FROM owner_identities WHERE owner_id = ?`,
        args: ["owner-bob"],
      });
      expect(bobIdentities.rows).toHaveLength(2);

      const bobSyncRecords = await client.execute({
        sql: `SELECT * FROM sync_records WHERE owner_id = ?`,
        args: ["owner-bob"],
      });
      expect(bobSyncRecords.rows).toHaveLength(1);

      const bobDevices = await client.execute({
        sql: `SELECT * FROM sync_devices WHERE owner_id = ?`,
        args: ["owner-bob"],
      });
      expect(bobDevices.rows).toHaveLength(1);

      const bobAccessTokens = await client.execute({
        sql: `SELECT * FROM oauth_access_tokens WHERE owner_id = ?`,
        args: ["owner-bob"],
      });
      expect(bobAccessTokens.rows).toHaveLength(1);
    });

    it("deletes food_photo rows from sync_records for the target owner while preserving other owners' photos", async () => {
      await ensureSyncSchema(client);

      await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice-photo", email: "alice-photo@example.com" },
        { currentOwnerId: "owner-alice-photo", deviceId: "alice-phone" },
      );
      await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-bob-photo", email: "bob-photo@example.com" },
        { currentOwnerId: "owner-bob-photo", deviceId: "bob-phone" },
      );

      await applySyncPush(client, {
        schemaVersion: SYNC_SCHEMA_VERSION,
        ownerId: "owner-alice-photo",
        deviceId: "alice-phone",
        platform: "ios",
        records: [
          {
            mutationId: "mut-alice-photo-1",
            ownerId: "owner-alice-photo",
            entityType: "food_photo",
            recordId: "photo-a1",
            op: "upsert",
            updatedAt: "2026-12-29T10:00:00.000Z",
            dateKey: "2026-12-29",
            payload: {
              id: "photo-a1",
              date: "2026-12-29",
              mimeType: "image/jpeg",
              width: 480,
              height: 360,
              imageBase64: "/9j/4AAQSkZJRgABAQAAAQABAAD/alice==",
              createdAt: "2026-12-29T10:00:00.000Z",
            },
          },
        ],
      });
      await applySyncPush(client, {
        schemaVersion: SYNC_SCHEMA_VERSION,
        ownerId: "owner-bob-photo",
        deviceId: "bob-phone",
        platform: "android",
        records: [
          {
            mutationId: "mut-bob-photo-1",
            ownerId: "owner-bob-photo",
            entityType: "food_photo",
            recordId: "photo-b1",
            op: "upsert",
            updatedAt: "2026-12-29T10:05:00.000Z",
            dateKey: "2026-12-29",
            payload: {
              id: "photo-b1",
              date: "2026-12-29",
              mimeType: "image/jpeg",
              width: 480,
              height: 360,
              imageBase64: "/9j/4AAQSkZJRgABAQAAAQABAAD/bob==",
              createdAt: "2026-12-29T10:05:00.000Z",
            },
          },
        ],
      });

      const result = await deleteAccountByOwnerId(client, "owner-alice-photo");
      expect(result.ok).toBe(true);
      expect(result.deleted.syncRecords).toBe(1);

      const alicePhotos = await client.execute({
        sql: `SELECT * FROM sync_records WHERE owner_id = ? AND entity_type = 'food_photo'`,
        args: ["owner-alice-photo"],
      });
      expect(alicePhotos.rows).toHaveLength(0);

      const bobPhotos = await client.execute({
        sql: `SELECT * FROM sync_records WHERE owner_id = ? AND entity_type = 'food_photo'`,
        args: ["owner-bob-photo"],
      });
      expect(bobPhotos.rows).toHaveLength(1);
      expect(String(bobPhotos.rows[0]?.record_id)).toBe("photo-b1");
    });

    it("records a hashed deleted_owners tombstone, rejects anonymous sync with 401, and refuses re-adoption", async () => {
      const alice = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice", email: "alice@example.com" },
        { currentOwnerId: "owner-alice" },
      );

      expect(await isOwnerDeleted(client, "owner-alice")).toBe(false);

      await deleteAccountByOwnerId(client, "owner-alice");

      expect(await isOwnerDeleted(client, "owner-alice")).toBe(true);
      expect(await getAuthSessionByToken(client, alice.sessionToken)).toBeNull();

      // Raw ownerId is not stored in deleted_owners, only its SHA-256 hash
      const tombstoneRows = await client.execute("SELECT owner_id_hash FROM deleted_owners");
      expect(tombstoneRows.rows).toHaveLength(1);
      expect(String(tombstoneRows.rows[0]?.owner_id_hash)).toBe(hashOwnerId("owner-alice"));
      expect(String(tombstoneRows.rows[0]?.owner_id_hash)).not.toBe("owner-alice");

      // authorizeSyncRequest rejects anonymous access to deleted owner even when DIANA_REQUIRE_AUTH is unset
      const anonAuth = await authorizeSyncRequest(
        client,
        new Request("http://localhost:8000/api/sync/pull?ownerId=owner-alice"),
        "owner-alice",
      );
      expect(anonAuth).toEqual({
        ok: false,
        status: 401,
        error: "Account has been deleted",
      });

      // bindGoogleAccountAndCreateSession refuses to re-adopt the deleted currentOwnerId
      const reSignIn = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice", email: "alice@example.com" },
        { currentOwnerId: "owner-alice" },
      );
      expect(reSignIn.adoptedExistingOwner).toBe(false);
      expect(reSignIn.user.ownerId).not.toBe("owner-alice");
      expect(reSignIn.user.ownerId).toMatch(/^[a-f0-9-]{36}$/);
    });

    it("deletes Apple-bound and Apple+Google linked accounts across owner_identities, owner_accounts, and auth_sessions and tombstones the owner", async () => {
      const nowIso = "2026-12-27T10:00:00.000Z";

      // 1. Apple-only bound account
      const appleOnly = await bindProviderAccountAndCreateSession(
        client,
        { provider: "apple", sub: "apple-solo-sub", email: "solo@privaterelay.appleid.com", name: "Solo Apple" },
        { currentOwnerId: "owner-apple-solo", deviceId: "iphone-solo" },
      );
      const appleOnlyDel = await deleteAccountByOwnerId(client, "owner-apple-solo");
      expect(appleOnlyDel.deleted.authSessions).toBe(1);
      expect(await getAuthSessionByToken(client, appleOnly.sessionToken)).toBeNull();
      expect(await isOwnerBound(client, "owner-apple-solo")).toBe(false);
      expect(await isOwnerDeleted(client, "owner-apple-solo")).toBe(true);

      // 2. Apple + Google linked account (with a legacy owner_accounts row too)
      const appleLinked = await bindProviderAccountAndCreateSession(
        client,
        { provider: "apple", sub: "apple-linked-sub", email: "linked@privaterelay.appleid.com" },
        { currentOwnerId: "owner-linked", deviceId: "iphone-1" },
      );
      const googleLinked = await bindProviderAccountAndCreateSession(
        client,
        { provider: "google", sub: "google-linked-sub", email: "linked@example.com", name: "Linked User" },
        { authenticatedOwnerId: "owner-linked", deviceId: "android-1" },
      );
      await client.execute({
        sql: `INSERT INTO owner_accounts (google_sub, owner_id, email, name, picture, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: ["google-linked-sub", "owner-linked", "linked@example.com", "Linked User", null, nowIso, nowIso],
      });

      const linkedDel = await deleteAccountByOwnerId(client, "owner-linked");
      expect(linkedDel.ok).toBe(true);
      expect(linkedDel.deleted.authSessions).toBe(2);

      expect(await getAuthSessionByToken(client, appleLinked.sessionToken)).toBeNull();
      expect(await getAuthSessionByToken(client, googleLinked.sessionToken)).toBeNull();
      expect(await isOwnerBound(client, "owner-linked")).toBe(false);
      expect(await isOwnerDeleted(client, "owner-linked")).toBe(true);

      const remainingIdentities = await client.execute({
        sql: `SELECT * FROM owner_identities WHERE owner_id = ?`,
        args: ["owner-linked"],
      });
      expect(remainingIdentities.rows).toHaveLength(0);

      const remainingAccounts = await client.execute({
        sql: `SELECT * FROM owner_accounts WHERE owner_id = ?`,
        args: ["owner-linked"],
      });
      expect(remainingAccounts.rows).toHaveLength(0);

      const remainingSessions = await client.execute({
        sql: `SELECT * FROM auth_sessions WHERE owner_id = ?`,
        args: ["owner-linked"],
      });
      expect(remainingSessions.rows).toHaveLength(0);
    });

    it("refuses to re-adopt a deleted ownerId when signing in with Apple", async () => {
      await bindProviderAccountAndCreateSession(
        client,
        { provider: "apple", sub: "apple-sub-del", email: "del@privaterelay.appleid.com" },
        { currentOwnerId: "owner-apple-deleted" },
      );
      await deleteAccountByOwnerId(client, "owner-apple-deleted");

      const reSignIn = await bindProviderAccountAndCreateSession(
        client,
        { provider: "apple", sub: "apple-sub-del", email: "del@privaterelay.appleid.com" },
        { currentOwnerId: "owner-apple-deleted" },
      );

      expect(reSignIn.adoptedExistingOwner).toBe(false);
      expect(reSignIn.user.ownerId).not.toBe("owner-apple-deleted");
      expect(reSignIn.user.ownerId).toMatch(/^[a-f0-9-]{36}$/);
    });

    it("throws DeletedOwnerError and creates no identity or session when authenticatedOwnerId is deleted", async () => {
      await bindGoogleAccountAndCreateSession(
        client,
        { sub: "google-sub-tomb", email: "tomb@example.com" },
        { currentOwnerId: "owner-tombstoned" },
      );
      await deleteAccountByOwnerId(client, "owner-tombstoned");

      await expect(
        bindProviderAccountAndCreateSession(
          client,
          { provider: "apple", sub: "apple-sub-new", email: "new@privaterelay.appleid.com" },
          { authenticatedOwnerId: "owner-tombstoned" },
        ),
      ).rejects.toThrow(DeletedOwnerError);

      const identities = await client.execute({
        sql: `SELECT * FROM owner_identities WHERE provider = 'apple' AND provider_sub = ?`,
        args: ["apple-sub-new"],
      });
      expect(identities.rows).toHaveLength(0);

      const sessions = await client.execute({
        sql: `SELECT * FROM auth_sessions WHERE owner_id = ?`,
        args: ["owner-tombstoned"],
      });
      expect(sessions.rows).toHaveLength(0);
    });

    it("rolls back all deletes and the tombstone if a statement inside the transaction fails", async () => {
      await ensureSyncSchema(client);

      const alice = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice", email: "alice@example.com" },
        { currentOwnerId: "owner-alice", deviceId: "alice-phone" },
      );
      await applySyncPush(client, {
        ...makePushBody("owner-alice", "food-a1"),
        deviceId: "alice-phone",
      });

      // Trigger aborts when deleting from sync_records (after owner_accounts and auth_sessions deletes)
      await client.execute(`
        CREATE TRIGGER fail_sync_records_delete
        BEFORE DELETE ON sync_records
        BEGIN
          SELECT RAISE(ABORT, 'simulated delete failure');
        END
      `);

      await expect(deleteAccountByOwnerId(client, "owner-alice")).rejects.toThrow(/simulated delete failure/);

      // Nothing was partially deleted and no tombstone was committed
      expect(await isOwnerBound(client, "owner-alice")).toBe(true);
      expect(await isOwnerDeleted(client, "owner-alice")).toBe(false);
      expect(await getAuthSessionByToken(client, alice.sessionToken)).toEqual(alice.user);

      const remainingSync = await client.execute({
        sql: `SELECT * FROM sync_records WHERE owner_id = ?`,
        args: ["owner-alice"],
      });
      expect(remainingSync.rows).toHaveLength(1);
    });

    it("rolls back AI credit deletes and starter-grant claims when deleteAccountByOwnerId fails mid-transaction", async () => {
      const alice = await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice-credits", email: "alice-credits@example.com" },
        { currentOwnerId: "owner-alice-credits", deviceId: "alice-phone" },
      );

      // Grant purchased credits (lazily creates account with starter grant + 50 purchased = 150)
      await grantAiCredits(client, "owner-alice-credits", 50, "purchase_pack", {
        refId: "receipt-rollback-1",
        revenueUsd: 2.5,
      });

      // Clear any claim written during initial grant so we prove the delete tx's claim insert rolls back too
      await client.execute("DELETE FROM ai_starter_grant_claims");

      // Trigger aborts at the very end of the batch (after ai_credit_ledger, ai_credit_accounts deletes and claim insert)
      await client.execute(`
        CREATE TRIGGER fail_deleted_owners_insert
        BEFORE INSERT ON deleted_owners
        BEGIN
          SELECT RAISE(ABORT, 'simulated tombstone failure');
        END
      `);

      await expect(deleteAccountByOwnerId(client, "owner-alice-credits")).rejects.toThrow(
        /simulated tombstone failure/,
      );

      // Auth, credit balance, credit ledger, and starter-grant claims all rolled back cleanly
      expect(await isOwnerBound(client, "owner-alice-credits")).toBe(true);
      expect(await isOwnerDeleted(client, "owner-alice-credits")).toBe(false);
      expect(await getAuthSessionByToken(client, alice.sessionToken)).toEqual(alice.user);

      const credits = await getOrCreateAiCredits(client, "owner-alice-credits");
      expect(credits).toEqual({ balance: 150, totalGranted: 150, totalSpent: 0, initialFreeGrant: 100 });

      const ledgerRows = await client.execute({
        sql: `SELECT * FROM ai_credit_ledger WHERE owner_id = ?`,
        args: ["owner-alice-credits"],
      });
      expect(ledgerRows.rows).toHaveLength(2);

      const claimRows = await client.execute({
        sql: `SELECT * FROM ai_starter_grant_claims WHERE identity_hash = ?`,
        args: [hashProviderIdentityForCredits("google", "sub-alice-credits")],
      });
      expect(claimRows.rows).toHaveLength(0);
    });

    it("purges leaderboard_entries for the deleted owner while leaving other owners intact", async () => {
      await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice-lb", email: "alice-lb@example.com" },
        { currentOwnerId: "owner-alice-lb" },
      );
      await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-bob-lb", email: "bob-lb@example.com" },
        { currentOwnerId: "owner-bob-lb" },
      );

      await upsertLeaderboardEntry(client, "owner-alice-lb", {
        alias: "alice_lb",
        weekKey: "2026-12-21",
        currentStreak: 99,
        weeklyCompliancePct: 91,
        loggedDays: 7,
        perfectWeeksStreak: 5,
      });
      await upsertLeaderboardEntry(client, "owner-bob-lb", {
        alias: "bob_lb",
        weekKey: "2026-12-21",
        currentStreak: 45,
        weeklyCompliancePct: 87,
        loggedDays: 6,
        perfectWeeksStreak: 3,
      });

      await deleteAccountByOwnerId(client, "owner-alice-lb");

      const aliceRows = await client.execute({
        sql: `SELECT * FROM leaderboard_entries WHERE owner_id = ?`,
        args: ["owner-alice-lb"],
      });
      expect(aliceRows.rows).toHaveLength(0);

      const bobRows = await client.execute({
        sql: `SELECT * FROM leaderboard_entries WHERE owner_id = ?`,
        args: ["owner-bob-lb"],
      });
      expect(bobRows.rows).toHaveLength(1);
      expect(String(bobRows.rows[0]?.alias)).toBe("bob_lb");
    });

    it("purges push_device_tokens for the deleted owner while leaving other owners intact", async () => {
      await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-alice-push", email: "alice-push@example.com" },
        { currentOwnerId: "owner-alice-push" },
      );
      await bindGoogleAccountAndCreateSession(
        client,
        { sub: "sub-bob-push", email: "bob-push@example.com" },
        { currentOwnerId: "owner-bob-push" },
      );

      await upsertPushDeviceToken(client, "owner-alice-push", {
        platform: "ios",
        token: "apns-alice-token-delete-1",
      });
      await upsertPushDeviceToken(client, "owner-bob-push", {
        platform: "android",
        token: "fcm-bob-token-keep-12345",
      });

      await deleteAccountByOwnerId(client, "owner-alice-push");

      expect(await listPushDeviceTokensForOwner(client, "owner-alice-push")).toEqual([]);
      expect((await listPushDeviceTokensForOwner(client, "owner-bob-push")).map((t) => t.token)).toEqual([
        "fcm-bob-token-keep-12345",
      ]);
    });
  });

  it("migrates legacy owner_accounts and auth_sessions without provider column idempotently", async () => {
    const legacyClient = createSyncDbClient(":memory:");
    try {
      await legacyClient.batch(
        [
          `CREATE TABLE owner_accounts (
            google_sub TEXT PRIMARY KEY,
            owner_id TEXT UNIQUE NOT NULL,
            email TEXT NOT NULL,
            name TEXT,
            picture TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )`,
          `CREATE TABLE auth_sessions (
            token_hash TEXT PRIMARY KEY,
            owner_id TEXT NOT NULL,
            google_sub TEXT NOT NULL,
            device_id TEXT,
            expires_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            last_used_at TEXT NOT NULL
          )`,
        ],
        "write",
      );

      const legacyToken = `${SESSION_TOKEN_PREFIX}legacy-google-session-token`;
      const createdAt = "2026-12-20T10:00:00.000Z";
      const expiresAt = "2027-03-20T10:00:00.000Z";
      await legacyClient.batch(
        [
          {
            sql: `INSERT INTO owner_accounts (google_sub, owner_id, email, name, picture, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?)`,
            args: ["legacy-sub", "legacy-owner", "legacy@example.com", "Legacy User", null, createdAt, createdAt],
          },
          {
            sql: `INSERT INTO auth_sessions (token_hash, owner_id, google_sub, device_id, expires_at, created_at, last_used_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?)`,
            args: [
              hashSessionToken(legacyToken),
              "legacy-owner",
              "legacy-sub",
              "old-phone",
              expiresAt,
              createdAt,
              createdAt,
            ],
          },
        ],
        "write",
      );

      await ensureAuthSchema(legacyClient);

      expect(await isOwnerBound(legacyClient, "legacy-owner")).toBe(true);
      const user = await getAuthSessionByToken(legacyClient, legacyToken, new Date("2026-12-25T10:00:00.000Z"));
      expect(user).toEqual({
        ownerId: "legacy-owner",
        provider: "google",
        providerSub: "legacy-sub",
        googleSub: "legacy-sub",
        email: "legacy@example.com",
        name: "Legacy User",
        boundAt: createdAt,
      });

      const identityRows = await legacyClient.execute("SELECT provider, provider_sub, owner_id FROM owner_identities");
      expect(identityRows.rows).toHaveLength(1);
      expect(String(identityRows.rows[0]?.provider)).toBe("google");
      expect(String(identityRows.rows[0]?.provider_sub)).toBe("legacy-sub");
      expect(String(identityRows.rows[0]?.owner_id)).toBe("legacy-owner");
    } finally {
      legacyClient.close();
    }
  });

  it("wires /api/auth/apple end-to-end: claims owner, recovers on second device, preserves name/email, enforces sync auth, and revokes on logout", async () => {
    process.env.DIANA_SYNC_DB_URL = ":memory:";

    expect(appleOptions().status).toBe(204);

    setAppleTokenVerifierForTests(async (identityToken, opts) => {
      if (identityToken === "apple-token-first") {
        expect(opts?.rawNonce).toBe("raw-nonce-123456");
        return {
          sub: "001234.abcdef.0001",
          email: "priv@privaterelay.appleid.com",
        };
      }
      if (identityToken === "apple-token-repeat") {
        return { sub: "001234.abcdef.0001" };
      }
      if (identityToken === "apple-token-other") {
        return { sub: "009999.other.0002", email: "other@example.com" };
      }
      throw new AppleAuthError("Invalid Apple identity token", 401);
    });

    // Invalid token -> 401
    const badRes = await applePost(
      new Request("http://localhost:8000/api/auth/apple", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identityToken: "bad-apple-token-value" }),
      }),
    );
    expect(badRes.status).toBe(401);

    // First sign-in claims unbound currentOwnerId, saves fullName, ignores unverified body.email
    const firstRes = await applePost(
      new Request("http://localhost:8000/api/auth/apple", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identityToken: "apple-token-first",
          rawNonce: "raw-nonce-123456",
          fullName: "Jan Kowalski",
          email: "spoofed@evil.example.com",
          currentOwnerId: "owner-apple-1",
          deviceId: "iphone-1",
          platform: "ios",
        }),
      }),
    );
    expect(firstRes.status).toBe(200);
    const firstBody = (await firstRes.json()) as {
      ok: boolean;
      sessionToken: string;
      adoptedExistingOwner: boolean;
      user: {
        ownerId: string;
        provider: string;
        providerSub?: string;
        appleSub?: string;
        email?: string;
        name?: string;
      };
    };
    expect(firstBody.adoptedExistingOwner).toBe(true);
    expect(firstBody.user.ownerId).toBe("owner-apple-1");
    expect(firstBody.user.provider).toBe("apple");
    expect(firstBody.user.providerSub).toBe("001234.abcdef.0001");
    expect(firstBody.user.appleSub).toBe("001234.abcdef.0001");
    expect(firstBody.user.email).toBe("priv@privaterelay.appleid.com");
    expect(firstBody.user.name).toBe("Jan Kowalski");

    // Second device / repeat sign-in omits fullName & email -> recovers canonical ownerId and preserves name & email
    const repeatRes = await applePost(
      new Request("http://localhost:8000/api/auth/apple", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identityToken: "apple-token-repeat",
          currentOwnerId: "owner-iphone-2-anon",
          deviceId: "ipad-2",
          platform: "ios",
        }),
      }),
    );
    expect(repeatRes.status).toBe(200);
    const repeatBody = (await repeatRes.json()) as typeof firstBody;
    expect(repeatBody.adoptedExistingOwner).toBe(false);
    expect(repeatBody.user.ownerId).toBe("owner-apple-1");
    expect(repeatBody.user.email).toBe("priv@privaterelay.appleid.com");
    expect(repeatBody.user.name).toBe("Jan Kowalski");

    // Other Apple user signs in
    const otherRes = await applePost(
      new Request("http://localhost:8000/api/auth/apple", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identityToken: "apple-token-other",
          currentOwnerId: "owner-apple-other",
        }),
      }),
    );
    expect(otherRes.status).toBe(200);
    const otherBody = (await otherRes.json()) as typeof firstBody;

    // Anonymous push to Apple-bound owner -> 401
    const anonPush = await syncPushPost(
      new Request("http://localhost:8000/api/sync/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(makePushBody("owner-apple-1")),
      }),
    );
    expect(anonPush.status).toBe(401);

    // Other Apple user pushing to owner-apple-1 -> 403
    const crossPush = await syncPushPost(
      new Request("http://localhost:8000/api/sync/push", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${otherBody.sessionToken}`,
        },
        body: JSON.stringify(makePushBody("owner-apple-1")),
      }),
    );
    expect(crossPush.status).toBe(403);

    // Own Apple session pushing & pulling -> 200
    const ownPush = await syncPushPost(
      new Request("http://localhost:8000/api/sync/push", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${repeatBody.sessionToken}`,
        },
        body: JSON.stringify(makePushBody("owner-apple-1")),
      }),
    );
    expect(ownPush.status).toBe(200);

    // GET /api/auth/me works for Apple session
    const meRes = await meGet(
      new Request("http://localhost:8000/api/auth/me", {
        headers: { Authorization: `Bearer ${repeatBody.sessionToken}` },
      }),
    );
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as {
      authenticated: boolean;
      user: { ownerId: string; provider: string; appleSub?: string; email?: string; name?: string } | null;
    };
    expect(meBody.authenticated).toBe(true);
    expect(meBody.user?.ownerId).toBe("owner-apple-1");
    expect(meBody.user?.provider).toBe("apple");
    expect(meBody.user?.appleSub).toBe("001234.abcdef.0001");
    expect(meBody.user?.email).toBe("priv@privaterelay.appleid.com");
    expect(meBody.user?.name).toBe("Jan Kowalski");

    // POST /api/auth/logout revokes Apple session
    const logoutRes = await logoutPost(
      new Request("http://localhost:8000/api/auth/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${repeatBody.sessionToken}` },
      }),
    );
    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({ ok: true, revoked: true });

    const meAfterLogout = await meGet(
      new Request("http://localhost:8000/api/auth/me", {
        headers: { Authorization: `Bearer ${repeatBody.sessionToken}` },
      }),
    );
    expect(await meAfterLogout.json()).toEqual({ authenticated: false, user: null });
  });

  it("links a second provider to the authenticated ownerId and returns 409 on conflict", async () => {
    process.env.DIANA_SYNC_DB_URL = ":memory:";

    setGoogleTokenVerifierForTests(async (idToken) => {
      if (idToken === "google-alice-token") {
        return { sub: "g-sub-alice", email: "alice@example.com", name: "Alice" };
      }
      if (idToken === "google-bob-token") {
        return { sub: "g-sub-bob", email: "bob@example.com", name: "Bob" };
      }
      throw new GoogleAuthError("Invalid Google token", 401);
    });

    setAppleTokenVerifierForTests(async (identityToken) => {
      if (identityToken === "apple-alice-token") {
        return { sub: "a-sub-alice", email: "alice@privaterelay.appleid.com" };
      }
      if (identityToken === "apple-bob-token") {
        return { sub: "a-sub-bob", email: "bob@privaterelay.appleid.com" };
      }
      throw new AppleAuthError("Invalid Apple token", 401);
    });

    // Alice signs in with Google first
    const googleAliceRes = await googlePost(
      new Request("http://localhost:8000/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: "google-alice-token", currentOwnerId: "owner-alice" }),
      }),
    );
    expect(googleAliceRes.status).toBe(200);
    const googleAlice = (await googleAliceRes.json()) as { sessionToken: string; user: { ownerId: string } };

    // Bob signs in with Apple separately (different ownerId)
    const appleBobRes = await applePost(
      new Request("http://localhost:8000/api/auth/apple", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identityToken: "apple-bob-token", currentOwnerId: "owner-bob" }),
      }),
    );
    expect(appleBobRes.status).toBe(200);
    const appleBob = (await appleBobRes.json()) as { sessionToken: string; user: { ownerId: string } };

    // Authenticated Google Alice links her Apple account -> shares "owner-alice"
    const linkAliceAppleRes = await applePost(
      new Request("http://localhost:8000/api/auth/apple", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${googleAlice.sessionToken}`,
        },
        body: JSON.stringify({ identityToken: "apple-alice-token", fullName: "Alice Apple" }),
      }),
    );
    expect(linkAliceAppleRes.status).toBe(200);
    const linkedAppleAlice = (await linkAliceAppleRes.json()) as {
      adoptedExistingOwner: boolean;
      sessionToken: string;
      user: { ownerId: string; provider: string; appleSub?: string };
    };
    expect(linkedAppleAlice.adoptedExistingOwner).toBe(true);
    expect(linkedAppleAlice.user.ownerId).toBe("owner-alice");
    expect(linkedAppleAlice.user.provider).toBe("apple");
    expect(linkedAppleAlice.user.appleSub).toBe("a-sub-alice");

    // Authenticated Google Alice attempting to link Bob's already-bound Apple account -> 409 conflict
    const conflictAppleRes = await applePost(
      new Request("http://localhost:8000/api/auth/apple", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${googleAlice.sessionToken}`,
        },
        body: JSON.stringify({ identityToken: "apple-bob-token" }),
      }),
    );
    expect(conflictAppleRes.status).toBe(409);

    // Authenticated Apple Bob attempting to link Alice's already-bound Google account -> 409 conflict
    const conflictGoogleRes = await googlePost(
      new Request("http://localhost:8000/api/auth/google", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${appleBob.sessionToken}`,
        },
        body: JSON.stringify({ idToken: "google-alice-token" }),
      }),
    );
    expect(conflictGoogleRes.status).toBe(409);

    // Direct bindProviderAccountAndCreateSession throws AuthConflictError on conflict
    await expect(
      bindProviderAccountAndCreateSession(
        client,
        { provider: "apple", sub: "sub-x" },
        { currentOwnerId: "owner-x" },
      ).then(() =>
        bindProviderAccountAndCreateSession(
          client,
          { provider: "apple", sub: "sub-x" },
          { authenticatedOwnerId: "owner-y" },
        ),
      ),
    ).rejects.toThrow(AuthConflictError);
  });

  it("returns 401 when an invalid, revoked, or expired Bearer token is sent to /api/auth/apple or /api/auth/google", async () => {
    process.env.DIANA_SYNC_DB_URL = ":memory:";

    setGoogleTokenVerifierForTests(async () => ({
      sub: "g-sub-m1",
      email: "m1@example.com",
      name: "M1 User",
    }));
    setAppleTokenVerifierForTests(async () => ({
      sub: "a-sub-m1",
      email: "m1@privaterelay.appleid.com",
    }));

    // Create and then revoke a real session token so we test both unknown and revoked tokens
    const initRes = await googlePost(
      new Request("http://localhost:8000/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: "valid-google-token-m1", currentOwnerId: "owner-m1" }),
      }),
    );
    expect(initRes.status).toBe(200);
    const { sessionToken: revokedToken } = (await initRes.json()) as { sessionToken: string };
    await logoutPost(
      new Request("http://localhost:8000/api/auth/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${revokedToken}` },
      }),
    );

    for (const badToken of [`${SESSION_TOKEN_PREFIX}nonexistent-token`, revokedToken, "not-a-session-prefix"]) {
      const appleRes = await applePost(
        new Request("http://localhost:8000/api/auth/apple", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${badToken}`,
          },
          body: JSON.stringify({ identityToken: "valid-apple-token-m1" }),
        }),
      );
      expect(appleRes.status).toBe(401);
      expect(await appleRes.json()).toEqual({ ok: false, error: "Invalid or expired session token" });

      const googleRes = await googlePost(
        new Request("http://localhost:8000/api/auth/google", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${badToken}`,
          },
          body: JSON.stringify({ idToken: "valid-google-token-m1" }),
        }),
      );
      expect(googleRes.status).toBe(401);
      expect(await googleRes.json()).toEqual({ ok: false, error: "Invalid or expired session token" });
    }
  });

  it("returns 413 for oversized request bodies (>32 KB) on /api/auth/apple and /api/auth/google", async () => {
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    const oversizedBody = JSON.stringify({
      identityToken: "x".repeat(40_000),
      idToken: "x".repeat(40_000),
    });

    const appleRes = await applePost(
      new Request("http://localhost:8000/api/auth/apple", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: oversizedBody,
      }),
    );
    expect(appleRes.status).toBe(413);

    const googleRes = await googlePost(
      new Request("http://localhost:8000/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: oversizedBody,
      }),
    );
    expect(googleRes.status).toBe(413);
  });
});

describe("appleAuth", () => {
  const key1 = generateRsaKeyPair("apple-kid-1");
  const key2 = generateRsaKeyPair("apple-kid-2");
  const fixedNowMs = Date.parse("2026-12-27T12:00:00.000Z");
  const validExp = Math.floor(fixedNowMs / 1000) + 3600;
  const originalAppleClientIds = process.env.DIANA_APPLE_CLIENT_IDS;

  beforeEach(() => {
    resetAppleJwksCacheForTests();
    setAppleTokenVerifierForTests(null);
    delete process.env.DIANA_APPLE_CLIENT_IDS;
  });

  afterEach(() => {
    resetAppleJwksCacheForTests();
    setAppleTokenVerifierForTests(null);
    if (originalAppleClientIds === undefined) {
      delete process.env.DIANA_APPLE_CLIENT_IDS;
    } else {
      process.env.DIANA_APPLE_CLIENT_IDS = originalAppleClientIds;
    }
  });

  it("verifies a valid RS256 Apple identity token with boolean or string email_verified and missing email", async () => {
    const fetchFn = makeJwksFetch([key1.jwk]);

    const tokenBool = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      {
        iss: "https://appleid.apple.com",
        aud: "app.diana.calories",
        sub: "001234.apple.sub",
        email: "alice@example.com",
        email_verified: true,
        is_private_email: false,
        exp: validExp,
      },
      key1.privateKey,
    );
    expect(
      await verifyAppleIdentityToken(tokenBool, {
        allowedClientIds: ["app.diana.calories"],
        fetchFn,
        nowMs: fixedNowMs,
      }),
    ).toEqual({
      sub: "001234.apple.sub",
      email: "alice@example.com",
    });

    // Apple also sends string "true" for email_verified and is_private_email
    const tokenString = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      {
        iss: "https://appleid.apple.com",
        aud: "app.diana.calories",
        sub: "001234.apple.sub",
        email: "hidden@privaterelay.appleid.com",
        email_verified: "true",
        is_private_email: "true",
        exp: validExp,
      },
      key1.privateKey,
    );
    expect(
      await verifyAppleIdentityToken(tokenString, {
        allowedClientIds: ["app.diana.calories"],
        fetchFn,
        nowMs: fixedNowMs,
      }),
    ).toEqual({
      sub: "001234.apple.sub",
      email: "hidden@privaterelay.appleid.com",
    });

    // Missing email is allowed
    const tokenNoEmail = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      {
        iss: "https://appleid.apple.com",
        aud: "app.diana.calories",
        sub: "001234.apple.sub",
        exp: validExp,
      },
      key1.privateKey,
    );
    expect(
      await verifyAppleIdentityToken(tokenNoEmail, {
        allowedClientIds: ["app.diana.calories"],
        fetchFn,
        nowMs: fixedNowMs,
      }),
    ).toEqual({
      sub: "001234.apple.sub",
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("verifies SHA-256 rawNonce match and rejects missing or mismatched nonce", async () => {
    const fetchFn = makeJwksFetch([key1.jwk]);
    const rawNonce = "my-random-raw-nonce-xyz";
    const hashedNonce = crypto.createHash("sha256").update(rawNonce, "utf8").digest("hex");

    const validToken = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      {
        iss: "https://appleid.apple.com",
        aud: "app.diana.calories",
        sub: "apple-sub-nonce",
        nonce: hashedNonce,
        exp: validExp,
      },
      key1.privateKey,
    );

    const verified = await verifyAppleIdentityToken(validToken, {
      allowedClientIds: ["app.diana.calories"],
      rawNonce,
      fetchFn,
      nowMs: fixedNowMs,
    });
    expect(verified.sub).toBe("apple-sub-nonce");

    // Wrong rawNonce rejected with 401
    await expect(
      verifyAppleIdentityToken(validToken, {
        allowedClientIds: ["app.diana.calories"],
        rawNonce: "different-raw-nonce",
        fetchFn,
        nowMs: fixedNowMs,
      }),
    ).rejects.toThrow(/nonce/i);

    // Omitting rawNonce when token carries a nonce claim -> rejected with 401
    let missingRawNonceErr: unknown;
    try {
      await verifyAppleIdentityToken(validToken, {
        allowedClientIds: ["app.diana.calories"],
        fetchFn,
        nowMs: fixedNowMs,
      });
    } catch (err) {
      missingRawNonceErr = err;
    }
    expect(missingRawNonceErr).toBeInstanceOf(AppleAuthError);
    expect((missingRawNonceErr as AppleAuthError).status).toBe(401);
    expect((missingRawNonceErr as AppleAuthError).message).toMatch(/nonce required/i);

    // Missing nonce claim in token when rawNonce supplied -> rejected with 401
    const noNonceToken = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      {
        iss: "https://appleid.apple.com",
        aud: "app.diana.calories",
        sub: "apple-sub-nonce",
        exp: validExp,
      },
      key1.privateKey,
    );
    await expect(
      verifyAppleIdentityToken(noNonceToken, {
        allowedClientIds: ["app.diana.calories"],
        rawNonce,
        fetchFn,
        nowMs: fixedNowMs,
      }),
    ).rejects.toThrow(/nonce/i);
  });

  it("rejects wrong iss, wrong aud, expired exp, future nbf, unverified email, tampered sig, and unconfigured DIANA_APPLE_CLIENT_IDS (503)", async () => {
    const fetchFn = makeJwksFetch([key1.jwk]);
    const basePayload = {
      iss: "https://appleid.apple.com",
      aud: "app.diana.calories",
      sub: "apple-sub-1",
      email: "user@example.com",
      email_verified: "true",
      exp: validExp,
    };

    // Unconfigured DIANA_APPLE_CLIENT_IDS -> 503 before fetching JWKS
    const validToken = signTestJwt({ alg: "RS256", kid: key1.kid }, basePayload, key1.privateKey);
    let caught: unknown;
    try {
      await verifyAppleIdentityToken(validToken, { fetchFn, nowMs: fixedNowMs });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AppleAuthError);
    expect((caught as AppleAuthError).status).toBe(503);
    expect(fetchFn).not.toHaveBeenCalled();

    // Tampered signature
    const badSig = signTestJwt({ alg: "RS256", kid: key1.kid }, basePayload, key2.privateKey);
    await expect(
      verifyAppleIdentityToken(badSig, { allowedClientIds: ["app.diana.calories"], fetchFn, nowMs: fixedNowMs }),
    ).rejects.toThrow(AppleAuthError);

    // Wrong issuer
    const badIss = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      { ...basePayload, iss: "https://accounts.google.com" },
      key1.privateKey,
    );
    await expect(
      verifyAppleIdentityToken(badIss, { allowedClientIds: ["app.diana.calories"], fetchFn, nowMs: fixedNowMs }),
    ).rejects.toThrow(/issuer/i);

    // Wrong audience via env var
    process.env.DIANA_APPLE_CLIENT_IDS = "app.other.bundle, app.second.bundle";
    await expect(verifyAppleIdentityToken(validToken, { fetchFn, nowMs: fixedNowMs })).rejects.toThrow(/audience/i);

    // Expired token
    const expired = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      { ...basePayload, exp: Math.floor(fixedNowMs / 1000) - 5 },
      key1.privateKey,
    );
    await expect(
      verifyAppleIdentityToken(expired, { allowedClientIds: ["app.diana.calories"], fetchFn, nowMs: fixedNowMs }),
    ).rejects.toThrow(/expired/i);

    // Future nbf
    const futureNbf = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      { ...basePayload, nbf: Math.floor(fixedNowMs / 1000) + 120 },
      key1.privateKey,
    );
    await expect(
      verifyAppleIdentityToken(futureNbf, { allowedClientIds: ["app.diana.calories"], fetchFn, nowMs: fixedNowMs }),
    ).rejects.toThrow(/not yet valid/i);

    // Unverified email
    const unverified = signTestJwt(
      { alg: "RS256", kid: key1.kid },
      { ...basePayload, email_verified: "false" },
      key1.privateKey,
    );
    await expect(
      verifyAppleIdentityToken(unverified, { allowedClientIds: ["app.diana.calories"], fetchFn, nowMs: fixedNowMs }),
    ).rejects.toThrow(/verified/i);
  });
});
