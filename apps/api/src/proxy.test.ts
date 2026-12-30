import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  API_VERSION_UNSUPPORTED_CODE,
  API_VERSION_UNSUPPORTED_MESSAGE,
  DIANA_API_VERSION,
  DIANA_API_VERSION_HEADER,
  DIANA_REQUIRED_API_VERSION_HEADER,
} from "@diana/contracts";
import { config, proxy } from "./proxy";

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

  it("matches /diagnostics and /api routes", () => {
    expect(config.matcher).toEqual(["/diagnostics", "/diagnostics/:path*", "/api/:path*"]);
  });

  it("returns HTTP 403 with no-store for public external requests to /diagnostics", () => {
    const req = new NextRequest("http://diana.example.com/diagnostics", {
      headers: { "x-forwarded-for": "203.0.113.55" },
    });
    const res = proxy(req);
    expect(res.status).toBe(403);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns HTTP 403 for public external requests to /diagnostics/subpath", () => {
    const req = new NextRequest("http://diana.example.com/diagnostics/telemetry", {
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

  it("returns HTTP 403 for encoded or unrecognised non-/api paths from public external requests", () => {
    const req = new NextRequest("http://diana.example.com/%64iagnostics", {
      headers: { "x-forwarded-for": "203.0.113.55" },
    });
    const res = proxy(req);
    expect(res.status).toBe(403);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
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

describe("proxy /api version negotiation", () => {
  const originalAllowed = process.env.DIANA_ALLOWED_ORIGINS;
  const originalRequireAuth = process.env.DIANA_REQUIRE_AUTH;

  afterEach(() => {
    if (originalAllowed === undefined) {
      delete process.env.DIANA_ALLOWED_ORIGINS;
    } else {
      process.env.DIANA_ALLOWED_ORIGINS = originalAllowed;
    }
    if (originalRequireAuth === undefined) {
      delete process.env.DIANA_REQUIRE_AUTH;
    } else {
      process.env.DIANA_REQUIRE_AUTH = originalRequireAuth;
    }
  });

  it("passes through legacy /api requests with no version header and attaches X-Diana-Api-Version", () => {
    const req = new NextRequest("http://diana.example.com/api/sync/pull");
    const res = proxy(req);
    expect(res.status).toBe(200);
    expect(res.headers.get(DIANA_API_VERSION_HEADER)).toBe(String(DIANA_API_VERSION));
  });

  it("passes through /api requests when X-Diana-Required-Api-Version <= DIANA_API_VERSION", () => {
    const req = new NextRequest("http://diana.example.com/api/foods/search?q=mleko", {
      headers: { [DIANA_REQUIRED_API_VERSION_HEADER]: String(DIANA_API_VERSION) },
    });
    const res = proxy(req);
    expect(res.status).toBe(200);
    expect(res.headers.get(DIANA_API_VERSION_HEADER)).toBe(String(DIANA_API_VERSION));
  });

  it("answers OPTIONS preflight with optionsCors when requesting X-Diana-Required-Api-Version so missing v2+ routes reach 426", () => {
    delete process.env.DIANA_ALLOWED_ORIGINS;
    delete process.env.DIANA_REQUIRE_AUTH;

    const req = new NextRequest("http://diana.example.com/api/unimplemented-v2-route", {
      method: "OPTIONS",
      headers: {
        Origin: "https://pzol.github.io",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type, x-diana-required-api-version",
      },
    });
    const res = proxy(req);
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain(DIANA_REQUIRED_API_VERSION_HEADER);
    expect(res.headers.get(DIANA_API_VERSION_HEADER)).toBe(String(DIANA_API_VERSION));
  });

  it("passes through OPTIONS preflight requests untouched when not requesting X-Diana-Required-Api-Version", () => {
    const req = new NextRequest("http://diana.example.com/api/mcp", {
      method: "OPTIONS",
      headers: {
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization, content-type",
      },
    });
    const res = proxy(req);
    expect(res.status).toBe(200);
  });

  it("passes through malformed or non-numeric X-Diana-Required-Api-Version headers without failing", () => {
    for (const malformed of ["", "abc", "0", "-2", "1.5", "v2"]) {
      const req = new NextRequest("http://diana.example.com/api/health", {
        headers: { [DIANA_REQUIRED_API_VERSION_HEADER]: malformed },
      });
      const res = proxy(req);
      expect(res.status).toBe(200);
      expect(res.headers.get(DIANA_API_VERSION_HEADER)).toBe(String(DIANA_API_VERSION));
    }
  });

  it("returns 426 with structured JSON, CORS headers, and no-store when requiredApiVersion > DIANA_API_VERSION", async () => {
    delete process.env.DIANA_ALLOWED_ORIGINS;
    delete process.env.DIANA_REQUIRE_AUTH;

    const requiredVersion = DIANA_API_VERSION + 1;
    const req = new NextRequest("http://diana.example.com/api/new-feature", {
      headers: { [DIANA_REQUIRED_API_VERSION_HEADER]: String(requiredVersion) },
    });
    const res = proxy(req);
    expect(res.status).toBe(426);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Expose-Headers")).toContain(DIANA_API_VERSION_HEADER);
    expect(res.headers.get(DIANA_API_VERSION_HEADER)).toBe(String(DIANA_API_VERSION));

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      ok: false,
      code: API_VERSION_UNSUPPORTED_CODE,
      error: API_VERSION_UNSUPPORTED_MESSAGE,
      apiVersion: DIANA_API_VERSION,
      requiredApiVersion: requiredVersion,
    });
  });

  it("applies strict-origin CORS headers on 426 responses when DIANA_ALLOWED_ORIGINS is configured", () => {
    process.env.DIANA_ALLOWED_ORIGINS = "https://app.diana.local";

    const req = new NextRequest("http://diana.example.com/api/new-feature", {
      headers: {
        Origin: "https://app.diana.local",
        [DIANA_REQUIRED_API_VERSION_HEADER]: String(DIANA_API_VERSION + 2),
      },
    });
    const res = proxy(req);
    expect(res.status).toBe(426);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://app.diana.local");
    expect(res.headers.get("Vary")).toBe("Origin");
    expect(res.headers.get(DIANA_API_VERSION_HEADER)).toBe(String(DIANA_API_VERSION));
  });
});
