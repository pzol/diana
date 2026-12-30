import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  API_VERSION_UNSUPPORTED_CODE,
  API_VERSION_UNSUPPORTED_MESSAGE,
  DIANA_API_VERSION_HEADER,
  DIANA_REQUIRED_API_VERSION_HEADER,
  PUSH_TOKENS_REQUIRED_API_VERSION,
} from "@diana/contracts";
import { PushNotificationsClientError, registerPushToken, unregisterPushToken } from "./pushNotificationsClient";

const SAMPLE_TOKEN = "a".repeat(64);

function apiV2Json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { [DIANA_API_VERSION_HEADER]: String(PUSH_TOKENS_REQUIRED_API_VERSION) },
  });
}

describe("pushNotificationsClient", () => {
  it("registers a push token via POST /api/push/tokens with bearer auth and required API version header", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedAuth: string | null = null;
    let capturedRequiredVersion: string | null = null;
    let capturedBody: unknown = null;

    const res = await registerPushToken(
      {
        apiUrl: "https://sync.example.test///",
        bearerToken: "tok-push-1",
        fetchImpl: async (url, init) => {
          capturedUrl = String(url);
          capturedMethod = init?.method ?? "";
          const headers = new Headers(init?.headers);
          capturedAuth = headers.get("authorization");
          capturedRequiredVersion = headers.get(DIANA_REQUIRED_API_VERSION_HEADER);
          capturedBody = init?.body ? JSON.parse(String(init.body)) : null;
          return apiV2Json({ ok: true });
        },
      },
      {
        platform: "ios",
        token: SAMPLE_TOKEN,
        apnsEnvironment: "sandbox",
        appVersion: "1.0.0",
      },
    );

    assert.equal(capturedUrl, "https://sync.example.test/api/push/tokens");
    assert.equal(capturedMethod, "POST");
    assert.equal(capturedAuth, "Bearer tok-push-1");
    assert.equal(capturedRequiredVersion, String(PUSH_TOKENS_REQUIRED_API_VERSION));
    assert.deepEqual(capturedBody, {
      platform: "ios",
      token: SAMPLE_TOKEN,
      apnsEnvironment: "sandbox",
      appVersion: "1.0.0",
    });
    assert.deepEqual(res, { ok: true });
  });

  it("unregisters a push token via DELETE /api/push/tokens with bearer auth and required API version header", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedAuth: string | null = null;
    let capturedRequiredVersion: string | null = null;
    let capturedBody: unknown = null;

    const res = await unregisterPushToken(
      {
        apiUrl: "https://sync.example.test/",
        bearerToken: "tok-push-2",
        fetchImpl: async (url, init) => {
          capturedUrl = String(url);
          capturedMethod = init?.method ?? "";
          const headers = new Headers(init?.headers);
          capturedAuth = headers.get("authorization");
          capturedRequiredVersion = headers.get(DIANA_REQUIRED_API_VERSION_HEADER);
          capturedBody = init?.body ? JSON.parse(String(init.body)) : null;
          return apiV2Json({ ok: true });
        },
      },
      { token: SAMPLE_TOKEN },
    );

    assert.equal(capturedUrl, "https://sync.example.test/api/push/tokens");
    assert.equal(capturedMethod, "DELETE");
    assert.equal(capturedAuth, "Bearer tok-push-2");
    assert.equal(capturedRequiredVersion, String(PUSH_TOKENS_REQUIRED_API_VERSION));
    assert.deepEqual(capturedBody, { token: SAMPLE_TOKEN });
    assert.deepEqual(res, { ok: true });
  });

  it("throws 401 PushNotificationsClientError when bearerToken is blank without calling fetch", async () => {
    let called = false;
    await assert.rejects(
      () =>
        registerPushToken(
          {
            apiUrl: "https://sync.example.test",
            bearerToken: "   ",
            fetchImpl: async () => {
              called = true;
              return apiV2Json({ ok: true });
            },
          },
          { platform: "android", token: SAMPLE_TOKEN },
        ),
      (err: unknown) => err instanceof PushNotificationsClientError && err.status === 401,
    );
    assert.equal(called, false);
  });

  it("surfaces server 401 auth errors", async () => {
    await assert.rejects(
      () =>
        unregisterPushToken(
          {
            apiUrl: "https://sync.example.test",
            bearerToken: "expired-token",
            fetchImpl: async () => apiV2Json({ error: "Unauthorized" }, 401),
          },
          { token: SAMPLE_TOKEN },
        ),
      (err: unknown) =>
        err instanceof PushNotificationsClientError && err.status === 401 && err.detail === "Unauthorized",
    );
  });

  it("surfaces server 400 validation errors", async () => {
    await assert.rejects(
      () =>
        registerPushToken(
          {
            apiUrl: "https://sync.example.test",
            bearerToken: "tok-push-1",
            fetchImpl: async () => apiV2Json({ error: "Invalid push token payload" }, 400),
          },
          { platform: "android", token: SAMPLE_TOKEN },
        ),
      (err: unknown) =>
        err instanceof PushNotificationsClientError &&
        err.status === 400 &&
        err.detail === "Invalid push token payload",
    );
  });

  it("maps HTTP 426 from an older server to a clean 426 PushNotificationsClientError", async () => {
    await assert.rejects(
      () =>
        registerPushToken(
          {
            apiUrl: "https://sync.example.test",
            bearerToken: "tok-push-1",
            fetchImpl: async () =>
              Response.json(
                {
                  ok: false,
                  code: API_VERSION_UNSUPPORTED_CODE,
                  error: API_VERSION_UNSUPPORTED_MESSAGE,
                },
                {
                  status: 426,
                  headers: { [DIANA_API_VERSION_HEADER]: "1" },
                },
              ),
          },
          { platform: "ios", token: SAMPLE_TOKEN },
        ),
      (err: unknown) =>
        err instanceof PushNotificationsClientError &&
        err.status === 426 &&
        err.detail === API_VERSION_UNSUPPORTED_MESSAGE,
    );
  });

  it("maps a missing X-Diana-Api-Version header from an un-updated server to a 426 PushNotificationsClientError", async () => {
    await assert.rejects(
      () =>
        registerPushToken(
          {
            apiUrl: "https://sync.example.test",
            bearerToken: "tok-push-1",
            fetchImpl: async () => Response.json({ ok: true }),
          },
          { platform: "android", token: SAMPLE_TOKEN },
        ),
      (err: unknown) =>
        err instanceof PushNotificationsClientError &&
        err.status === 426 &&
        err.detail === API_VERSION_UNSUPPORTED_MESSAGE,
    );
  });

  it("handles 404 HTML from an older server without leaking raw HTML", async () => {
    // Without X-Diana-Api-Version header -> detected as unsupported API version (426)
    await assert.rejects(
      () =>
        registerPushToken(
          {
            apiUrl: "https://sync.example.test",
            bearerToken: "tok-push-1",
            fetchImpl: async () =>
              new Response("<!DOCTYPE html><html><body>404 Not Found</body></html>", {
                status: 404,
                headers: { "content-type": "text/html" },
              }),
          },
          { platform: "android", token: SAMPLE_TOKEN },
        ),
      (err: unknown) =>
        err instanceof PushNotificationsClientError &&
        err.status === 426 &&
        err.detail === API_VERSION_UNSUPPORTED_MESSAGE &&
        !err.message.includes("<html"),
    );

    // With X-Diana-Api-Version header -> friendly 404 message without raw HTML
    await assert.rejects(
      () =>
        unregisterPushToken(
          {
            apiUrl: "https://sync.example.test",
            bearerToken: "tok-push-1",
            fetchImpl: async () =>
              new Response("<!DOCTYPE html><html><body>404 Not Found</body></html>", {
                status: 404,
                headers: {
                  "content-type": "text/html",
                  [DIANA_API_VERSION_HEADER]: String(PUSH_TOKENS_REQUIRED_API_VERSION),
                },
              }),
          },
          { token: SAMPLE_TOKEN },
        ),
      (err: unknown) =>
        err instanceof PushNotificationsClientError &&
        err.status === 404 &&
        err.detail === "Server endpoint not found (HTTP 404). Make sure the server is up to date." &&
        !err.message.includes("<html"),
    );
  });

  it("rejects invalid JSON and invalid response envelopes", async () => {
    await assert.rejects(
      () =>
        registerPushToken(
          {
            apiUrl: "https://sync.example.test",
            bearerToken: "tok-push-1",
            fetchImpl: async () =>
              new Response("not-json", {
                status: 200,
                headers: { [DIANA_API_VERSION_HEADER]: String(PUSH_TOKENS_REQUIRED_API_VERSION) },
              }),
          },
          { platform: "android", token: SAMPLE_TOKEN },
        ),
      (err: unknown) => err instanceof PushNotificationsClientError && err.status === 200,
    );

    await assert.rejects(
      () =>
        unregisterPushToken(
          {
            apiUrl: "https://sync.example.test",
            bearerToken: "tok-push-1",
            fetchImpl: async () => apiV2Json({ ok: false }),
          },
          { token: SAMPLE_TOKEN },
        ),
      (err: unknown) => err instanceof PushNotificationsClientError && err.status === 200,
    );
  });
});
