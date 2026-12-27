import crypto from "node:crypto";
import type { Client } from "@libsql/client";
import { ensureAuthSchema, hashSessionToken } from "./authDb";
import { verifyGoogleIdToken, type VerifiedGoogleIdentity } from "./googleAuth";

export const MCP_OAUTH_SCOPE = "diana:mcp";
export const OAUTH_BIND_COOKIE_NAME = "diana_oauth_bind";
export const MCP_ACCESS_TOKEN_PREFIX = "diana_mcp_";
const AUTH_REQUEST_TTL_MS = 10 * 60 * 1000;
const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const ACCESS_TOKEN_TTL_SECONDS = 24 * 60 * 60;
const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_OAUTH_CLIENTS = 200;
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_TIMEOUT_MS = 10_000;

const AUTH_CODE_PREFIX = "diana_code_";
const REFRESH_TOKEN_PREFIX = "diana_rt_";
const CLIENT_ID_PREFIX = "diana_client_";
const CLIENT_SECRET_PREFIX = "diana_secret_";

const BLOCKED_REDIRECT_SCHEMES = new Set([
  "javascript:",
  "data:",
  "file:",
  "vbscript:",
  "blob:",
  "about:",
  "mailto:",
  "ftp:",
  "tel:",
]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const OAUTH_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS oauth_clients (
    client_id TEXT PRIMARY KEY,
    client_secret_hash TEXT,
    client_name TEXT NOT NULL,
    redirect_uris_json TEXT NOT NULL,
    token_endpoint_auth_method TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_auth_requests (
    state_id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    code_challenge_method TEXT NOT NULL,
    client_state TEXT,
    scope TEXT NOT NULL,
    nonce TEXT NOT NULL,
    browser_token_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_auth_codes (
    code_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    google_sub TEXT NOT NULL,
    scope TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_access_tokens (
    token_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    google_sub TEXT NOT NULL,
    scope TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_oauth_access_owner_client ON oauth_access_tokens (owner_id, client_id)`,
  `CREATE TABLE IF NOT EXISTS oauth_refresh_tokens (
    token_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    google_sub TEXT NOT NULL,
    scope TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_oauth_refresh_owner ON oauth_refresh_tokens (owner_id)`,
  // Back the `DELETE ... WHERE expires_at <= ?` cleanups that run on every authorize/token request.
  `CREATE INDEX IF NOT EXISTS idx_oauth_auth_requests_expires ON oauth_auth_requests (expires_at)`,
  `CREATE INDEX IF NOT EXISTS idx_oauth_auth_codes_expires ON oauth_auth_codes (expires_at)`,
  // Must stay last: its result tells ensureMcpOAuthSchema whether the legacy migration is needed.
  `SELECT 1 AS present FROM pragma_table_info('oauth_auth_requests') WHERE name = 'browser_token_hash'`,
] as const;

const initializedOAuthClients = new WeakMap<Client, Promise<void>>();

export async function ensureMcpOAuthSchema(client: Client): Promise<void> {
  await ensureAuthSchema(client);
  let initPromise = initializedOAuthClients.get(client);
  if (!initPromise) {
    initPromise = (async () => {
      const results = await client.batch(
        OAUTH_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
      // Migrate older oauth_auth_requests tables only when browser_token_hash is actually missing, so
      // cold starts don't pay for an ALTER TABLE that fails on every up-to-date database.
      const columnCheck = results[results.length - 1];
      if (!columnCheck || columnCheck.rows.length === 0) {
        try {
          await client.execute(
            `ALTER TABLE oauth_auth_requests ADD COLUMN browser_token_hash TEXT NOT NULL DEFAULT ''`,
          );
        } catch (error) {
          // A concurrent cold start may have added the column between our check and the ALTER.
          if (!/duplicate column/i.test(String(error))) {
            throw error;
          }
        }
      }
    })();
    initializedOAuthClients.set(client, initPromise);
    initPromise.catch(() => {
      initializedOAuthClients.delete(client);
    });
  }
  await initPromise;
}

export class OAuthError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "OAuthError";
    this.code = code;
    this.status = status;
  }
}

export function resolvePublicOrigin(request: Request): string {
  const configured = process.env.DIANA_PUBLIC_ORIGIN?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwardedHost && /^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(forwardedHost)) {
    const proto = forwardedProto === "http" || forwardedProto === "https" ? forwardedProto : "https";
    return `${proto}://${forwardedHost}`.replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
}

export function getGoogleOAuthServerConfig(): { clientId: string; clientSecret: string } | null {
  const clientId =
    process.env.DIANA_GOOGLE_WEB_CLIENT_ID?.trim() || process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.DIANA_GOOGLE_WEB_CLIENT_SECRET?.trim() || "";
  if (!clientId || !clientSecret) {
    return null;
  }
  return { clientId, clientSecret };
}

export function buildProtectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}/api/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: [MCP_OAUTH_SCOPE],
  };
}

export function buildAuthorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/api/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
    scopes_supported: [MCP_OAUTH_SCOPE],
  };
}

