import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppleAuthExchangeRequestSchema, type AuthUser } from "@diana/contracts";
import {
  buildAppleExchangeRequest,
  buildAuthExchangeHeaders,
  checkReauthOwnerMismatch,
  formatAppleFullName,
  formatAuthExchangeError,
  getAuthDisplayLabel,
  isAuthSessionExpired,
  parseStoredAuthSession,
} from "./authHelpers";

describe("formatAppleFullName", () => {
  it("trims and joins givenName and familyName", () => {
    assert.equal(formatAppleFullName({ givenName: "  Anna ", familyName: " Kowalska  " }), "Anna Kowalska");
  });

  it("handles single name parts", () => {
    assert.equal(formatAppleFullName({ givenName: "Anna", familyName: null }), "Anna");
    assert.equal(formatAppleFullName({ givenName: undefined, familyName: "Kowalska" }), "Kowalska");
  });

  it("returns undefined for null, undefined, or blank name parts", () => {
    assert.equal(formatAppleFullName(null), undefined);
    assert.equal(formatAppleFullName(undefined), undefined);
    assert.equal(formatAppleFullName({ givenName: "   ", familyName: "" }), undefined);
    assert.equal(formatAppleFullName({ givenName: null, familyName: null }), undefined);
  });

  it("truncates names exceeding 200 characters and trims trailing whitespace", () => {
    const longGiven = "A".repeat(150);
    const longFamily = "B".repeat(100);
    const formatted = formatAppleFullName({ givenName: longGiven, familyName: longFamily });
    assert.ok(formatted);
    assert.equal(formatted.length, 200);
    assert.equal(formatted, `${longGiven} ${"B".repeat(49)}`);

    // Boundary where character 200 is the space between givenName and familyName.
    const exactBoundary = formatAppleFullName({ givenName: "A".repeat(199), familyName: "B".repeat(10) });
    assert.equal(exactBoundary, "A".repeat(199));
  });
});

describe("getAuthDisplayLabel", () => {
  const baseUser: AuthUser = {
    ownerId: "owner-1",
    provider: "apple",
    appleSub: "001234.abcdef.5678",
    boundAt: "2026-12-27T09:00:00.000Z",
  };

  it("prefers email when available", () => {
    assert.equal(
      getAuthDisplayLabel({ ...baseUser, email: "anna@privaterelay.appleid.com", name: "Anna" }),
      "anna@privaterelay.appleid.com",
    );
  });

  it("falls back to name when email is absent", () => {
    assert.equal(getAuthDisplayLabel({ ...baseUser, name: "Anna Kowalska" }), "Anna Kowalska");
  });

  it("falls back to provider account label when both email and name are absent", () => {
    assert.equal(getAuthDisplayLabel({ ...baseUser, provider: "apple" }), "Apple Account");
    assert.equal(
      getAuthDisplayLabel({
        ownerId: "owner-1",
        provider: "google",
        googleSub: "google-sub-1",
        boundAt: "2026-12-27T09:00:00.000Z",
      }),
      "Google Account",
    );
  });
});

describe("buildAuthExchangeHeaders", () => {
  it("omits Authorization when no session token is present", () => {
    assert.deepEqual(buildAuthExchangeHeaders(null), { "Content-Type": "application/json" });
  });

  it("includes Bearer Authorization when an active session token exists", () => {
    assert.deepEqual(buildAuthExchangeHeaders("diana_sess_abc1234567890"), {
      "Content-Type": "application/json",
      Authorization: "Bearer diana_sess_abc1234567890",
    });
  });

  it("omits Authorization during re-authentication when includeSessionAuth is false", () => {
    assert.deepEqual(buildAuthExchangeHeaders("diana_sess_expired_token", { includeSessionAuth: false }), {
      "Content-Type": "application/json",
    });
  });
});

describe("checkReauthOwnerMismatch", () => {
  it("allows fresh sign-in, same-owner re-auth, and link mode", () => {
    assert.equal(checkReauthOwnerMismatch(null, "owner-1", "signin"), null);
    assert.equal(checkReauthOwnerMismatch("owner-1", "owner-1", "signin"), null);
    assert.equal(checkReauthOwnerMismatch("owner-1", "owner-2", "link"), null);
  });

  it("blocks re-authentication into a different owner while signed in", () => {
    const err = checkReauthOwnerMismatch("owner-1", "owner-2", "signin");
    assert.ok(err);
    assert.match(err, /different Diana account/i);
  });
});

