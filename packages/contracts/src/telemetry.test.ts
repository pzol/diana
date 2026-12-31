import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  APP_ANALYTICS_ALLOWED_PARAMS,
  APP_ANALYTICS_EVENT_IDS,
  APP_ANALYTICS_EVENT_SCHEMAS,
  APP_ANALYTICS_FEATURE_CATALOGUE,
  AppAnalyticsBatchRequestSchema,
  deriveAnalyticsFeatureKey,
  DiagnosticsRecentActiveUserRowSchema,
  DiagnosticsSessionPatternRowSchema,
  DiagnosticsSessionPatternStepSchema,
  DiagnosticsSummaryResponseSchema,
  DiagnosticsUnrecognisedBarcodeRowSchema,
  DiagnosticsUnrecognisedBarcodesSummarySchema,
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

  it("validates recentActiveUsers in DiagnosticsSummaryResponseSchema and rejects invalid rows or >10 entries", () => {
    const baseSummary = {
      ok: true as const,
      window: "30d" as const,
      generatedAt: "2026-12-27T14:35:00.000Z",
      activeUsers: { last24h: 2, last30d: 5, last90d: 8 },
      activeInstalls: { last24h: 4, last30d: 9, last90d: 14 },
      totals: { eventsInWindow: 10, sessionsInWindow: 3, errorsLast24h: 0, spansLast24h: 4 },
      dailyActive30d: [],
      mostUsedFeatures: [],
      unusedFeatures: [],
      recentErrors: [],
      slowSpans: [],
      unrecognisedBarcodes: { uniqueCount: 0, totalMisses: 0, seenInWindowCount: 0, items: [] },
    };

    const validWithRows = DiagnosticsSummaryResponseSchema.safeParse({
      ...baseSummary,
      recentActiveUsers: [
        {
          email: "alice@example.com",
          userId: "owner-alice-1",
          lastActiveAt: "2026-12-27T14:32:10.000Z",
          provider: "google",
        },
        {
          email: null,
          userId: "9f8b2c1a-4d3e-4a7b-9c2d-1e0f3a5b7c8d",
          lastActiveAt: "2026-12-27T14:18:05.000Z",
          provider: "anonymous",
        },
        {
          email: "bob@privaterelay.appleid.com",
          userId: "owner-bob-2",
          lastActiveAt: "2026-12-27T11:05:44.000Z",
          provider: "apple",
        },
      ],
    });
    assert.equal(validWithRows.success, true);

    const validEmpty = DiagnosticsSummaryResponseSchema.safeParse({
      ...baseSummary,
      recentActiveUsers: [],
    });
    assert.equal(validEmpty.success, true);

    const elevenRows = Array.from({ length: 11 }, (_, idx) => ({
      email: `user${idx}@example.com`,
      lastActiveAt: "2026-12-27T14:00:00.000Z",
      provider: idx % 2 === 0 ? "google" : "apple",
    }));
    const overLimit = DiagnosticsSummaryResponseSchema.safeParse({
      ...baseSummary,
      recentActiveUsers: elevenRows,
    });
    assert.equal(overLimit.success, false);

    assert.equal(
      DiagnosticsRecentActiveUserRowSchema.safeParse({
        email: "",
        lastActiveAt: "2026-12-27T14:00:00.000Z",
        provider: "google",
      }).success,
      false,
    );
    assert.equal(
      DiagnosticsRecentActiveUserRowSchema.safeParse({
        email: null,
        lastActiveAt: "2026-12-27T14:00:00.000Z",
        provider: "anonymous",
      }).success,
      false,
    );
    assert.equal(
      DiagnosticsRecentActiveUserRowSchema.safeParse({
        email: null,
        userId: "",
        lastActiveAt: "2026-12-27T14:00:00.000Z",
        provider: "anonymous",
      }).success,
      false,
    );
    assert.equal(
      DiagnosticsRecentActiveUserRowSchema.safeParse({
        email: "alice@example.com",
        lastActiveAt: "2026-12-27T14:00:00.000Z",
        provider: "github",
      }).success,
      false,
    );
  });

  it("validates activeUsers, anonymousUsers, and activeInstalls in DiagnosticsSummaryResponseSchema and rejects missing or negative counts", () => {
    const validSummary = {
      ok: true as const,
      window: "24h" as const,
      generatedAt: "2026-12-27T14:35:00.000Z",
      activeUsers: { last24h: 3, last30d: 3, last90d: 4 },
      activeInstalls: { last24h: 9, last30d: 11, last90d: 15 },
      recentActiveUsers: [],
      totals: { eventsInWindow: 20, sessionsInWindow: 6, errorsLast24h: 0, spansLast24h: 2 },
      dailyActive30d: [],
      mostUsedFeatures: [],
      unusedFeatures: [],
      recentErrors: [],
      slowSpans: [],
      unrecognisedBarcodes: { uniqueCount: 0, totalMisses: 0, seenInWindowCount: 0, items: [] },
    };

    assert.equal(DiagnosticsSummaryResponseSchema.safeParse(validSummary).success, true);

    assert.equal(
      DiagnosticsSummaryResponseSchema.safeParse({
        ...validSummary,
        anonymousUsers: { last24h: 1, last30d: 2, last90d: 3 },
      }).success,
      true,
    );

    assert.equal(
      DiagnosticsSummaryResponseSchema.safeParse({
        ...validSummary,
        anonymousUsers: { last24h: -1, last30d: 2, last90d: 3 },
      }).success,
      false,
    );

    const { activeInstalls: _omitted, ...missingInstalls } = validSummary;
    assert.equal(DiagnosticsSummaryResponseSchema.safeParse(missingInstalls).success, false);

    assert.equal(
      DiagnosticsSummaryResponseSchema.safeParse({
        ...validSummary,
        activeInstalls: { last24h: -1, last30d: 11, last90d: 15 },
      }).success,
      false,
    );

    assert.equal(
      DiagnosticsSummaryResponseSchema.safeParse({
        ...validSummary,
        activeUsers: { last24h: 3, last30d: -2, last90d: 4 },
      }).success,
      false,
    );
  });

  it("validates unrecognisedBarcodes in DiagnosticsSummaryResponseSchema and rejects invalid rows, counts, or >100 items", () => {
    const baseSummary = {
      ok: true as const,
      window: "30d" as const,
      generatedAt: "2026-12-27T14:35:00.000Z",
      activeUsers: { last24h: 2, last30d: 5, last90d: 8 },
      activeInstalls: { last24h: 4, last30d: 9, last90d: 14 },
      recentActiveUsers: [],
      totals: { eventsInWindow: 10, sessionsInWindow: 3, errorsLast24h: 0, spansLast24h: 4 },
      dailyActive30d: [],
      mostUsedFeatures: [],
      unusedFeatures: [],
      recentErrors: [],
      slowSpans: [],
    };

    // Valid with rows (boundary barcode lengths: 4 and 32 digits)
    assert.equal(
      DiagnosticsSummaryResponseSchema.safeParse({
        ...baseSummary,
        unrecognisedBarcodes: {
          uniqueCount: 2,
          totalMisses: 23,
          seenInWindowCount: 1,
          items: [
            {
              barcode: "5900123456789",
              missCount: 14,
              firstSeenAt: "2026-12-10T08:14:22.000Z",
              lastSeenAt: "2026-12-27T16:40:05.000Z",
            },
            {
              barcode: "1234",
              missCount: 1,
              firstSeenAt: "2026-12-15T12:03:11.000Z",
              lastSeenAt: "2026-12-26T19:21:44.000Z",
            },
            {
              barcode: "9".repeat(32),
              missCount: 8,
              firstSeenAt: "2026-12-16T09:00:00.000Z",
              lastSeenAt: "2026-12-25T10:00:00.000Z",
            },
          ],
        },
      }).success,
      true,
    );

    // Valid empty state
    assert.equal(
      DiagnosticsSummaryResponseSchema.safeParse({
        ...baseSummary,
        unrecognisedBarcodes: {
          uniqueCount: 0,
          totalMisses: 0,
          seenInWindowCount: 0,
          items: [],
        },
      }).success,
      true,
    );

    // Rejects missing unrecognisedBarcodes
    assert.equal(DiagnosticsSummaryResponseSchema.safeParse(baseSummary).success, false);

    // Rejects invalid barcode formats (non-digits, < 4 digits, > 32 digits)
    for (const badBarcode of ["5900abc456789", "5900-1234", "123", "", "1".repeat(33)]) {
      assert.equal(
        DiagnosticsUnrecognisedBarcodeRowSchema.safeParse({
          barcode: badBarcode,
          missCount: 1,
          firstSeenAt: "2026-12-27T12:00:00.000Z",
          lastSeenAt: "2026-12-27T12:00:00.000Z",
        }).success,
        false,
        `expected barcode "${badBarcode}" to be rejected`,
      );
    }

    // Rejects missCount < 1 or non-integer
    for (const badMissCount of [0, -1, 1.5]) {
      assert.equal(
        DiagnosticsUnrecognisedBarcodeRowSchema.safeParse({
          barcode: "5900123456789",
          missCount: badMissCount,
          firstSeenAt: "2026-12-27T12:00:00.000Z",
          lastSeenAt: "2026-12-27T12:00:00.000Z",
        }).success,
        false,
      );
    }

    // Rejects negative summary counts
    assert.equal(
      DiagnosticsUnrecognisedBarcodesSummarySchema.safeParse({
        uniqueCount: -1,
        totalMisses: 0,
        seenInWindowCount: 0,
        items: [],
      }).success,
      false,
    );
    assert.equal(
      DiagnosticsUnrecognisedBarcodesSummarySchema.safeParse({
        uniqueCount: 0,
        totalMisses: -1,
        seenInWindowCount: 0,
        items: [],
      }).success,
      false,
    );
    assert.equal(
      DiagnosticsUnrecognisedBarcodesSummarySchema.safeParse({
        uniqueCount: 0,
        totalMisses: 0,
        seenInWindowCount: -1,
        items: [],
      }).success,
      false,
    );

    // Rejects > 100 items
    const oneHundredOneItems = Array.from({ length: 101 }, (_, idx) => ({
      barcode: String(5900000000000 + idx),
      missCount: 1,
      firstSeenAt: "2026-12-27T12:00:00.000Z",
      lastSeenAt: "2026-12-27T12:00:00.000Z",
    }));
    assert.equal(
      DiagnosticsUnrecognisedBarcodesSummarySchema.safeParse({
        uniqueCount: 101,
        totalMisses: 101,
        seenInWindowCount: 101,
        items: oneHundredOneItems,
      }).success,
      false,
    );

    // Accepts exactly 100 items
    assert.equal(
      DiagnosticsUnrecognisedBarcodesSummarySchema.safeParse({
        uniqueCount: 100,
        totalMisses: 100,
        seenInWindowCount: 100,
        items: oneHundredOneItems.slice(0, 100),
      }).success,
      true,
    );
  });

  it("validates topSessionPatterns in DiagnosticsSummaryResponseSchema and enforces bounds and durations", () => {
    const baseSummary = {
      ok: true as const,
      window: "30d" as const,
      generatedAt: "2026-12-31T10:00:00.000Z",
      activeUsers: { last24h: 2, last30d: 5, last90d: 8 },
      activeInstalls: { last24h: 4, last30d: 9, last90d: 14 },
      recentActiveUsers: [],
      totals: { eventsInWindow: 100, sessionsInWindow: 25, errorsLast24h: 0, spansLast24h: 4 },
      dailyActive30d: [],
      mostUsedFeatures: [],
      unusedFeatures: [],
      recentErrors: [],
      slowSpans: [],
      unrecognisedBarcodes: { uniqueCount: 0, totalMisses: 0, seenInWindowCount: 0, items: [] },
    };

    const makeStep = (idx: number, overrides: Record<string, unknown> = {}) => ({
      key: idx % 2 === 0 ? `screen:s${idx}` : `action_${idx}`,
      label: `Step ${idx}`,
      kind: idx % 2 === 0 ? ("screen" as const) : ("action" as const),
      medianDurationMs: 4000,
      avgDurationMs: 4500,
      ...overrides,
    });

    const validPattern = {
      patternKey: "screen:dashboard > screen:timeline > food_search > food_entry_add:search",
      uniqueUsers: 18,
      sessionCount: 64,
      pctOfSessions: 24.6,
      medianTotalDurationMs: 21000,
      steps: [
        {
          key: "screen:dashboard",
          label: "Dashboard",
          kind: "screen" as const,
          medianDurationMs: 5000,
          avgDurationMs: 5200,
        },
        {
          key: "screen:timeline",
          label: "Timeline",
          kind: "screen" as const,
          medianDurationMs: 4000,
          avgDurationMs: 4100,
        },
        {
          key: "food_search",
          label: "Polish Food Search",
          kind: "action" as const,
          medianDurationMs: 12000,
          avgDurationMs: 12500,
        },
        {
          key: "food_entry_add:search",
          label: "Add Food (Search)",
          kind: "action" as const,
          medianDurationMs: null,
          avgDurationMs: null,
        },
      ],
    };

    // Omitted topSessionPatterns remains valid for backwards compatibility
    assert.equal(DiagnosticsSummaryResponseSchema.safeParse(baseSummary).success, true);

    // Valid with nullable terminal step durations
    assert.equal(
      DiagnosticsSummaryResponseSchema.safeParse({
        ...baseSummary,
        topSessionPatterns: [validPattern],
      }).success,
      true,
    );

    // Valid with empty array and with max bounds (10 patterns, 8 steps, 0ms durations)
    assert.equal(
      DiagnosticsSummaryResponseSchema.safeParse({
        ...baseSummary,
        topSessionPatterns: [],
      }).success,
      true,
    );

    const tenPatternsWithEightSteps = Array.from({ length: 10 }, (_, idx) => ({
      patternKey: `pattern_${idx}`,
      uniqueUsers: 1,
      sessionCount: 1,
      pctOfSessions: 0,
      medianTotalDurationMs: 0,
      steps: Array.from({ length: 8 }, (__, stepIdx) => makeStep(stepIdx, { medianDurationMs: 0, avgDurationMs: 0 })),
    }));
    assert.equal(
      DiagnosticsSummaryResponseSchema.safeParse({
        ...baseSummary,
        topSessionPatterns: tenPatternsWithEightSteps,
      }).success,
      true,
    );

    // Rejects > 10 patterns
    assert.equal(
      DiagnosticsSummaryResponseSchema.safeParse({
        ...baseSummary,
        topSessionPatterns: [...tenPatternsWithEightSteps, validPattern],
      }).success,
      false,
    );

    // Rejects > 8 steps
    assert.equal(
      DiagnosticsSessionPatternRowSchema.safeParse({
        ...validPattern,
        steps: Array.from({ length: 9 }, (_, idx) => makeStep(idx)),
      }).success,
      false,
    );

    // Rejects empty steps
    assert.equal(
      DiagnosticsSessionPatternRowSchema.safeParse({
        ...validPattern,
        steps: [],
      }).success,
      false,
    );

    // Rejects negative durations
    assert.equal(DiagnosticsSessionPatternStepSchema.safeParse(makeStep(0, { medianDurationMs: -1 })).success, false);
    assert.equal(DiagnosticsSessionPatternStepSchema.safeParse(makeStep(0, { avgDurationMs: -0.5 })).success, false);
    assert.equal(
      DiagnosticsSessionPatternRowSchema.safeParse({
        ...validPattern,
        medianTotalDurationMs: -10,
      }).success,
      false,
    );
  });
});
