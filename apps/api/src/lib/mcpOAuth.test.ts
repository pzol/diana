import crypto from "node:crypto";
import type { Client } from "@libsql/client";
import { SYNC_SCHEMA_VERSION } from "@diana/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getAuthServerMeta } from "@/app/.well-known/oauth-authorization-server/route";
import { GET as getProtectedResourceMeta } from "@/app/.well-known/oauth-protected-resource/route";
import { POST as postMcp } from "@/app/api/mcp/route";
import { GET as getAuthorize, POST as postAuthorize } from "@/app/api/oauth/authorize/route";
import { POST as postRegister } from "@/app/api/oauth/register/route";
import { POST as postToken } from "@/app/api/oauth/token/route";
import { bindGoogleAccountAndCreateSession, hashSessionToken } from "./authDb";
import { resetGoogleJwksCacheForTests, setGoogleTokenVerifierForTests } from "./googleAuth";
import {
  completeConsentAndBuildGoogleUrl,
  exchangeOAuthToken,
  handleGoogleOAuthCallback,
  isValidRedirectUri,
  OAUTH_BIND_COOKIE_NAME,
  OAuthError,
  prepareGoogleOAuthConsent,
  registerOAuthClient,
} from "./mcpOAuth";
import { resetRateLimiterForTests } from "./rateLimit";
import { applySyncPush, closeSyncDbForTests, getDefaultSyncDb } from "./syncDb";

function makePkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier, "ascii").digest("base64url");
  return { verifier, challenge };
}

interface TxCounts {
  execute: number;
  batch: number;
}

