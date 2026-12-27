import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client, TransactionMode } from "@libsql/client";
import { SYNC_SCHEMA_VERSION, type SyncPushRequest } from "@diana/contracts";
import {
  authorizeSyncRequest,
  bindGoogleAccountAndCreateSession,
  deleteAccountByOwnerId,
  getAuthSessionByToken,
  hashSessionToken,
  isOwnerBound,
  isOwnerDeleted,
  revokeAuthSession,
  SESSION_LAST_USED_THROTTLE_MS,
  SESSION_TOKEN_PREFIX,
} from "./authDb";
import {
  GoogleAuthError,
  resetGoogleJwksCacheForTests,
  setGoogleTokenVerifierForTests,
  verifyGoogleIdToken,
} from "./googleAuth";
import { closeSyncDbForTests, createSyncDbClient, ensureSyncSchema, applySyncPush, hashOwnerId } from "./syncDb";
import { ensureMcpOAuthSchema } from "./mcpOAuth";
import { createSharedMeal, ensureShareSchema, getSharedMeal } from "./shareDb";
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
    delete process.env.DIANA_SYNC_TOKEN;
    delete process.env.DIANA_REQUIRE_AUTH;
    delete process.env.DIANA_SYNC_DB_URL;
    setGoogleTokenVerifierForTests(null);
  });

  afterEach(() => {
    client.close();
    closeSyncDbForTests();
    setGoogleTokenVerifierForTests(null);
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
      // Forward-compatibility check for spec 0203's owner_identities table.
      await client.execute(`
        CREATE TABLE IF NOT EXISTS owner_identities (
          provider TEXT NOT NULL,
          provider_sub TEXT NOT NULL,
          owner_id TEXT NOT NULL,
          PRIMARY KEY (provider, provider_sub)
        )
      `);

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

      // Insert owner_identities rows for both owners
      await client.batch(
        [
          {
            sql: `INSERT INTO owner_identities (provider, provider_sub, owner_id) VALUES (?, ?, ?)`,
            args: ["apple", "apple-alice", "owner-alice"],
          },
          {
            sql: `INSERT INTO owner_identities (provider, provider_sub, owner_id) VALUES (?, ?, ?)`,
            args: ["apple", "apple-bob", "owner-bob"],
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
      expect(bobIdentities.rows).toHaveLength(1);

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
  });
});