export function buildWwwAuthenticateHeader(origin: string): string {
  return `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="${MCP_OAUTH_SCOPE}"`;
}

export function parseCookie(request: Request, name: string): string | null {
  const raw = request.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function buildOAuthBindCookie(token: string, origin: string, maxAgeSec = 600): string {
  const isHttps = origin.startsWith("https://");
  return [
    `${OAUTH_BIND_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/api/oauth",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`,
    ...(isHttps ? ["Secure"] : []),
  ].join("; ");
}

export function isValidRedirectUri(uri: string): boolean {
  if (uri.length === 0 || uri.length > 2048) return false;
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }
  if (parsed.hash && parsed.hash.length > 0) return false;
  const scheme = parsed.protocol.toLowerCase();
  if (BLOCKED_REDIRECT_SCHEMES.has(scheme)) return false;
  if (scheme === "https:") return true;
  if (scheme === "http:") {
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  }
  return /^[a-z][a-z0-9+.-]*:$/.test(scheme);
}

function redirectUriMatchesRegistered(registeredUris: readonly string[], requestedUri: string): boolean {
  if (registeredUris.includes(requestedUri)) return true;
  // RFC 8252 §7.3: allow dynamic loopback ports for registered loopback redirect URIs.
  let reqUrl: URL;
  try {
    reqUrl = new URL(requestedUri);
  } catch {
    return false;
  }
  if (reqUrl.protocol !== "http:" || !LOOPBACK_HOSTS.has(reqUrl.hostname.toLowerCase())) {
    return false;
  }
  for (const reg of registeredUris) {
    try {
      const regUrl = new URL(reg);
      if (
        regUrl.protocol === "http:" &&
        regUrl.hostname.toLowerCase() === reqUrl.hostname.toLowerCase() &&
        regUrl.pathname === reqUrl.pathname
      ) {
        return true;
      }
    } catch {
      // ignore invalid stored entry
    }
  }
  return false;
}

