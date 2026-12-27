import crypto from "node:crypto";
import { resetJwksCacheForTests, resolveAllowedClientIds, verifyRs256Jwt } from "./jwksAuth";

const APPLE_JWKS_URL = "https://appleid.apple.com/auth/keys";
const VALID_ISSUERS = new Set(["https://appleid.apple.com"]);

export interface VerifiedAppleIdentity {
  sub: string;
  email?: string;
}

export interface VerifyAppleIdentityTokenOptions {
  allowedClientIds?: readonly string[];
  rawNonce?: string;
  fetchFn?: typeof fetch;
  nowMs?: number;
}

export type AppleTokenVerifier = (
  identityToken: string,
  opts?: VerifyAppleIdentityTokenOptions,
) => Promise<VerifiedAppleIdentity>;

export class AppleAuthError extends Error {
  readonly status: 401 | 503;

  constructor(message: string, status: 401 | 503 = 401) {
    super(message);
    this.name = "AppleAuthError";
    this.status = status;
  }
}

let testVerifierOverride: AppleTokenVerifier | null = null;

export function setAppleTokenVerifierForTests(verifier: AppleTokenVerifier | null): void {
  testVerifierOverride = verifier;
}

export function resetAppleJwksCacheForTests(): void {
  resetJwksCacheForTests(APPLE_JWKS_URL);
}

function parseAppleBooleanClaim(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

export async function verifyAppleIdentityToken(
  identityToken: string,
  opts?: VerifyAppleIdentityTokenOptions,
): Promise<VerifiedAppleIdentity> {
  if (testVerifierOverride) {
    return testVerifierOverride(identityToken, opts);
  }

  const allowedClientIds = resolveAllowedClientIds("DIANA_APPLE_CLIENT_IDS", opts?.allowedClientIds);
  if (allowedClientIds.length === 0) {
    throw new AppleAuthError("Apple sign-in is not configured on the server", 503);
  }

  const expectedNonce =
    opts?.rawNonce !== undefined ? crypto.createHash("sha256").update(opts.rawNonce, "utf8").digest("hex") : undefined;

  const payload = await verifyRs256Jwt({
    token: identityToken,
    jwksUrl: APPLE_JWKS_URL,
    providerLabel: "Apple",
    tokenLabel: "Apple identity token",
    validIssuers: VALID_ISSUERS,
    allowedClientIds,
    expectedNonce,
    fetchFn: opts?.fetchFn,
    nowMs: opts?.nowMs,
    createError: (message, status) => new AppleAuthError(message, status),
  });

  if (payload.nonce !== undefined && opts?.rawNonce === undefined) {
    throw new AppleAuthError("Apple identity token nonce required", 401);
  }

  const sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
  if (!sub) {
    throw new AppleAuthError("Apple identity token missing subject", 401);
  }

  const email = typeof payload.email === "string" ? payload.email.trim() : "";
  const emailVerified = parseAppleBooleanClaim(payload.email_verified);
  if (email.length > 0 && emailVerified !== true) {
    throw new AppleAuthError("Apple account email is not verified", 401);
  }

  return {
    sub,
    ...(email.length > 0 ? { email } : {}),
  };
}
