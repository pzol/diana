import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextResponse } from "next/server";
import {
  emitOtelLog,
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
});
