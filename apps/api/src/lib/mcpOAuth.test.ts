import crypto from "node:crypto";
import type { Client, TransactionMode } from "@libsql/client";
import { SYNC_SCHEMA_VERSION } from "@diana/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getAuthServerMeta } from "@/app/.well-known/oauth-authorization-server/route";
import { GET as getProtectedResourceMeta } from "@/app/.well-known/oauth-protected-resource/route";
import { POST as postMcp } from "@/app/api/mcp/route";
import { GET as getAuthorize, POST as postAuthorize } from "@/app/api/oauth/authorize/route";
import { POST as postRegister } from "@/app/api/oauth/register/route";
import { POST as postRevoke } from "@/app/api/oauth/revoke/route";
import { POST as postToken } from "@/app/api/oauth/token/route";
import { GET as getSyncStatus } from "@/app/api/sync/status/route";
import { bindGoogleAccountAndCreateSession, hashSessionToken } from "./authDb";
import { resetGoogleJwksCacheForTests, setGoogleTokenVerifierForTests } from "./googleAuth";
import {
  completeConsentAndBuildGoogleUrl,
  exchangeOAuthToken,
  handleGoogleOAuthCallback,
  isValidRedirectUri,
  MCP_OAUTH_SCOPE,
  OAUTH_BIND_COOKIE_NAME,
  OAuthError,
  prepareGoogleOAuthConsent,
  registerOAuthClient,
  type TokenRequestParams,
} from "./mcpOAuth";
import { resetRateLimiterForTests } from "./rateLimit";
import { applySyncPush, closeSyncDbForTests, getDefaultSyncDb } from "./syncDb";

function makePkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier, "ascii").digest("base64url");
  return { verifier, challenge };
}