function timingSafeHashEquals(expectedHex: string, providedRaw: string): boolean {
  const actualHex = hashSessionToken(providedRaw);
  const a = Buffer.from(expectedHex, "hex");
  const b = Buffer.from(actualHex, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface RegisterClientInput {
  client_name?: unknown;
  redirect_uris?: unknown;
  token_endpoint_auth_method?: unknown;
}

export interface RegisteredClientResponse {
  client_id: string;
  client_secret?: string;
  client_id_issued_at: number;
  client_name: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: "none" | "client_secret_post";
}

export async function registerOAuthClient(
  client: Client,
  input: RegisterClientInput,
  now: Date = new Date(),
): Promise<RegisteredClientResponse> {
  await ensureMcpOAuthSchema(client);

  if (!Array.isArray(input.redirect_uris) || input.redirect_uris.length === 0 || input.redirect_uris.length > 20) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be a non-empty array of valid URIs", 400);
  }

  const redirectUris: string[] = [];
  for (const item of input.redirect_uris) {
    if (typeof item !== "string" || !isValidRedirectUri(item.trim())) {
      throw new OAuthError("invalid_redirect_uri", `Invalid redirect_uri: ${String(item)}`, 400);
    }
    const trimmed = item.trim();
    if (!redirectUris.includes(trimmed)) {
      redirectUris.push(trimmed);
    }
  }

  const rawName = typeof input.client_name === "string" ? input.client_name.trim() : "";
  const clientName = rawName.length > 0 ? rawName.slice(0, 120) : "MCP Client";

  const rawAuthMethod =
    typeof input.token_endpoint_auth_method === "string" ? input.token_endpoint_auth_method : "none";
  const authMethod: "none" | "client_secret_post" =
    rawAuthMethod === "client_secret_post" ? "client_secret_post" : "none";

  const clientId = `${CLIENT_ID_PREFIX}${crypto.randomBytes(16).toString("hex")}`;
  const clientSecret =
    authMethod === "client_secret_post"
      ? `${CLIENT_SECRET_PREFIX}${crypto.randomBytes(24).toString("hex")}`
      : undefined;
  const clientSecretHash = clientSecret ? hashSessionToken(clientSecret) : null;
  const nowIso = now.toISOString();

  // Transactionally bound total registered clients, pruning oldest unused clients
  // that have no active tokens or in-flight authorization flows.
  const tx = await client.transaction("write");
  try {
    const countRes = await tx.execute({ sql: `SELECT COUNT(*) AS cnt FROM oauth_clients`, args: [] });
    const totalClients = Number(countRes.rows[0]?.cnt ?? 0);
    if (totalClients >= MAX_OAUTH_CLIENTS) {
      const excess = totalClients - MAX_OAUTH_CLIENTS + 1;
      await tx.execute({
        sql: `DELETE FROM oauth_clients
              WHERE client_id IN (
                SELECT c.client_id FROM oauth_clients c
                LEFT JOIN oauth_refresh_tokens r ON r.client_id = c.client_id AND r.expires_at > ?
                LEFT JOIN oauth_access_tokens a ON a.client_id = c.client_id AND a.expires_at > ?
                LEFT JOIN oauth_auth_requests q ON q.client_id = c.client_id AND q.expires_at > ?
                LEFT JOIN oauth_auth_codes k ON k.client_id = c.client_id AND k.expires_at > ?
                WHERE r.client_id IS NULL
                  AND a.client_id IS NULL
                  AND q.client_id IS NULL
                  AND k.client_id IS NULL
                ORDER BY c.created_at ASC
                LIMIT ?
              )`,
        args: [nowIso, nowIso, nowIso, nowIso, excess],
      });
      const recheck = await tx.execute({ sql: `SELECT COUNT(*) AS cnt FROM oauth_clients`, args: [] });
      if (Number(recheck.rows[0]?.cnt ?? 0) >= MAX_OAUTH_CLIENTS) {
        await tx.rollback();
        throw new OAuthError("invalid_client_metadata", "Maximum number of registered OAuth clients reached", 429);
      }
    }

    await tx.execute({
      sql: `INSERT INTO oauth_clients (
              client_id, client_secret_hash, client_name, redirect_uris_json, token_endpoint_auth_method, created_at
            ) VALUES (?, ?, ?, ?, ?, ?)`,
      args: [clientId, clientSecretHash, clientName, JSON.stringify(redirectUris), authMethod, nowIso],
    });
    await tx.commit();
  } catch (err) {
    if (!(err instanceof OAuthError)) {
      await tx.rollback();
    }
    throw err;
  } finally {
    tx.close();
  }

  return {
    client_id: clientId,
    ...(clientSecret ? { client_secret: clientSecret } : {}),
    client_id_issued_at: Math.floor(now.getTime() / 1000),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: authMethod,
  };
}

interface StoredOAuthClient {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: "none" | "client_secret_post";
}

async function getOAuthClient(client: Client, clientId: string): Promise<StoredOAuthClient | null> {
  await ensureMcpOAuthSchema(client);
  const res = await client.execute({
    sql: `SELECT client_id, client_secret_hash, client_name, redirect_uris_json, token_endpoint_auth_method
          FROM oauth_clients
          WHERE client_id = ?
          LIMIT 1`,
    args: [clientId],
  });
  const row = res.rows[0];
  if (!row) return null;
  let redirectUris: string[] = [];
  try {
    const parsed: unknown = JSON.parse(String(row.redirect_uris_json));
    if (Array.isArray(parsed)) {
      redirectUris = parsed.filter((x): x is string => typeof x === "string");
    }
  } catch {
    redirectUris = [];
  }
  return {
    clientId: String(row.client_id),
    clientSecretHash: row.client_secret_hash == null ? null : String(row.client_secret_hash),
    clientName: String(row.client_name),
    redirectUris,
    tokenEndpointAuthMethod:
      String(row.token_endpoint_auth_method) === "client_secret_post" ? "client_secret_post" : "none",
  };
}

export interface PrepareAuthorizeParams {
  clientId: string;
  redirectUri: string;
  responseType: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state?: string;
  scope?: string;
  now?: Date;
}

export interface PreparedConsentChallenge {
  stateId: string;
  browserToken: string;
  clientName: string;
  redirectUri: string;
  redirectHost: string;
  scope: string;
}

/**
 * Step 1 of OAuth authorize: validates client/redirect/PKCE, stores a browser-bound pending
 * request, and returns consent details so the user must explicitly approve before Google login.
 */
export async function prepareGoogleOAuthConsent(
  client: Client,
  params: PrepareAuthorizeParams,
): Promise<PreparedConsentChallenge> {
  await ensureMcpOAuthSchema(client);

  const googleCfg = getGoogleOAuthServerConfig();
  if (!googleCfg) {
    throw new OAuthError(
      "server_error",
      "Google OAuth is not configured on the server (DIANA_GOOGLE_WEB_CLIENT_ID / DIANA_GOOGLE_WEB_CLIENT_SECRET).",
      503,
    );
  }

  const storedClient = await getOAuthClient(client, params.clientId);
  if (!storedClient) {
    throw new OAuthError("invalid_client", "Unknown client_id", 400);
  }
  if (!redirectUriMatchesRegistered(storedClient.redirectUris, params.redirectUri)) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uri is not registered for this client", 400);
  }
  if (params.responseType !== "code") {
    throw new OAuthError("unsupported_response_type", "Only response_type=code is supported", 400);
  }
  if (params.codeChallengeMethod !== "S256") {
    throw new OAuthError("invalid_request", "PKCE code_challenge_method must be S256", 400);
  }
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(params.codeChallenge)) {
    throw new OAuthError("invalid_request", "Invalid PKCE code_challenge", 400);
  }
  if (params.state && params.state.length > 512) {
    throw new OAuthError("invalid_request", "state parameter is too long", 400);
  }

  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const stateId = crypto.randomBytes(24).toString("hex");
  const nonce = crypto.randomBytes(24).toString("hex");
  const browserToken = crypto.randomBytes(32).toString("hex");
  const browserTokenHash = hashSessionToken(browserToken);
  const scope = MCP_OAUTH_SCOPE;
  const expiresAt = new Date(now.getTime() + AUTH_REQUEST_TTL_MS).toISOString();

  // Opportunistic cleanup of expired requests & codes to bound DB size.
  await client.batch(
    [
      { sql: `DELETE FROM oauth_auth_requests WHERE expires_at <= ?`, args: [nowIso] },
      { sql: `DELETE FROM oauth_auth_codes WHERE expires_at <= ?`, args: [nowIso] },
      {
        sql: `INSERT INTO oauth_auth_requests (
                state_id, client_id, redirect_uri, code_challenge, code_challenge_method,
                client_state, scope, nonce, browser_token_hash, expires_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          stateId,
          storedClient.clientId,
          params.redirectUri,
          params.codeChallenge,
          "S256",
          params.state ?? null,
          scope,
          nonce,
          browserTokenHash,
          expiresAt,
          nowIso,
        ],
      },
    ],
    "write",
  );

  const parsedRedirect = new URL(params.redirectUri);
  const redirectHost =
    parsedRedirect.protocol === "http:" || parsedRedirect.protocol === "https:"
      ? parsedRedirect.origin
      : `${parsedRedirect.protocol}//${parsedRedirect.host || parsedRedirect.pathname}`;

  return {
    stateId,
    browserToken,
    clientName: storedClient.clientName,
    redirectUri: params.redirectUri,
    redirectHost,
    scope,
  };
}

/**
 * Step 2 of OAuth authorize: verifies browser cookie + explicit user approval (or denial),
 * then returns either the Google OAuth URL or a client error redirect.
 */
export async function completeConsentAndBuildGoogleUrl(
  client: Client,
  params: {
    stateId: string;
    browserToken: string | null;
    approved: boolean;
    publicOrigin: string;
    now?: Date;
  },
): Promise<{ redirectUrl: string }> {
  await ensureMcpOAuthSchema(client);

  const googleCfg = getGoogleOAuthServerConfig();
  if (!googleCfg) {
    throw new OAuthError("server_error", "Google OAuth is not configured on the server", 503);
  }

  const stateId = params.stateId.trim();
  if (!stateId || !params.browserToken) {
    throw new OAuthError("invalid_request", "Missing authorization state or browser binding cookie", 400);
  }

  const res = await client.execute({
    sql: `SELECT redirect_uri, client_state, nonce, browser_token_hash, expires_at
          FROM oauth_auth_requests
          WHERE state_id = ?
          LIMIT 1`,
    args: [stateId],
  });
  const row = res.rows[0];
  if (!row) {
    throw new OAuthError("invalid_request", "Authorization request not found or expired", 400);
  }

  const expectedHash = String(row.browser_token_hash);
  if (!expectedHash || !timingSafeHashEquals(expectedHash, params.browserToken)) {
    throw new OAuthError(
      "access_denied",
      "Browser session mismatch. Please restart sign-in from your MCP client.",
      403,
    );
  }

  const now = params.now ?? new Date();
  const redirectUri = String(row.redirect_uri);
  const clientState = row.client_state == null ? null : String(row.client_state);
  const nonce = String(row.nonce);

  if (Date.parse(String(row.expires_at)) <= now.getTime()) {
    await client.execute({ sql: `DELETE FROM oauth_auth_requests WHERE state_id = ?`, args: [stateId] });
    const target = new URL(redirectUri);
    target.searchParams.set("error", "access_denied");
    target.searchParams.set("error_description", "Authorization request expired.");
    if (clientState) target.searchParams.set("state", clientState);
    return { redirectUrl: target.toString() };
  }

  if (!params.approved) {
    await client.execute({ sql: `DELETE FROM oauth_auth_requests WHERE state_id = ?`, args: [stateId] });
    const target = new URL(redirectUri);
    target.searchParams.set("error", "access_denied");
    target.searchParams.set("error_description", "User denied authorization.");
    if (clientState) target.searchParams.set("state", clientState);
    return { redirectUrl: target.toString() };
  }

  const googleUrl = new URL(GOOGLE_AUTH_ENDPOINT);
  googleUrl.searchParams.set("client_id", googleCfg.clientId);
  googleUrl.searchParams.set("redirect_uri", `${params.publicOrigin}/api/oauth/callback`);
  googleUrl.searchParams.set("response_type", "code");
  googleUrl.searchParams.set("scope", "openid email profile");
  googleUrl.searchParams.set("state", stateId);
  googleUrl.searchParams.set("nonce", nonce);
  googleUrl.searchParams.set("prompt", "select_account");

  return { redirectUrl: googleUrl.toString() };
}

async function lookupBoundOwnerForGoogleIdentity(
  client: Client,
  identity: VerifiedGoogleIdentity,
  nowIso: string,
): Promise<string | null> {
  await ensureAuthSchema(client);
  const existing = await client.execute({
    sql: `SELECT owner_id FROM owner_identities WHERE provider = 'google' AND provider_sub = ? LIMIT 1`,
    args: [identity.sub],
  });
  const row = existing.rows[0];
  if (!row) {
    return null;
  }
  const ownerId = String(row.owner_id);
  await client.execute({
    sql: `UPDATE owner_identities SET email = ?, name = ?, picture = ?, updated_at = ? WHERE provider = 'google' AND provider_sub = ?`,
    args: [identity.email, identity.name ?? null, identity.picture ?? null, nowIso, identity.sub],
  });
  return ownerId;
}

export interface HandleGoogleCallbackParams {
  code?: string | null;
  state?: string | null;
  error?: string | null;
  errorDescription?: string | null;
  browserToken: string | null;
  publicOrigin: string;
  fetchFn?: typeof fetch;
  now?: Date;
}

export async function handleGoogleOAuthCallback(
  client: Client,
  params: HandleGoogleCallbackParams,
): Promise<{ redirectUrl: string }> {
  await ensureMcpOAuthSchema(client);

  const stateId = params.state?.trim() ?? "";
  if (!stateId) {
    throw new OAuthError("invalid_request", "Missing state parameter", 400);
  }
  if (!params.browserToken) {
    throw new OAuthError("access_denied", "Missing browser binding cookie. Restart sign-in from your MCP client.", 403);
  }

  const now = params.now ?? new Date();
  const nowIso = now.toISOString();

  // Atomically verify browser binding & consume pending auth request (single-use).
  const tx = await client.transaction("write");
  let authReq: {
    clientId: string;
    redirectUri: string;
    codeChallenge: string;
    clientState: string | null;
    scope: string;
    nonce: string;
    expiresAt: string;
  } | null = null;
  try {
    const res = await tx.execute({
      sql: `SELECT client_id, redirect_uri, code_challenge, client_state, scope, nonce, browser_token_hash, expires_at
            FROM oauth_auth_requests
            WHERE state_id = ?
            LIMIT 1`,
      args: [stateId],
    });
    const row = res.rows[0];
    if (row) {
      const expectedHash = String(row.browser_token_hash);
      if (!expectedHash || !timingSafeHashEquals(expectedHash, params.browserToken)) {
        await tx.rollback();
        throw new OAuthError("access_denied", "Browser session mismatch on OAuth callback.", 403);
      }
      await tx.execute({
        sql: `DELETE FROM oauth_auth_requests WHERE state_id = ?`,
        args: [stateId],
      });
      authReq = {
        clientId: String(row.client_id),
        redirectUri: String(row.redirect_uri),
        codeChallenge: String(row.code_challenge),
        clientState: row.client_state == null ? null : String(row.client_state),
        scope: String(row.scope),
        nonce: String(row.nonce),
        expiresAt: String(row.expires_at),
      };
    }
    await tx.commit();
  } catch (err) {
    if (!(err instanceof OAuthError)) {
      await tx.rollback();
    }
    throw err;
  } finally {
    tx.close();
  }

  if (!authReq) {
    throw new OAuthError("invalid_request", "Unknown or already-used authorization state", 400);
  }

  const buildErrorRedirect = (code: string, description: string): { redirectUrl: string } => {
    const target = new URL(authReq.redirectUri);
    target.searchParams.set("error", code);
    target.searchParams.set("error_description", description);
    if (authReq.clientState) target.searchParams.set("state", authReq.clientState);
    return { redirectUrl: target.toString() };
  };

  if (Date.parse(authReq.expiresAt) <= now.getTime()) {
    return buildErrorRedirect("access_denied", "Authorization request expired. Please try again.");
  }

  if (params.error) {
    return buildErrorRedirect(
      params.error === "access_denied" ? "access_denied" : "server_error",
      params.errorDescription?.trim() || "Google sign-in was cancelled or failed.",
    );
  }

  const googleCode = params.code?.trim() ?? "";
  if (!googleCode) {
    return buildErrorRedirect("invalid_request", "Missing authorization code from Google.");
  }

  const googleCfg = getGoogleOAuthServerConfig();
  if (!googleCfg) {
    return buildErrorRedirect("server_error", "Google OAuth is not configured on the server.");
  }

  const fetchFn = params.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GOOGLE_TOKEN_TIMEOUT_MS);
  let tokenRes: Response;
  try {
    const form = new URLSearchParams({
      code: googleCode,
      client_id: googleCfg.clientId,
      client_secret: googleCfg.clientSecret,
      redirect_uri: `${params.publicOrigin}/api/oauth/callback`,
      grant_type: "authorization_code",
    });
    tokenRes = await fetchFn(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: controller.signal,
    });
  } catch {
    return buildErrorRedirect("server_error", "Failed to contact Google token endpoint.");
  } finally {
    clearTimeout(timer);
  }

  if (!tokenRes.ok) {
    return buildErrorRedirect("access_denied", "Google rejected the authorization code.");
  }

  let tokenJson: unknown;
  try {
    tokenJson = await tokenRes.json();
  } catch {
    return buildErrorRedirect("server_error", "Invalid response from Google token endpoint.");
  }

  const idToken =
    tokenJson && typeof tokenJson === "object" && typeof (tokenJson as { id_token?: unknown }).id_token === "string"
      ? (tokenJson as { id_token: string }).id_token
      : "";
  if (!idToken) {
    return buildErrorRedirect("server_error", "Google did not return an ID token.");
  }

  let identity: VerifiedGoogleIdentity;
  try {
    identity = await verifyGoogleIdToken(idToken, {
      allowedClientIds: [googleCfg.clientId],
      expectedNonce: authReq.nonce,
      fetchFn,
      nowMs: now.getTime(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to verify Google identity";
    return buildErrorRedirect("access_denied", msg);
  }

  const ownerId = await lookupBoundOwnerForGoogleIdentity(client, identity, nowIso);
  if (!ownerId) {
    return buildErrorRedirect(
      "access_denied",
      "Sign in with Google inside the Diana mobile app first (More > Server Sync) to bind your account, then reconnect MCP.",
    );
  }

  const mcpCode = `${AUTH_CODE_PREFIX}${crypto.randomBytes(32).toString("hex")}`;
  const codeHash = hashSessionToken(mcpCode);
  const codeExpiresAt = new Date(now.getTime() + AUTH_CODE_TTL_MS).toISOString();

  await client.execute({
    sql: `INSERT INTO oauth_auth_codes (
            code_hash, client_id, redirect_uri, code_challenge, owner_id, google_sub, scope, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      codeHash,
      authReq.clientId,
      authReq.redirectUri,
      authReq.codeChallenge,
      ownerId,
      identity.sub,
      authReq.scope,
      codeExpiresAt,
      nowIso,
    ],
  });

  const redirectTarget = new URL(authReq.redirectUri);
  redirectTarget.searchParams.set("code", mcpCode);
  if (authReq.clientState) {
    redirectTarget.searchParams.set("state", authReq.clientState);
  }
  return { redirectUrl: redirectTarget.toString() };
}

function verifyPkceS256(codeVerifier: string, expectedChallenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) {
    return false;
  }
  const computed = crypto.createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
  const a = Buffer.from(computed, "utf8");
  const b = Buffer.from(expectedChallenge, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface TokenRequestParams {
  grantType: string;
  clientId?: string;
  clientSecret?: string;
  code?: string;
  redirectUri?: string;
  codeVerifier?: string;
  refreshToken?: string;
  now?: Date;
}

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export async function exchangeOAuthToken(client: Client, params: TokenRequestParams): Promise<TokenResponse> {
  await ensureMcpOAuthSchema(client);
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();

  const clientId = params.clientId?.trim() ?? "";
  if (!clientId) {
    throw new OAuthError("invalid_client", "client_id is required", 401);
  }
  const storedClient = await getOAuthClient(client, clientId);
  if (!storedClient) {
    throw new OAuthError("invalid_client", "Unknown client_id", 401);
  }
  if (storedClient.tokenEndpointAuthMethod === "client_secret_post") {
    const providedSecret = params.clientSecret?.trim() ?? "";
    if (
      !storedClient.clientSecretHash ||
      !providedSecret ||
      !timingSafeHashEquals(storedClient.clientSecretHash, providedSecret)
    ) {
      throw new OAuthError("invalid_client", "Invalid client_secret", 401);
    }
  }

  if (params.grantType === "authorization_code") {
    const rawCode = params.code?.trim() ?? "";
    const redirectUri = params.redirectUri?.trim() ?? "";
    const codeVerifier = params.codeVerifier?.trim() ?? "";
    if (!rawCode || !redirectUri || !codeVerifier) {
      throw new OAuthError("invalid_request", "code, redirect_uri, and code_verifier are required", 400);
    }

    const codeHash = hashSessionToken(rawCode);
    const accessToken = `${MCP_ACCESS_TOKEN_PREFIX}${crypto.randomBytes(32).toString("hex")}`;
    const accessHash = hashSessionToken(accessToken);
    const accessExpiresAt = new Date(now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString();
    const refreshToken = `${REFRESH_TOKEN_PREFIX}${crypto.randomBytes(32).toString("hex")}`;
    const refreshHash = hashSessionToken(refreshToken);
    const refreshExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS).toISOString();

    const tx = await client.transaction("write");
    try {
      const res = await tx.execute({
        sql: `SELECT client_id, redirect_uri, code_challenge, owner_id, google_sub, scope, expires_at
              FROM oauth_auth_codes
              WHERE code_hash = ?
              LIMIT 1`,
        args: [codeHash],
      });
      const row = res.rows[0];
      if (!row) {
        await tx.rollback();
        throw new OAuthError("invalid_grant", "Invalid or already-used authorization code", 400);
      }
      const rowClientId = String(row.client_id);
      const rowRedirectUri = String(row.redirect_uri);
      const rowChallenge = String(row.code_challenge);
      const ownerId = String(row.owner_id);
      const googleSub = String(row.google_sub);
      const scope = String(row.scope);
      const expiresAt = String(row.expires_at);

      let validationError: string | undefined;
      if (Date.parse(expiresAt) <= now.getTime()) {
        validationError = "Authorization code has expired";
      } else if (rowClientId !== storedClient.clientId) {
        validationError = "Authorization code was not issued to this client";
      } else if (rowRedirectUri !== redirectUri) {
        validationError = "redirect_uri mismatch";
      } else if (!verifyPkceS256(codeVerifier, rowChallenge)) {
        validationError = "Invalid PKCE code_verifier";
      }

      const deleteCode = { sql: `DELETE FROM oauth_auth_codes WHERE code_hash = ?`, args: [codeHash] };
      if (validationError) {
        // A failed validation still consumes the single-use authorization code.
        await tx.execute(deleteCode);
        await tx.commit();
        throw new OAuthError("invalid_grant", validationError, 400);
      }

      await tx.batch([
        deleteCode,
        { sql: `DELETE FROM oauth_access_tokens WHERE expires_at <= ?`, args: [nowIso] },
        {
          sql: `INSERT INTO oauth_access_tokens (
                token_hash, client_id, owner_id, google_sub, scope, expires_at, created_at, last_used_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [accessHash, storedClient.clientId, ownerId, googleSub, scope, accessExpiresAt, nowIso, nowIso],
        },
        {
          sql: `INSERT INTO oauth_refresh_tokens (
                token_hash, client_id, owner_id, google_sub, scope, expires_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [refreshHash, storedClient.clientId, ownerId, googleSub, scope, refreshExpiresAt, nowIso],
        },
      ]);
      await tx.commit();

      return {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        refresh_token: refreshToken,
        scope,
      };
    } catch (err) {
      if (!(err instanceof OAuthError)) {
        await tx.rollback();
      }
      throw err;
    } finally {
      tx.close();
    }
  }

  if (params.grantType === "refresh_token") {
    const rawRefresh = params.refreshToken?.trim() ?? "";
    if (!rawRefresh || !rawRefresh.startsWith(REFRESH_TOKEN_PREFIX)) {
      throw new OAuthError("invalid_grant", "Invalid refresh_token", 400);
    }

    const refreshHash = hashSessionToken(rawRefresh);
    const accessToken = `${MCP_ACCESS_TOKEN_PREFIX}${crypto.randomBytes(32).toString("hex")}`;
    const accessHash = hashSessionToken(accessToken);
    const accessExpiresAt = new Date(now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString();
    const nextRefreshToken = `${REFRESH_TOKEN_PREFIX}${crypto.randomBytes(32).toString("hex")}`;
    const nextRefreshHash = hashSessionToken(nextRefreshToken);
    const nextRefreshExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS).toISOString();

    const tx = await client.transaction("write");
    try {
      const res = await tx.execute({
        sql: `SELECT client_id, owner_id, google_sub, scope, expires_at
              FROM oauth_refresh_tokens
              WHERE token_hash = ?
              LIMIT 1`,
        args: [refreshHash],
      });
      const row = res.rows[0];
      if (!row) {
        await tx.rollback();
        throw new OAuthError("invalid_grant", "Invalid or revoked refresh_token", 400);
      }

      const rowClientId = String(row.client_id);
      const ownerId = String(row.owner_id);
      const googleSub = String(row.google_sub);
      const scope = String(row.scope);
      const expiresAt = String(row.expires_at);

      if (rowClientId !== storedClient.clientId) {
        await tx.rollback();
        throw new OAuthError("invalid_grant", "refresh_token was not issued to this client", 400);
      }

      const deleteRefresh = { sql: `DELETE FROM oauth_refresh_tokens WHERE token_hash = ?`, args: [refreshHash] };
      if (Date.parse(expiresAt) <= now.getTime()) {
        await tx.execute(deleteRefresh);
        await tx.commit();
        throw new OAuthError("invalid_grant", "refresh_token has expired", 400);
      }

      await tx.batch([
        deleteRefresh,
        // Revoke prior MCP access tokens for this (client, owner) pair on rotation.
        {
          sql: `DELETE FROM oauth_access_tokens WHERE client_id = ? AND owner_id = ?`,
          args: [storedClient.clientId, ownerId],
        },
        {
          sql: `INSERT INTO oauth_access_tokens (
                token_hash, client_id, owner_id, google_sub, scope, expires_at, created_at, last_used_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [accessHash, storedClient.clientId, ownerId, googleSub, scope, accessExpiresAt, nowIso, nowIso],
        },
        {
          sql: `INSERT INTO oauth_refresh_tokens (
                token_hash, client_id, owner_id, google_sub, scope, expires_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [nextRefreshHash, storedClient.clientId, ownerId, googleSub, scope, nextRefreshExpiresAt, nowIso],
        },
      ]);
      await tx.commit();

      return {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        refresh_token: nextRefreshToken,
        scope,
      };
    } catch (err) {
      if (!(err instanceof OAuthError)) {
        await tx.rollback();
      }
      throw err;
    } finally {
      tx.close();
    }
  }

  throw new OAuthError("unsupported_grant_type", `Unsupported grant_type: ${params.grantType}`, 400);
}

export async function getMcpAccessTokenSession(
  client: Client,
  rawToken: string,
  now: Date = new Date(),
): Promise<{ ownerId: string; googleSub: string; clientId: string; scope: string } | null> {
  await ensureMcpOAuthSchema(client);
  if (!rawToken.startsWith(MCP_ACCESS_TOKEN_PREFIX)) {
    return null;
  }
  const tokenHash = hashSessionToken(rawToken);
  const res = await client.execute({
    sql: `SELECT client_id, owner_id, google_sub, scope, expires_at
          FROM oauth_access_tokens
          WHERE token_hash = ?
          LIMIT 1`,
    args: [tokenHash],
  });
  const row = res.rows[0];
  if (!row) return null;
  const expiresMs = Date.parse(String(row.expires_at));
  if (Number.isNaN(expiresMs) || expiresMs <= now.getTime()) {
    await client.execute({ sql: `DELETE FROM oauth_access_tokens WHERE token_hash = ?`, args: [tokenHash] });
    return null;
  }
  await client.execute({
    sql: `UPDATE oauth_access_tokens SET last_used_at = ? WHERE token_hash = ?`,
    args: [now.toISOString(), tokenHash],
  });
  return {
    clientId: String(row.client_id),
    ownerId: String(row.owner_id),
    googleSub: String(row.google_sub),
    scope: String(row.scope),
  };
}

export async function revokeOAuthToken(client: Client, rawToken: string): Promise<boolean> {
  await ensureMcpOAuthSchema(client);
  const trimmed = rawToken.trim();
  if (!trimmed) return false;
  const tokenHash = hashSessionToken(trimmed);
  if (trimmed.startsWith(MCP_ACCESS_TOKEN_PREFIX)) {
    const res = await client.execute({
      sql: `DELETE FROM oauth_access_tokens WHERE token_hash = ?`,
      args: [tokenHash],
    });
    return res.rowsAffected > 0;
  }
  if (trimmed.startsWith(REFRESH_TOKEN_PREFIX)) {
    const tx = await client.transaction("write");
    try {
      const found = await tx.execute({
        sql: `SELECT client_id, owner_id FROM oauth_refresh_tokens WHERE token_hash = ? LIMIT 1`,
        args: [tokenHash],
      });
      const row = found.rows[0];
      if (!row) {
        await tx.rollback();
        return false;
      }
      await tx.execute({ sql: `DELETE FROM oauth_refresh_tokens WHERE token_hash = ?`, args: [tokenHash] });
      await tx.execute({
        sql: `DELETE FROM oauth_access_tokens WHERE client_id = ? AND owner_id = ?`,
        args: [String(row.client_id), String(row.owner_id)],
      });
      await tx.commit();
      return true;
    } catch (err) {
      await tx.rollback();
      throw err;
    } finally {
      tx.close();
    }
  }
  return false;
}
