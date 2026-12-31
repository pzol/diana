import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  APP_ANALYTICS_MAX_BODY_BYTES,
  APP_ANALYTICS_SCHEMA_VERSION,
  AppAnalyticsBatchResponseSchema,
} from "@diana/contracts";
import { RATE_LIMIT_RULES, resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests } from "@/lib/syncDb";
import { OPTIONS, POST } from "./route";

function makeValidPayload(consentAnalytics = true) {
  return {
    schemaVersion: APP_ANALYTICS_SCHEMA_VERSION,
    install_id: crypto.randomUUID(),
    consent: { analytics: consentAnalytics, version: 1 },
    user_properties: {
      platform: "ios",
      app_version: "1.2.0",
      build: 42,
      logged_in: false,
    },
    events: [
      {
        id: "food_entry_add",
        event_id: crypto.randomUUID(),
        timestamp: Date.now() - 1_000,
        session_id: Math.floor(Date.now() / 1000),
        engagement_time_msec: 1200,
        screen: "timeline",
        params: { source: "recents", item_count: 1 },
      },
    ],
  };
}

describe("POST /api/analytics/events", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
  });

  afterEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
  });

  it("handles OPTIONS CORS preflight", () => {
    const res = OPTIONS(new Request("http://localhost:8000/api/analytics/events", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });

  it("accepts a valid batch with 202 without requiring Authorization", async () => {
    const res = await POST(
      new Request("http://localhost:8000/api/analytics/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(makeValidPayload(true)),
      }),
    );

    expect(res.status).toBe(202);
    const body = AppAnalyticsBatchResponseSchema.parse(await res.json());
    expect(body).toEqual({ ok: true, accepted: 1, dropped: 0 });
  });

  it("rejects batches when consent.analytics is false with 400", async () => {
    const res = await POST(
      new Request("http://localhost:8000/api/analytics/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(makeValidPayload(false)),
      }),
    );

    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
  });

  it("rejects malformed JSON and invalid schema with 400", async () => {
    const badJson = await POST(
      new Request("http://localhost:8000/api/analytics/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-json",
      }),
    );
    expect(badJson.status).toBe(400);

    const badSchema = await POST(
      new Request("http://localhost:8000/api/analytics/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schemaVersion: 1, events: [] }),
      }),
    );
    expect(badSchema.status).toBe(400);
  });

  it("rejects payloads exceeding 64 KB with 413", async () => {
    const oversized = "x".repeat(APP_ANALYTICS_MAX_BODY_BYTES + 128);
    const res = await POST(
      new Request("http://localhost:8000/api/analytics/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: oversized,
      }),
    );
    expect(res.status).toBe(413);
  });

  it("enforces the analytics rate limit bucket with 429", async () => {
    const ip = "198.51.100.44";
    for (let i = 0; i < RATE_LIMIT_RULES.analytics.maxRequests; i++) {
      const res = await POST(
        new Request("http://localhost:8000/api/analytics/events", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
          body: "{}",
        }),
      );
      expect(res.status).toBe(400);
    }

    const blocked = await POST(
      new Request("http://localhost:8000/api/analytics/events", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
        body: "{}",
      }),
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
  });

  it("persists predecessor_event, sequence_index, elapsed_ms_since_prev, and network_state while staying backwards-compatible", async () => {
    const payload = makeValidPayload(true);
    const enrichedEvent = {
      ...payload.events[0]!,
      sequence_index: 3,
      predecessor_event: "screen_view",
      elapsed_ms_since_prev: 2450,
      network_state: "wifi" as const,
    };
    const res = await POST(
      new Request("http://localhost:8000/api/analytics/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, events: [enrichedEvent] }),
      }),
    );
    expect(res.status).toBe(202);
    const body = AppAnalyticsBatchResponseSchema.parse(await res.json());
    expect(body).toEqual({ ok: true, accepted: 1, dropped: 0 });
  });
});