/** Wraps a client so every transaction counts its `execute` / `batch` round-trips. */
function countTxRoundTrips(client: Client): { client: Client; counts: TxCounts } {
  const counts: TxCounts = { execute: 0, batch: 0 };
  const wrapped = new Proxy(client, {
    get(target, prop) {
      if (prop === "transaction") {
        return async (...args: Parameters<Client["transaction"]>) => {
          const tx = await target.transaction(...args);
          return new Proxy(tx, {
            get(t, p) {
              const value: unknown = Reflect.get(t, p, t);
              if (p === "execute" || p === "batch") {
                counts[p] += 1;
              }
              return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(t) : value;
            },
          });
        };
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  return { client: wrapped, counts };
}

async function seedAuthCode(
  db: Client,
  opts: { clientId: string; redirectUri: string; challenge: string; expiresAt: string },
): Promise<string> {
  const code = `diana_code_${crypto.randomBytes(16).toString("hex")}`;
  await db.execute({
    sql: `INSERT INTO oauth_auth_codes (
            code_hash, client_id, redirect_uri, code_challenge, owner_id, google_sub, scope, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      hashSessionToken(code),
      opts.clientId,
      opts.redirectUri,
      opts.challenge,
      "44444444-4444-4444-8444-444444444444",
      "google-sub-seeded",
      "diana:mcp",
      opts.expiresAt,
      new Date().toISOString(),
    ],
  });
  return code;
}

async function seedRefreshToken(db: Client, opts: { clientId: string; expiresAt: string }): Promise<string> {
  const token = `diana_rt_${crypto.randomBytes(16).toString("hex")}`;
  await db.execute({
    sql: `INSERT INTO oauth_refresh_tokens (
            token_hash, client_id, owner_id, google_sub, scope, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [
      hashSessionToken(token),
      opts.clientId,
      "44444444-4444-4444-8444-444444444444",
      "google-sub-seeded",
      "diana:mcp",
      opts.expiresAt,
      new Date().toISOString(),
    ],
  });
  return token;
}

async function countSessions(db: Client): Promise<number> {
  const res = await db.execute(`SELECT COUNT(*) AS n FROM auth_sessions`);
  return Number(res.rows[0]?.n);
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
    closeSyncDbForTests();
    setGoogleTokenVerifierForTests(null);
    resetGoogleJwksCacheForTests();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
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
      refresh_token: string;
    };
    expect(tokens.access_token).toMatch(/^diana_sess_/);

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

    // 10. Refresh token rotation invalidates old token
    const refreshed = await exchangeOAuthToken(db, {
      grantType: "refresh_token",
      clientId: clientMeta.client_id,
      refreshToken: tokens.refresh_token,
    });
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
    await expect(
      exchangeOAuthToken(db, {
        grantType: "refresh_token",
        clientId: clientMeta.client_id,
        refreshToken: tokens.refresh_token,
      }),
    ).rejects.toThrow(/Invalid or revoked/i);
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

  describe("token exchange round-trips and single-use burn", () => {
    const redirectUri = "http://localhost:7777/cb";
    const future = () => new Date(Date.now() + 60_000).toISOString();
    const past = () => new Date(Date.now() - 60_000).toISOString();

    async function registerClient(name = "Batch Client") {
      return registerOAuthClient(db, { client_name: name, redirect_uris: [redirectUri] });
    }

    it("authorization_code happy path uses 1 execute + 1 batch and burns the code", async () => {
      const clientMeta = await registerClient();
      const pkce = makePkcePair();
      const code = await seedAuthCode(db, {
        clientId: clientMeta.client_id,
        redirectUri,
        challenge: pkce.challenge,
        expiresAt: future(),
      });
      const params = {
        grantType: "authorization_code" as const,
        clientId: clientMeta.client_id,
        code,
        redirectUri,
        codeVerifier: pkce.verifier,
      };

      const counted = countTxRoundTrips(db);
      const tokens = await exchangeOAuthToken(counted.client, params);
      expect(counted.counts).toEqual({ execute: 1, batch: 1 });
      expect(tokens.access_token).toMatch(/^diana_sess_/);
      expect(tokens.refresh_token).toMatch(/^diana_rt_/);
      expect(await countSessions(db)).toBe(1);

      await expect(exchangeOAuthToken(db, params)).rejects.toThrow(/already-used/i);
      // The issued refresh token was persisted by the batch.
      await expect(
        exchangeOAuthToken(db, {
          grantType: "refresh_token",
          clientId: clientMeta.client_id,
          refreshToken: tokens.refresh_token,
        }),
      ).resolves.toMatchObject({ token_type: "Bearer" });
    });

    it("refresh_token happy path uses 1 execute + 1 batch and rotates the token", async () => {
      const clientMeta = await registerClient();
      const refreshToken = await seedRefreshToken(db, { clientId: clientMeta.client_id, expiresAt: future() });
      const params = { grantType: "refresh_token" as const, clientId: clientMeta.client_id, refreshToken };

      const counted = countTxRoundTrips(db);
      const rotated = await exchangeOAuthToken(counted.client, params);
      expect(counted.counts).toEqual({ execute: 1, batch: 1 });
      expect(rotated.refresh_token).not.toBe(refreshToken);
      expect(await countSessions(db)).toBe(1);

      await expect(exchangeOAuthToken(db, params)).rejects.toThrow(/Invalid or revoked/i);
      await expect(exchangeOAuthToken(db, { ...params, refreshToken: rotated.refresh_token })).resolves.toMatchObject({
        token_type: "Bearer",
      });
    });

    it.each([
      ["expired code", { expired: true }, /has expired/i],
      ["bad PKCE verifier", { badVerifier: true }, /PKCE/i],
      ["mismatched client", { otherClient: true }, /not issued to this client/i],
      ["mismatched redirect_uri", { otherRedirect: true }, /redirect_uri mismatch/i],
    ] as const)("authorization_code %s still burns the code", async (_label, variant, message) => {
      const clientMeta = await registerClient();
      const otherClient = await registerClient("Other Client");
      const pkce = makePkcePair();
      const code = await seedAuthCode(db, {
        clientId: clientMeta.client_id,
        redirectUri,
        challenge: pkce.challenge,
        expiresAt: "expired" in variant ? past() : future(),
      });
      const valid = {
        grantType: "authorization_code" as const,
        clientId: clientMeta.client_id,
        code,
        redirectUri,
        codeVerifier: pkce.verifier,
      };

      const counted = countTxRoundTrips(db);
      await expect(
        exchangeOAuthToken(counted.client, {
          ...valid,
          clientId: "otherClient" in variant ? otherClient.client_id : valid.clientId,
          redirectUri: "otherRedirect" in variant ? "http://localhost:7778/cb" : redirectUri,
          codeVerifier: "badVerifier" in variant ? makePkcePair().verifier : pkce.verifier,
        }),
      ).rejects.toThrow(message);
      // SELECT + DELETE, committed; no tokens issued.
      expect(counted.counts).toEqual({ execute: 2, batch: 0 });
      expect(await countSessions(db)).toBe(0);

      // Replay with otherwise-valid params fails: the code was burned.
      await expect(exchangeOAuthToken(db, valid)).rejects.toThrow(/already-used/i);
    });

    it("expired refresh_token is burned so replay fails", async () => {
      const clientMeta = await registerClient();
      const refreshToken = await seedRefreshToken(db, { clientId: clientMeta.client_id, expiresAt: past() });
      const params = { grantType: "refresh_token" as const, clientId: clientMeta.client_id, refreshToken };

      const counted = countTxRoundTrips(db);
      await expect(exchangeOAuthToken(counted.client, params)).rejects.toThrow(/has expired/i);
      expect(counted.counts).toEqual({ execute: 2, batch: 0 });
      expect(await countSessions(db)).toBe(0);

      await expect(exchangeOAuthToken(db, params)).rejects.toThrow(/Invalid or revoked/i);
    });

    it("refresh_token presented by another client is rejected without burning it", async () => {
      const clientMeta = await registerClient();
      const otherClient = await registerClient("Other Client");
      const refreshToken = await seedRefreshToken(db, { clientId: clientMeta.client_id, expiresAt: future() });

      await expect(
        exchangeOAuthToken(db, { grantType: "refresh_token", clientId: otherClient.client_id, refreshToken }),
      ).rejects.toThrow(/not issued to this client/i);
      await expect(
        exchangeOAuthToken(db, { grantType: "refresh_token", clientId: clientMeta.client_id, refreshToken }),
      ).resolves.toMatchObject({ token_type: "Bearer" });
    });
  });
});
