import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAiCreditRequest, getOrCreateAiCredits } from "@/lib/aiCreditsDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { POST } from "./route";

describe("POST /api/diagnostics/ai-credit-requests", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;
  const originalSyncToken = process.env.DIANA_SYNC_TOKEN;
  const originalInitialCredits = process.env.DIANA_AI_INITIAL_FREE_CREDITS;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    delete process.env.DIANA_SYNC_TOKEN;
    delete process.env.DIANA_AI_INITIAL_FREE_CREDITS;
  });

  afterEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    if (originalDbUrl === undefined) delete process.env.DIANA_SYNC_DB_URL;
    else process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    if (originalSyncToken === undefined) delete process.env.DIANA_SYNC_TOKEN;
    else process.env.DIANA_SYNC_TOKEN = originalSyncToken;
    if (originalInitialCredits === undefined) delete process.env.DIANA_AI_INITIAL_FREE_CREDITS;
    else process.env.DIANA_AI_INITIAL_FREE_CREDITS = originalInitialCredits;
  });

  it("blocks external and Tailscale Funnel requests with 403 and never emits CORS headers", async () => {
    const external = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.99",
        },
        body: JSON.stringify({ action: "approve", requestId: "req-1" }),
      }),
    );
    expect(external.status).toBe(403);
    expect(external.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const funnel = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "tailscale-funnel-request": "?1",
          "x-forwarded-for": "100.64.5.10",
        },
        body: JSON.stringify({ action: "approve", requestId: "req-1" }),
      }),
    );
    expect(funnel.status).toBe(403);
    expect(funnel.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("blocks CSRF attempts via non-JSON content-type, cross-site Sec-Fetch-Site, or mismatched Origin", async () => {
    const { client } = getDefaultSyncDb();
    await getOrCreateAiCredits(client, "owner-csrf");
    const created = await createAiCreditRequest(client, "owner-csrf", 100);

    const textPlain = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
          "x-forwarded-for": "100.88.12.34",
        },
        body: JSON.stringify({ action: "approve", requestId: created.request.id, grantAmount: 10000 }),
      }),
    );
    expect(textPlain.status).toBe(415);

    const evilOrigin = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
          "x-forwarded-for": "100.88.12.34",
        },
        body: JSON.stringify({ action: "approve", requestId: created.request.id, grantAmount: 10000 }),
      }),
    );
    expect(evilOrigin.status).toBe(403);

    const crossSite = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Sec-Fetch-Site": "cross-site",
          "x-forwarded-for": "100.88.12.34",
        },
        body: JSON.stringify({ action: "approve", requestId: created.request.id }),
      }),
    );
    expect(crossSite.status).toBe(403);

    // Same-origin browser request with application/json succeeds.
    const sameOrigin = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Origin: "http://localhost:8000",
          "Sec-Fetch-Site": "same-origin",
          "x-forwarded-for": "100.88.12.34",
        },
        body: JSON.stringify({ action: "approve", requestId: created.request.id }),
      }),
    );
    expect(sameOrigin.status).toBe(200);
  });

  it("returns 400 on invalid JSON or invalid action payloads", async () => {
    const badJson = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.1" },
        body: "not-json",
      }),
    );
    expect(badJson.status).toBe(400);

    const badAction = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.1" },
        body: JSON.stringify({ action: "delete", requestId: "req-1" }),
      }),
    );
    expect(badAction.status).toBe(400);

    const badGrant = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.1" },
        body: JSON.stringify({ action: "approve", requestId: "req-1", grantAmount: 0 }),
      }),
    );
    expect(badGrant.status).toBe(400);
  });

  it("approves with default requestedAmount and returns updated balance", async () => {
    const { client } = getDefaultSyncDb();
    await getOrCreateAiCredits(client, "owner-approve-default");
    const created = await createAiCreditRequest(client, "owner-approve-default", 100);

    const res = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "100.88.12.34" },
        body: JSON.stringify({ action: "approve", requestId: created.request.id }),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      requestId: created.request.id,
      ownerId: "owner-approve-default",
      status: "approved",
      grantedAmount: 100,
      balance: 200,
    });
    expect(typeof body.resolvedAt).toBe("string");
  });

  it("approves with custom grantAmount", async () => {
    const { client } = getDefaultSyncDb();
    await getOrCreateAiCredits(client, "owner-approve-custom");
    const created = await createAiCreditRequest(client, "owner-approve-custom", 200);

    const res = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.1" },
        body: JSON.stringify({ action: "approve", requestId: created.request.id, grantAmount: 50 }),
      }),
    );
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      requestId: created.request.id,
      ownerId: "owner-approve-custom",
      status: "approved",
      grantedAmount: 50,
      balance: 150,
    });
  });

  it("declines a pending request without changing balance", async () => {
    const { client } = getDefaultSyncDb();
    await getOrCreateAiCredits(client, "owner-decline");
    const created = await createAiCreditRequest(client, "owner-decline", 100);

    const res = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.1" },
        body: JSON.stringify({ action: "decline", requestId: created.request.id }),
      }),
    );
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      ok: true,
      requestId: created.request.id,
      ownerId: "owner-decline",
      status: "declined",
    });

    const credits = await getOrCreateAiCredits(client, "owner-decline");
    expect(credits.balance).toBe(100);
  });

  it("returns 409 when resolving an already resolved request and 404 for unknown requestId", async () => {
    const { client } = getDefaultSyncDb();
    const created = await createAiCreditRequest(client, "owner-conflict", 50);

    const first = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.1" },
        body: JSON.stringify({ action: "approve", requestId: created.request.id }),
      }),
    );
    expect(first.status).toBe(200);

    const conflict = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.1" },
        body: JSON.stringify({ action: "decline", requestId: created.request.id }),
      }),
    );
    expect(conflict.status).toBe(409);

    const unknown = await POST(
      new Request("http://localhost:8000/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.1" },
        body: JSON.stringify({ action: "approve", requestId: "non-existent-id" }),
      }),
    );
    expect(unknown.status).toBe(404);
  });
});