function makeSignedRs256Jwt(privateKey: crypto.KeyObject, kid: string, payload: Record<string, unknown>): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid })).toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${headerB64}.${payloadB64}`);
  signer.end();
  const sigB64 = signer.sign(privateKey).toString("base64url");
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

describe("MCP Google OAuth 2.1 + PKCE", () => {
  let db: Client;
  let savedEnv: Record<string, string | undefined>;
  const rsaPair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const rsaJwk = { ...rsaPair.publicKey.export({ format: "jwk" }), kid: "test-kid-1", alg: "RS256", use: "sig" };

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    resetGoogleJwksCacheForTests();
    setGoogleTokenVerifierForTests(null);
    savedEnv = {
      DIANA_SYNC_DB_URL: process.env.DIANA_SYNC_DB_URL,
      DIANA_GOOGLE_WEB_CLIENT_ID: process.env.DIANA_GOOGLE_WEB_CLIENT_ID,
      DIANA_GOOGLE_WEB_CLIENT_SECRET: process.env.DIANA_GOOGLE_WEB_CLIENT_SECRET,
      DIANA_GOOGLE_CLIENT_IDS: process.env.DIANA_GOOGLE_CLIENT_IDS,
      DIANA_PUBLIC_ORIGIN: process.env.DIANA_PUBLIC_ORIGIN,
      DIANA_REQUIRE_AUTH: process.env.DIANA_REQUIRE_AUTH,
      DIANA_SYNC_TOKEN: process.env.DIANA_SYNC_TOKEN,
    };
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    process.env.DIANA_GOOGLE_WEB_CLIENT_ID = "web-client-id.apps.googleusercontent.com";
    process.env.DIANA_GOOGLE_WEB_CLIENT_SECRET = "web-client-secret";
    process.env.DIANA_GOOGLE_CLIENT_IDS = "web-client-id.apps.googleusercontent.com";
    process.env.DIANA_PUBLIC_ORIGIN = "https://mini2.tail5a0500.ts.net:10000";
    process.env.DIANA_REQUIRE_AUTH = "true";
    delete process.env.DIANA_SYNC_TOKEN;
    db = getDefaultSyncDb().client;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeSyncDbForTests();
    setGoogleTokenVerifierForTests(null);
    resetGoogleJwksCacheForTests();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const codeExpiresAt = "2026-01-01T00:05:00.000Z";

  async function seedAuthorizationCode() {
    const redirectUri = "https://example.test/callback";
    const { client_id: clientId } = await registerOAuthClient(db, { redirect_uris: [redirectUri] });
    const code = "diana_code_test";
    const { challenge, verifier: codeVerifier } = makePkcePair();
    const now = new Date("2026-01-01T00:00:00.000Z");
    await db.execute({
      sql: `INSERT INTO oauth_auth_codes (
              code_hash, client_id, redirect_uri, code_challenge, owner_id, google_sub, scope, expires_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        hashSessionToken(code),
        clientId,
        redirectUri,
        challenge,
        "test-owner",
        "test-google-sub",
        MCP_OAUTH_SCOPE,
        codeExpiresAt,
        now.toISOString(),
      ],
    });
    return { grantType: "authorization_code", clientId, code, redirectUri, codeVerifier, now };
  }

  it("uses one execute and one batch for each successful token exchange", async () => {
    const params = await seedAuthorizationCode();
    const calls: string[] = [];
    const transaction = db.transaction.bind(db);
    vi.spyOn(db, "transaction").mockImplementation(async (mode?: TransactionMode) => {
      const tx = await transaction(mode);
      const execute = tx.execute.bind(tx);
      const batch = tx.batch.bind(tx);
      vi.spyOn(tx, "execute").mockImplementation((...args) => {
        calls.push("execute");
        return execute(...args);
      });
      vi.spyOn(tx, "batch").mockImplementation((...args) => {
        calls.push("batch");
        return batch(...args);
      });
      return tx;
    });

    const tokens = await exchangeOAuthToken(db, params);
    expect(calls).toEqual(["execute", "batch"]);
    calls.length = 0;

    const refreshed = await exchangeOAuthToken(db, {
      grantType: "refresh_token",
      clientId: params.clientId,
      refreshToken: tokens.refresh_token,
      now: params.now,
    });
    expect(calls).toEqual(["execute", "batch"]);
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
  });

  it.each([
    ["expired", { now: new Date(codeExpiresAt) }, "Authorization code has expired"],
    ["bad PKCE", { codeVerifier: "x".repeat(43) }, "Invalid PKCE code_verifier"],
    ["wrong redirect", { redirectUri: "https://example.test/other" }, "redirect_uri mismatch"],
    ["wrong client", {}, "Authorization code was not issued to this client"],
  ] satisfies [string, Partial<TokenRequestParams>, string][])(
    "consumes an authorization code after %s validation failure",
    async (failure, override, message) => {
      const params = await seedAuthorizationCode();
      if (failure === "wrong client") {
        const otherClient = await registerOAuthClient(db, { redirect_uris: [params.redirectUri] });
        override = { clientId: otherClient.client_id };
      }

      await expect(exchangeOAuthToken(db, { ...params, ...override })).rejects.toMatchObject({
        code: "invalid_grant",
        message,
      });
      await expect(exchangeOAuthToken(db, params)).rejects.toThrow("Invalid or already-used authorization code");
    },
  );

  it("consumes an expired refresh token", async () => {
    const codeParams = await seedAuthorizationCode();
    const tokens = await exchangeOAuthToken(db, codeParams);
    const params = {
      grantType: "refresh_token",
      clientId: codeParams.clientId,
      refreshToken: tokens.refresh_token,
      now: codeParams.now,
    };

    await expect(exchangeOAuthToken(db, { ...params, now: new Date("2027-01-01T00:00:00.000Z") })).rejects.toThrow(
      "refresh_token has expired",
    );
    await expect(exchangeOAuthToken(db, params)).rejects.toThrow("Invalid or revoked refresh_token");
  });

  it("lets the issuing client redeem a refresh token after another client is rejected", async () => {
    const codeParams = await seedAuthorizationCode();
    const tokens = await exchangeOAuthToken(db, codeParams);
    const otherClient = await registerOAuthClient(db, { redirect_uris: [codeParams.redirectUri] });
    const params = {
      grantType: "refresh_token",
      clientId: codeParams.clientId,
      refreshToken: tokens.refresh_token,
      now: codeParams.now,
    };

    await expect(exchangeOAuthToken(db, { ...params, clientId: otherClient.client_id })).rejects.toThrow(
      "refresh_token was not issued to this client",
    );
    const refreshed = await exchangeOAuthToken(db, params);
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
  });

  it("validates redirect URIs per OAuth 2.1 rules", () => {
    expect(isValidRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(isValidRedirectUri("http://localhost:53123/callback")).toBe(true);
    expect(isValidRedirectUri("http://127.0.0.1:8080/cb")).toBe(true);
    expect(isValidRedirectUri("cursor://anysphere.cursor-retrieval/oauth/callback")).toBe(true);

    expect(isValidRedirectUri("http://evil.example.com/callback")).toBe(false);
    expect(isValidRedirectUri("javascript:alert(1)")).toBe(false);
    expect(isValidRedirectUri("mailto:user@example.com")).toBe(false);
    expect(isValidRedirectUri("about:blank")).toBe(false);
    expect(isValidRedirectUri("https://claude.ai/cb#fragment")).toBe(false);
    expect(isValidRedirectUri("")).toBe(false);
  });

  it("always requires auth on /api/mcp (even when DIANA_REQUIRE_AUTH is unset) and serves discovery metadata", async () => {
    delete process.env.DIANA_REQUIRE_AUTH;

    const prRes = getProtectedResourceMeta(new Request("http://127.0.0.1:8000/.well-known/oauth-protected-resource"));
    expect(prRes.status).toBe(200);
    const prJson = (await prRes.json()) as Record<string, unknown>;
    expect(prJson.resource).toBe("https://mini2.tail5a0500.ts.net:10000/api/mcp");
    expect(prJson.authorization_servers).toEqual(["https://mini2.tail5a0500.ts.net:10000"]);

    const asRes = getAuthServerMeta(new Request("http://127.0.0.1:8000/.well-known/oauth-authorization-server"));
    expect(asRes.status).toBe(200);
    const asJson = (await asRes.json()) as Record<string, unknown>;
    expect(asJson.authorization_endpoint).toBe("https://mini2.tail5a0500.ts.net:10000/api/oauth/authorize");
    expect(asJson.token_endpoint).toBe("https://mini2.tail5a0500.ts.net:10000/api/oauth/token");
    expect(asJson.revocation_endpoint).toBe("https://mini2.tail5a0500.ts.net:10000/api/oauth/revoke");
    expect(asJson.registration_endpoint).toBe("https://mini2.tail5a0500.ts.net:10000/api/oauth/register");

    const mcpRes = await postMcp(
      new Request("http://127.0.0.1:8000/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    expect(mcpRes.status).toBe(401);
    expect(mcpRes.headers.get("www-authenticate")).toContain(
      'resource_metadata="https://mini2.tail5a0500.ts.net:10000/.well-known/oauth-protected-resource"',
    );
  });

  it("renders consent page with browser-bound cookie, enforces CSRF binding, rotates refresh tokens, and strictly isolates MCP users", async () => {
    const aliceOwnerId = "11111111-1111-4111-8111-111111111111";
    const bobOwnerId = "22222222-2222-4222-8222-222222222222";
    await bindGoogleAccountAndCreateSession(
      db,
      { sub: "google-sub-alice", email: "alice@example.com", name: "Alice" },
      { currentOwnerId: aliceOwnerId },
    );
    await bindGoogleAccountAndCreateSession(
      db,
      { sub: "google-sub-bob", email: "bob@example.com", name: "Bob" },
      { currentOwnerId: bobOwnerId },
    );

    const nowIso = "2026-12-25T12:00:00.000Z";
    await applySyncPush(db, {
      schemaVersion: SYNC_SCHEMA_VERSION,
      ownerId: aliceOwnerId,
      deviceId: "dev-alice",
      platform: "ios",
      records: [
        {
          mutationId: "m-a1",
          ownerId: aliceOwnerId,
          entityType: "food_entry",
          recordId: "entry-alice-1",
          op: "upsert",
          updatedAt: nowIso,
          dateKey: "2026-12-25",
          payload: {
            id: "entry-alice-1",
            date: "2026-12-25",
            hour: 9,
            foodId: "oats",
            name: "Alice Oats",
            source: "polish-staples",
            servingId: "g",
            servingLabel: "100 g",
            servingGrams: 100,
            amount: 1,
            totalGrams: 100,
            kcal: 380,
            protein: 14,
            fat: 7,
            carbs: 65,
            status: "eaten",
            loggedAt: nowIso,
          },
        },
      ],
    });
    await applySyncPush(db, {
      schemaVersion: SYNC_SCHEMA_VERSION,
      ownerId: bobOwnerId,
      deviceId: "dev-bob",
      platform: "android",
      records: [
        {
          mutationId: "m-b1",
          ownerId: bobOwnerId,
          entityType: "food_entry",
          recordId: "entry-bob-1",
          op: "upsert",
          updatedAt: nowIso,
          dateKey: "2026-12-25",
          payload: {
            id: "entry-bob-1",
            date: "2026-12-25",
            hour: 12,
            foodId: "steak",
            name: "Bob Secret Steak",
            source: "polish-staples",
            servingId: "g",
            servingLabel: "200 g",
            servingGrams: 200,
            amount: 1,
            totalGrams: 200,
            kcal: 600,
            protein: 50,
            fat: 42,
            carbs: 0,
            status: "eaten",
            loggedAt: nowIso,
          },
        },
      ],
    });

    // 1. Dynamic Client Registration
    const regRes = await postRegister(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/oauth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Claude Desktop",
          redirect_uris: ["http://localhost:54321/callback"],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    expect(regRes.status).toBe(201);
    const clientMeta = (await regRes.json()) as { client_id: string };

    // 2. GET /api/oauth/authorize shows consent HTML + sets HttpOnly browser binding cookie
    const pkce = makePkcePair();
    const authUrl = new URL("https://mini2.tail5a0500.ts.net:10000/api/oauth/authorize");
    authUrl.searchParams.set("client_id", clientMeta.client_id);
    authUrl.searchParams.set("redirect_uri", "http://localhost:54321/callback");
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("code_challenge", pkce.challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "client-state-xyz");

    const consentRes = await getAuthorize(new Request(authUrl.toString()));
    expect(consentRes.status).toBe(200);
    const consentHtml = await consentRes.text();
    expect(consentHtml).toContain("Claude Desktop");
    expect(consentHtml).toContain("http://localhost:54321");
    const stateMatch = /name="state_id" value="([^"]+)"/.exec(consentHtml);
    const stateId = stateMatch?.[1] ?? "";
    expect(stateId).toBeTruthy();

    const setCookie = consentRes.headers.get("set-cookie") ?? "";
    const cookieMatch = new RegExp(`${OAUTH_BIND_COOKIE_NAME}=([^;]+)`).exec(setCookie);
    const browserToken = decodeURIComponent(cookieMatch?.[1] ?? "");
    expect(browserToken).toBeTruthy();

    // 3. POST /api/oauth/authorize with wrong/missing cookie is rejected (CSRF protection)
    const csrfRes = await postAuthorize(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/oauth/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ state_id: stateId, decision: "allow" }).toString(),
      }),
    );
    expect(csrfRes.status).toBe(400);

    // 4. POST /api/oauth/authorize with matching cookie redirects 302 to Google
    const approveRes = await postAuthorize(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/oauth/authorize", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: `${OAUTH_BIND_COOKIE_NAME}=${encodeURIComponent(browserToken)}`,
        },
        body: new URLSearchParams({ state_id: stateId, decision: "allow" }).toString(),
      }),
    );
    expect(approveRes.status).toBe(302);
    const googleLoc = new URL(approveRes.headers.get("location") ?? "");
    expect(googleLoc.origin).toBe("https://accounts.google.com");
    const expectedNonce = googleLoc.searchParams.get("nonce")!;

    // 5. Google callback rejects mismatched browser cookie
    const nowSec = Math.floor(Date.now() / 1000);
    const aliceIdToken = makeSignedRs256Jwt(rsaPair.privateKey, "test-kid-1", {
      iss: "https://accounts.google.com",
      aud: "web-client-id.apps.googleusercontent.com",
      sub: "google-sub-alice",
      email: "alice@example.com",
      email_verified: true,
      name: "Alice",
      nonce: expectedNonce,
      iat: nowSec,
      exp: nowSec + 3600,
    });
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ id_token: aliceIdToken }), { status: 200 });
      }
      return new Response(JSON.stringify({ keys: [rsaJwk] }), { status: 200 });
    };

    await expect(
      handleGoogleOAuthCallback(db, {
        code: "google-auth-code-123",
        state: stateId,
        browserToken: "wrong-browser-cookie",
        publicOrigin: "https://mini2.tail5a0500.ts.net:10000",
        fetchFn: mockFetch,
      }),
    ).rejects.toThrow(/Browser session mismatch/i);

    // 6. Google callback with valid browser cookie issues single-use MCP code
    const { redirectUrl: clientCallbackUrl } = await handleGoogleOAuthCallback(db, {
      code: "google-auth-code-123",
      state: stateId,
      browserToken,
      publicOrigin: "https://mini2.tail5a0500.ts.net:10000",
      fetchFn: mockFetch,
    });
    const parsedCb = new URL(clientCallbackUrl);
    expect(parsedCb.searchParams.get("state")).toBe("client-state-xyz");
    const mcpCode = parsedCb.searchParams.get("code")!;
    expect(mcpCode).toMatch(/^diana_code_/);

    // 7. Exchange code for tokens via POST /api/oauth/token
    const tokenRes = await postToken(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientMeta.client_id,
          code: mcpCode,
          redirect_uri: "http://localhost:54321/callback",
          code_verifier: pkce.verifier,
        }).toString(),
      }),
    );
    expect(tokenRes.status).toBe(200);
    const tokens = (await tokenRes.json()) as {
      access_token: string;
      expires_in: number;
      refresh_token: string;
    };
    expect(tokens.access_token).toMatch(/^diana_mcp_/);
    expect(tokens.expires_in).toBe(24 * 60 * 60);

    // MCP-scoped access token must be rejected on /api/sync/*
    const syncWithMcpToken = await getSyncStatus(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/sync/status", {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      }),
    );
    expect(syncWithMcpToken.status).toBe(401);

    // Oversized POST /api/mcp body (>64 KiB) returns 413
    const hugeBody = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { pad: "x".repeat(70_000) } });
    const tooLargeRes = await postMcp(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokens.access_token}`,
        },
        body: hugeBody,
      }),
    );
    expect(tooLargeRes.status).toBe(413);

    // 8. Replaying code fails
    await expect(
      exchangeOAuthToken(db, {
        grantType: "authorization_code",
        clientId: clientMeta.client_id,
        code: mcpCode,
        redirectUri: "http://localhost:54321/callback",
        codeVerifier: pkce.verifier,
      }),
    ).rejects.toThrow(/already-used/i);

    // 9. Strict per-user MCP isolation across read, write, weight, delete, and sync status
    const callMcpAsAlice = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await postMcp(
        new Request("https://mini2.tail5a0500.ts.net:10000/api/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokens.access_token}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        }),
      );
      expect(res.status).toBe(200);
      return (await res.json()) as {
        result: { isError: boolean; content: Array<{ text: string }>; structuredContent?: unknown };
      };
    };

    const ownersRes = await callMcpAsAlice("list_owners");
    expect(
      (ownersRes.result.structuredContent as { owners: Array<{ ownerId: string }> }).owners.map((o) => o.ownerId),
    ).toEqual([aliceOwnerId]);

    const aliceDay = await callMcpAsAlice("get_day_summary", { date: "2026-12-25" });
    expect(JSON.stringify(aliceDay.result.structuredContent)).toContain("Alice Oats");
    expect(JSON.stringify(aliceDay.result.structuredContent)).not.toContain("Bob Secret Steak");

    for (const [tool, args] of [
      ["get_day_summary", { ownerId: bobOwnerId, date: "2026-12-25" }],
      ["get_sync_status", { ownerId: bobOwnerId }],
      ["quick_add_calories", { ownerId: bobOwnerId, kcal: 500 }],
      ["log_weight", { ownerId: bobOwnerId, weightKg: 80 }],
      ["delete_food_entry", { ownerId: bobOwnerId, entryId: "entry-bob-1" }],
    ] as const) {
      const res = await callMcpAsAlice(tool, args);
      expect(res.result.isError).toBe(true);
      expect(res.result.content[0]?.text).toMatch(/Forbidden/i);
    }

    // 10. Refresh token rotation invalidates BOTH old refresh token and old access token
    const refreshed = await exchangeOAuthToken(db, {
      grantType: "refresh_token",
      clientId: clientMeta.client_id,
      refreshToken: tokens.refresh_token,
    });
    expect(refreshed.access_token).toMatch(/^diana_mcp_/);
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);

    // Old access token is immediately rejected after rotation
    const staleAccessRes = await postMcp(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokens.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      }),
    );
    expect(staleAccessRes.status).toBe(401);

    await expect(
      exchangeOAuthToken(db, {
        grantType: "refresh_token",
        clientId: clientMeta.client_id,
        refreshToken: tokens.refresh_token,
      }),
    ).rejects.toThrow(/Invalid or revoked/i);

    // 11. RFC 7009 revocation via POST /api/oauth/revoke revokes refresh + active access token
    const revokeRes = await postRevoke(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/oauth/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refreshed.refresh_token }).toString(),
      }),
    );
    expect(revokeRes.status).toBe(200);
    const revokedAccessRes = await postMcp(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${refreshed.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      }),
    );
    expect(revokedAccessRes.status).toBe(401);
  });

  it("rejects wrong PKCE code_verifier and unbound Google accounts", async () => {
    const clientMeta = await registerOAuthClient(db, {
      client_name: "Test Client",
      redirect_uris: ["http://localhost:9999/cb"],
    });

    // Case A: unbound Google user is told to bind in Diana mobile app first
    const pkceA = makePkcePair();
    const consentA = await prepareGoogleOAuthConsent(db, {
      clientId: clientMeta.client_id,
      redirectUri: "http://localhost:9999/cb",
      responseType: "code",
      codeChallenge: pkceA.challenge,
      codeChallengeMethod: "S256",
      state: "s-unbound",
    });
    const { redirectUrl: googleUrlA } = await completeConsentAndBuildGoogleUrl(db, {
      stateId: consentA.stateId,
      browserToken: consentA.browserToken,
      approved: true,
      publicOrigin: "https://mini2.tail5a0500.ts.net:10000",
    });
    const nonceA = new URL(googleUrlA).searchParams.get("nonce")!;
    const nowSec = Math.floor(Date.now() / 1000);
    const unboundToken = makeSignedRs256Jwt(rsaPair.privateKey, "test-kid-1", {
      iss: "https://accounts.google.com",
      aud: "web-client-id.apps.googleusercontent.com",
      sub: "google-sub-never-bound",
      email: "newuser@example.com",
      email_verified: true,
      nonce: nonceA,
      iat: nowSec,
      exp: nowSec + 3600,
    });
    const mockFetchA: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ id_token: unboundToken }), { status: 200 });
      }
      return new Response(JSON.stringify({ keys: [rsaJwk] }), { status: 200 });
    };
    const cbA = await handleGoogleOAuthCallback(db, {
      code: "g-code",
      state: consentA.stateId,
      browserToken: consentA.browserToken,
      publicOrigin: "https://mini2.tail5a0500.ts.net:10000",
      fetchFn: mockFetchA,
    });
    expect(new URL(cbA.redirectUrl).searchParams.get("error")).toBe("access_denied");
    expect(new URL(cbA.redirectUrl).searchParams.get("error_description")).toMatch(/mobile app first/i);

    // Case B: bound user + wrong PKCE verifier is rejected
    await bindGoogleAccountAndCreateSession(
      db,
      { sub: "google-sub-bound", email: "bound@example.com" },
      { currentOwnerId: "33333333-3333-4333-8333-333333333333" },
    );
    const pkceB = makePkcePair();
    const consentB = await prepareGoogleOAuthConsent(db, {
      clientId: clientMeta.client_id,
      redirectUri: "http://localhost:9999/cb",
      responseType: "code",
      codeChallenge: pkceB.challenge,
      codeChallengeMethod: "S256",
    });
    const { redirectUrl: googleUrlB } = await completeConsentAndBuildGoogleUrl(db, {
      stateId: consentB.stateId,
      browserToken: consentB.browserToken,
      approved: true,
      publicOrigin: "https://mini2.tail5a0500.ts.net:10000",
    });
    const nonceB = new URL(googleUrlB).searchParams.get("nonce")!;
    const boundToken = makeSignedRs256Jwt(rsaPair.privateKey, "test-kid-1", {
      iss: "https://accounts.google.com",
      aud: "web-client-id.apps.googleusercontent.com",
      sub: "google-sub-bound",
      email: "bound@example.com",
      email_verified: true,
      nonce: nonceB,
      iat: nowSec,
      exp: nowSec + 3600,
    });
    const mockFetchB: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ id_token: boundToken }), { status: 200 });
      }
      return new Response(JSON.stringify({ keys: [rsaJwk] }), { status: 200 });
    };
    const cbB = await handleGoogleOAuthCallback(db, {
      code: "g-code-b",
      state: consentB.stateId,
      browserToken: consentB.browserToken,
      publicOrigin: "https://mini2.tail5a0500.ts.net:10000",
      fetchFn: mockFetchB,
    });
    const codeB = new URL(cbB.redirectUrl).searchParams.get("code")!;

    await expect(
      exchangeOAuthToken(db, {
        grantType: "authorization_code",
        clientId: clientMeta.client_id,
        code: codeB,
        redirectUri: "http://localhost:9999/cb",
        codeVerifier: "wrong-verifier-that-is-at-least-43-characters-long-12345",
      }),
    ).rejects.toThrow(OAuthError);
  });

  it("enforces 413 body caps on OAuth routes, RFC 7009 empty/unknown revoke, and DIANA_MCP_ALLOW_ADMIN_TOKEN=false", async () => {
    const bigPayload = "x".repeat(20_000);
    const reg413 = await postRegister(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/oauth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_name: bigPayload, redirect_uris: ["https://claude.ai/cb"] }),
      }),
    );
    expect(reg413.status).toBe(413);

    const rev413 = await postRevoke(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/oauth/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `token=${bigPayload}`,
      }),
    );
    expect(rev413.status).toBe(413);

    // Unknown token still returns 200 per RFC 7009 §2.2
    const revUnknown = await postRevoke(
      new Request("https://mini2.tail5a0500.ts.net:10000/api/oauth/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "token=diana_mcp_nonexistent",
      }),
    );
    expect(revUnknown.status).toBe(200);

    // Admin token can be disabled for MCP via DIANA_MCP_ALLOW_ADMIN_TOKEN=false
    process.env.DIANA_SYNC_TOKEN = "super-secret-admin";
    process.env.DIANA_MCP_ALLOW_ADMIN_TOKEN = "false";
    try {
      const adminDenied = await postMcp(
        new Request("https://mini2.tail5a0500.ts.net:10000/api/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer super-secret-admin",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
        }),
      );
      expect(adminDenied.status).toBe(401);
    } finally {
      delete process.env.DIANA_MCP_ALLOW_ADMIN_TOKEN;
    }
  });

  it("resolves bound Google accounts from owner_identities including a second Google account on the same owner", async () => {
    const sharedOwnerId = "44444444-4444-4444-8444-444444444444";
    const first = await bindGoogleAccountAndCreateSession(
      db,
      { sub: "google-sub-primary", email: "primary@example.com", name: "Primary" },
      { currentOwnerId: sharedOwnerId },
    );
    expect(first.user.ownerId).toBe(sharedOwnerId);

    // Link a second Google account to the same owner via authenticatedOwnerId
    const second = await bindGoogleAccountAndCreateSession(
      db,
      { sub: "google-sub-secondary", email: "secondary@example.com", name: "Secondary" },
      { authenticatedOwnerId: sharedOwnerId },
    );
    expect(second.user.ownerId).toBe(sharedOwnerId);

    // Verify no dual writes were made to legacy owner_accounts
    const legacyRows = await db.execute("SELECT COUNT(*) AS cnt FROM owner_accounts");
    expect(Number(legacyRows.rows[0]?.cnt)).toBe(0);

    const clientMeta = await registerOAuthClient(db, {
      client_name: "Multi-Identity Test Client",
      redirect_uris: ["http://localhost:9998/cb"],
    });

    const nowSec = Math.floor(Date.now() / 1000);
    for (const [sub, email, updatedName] of [
      ["google-sub-primary", "primary+new@example.com", "Primary Updated"],
      ["google-sub-secondary", "secondary+new@example.com", "Secondary Updated"],
    ] as const) {
      const pkce = makePkcePair();
      const consent = await prepareGoogleOAuthConsent(db, {
        clientId: clientMeta.client_id,
        redirectUri: "http://localhost:9998/cb",
        responseType: "code",
        codeChallenge: pkce.challenge,
        codeChallengeMethod: "S256",
      });
      const { redirectUrl: googleUrl } = await completeConsentAndBuildGoogleUrl(db, {
        stateId: consent.stateId,
        browserToken: consent.browserToken,
        approved: true,
        publicOrigin: "https://mini2.tail5a0500.ts.net:10000",
      });
      const nonce = new URL(googleUrl).searchParams.get("nonce")!;
      const idToken = makeSignedRs256Jwt(rsaPair.privateKey, "test-kid-1", {
        iss: "https://accounts.google.com",
        aud: "web-client-id.apps.googleusercontent.com",
        sub,
        email,
        email_verified: true,
        name: updatedName,
        nonce,
        iat: nowSec,
        exp: nowSec + 3600,
      });
      const mockFetch: typeof fetch = async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ id_token: idToken }), { status: 200 });
        }
        return new Response(JSON.stringify({ keys: [rsaJwk] }), { status: 200 });
      };

      const cb = await handleGoogleOAuthCallback(db, {
        code: `code-${sub}`,
        state: consent.stateId,
        browserToken: consent.browserToken,
        publicOrigin: "https://mini2.tail5a0500.ts.net:10000",
        fetchFn: mockFetch,
      });
      const code = new URL(cb.redirectUrl).searchParams.get("code");
      expect(code).toMatch(/^diana_code_/);

      // Confirm oauth_auth_codes bound the shared owner_id and owner_identities profile was updated
      const codeRow = await db.execute({
        sql: `SELECT owner_id FROM oauth_auth_codes WHERE code_hash = ?`,
        args: [hashSessionToken(code!)],
      });
      expect(String(codeRow.rows[0]?.owner_id)).toBe(sharedOwnerId);

      const identityRow = await db.execute({
        sql: `SELECT email, name FROM owner_identities WHERE provider = 'google' AND provider_sub = ?`,
        args: [sub],
      });
      expect(String(identityRow.rows[0]?.email)).toBe(email);
      expect(String(identityRow.rows[0]?.name)).toBe(updatedName);
    }
  });
});
