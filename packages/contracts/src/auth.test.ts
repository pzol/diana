import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { AuthMeResponseSchema, GoogleAuthExchangeRequestSchema, GoogleAuthExchangeResponseSchema } from "./auth";

describe("auth contracts", () => {
  test("validates Google auth exchange request and response", () => {
    const req = GoogleAuthExchangeRequestSchema.safeParse({
      idToken: "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.sig",
      currentOwnerId: "bb40476c-bc13-46b4-8196-346b95803696",
      deviceId: "dev-1",
      platform: "android",
    });
    assert.equal(req.success, true);

    const res = GoogleAuthExchangeResponseSchema.safeParse({
      ok: true,
      sessionToken: "diana_sess_0123456789abcdef0123456789abcdef",
      expiresAt: "2027-03-25T09:00:00.000Z",
      user: {
        ownerId: "bb40476c-bc13-46b4-8196-346b95803696",
        googleSub: "10293847561029384756",
        email: "user@example.com",
        name: "Diana User",
        boundAt: "2026-12-25T09:00:00.000Z",
      },
      adoptedExistingOwner: true,
    });
    assert.equal(res.success, true);
  });

  test("rejects malformed email and short idToken", () => {
    assert.equal(GoogleAuthExchangeRequestSchema.safeParse({ idToken: "short" }).success, false);
    assert.equal(
      AuthMeResponseSchema.safeParse({
        authenticated: true,
        user: {
          ownerId: "o-1",
          googleSub: "sub-1",
          email: "not-an-email",
          boundAt: "2026-12-25T09:00:00.000Z",
        },
      }).success,
      false,
    );
  });
});
