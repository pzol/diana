import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  TELEMETRY_MAX_BODY_BYTES,
  TELEMETRY_MAX_LOGS_PER_REQUEST,
  TELEMETRY_MAX_SPANS_PER_REQUEST,
  TelemetryIntakeResponseSchema,
} from "@diana/contracts";
import { RATE_LIMIT_RULES, resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests } from "@/lib/syncDb";
import { OPTIONS, POST } from "./route";

function makeValidTelemetryPayload() {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: "app.platform", value: { stringValue: "ios" } },
            { key: "app.version", value: { stringValue: "1.2.0" } },
          ],
        },
        scopeSpans: [
          {
            spans: [
              {
                traceId: "a".repeat(32),
                spanId: "1".repeat(16),
                name: "screen.navigation.timeline",
                startTimeUnixNano: "1700000000000000000",
                endTimeUnixNano: "1700000000120000000",
                status: { code: 1 },
              },
            ],
          },
        ],
      },
    ],
    resourceLogs: [
      {
        scopeLogs: [
          {
            logRecords: [
              {
                severityNumber: 17,
                severityText: "ERROR",
                body: { stringValue: "Unhandled error in timeline" },
                attributes: [{ key: "error.type", value: { stringValue: "ReferenceError" } }],
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("POST /api/diagnostics/telemetry", () => {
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

  it("handles OPTIONS CORS preflight and allows traceparent header", () => {
    const res = OPTIONS(new Request("http://localhost:8000/api/diagnostics/telemetry", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("traceparent");
  });

  it("accepts valid OTLP spans and logs with 202 without requiring Authorization", async () => {
    const res = await POST(
      new Request("http://localhost:8000/api/diagnostics/telemetry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(makeValidTelemetryPayload()),
      }),
    );

    expect(res.status).toBe(202);
    const body = TelemetryIntakeResponseSchema.parse(await res.json());
    expect(body).toEqual({
      ok: true,
      accepted: { spans: 1, logs: 1 },
      dropped: { spans: 0, logs: 0 },
    });
  });

  it("rejects invalid JSON or invalid OTLP payloads with 400", async () => {
    const badJson = await POST(
      new Request("http://localhost:8000/api/diagnostics/telemetry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "not-json",
      }),
    );
    expect(badJson.status).toBe(400);

    const emptyPayload = await POST(
      new Request("http://localhost:8000/api/diagnostics/telemetry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(emptyPayload.status).toBe(400);
  });

  it("rejects payloads exceeding 64 KB with 413", async () => {
    const res = await POST(
      new Request("http://localhost:8000/api/diagnostics/telemetry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "a".repeat(TELEMETRY_MAX_BODY_BYTES + 64),
      }),
    );
    expect(res.status).toBe(413);
  });

  it("rejects payloads exceeding per-request span or log caps across scopes with 400", async () => {
    const makeSpan = (idx: number) => ({
      traceId: "a".repeat(32),
      spanId: idx.toString(16).padStart(16, "0"),
      name: "screen.navigation.timeline",
      startTimeUnixNano: "1700000000000000000",
      endTimeUnixNano: "1700000000100000000",
    });

    const half = Math.ceil((TELEMETRY_MAX_SPANS_PER_REQUEST + 1) / 2);
    const tooManySpansRes = await POST(
      new Request("http://localhost:8000/api/diagnostics/telemetry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resourceSpans: [
            {
              scopeSpans: [
                { spans: Array.from({ length: half }, (_, i) => makeSpan(i + 1)) },
                { spans: Array.from({ length: half }, (_, i) => makeSpan(half + i + 1)) },
              ],
            },
          ],
        }),
      }),
    );
    expect(tooManySpansRes.status).toBe(400);

    const logHalf = Math.ceil((TELEMETRY_MAX_LOGS_PER_REQUEST + 1) / 2);
    const makeLog = (idx: number) => ({
      severityNumber: 17,
      body: { stringValue: `err-${idx}` },
    });
    const tooManyLogsRes = await POST(
      new Request("http://localhost:8000/api/diagnostics/telemetry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resourceLogs: [
            {
              scopeLogs: [
                { logRecords: Array.from({ length: logHalf }, (_, i) => makeLog(i + 1)) },
                { logRecords: Array.from({ length: logHalf }, (_, i) => makeLog(logHalf + i + 1)) },
              ],
            },
          ],
        }),
      }),
    );
    expect(tooManyLogsRes.status).toBe(400);
  });

  it("enforces the diagnostics rate limit bucket with 429", async () => {
    const ip = "198.51.100.55";
    for (let i = 0; i < RATE_LIMIT_RULES.diagnostics.maxRequests; i++) {
      const res = await POST(
        new Request("http://localhost:8000/api/diagnostics/telemetry", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
          body: "{}",
        }),
      );
      expect(res.status).toBe(400);
    }

    const blocked = await POST(
      new Request("http://localhost:8000/api/diagnostics/telemetry", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
        body: "{}",
      }),
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
  });
});
