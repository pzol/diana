import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClient, type Client } from "@libsql/client";
import {
  APP_ANALYTICS_FEATURE_CATALOGUE,
  APP_ANALYTICS_MAX_EVENT_AGE_MS,
  APP_ANALYTICS_SCHEMA_VERSION,
  DiagnosticsSummaryResponseSchema,
  type AppAnalyticsBatchRequest,
  type OtlpTelemetryRequest,
} from "@diana/contracts";
import { deductAiCredit, grantAiCredits, refundAiCredit } from "./aiCreditsDb";
import { ensureAuthSchema } from "./authDb";
import { archiveCuratedFood, upsertCuratedFood } from "./curatedFoodsDb";
import {
  ensureDiagnosticsSchema,
  getDiagnosticsSummary,
  ingestAnalyticsBatch,
  ingestTelemetryBatch,
  pruneDiagnosticsTables,
  recordAiUsageEvent,
  recordUnrecognisedBarcode,
  resolveUnrecognisedBarcode,
} from "./diagnosticsDb";
import { ensureSyncSchema } from "./syncDb";

const BASE_NOW_MS = Date.parse("2026-12-27T12:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function makeAnalyticsBatch(
  overrides: Partial<AppAnalyticsBatchRequest> & {
    events: AppAnalyticsBatchRequest["events"];
  },
): AppAnalyticsBatchRequest {
  return {
    schemaVersion: APP_ANALYTICS_SCHEMA_VERSION,
    install_id: overrides.install_id ?? crypto.randomUUID(),
    consent: overrides.consent ?? { analytics: true, version: 1 },
    user_properties: overrides.user_properties ?? {
      platform: "ios",
      app_version: "1.2.0",
      build: 42,
      logged_in: true,
    },
    events: overrides.events,
  };
}

