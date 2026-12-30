import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  API_VERSION_UNSUPPORTED_MESSAGE,
  DIANA_API_VERSION_HEADER,
  DIANA_REQUIRED_API_VERSION_HEADER,
} from "@diana/contracts";
import { z } from "zod";
import { parseErrorDetail, requestAuthedJson, requestJson } from "./authedJsonClient";

describe("parseErrorDetail", () => {
  it("extracts JSON error and message fields", () => {
    assert.equal(parseErrorDetail(JSON.stringify({ error: "  Invalid token  " })), "Invalid token");
    assert.equal(parseErrorDetail(JSON.stringify({ message: "Rate limit exceeded" })), "Rate limit exceeded");
    assert.equal(
      parseErrorDetail(JSON.stringify({ error: "Primary error", message: "Fallback message" })),
      "Primary error",
    );
  });

  it("returns trimmed plain text truncated to 200 characters", () => {
    assert.equal(parseErrorDetail("  Something went wrong  ", "text/plain", 400), "Something went wrong");
    const longText = "a".repeat(250);
    assert.equal(parseErrorDetail(longText, "text/plain", 400)?.length, 200);
  });

  it("returns a clean message for HTML 404 responses instead of raw markup", () => {
    const html = "<!DOCTYPE html><html><head><title>404</title></head><body>Not Found</body></html>";
    assert.equal(
      parseErrorDetail(html, "text/html; charset=utf-8", 404),
      "Server endpoint not found (HTTP 404). Make sure the server is up to date.",
    );
    assert.equal(
      parseErrorDetail("<html><body>404</body></html>", null, 404),
      "Server endpoint not found (HTTP 404). Make sure the server is up to date.",
    );
  });

  it("returns a clean message for HTML 5xx gateway errors", () => {
    const html = "<!doctype html><html><body>502 Bad Gateway</body></html>";
    assert.equal(parseErrorDetail(html, "text/html", 502), "Server temporarily unavailable (HTTP 502).");
    assert.equal(parseErrorDetail(html, undefined, 503), "Server temporarily unavailable (HTTP 503).");
  });

  it("returns a clean fallback for other HTML status codes", () => {
    assert.equal(
      parseErrorDetail("<html><body>Forbidden</body></html>", "text/html", 403),
      "Server returned an unexpected HTML response (HTTP 403).",
    );
    assert.equal(
      parseErrorDetail("<!DOCTYPE html><html></html>", null),
      "Server returned an unexpected HTML response.",
    );
  });

  it("returns undefined for empty or whitespace-only non-HTML bodies", () => {
    assert.equal(parseErrorDetail(""), undefined);
    assert.equal(parseErrorDetail("   \n\t  ", "application/json", 500), undefined);
  });
});

class TestClientError extends Error {
  constructor(
    readonly kind: string,
    readonly status?: number,
    readonly detail?: string,
  ) {
    super(detail ?? kind);
  }
}

const TEST_ERRORS = {
  unauthenticated: () => new TestClientError("unauthenticated", 401),
  httpError: ({ status, detail }: { status: number; detail: string | undefined }) =>
    new TestClientError("http", status, detail),
  invalidJson: (status: number) => new TestClientError("invalidJson", status),
  invalidSchema: (status: number) => new TestClientError("invalidSchema", status),
};

