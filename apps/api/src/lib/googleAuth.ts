import crypto from "node:crypto";

const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const JWKS_TTL_MS = 60 * 60 * 1000;
const JWKS_REFRESH_COOLDOWN_MS = 30 * 1000;
const JWKS_FETCH_TIMEOUT_MS = 10_000;
const CLOCK_SKEW_SECONDS = 60;
const MAX_NAME_LENGTH = 200;
const MAX_PICTURE_URL_LENGTH = 1024;
const VALID_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  name?: string;
  picture?: string;
}

export interface VerifyGoogleIdTokenOptions {
  allowedClientIds?: readonly string[];
  expectedNonce?: string;
  fetchFn?: typeof fetch;
  nowMs?: number;
}

export type GoogleTokenVerifier = (
  idToken: string,
  opts?: VerifyGoogleIdTokenOptions,
) => Promise<VerifiedGoogleIdentity>;

export class GoogleAuthError extends Error {
  readonly status: 401 | 503;

  constructor(message: string, status: 401 | 503 = 401) {
    super(message);
    this.name = "GoogleAuthError";
    this.status = status;
  }
}

interface GoogleJwk extends crypto.JsonWebKey {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
}

interface JwksCacheEntry {
  keys: Map<string, GoogleJwk>;
  fetchedAtMs: number;
  expiresAtMs: number;
}

let jwksCache: JwksCacheEntry | null = null;
let jwksInflight: Promise<Map<string, GoogleJwk>> | null = null;
let testVerifierOverride: GoogleTokenVerifier | null = null;

export function setGoogleTokenVerifierForTests(verifier: GoogleTokenVerifier | null): void {
  testVerifierOverride = verifier;
}

export function resetGoogleJwksCacheForTests(): void {
  jwksCache = null;
  jwksInflight = null;
}

function decodeBase64UrlJson(segment: string, label: string): Record<string, unknown> {
  try {
    const raw = Buffer.from(segment, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to uniform auth error.
  }
  throw new GoogleAuthError(`Malformed Google ID token ${label}`, 401);
}

function resolveAllowedClientIds(explicit?: readonly string[]): string[] {
  if (explicit !== undefined) {
    return explicit.map((id) => id.trim()).filter((id) => id.length > 0);
  }
  const raw = process.env.DIANA_GOOGLE_CLIENT_IDS ?? "";
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
}

async function fetchGoogleJwks(fetchFn: typeof fetch, nowMs: number): Promise<Map<string, GoogleJwk>> {
  if (jwksInflight) {
    return jwksInflight;
  }

  const run = async (): Promise<Map<string, GoogleJwk>> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), JWKS_FETCH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetchFn(GOOGLE_JWKS_URL, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
    } catch {
      throw new GoogleAuthError("Failed to fetch Google signing keys", 503);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw new GoogleAuthError(`Failed to fetch Google signing keys (HTTP ${response.status})`, 503);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new GoogleAuthError("Invalid Google JWKS response", 503);
    }

    if (body === null || typeof body !== "object" || !Array.isArray((body as { keys?: unknown }).keys)) {
      throw new GoogleAuthError("Invalid Google JWKS payload", 503);
    }

    const keys = new Map<string, GoogleJwk>();
    for (const item of (body as { keys: unknown[] }).keys) {
      if (item !== null && typeof item === "object") {
        const jwk = item as GoogleJwk;
        if (typeof jwk.kid === "string" && jwk.kid.length > 0) {
          keys.set(jwk.kid, jwk);
        }
      }
    }

    jwksCache = {
      keys,
      fetchedAtMs: nowMs,
      expiresAtMs: nowMs + JWKS_TTL_MS,
    };
    return keys;
  };

  jwksInflight = run();
  try {
    return await jwksInflight;
  } finally {
    jwksInflight = null;
  }
}

