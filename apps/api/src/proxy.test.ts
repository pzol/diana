import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";

describe("proxy /diagnostics access control", () => {
  const originalSyncToken = process.env.DIANA_SYNC_TOKEN;

  beforeEach(() => {
    delete process.env.DIANA_SYNC_TOKEN;
  });

  afterEach(() => {
    if (originalSyncToken === undefined) {
      delete process.env.DIANA_SYNC_TOKEN;
    } else {
      process.env.DIANA_SYNC_TOKEN = originalSyncToken;
    }
  });

  it("returns HTTP 403 with no-store for public external requests to /diagnostics", () => {
    const req = new NextRequest("http://diana.example.com/diagnostics", {
      headers: { "x-forwarded-for": "203.0.113.55" },
    });
    const res = proxy(req);
    expect(res.status).toBe(403);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns HTTP 403 for Tailscale Funnel requests even with a CGNAT forwarded IP", () => {
    const req = new NextRequest("http://mini2.tail1234.ts.net/diagnostics", {
      headers: {
        "tailscale-funnel-request": "?1",
        "x-forwarded-for": "100.64.0.10",
      },
    });
    const res = proxy(req);
    expect(res.status).toBe(403);
  });

  it("allows internal Tailscale requests and requests authorized by DIANA_SYNC_TOKEN", () => {
    process.env.DIANA_SYNC_TOKEN = "secret-token";

    const internalReq = new NextRequest("http://100.93.140.117:8000/diagnostics", {
      headers: { "x-forwarded-for": "100.88.12.34" },
    });
    expect(proxy(internalReq).status).toBe(200);

    const tokenReq = new NextRequest("http://diana.example.com/diagnostics", {
      headers: {
        "x-forwarded-for": "203.0.113.55",
        authorization: "Bearer secret-token",
      },
    });
    expect(proxy(tokenReq).status).toBe(200);
  });
});