describe("buildAppleExchangeRequest", () => {
  it("builds a valid AppleAuthExchangeRequest and strips blank optional fields", () => {
    const req = buildAppleExchangeRequest(
      {
        identityToken: "eyJhbGciOiJSUzI1NiJ9.payload.sig",
        rawNonce: "  abcdef0123456789  ",
        fullName: "   ",
      },
      {
        currentOwnerId: "owner-1",
        deviceId: "device-1",
        platform: "ios",
      },
    );

    assert.deepEqual(req, {
      identityToken: "eyJhbGciOiJSUzI1NiJ9.payload.sig",
      rawNonce: "abcdef0123456789",
      currentOwnerId: "owner-1",
      deviceId: "device-1",
      platform: "ios",
    });
    assert.equal("email" in req, false);
    assert.equal(AppleAuthExchangeRequestSchema.safeParse(req).success, true);
  });

  it("includes trimmed fullName when present and never includes an email field", () => {
    const req = buildAppleExchangeRequest(
      {
        identityToken: "eyJhbGciOiJSUzI1NiJ9.payload.sig",
        rawNonce: "abcdef0123456789",
        fullName: " Anna Kowalska ",
      },
      {
        currentOwnerId: "owner-1",
        deviceId: "device-1",
        platform: "ios",
      },
    );

    assert.equal(req.fullName, "Anna Kowalska");
    assert.equal("email" in req, false);
    assert.equal(AppleAuthExchangeRequestSchema.safeParse(req).success, true);
  });
});

describe("formatAuthExchangeError", () => {
  it("extracts JSON error or message field", () => {
    assert.equal(
      formatAuthExchangeError(401, JSON.stringify({ error: "Invalid nonce" })),
      "Sign-in failed (401): Invalid nonce",
    );
    assert.equal(
      formatAuthExchangeError(503, JSON.stringify({ message: "Apple auth not configured" })),
      "Sign-in failed (503): Apple auth not configured",
    );
  });

  it("falls back to raw body text or HTTP status", () => {
    assert.equal(formatAuthExchangeError(500, "  Upstream failure  "), "Sign-in failed (500): Upstream failure");
    assert.equal(formatAuthExchangeError(502, "   "), "Sign-in failed (HTTP 502)");
  });
});

describe("parseStoredAuthSession", () => {
  const nowMs = Date.parse("2026-12-27T10:00:00.000Z");

  it("parses valid unexpired Apple and legacy Google sessions", () => {
    const appleRaw = JSON.stringify({
      sessionToken: "diana_sess_1234567890abcdef",
      expiresAt: "2027-03-27T10:00:00.000Z",
      user: {
        ownerId: "owner-1",
        provider: "apple",
        appleSub: "apple-sub-1",
        boundAt: "2026-12-27T09:00:00.000Z",
      },
    });
    const parsedApple = parseStoredAuthSession(appleRaw, nowMs);
    assert.ok(parsedApple);
    assert.equal(parsedApple.user.provider, "apple");

    // Legacy v1 Google session without explicit `provider` field defaults to "google".
    const legacyGoogleRaw = JSON.stringify({
      sessionToken: "diana_sess_1234567890abcdef",
      expiresAt: "2027-03-27T10:00:00.000Z",
      user: {
        ownerId: "owner-1",
        googleSub: "google-sub-1",
        email: "user@example.com",
        boundAt: "2026-12-27T09:00:00.000Z",
      },
    });
    const parsedGoogle = parseStoredAuthSession(legacyGoogleRaw, nowMs);
    assert.ok(parsedGoogle);
    assert.equal(parsedGoogle.user.provider, "google");
  });

  it("rejects expired or malformed sessions", () => {
    assert.equal(isAuthSessionExpired("2026-12-27T09:59:59.000Z", nowMs), true);
    assert.equal(isAuthSessionExpired("not-a-date", nowMs), true);
    assert.equal(parseStoredAuthSession("not json", nowMs), null);
    assert.equal(
      parseStoredAuthSession(
        JSON.stringify({
          sessionToken: "diana_sess_1234567890abcdef",
          expiresAt: "2026-12-27T09:00:00.000Z",
          user: {
            ownerId: "owner-1",
            provider: "apple",
            appleSub: "apple-sub-1",
            boundAt: "2026-12-27T08:00:00.000Z",
          },
        }),
        nowMs,
      ),
      null,
    );
  });
});
