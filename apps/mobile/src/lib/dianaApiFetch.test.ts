import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  API_VERSION_UNSUPPORTED_CODE,
  API_VERSION_UNSUPPORTED_MESSAGE,
  DIANA_API_VERSION_HEADER,
  DIANA_REQUIRED_API_VERSION_HEADER,
} from "@diana/contracts";
import { ApiVersionUnsupportedError, dianaApiFetch, isApiVersionUnsupportedError } from "./dianaApiFetch";

describe("dianaApiFetch", () => {
  it("sends X-Diana-Required-Api-Version: 1 by default and preserves plain-object headers without mutating them", async () => {
    const callerHeaders: Record<string, string> = {
      Authorization: "Bearer tok-123",
      Accept: "application/json",
    };
    let capturedHeaders: HeadersInit | undefined;

    const res = await dianaApiFetch("https://api.example.test/api/items", {
      headers: callerHeaders,
      fetchImpl: async (_url, init) => {
        capturedHeaders = init?.headers;
        return Response.json({ ok: true });
      },
    });

    assert.equal(res.status, 200);
    assert.deepEqual(callerHeaders, {
      Authorization: "Bearer tok-123",
      Accept: "application/json",
    });
    assert.ok(capturedHeaders && !Array.isArray(capturedHeaders) && !(capturedHeaders instanceof Headers));
    assert.equal((capturedHeaders as Record<string, string>).Authorization, "Bearer tok-123");
    assert.equal((capturedHeaders as Record<string, string>).Accept, "application/json");
    assert.equal((capturedHeaders as Record<string, string>)[DIANA_REQUIRED_API_VERSION_HEADER], "1");
  });

  it("preserves Headers instances without mutating them", async () => {
    const callerHeaders = new Headers({ Authorization: "Bearer tok-456" });
    let capturedHeaders: HeadersInit | undefined;

    await dianaApiFetch("https://api.example.test/api/items", {
      headers: callerHeaders,
      requiredApiVersion: 2,
      fetchImpl: async (_url, init) => {
        capturedHeaders = init?.headers;
        return Response.json({ ok: true }, { headers: { [DIANA_API_VERSION_HEADER]: "2" } });
      },
    });

    assert.equal(callerHeaders.get(DIANA_REQUIRED_API_VERSION_HEADER), null);
    assert.ok(capturedHeaders instanceof Headers);
    assert.equal(capturedHeaders.get("authorization"), "Bearer tok-456");
    assert.equal(capturedHeaders.get(DIANA_REQUIRED_API_VERSION_HEADER), "2");
  });

  it("allows baseline v1 calls to succeed against older servers that omit X-Diana-Api-Version", async () => {
    const res = await dianaApiFetch("https://api.example.test/api/legacy", {
      fetchImpl: async () => Response.json({ legacy: true }),
    });

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { legacy: true });
  });

  it("throws ApiVersionUnsupportedError with server message on HTTP 426 JSON error", async () => {
    await assert.rejects(
      () =>
        dianaApiFetch("https://api.example.test/api/v2-feature", {
          requiredApiVersion: 2,
          fetchImpl: async () =>
            Response.json(
              {
                ok: false,
                code: API_VERSION_UNSUPPORTED_CODE,
                error: "Please update the Diana server to v2.",
              },
              {
                status: 426,
                headers: { [DIANA_API_VERSION_HEADER]: "1" },
              },
            ),
        }),
      (err: unknown) => {
        assert.ok(isApiVersionUnsupportedError(err));
        assert.ok(err instanceof ApiVersionUnsupportedError);
        assert.equal(err.code, API_VERSION_UNSUPPORTED_CODE);
        assert.equal(err.status, 426);
        assert.equal(err.requiredApiVersion, 2);
        assert.equal(err.serverApiVersion, 1);
        assert.equal(err.message, "Please update the Diana server to v2.");
        return true;
      },
    );
  });

  it("falls back to API_VERSION_UNSUPPORTED_MESSAGE on HTTP 426 with empty body", async () => {
    await assert.rejects(
      () =>
        dianaApiFetch("https://api.example.test/api/v2-feature", {
          requiredApiVersion: 2,
          fetchImpl: async () => new Response("", { status: 426 }),
        }),
      (err: unknown) => {
        assert.ok(isApiVersionUnsupportedError(err));
        assert.equal(err.status, 426);
        assert.equal(err.serverApiVersion, null);
        assert.equal(err.message, API_VERSION_UNSUPPORTED_MESSAGE);
        return true;
      },
    );
  });

  it("throws ApiVersionUnsupportedError when requiredApiVersion > 1 and an older server returns 404 HTML, 405, or 200 without X-Diana-Api-Version", async () => {
    const legacyResponses = [
      () =>
        new Response("<!DOCTYPE html><html><body>404 Not Found</body></html>", {
          status: 404,
          headers: { "content-type": "text/html" },
        }),
      () => new Response("Method Not Allowed", { status: 405 }),
      () => Response.json({ oldShape: true }, { status: 200 }),
      () => Response.json({ oldShape: true }, { status: 200, headers: { [DIANA_API_VERSION_HEADER]: "1" } }),
    ];

    for (const makeResponse of legacyResponses) {
      await assert.rejects(
        () =>
          dianaApiFetch("https://api.example.test/api/new-feature", {
            requiredApiVersion: 2,
            fetchImpl: async () => makeResponse(),
          }),
        (err: unknown) => {
          assert.ok(isApiVersionUnsupportedError(err));
          assert.equal(err.status, 426);
          assert.equal(err.requiredApiVersion, 2);
          assert.equal(err.message, API_VERSION_UNSUPPORTED_MESSAGE);
          return true;
        },
      );
    }
  });

  it("omits X-Diana-Required-Api-Version on web for baseline v1 calls to avoid CORS preflight failures against older servers, but sends it for v2+", async () => {
    let v1Headers: HeadersInit | undefined;
    let v2Headers: HeadersInit | undefined;

    await dianaApiFetch("https://api.example.test/api/foods/search?q=mleko", {
      isWeb: true,
      headers: { Accept: "application/json" },
      fetchImpl: async (_url, init) => {
        v1Headers = init?.headers;
        return Response.json({ items: [] });
      },
    });

    assert.deepEqual(v1Headers, { Accept: "application/json" });

    await dianaApiFetch("https://api.example.test/api/v2-feature", {
      isWeb: true,
      requiredApiVersion: 2,
      headers: { Accept: "application/json" },
      fetchImpl: async (_url, init) => {
        v2Headers = init?.headers;
        return Response.json({ ok: true }, { headers: { [DIANA_API_VERSION_HEADER]: "2" } });
      },
    });

    assert.equal((v2Headers as Record<string, string>)[DIANA_REQUIRED_API_VERSION_HEADER], "2");
  });

  it("succeeds when requiredApiVersion is 2 and server advertises X-Diana-Api-Version 2 or 3", async () => {
    for (const serverVersion of ["2", "3"]) {
      const res = await dianaApiFetch("https://api.example.test/api/new-feature", {
        requiredApiVersion: 2,
        fetchImpl: async () => Response.json({ ok: true }, { headers: { [DIANA_API_VERSION_HEADER]: serverVersion } }),
      });

      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true });
    }
  });
});
