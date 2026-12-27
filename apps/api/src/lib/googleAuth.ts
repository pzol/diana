import { resetJwksCacheForTests, resolveAllowedClientIds, verifyRs256Jwt } from "./jwksAuth";

const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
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

let testVerifierOverride: GoogleTokenVerifier | null = null;

export function setGoogleTokenVerifierForTests(verifier: GoogleTokenVerifier | null): void {
  testVerifierOverride = verifier;
}

export function resetGoogleJwksCacheForTests(): void {
  resetJwksCacheForTests(GOOGLE_JWKS_URL);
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

  const allowedClientIds = resolveAllowedClientIds("DIANA_GOOGLE_CLIENT_IDS", opts?.allowedClientIds);
  if (allowedClientIds.length === 0) {
    throw new GoogleAuthError("Google sign-in is not configured on the server", 503);
  }

  const payload = await verifyRs256Jwt({
    token: idToken,
    jwksUrl: GOOGLE_JWKS_URL,
    providerLabel: "Google",
    tokenLabel: "Google ID token",
    validIssuers: VALID_ISSUERS,
    allowedClientIds,
    expectedNonce: opts?.expectedNonce,
    fetchFn: opts?.fetchFn,
    nowMs: opts?.nowMs,
    createError: (message, status) => new GoogleAuthError(message, status),
  });

  if (payload.email_verified !== true) {
    throw new GoogleAuthError("Google account email is not verified", 401);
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
