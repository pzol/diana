import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkRateLimit, extractClientIp, rateLimitedResponse, resetRateLimiterForTests } from "./rateLimit";

describe("rateLimit", () => {
  beforeEach(() => {
    resetRateLimiterForTests();
    delete process.env.DIANA_DISABLE_RATE_LIMIT;
  });

  afterEach(() => {
    resetRateLimiterForTests();
    delete process.env.DIANA_DISABLE_RATE_LIMIT;
  });

  it("extracts rightmost proxy-appended IP from x-forwarded-for and ignores spoofed cf-connecting-ip by default", () => {
    const req1 = new Request("http://localhost:8000/api/health", {
      headers: {
        "cf-connecting-ip": "9.9.9.9",
        "x-forwarded-for": "1.2.3.4, 203.0.113.5",
        "x-real-ip": "198.51.100.9",
      },
    });
    expect(extractClientIp(req1)).toBe("203.0.113.5");

    const req2 = new Request("http://localhost:8000/api/health", {
      headers: { "x-real-ip": "198.51.100.9" },
    });
    expect(extractClientIp(req2)).toBe("198.51.100.9");
  });

  it("enforces per-IP window limits and resets after window expires", () => {
    const t0 = 1_700_000_000_000;
    const req = new Request("http://localhost:8000/api/auth/google", {
      headers: { "x-forwarded-for": "198.51.100.1" },
    });
    const rule = { maxRequests: 2, windowMs: 10_000 };

    expect(checkRateLimit(req, "auth", { rule, nowMs: t0 })).toEqual({ allowed: true });
    expect(checkRateLimit(req, "auth", { rule, nowMs: t0 + 1000 })).toEqual({ allowed: true });

    const blocked = checkRateLimit(req, "auth", { rule, nowMs: t0 + 2000 });
    expect(blocked).toEqual({ allowed: false, retryAfterSec: 8 });

    const res = rateLimitedResponse(8, req);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("8");

    // Different IP is unaffected
    const otherReq = new Request("http://localhost:8000/api/auth/google", {
      headers: { "x-forwarded-for": "198.51.100.2" },
    });
    expect(checkRateLimit(otherReq, "auth", { rule, nowMs: t0 + 2000 })).toEqual({ allowed: true });

    // Window expiry allows requests again
    expect(checkRateLimit(req, "auth", { rule, nowMs: t0 + 10_000 })).toEqual({ allowed: true });
  });
});
