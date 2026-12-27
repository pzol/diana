import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OtlpTelemetryRequestSchema, type OtlpTelemetryRequest } from "@diana/contracts";
import { utf8ByteLength } from "../analytics/core";
import { TelemetryEngine } from "./core";
import { sanitizeErrorForLog, TELEMETRY_ERROR_BODY_MAX_CHARS, toSanitizedOtlpAttrs } from "./privacy";
import { formatTraceparent, generateSpanId, generateTraceId, redactApiPath } from "./trace";

function makeDeterministicBytes(): (n: number) => Uint8Array {
  let seed = 1;
  return (n: number) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      out[i] = seed % 255 || 1;
      seed += 1;
    }
    return out;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("telemetry trace & privacy helpers", () => {
  it("generates valid W3C trace/span IDs and formats traceparent", () => {
    const rand = makeDeterministicBytes();
    const traceId = generateTraceId(rand);
    const spanId = generateSpanId(rand);
    assert.match(traceId, /^[0-9a-f]{32}$/);
    assert.match(spanId, /^[0-9a-f]{16}$/);
    assert.equal(formatTraceparent(traceId, spanId), `00-${traceId}-${spanId}-01`);
    assert.equal(formatTraceparent(traceId, spanId, false), `00-${traceId}-${spanId}-00`);

    // All-zero random bytes still produce non-zero IDs
    const zeroTrace = generateTraceId(() => new Uint8Array(16));
    const zeroSpan = generateSpanId(() => new Uint8Array(8));
    assert.notEqual(zeroTrace, "0".repeat(32));
    assert.notEqual(zeroSpan, "0".repeat(16));
  });

  it("redacts UUIDs, barcodes, numeric IDs, and strips query strings from API paths", () => {
    assert.equal(
      redactApiPath("https://mini2.tail5a0500.ts.net:10000/api/foods/barcode/5901234567890?q=secret&token=abc"),
      "/api/foods/barcode/:barcode",
    );
    assert.equal(
      redactApiPath("/api/entries/550e8400-e29b-41d4-a716-446655440000/items/42#frag"),
      "/api/entries/:id/items/:id",
    );
    assert.equal(redactApiPath("/api/users/alice@example.com/profile"), "/api/users/:redacted/profile");
    assert.equal(redactApiPath("/api/sync/push"), "/api/sync/push");
  });

  it("sanitizes error messages by stripping PII, tokens, and query strings and capping at 512 chars", () => {
    const err = new TypeError(
      "Request failed for https://api.diana.app/sync?token=xyz&email=foo@bar.com user john@example.com from 192.168.1.42 with Bearer abc.def.ghi",
    );
    const sanitized = sanitizeErrorForLog(err);
    assert.equal(sanitized.type, "TypeError");
    assert.ok(!sanitized.body.includes("token=xyz"));
    assert.ok(!sanitized.body.includes("john@example.com"));
    assert.ok(!sanitized.body.includes("192.168.1.42"));
    assert.ok(!sanitized.body.includes("abc.def.ghi"));

    const longErr = new Error("x".repeat(1000));
    const longSanitized = sanitizeErrorForLog(longErr);
    assert.equal(longSanitized.body.length, TELEMETRY_ERROR_BODY_MAX_CHARS);
  });

  it("filters OTLP attributes through TELEMETRY_ATTR_ALLOWLIST and strips PII values", () => {
    const attrs = toSanitizedOtlpAttrs({
      "service.name": "diana-mobile",
      "http.route": "/api/sync/push",
      "http.response.status_code": 200,
      "screen.id": "alice@example.com",
      "custom.forbidden": "secret",
      "food.name": "Kurczak",
    });

    const keys = attrs.map((a) => a.key);
    assert.deepEqual(keys, ["service.name", "http.route", "http.response.status_code"]);
  });
});