async function getGoogleJwkForKid(kid: string, fetchFn: typeof fetch, nowMs: number): Promise<GoogleJwk> {
  const usedCache = jwksCache !== null && nowMs < jwksCache.expiresAtMs;
  if (usedCache && jwksCache !== null) {
    const cachedKey = jwksCache.keys.get(kid);
    if (cachedKey) {
      return cachedKey;
    }
    // Rate-limit unauthenticated unknown-kid JWKS refreshes.
    if (nowMs - jwksCache.fetchedAtMs < JWKS_REFRESH_COOLDOWN_MS) {
      throw new GoogleAuthError("Unknown Google signing key", 401);
    }
  }

  // Either cache is empty/expired, or kid was unknown past cooldown -> refresh once.
  const freshKeys = await fetchGoogleJwks(fetchFn, nowMs);
  const key = freshKeys.get(kid);
  if (!key) {
    throw new GoogleAuthError("Unknown Google signing key", 401);
  }
  return key;
}

function sanitizeOptionalPicture(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_PICTURE_URL_LENGTH) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    return trimmed;
  } catch {
    return undefined;
  }
}

export async function verifyGoogleIdToken(
  idToken: string,
  opts?: VerifyGoogleIdTokenOptions,
): Promise<VerifiedGoogleIdentity> {
  if (testVerifierOverride) {
    return testVerifierOverride(idToken, opts);
  }

  const allowedClientIds = resolveAllowedClientIds(opts?.allowedClientIds);
  if (allowedClientIds.length === 0) {
    throw new GoogleAuthError("Google sign-in is not configured on the server", 503);
  }

  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new GoogleAuthError("Invalid Google ID token format", 401);
  }

  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) {
    throw new GoogleAuthError("Invalid Google ID token format", 401);
  }

  const header = decodeBase64UrlJson(headerB64, "header");
  if (header.alg !== "RS256") {
    throw new GoogleAuthError("Unsupported Google ID token algorithm", 401);
  }
  if (typeof header.kid !== "string" || header.kid.trim().length === 0) {
    throw new GoogleAuthError("Missing Google ID token key ID", 401);
  }

  const nowMs = opts?.nowMs ?? Date.now();
  const fetchFn = opts?.fetchFn ?? fetch;
  const jwk = await getGoogleJwkForKid(header.kid, fetchFn, nowMs);

  let signatureValid = false;
  try {
    const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = Buffer.from(sigB64, "base64url");
    signatureValid = verifier.verify(publicKey, signature);
  } catch {
    throw new GoogleAuthError("Invalid Google ID token signature", 401);
  }

  if (!signatureValid) {
    throw new GoogleAuthError("Invalid Google ID token signature", 401);
  }

  const payload = decodeBase64UrlJson(payloadB64, "payload");

  if (typeof payload.iss !== "string" || !VALID_ISSUERS.has(payload.iss)) {
    throw new GoogleAuthError("Invalid Google ID token issuer", 401);
  }

  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp * 1000 <= nowMs) {
    throw new GoogleAuthError("Google ID token has expired", 401);
  }

  if (payload.nbf !== undefined) {
    if (
      typeof payload.nbf !== "number" ||
      !Number.isFinite(payload.nbf) ||
      payload.nbf - CLOCK_SKEW_SECONDS > nowMs / 1000
    ) {
      throw new GoogleAuthError("Google ID token is not yet valid", 401);
    }
  }

  if (typeof payload.aud !== "string" || !allowedClientIds.includes(payload.aud)) {
    throw new GoogleAuthError("Google ID token audience mismatch", 401);
  }

  if (payload.email_verified !== true) {
    throw new GoogleAuthError("Google account email is not verified", 401);
  }

  if (opts?.expectedNonce !== undefined) {
    if (typeof payload.nonce !== "string" || payload.nonce !== opts.expectedNonce) {
      throw new GoogleAuthError("Google ID token nonce mismatch", 401);
    }
  }

  const sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
  const email = typeof payload.email === "string" ? payload.email.trim() : "";
  if (!sub || !email) {
    throw new GoogleAuthError("Google ID token missing subject or email", 401);
  }

  const rawName = typeof payload.name === "string" ? payload.name.trim() : "";
  const name = rawName.length > 0 ? rawName.slice(0, MAX_NAME_LENGTH) : undefined;
  const picture = sanitizeOptionalPicture(payload.picture);

  return {
    sub,
    email,
    ...(name ? { name } : {}),
    ...(picture ? { picture } : {}),
  };
}
