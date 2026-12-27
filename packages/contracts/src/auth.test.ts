import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  AppleAuthExchangeRequestSchema,
  AppleAuthExchangeResponseSchema,
  AuthProviderSchema,
  AuthUserSchema,
  GoogleAuthExchangeResponseSchema,
} from "./auth";

describe("auth contracts", () => {
  test("parses v1 stored Google AuthUser without provider and defaults provider to google", () => {
    const parsed = AuthUserSchema.safeParse({
      ownerId: "owner-123",
      googleSub: "google-sub-456",
      email: "user@example.com",
      name: "Anna Kowalska",
      picture: "https://example.com/avatar.png",
      boundAt: "2026-12-20T10:00:00.000Z",
    });

    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data.provider, "google");
      assert.equal(parsed.data.googleSub, "google-sub-456");
      assert.equal(parsed.data.email, "user@example.com");
    }
  });

  test("parses Apple AuthUser with and without email or name", () => {
    const withDetails = AuthUserSchema.safeParse({
      ownerId: "owner-apple-1",
      provider: "apple",
      providerSub: "001234.abcdef.5678",
      appleSub: "001234.abcdef.5678",
      email: "hidden@privaterelay.appleid.com",
      name: "Jan Nowak",
      boundAt: "2026-12-27T09:00:00.000Z",
    });
    assert.equal(withDetails.success, true);
    if (withDetails.success) {
      assert.equal(withDetails.data.provider, "apple");
      assert.equal(withDetails.data.appleSub, "001234.abcdef.5678");
      assert.equal(withDetails.data.email, "hidden@privaterelay.appleid.com");
      assert.equal(withDetails.data.name, "Jan Nowak");
    }

    const minimal = AuthUserSchema.safeParse({
      ownerId: "owner-apple-2",
      provider: "apple",
      appleSub: "009999.minimal.0001",
      boundAt: "2026-12-27T09:05:00.000Z",
    });
    assert.equal(minimal.success, true);
    if (minimal.success) {
      assert.equal(minimal.data.provider, "apple");
      assert.equal(minimal.data.email, undefined);
      assert.equal(minimal.data.name, undefined);
    }
  });

  test("rejects AuthUser when no provider subject is present and rejects unknown providers", () => {
    const missingSubjects = AuthUserSchema.safeParse({
      ownerId: "owner-empty",
      provider: "apple",
      email: "user@example.com",
      boundAt: "2026-12-27T09:00:00.000Z",
    });
    assert.equal(missingSubjects.success, false);

    assert.equal(AuthProviderSchema.safeParse("google").success, true);
    assert.equal(AuthProviderSchema.safeParse("apple").success, true);
    assert.equal(AuthProviderSchema.safeParse("github").success, false);
  });

  test("validates AppleAuthExchangeRequestSchema payloads", () => {
    const validFull = AppleAuthExchangeRequestSchema.safeParse({
      identityToken: "eyJhbGciOiJSUzI1NiIsImtpZCI6ImFiYyJ9.payload.signature",
      rawNonce: "nonce-12345678",
      fullName: "Jan Nowak",
      email: "jan@example.com",
      currentOwnerId: "owner-local-1",
      deviceId: "ios-device-1",
      platform: "ios",
    });
    assert.equal(validFull.success, true);

    const validMinimal = AppleAuthExchangeRequestSchema.safeParse({
      identityToken: "eyJhbGciOiJSUzI1NiJ9.payload.sig",
    });
    assert.equal(validMinimal.success, true);

    const shortToken = AppleAuthExchangeRequestSchema.safeParse({
      identityToken: "short",
    });
    assert.equal(shortToken.success, false);

    const shortNonce = AppleAuthExchangeRequestSchema.safeParse({
      identityToken: "eyJhbGciOiJSUzI1NiJ9.payload.sig",
      rawNonce: "1234567",
    });
    assert.equal(shortNonce.success, false);

    const badEmail = AppleAuthExchangeRequestSchema.safeParse({
      identityToken: "eyJhbGciOiJSUzI1NiJ9.payload.sig",
      email: "not-an-email",
    });
    assert.equal(badEmail.success, false);

    const badPlatform = AppleAuthExchangeRequestSchema.safeParse({
      identityToken: "eyJhbGciOiJSUzI1NiJ9.payload.sig",
      platform: "windows",
    });
    assert.equal(badPlatform.success, false);
  });

  test("validates AppleAuthExchangeResponseSchema and GoogleAuthExchangeResponseSchema payloads", () => {
    const appleResponse = AppleAuthExchangeResponseSchema.safeParse({
      ok: true,
      sessionToken: "diana_sess_0123456789abcdef",
      expiresAt: "2027-03-27T09:00:00.000Z",
      user: {
        ownerId: "owner-apple-1",
        provider: "apple",
        providerSub: "001234.abcdef.5678",
        appleSub: "001234.abcdef.5678",
        boundAt: "2026-12-27T09:00:00.000Z",
      },
      adoptedExistingOwner: false,
    });
    assert.equal(appleResponse.success, true);

    const googleResponse = GoogleAuthExchangeResponseSchema.safeParse({
      ok: true,
      sessionToken: "diana_sess_fedcba9876543210",
      expiresAt: "2027-03-27T09:00:00.000Z",
      user: {
        ownerId: "owner-google-1",
        googleSub: "google-sub-1",
        email: "google@example.com",
        boundAt: "2026-12-27T09:00:00.000Z",
      },
      adoptedExistingOwner: true,
    });
    assert.equal(googleResponse.success, true);
    if (googleResponse.success) {
      assert.equal(googleResponse.data.user.provider, "google");
    }

    const badOk = AppleAuthExchangeResponseSchema.safeParse({
      ok: false,
      sessionToken: "diana_sess_0123456789abcdef",
      expiresAt: "2027-03-27T09:00:00.000Z",
      user: {
        ownerId: "owner-apple-1",
        provider: "apple",
        appleSub: "001234.abcdef.5678",
        boundAt: "2026-12-27T09:00:00.000Z",
      },
      adoptedExistingOwner: false,
    });
    assert.equal(badOk.success, false);

    const shortSessionToken = AppleAuthExchangeResponseSchema.safeParse({
      ok: true,
      sessionToken: "too_short",
      expiresAt: "2027-03-27T09:00:00.000Z",
      user: {
        ownerId: "owner-apple-1",
        provider: "apple",
        appleSub: "001234.abcdef.5678",
        boundAt: "2026-12-27T09:00:00.000Z",
      },
      adoptedExistingOwner: false,
    });
    assert.equal(shortSessionToken.success, false);

    const userWithoutSub = AppleAuthExchangeResponseSchema.safeParse({
      ok: true,
      sessionToken: "diana_sess_0123456789abcdef",
      expiresAt: "2027-03-27T09:00:00.000Z",
      user: {
        ownerId: "owner-apple-1",
        provider: "apple",
        boundAt: "2026-12-27T09:00:00.000Z",
      },
      adoptedExistingOwner: false,
    });
    assert.equal(userWithoutSub.success, false);
  });
});