describe("diagnosticsDb", () => {
  let client: Client;

  beforeEach(async () => {
    client = createClient({ url: ":memory:" });
    await ensureDiagnosticsSchema(client);
  });

  afterEach(() => {
    client.close();
  });

  describe("ingestAnalyticsBatch", () => {
    it("ingests valid events, derives feature_key, strips unknown params, and deduplicates by event_id", async () => {
      const installId = crypto.randomUUID();
      const ev1Id = crypto.randomUUID();
      const ev2Id = crypto.randomUUID();

      const batch = makeAnalyticsBatch({
        install_id: installId,
        events: [
          {
            id: "food_entry_add",
            event_id: ev1Id,
            timestamp: BASE_NOW_MS - 10_000,
            session_id: 1_700_000_001,
            engagement_time_msec: 1200,
            screen: "timeline",
            params: {
              source: "recents",
              item_count: 2,
              secret_food_name: "Jogurt naturalny",
              extra_unknown: 123,
            },
          },
          {
            id: "food_search",
            event_id: ev2Id,
            timestamp: BASE_NOW_MS - 5_000,
            session_id: 1_700_000_001,
            engagement_time_msec: 800,
            screen: "search",
            params: {
              online_enabled: true,
              result_count_bucket: "2-5",
              query_text: "should be stripped",
            },
          },
        ],
      });

      const first = await ingestAnalyticsBatch(client, batch, BASE_NOW_MS);
      expect(first).toEqual({ ok: true, accepted: 2, dropped: 0 });

      // Duplicate retry should be ignored and counted as dropped
      const second = await ingestAnalyticsBatch(client, batch, BASE_NOW_MS);
      expect(second).toEqual({ ok: true, accepted: 0, dropped: 2 });

      const rows = await client.execute(
        "SELECT event_id, feature_key, params_json FROM analytics_events ORDER BY event_ts_ms ASC",
      );
      expect(rows.rows).toHaveLength(2);
      expect(rows.rows[0]?.feature_key).toBe("food_entry_add:recents");
      expect(JSON.parse(String(rows.rows[0]?.params_json))).toEqual({ source: "recents", item_count: 2 });
      expect(rows.rows[1]?.feature_key).toBe("food_search");
      expect(JSON.parse(String(rows.rows[1]?.params_json))).toEqual({
        online_enabled: true,
        result_count_bucket: "2-5",
      });
    });

    it("drops unknown event ids, events older than 72h, future events > 5m, invalid params, and PII", async () => {
      const batch = makeAnalyticsBatch({
        events: [
          // Unknown event id
          {
            id: "not_in_catalogue",
            event_id: crypto.randomUUID(),
            timestamp: BASE_NOW_MS - 1_000,
            session_id: 100,
            engagement_time_msec: 100,
            params: {},
          },
          // Older than 72h
          {
            id: "app_open",
            event_id: crypto.randomUUID(),
            timestamp: BASE_NOW_MS - APP_ANALYTICS_MAX_EVENT_AGE_MS - 1_000,
            session_id: 100,
            engagement_time_msec: 100,
            params: {},
          },
          // More than 5 minutes in the future
          {
            id: "app_open",
            event_id: crypto.randomUUID(),
            timestamp: BASE_NOW_MS + 6 * 60 * 1000,
            session_id: 100,
            engagement_time_msec: 100,
            params: {},
          },
          // Invalid param enum value
          {
            id: "food_entry_add",
            event_id: crypto.randomUUID(),
            timestamp: BASE_NOW_MS - 1_000,
            session_id: 100,
            engagement_time_msec: 100,
            params: { source: "invalid_source" },
          },
          // PII in screen_id param
          {
            id: "screen_view",
            event_id: crypto.randomUUID(),
            timestamp: BASE_NOW_MS - 1_000,
            session_id: 100,
            engagement_time_msec: 100,
            params: { screen_id: "user@example.com" },
          },
          // PII in envelope screen field
          {
            id: "app_open",
            event_id: crypto.randomUUID(),
            timestamp: BASE_NOW_MS - 1_000,
            session_id: 100,
            engagement_time_msec: 100,
            screen: "192.168.1.42",
            params: {},
          },
          // One valid event
          {
            id: "targets_update",
            event_id: crypto.randomUUID(),
            timestamp: BASE_NOW_MS - 1_000,
            session_id: 100,
            engagement_time_msec: 500,
            screen: "targets",
            params: {},
          },
        ],
      });

      const res = await ingestAnalyticsBatch(client, batch, BASE_NOW_MS);
      expect(res).toEqual({ ok: true, accepted: 1, dropped: 6 });
    });
  });

  describe("ingestTelemetryBatch", () => {
    it("sanitizes attributes, forces service.name & diana.origin, redacts PII/query strings, and computes duration_ms", async () => {
      const longMsg = `Crash at https://diana.local/api/foods?q=milk&token=abc for alice@example.com from 203.0.113.5 ${"x".repeat(600)}`;
      const payload: OtlpTelemetryRequest = {
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: "service.name", value: { stringValue: "spoofed-service" } },
                { key: "app.platform", value: { stringValue: "android" } },
                { key: "app.version", value: { stringValue: "1.3.0" } },
                { key: "app.build", value: { intValue: 55 } },
                { key: "secret.user_email", value: { stringValue: "nope@example.com" } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: "a".repeat(32),
                    spanId: "1".repeat(16),
                    name: "screen.navigation.timeline",
                    kind: 1,
                    startTimeUnixNano: "1700000000000000000",
                    endTimeUnixNano: "1700000000250500000",
                    attributes: [
                      { key: "screen.id", value: { stringValue: "timeline" } },
                      { key: "http.route", value: { stringValue: "/api/foods?q=secret" } },
                      { key: "error.message", value: { stringValue: "contact bob@example.com" } },
                      { key: "not.allowlisted", value: { stringValue: "drop-me" } },
                    ],
                    status: { code: 1 },
                  },
                  // Span name containing PII should be dropped
                  {
                    traceId: "b".repeat(32),
                    spanId: "2".repeat(16),
                    name: "fetch alice@example.com",
                    startTimeUnixNano: "1700000000000000000",
                    endTimeUnixNano: "1700000000100000000",
                  },
                ],
              },
            ],
          },
        ],
        resourceLogs: [
          {
            resource: {
              attributes: [
                { key: "app.platform", value: { stringValue: "android" } },
                { key: "app.version", value: { stringValue: "1.3.0" } },
              ],
            },
            scopeLogs: [
              {
                logRecords: [
                  {
                    severityNumber: 17,
                    severityText: "ERROR",
                    body: { stringValue: longMsg },
                    attributes: [
                      { key: "error.type", value: { stringValue: "TypeError" } },
                      { key: "screen.id", value: { stringValue: "timeline" } },
                      { key: "custom.disallowed", value: { stringValue: "ignored" } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      };

      const res = await ingestTelemetryBatch(client, payload, BASE_NOW_MS);
      expect(res).toEqual({
        ok: true,
        accepted: { spans: 1, logs: 1 },
        dropped: { spans: 1, logs: 0 },
      });

      const spanRows = await client.execute("SELECT * FROM diagnostics_spans");
      expect(spanRows.rows).toHaveLength(1);
      const span = spanRows.rows[0]!;
      expect(span.service_name).toBe("diana-mobile");
      expect(span.duration_ms).toBe(250.5);
      expect(span.platform).toBe("android");
      expect(span.app_version).toBe("1.3.0");
      expect(span.build_number).toBe(55);
      const spanAttrs = JSON.parse(String(span.attrs_json)) as Record<string, unknown>;
      expect(spanAttrs["service.name"]).toBe("diana-mobile");
      expect(spanAttrs["diana.origin"]).toBe("app");
      expect(spanAttrs["screen.id"]).toBe("timeline");
      expect(spanAttrs["http.route"]).toBeUndefined();
      expect(spanAttrs["error.message"]).toBeUndefined();
      expect(spanAttrs["not.allowlisted"]).toBeUndefined();
      expect(spanAttrs["secret.user_email"]).toBeUndefined();

      const logRows = await client.execute("SELECT * FROM diagnostics_logs");
      expect(logRows.rows).toHaveLength(1);
      const log = logRows.rows[0]!;
      const body = String(log.body);
      expect(body.length).toBeLessThanOrEqual(512);
      expect(body).not.toContain("alice@example.com");
      expect(body).not.toContain("203.0.113.5");
      expect(body).not.toContain("token=abc");
      expect(log.error_type).toBe("TypeError");
      expect(log.screen_id).toBe("timeline");
      expect(log.service_name).toBe("diana-mobile");
    });

    it("redacts Bearer tokens and JWTs and derives severity_text deterministically from severity_number", async () => {
      const fakeJwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMTIzIn0.signaturePayload1234";
      const payload: OtlpTelemetryRequest = {
        resourceLogs: [
          {
            scopeLogs: [
              {
                logRecords: [
                  {
                    severityNumber: 21,
                    severityText: "SPOOFED_TEXT",
                    body: { stringValue: `Auth failed Bearer superSecretToken12345 jwt=${fakeJwt}` },
                    attributes: [
                      { key: "error.type", value: { stringValue: "AuthError" } },
                      { key: "error.message", value: { stringValue: `Bearer superSecretToken12345` } },
                    ],
                  },
                  {
                    severityNumber: 13,
                    severityText: "CRITICAL_FAKE",
                    body: { stringValue: "Minor warning message" },
                  },
                ],
              },
            ],
          },
        ],
      };

      const res = await ingestTelemetryBatch(client, payload, BASE_NOW_MS);
      expect(res).toEqual({
        ok: true,
        accepted: { spans: 0, logs: 2 },
        dropped: { spans: 0, logs: 0 },
      });

      const logRows = await client.execute(
        "SELECT severity_number, severity_text, body, attrs_json FROM diagnostics_logs ORDER BY severity_number DESC",
      );
      expect(logRows.rows).toHaveLength(2);

      const fatal = logRows.rows[0]!;
      expect(fatal.severity_text).toBe("FATAL");
      expect(String(fatal.body)).not.toContain("superSecretToken12345");
      expect(String(fatal.body)).not.toContain(fakeJwt);
      const fatalAttrs = JSON.parse(String(fatal.attrs_json)) as Record<string, unknown>;
      expect(fatalAttrs["error.message"]).toBeUndefined();

      const warn = logRows.rows[1]!;
      expect(warn.severity_text).toBe("WARN");
    });
  });

  describe("pruneDiagnosticsTables", () => {
    it("deletes rows past retention days and enforces maxRows cap oldest-first", async () => {
      // Insert 4 analytics events: 1 expired (> 100d), 3 within retention
      const oldTs = BASE_NOW_MS - 105 * DAY_MS;
      for (const [idx, ts] of [
        oldTs,
        BASE_NOW_MS - 3 * DAY_MS,
        BASE_NOW_MS - 2 * DAY_MS,
        BASE_NOW_MS - DAY_MS,
      ].entries()) {
        await client.execute({
          sql: `INSERT INTO analytics_events (
                  event_id, install_id, session_id, event_name, feature_key, screen,
                  engagement_time_msec, event_ts_ms, platform, app_version, build_number,
                  logged_in, params_json, received_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            `ev-${idx}`,
            "inst-1",
            1,
            "app_open",
            "app_open",
            null,
            100,
            ts,
            "ios",
            "1.0.0",
            1,
            0,
            "{}",
            new Date(ts).toISOString(),
          ],
        });
      }

      // Insert 3 spans: 1 expired (> 30d), 2 recent
      for (const [idx, ageDays] of [35, 5, 1].entries()) {
        const recAt = new Date(BASE_NOW_MS - ageDays * DAY_MS).toISOString();
        await client.execute({
          sql: `INSERT INTO diagnostics_spans (
                  id, trace_id, span_id, parent_span_id, name, kind, start_time_ns, end_time_ns,
                  duration_ms, status_code, service_name, platform, app_version, build_number, attrs_json, received_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            `sp-${idx}`,
            "a".repeat(32),
            `${idx}`.padStart(16, "0"),
            null,
            "span.test",
            1,
            "0",
            "1000000",
            1,
            1,
            "diana-mobile",
            "ios",
            "1.0.0",
            1,
            "{}",
            recAt,
          ],
        });
      }

      // Prune with maxRows=2 so oldest in-retention analytics event (ev-1) is also removed
      const pruned = await pruneDiagnosticsTables(client, BASE_NOW_MS, {
        analyticsRetentionDays: 100,
        diagnosticsRetentionDays: 30,
        maxRows: 2,
      });

      expect(pruned.analyticsDeleted).toBe(2);
      expect(pruned.spansDeleted).toBe(1);

      const remainingAnalytics = await client.execute("SELECT event_id FROM analytics_events ORDER BY event_ts_ms ASC");
      expect(remainingAnalytics.rows.map((r) => r.event_id)).toEqual(["ev-2", "ev-3"]);

      const remainingSpans = await client.execute("SELECT id FROM diagnostics_spans ORDER BY received_at ASC");
      expect(remainingSpans.rows.map((r) => r.id)).toEqual(["sp-1", "sp-2"]);
    });
  });

  describe("getDiagnosticsSummary", () => {
    it("computes 24h/30d/90d active users, 30d daily series, most-used vs unused features, recent errors, and slow spans", async () => {
      const insertAnalytics = async (
        installId: string,
        eventName: string,
        featureKey: string,
        ageMs: number,
        sessionId = 1,
      ) => {
        const ts = BASE_NOW_MS - ageMs;
        await client.execute({
          sql: `INSERT INTO analytics_events (
                  event_id, install_id, session_id, event_name, feature_key, screen,
                  engagement_time_msec, event_ts_ms, platform, app_version, build_number,
                  logged_in, params_json, received_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            crypto.randomUUID(),
            installId,
            sessionId,
            eventName,
            featureKey,
            "timeline",
            500,
            ts,
            "ios",
            "1.2.0",
            42,
            1,
            "{}",
            new Date(ts).toISOString(),
          ],
        });
      };

      // User A active in last 24h (3 events: 2 recents, 1 search)
      await insertAnalytics("install-a", "food_entry_add", "food_entry_add:recents", 2 * HOUR_MS, 10);
      await insertAnalytics("install-a", "food_entry_add", "food_entry_add:recents", 1 * HOUR_MS, 10);
      await insertAnalytics("install-a", "food_search", "food_search", 1 * HOUR_MS, 11);

      // User B active 10 days ago (in 30d & 90d, not 24h)
      await insertAnalytics("install-b", "food_entry_add", "food_entry_add:recents", 10 * DAY_MS, 20);
      await insertAnalytics("install-b", "weight_log", "weight_log", 10 * DAY_MS, 20);

      // User C active 60 days ago (only in 90d)
      await insertAnalytics("install-c", "csv_export", "csv_export", 60 * DAY_MS, 30);

      // Spans in last 7d
      for (const [idx, [name, dur, status]] of [
        ["api.foods.search", 100, 1],
        ["api.foods.search", 200, 1],
        ["api.foods.search", 900, 2],
        ["screen.navigation.timeline", 40, 1],
        ["screen.navigation.timeline", 60, 1],
      ].entries() as IterableIterator<[number, [string, number, number]]>) {
        await client.execute({
          sql: `INSERT INTO diagnostics_spans (
                  id, trace_id, span_id, parent_span_id, name, kind, start_time_ns, end_time_ns,
                  duration_ms, status_code, service_name, platform, app_version, build_number, attrs_json, received_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            `span-${idx}`,
            "c".repeat(32),
            `${idx}`.padStart(16, "0"),
            null,
            name,
            1,
            "0",
            "1000000",
            dur,
            status,
            "diana-mobile",
            "ios",
            "1.2.0",
            42,
            "{}",
            new Date(BASE_NOW_MS - HOUR_MS).toISOString(),
          ],
        });
      }

      // Error logs in last 24h: 2 duplicate errors + 1 WARN log (which must be excluded from errorsLast24h & recentErrors)
      await client.execute({
        sql: `INSERT INTO diagnostics_logs (
                id, trace_id, span_id, severity_number, severity_text, body, error_type,
                screen_id, service_name, platform, app_version, build_number, attrs_json, time_ns, received_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          "err-1-older",
          null,
          null,
          17,
          "ERROR",
          "Sync push failed",
          "NetworkError",
          "settings",
          "diana-mobile",
          "ios",
          "1.1.0",
          41,
          "{}",
          null,
          new Date(BASE_NOW_MS - 60 * 60 * 1000).toISOString(),
        ],
      });
      await client.execute({
        sql: `INSERT INTO diagnostics_logs (
                id, trace_id, span_id, severity_number, severity_text, body, error_type,
                screen_id, service_name, platform, app_version, build_number, attrs_json, time_ns, received_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          "err-1-latest",
          null,
          null,
          17,
          "ERROR",
          "Sync push failed",
          "NetworkError",
          "settings",
          "diana-mobile",
          "ios",
          "1.2.0",
          42,
          "{}",
          null,
          new Date(BASE_NOW_MS - 30 * 60 * 1000).toISOString(),
        ],
      });
      await client.execute({
        sql: `INSERT INTO diagnostics_logs (
                id, trace_id, span_id, severity_number, severity_text, body, error_type,
                screen_id, service_name, platform, app_version, build_number, attrs_json, time_ns, received_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          "warn-1",
          null,
          null,
          13,
          "WARN",
          "Slow network warning",
          null,
          "settings",
          "diana-mobile",
          "ios",
          "1.2.0",
          42,
          "{}",
          null,
          new Date(BASE_NOW_MS - 15 * 60 * 1000).toISOString(),
        ],
      });

      const summary30d = await getDiagnosticsSummary(client, "30d", BASE_NOW_MS);
      expect(() => DiagnosticsSummaryResponseSchema.parse(summary30d)).not.toThrow();

      expect(summary30d.activeUsers).toEqual({
        last24h: 0,
        last30d: 0,
        last90d: 0,
      });
      expect(summary30d.anonymousUsers).toEqual({
        last24h: 0,
        last30d: 0,
        last90d: 0,
      });
      expect(summary30d.activeInstalls).toEqual({
        last24h: 1,
        last30d: 2,
        last90d: 3,
      });
      expect(summary30d.totals).toEqual({
        eventsInWindow: 5,
        sessionsInWindow: 3,
        errorsLast24h: 2,
        spansLast24h: 5,
      });

      expect(summary30d.dailyActive30d).toHaveLength(30);
      const todayRow = summary30d.dailyActive30d[29];
      expect(todayRow?.date).toBe("2026-12-27");
      expect(todayRow?.activeInstalls).toBe(1);
      expect(todayRow?.events).toBe(3);

      // Most used features in 30d: food_entry_add:recents (3 events, 2 installs, 100%), food_search (1, 1, 50%), weight_log (1, 1, 50%)
      expect(summary30d.mostUsedFeatures.map((f) => f.key)).toEqual([
        "food_entry_add:recents",
        "food_search",
        "weight_log",
      ]);
      expect(summary30d.mostUsedFeatures[0]).toMatchObject({
        events: 3,
        uniqueInstalls: 2,
        pctOfActiveInstalls: 100,
      });

      // Unused features = full catalogue minus 3 used features (includes csv_export which was 60d ago)
      expect(summary30d.unusedFeatures.length).toBe(APP_ANALYTICS_FEATURE_CATALOGUE.length - 3);
      expect(summary30d.unusedFeatures.some((f) => f.key === "csv_export")).toBe(true);
      expect(summary30d.unusedFeatures.some((f) => f.key === "food_entry_add:recents")).toBe(false);

      // Recent errors (grouped by error_type, screen_id, body; excludes WARN) & slow spans
      expect(summary30d.recentErrors).toHaveLength(1);
      expect(summary30d.recentErrors[0]).toMatchObject({
        id: "err-1-latest",
        severity: "ERROR",
        errorType: "NetworkError",
        screenId: "settings",
        body: "Sync push failed",
        appVersion: "1.2.0",
        count: 2,
      });

      expect(summary30d.slowSpans[0]).toEqual({
        name: "api.foods.search",
        count: 3,
        errorCount: 1,
        p50Ms: 200,
        p95Ms: 900,
        maxMs: 900,
      });
      expect(summary30d.slowSpans[1]).toEqual({
        name: "screen.navigation.timeline",
        count: 2,
        errorCount: 0,
        p50Ms: 40,
        p95Ms: 60,
        maxMs: 60,
      });

      // 90d window includes csv_export
      const summary90d = await getDiagnosticsSummary(client, "90d", BASE_NOW_MS);
      expect(summary90d.mostUsedFeatures.some((f) => f.key === "csv_export")).toBe(true);
      expect(summary90d.unusedFeatures.some((f) => f.key === "csv_export")).toBe(false);
    });

    it("returns zero activeUsers/activeInstalls and empty recentActiveUsers on a fresh DB without pre-initialized auth/sync tables", async () => {
      const freshClient = createClient({ url: ":memory:" });
      try {
        const summary = await getDiagnosticsSummary(freshClient, "30d", BASE_NOW_MS);
        expect(() => DiagnosticsSummaryResponseSchema.parse(summary)).not.toThrow();
        expect(summary.activeUsers).toEqual({ last24h: 0, last30d: 0, last90d: 0 });
        expect(summary.anonymousUsers).toEqual({ last24h: 0, last30d: 0, last90d: 0 });
        expect(summary.activeInstalls).toEqual({ last24h: 0, last30d: 0, last90d: 0 });
        expect(summary.recentActiveUsers).toEqual([]);
        expect(summary.unrecognisedBarcodes).toEqual({
          uniqueCount: 0,
          totalMisses: 0,
          seenInWindowCount: 0,
          items: [],
        });
        expect(summary.topSessionPatterns).toEqual([]);
      } finally {
        freshClient.close();
      }
    });

    it("deduplicates multiple devices/sessions per signed-in owner_id for activeUsers across 24h/30d/90d, includes legacy anonymous sync owners, and separates activeInstalls", async () => {
      await ensureAuthSchema(client);
      await ensureSyncSchema(client);

      const insertIdentity = async (ownerId: string, email: string | null = `${ownerId}@example.com`) => {
        await client.execute({
          sql: `INSERT INTO owner_identities (
                  provider, provider_sub, owner_id, email, name, picture, created_at, updated_at
                ) VALUES ('google', ?, ?, ?, NULL, NULL, '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`,
          args: [`sub-${ownerId}`, ownerId, email],
        });
      };

      const insertSession = async (ownerId: string, lastUsedAt: string) => {
        await client.execute({
          sql: `INSERT INTO auth_sessions (
                  token_hash, owner_id, provider, google_sub, device_id, expires_at, created_at, last_used_at
                ) VALUES (?, ?, 'google', ?, NULL, ?, ?, ?)`,
          args: [
            crypto.randomUUID(),
            ownerId,
            `sub-${ownerId}`,
            "2027-03-01T00:00:00.000Z",
            "2026-09-01T00:00:00.000Z",
            lastUsedAt,
          ],
        });
      };

      const insertSyncDevice = async (ownerId: string, deviceId: string, lastSyncAt: string) => {
        await client.execute({
          sql: `INSERT INTO sync_devices (
                  owner_id, device_id, platform, app_version, build_number, last_sync_at, last_server_seq
                ) VALUES (?, ?, 'ios', '1.2.0', 42, ?, 1)`,
          args: [ownerId, deviceId, lastSyncAt],
        });
      };

      const insertAnalytics = async (installId: string, featureKey: string, ageMs: number) => {
        const ts = BASE_NOW_MS - ageMs;
        await client.execute({
          sql: `INSERT INTO analytics_events (
                  event_id, install_id, session_id, event_name, feature_key, screen,
                  engagement_time_msec, event_ts_ms, platform, app_version, build_number,
                  logged_in, params_json, received_at
                ) VALUES (?, ?, 1, ?, ?, 'timeline', 500, ?, 'ios', '1.2.0', 42, 1, '{}', ?)`,
          args: [crypto.randomUUID(), installId, featureKey, featureKey, ts, new Date(ts).toISOString()],
        });
      };

      // Signed-in accounts (including one without email, which must still count)
      await insertIdentity("owner-24h");
      await insertIdentity("owner-30d", null);
      await insertIdentity("owner-90d");
      await insertIdentity("owner-old");

      // owner-24h: 2 sessions + 2 sync devices across 24h/30d — must count as 1 user in all windows
      await insertSession("owner-24h", new Date(BASE_NOW_MS - 2 * HOUR_MS).toISOString());
      await insertSession("owner-24h", new Date(BASE_NOW_MS - 5 * DAY_MS).toISOString());
      await insertSyncDevice("owner-24h", "dev-a1", new Date(BASE_NOW_MS - HOUR_MS).toISOString());
      await insertSyncDevice("owner-24h", "dev-a2", new Date(BASE_NOW_MS - 3 * HOUR_MS).toISOString());

      // owner-30d: active 10d ago via sync device and 45d ago via session — in 30d & 90d, not 24h
      await insertSyncDevice("owner-30d", "dev-b1", new Date(BASE_NOW_MS - 10 * DAY_MS).toISOString());
      await insertSession("owner-30d", new Date(BASE_NOW_MS - 45 * DAY_MS).toISOString());

      // owner-90d: active 60d ago via session — only in 90d
      await insertSession("owner-90d", new Date(BASE_NOW_MS - 60 * DAY_MS).toISOString());

      // owner-old: active 95d ago — excluded from all windows
      await insertSyncDevice("owner-old", "dev-old", new Date(BASE_NOW_MS - 95 * DAY_MS).toISOString());

      // owner-anon: anonymous sync-only owner with no owner_identities row — counted in anonymousUsers & activeUsers
      await insertSyncDevice("owner-anon", "dev-anon", new Date(BASE_NOW_MS - HOUR_MS).toISOString());

      // 4 distinct installs in 24h (e.g. simulator/reinstalls), 1 extra in 30d (total 5), 1 extra in 90d (total 6)
      await insertAnalytics("inst-1", "food_search", HOUR_MS);
      await insertAnalytics("inst-2", "food_search", 2 * HOUR_MS);
      await insertAnalytics("inst-3", "weight_log", 3 * HOUR_MS);
      await insertAnalytics("inst-4", "weight_log", 4 * HOUR_MS);
      await insertAnalytics("inst-5", "barcode_scan", 12 * DAY_MS);
      await insertAnalytics("inst-6", "csv_export", 70 * DAY_MS);

      const summary24h = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(() => DiagnosticsSummaryResponseSchema.parse(summary24h)).not.toThrow();
      expect(summary24h.activeUsers).toEqual({ last24h: 2, last30d: 3, last90d: 4 });
      expect(summary24h.anonymousUsers).toEqual({ last24h: 1, last30d: 1, last90d: 1 });
      expect(summary24h.activeInstalls).toEqual({ last24h: 4, last30d: 5, last90d: 6 });
      // food_search used by 2 of 4 active installs in 24h = 50% (NOT 2/1 = 100%)
      const search24h = summary24h.mostUsedFeatures.find((f) => f.key === "food_search");
      expect(search24h).toMatchObject({ events: 2, uniqueInstalls: 2, pctOfActiveInstalls: 50 });

      const summary30d = await getDiagnosticsSummary(client, "30d", BASE_NOW_MS);
      // food_search used by 2 of 5 active installs in 30d = 40%
      const search30d = summary30d.mostUsedFeatures.find((f) => f.key === "food_search");
      expect(search30d).toMatchObject({ events: 2, uniqueInstalls: 2, pctOfActiveInstalls: 40 });
    });

    it("computes recentActiveUsers from latest session/sync activity, deduplicates providers, excludes invalid rows, and caps at 10", async () => {
      await ensureAuthSchema(client);
      await ensureSyncSchema(client);

      const insertIdentity = async (params: {
        provider: "google" | "apple";
        sub: string;
        ownerId: string;
        email: string | null;
        createdAt: string;
        updatedAt: string;
      }) => {
        await client.execute({
          sql: `INSERT INTO owner_identities (
                  provider, provider_sub, owner_id, email, name, picture, created_at, updated_at
                ) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)`,
          args: [params.provider, params.sub, params.ownerId, params.email, params.createdAt, params.updatedAt],
        });
      };

      const insertSession = async (ownerId: string, provider: "google" | "apple", sub: string, lastUsedAt: string) => {
        await client.execute({
          sql: `INSERT INTO auth_sessions (
                  token_hash, owner_id, provider, google_sub, device_id, expires_at, created_at, last_used_at
                ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`,
          args: [
            crypto.randomUUID(),
            ownerId,
            provider,
            sub,
            "2027-03-01T00:00:00.000Z",
            "2026-12-01T00:00:00.000Z",
            lastUsedAt,
          ],
        });
      };

      const insertSyncDevice = async (ownerId: string, deviceId: string, lastSyncAt: string) => {
        await client.execute({
          sql: `INSERT INTO sync_devices (
                  owner_id, device_id, platform, app_version, build_number, last_sync_at, last_server_seq
                ) VALUES (?, ?, 'ios', '1.2.0', 42, ?, 1)`,
          args: [ownerId, deviceId, lastSyncAt],
        });
      };

      // Owner 1: linked to both Google (older) and Apple (newer) — should deduplicate and pick Apple email.
      // Sync device timestamp is newer than session timestamp.
      await insertIdentity({
        provider: "google",
        sub: "g-1",
        ownerId: "owner-1",
        email: "alice-old@gmail.com",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
      });
      await insertIdentity({
        provider: "apple",
        sub: "a-1",
        ownerId: "owner-1",
        email: "  alice@privaterelay.appleid.com  ",
        createdAt: "2026-12-15T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      });
      await insertSession("owner-1", "google", "g-1", "2026-12-27T10:00:00.000Z");
      await insertSyncDevice("owner-1", "dev-1", "2026-12-27T11:55:00.000Z");

      // Owner 2: linked to Google (with email) and Apple (newer updated_at, but NULL email) — falls back to Google.
      // Session timestamp is newer than sync timestamp.
      await insertIdentity({
        provider: "google",
        sub: "g-2",
        ownerId: "owner-2",
        email: "bob@example.com",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
      });
      await insertIdentity({
        provider: "apple",
        sub: "a-2",
        ownerId: "owner-2",
        email: null,
        createdAt: "2026-12-15T00:00:00.000Z",
        updatedAt: "2026-12-25T00:00:00.000Z",
      });
      await insertSession("owner-2", "google", "g-2", "2026-12-27T11:50:00.000Z");
      await insertSyncDevice("owner-2", "dev-2", "2026-12-27T09:00:00.000Z");

      // Included with email: null and userId fallback: null email with recent activity
      await insertIdentity({
        provider: "apple",
        sub: "a-null",
        ownerId: "owner-null-email",
        email: null,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-27T00:00:00.000Z",
      });
      await insertSession("owner-null-email", "apple", "a-null", "2026-12-27T11:59:00.000Z");

      // Included with email: null and userId fallback: blank whitespace email with recent activity
      await insertIdentity({
        provider: "google",
        sub: "g-blank",
        ownerId: "owner-blank-email",
        email: "   ",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-27T00:00:00.000Z",
      });
      await insertSyncDevice("owner-blank-email", "dev-blank", "2026-12-27T11:58:00.000Z");

      // Excluded: valid email but no session or sync activity
      await insertIdentity({
        provider: "google",
        sub: "g-inactive",
        ownerId: "owner-inactive",
        email: "inactive@example.com",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-27T00:00:00.000Z",
      });

      // Add 10 more active users (owners 3..12) so total eligible active users = 14 -> should cap at 10.
      for (let i = 3; i <= 12; i++) {
        const ownerId = `owner-${String(i).padStart(2, "0")}`;
        const sub = `g-${i}`;
        const ts = new Date(BASE_NOW_MS - i * 10 * 60 * 1000).toISOString();
        await insertIdentity({
          provider: i % 2 === 0 ? "apple" : "google",
          sub,
          ownerId,
          email: `user${i}@example.com`,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
        });
        if (i % 2 === 0) {
          await insertSyncDevice(ownerId, `dev-${i}`, ts);
        } else {
          await insertSession(ownerId, "google", sub, ts);
        }
      }

      const summary = await getDiagnosticsSummary(client, "30d", BASE_NOW_MS);
      expect(() => DiagnosticsSummaryResponseSchema.parse(summary)).not.toThrow();

      expect(summary.recentActiveUsers).toHaveLength(10);
      expect(summary.recentActiveUsers[0]).toEqual({
        email: null,
        userId: "owner-null-email",
        provider: "apple",
        lastActiveAt: "2026-12-27T11:59:00.000Z",
      });
      expect(summary.recentActiveUsers[1]).toEqual({
        email: null,
        userId: "owner-blank-email",
        provider: "google",
        lastActiveAt: "2026-12-27T11:58:00.000Z",
      });
      expect(summary.recentActiveUsers[2]).toEqual({
        email: "alice@privaterelay.appleid.com",
        userId: "owner-1",
        provider: "apple",
        lastActiveAt: "2026-12-27T11:55:00.000Z",
      });
      expect(summary.recentActiveUsers[3]).toEqual({
        email: "bob@example.com",
        userId: "owner-2",
        provider: "google",
        lastActiveAt: "2026-12-27T11:50:00.000Z",
      });

      // Remaining 6 rows are user3..user8 in descending activity order (user9..user12 are truncated)
      expect(summary.recentActiveUsers.slice(4).map((u) => u.email)).toEqual([
        "user3@example.com",
        "user4@example.com",
        "user5@example.com",
        "user6@example.com",
        "user7@example.com",
        "user8@example.com",
      ]);
      expect(summary.recentActiveUsers.some((u) => u.email === "inactive@example.com")).toBe(false);
    });

    it("counts not-logged-in analytics installs and legacy anonymous sync owners without double-counting signed-in installs, and merges them into recentActiveUsers", async () => {
      await ensureAuthSchema(client);
      await ensureSyncSchema(client);

      const insertAnalytics = async (installId: string, loggedIn: 0 | 1, ageMs: number) => {
        const ts = BASE_NOW_MS - ageMs;
        await client.execute({
          sql: `INSERT INTO analytics_events (
                  event_id, install_id, session_id, event_name, feature_key, screen,
                  engagement_time_msec, event_ts_ms, platform, app_version, build_number,
                  logged_in, params_json, received_at
                ) VALUES (?, ?, 1, 'app_open', 'app_open', 'timeline', 500, ?, 'ios', '1.2.0', 42, ?, '{}', ?)`,
          args: [crypto.randomUUID(), installId, ts, loggedIn, new Date(ts).toISOString()],
        });
      };

      // Signed-in user active 20m ago
      await client.execute({
        sql: `INSERT INTO owner_identities (
                provider, provider_sub, owner_id, email, name, picture, created_at, updated_at
              ) VALUES ('google', 'sub-signed', 'owner-signed', 'signed@example.com', NULL, NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
        args: [],
      });
      await client.execute({
        sql: `INSERT INTO auth_sessions (
                token_hash, owner_id, provider, google_sub, device_id, expires_at, created_at, last_used_at
              ) VALUES (?, 'owner-signed', 'google', 'sub-signed', NULL, '2027-03-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', ?)`,
        args: [crypto.randomUUID(), new Date(BASE_NOW_MS - 20 * 60 * 1000).toISOString()],
      });

      // Legacy anonymous sync owner active 10m ago (in 24h, 30d, 90d)
      await client.execute({
        sql: `INSERT INTO sync_devices (
                owner_id, device_id, platform, app_version, build_number, last_sync_at, last_server_seq
              ) VALUES ('legacy-anon-owner', 'dev-legacy', 'ios', '1.2.0', 42, ?, 1)`,
        args: [new Date(BASE_NOW_MS - 10 * 60 * 1000).toISOString()],
      });

      // Anonymous analytics install active 5m ago (only logged_in = 0) -> in 24h, 30d, 90d
      await insertAnalytics("anon-install-24h", 0, 5 * 60 * 1000);
      // Anonymous analytics install active 12d ago (only logged_in = 0) -> in 30d, 90d
      await insertAnalytics("anon-install-30d", 0, 12 * DAY_MS);
      // Anonymous analytics install active 65d ago (only logged_in = 0) -> only in 90d
      await insertAnalytics("anon-install-90d", 0, 65 * DAY_MS);

      // Install that started anonymous (logged_in = 0) and then signed in (logged_in = 1) in 24h -> must NOT be counted as anonymous
      await insertAnalytics("install-converted", 0, 3 * HOUR_MS);
      await insertAnalytics("install-converted", 1, 2 * HOUR_MS);

      // Install that was signed in 40d ago (logged_in = 1) and active signed out 1h ago (logged_in = 0)
      // -> counts as anonymous in 24h and 30d (window-scoped MAX(logged_in) = 0), but NOT in 90d or all-time recentActiveUsers
      await insertAnalytics("install-signed-out-later", 1, 40 * DAY_MS);
      await insertAnalytics("install-signed-out-later", 0, 1 * HOUR_MS);

      const summary = await getDiagnosticsSummary(client, "30d", BASE_NOW_MS);
      expect(() => DiagnosticsSummaryResponseSchema.parse(summary)).not.toThrow();

      // 24h: 1 signed-in + 1 legacy anon sync + 2 anon installs (anon-install-24h, install-signed-out-later) = 4 (anon = 3)
      // 30d: 1 signed-in + 1 legacy anon sync + 3 anon installs = 5 (anon = 4)
      // 90d: 1 signed-in + 1 legacy anon sync + 3 anon installs (install-signed-out-later excluded in 90d) = 5 (anon = 4)
      expect(summary.anonymousUsers).toEqual({ last24h: 3, last30d: 4, last90d: 4 });
      expect(summary.activeUsers).toEqual({ last24h: 4, last30d: 5, last90d: 5 });
      expect(summary.activeInstalls).toEqual({ last24h: 3, last30d: 4, last90d: 5 });

      // recentActiveUsers merges signed-in, legacy anon sync, and anon installs in descending lastActiveAt order,
      // excluding install-converted and install-signed-out-later because both recorded logged_in = 1.
      expect(summary.recentActiveUsers).toEqual([
        {
          email: null,
          userId: "anon-install-24h",
          provider: "anonymous",
          lastActiveAt: new Date(BASE_NOW_MS - 5 * 60 * 1000).toISOString(),
        },
        {
          email: null,
          userId: "legacy-anon-owner",
          provider: "anonymous",
          lastActiveAt: new Date(BASE_NOW_MS - 10 * 60 * 1000).toISOString(),
        },
        {
          email: "signed@example.com",
          userId: "owner-signed",
          provider: "google",
          lastActiveAt: new Date(BASE_NOW_MS - 20 * 60 * 1000).toISOString(),
        },
        {
          email: null,
          userId: "anon-install-30d",
          provider: "anonymous",
          lastActiveAt: new Date(BASE_NOW_MS - 12 * DAY_MS).toISOString(),
        },
        {
          email: null,
          userId: "anon-install-90d",
          provider: "anonymous",
          lastActiveAt: new Date(BASE_NOW_MS - 65 * DAY_MS).toISOString(),
        },
      ]);

      // Add 7 more anonymous installs (12 total eligible mixed rows) to verify the merged list caps at 10
      for (let i = 1; i <= 7; i++) {
        await insertAnalytics(`anon-extra-${i}`, 0, (25 + i) * 60 * 1000);
      }
      const cappedSummary = await getDiagnosticsSummary(client, "30d", BASE_NOW_MS);
      expect(cappedSummary.recentActiveUsers).toHaveLength(10);
      expect(cappedSummary.recentActiveUsers.map((u) => u.userId)).toEqual([
        "anon-install-24h",
        "legacy-anon-owner",
        "owner-signed",
        "anon-extra-1",
        "anon-extra-2",
        "anon-extra-3",
        "anon-extra-4",
        "anon-extra-5",
        "anon-extra-6",
        "anon-extra-7",
      ]);
    });

    it("aggregates ai_usage_events and ai_credit_ledger into aiUsage cost & profit math", async () => {
      // Trial phase: 2 snaps using free credits, 1 out-of-credits rejection, $0 revenue
      await deductAiCredit(client, "owner-trial", "food_photo_snap", undefined, new Date(BASE_NOW_MS - HOUR_MS));
      await deductAiCredit(client, "owner-trial", "food_photo_snap", undefined, new Date(BASE_NOW_MS - 30 * 60 * 1000));

      await recordAiUsageEvent(
        client,
        {
          feature: "food_photo",
          model: "gemini-4-hydrogen",
          inputTokens: 1200,
          outputTokens: 400,
          cachedTokens: 0,
          estimatedCostUsd: 0.00136,
          durationMs: 1450,
          status: "success",
        },
        BASE_NOW_MS - HOUR_MS,
      );
      await recordAiUsageEvent(
        client,
        {
          feature: "food_photo",
          model: "gemini-4-hydrogen",
          inputTokens: 1000,
          outputTokens: 300,
          cachedTokens: 100,
          estimatedCostUsd: 0.00104,
          durationMs: 1200,
          status: "success",
        },
        BASE_NOW_MS - 30 * 60 * 1000,
      );
      await recordAiUsageEvent(
        client,
        {
          feature: "food_photo",
          model: "gemini-4-hydrogen",
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          estimatedCostUsd: 0,
          durationMs: 0,
          status: "insufficient_credits",
        },
        BASE_NOW_MS - 15 * 60 * 1000,
      );

      const trialSummary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(trialSummary.aiUsage).toBeDefined();
      const trialAi = trialSummary.aiUsage!;
      expect(trialAi.requests).toBe(2);
      expect(trialAi.successCount).toBe(2);
      expect(trialAi.errorCount).toBe(0);
      expect(trialAi.insufficientCreditsCount).toBe(1);
      expect(trialAi.creditsSpent).toBe(2);
      expect(trialAi.inputTokens).toBe(2200);
      expect(trialAi.outputTokens).toBe(700);
      expect(trialAi.cachedTokens).toBe(100);
      expect(trialAi.estimatedCostUsd).toBe(0.0024);
      expect(trialAi.avgCostPerRequestUsd).toBe(0.0012);
      expect(trialAi.grossRevenueUsd).toBe(0);
      expect(trialAi.netRevenueUsd).toBe(0);
      expect(trialAi.netProfitUsd).toBe(-0.0024);
      // Unit economics: $0.05 * (1 - 0.15) = $0.0425 net/snap; unit profit = 0.0425 - 0.0012 = 0.0413
      expect(trialAi.unitNetRevenueUsd).toBe(0.0425);
      expect(trialAi.unitProfitUsd).toBe(0.0413);
      expect(trialAi.unitMarginPct).toBeCloseTo(97.18, 2);
      expect(trialAi.byModel).toHaveLength(1);
      expect(trialAi.byModel[0]?.model).toBe("gemini-4-hydrogen");

      // Paid phase: add a credit pack purchase with $5.00 gross revenue
      await grantAiCredits(client, "owner-trial", 100, "purchase_pack", {
        refId: "pack-order-1",
        revenueUsd: 5.0,
        now: new Date(BASE_NOW_MS - 10 * 60 * 1000),
      });

      const paidSummary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      const paidAi = paidSummary.aiUsage!;
      expect(paidAi.grossRevenueUsd).toBe(5);
      // Net revenue = 5.0 * 0.85 = 4.25; Net profit = 4.25 - 0.0024 = 4.2476
      expect(paidAi.netRevenueUsd).toBe(4.25);
      expect(paidAi.netProfitUsd).toBe(4.2476);
      expect(paidAi.netProfitUsd).toBeGreaterThan(0);
    });

    it("subtracts refunded credits from creditsSpent and does not dilute avgCostPerRequestUsd with $0 errors", async () => {
      // 2 snaps deducted, 1 refunded -> net creditsSpent must be 1
      await deductAiCredit(client, "owner-net", "food_photo_snap", "snap:1", new Date(BASE_NOW_MS - HOUR_MS));
      await deductAiCredit(client, "owner-net", "food_photo_snap", "snap:2", new Date(BASE_NOW_MS - 30 * 60 * 1000));
      await refundAiCredit(
        client,
        "owner-net",
        "refund_upstream_error",
        "refund:2",
        new Date(BASE_NOW_MS - 29 * 60 * 1000),
      );

      // 1 successful request ($0.0020) + 3 $0 upstream errors -> avgCostPerRequestUsd must stay $0.0020 (divided by successCount=1)
      await recordAiUsageEvent(
        client,
        {
          feature: "food_photo",
          model: "gemini-4-hydrogen",
          inputTokens: 1000,
          outputTokens: 680,
          cachedTokens: 0,
          estimatedCostUsd: 0.002,
          durationMs: 1100,
          status: "success",
        },
        BASE_NOW_MS - HOUR_MS,
      );
      for (let i = 0; i < 3; i++) {
        await recordAiUsageEvent(
          client,
          {
            feature: "food_photo",
            model: "gemini-4-hydrogen",
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            estimatedCostUsd: 0,
            durationMs: 250,
            status: "error",
          },
          BASE_NOW_MS - 20 * 60 * 1000,
        );
      }

      const summary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      const ai = summary.aiUsage!;
      expect(ai.requests).toBe(4);
      expect(ai.successCount).toBe(1);
      expect(ai.errorCount).toBe(3);
      expect(ai.creditsSpent).toBe(1);
      expect(ai.estimatedCostUsd).toBe(0.002);
      expect(ai.avgCostPerRequestUsd).toBe(0.002);
    });

    it("separates free nutrition_label usage from paid food_photo unit economics while keeping total cost & profit accurate", async () => {
      // 1 paid food_photo ($0.0020) + 3 free nutrition_label ($0.0005 each = $0.0015 total)
      await recordAiUsageEvent(
        client,
        {
          feature: "food_photo",
          model: "gemini-4-hydrogen",
          inputTokens: 1000,
          outputTokens: 500,
          cachedTokens: 0,
          estimatedCostUsd: 0.002,
          durationMs: 1200,
          status: "success",
        },
        BASE_NOW_MS - HOUR_MS,
      );
      for (let i = 0; i < 3; i++) {
        await recordAiUsageEvent(
          client,
          {
            feature: "nutrition_label",
            model: "gemini-4-hydrogen",
            inputTokens: 600,
            outputTokens: 120,
            cachedTokens: 0,
            estimatedCostUsd: 0.0005,
            durationMs: 800,
            status: "success",
          },
          BASE_NOW_MS - (30 - i) * 60 * 1000,
        );
      }

      const summary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      const ai = summary.aiUsage!;
      // Totals include both features
      expect(ai.requests).toBe(4);
      expect(ai.successCount).toBe(4);
      expect(ai.estimatedCostUsd).toBe(0.0035);
      expect(ai.netProfitUsd).toBe(-0.0035);
      // Paid-snap unit economics reflect food_photo only ($0.0020, NOT $0.0035 / 4 = $0.000875)
      expect(ai.avgCostPerRequestUsd).toBe(0.002);
      expect(ai.unitProfitUsd).toBe(0.0405);
      // Per-feature breakdown exposes both features transparently
      expect(ai.byFeature).toEqual([
        {
          feature: "food_photo",
          requests: 1,
          successCount: 1,
          errorCount: 0,
          inputTokens: 1000,
          outputTokens: 500,
          cachedTokens: 0,
          estimatedCostUsd: 0.002,
        },
        {
          feature: "nutrition_label",
          requests: 3,
          successCount: 3,
          errorCount: 0,
          inputTokens: 1800,
          outputTokens: 360,
          cachedTokens: 0,
          estimatedCostUsd: 0.0015,
        },
      ]);
    });
  });

  describe("unrecognised barcodes", () => {
    it("upserts misses incrementing miss_count, preserves first_seen_at, updates last_seen_at, and ignores invalid codes", async () => {
      expect(await recordUnrecognisedBarcode(client, "123", BASE_NOW_MS)).toBe(false);
      expect(await recordUnrecognisedBarcode(client, "abc-xyz", BASE_NOW_MS)).toBe(false);
      expect(await recordUnrecognisedBarcode(client, "9".repeat(33), BASE_NOW_MS)).toBe(false);

      const firstMs = BASE_NOW_MS - 3 * HOUR_MS;
      const secondMs = BASE_NOW_MS - HOUR_MS;
      expect(await recordUnrecognisedBarcode(client, "5900-1234 56789", firstMs)).toBe(true);
      expect(await recordUnrecognisedBarcode(client, "5900123456789", secondMs)).toBe(true);

      const rows = await client.execute(
        "SELECT barcode, miss_count, first_seen_at, last_seen_at FROM unrecognised_barcodes",
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]).toEqual({
        barcode: "5900123456789",
        miss_count: 2,
        first_seen_at: new Date(firstMs).toISOString(),
        last_seen_at: new Date(secondMs).toISOString(),
      });
    });

    it("canonicalizes 12-digit UPC-A and 0-prefixed 13-digit EAN-13 into one row and resolves equivalents", async () => {
      await recordUnrecognisedBarcode(client, "5900123456789", BASE_NOW_MS - HOUR_MS);
      await recordUnrecognisedBarcode(client, "012345678905", BASE_NOW_MS - 2 * HOUR_MS);
      await recordUnrecognisedBarcode(client, "0012345678905", BASE_NOW_MS - HOUR_MS);
      await recordUnrecognisedBarcode(client, "0765432109876", BASE_NOW_MS - HOUR_MS);

      const beforeResolve = await client.execute(
        "SELECT barcode, miss_count FROM unrecognised_barcodes ORDER BY barcode ASC",
      );
      expect(beforeResolve.rows).toEqual([
        { barcode: "0012345678905", miss_count: 2 },
        { barcode: "0765432109876", miss_count: 1 },
        { barcode: "5900123456789", miss_count: 1 },
      ]);

      expect(await resolveUnrecognisedBarcode(client, "123")).toBe(0);
      expect(await resolveUnrecognisedBarcode(client, "1".repeat(33))).toBe(0);
      // Non-existent barcode returns 0 without deleting anything
      expect(await resolveUnrecognisedBarcode(client, "5909999999998")).toBe(0);

      // Exact delete
      expect(await resolveUnrecognisedBarcode(client, "5900123456789")).toBe(1);
      // 12-digit UPC-A resolves the canonical 0-prefixed 13-digit row
      expect(await resolveUnrecognisedBarcode(client, "012345678905")).toBe(1);
      // 12-digit equivalent resolves 0-prefixed 13-digit row
      expect(await resolveUnrecognisedBarcode(client, "765432109876")).toBe(1);

      const remaining = await client.execute("SELECT barcode FROM unrecognised_barcodes");
      expect(remaining.rows).toHaveLength(0);
    });

    it("enforces maxRows safety cap by evicting lowest miss_count then oldest last_seen_at while protecting the just-written row", async () => {
      // Barcode 1 has 2 misses (older) — should be protected over 1-miss rows
      await recordUnrecognisedBarcode(client, "5900000000001", BASE_NOW_MS - 5 * HOUR_MS, 2);
      await recordUnrecognisedBarcode(client, "5900000000001", BASE_NOW_MS - 4 * HOUR_MS, 2);
      // Barcode 2 has 1 miss (newer than barcode 1)
      await recordUnrecognisedBarcode(client, "5900000000002", BASE_NOW_MS - 2 * HOUR_MS, 2);
      // Insert barcode 3 (1 miss, newest) with cap=2 -> barcode 2 (1 miss, older) is evicted; barcode 1 (2 misses) and barcode 3 (just written) stay
      await recordUnrecognisedBarcode(client, "5900000000003", BASE_NOW_MS - HOUR_MS, 2);

      const remaining = await client.execute(
        "SELECT barcode, miss_count FROM unrecognised_barcodes ORDER BY barcode ASC",
      );
      expect(remaining.rows).toEqual([
        { barcode: "5900000000001", miss_count: 2 },
        { barcode: "5900000000003", miss_count: 1 },
      ]);
    });

    it("is exempt from pruneDiagnosticsTables 30-day TTL pruning", async () => {
      const oldMs = BASE_NOW_MS - 120 * DAY_MS;
      await recordUnrecognisedBarcode(client, "5909999999999", oldMs);

      await pruneDiagnosticsTables(client, BASE_NOW_MS, {
        analyticsRetentionDays: 100,
        diagnosticsRetentionDays: 30,
        maxRows: 10,
      });

      const remaining = await client.execute("SELECT barcode, miss_count FROM unrecognised_barcodes");
      expect(remaining.rows).toEqual([{ barcode: "5909999999999", miss_count: 1 }]);
    });

    it("ranks by miss_count DESC, last_seen_at DESC, caps items at 100, computes seenInWindowCount per window, and excludes active curated_foods barcodes", async () => {
      // Top missed barcode (3 misses, recent)
      await recordUnrecognisedBarcode(client, "5900000000101", BASE_NOW_MS - 5 * DAY_MS);
      await recordUnrecognisedBarcode(client, "5900000000101", BASE_NOW_MS - 2 * DAY_MS);
      await recordUnrecognisedBarcode(client, "5900000000101", BASE_NOW_MS - 2 * HOUR_MS);

      // Tie on miss_count (2 misses): newer last_seen_at should rank ahead of older
      await recordUnrecognisedBarcode(client, "5900000000102", BASE_NOW_MS - 10 * DAY_MS);
      await recordUnrecognisedBarcode(client, "5900000000102", BASE_NOW_MS - 4 * HOUR_MS);
      await recordUnrecognisedBarcode(client, "5900000000103", BASE_NOW_MS - 20 * DAY_MS);
      await recordUnrecognisedBarcode(client, "5900000000103", BASE_NOW_MS - 15 * DAY_MS);

      // Seen 60 days ago (in 90d window, not 24h or 30d)
      await recordUnrecognisedBarcode(client, "5900000000104", BASE_NOW_MS - 60 * DAY_MS);

      // Seen 120 days ago (outside 90d window, still counted in uniqueCount & totalMisses)
      await recordUnrecognisedBarcode(client, "5900000000105", BASE_NOW_MS - 120 * DAY_MS);

      // Active curated food exact match -> must be excluded
      await recordUnrecognisedBarcode(client, "5900000000201", BASE_NOW_MS - HOUR_MS);
      await upsertCuratedFood(client, {
        id: "curated-exact",
        name: "Curated Exact",
        barcode: "5900000000201",
        per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
      });

      // Active curated food 12-digit UPC-A -> must exclude 0-prefixed 13-digit EAN-13 miss
      await recordUnrecognisedBarcode(client, "012345678905", BASE_NOW_MS - HOUR_MS);
      await recordUnrecognisedBarcode(client, "0012345678905", BASE_NOW_MS - HOUR_MS);
      await upsertCuratedFood(client, {
        id: "curated-upc",
        name: "Curated UPC",
        barcode: "012345678905",
        per100g: { kcal: 120, protein: 8, fat: 4, carbs: 12 },
      });

      // Archived curated food -> must remain visible in unrecognised barcodes
      await recordUnrecognisedBarcode(client, "5900000000202", BASE_NOW_MS - 3 * HOUR_MS);
      await upsertCuratedFood(client, {
        id: "curated-archived",
        name: "Curated Archived",
        barcode: "5900000000202",
        per100g: { kcal: 90, protein: 5, fat: 3, carbs: 10 },
      });
      await archiveCuratedFood(client, "curated-archived");

      const summary24h = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(() => DiagnosticsSummaryResponseSchema.parse(summary24h)).not.toThrow();
      expect(summary24h.unrecognisedBarcodes.uniqueCount).toBe(6);
      expect(summary24h.unrecognisedBarcodes.totalMisses).toBe(10); // 3 + 2 + 2 + 1 + 1 + 1
      expect(summary24h.unrecognisedBarcodes.seenInWindowCount).toBe(3); // 101, 102, 202
      expect(summary24h.unrecognisedBarcodes.items.map((row) => row.barcode)).toEqual([
        "5900000000101",
        "5900000000102",
        "5900000000103",
        "5900000000202",
        "5900000000104",
        "5900000000105",
      ]);

      const summary30d = await getDiagnosticsSummary(client, "30d", BASE_NOW_MS);
      expect(summary30d.unrecognisedBarcodes.seenInWindowCount).toBe(4); // + 103

      const summary90d = await getDiagnosticsSummary(client, "90d", BASE_NOW_MS);
      expect(summary90d.unrecognisedBarcodes.seenInWindowCount).toBe(5); // + 104

      // Add 100 more unique barcodes so total unresolved = 106 -> items capped at 100, counts stay exact
      for (let i = 0; i < 100; i++) {
        const code = `5901000000${String(i).padStart(3, "0")}`;
        await recordUnrecognisedBarcode(client, code, BASE_NOW_MS - (50 + i) * HOUR_MS);
      }

      const cappedSummary = await getDiagnosticsSummary(client, "30d", BASE_NOW_MS);
      expect(() => DiagnosticsSummaryResponseSchema.parse(cappedSummary)).not.toThrow();
      expect(cappedSummary.unrecognisedBarcodes.uniqueCount).toBe(106);
      expect(cappedSummary.unrecognisedBarcodes.totalMisses).toBe(110);
      expect(cappedSummary.unrecognisedBarcodes.items).toHaveLength(100);
      expect(cappedSummary.unrecognisedBarcodes.items[0]?.barcode).toBe("5900000000101");
      expect(cappedSummary.unrecognisedBarcodes.items[1]?.barcode).toBe("5900000000102");
      expect(cappedSummary.unrecognisedBarcodes.items[2]?.barcode).toBe("5900000000103");
    });
  });

  describe("topSessionPatterns", () => {
    const insertEvent = async (params: {
      installId: string;
      sessionId: number;
      sequenceIndex?: number | null;
      eventName: string;
      featureKey?: string;
      screen?: string | null;
      paramsJson?: string;
      eventTsMs: number;
    }) => {
      await client.execute({
        sql: `INSERT INTO analytics_events (
                event_id, install_id, session_id, sequence_index, event_name, feature_key, screen,
                engagement_time_msec, event_ts_ms, platform, app_version, build_number,
                logged_in, params_json, received_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          crypto.randomUUID(),
          params.installId,
          params.sessionId,
          params.sequenceIndex ?? null,
          params.eventName,
          params.featureKey ?? params.eventName,
          params.screen ?? null,
          500,
          params.eventTsMs,
          "ios",
          "1.2.0",
          42,
          1,
          params.paramsJson ?? "{}",
          new Date(params.eventTsMs).toISOString(),
        ],
      });
    };

    it("reconstructs the worked example: excludes noise, collapses consecutive steps, and computes per-step & terminal durations", async () => {
      const baseTs = BASE_NOW_MS - HOUR_MS;

      // Session 1 (Install A): worked example from spec
      // 0s app_open -> 1s screen_view(dashboard) -> 6s screen_view(timeline) -> 10s food_search -> 14s food_search -> 22s food_entry_add(search) -> 23s sync_complete
      await insertEvent({
        installId: "inst-a",
        sessionId: 1001,
        sequenceIndex: 0,
        eventName: "app_open",
        eventTsMs: baseTs,
      });
      await insertEvent({
        installId: "inst-a",
        sessionId: 1001,
        sequenceIndex: 1,
        eventName: "screen_view",
        screen: "dashboard",
        paramsJson: JSON.stringify({ screen_id: "dashboard" }),
        eventTsMs: baseTs + 1_000,
      });
      await insertEvent({
        installId: "inst-a",
        sessionId: 1001,
        sequenceIndex: 2,
        eventName: "screen_view",
        screen: "timeline",
        paramsJson: JSON.stringify({ screen_id: "timeline" }),
        eventTsMs: baseTs + 6_000,
      });
      await insertEvent({
        installId: "inst-a",
        sessionId: 1001,
        sequenceIndex: 3,
        eventName: "food_search",
        eventTsMs: baseTs + 10_000,
      });
      await insertEvent({
        installId: "inst-a",
        sessionId: 1001,
        sequenceIndex: 4,
        eventName: "food_search",
        eventTsMs: baseTs + 14_000,
      });
      await insertEvent({
        installId: "inst-a",
        sessionId: 1001,
        sequenceIndex: 5,
        eventName: "food_entry_add",
        featureKey: "food_entry_add:search",
        paramsJson: JSON.stringify({ source: "search" }),
        eventTsMs: baseTs + 22_000,
      });
      await insertEvent({
        installId: "inst-a",
        sessionId: 1001,
        sequenceIndex: 6,
        eventName: "sync_complete",
        eventTsMs: baseTs + 23_000,
      });

      // Session 2 (Install B): multi-event terminal run (food_entry_add:recents x2 spanning 7s) + sync_error noise
      await insertEvent({
        installId: "inst-b",
        sessionId: 2001,
        sequenceIndex: 0,
        eventName: "screen_view",
        paramsJson: JSON.stringify({ screen_id: "settings_sync" }),
        eventTsMs: baseTs + 1_000,
      });
      await insertEvent({
        installId: "inst-b",
        sessionId: 2001,
        sequenceIndex: 1,
        eventName: "sync_error",
        eventTsMs: baseTs + 2_000,
      });
      await insertEvent({
        installId: "inst-b",
        sessionId: 2001,
        sequenceIndex: 2,
        eventName: "food_entry_add",
        featureKey: "food_entry_add:recents",
        eventTsMs: baseTs + 5_000,
      });
      await insertEvent({
        installId: "inst-b",
        sessionId: 2001,
        sequenceIndex: 3,
        eventName: "food_entry_add",
        featureKey: "food_entry_add:recents",
        eventTsMs: baseTs + 12_000,
      });

      const summary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(() => DiagnosticsSummaryResponseSchema.parse(summary)).not.toThrow();

      const patterns = summary.topSessionPatterns ?? [];
      expect(patterns).toHaveLength(2);

      const workedKey = JSON.stringify(["screen:dashboard", "screen:timeline", "food_search", "food_entry_add:search"]);
      const worked = patterns.find((p) => p.patternKey === workedKey);
      expect(worked).toEqual({
        patternKey: workedKey,
        uniqueUsers: 1,
        sessionCount: 1,
        pctOfSessions: 50,
        medianTotalDurationMs: 21_000,
        steps: [
          {
            key: "screen:dashboard",
            label: "Dashboard",
            kind: "screen",
            medianDurationMs: 5_000,
            avgDurationMs: 5_000,
          },
          {
            key: "screen:timeline",
            label: "Timeline",
            kind: "screen",
            medianDurationMs: 4_000,
            avgDurationMs: 4_000,
          },
          {
            key: "food_search",
            label: "Polish Food Search",
            kind: "action",
            medianDurationMs: 12_000,
            avgDurationMs: 12_000,
          },
          {
            key: "food_entry_add:search",
            label: "Add Food (Search)",
            kind: "action",
            medianDurationMs: null,
            avgDurationMs: null,
          },
        ],
      });

      const multiTerminalKey = JSON.stringify(["screen:settings_sync", "food_entry_add:recents"]);
      const multiTerminal = patterns.find((p) => p.patternKey === multiTerminalKey);
      expect(multiTerminal).toEqual({
        patternKey: multiTerminalKey,
        uniqueUsers: 1,
        sessionCount: 1,
        pctOfSessions: 50,
        medianTotalDurationMs: 11_000,
        steps: [
          {
            key: "screen:settings_sync",
            label: "Settings: Sync",
            kind: "screen",
            medianDurationMs: 4_000,
            avgDurationMs: 4_000,
          },
          {
            key: "food_entry_add:recents",
            label: "Add Food (Recents)",
            kind: "action",
            medianDurationMs: 7_000,
            avgDurationMs: 7_000,
          },
        ],
      });
    });

    it("ranks patterns by uniqueUsers DESC, sessionCount DESC, patternKey ASC and caps at top 10", async () => {
      const baseTs = BASE_NOW_MS - HOUR_MS;

      // Pattern A: 3 distinct users, 3 sessions
      for (let u = 1; u <= 3; u++) {
        await insertEvent({
          installId: `user-a-${u}`,
          sessionId: 100 + u,
          sequenceIndex: 0,
          eventName: "screen_view",
          paramsJson: JSON.stringify({ screen_id: "dashboard" }),
          eventTsMs: baseTs + u * 1_000,
        });
      }

      // Pattern B: 2 distinct users, 4 sessions (ranks ahead of Pattern C which has 2 users, 2 sessions)
      for (const [u, s] of [
        [1, 1],
        [1, 2],
        [1, 3],
        [2, 1],
      ] as const) {
        await insertEvent({
          installId: `user-b-${u}`,
          sessionId: 200 + s,
          sequenceIndex: 0,
          eventName: "screen_view",
          paramsJson: JSON.stringify({ screen_id: "timeline" }),
          eventTsMs: baseTs + s * 1_000,
        });
      }

      // Pattern C & D: both 2 distinct users, 2 sessions -> tie-broken by patternKey ASC ("barcode_scan" < "weight_log")
      for (let u = 1; u <= 2; u++) {
        await insertEvent({
          installId: `user-c-${u}`,
          sessionId: 300 + u,
          sequenceIndex: 0,
          eventName: "weight_log",
          eventTsMs: baseTs + u * 1_000,
        });
        await insertEvent({
          installId: `user-d-${u}`,
          sessionId: 400 + u,
          sequenceIndex: 0,
          eventName: "barcode_scan",
          eventTsMs: baseTs + u * 1_000,
        });
      }

      // Add 8 more distinct 1-user patterns (total 12 patterns -> must cap at 10)
      for (let i = 1; i <= 8; i++) {
        await insertEvent({
          installId: `user-extra-${i}`,
          sessionId: 500 + i,
          sequenceIndex: 0,
          eventName: "screen_view",
          paramsJson: JSON.stringify({ screen_id: `custom_screen_${String(i).padStart(2, "0")}` }),
          eventTsMs: baseTs + i * 1_000,
        });
      }

      const summary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(() => DiagnosticsSummaryResponseSchema.parse(summary)).not.toThrow();

      const patterns = summary.topSessionPatterns ?? [];
      expect(patterns).toHaveLength(10);
      expect(patterns.slice(0, 4).map((p) => [p.patternKey, p.uniqueUsers, p.sessionCount])).toEqual([
        [JSON.stringify(["screen:dashboard"]), 3, 3],
        [JSON.stringify(["screen:timeline"]), 2, 4],
        [JSON.stringify(["barcode_scan"]), 2, 2],
        [JSON.stringify(["weight_log"]), 2, 2],
      ]);
      // Remaining 6 slots are the alphabetically first 6 of custom_screen_01..08
      expect(patterns.slice(4).map((p) => p.patternKey)).toEqual([
        JSON.stringify(["screen:custom_screen_01"]),
        JSON.stringify(["screen:custom_screen_02"]),
        JSON.stringify(["screen:custom_screen_03"]),
        JSON.stringify(["screen:custom_screen_04"]),
        JSON.stringify(["screen:custom_screen_05"]),
        JSON.stringify(["screen:custom_screen_06"]),
      ]);
      expect(patterns[4]?.steps[0]?.label).toBe("Custom Screen 01");
    });

    it("caps journey length at 8 collapsed steps", async () => {
      const baseTs = BASE_NOW_MS - HOUR_MS;
      const events: Array<{ eventName: string; featureKey?: string; screenId?: string }> = [
        { eventName: "screen_view", screenId: "dashboard" },
        { eventName: "screen_view", screenId: "timeline" },
        { eventName: "food_search" },
        { eventName: "food_entry_add", featureKey: "food_entry_add:search" },
        { eventName: "food_entry_edit" },
        { eventName: "screen_view", screenId: "plan" },
        { eventName: "goal_plan_save" },
        { eventName: "weight_log" },
        { eventName: "csv_export" }, // 9th step -> truncated
        { eventName: "auth_sign_out" }, // 10th step -> truncated
      ];

      for (const [idx, ev] of events.entries()) {
        await insertEvent({
          installId: "inst-long",
          sessionId: 9001,
          sequenceIndex: idx,
          eventName: ev.eventName,
          featureKey: ev.featureKey ?? ev.eventName,
          paramsJson: ev.screenId ? JSON.stringify({ screen_id: ev.screenId }) : "{}",
          eventTsMs: baseTs + idx * 2_000,
        });
      }

      const summary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(() => DiagnosticsSummaryResponseSchema.parse(summary)).not.toThrow();
      expect(summary.topSessionPatterns).toHaveLength(1);
      const pattern = summary.topSessionPatterns![0]!;
      expect(pattern.steps).toHaveLength(8);
      expect(pattern.steps.map((s) => s.key)).toEqual([
        "screen:dashboard",
        "screen:timeline",
        "food_search",
        "food_entry_add:search",
        "food_entry_edit",
        "screen:plan",
        "goal_plan_save",
        "weight_log",
      ]);
      // Total duration covers only the 8 kept steps (0s to 14s = 14_000ms), while the 8th step keeps its real duration to step 9 (2_000ms).
      expect(pattern.medianTotalDurationMs).toBe(14_000);
      expect(pattern.steps[7]?.medianDurationMs).toBe(2_000);
      expect(pattern.steps[7]?.avgDurationMs).toBe(2_000);
    });

    it("clamps outlier step and total session durations at 30 minutes (1_800_000 ms)", async () => {
      const baseTs = BASE_NOW_MS - 3 * HOUR_MS;
      await insertEvent({
        installId: "inst-outlier",
        sessionId: 7001,
        sequenceIndex: 0,
        eventName: "screen_view",
        paramsJson: JSON.stringify({ screen_id: "dashboard" }),
        eventTsMs: baseTs,
      });
      await insertEvent({
        installId: "inst-outlier",
        sessionId: 7001,
        sequenceIndex: 1,
        eventName: "barcode_scan",
        eventTsMs: baseTs + 2 * HOUR_MS, // 2 hours later -> clamped to 30m
      });

      const summary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(summary.topSessionPatterns).toHaveLength(1);
      const pattern = summary.topSessionPatterns![0]!;
      expect(pattern.medianTotalDurationMs).toBe(1_800_000);
      expect(pattern.steps[0]?.medianDurationMs).toBe(1_800_000);
      expect(pattern.steps[0]?.avgDurationMs).toBe(1_800_000);
      expect(pattern.steps[1]?.medianDurationMs).toBeNull();
    });

    it("respects the selected window (24h vs 30d vs 90d) and returns [] for noise-only sessions", async () => {
      // Noise-only session in 24h (should be excluded completely)
      await insertEvent({
        installId: "inst-noise",
        sessionId: 1,
        sequenceIndex: 0,
        eventName: "app_open",
        eventTsMs: BASE_NOW_MS - HOUR_MS,
      });
      await insertEvent({
        installId: "inst-noise",
        sessionId: 1,
        sequenceIndex: 1,
        eventName: "sync_complete",
        eventTsMs: BASE_NOW_MS - HOUR_MS + 500,
      });

      // Empty in 24h because only noise exists
      const summary24hEmpty = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(summary24hEmpty.topSessionPatterns).toEqual([]);

      // Session 10 days ago (in 30d & 90d, not 24h)
      await insertEvent({
        installId: "inst-30d",
        sessionId: 2,
        sequenceIndex: 0,
        eventName: "weight_log",
        eventTsMs: BASE_NOW_MS - 10 * DAY_MS,
      });

      // Session 60 days ago (only in 90d)
      await insertEvent({
        installId: "inst-90d",
        sessionId: 3,
        sequenceIndex: 0,
        eventName: "csv_export",
        eventTsMs: BASE_NOW_MS - 60 * DAY_MS,
      });

      const summary24h = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(summary24h.topSessionPatterns).toEqual([]);

      const summary30d = await getDiagnosticsSummary(client, "30d", BASE_NOW_MS);
      expect(summary30d.topSessionPatterns?.map((p) => p.patternKey)).toEqual([JSON.stringify(["weight_log"])]);

      const summary90d = await getDiagnosticsSummary(client, "90d", BASE_NOW_MS);
      expect(summary90d.topSessionPatterns?.map((p) => p.patternKey)).toEqual([
        JSON.stringify(["csv_export"]),
        JSON.stringify(["weight_log"]),
      ]);
    });

    it("orders legacy rows with null sequence_index by event_ts_ms ASC", async () => {
      const baseTs = BASE_NOW_MS - HOUR_MS;
      // Insert out of timestamp order with sequence_index = null
      await insertEvent({
        installId: "inst-legacy",
        sessionId: 4001,
        sequenceIndex: null,
        eventName: "food_search",
        eventTsMs: baseTs + 10_000,
      });
      await insertEvent({
        installId: "inst-legacy",
        sessionId: 4001,
        sequenceIndex: null,
        eventName: "screen_view",
        screen: "timeline",
        paramsJson: "not-valid-json",
        eventTsMs: baseTs + 2_000,
      });

      const summary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(summary.topSessionPatterns).toHaveLength(1);
      const pattern = summary.topSessionPatterns![0]!;
      expect(pattern.patternKey).toBe(JSON.stringify(["screen:timeline", "food_search"]));
      expect(pattern.medianTotalDurationMs).toBe(8_000);
      expect(pattern.steps[0]).toMatchObject({
        key: "screen:timeline",
        label: "Timeline",
        kind: "screen",
        medianDurationMs: 8_000,
      });
      expect(pattern.steps[1]).toMatchObject({
        key: "food_search",
        label: "Polish Food Search",
        kind: "action",
        medianDurationMs: null,
      });
    });

    it("handles prototype-property screen_ids and delimiter characters without crashing or colliding", async () => {
      const baseTs = BASE_NOW_MS - HOUR_MS;
      const installA = "11111111-1111-4111-8111-111111111111";
      const installB = "22222222-2222-4222-8222-222222222222";
      const installC = "33333333-3333-4333-8333-333333333333";

      await ingestAnalyticsBatch(
        client,
        {
          schemaVersion: 1,
          install_id: installA,
          consent: { analytics: true, version: 1 },
          user_properties: { platform: "ios", app_version: "1.0.0", build: 1, logged_in: true },
          events: [
            {
              id: "screen_view",
              event_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
              timestamp: baseTs,
              session_id: 5001,
              sequence_index: 0,
              engagement_time_msec: 100,
              params: { screen_id: "constructor" },
            },
          ],
        },
        BASE_NOW_MS,
      );

      // Session B has a single screen_id containing ">screen:"; Session C has two separate screens "a" then "b".
      await ingestAnalyticsBatch(
        client,
        {
          schemaVersion: 1,
          install_id: installB,
          consent: { analytics: true, version: 1 },
          user_properties: { platform: "android", app_version: "1.0.0", build: 1, logged_in: true },
          events: [
            {
              id: "screen_view",
              event_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
              timestamp: baseTs,
              session_id: 5002,
              sequence_index: 0,
              engagement_time_msec: 100,
              params: { screen_id: "a>screen:b" },
            },
          ],
        },
        BASE_NOW_MS,
      );

      await ingestAnalyticsBatch(
        client,
        {
          schemaVersion: 1,
          install_id: installC,
          consent: { analytics: true, version: 1 },
          user_properties: { platform: "android", app_version: "1.0.0", build: 1, logged_in: true },
          events: [
            {
              id: "screen_view",
              event_id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
              timestamp: baseTs,
              session_id: 5003,
              sequence_index: 0,
              engagement_time_msec: 100,
              params: { screen_id: "a" },
            },
            {
              id: "screen_view",
              event_id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc2",
              timestamp: baseTs + 4_000,
              session_id: 5003,
              sequence_index: 1,
              engagement_time_msec: 200,
              params: { screen_id: "b" },
            },
          ],
        },
        BASE_NOW_MS,
      );

      const summary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(() => DiagnosticsSummaryResponseSchema.parse(summary)).not.toThrow();

      const patterns = summary.topSessionPatterns ?? [];
      expect(patterns).toHaveLength(3);

      const ctorPattern = patterns.find((p) => p.patternKey === JSON.stringify(["screen:constructor"]));
      expect(ctorPattern?.steps[0]?.label).toBe("Constructor");

      const singleWeird = patterns.find((p) => p.patternKey === JSON.stringify(["screen:a>screen:b"]));
      const twoStep = patterns.find((p) => p.patternKey === JSON.stringify(["screen:a", "screen:b"]));
      expect(singleWeird?.steps).toHaveLength(1);
      expect(twoStep?.steps).toHaveLength(2);
      expect(twoStep?.steps[0]?.medianDurationMs).toBe(4_000);
    });

    it("computes distinct median and mean durations across multiple sessions (even session count)", async () => {
      const baseTs = BASE_NOW_MS - HOUR_MS;
      // 4 sessions with step 0 durations [2s, 4s, 6s, 28s] -> median = (4s+6s)/2 = 5_000ms, avg = 40s/4 = 10_000ms
      const step0Durations = [2_000, 4_000, 6_000, 28_000];
      for (const [idx, durMs] of step0Durations.entries()) {
        await insertEvent({
          installId: `inst-med-${idx}`,
          sessionId: 6000 + idx,
          sequenceIndex: 0,
          eventName: "screen_view",
          paramsJson: JSON.stringify({ screen_id: "dashboard" }),
          eventTsMs: baseTs,
        });
        await insertEvent({
          installId: `inst-med-${idx}`,
          sessionId: 6000 + idx,
          sequenceIndex: 1,
          eventName: "weight_log",
          eventTsMs: baseTs + durMs,
        });
      }

      const summary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(summary.topSessionPatterns).toHaveLength(1);
      const pattern = summary.topSessionPatterns![0]!;
      expect(pattern.uniqueUsers).toBe(4);
      expect(pattern.sessionCount).toBe(4);
      expect(pattern.medianTotalDurationMs).toBe(5_000);
      expect(pattern.steps[0]?.medianDurationMs).toBe(5_000);
      expect(pattern.steps[0]?.avgDurationMs).toBe(10_000);
      expect(pattern.steps[1]?.medianDurationMs).toBeNull();
      expect(pattern.steps[1]?.avgDurationMs).toBeNull();
    });

    it("orders by sequence_index ASC before event_ts_ms and places null sequence_index last", async () => {
      const baseTs = BASE_NOW_MS - HOUR_MS;
      // sequence_index 0 has a LATER timestamp than sequence_index 1, and null sequence_index has the EARLIEST timestamp
      await insertEvent({
        installId: "inst-seq",
        sessionId: 8001,
        sequenceIndex: null,
        eventName: "weight_log",
        eventTsMs: baseTs + 1_000,
      });
      await insertEvent({
        installId: "inst-seq",
        sessionId: 8001,
        sequenceIndex: 1,
        eventName: "food_search",
        eventTsMs: baseTs + 5_000,
      });
      await insertEvent({
        installId: "inst-seq",
        sessionId: 8001,
        sequenceIndex: 0,
        eventName: "screen_view",
        paramsJson: JSON.stringify({ screen_id: "timeline" }),
        eventTsMs: baseTs + 8_000,
      });

      const summary = await getDiagnosticsSummary(client, "24h", BASE_NOW_MS);
      expect(summary.topSessionPatterns).toHaveLength(1);
      expect(summary.topSessionPatterns![0]!.steps.map((s) => s.key)).toEqual([
        "screen:timeline",
        "food_search",
        "weight_log",
      ]);
    });
  });
});