describe("requestJson and requestAuthedJson", () => {
  it("omits Authorization header in requestJson when no bearerToken is supplied", async () => {
    let capturedAuth: string | null = "unset";
    let capturedUrl = "";

    const data = await requestJson(
      {
        apiUrl: "https://sync.example.test///",
        fetchImpl: async (url, init) => {
          capturedUrl = String(url);
          capturedAuth = new Headers(init?.headers).get("authorization");
          return Response.json({ ok: true });
        },
      },
      "/api/public",
      { method: "GET" },
      z.object({ ok: z.boolean() }),
      TEST_ERRORS,
    );

    assert.equal(capturedUrl, "https://sync.example.test/api/public");
    assert.equal(capturedAuth, null);
    assert.deepEqual(data, { ok: true });
  });

  it("enforces bearerToken in requestAuthedJson and forwards Authorization header", async () => {
    await assert.rejects(
      () =>
        requestAuthedJson(
          {
            apiUrl: "https://sync.example.test",
            bearerToken: "   ",
            fetchImpl: async () => Response.json({ ok: true }),
          },
          "/api/private",
          { method: "GET" },
          z.object({ ok: z.boolean() }),
          TEST_ERRORS,
        ),
      (err: unknown) => err instanceof TestClientError && err.kind === "unauthenticated",
    );

    let capturedAuth: string | null = null;
    await requestAuthedJson(
      {
        apiUrl: "https://sync.example.test",
        bearerToken: "  secret-tok  ",
        fetchImpl: async (_url, init) => {
          capturedAuth = new Headers(init?.headers).get("authorization");
          return Response.json({ ok: true });
        },
      },
      "/api/private",
      { method: "GET" },
      z.object({ ok: z.boolean() }),
      TEST_ERRORS,
    );
    assert.equal(capturedAuth, "Bearer secret-tok");
  });

  it("sends default X-Diana-Required-Api-Version: 1 and allows per-call override of options.requiredApiVersion", async () => {
    const capturedVersions: (string | null)[] = [];

    await requestJson(
      {
        apiUrl: "https://sync.example.test",
        fetchImpl: async (_url, init) => {
          capturedVersions.push(new Headers(init?.headers).get(DIANA_REQUIRED_API_VERSION_HEADER));
          return Response.json({ ok: true });
        },
      },
      "/api/default",
      { method: "GET" },
      z.object({ ok: z.boolean() }),
      TEST_ERRORS,
    );

    await requestAuthedJson(
      {
        apiUrl: "https://sync.example.test",
        bearerToken: "tok",
        requiredApiVersion: 2,
        fetchImpl: async (_url, init) => {
          capturedVersions.push(new Headers(init?.headers).get(DIANA_REQUIRED_API_VERSION_HEADER));
          return Response.json({ ok: true }, { headers: { [DIANA_API_VERSION_HEADER]: "3" } });
        },
      },
      "/api/override",
      { method: "GET", requiredApiVersion: 3 },
      z.object({ ok: z.boolean() }),
      TEST_ERRORS,
    );

    assert.deepEqual(capturedVersions, ["1", "3"]);
  });

  it("translates un-updated server responses for requiredApiVersion > 1 into clean 426 httpError instead of HTML or invalidSchema", async () => {
    await assert.rejects(
      () =>
        requestAuthedJson(
          {
            apiUrl: "https://sync.example.test",
            bearerToken: "tok",
            requiredApiVersion: 2,
            fetchImpl: async () =>
              new Response("<!DOCTYPE html><html><body>404</body></html>", {
                status: 404,
                headers: { "content-type": "text/html" },
              }),
          },
          "/api/v2-only",
          { method: "GET" },
          z.object({ ok: z.boolean() }),
          TEST_ERRORS,
        ),
      (err: unknown) =>
        err instanceof TestClientError &&
        err.kind === "http" &&
        err.status === 426 &&
        err.detail === API_VERSION_UNSUPPORTED_MESSAGE,
    );

    await assert.rejects(
      () =>
        requestJson(
          {
            apiUrl: "https://sync.example.test",
            fetchImpl: async () => Response.json({ legacyPayload: true }, { status: 200 }),
          },
          "/api/v2-shape",
          { method: "GET", requiredApiVersion: 2 },
          z.object({ newRequiredField: z.string() }),
          TEST_ERRORS,
        ),
      (err: unknown) =>
        err instanceof TestClientError &&
        err.kind === "http" &&
        err.status === 426 &&
        err.detail === API_VERSION_UNSUPPORTED_MESSAGE,
    );
  });

  it("succeeds for requiredApiVersion > 1 when server advertises a compatible X-Diana-Api-Version", async () => {
    const data = await requestAuthedJson(
      {
        apiUrl: "https://sync.example.test",
        bearerToken: "tok",
        requiredApiVersion: 2,
        fetchImpl: async () => Response.json({ ok: true }, { headers: { [DIANA_API_VERSION_HEADER]: "2" } }),
      },
      "/api/v2-ready",
      { method: "GET" },
      z.object({ ok: z.boolean() }),
      TEST_ERRORS,
    );

    assert.deepEqual(data, { ok: true });
  });
});
