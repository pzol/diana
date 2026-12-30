import crypto from "node:crypto";
import type { NextResponse } from "next/server";

export type OtelSeverity = "DEBUG" | "INFO" | "WARN" | "ERROR";

const SEVERITY_NUMBER: Record<OtelSeverity, number> = {
  DEBUG: 5,
  INFO: 9,
  WARN: 13,
  ERROR: 17,
};

const REDACTED_KEY_PATTERN = /(token|authorization|secret|password|cookie|api[-_]?key)/i;

export function sanitizeLoggedPath(pathname: string): string {
  return pathname
    .replace(/^(\/api\/friends\/invite-link\/)[^/]+(?=\/|$)/, "$1[redacted]")
    .replace(/^(\/friends\/invite\/)[^/]+(?=\/|$)/, "$1[redacted]");
}

export type OtelTraceContext = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
};

export type OtelLogRecord = {
  type: "log";
  service: string;
  time: string;
  severity: OtelSeverity;
  severity_number: number;
  trace_id?: string;
  span_id?: string;
  body: string;
  attrs?: Record<string, unknown>;
};

export type OtelSpanRecord = {
  type: "span";
  service: string;
  trace_id: string;
  span_id: string;
  parent_span_id?: string;
  name: string;
  start: string;
  duration_ms: number;
  status: "ok" | "error";
  attrs?: Record<string, unknown>;
};

type WriterFn = (line: string) => void;

let stdoutWriter: WriterFn = (line: string) => {
  process.stdout.write(`${line}\n`);
};

export function setOtelWriterForTests(writer: WriterFn | null): void {
  stdoutWriter =
    writer ??
    ((line: string) => {
      process.stdout.write(`${line}\n`);
    });
}

export function getServiceName(): string {
  return process.env.OTEL_SERVICE_NAME?.trim() || "diana-api";
}

function minSeverityNumber(): number {
  const raw = process.env.OTEL_LOG_LEVEL?.trim().toUpperCase();
  if (raw === "DEBUG") return SEVERITY_NUMBER.DEBUG;
  if (raw === "WARN") return SEVERITY_NUMBER.WARN;
  if (raw === "ERROR") return SEVERITY_NUMBER.ERROR;
  return SEVERITY_NUMBER.INFO;
}

export function sanitizeOtelAttrs(attrs?: Record<string, unknown>): Record<string, unknown> {
  if (!attrs) return {};
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined) continue;
    if (REDACTED_KEY_PATTERN.test(key)) {
      clean[key] = "[REDACTED]";
      continue;
    }
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) {
      clean[key] = value;
    } else {
      clean[key] = JSON.stringify(value);
    }
  }
  return clean;
}

/**
 * Parses an incoming W3C `traceparent` header (`00-<32hex>-<16hex>-<2hex>`)
 * or generates a fresh trace context.
 */
export function startTraceContext(request?: Request): OtelTraceContext {
  const header = request?.headers.get("traceparent")?.trim();
  if (header) {
    const match = /^[0-9a-f]{2}-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i.exec(header);
    const traceId = match?.[1]?.toLowerCase();
    const parentSpanId = match?.[2]?.toLowerCase();
    if (traceId && parentSpanId && !/^0+$/.test(traceId) && !/^0+$/.test(parentSpanId)) {
      return {
        traceId,
        spanId: crypto.randomBytes(8).toString("hex"),
        parentSpanId,
      };
    }
  }
  return {
    traceId: crypto.randomBytes(16).toString("hex"),
    spanId: crypto.randomBytes(8).toString("hex"),
  };
}

export function emitOtelLog(
  severity: OtelSeverity,
  body: string,
  attrs?: Record<string, unknown>,
  trace?: OtelTraceContext,
): void {
  const sevNum = SEVERITY_NUMBER[severity];
  if (sevNum < minSeverityNumber()) return;

  const cleanAttrs = sanitizeOtelAttrs(attrs);
  const record: OtelLogRecord = {
    type: "log",
    service: getServiceName(),
    time: new Date().toISOString(),
    severity,
    severity_number: sevNum,
    ...(trace ? { trace_id: trace.traceId, span_id: trace.spanId } : {}),
    body,
    ...(Object.keys(cleanAttrs).length > 0 ? { attrs: cleanAttrs } : {}),
  };
  stdoutWriter(JSON.stringify(record));
}

export function emitOtelSpan(
  name: string,
  trace: OtelTraceContext,
  startMs: number,
  status: "ok" | "error",
  attrs?: Record<string, unknown>,
): void {
  const durationMs = Math.round(Math.max(0, Date.now() - startMs) * 100) / 100;
  const cleanAttrs = sanitizeOtelAttrs(attrs);
  const record: OtelSpanRecord = {
    type: "span",
    service: getServiceName(),
    trace_id: trace.traceId,
    span_id: trace.spanId,
    ...(trace.parentSpanId ? { parent_span_id: trace.parentSpanId } : {}),
    name,
    start: new Date(startMs).toISOString(),
    duration_ms: durationMs,
    status,
    ...(Object.keys(cleanAttrs).length > 0 ? { attrs: cleanAttrs } : {}),
  };
  stdoutWriter(JSON.stringify(record));
}

/**
 * Wraps a Next.js App Router handler to emit an OpenTelemetry JSON span + structured request log
 * to stdout on every request, propagating W3C `traceparent`.
 */
export async function withOtelRoute(
  name: string,
  request: Request,
  handler: (trace: OtelTraceContext, addAttrs: (attrs: Record<string, unknown>) => void) => Promise<NextResponse>,
): Promise<NextResponse> {
  const trace = startTraceContext(request);
  const startMs = Date.now();
  const url = new URL(request.url);
  const safePath = sanitizeLoggedPath(url.pathname);
  const extraAttrs: Record<string, unknown> = {
    "http.request.method": request.method,
    "url.path": safePath,
  };
  const addAttrs = (attrs: Record<string, unknown>) => {
    Object.assign(extraAttrs, attrs);
  };

  try {
    const response = await handler(trace, addAttrs);
    extraAttrs["http.response.status_code"] = response.status;
    const isError = response.status >= 500;
    const severity: OtelSeverity = response.status >= 500 ? "ERROR" : response.status >= 400 ? "WARN" : "INFO";
    emitOtelLog(severity, `${request.method} ${safePath} ${response.status}`, extraAttrs, trace);
    emitOtelSpan(name, trace, startMs, isError ? "error" : "ok", extraAttrs);
    return response;
  } catch (err) {
    extraAttrs["error.message"] = err instanceof Error ? err.message : "Unhandled route error";
    extraAttrs["http.response.status_code"] = 500;
    emitOtelLog("ERROR", `${request.method} ${safePath} 500`, extraAttrs, trace);
    emitOtelSpan(name, trace, startMs, "error", extraAttrs);
    throw err;
  }
}
