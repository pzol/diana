import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiCreditRequestCreateResponseSchema } from "@diana/contracts";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { OPTIONS as requestOptions, POST as requestPost } from "./route";

async function createSessionToken(sub = "sub-credits-req", ownerId = "owner-credits-req"): Promise<string> {
  const { client } = getDefaultSyncDb();
  const res = await bindGoogleAccountAndCreateSession(
    client,
    { sub, email: `${sub}@example.com`, name: "Credits Req Tester" },
    { currentOwnerId: ownerId, deviceId: "test-device" },
  );
  return res.sessionToken;
}

describe("POST /api/ai/credits/request", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;
  const originalWebhookUrl = process.env.DIANA_CREDIT_REQUEST_WEBHOOK_URL;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    delete process.env.DIANA_CREDIT_REQUEST_WEBHOOK_URL;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    closeSyncDbForTests();
    resetRateLimiterForTests();
    if (originalDbUrl === undefined) delete process.env.DIANA_SYNC_DB_URL;
    else process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    if (originalWebhookUrl === undefined) delete process.env.DIANA_CREDIT_REQUEST_WEBHOOK_URL;
    else process.env.DIANA_CREDIT_REQUEST_WEBHOOK_URL = originalWebhookUrl;
  });

  it("handles OPTIONS CORS preflight", () => {
    const res = requestOptions(new Request("http://localhost:8000/api/ai/credits/request", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
  });

  it("returns 401 when unauthenticated or bearer token is invalid", async () => {
    const missingAuth = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestedAmount: 100 }),
      }),
    );
    expect(missingAuth.status).toBe(401);

    const invalidAuth = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer invalid-token",
        },
        body: JSON.stringify({ requestedAmount: 100 }),
      }),
    );
    expect(invalidAuth.status).toBe(401);
  });

  it("returns 400 on invalid JSON, unsupported amount, or overly long note, and 413 on oversized body", async () => {
    const token = await createSessionToken("sub-invalid", "owner-invalid");

    const badJson = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: "{bad-json",
      }),
    );
    expect(badJson.status).toBe(400);

    const badAmount = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ requestedAmount: 75 }),
      }),
    );
    expect(badAmount.status).toBe(400);

    const longNote = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ requestedAmount: 100, note: "a".repeat(241) }),
      }),
    );
    expect(longNote.status).toBe(400);

    const hugeBody = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ requestedAmount: 100, note: "x".repeat(5000) }),
      }),
    );
    expect(hugeBody.status).toBe(413);
  });

  it("creates a pending request with 201 and returns 200 alreadyPending on duplicate request", async () => {
    const token = await createSessionToken("sub-create", "owner-create");

    const first = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ requestedAmount: 100, note: "  logging lunches daily  " }),
      }),
    );
    expect(first.status).toBe(201);
    expect(first.headers.get("Cache-Control")).toBe("no-store");

    const firstBody = AiCreditRequestCreateResponseSchema.parse(await first.json());
    expect(firstBody.ok).toBe(true);
    expect(firstBody.alreadyPending).toBe(false);
    expect(firstBody.request.requestedAmount).toBe(100);
    expect(firstBody.request.note).toBe("logging lunches daily");

    const duplicate = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ requestedAmount: 200, note: "second try" }),
      }),
    );
    expect(duplicate.status).toBe(200);
    const dupBody = AiCreditRequestCreateResponseSchema.parse(await duplicate.json());
    expect(dupBody).toEqual({
      ok: true,
      alreadyPending: true,
      request: firstBody.request,
    });
  });

  it("enforces the ai-credits-request rate limit", async () => {
    const token = await createSessionToken("sub-rl", "owner-rl");
    const ip = "198.51.100.42";

    for (let i = 0; i < 10; i++) {
      const res = await requestPost(
        new Request("http://localhost:8000/api/ai/credits/request", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "x-forwarded-for": ip,
          },
          body: JSON.stringify({ requestedAmount: 50 }),
        }),
      );
      expect(res.status === 201 || res.status === 200).toBe(true);
    }

    const limited = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "x-forwarded-for": ip,
        },
        body: JSON.stringify({ requestedAmount: 50 }),
      }),
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBeTruthy();
  });

  it("fires best-effort webhook only on new creation and tolerates webhook failures", async () => {
    process.env.DIANA_CREDIT_REQUEST_WEBHOOK_URL = "https://hooks.example.test/credits";
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error("network down"));
    globalThis.fetch = fetchMock;

    const token = await createSessionToken("sub-hook", "owner-hook");

    const created = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ requestedAmount: 200, note: "need more" }),
      }),
    );
    expect(created.status).toBe(201);
    const createdBody = AiCreditRequestCreateResponseSchema.parse(await created.json());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] ?? [];
    expect(calledUrl).toBe("https://hooks.example.test/credits");
    expect(calledInit?.method).toBe("POST");
    const sentPayload = JSON.parse(String(calledInit?.body)) as Record<string, unknown>;
    expect(sentPayload).toEqual({
      event: "ai_credit_request",
      requestId: createdBody.request.id,
      ownerId: "owner-hook",
      requestedAmount: 200,
      note: "need more",
      createdAt: createdBody.request.createdAt,
    });

    // Duplicate pending request must NOT fire the webhook again.
    const dup = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ requestedAmount: 50 }),
      }),
    );
    expect(dup.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ignores non-http(s) webhook URLs", async () => {
    process.env.DIANA_CREDIT_REQUEST_WEBHOOK_URL = "file:///etc/passwd";
    const fetchMock = vi.fn<typeof fetch>();
    globalThis.fetch = fetchMock;

    const token = await createSessionToken("sub-hook-invalid", "owner-hook-invalid");
    const created = await requestPost(
      new Request("http://localhost:8000/api/ai/credits/request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ requestedAmount: 50 }),
      }),
    );
    expect(created.status).toBe(201);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