describe("TelemetryEngine", () => {
  it("links API spans to active screen navigation within 15s window and sends valid OTLP with no auth headers", async () => {
    let clock = 1_700_000_000_000;
    const sentPayloads: OtlpTelemetryRequest[] = [];
    const sentHeaders: Record<string, string>[] = [];

    const engine = new TelemetryEngine({
      serverUrl: () => "http://100.93.140.117:8000/",
      platform: "ios",
      appVersion: "1.0.0",
      build: 12,
      randomBytes: makeDeterministicBytes(),
      now: () => clock,
      idleDebounceMs: 30,
      maxWaitMs: 300,
      fetchFn: (async (url, init) => {
        assert.equal(String(url), "http://100.93.140.117:8000/api/diagnostics/telemetry");
        sentHeaders.push((init?.headers ?? {}) as Record<string, string>);
        const body = JSON.parse(String(init?.body)) as OtlpTelemetryRequest;
        assert.equal(OtlpTelemetryRequestSchema.safeParse(body).success, true);
        sentPayloads.push(body);
        return new Response(
          JSON.stringify({ ok: true, accepted: { spans: 2, logs: 0 }, dropped: { spans: 0, logs: 0 } }),
          {
            status: 202,
          },
        );
      }) as typeof fetch,
    });

    const nav = engine.startScreenNavigation("timeline");
    clock += 120;
    nav.end();

    // Within 15s -> API span inherits screen traceId and parentSpanId
    clock += 500;
    const api1 = engine.startApiSpan("GET", "/api/foods/barcode/5901234567890?debug=1");
    assert.equal(api1.traceId, nav.traceId);
    assert.ok(api1.traceparent?.startsWith(`00-${nav.traceId}-`));
    clock += 80;
    api1.end({ statusCode: 200 });

    // Beyond 15s -> fresh traceId, no parentSpanId
    clock += 20_000;
    const api2 = engine.startApiSpan("POST", "/api/sync/push");
    assert.notEqual(api2.traceId, nav.traceId);
    clock += 50;
    api2.end({ statusCode: 200 });

    await engine.flush();
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentHeaders[0]?.Authorization, undefined);
    assert.equal(sentHeaders[0]?.["X-Device-Id"], undefined);

    const spans = sentPayloads[0]?.resourceSpans?.[0]?.scopeSpans[0]?.spans ?? [];
    assert.equal(spans.length, 3);
    assert.equal(spans[0]?.name, "screen.navigation.timeline");
    assert.equal(spans[1]?.name, "GET /api/foods/barcode/:barcode");
    assert.equal(spans[1]?.parentSpanId, nav.spanId);
    assert.equal(spans[2]?.name, "POST /api/sync/push");
    assert.equal(spans[2]?.parentSpanId, undefined);
    engine.dispose();
  });

  it("opting out immediately aborts in-flight flush, wipes buffers, and stops emitting traceparent", async () => {
    let aborted = false;
    const engine = new TelemetryEngine({
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "android",
      appVersion: "1.0.0",
      build: 12,
      randomBytes: makeDeterministicBytes(),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: ((_url, init) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("Aborted"));
          });
        });
      }) as typeof fetch,
    });

    engine.startScreenNavigation("dashboard").end();
    engine.recordErrorLog(new Error("Non-fatal glitch"), { screenId: "dashboard" });
    assert.equal(engine.getDebugSnapshot().bufferedSpans, 1);
    assert.equal(engine.getDebugSnapshot().bufferedLogs, 1);

    const flushPromise = engine.flush();
    await sleep(10);

    engine.setEnabled(false);
    await flushPromise;

    assert.equal(aborted, true);
    assert.equal(engine.isEnabled(), false);
    assert.equal(engine.getDebugSnapshot().bufferedSpans, 0);
    assert.equal(engine.getDebugSnapshot().bufferedLogs, 0);

    // Disabled startApiSpan returns no traceparent and records nothing
    const disabledSpan = engine.startApiSpan("GET", "/api/sync/pull");
    assert.equal(disabledSpan.traceparent, null);
    assert.equal(disabledSpan.traceId, null);
    disabledSpan.end({ statusCode: 200 });
    engine.recordErrorLog(new Error("Should be ignored"));
    assert.equal(engine.getDebugSnapshot().bufferedSpans, 0);
    assert.equal(engine.getDebugSnapshot().bufferedLogs, 0);
    engine.dispose();
  });

  it("prioritizes fatal errors at front of log queue and flushes immediately", async () => {
    const sentLogs: { severity: string | undefined; body: string | undefined }[] = [];

    const engine = new TelemetryEngine({
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "ios",
      appVersion: "1.0.0",
      build: 12,
      randomBytes: makeDeterministicBytes(),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: (async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as OtlpTelemetryRequest;
        const records = body.resourceLogs?.[0]?.scopeLogs[0]?.logRecords ?? [];
        for (const rec of records) {
          sentLogs.push({ severity: rec.severityText, body: rec.body?.stringValue });
        }
        return new Response(
          JSON.stringify({ ok: true, accepted: { spans: 0, logs: records.length }, dropped: { spans: 0, logs: 0 } }),
          {
            status: 202,
          },
        );
      }) as typeof fetch,
    });

    engine.recordErrorLog(new Error("First minor error"), { screenId: "timeline" });
    assert.equal(sentLogs.length, 0);

    engine.recordErrorLog(new Error("Fatal render crash"), { screenId: "timeline", isFatal: true });
    await sleep(25);

    assert.equal(sentLogs.length, 2);
    assert.equal(sentLogs[0]?.severity, "FATAL");
    assert.equal(sentLogs[0]?.body, "Fatal render crash");
    assert.equal(sentLogs[1]?.severity, "ERROR");
    engine.dispose();
  });

  it("fits batches under maxBodyBytes (64 KB), backs off on 5xx/network errors, and uses keepalive on web hidden", async () => {
    let attempt = 0;
    let sawKeepalive = false;
    const sentSpanCounts: number[] = [];

    const engine = new TelemetryEngine({
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "web",
      appVersion: "1.0.0",
      build: 12,
      randomBytes: makeDeterministicBytes(),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      maxBodyBytes: 1600,
      backoffStepsMs: [30, 60],
      fetchFn: (async (_url, init) => {
        attempt += 1;
        const raw = String(init?.body);
        assert.ok(utf8ByteLength(raw) <= 1600, `payload exceeded cap: ${utf8ByteLength(raw)}`);
        if (init?.keepalive) sawKeepalive = true;
        const body = JSON.parse(raw) as OtlpTelemetryRequest;
        if (attempt === 1) {
          return new Response("Unavailable", { status: 503 });
        }
        const count = body.resourceSpans?.[0]?.scopeSpans[0]?.spans.length ?? 0;
        sentSpanCounts.push(count);
        return new Response(
          JSON.stringify({ ok: true, accepted: { spans: count, logs: 0 }, dropped: { spans: 0, logs: 0 } }),
          {
            status: 202,
          },
        );
      }) as typeof fetch,
    });

    for (let i = 0; i < 8; i += 1) {
      engine.startScreenNavigation(`screen_${i}`).end();
    }

    // Attempt 1 -> 503 -> schedules backoff
    await engine.flush();
    assert.equal(engine.getDebugSnapshot().bufferedSpans, 8);
    assert.equal(engine.getDebugSnapshot().lastFlushStatus, 503);

    // Wait for backoff attempt 2 -> 202 with halved batch
    await sleep(70);
    assert.ok(sentSpanCounts.length >= 1);
    assert.ok((sentSpanCounts[0] ?? 8) < 8);
    assert.ok(engine.getDebugSnapshot().bufferedSpans < 8);

    // Web visibility hidden triggers keepalive flush
    engine.startScreenNavigation("settings").end();
    engine.onWebVisibilityChange(true);
    await sleep(25);
    assert.equal(sawKeepalive, true);
    engine.dispose();
  });

  it("delivers fatal error logged during an in-flight flush without losing it or duplicating earlier logs", async () => {
    const sentBatches: { severity: string | undefined; body: string | undefined }[][] = [];
    const holder: { release: (() => void) | null } = { release: null };

    const engine = new TelemetryEngine({
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "ios",
      appVersion: "1.0.0",
      build: 12,
      randomBytes: makeDeterministicBytes(),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: (async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as OtlpTelemetryRequest;
        const records = (body.resourceLogs?.[0]?.scopeLogs[0]?.logRecords ?? []).map((r) => ({
          severity: r.severityText,
          body: r.body?.stringValue,
        }));
        if (sentBatches.length === 0) {
          await new Promise<void>((resolve) => {
            holder.release = resolve;
          });
        }
        sentBatches.push(records);
        return new Response(
          JSON.stringify({ ok: true, accepted: { spans: 0, logs: records.length }, dropped: { spans: 0, logs: 0 } }),
          { status: 202 },
        );
      }) as typeof fetch,
    });

    engine.recordErrorLog(new Error("Earlier non-fatal error"), { screenId: "timeline" });
    const firstFlush = engine.flush();
    await sleep(10);

    // Fatal error arrives while the first flush is in flight
    engine.recordErrorLog(new Error("Fatal crash during flush"), { screenId: "timeline", isFatal: true });
    holder.release?.();
    await firstFlush;
    await sleep(30);

    assert.equal(sentBatches.length, 2);
    assert.deepEqual(sentBatches[0], [{ severity: "ERROR", body: "Earlier non-fatal error" }]);
    assert.deepEqual(sentBatches[1], [{ severity: "FATAL", body: "Fatal crash during flush" }]);
    assert.equal(engine.getDebugSnapshot().bufferedLogs, 0);
    engine.dispose();
  });

  it("does not attach traceparent or flush while privacy hydration is pending and wipes if hydrated false", async () => {
    let fetchCalls = 0;
    const engine = new TelemetryEngine({
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "ios",
      appVersion: "1.0.0",
      build: 12,
      randomBytes: makeDeterministicBytes(),
      initialReady: false,
      idleDebounceMs: 20,
      maxWaitMs: 40,
      fetchFn: (async () => {
        fetchCalls += 1;
        return new Response(
          JSON.stringify({ ok: true, accepted: { spans: 0, logs: 1 }, dropped: { spans: 0, logs: 0 } }),
          {
            status: 202,
          },
        );
      }) as typeof fetch,
    });

    const apiSpan = engine.startApiSpan("GET", "/api/sync/pull");
    assert.equal(apiSpan.traceparent, null);
    apiSpan.end({ statusCode: 200 });

    engine.recordErrorLog(new Error("Early startup error"), { isFatal: true });
    await engine.flush();
    await sleep(60);
    assert.equal(fetchCalls, 0);

    engine.setPrivacyReady(false);
    await sleep(30);
    assert.equal(fetchCalls, 0);
    assert.equal(engine.getDebugSnapshot().bufferedLogs, 0);
    assert.equal(engine.getDebugSnapshot().bufferedSpans, 0);
    engine.dispose();
  });
});
