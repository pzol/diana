import crypto from "node:crypto";

const JWKS_TTL_MS = 60 * 60 * 1000;
const JWKS_REFRESH_COOLDOWN_MS = 30 * 1000;
const JWKS_FETCH_TIMEOUT_MS = 10_000;
const CLOCK_SKEW_SECONDS = 60;

export interface JwksKey extends crypto.JsonWebKey {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
}

export type JwksErrorFactory = (message: string, status: 401 | 503) => Error;

interface JwksCacheEntry {
  keys: Map<string, JwksKey>;
  fetchedAtMs: number;
  expiresAtMs: number;
}

const jwksCacheByUrl = new Map<string, JwksCacheEntry>();
const jwksInflightByUrl = new Map<string, Promise<Map<string, JwksKey>>>();

export function resetJwksCacheForTests(jwksUrl?: string): void {
  if (jwksUrl === undefined) {
    jwksCacheByUrl.clear();
    jwksInflightByUrl.clear();
    return;
  }
  jwksCacheByUrl.delete(jwksUrl);
  jwksInflightByUrl.delete(jwksUrl);
}

export function resolveAllowedClientIds(envVarName: string, explicit?: readonly string[]): string[] {
  if (explicit !== undefined) {
    return explicit.map((id) => id.trim()).filter((id) => id.length > 0);
  }
  const raw = process.env[envVarName] ?? "";
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
}

export function timingSafeEqualString(expected: string, actual: string): boolean {
  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  const actualDigest = crypto.createHash("sha256").update(actual, "utf8").digest();
  return crypto.timingSafeEqual(expectedDigest, actualDigest);
}

function decodeBase64UrlJson(
  segment: string,
  label: string,
  tokenLabel: string,
  createError: JwksErrorFactory,
): Record<string, unknown> {
  try {
    const raw = Buffer.from(segment, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to uniform auth error.
  }
  throw createError(`Malformed ${tokenLabel} ${label}`, 401);
}

async function fetchJwks(
  jwksUrl: string,
  providerLabel: string,
  fetchFn: typeof fetch,
  nowMs: number,
  createError: JwksErrorFactory,
): Promise<Map<string, JwksKey>> {
  const inflight = jwksInflightByUrl.get(jwksUrl);
  if (inflight) {
    return inflight;
  }

  const run = async (): Promise<Map<string, JwksKey>> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), JWKS_FETCH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetchFn(jwksUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
    } catch {
      throw createError(`Failed to fetch ${providerLabel} signing keys`, 503);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw createError(`Failed to fetch ${providerLabel} signing keys (HTTP ${response.status})`, 503);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw createError(`Invalid ${providerLabel} JWKS response`, 503);
    }

    if (body === null || typeof body !== "object" || !Array.isArray((body as { keys?: unknown }).keys)) {
      throw createError(`Invalid ${providerLabel} JWKS payload`, 503);
    }

    const keys = new Map<string, JwksKey>();
    for (const item of (body as { keys: unknown[] }).keys) {
      if (item !== null && typeof item === "object") {
        const jwk = item as JwksKey;
        if (typeof jwk.kid === "string" && jwk.kid.length > 0) {
          keys.set(jwk.kid, jwk);
        }
      }
    }

    jwksCacheByUrl.set(jwksUrl, {
      keys,
      fetchedAtMs: nowMs,
      expiresAtMs: nowMs + JWKS_TTL_MS,
    });
    return keys;
  };

  const promise = run();
  jwksInflightByUrl.set(jwksUrl, promise);
  try {
    return await promise;
  } finally {
    jwksInflightByUrl.delete(jwksUrl);
  }
}

