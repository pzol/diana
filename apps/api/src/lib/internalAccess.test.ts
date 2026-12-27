import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isInternalHeaders, isInternalOrAuthorizedRequest, isPrivateOrInternalIp } from "./internalAccess";

describe("internalAccess", () => {
  const originalSyncToken = process.env.DIANA_SYNC_TOKEN;
  const originalTrustCf = process.env.DIANA_TRUST_CF_HEADER;

  beforeEach(() => {
    delete process.env.DIANA_SYNC_TOKEN;
    delete process.env.DIANA_TRUST_CF_HEADER;
  });

  afterEach(() => {
    if (originalSyncToken === undefined) {
      delete process.env.DIANA_SYNC_TOKEN;
    } else {
      process.env.DIANA_SYNC_TOKEN = originalSyncToken;
    }
    if (originalTrustCf === undefined) {
      delete process.env.DIANA_TRUST_CF_HEADER;
    } else {
      process.env.DIANA_TRUST_CF_HEADER = originalTrustCf;
    }
  });

  it("classifies private, loopback, Tailscale CGNAT, and public IPs accurately", () => {
    expect(isPrivateOrInternalIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrInternalIp("::1")).toBe(true);
    expect(isPrivateOrInternalIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateOrInternalIp("100.64.0.1")).toBe(true);
    expect(isPrivateOrInternalIp("100.127.255.254")).toBe(true);
    expect(isPrivateOrInternalIp("10.0.0.5")).toBe(true);
    expect(isPrivateOrInternalIp("172.16.0.1")).toBe(true);
    expect(isPrivateOrInternalIp("172.31.255.1")).toBe(true);
    expect(isPrivateOrInternalIp("192.168.1.10")).toBe(true);
    expect(isPrivateOrInternalIp("fd7a:115c:a1e0::1")).toBe(true);
    expect(isPrivateOrInternalIp("fe80::1%en0")).toBe(true);

    expect(isPrivateOrInternalIp("local")).toBe(false);
    expect(isPrivateOrInternalIp("100.63.255.255")).toBe(false);
    expect(isPrivateOrInternalIp("100.128.0.1")).toBe(false);
    expect(isPrivateOrInternalIp("172.32.0.1")).toBe(false);
    expect(isPrivateOrInternalIp("203.0.113.10")).toBe(false);
    expect(isPrivateOrInternalIp("8.8.8.8")).toBe(false);
    expect(isPrivateOrInternalIp("2606:4700:4700::1111")).toBe(false);
  });

  it("denies Tailscale Funnel requests with internal CGNAT IP unless authorized by DIANA_SYNC_TOKEN", () => {
    process.env.DIANA_SYNC_TOKEN = "secret-sync-token";

    const funnelHeaders = new Headers({
      "tailscale-funnel-request": "?1",
      "x-forwarded-for": "100.64.10.20",
    });
    expect(isInternalHeaders(funnelHeaders)).toBe(false);

    const authorizedFunnel = new Headers({
      "tailscale-funnel-request": "?1",
      "x-forwarded-for": "100.64.10.20",
      authorization: "Bearer secret-sync-token",
    });
    expect(isInternalHeaders(authorizedFunnel)).toBe(true);
  });

  it("never trusts CF-Connecting-IP even when DIANA_TRUST_CF_HEADER is enabled", () => {
    process.env.DIANA_TRUST_CF_HEADER = "true";

    const reqWithPublicXff = new Request("http://localhost:8000/api/diagnostics/summary", {
      headers: {
        "cf-connecting-ip": "127.0.0.1",
        "x-forwarded-for": "127.0.0.1, 203.0.113.5",
      },
    });
    expect(isInternalOrAuthorizedRequest(reqWithPublicXff)).toBe(false);

    const reqWithOnlyCfAndPublicHost = new Request("http://diana.example.com/api/diagnostics/summary", {
      headers: {
        "cf-connecting-ip": "127.0.0.1",
        host: "diana.example.com",
      },
    });
    expect(isInternalOrAuthorizedRequest(reqWithOnlyCfAndPublicHost)).toBe(false);
  });

  it("checks rightmost X-Forwarded-For and X-Real-IP, failing closed on public or malformed values", () => {
    expect(isInternalHeaders(new Headers({ "x-forwarded-for": "203.0.113.1, 100.93.140.117" }))).toBe(true);
    expect(isInternalHeaders(new Headers({ "x-forwarded-for": "127.0.0.1, 203.0.113.1" }))).toBe(false);
    expect(isInternalHeaders(new Headers({ "x-forwarded-for": "   " }))).toBe(false);
    expect(isInternalHeaders(new Headers({ "x-real-ip": "127.0.0.1" }))).toBe(true);
    expect(isInternalHeaders(new Headers({ "x-real-ip": "8.8.8.8" }))).toBe(false);
  });

  it("falls back to Host header only when no proxy IP headers are present and fails closed on public/missing hosts", () => {
    expect(isInternalHeaders(new Headers({ host: "localhost:8000" }))).toBe(true);
    expect(isInternalHeaders(new Headers({ host: "127.0.0.1:8000" }))).toBe(true);
    expect(isInternalHeaders(new Headers({ host: "[::1]:8000" }))).toBe(true);
    expect(isInternalHeaders(new Headers({ host: "100.93.140.117:8000" }))).toBe(true);
    expect(isInternalHeaders(new Headers({ host: "mini2.tail1234.ts.net" }))).toBe(true);

    expect(
      isInternalHeaders(
        new Headers({
          host: "mini2.tail1234.ts.net",
          "tailscale-funnel-request": "?1",
        }),
      ),
    ).toBe(false);
    expect(isInternalHeaders(new Headers({ host: "diana.example.com" }))).toBe(false);
    expect(isInternalHeaders(new Headers())).toBe(false);
  });
});
