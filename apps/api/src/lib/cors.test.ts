import { afterEach, describe, expect, it } from "vitest";
import { DIANA_API_VERSION, DIANA_API_VERSION_HEADER, DIANA_REQUIRED_API_VERSION_HEADER } from "@diana/contracts";
import { corsHeadersForRequest, jsonWithCors, optionsCors } from "./cors";

describe("cors", () => {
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

  it("includes traceparent and API version headers for wildcard CORS preflight and responses", () => {
    delete process.env.DIANA_ALLOWED_ORIGINS;
    delete process.env.DIANA_REQUIRE_AUTH;

    const req = new Request("http://localhost:8000/api/diagnostics/telemetry", { method: "OPTIONS" });
    const res = optionsCors(req);
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("traceparent");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain(DIANA_REQUIRED_API_VERSION_HEADER);
    expect(res.headers.get("Access-Control-Expose-Headers")).toContain(DIANA_API_VERSION_HEADER);
    expect(res.headers.get(DIANA_API_VERSION_HEADER)).toBe(String(DIANA_API_VERSION));

    const jsonRes = jsonWithCors({ ok: true }, 200, req);
    expect(jsonRes.headers.get(DIANA_API_VERSION_HEADER)).toBe(String(DIANA_API_VERSION));
  });

  it("includes traceparent and API version headers for strict-origin CORS preflight and responses", () => {
    process.env.DIANA_ALLOWED_ORIGINS = "https://app.diana.local";

    const req = new Request("http://localhost:8000/api/diagnostics/telemetry", {
      method: "OPTIONS",
      headers: { Origin: "https://app.diana.local" },
    });
    const res = optionsCors(req);
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://app.diana.local");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("traceparent");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain(DIANA_REQUIRED_API_VERSION_HEADER);
    expect(res.headers.get("Access-Control-Expose-Headers")).toContain(DIANA_API_VERSION_HEADER);
    expect(res.headers.get(DIANA_API_VERSION_HEADER)).toBe(String(DIANA_API_VERSION));

    const headers = corsHeadersForRequest(req);
    expect(headers[DIANA_API_VERSION_HEADER]).toBe(String(DIANA_API_VERSION));
  });
});