async function getJwkForKid(
  jwksUrl: string,
  providerLabel: string,
  kid: string,
  fetchFn: typeof fetch,
  nowMs: number,
  createError: JwksErrorFactory,
): Promise<JwksKey> {
  const cached = jwksCacheByUrl.get(jwksUrl) ?? null;
  const usedCache = cached !== null && nowMs < cached.expiresAtMs;
  if (usedCache && cached !== null) {
    const cachedKey = cached.keys.get(kid);
    if (cachedKey) {
      return cachedKey;
    }
    // Rate-limit unauthenticated unknown-kid JWKS refreshes.
    if (nowMs - cached.fetchedAtMs < JWKS_REFRESH_COOLDOWN_MS) {
      throw createError(`Unknown ${providerLabel} signing key`, 401);
    }
  }

  // Either cache is empty/expired, or kid was unknown past cooldown -> refresh once.
  const freshKeys = await fetchJwks(jwksUrl, providerLabel, fetchFn, nowMs, createError);
  const key = freshKeys.get(kid);
  if (!key) {
    throw createError(`Unknown ${providerLabel} signing key`, 401);
  }
  return key;
}

export interface VerifyRs256JwtOptions {
  token: string;
  jwksUrl: string;
  providerLabel: string;
  tokenLabel: string;
  validIssuers: ReadonlySet<string>;
  allowedClientIds: readonly string[];
  expectedNonce?: string;
  fetchFn?: typeof fetch;
  nowMs?: number;
  createError: JwksErrorFactory;
}

export async function verifyRs256Jwt(opts: VerifyRs256JwtOptions): Promise<Record<string, unknown>> {
  const { createError } = opts;
  const parts = opts.token.split(".");
  if (parts.length !== 3) {
    throw createError(`Invalid ${opts.tokenLabel} format`, 401);
  }

  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) {
    throw createError(`Invalid ${opts.tokenLabel} format`, 401);
  }

  const header = decodeBase64UrlJson(headerB64, "header", opts.tokenLabel, createError);
  if (header.alg !== "RS256") {
    throw createError(`Unsupported ${opts.tokenLabel} algorithm`, 401);
  }
  if (typeof header.kid !== "string" || header.kid.trim().length === 0) {
    throw createError(`Missing ${opts.tokenLabel} key ID`, 401);
  }

  const nowMs = opts.nowMs ?? Date.now();
  const fetchFn = opts.fetchFn ?? fetch;
  const jwk = await getJwkForKid(opts.jwksUrl, opts.providerLabel, header.kid, fetchFn, nowMs, createError);

  let signatureValid = false;
  try {
    const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = Buffer.from(sigB64, "base64url");
    signatureValid = verifier.verify(publicKey, signature);
  } catch {
    throw createError(`Invalid ${opts.tokenLabel} signature`, 401);
  }

  if (!signatureValid) {
    throw createError(`Invalid ${opts.tokenLabel} signature`, 401);
  }

  const payload = decodeBase64UrlJson(payloadB64, "payload", opts.tokenLabel, createError);

  if (typeof payload.iss !== "string" || !opts.validIssuers.has(payload.iss)) {
    throw createError(`Invalid ${opts.tokenLabel} issuer`, 401);
  }

  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp * 1000 <= nowMs) {
    throw createError(`${opts.tokenLabel} has expired`, 401);
  }

  if (payload.nbf !== undefined) {
    if (
      typeof payload.nbf !== "number" ||
      !Number.isFinite(payload.nbf) ||
      payload.nbf - CLOCK_SKEW_SECONDS > nowMs / 1000
    ) {
      throw createError(`${opts.tokenLabel} is not yet valid`, 401);
    }
  }

  if (typeof payload.aud !== "string" || !opts.allowedClientIds.includes(payload.aud)) {
    throw createError(`${opts.tokenLabel} audience mismatch`, 401);
  }

  if (opts.expectedNonce !== undefined) {
    if (typeof payload.nonce !== "string" || !timingSafeEqualString(opts.expectedNonce, payload.nonce)) {
      throw createError(`${opts.tokenLabel} nonce mismatch`, 401);
    }
  }

  return payload;
}
