import { afterEach, describe, expect, it } from "vitest";
import { optionsCors } from "./cors";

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

  it("includes traceparent in Access-Control-Allow-Headers for wildcard CORS preflight", () => {
    delete process.env.DIANA_ALLOWED_ORIGINS;
    delete process.env.DIANA_REQUIRE_AUTH;

    const res = optionsCors(new Request("http://localhost:8000/api/diagnostics/telemetry", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("traceparent");
  });

  it("includes traceparent in Access-Control-Allow-Headers for strict-origin CORS preflight", () => {
    process.env.DIANA_ALLOWED_ORIGINS = "https://app.diana.local";

    const res = optionsCors(
      new Request("http://localhost:8000/api/diagnostics/telemetry", {
        method: "OPTIONS",
        headers: { Origin: "https://app.diana.local" },
      }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://app.diana.local");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("traceparent");
  });
});
