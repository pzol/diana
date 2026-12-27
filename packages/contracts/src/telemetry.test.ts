import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  APP_ANALYTICS_ALLOWED_PARAMS,
  APP_ANALYTICS_EVENT_IDS,
  APP_ANALYTICS_EVENT_SCHEMAS,
  APP_ANALYTICS_FEATURE_CATALOGUE,
  AppAnalyticsBatchRequestSchema,
  deriveAnalyticsFeatureKey,
  isKnownAppAnalyticsEventId,
  looksLikePii,
  OtlpTelemetryRequestSchema,
  sanitizeTelemetryText,
  TELEMETRY_MAX_SPANS_PER_REQUEST,
  toAnalyticsCountBucket,
} from "./telemetry";

describe("app analytics & telemetry contracts", () => {
  it("buckets counts into bounded privacy-safe ranges", () => {
    assert.equal(toAnalyticsCountBucket(-1), "0");
    assert.equal(toAnalyticsCountBucket(0), "0");
    assert.equal(toAnalyticsCountBucket(1), "1");
    assert.equal(toAnalyticsCountBucket(3), "2-5");
    assert.equal(toAnalyticsCountBucket(10), "6-10");
    assert.equal(toAnalyticsCountBucket(42), "11+");
  });

  it("recognizes known event ids and whitelists their parameters", () => {
    assert.equal(isKnownAppAnalyticsEventId("food_entry_add"), true);
    assert.equal(isKnownAppAnalyticsEventId("unknown_event"), false);
    assert.equal(APP_ANALYTICS_ALLOWED_PARAMS.food_entry_add.has("source"), true);
    assert.equal(APP_ANALYTICS_ALLOWED_PARAMS.food_entry_add.has("foodName"), false);
    assert.equal(APP_ANALYTICS_EVENT_IDS.length, Object.keys(APP_ANALYTICS_EVENT_SCHEMAS).length);
  });

  it("maps feature keys consistently with the canonical feature catalogue", () => {
    assert.equal(deriveAnalyticsFeatureKey("food_entry_add", { source: "barcode" }), "food_entry_add:barcode");
    assert.equal(deriveAnalyticsFeatureKey("barcode_scan", { result: "hit" }), "barcode_scan");
    const keys = new Set(APP_ANALYTICS_FEATURE_CATALOGUE.map((f) => f.key));
    assert.equal(keys.size, APP_ANALYTICS_FEATURE_CATALOGUE.length);
    assert.equal(keys.has("food_entry_add:ocr"), true);
    assert.equal(keys.has("nutrition_label_ocr"), true);
  });

  it("validates a well-formed analytics batch request", () => {
    const parsed = AppAnalyticsBatchRequestSchema.safeParse({
      schemaVersion: 1,
      install_id: "11111111-1111-4111-8111-111111111111",
      consent: { analytics: true, version: 1 },
      user_properties: {
        platform: "ios",
        app_version: "1.0.0",
        build: 40,
        logged_in: true,
      },
      events: [
        {
          id: "food_entry_add",
          event_id: "22222222-2222-4222-8222-222222222222",
          timestamp: Date.now(),
          session_id: Math.floor(Date.now() / 1000),
          engagement_time_msec: 1200,
          screen: "timeline",
          params: { source: "recents", item_count: 1 },
        },
      ],
    });
    assert.equal(parsed.success, true);
  });

  it("detects emails, IPs, phones, bearer/JWT tokens, and query strings while exempting UUIDs/hex/ISO dates", () => {
    assert.equal(looksLikePii("user@example.com"), true);
    assert.equal(looksLikePii("192.168.1.42"), true);
    assert.equal(looksLikePii("+48 501 234 567"), true);
    assert.equal(looksLikePii("Bearer eyJhbGciOiJIUzI1NiJ9.abcdefg.hijklmn"), true);
    assert.equal(looksLikePii("eyJhbGciOiJIUzI1NiJ9.payload123.signature456"), true);
    assert.equal(looksLikePii("https://api.example.com/foods?token=secret"), true);
    assert.equal(looksLikePii("11111111-1111-4111-8111-111111111111"), false);
    assert.equal(looksLikePii("4bf92f3577b34da6a3ce929d0e0e4736"), false);
    assert.equal(looksLikePii("2026-12-27T12:00:00.000Z"), false);
    assert.equal(looksLikePii("TypeError: Cannot read properties of undefined"), false);
  });

  it("sanitizes telemetry text by scrubbing tokens, query strings, emails, and IPs", () => {
    const scrubbed = sanitizeTelemetryText(
      "Failed GET https://host/api?token=abc Bearer supersecrettoken123 for user@example.com from 10.0.0.1",
    );
    assert.equal(scrubbed.includes("supersecrettoken123"), false);
    assert.equal(scrubbed.includes("?token=abc"), false);
    assert.equal(scrubbed.includes("user@example.com"), false);
    assert.equal(scrubbed.includes("10.0.0.1"), false);
    assert.equal(
      sanitizeTelemetryText("JSON Parse error: Unexpected token: <"),
      "JSON Parse error: Unexpected token: <",
    );
  });

  it("requires at least one signal and enforces total spans per request cap", () => {
    assert.equal(OtlpTelemetryRequestSchema.safeParse({}).success, false);
    assert.equal(
      OtlpTelemetryRequestSchema.safeParse({
        resourceLogs: [
          {
            scopeLogs: [
              {
                logRecords: [
                  {
                    severityNumber: 17,
                    severityText: "ERROR",
                    body: { stringValue: "TypeError: boom" },
                  },
                ],
              },
            ],
          },
        ],
      }).success,
      true,
    );

    const span = {
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      spanId: "00f067aa0ba902b7",
      name: "GET /api/foods/search",
      startTimeUnixNano: "1735300000000000000",
      endTimeUnixNano: "1735300000100000000",
    };
    const overCap = OtlpTelemetryRequestSchema.safeParse({
      resourceSpans: [
        { scopeSpans: [{ spans: Array.from({ length: 30 }, () => span) }] },
        { scopeSpans: [{ spans: Array.from({ length: TELEMETRY_MAX_SPANS_PER_REQUEST - 20 + 1 }, () => span) }] },
      ],
    });
    assert.equal(overCap.success, false);
  });
});
