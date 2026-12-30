import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextResponse } from "next/server";
import {
  emitOtelLog,
  sanitizeLoggedPath,
  setOtelWriterForTests,
  startTraceContext,
  withOtelRoute,
  type OtelLogRecord,
  type OtelSpanRecord,
} from "./otel";

describe("OpenTelemetry stdout logger & tracer", () => {
  const lines: string[] = [];

  beforeEach(() => {
    lines.length = 0;
    setOtelWriterForTests((line) => lines.push(line));
  });

  afterEach(() => {
    setOtelWriterForTests(null);
  });

  it("parses W3C traceparent headers and redacts secret attributes", () => {
    const req = new Request("http://localhost:8000/api/sync/status", {
      headers: {
        traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      },
    });
    const trace = startTraceContext(req);
    expect(trace.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(trace.parentSpanId).toBe("00f067aa0ba902b7");
    expect(trace.spanId).toHaveLength(16);

    emitOtelLog("INFO", "sync.push", { ownerId: "u-1", authorization: "Bearer super-secret", token: "abc" }, trace);
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!) as OtelLogRecord;
    expect(parsed.type).toBe("log");
    expect(parsed.service).toBe("diana-api");
    expect(parsed.severity).toBe("INFO");
    expect(parsed.severity_number).toBe(9);
    expect(parsed.trace_id).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(parsed.attrs?.ownerId).toBe("u-1");
    expect(parsed.attrs?.authorization).toBe("[REDACTED]");
    expect(parsed.attrs?.token).toBe("[REDACTED]");
  });

  it("emits correlated log and span NDJSON lines via withOtelRoute", async () => {
    const req = new Request("http://localhost:8000/api/sync/push", { method: "POST" });
    const res = await withOtelRoute("POST /api/sync/push", req, async (_trace, addAttrs) => {
      addAttrs({ "sync.applied": 3 });
      return NextResponse.json({ ok: true }, { status: 200 });
    });

    expect(res.status).toBe(200);
    expect(lines).toHaveLength(2);
    const log = JSON.parse(lines[0]!) as OtelLogRecord;
    const span = JSON.parse(lines[1]!) as OtelSpanRecord;
    expect(log.type).toBe("log");
    expect(span.type).toBe("span");
    expect(log.trace_id).toBe(span.trace_id);
    expect(log.span_id).toBe(span.span_id);
    expect(span.status).toBe("ok");
    expect(span.attrs?.["sync.applied"]).toBe(3);
  });

  it("redacts friend invite tokens from logged paths and span attributes", async () => {
    const rawToken = "secretToken1234567890";
    expect(sanitizeLoggedPath(`/friends/invite/${rawToken}`)).toBe("/friends/invite/[redacted]");
    expect(sanitizeLoggedPath("/api/friends/invite-link")).toBe("/api/friends/invite-link");

    const previewReq = new Request(`http://localhost:8000/api/friends/invite-link/${rawToken}`, { method: "GET" });
    await withOtelRoute("GET /api/friends/invite-link/[token]", previewReq, async () =>
      NextResponse.json({ ok: true }, { status: 200 }),
    );

    const acceptReq = new Request(`http://localhost:8000/api/friends/invite-link/${rawToken}/accept`, {
      method: "POST",
    });
    await withOtelRoute("POST /api/friends/invite-link/[token]/accept", acceptReq, async () =>
      NextResponse.json({ ok: true }, { status: 200 }),
    );

    expect(lines).toHaveLength(4);
    for (const line of lines) {
      expect(line).not.toContain(rawToken);
    }

    const previewLog = JSON.parse(lines[0]!) as OtelLogRecord;
    const previewSpan = JSON.parse(lines[1]!) as OtelSpanRecord;
    expect(previewLog.body).toBe("GET /api/friends/invite-link/[redacted] 200");
    expect(previewLog.attrs?.["url.path"]).toBe("/api/friends/invite-link/[redacted]");
    expect(previewSpan.attrs?.["url.path"]).toBe("/api/friends/invite-link/[redacted]");

    const acceptLog = JSON.parse(lines[2]!) as OtelLogRecord;
    const acceptSpan = JSON.parse(lines[3]!) as OtelSpanRecord;
    expect(acceptLog.body).toBe("POST /api/friends/invite-link/[redacted]/accept 200");
    expect(acceptLog.attrs?.["url.path"]).toBe("/api/friends/invite-link/[redacted]/accept");
    expect(acceptSpan.attrs?.["url.path"]).toBe("/api/friends/invite-link/[redacted]/accept");
  });
});
