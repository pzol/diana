import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APP_ANALYTICS_SCHEMA_VERSION, DiagnosticsSummaryResponseSchema } from "@diana/contracts";
import { bindProviderAccountAndCreateSession } from "@/lib/authDb";
import { ingestAnalyticsBatch, recordUnrecognisedBarcode } from "@/lib/diagnosticsDb";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { GET } from "./route";

describe("GET /api/diagnostics/summary", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;
  const originalSyncToken = process.env.DIANA_SYNC_TOKEN;

  beforeEach(() => {
    closeSyncDbForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    delete process.env.DIANA_SYNC_TOKEN;
  });

  afterEach(() => {
    closeSyncDbForTests();
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
    if (originalSyncToken === undefined) {
      delete process.env.DIANA_SYNC_TOKEN;
    } else {
      process.env.DIANA_SYNC_TOKEN = originalSyncToken;
    }
  });

  it("blocks external and Tailscale Funnel requests with 403 unless authorized, and never emits CORS headers", async () => {
    process.env.DIANA_SYNC_TOKEN = "super-secret-token";

    const denied = await GET(
      new Request("http://localhost:8000/api/diagnostics/summary", {
        headers: { "x-forwarded-for": "203.0.113.99" },
      }),
    );
    expect(denied.status).toBe(403);
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const funnelDenied = await GET(
      new Request("http://localhost:8000/api/diagnostics/summary", {
        headers: {
          "tailscale-funnel-request": "?1",
          "x-forwarded-for": "100.64.5.10",
        },
      }),
    );
    expect(funnelDenied.status).toBe(403);
    expect(funnelDenied.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const wrongToken = await GET(
      new Request("http://localhost:8000/api/diagnostics/summary", {
        headers: {
          "x-forwarded-for": "203.0.113.99",
          Authorization: "Bearer wrong-token",
        },
      }),
    );
    expect(wrongToken.status).toBe(403);

    const allowedWithToken = await GET(
      new Request("http://localhost:8000/api/diagnostics/summary", {
        headers: {
          "tailscale-funnel-request": "?1",
          "x-forwarded-for": "100.64.5.10",
          Authorization: "Bearer super-secret-token",
        },
      }),
    );
    expect(allowedWithToken.status).toBe(200);
    expect(allowedWithToken.headers.get("Cache-Control")).toBe("no-store");
    expect(allowedWithToken.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("allows Tailscale CGNAT and loopback requests, validates window param, and returns summary without CORS", async () => {
    const { client } = getDefaultSyncDb();
    const sessionNow = new Date(Date.now() - 60_000);
    const bound = await bindProviderAccountAndCreateSession(
      client,
      {
        provider: "google",
        sub: "google-sub-1",
        email: "alice@example.com",
      },
      { now: sessionNow },
    );
    const anonInstallId = crypto.randomUUID();
    const anonEventTs = Date.now() - 10_000;
    await ingestAnalyticsBatch(client, {
      schemaVersion: APP_ANALYTICS_SCHEMA_VERSION,
      install_id: anonInstallId,
      consent: { analytics: true, version: 1 },
      user_properties: { platform: "android", app_version: "1.2.0", build: 42, logged_in: false },
      events: [
        {
          id: "barcode_scan",
          event_id: crypto.randomUUID(),
          timestamp: anonEventTs,
          session_id: Math.floor(Date.now() / 1000),
          engagement_time_msec: 400,
          params: { result: "hit" },
        },
      ],
    });
    await ingestAnalyticsBatch(client, {
      schemaVersion: APP_ANALYTICS_SCHEMA_VERSION,
      install_id: crypto.randomUUID(),
      consent: { analytics: true, version: 1 },
      user_properties: { platform: "ios", app_version: "1.2.0", build: 42, logged_in: true },
      events: [
        {
          id: "barcode_scan",
          event_id: crypto.randomUUID(),
          timestamp: Date.now() - 500,
          session_id: Math.floor(Date.now() / 1000),
          engagement_time_msec: 300,
          params: { result: "hit" },
        },
      ],
    });

    const missedAtMs = Date.now() - 30_000;
    await recordUnrecognisedBarcode(client, "5900123456789", missedAtMs);

    const tailscaleRes = await GET(
      new Request("http://localhost:8000/api/diagnostics/summary?window=24h", {
        headers: { "x-forwarded-for": "100.88.12.34" },
      }),
    );
    expect(tailscaleRes.status).toBe(200);
    expect(tailscaleRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
    const body = DiagnosticsSummaryResponseSchema.parse(await tailscaleRes.json());
    expect(body.window).toBe("24h");
    expect(body.activeUsers.last24h).toBe(2);
    expect(body.anonymousUsers).toEqual({ last24h: 1, last30d: 1, last90d: 1 });
    expect(body.activeInstalls.last24h).toBe(2);
    expect(body.mostUsedFeatures[0]?.key).toBe("barcode_scan");
    expect(body.mostUsedFeatures[0]?.pctOfActiveInstalls).toBe(100);
    expect(body.recentActiveUsers).toEqual([
      {
        email: null,
        userId: anonInstallId,
        provider: "anonymous",
        lastActiveAt: new Date(anonEventTs).toISOString(),
      },
      {
        email: "alice@example.com",
        userId: bound.user.ownerId,
        provider: "google",
        lastActiveAt: sessionNow.toISOString(),
      },
    ]);
    expect(body.unrecognisedBarcodes).toEqual({
      uniqueCount: 1,
      totalMisses: 1,
      seenInWindowCount: 1,
      items: [
        {
          barcode: "5900123456789",
          missCount: 1,
          firstSeenAt: new Date(missedAtMs).toISOString(),
          lastSeenAt: new Date(missedAtMs).toISOString(),
        },
      ],
    });
    expect(body.topSessionPatterns).toEqual([
      {
        patternKey: JSON.stringify(["barcode_scan"]),
        uniqueUsers: 2,
        sessionCount: 2,
        pctOfSessions: 100,
        medianTotalDurationMs: 0,
        steps: [
          {
            key: "barcode_scan",
            label: "Barcode Scanner",
            kind: "action",
            medianDurationMs: null,
            avgDurationMs: null,
          },
        ],
      },
    ]);

    const externalDenied = await GET(
      new Request("http://localhost:8000/api/diagnostics/summary", {
        headers: {
          "tailscale-funnel-request": "?1",
          "x-forwarded-for": "100.88.12.34",
        },
      }),
    );
    expect(externalDenied.status).toBe(403);
    expect(await externalDenied.text()).not.toContain("alice@example.com");

    const invalidWindow = await GET(
      new Request("http://localhost:8000/api/diagnostics/summary?window=7d", {
        headers: { "x-forwarded-for": "127.0.0.1" },
      }),
    );
    expect(invalidWindow.status).toBe(400);
    expect(invalidWindow.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});
