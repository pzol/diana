import {
  TELEMETRY_MAX_BODY_BYTES,
  TELEMETRY_MAX_LOGS_PER_SCOPE,
  TELEMETRY_MAX_SPANS_PER_SCOPE,
  type AppAnalyticsPlatform,
  type OtlpKeyValue,
  type OtlpLogRecord,
  type OtlpSpan,
  type OtlpTelemetryRequest,
} from "@diana/contracts";
import { utf8ByteLength } from "../analytics/core";
import { sanitizeErrorForLog, toSanitizedOtlpAttrs } from "./privacy";
import { formatTraceparent, generateSpanId, generateTraceId, redactApiPath, type RandomBytesFn } from "./trace";

export const TELEMETRY_MAX_BUFFERED_SPANS = 200;
export const TELEMETRY_MAX_BUFFERED_LOGS = 200;
export const TELEMETRY_SCREEN_LINK_WINDOW_MS = 15_000;
export const TELEMETRY_IDLE_DEBOUNCE_MS = 5_000;
export const TELEMETRY_MAX_WAIT_MS = 30_000;
export const TELEMETRY_REQUEST_TIMEOUT_MS = 15_000;
export const TELEMETRY_BACKOFF_STEPS_MS = [5_000, 15_000, 45_000, 120_000, 300_000] as const;

export type TelemetryDebugSnapshot = {
  enabled: boolean;
  bufferedSpans: number;
  bufferedLogs: number;
  lastFlushAt: string | null;
  lastFlushStatus: number | null;
  lastError: string | null;
  flushing: boolean;
};

export type ApiSpanHandle = {
  traceId: string | null;
  spanId: string | null;
  traceparent: string | null;
  end: (result?: { statusCode?: number; error?: unknown }) => void;
};

export type ScreenNavigationHandle = {
  traceId: string | null;
  spanId: string | null;
  end: (opts?: { interrupted?: boolean }) => void;
};

export type ErrorLogContext = {
  screenId?: string;
  isFatal?: boolean;
  traceId?: string;
  spanId?: string;
};

export type TelemetryEngineOptions = {
  fetchFn: typeof fetch;
  serverUrl: () => string;
  platform: AppAnalyticsPlatform;
  appVersion: string;
  build: number;
  osVersion?: string;
  randomBytes?: RandomBytesFn;
  now?: () => number;
  initialEnabled?: boolean;
  initialReady?: boolean;
  screenLinkWindowMs?: number;
  idleDebounceMs?: number;
  maxWaitMs?: number;
  requestTimeoutMs?: number;
  backoffStepsMs?: readonly number[];
  maxBodyBytes?: number;
  maxBufferedSpans?: number;
  maxBufferedLogs?: number;
};

type ActiveScreenTrace = {
  traceId: string;
  spanId: string;
  screenId: string;
  startedAtMs: number;
};

function msToUnixNanoString(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  return `${safeMs}000000`;
}

/**
 * Pure, Node-testable OTLP/JSON diagnostics & telemetry engine (Spec 0205).
 * - Opt-out model (enabled by default); turning off immediately aborts in-flight sends,
 *   wipes buffered spans & logs, clears active screen trace, and stops emitting `traceparent`.
 * - Never sends `Authorization` or `X-Device-Id` headers.
 */
export class TelemetryEngine {
  private readonly now: () => number;
  private readonly randomBytes?: RandomBytesFn;
  private readonly screenLinkWindowMs: number;
  private readonly idleDebounceMs: number;
  private readonly maxWaitMs: number;
  private readonly requestTimeoutMs: number;
  private readonly backoffStepsMs: readonly number[];
  private readonly maxBodyBytes: number;
  private readonly maxBufferedSpans: number;
  private readonly maxBufferedLogs: number;
  private readonly resourceAttributes: OtlpKeyValue[];

  private enabled: boolean;
  private privacyReady: boolean;
  private spans: OtlpSpan[] = [];
  private logs: OtlpLogRecord[] = [];
  private activeScreenTrace: ActiveScreenTrace | null = null;

  private optOutEpoch = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffTimer: ReturnType<typeof setTimeout> | null = null;
  private consecutiveFailures = 0;

  private inflightController: AbortController | null = null;
  private inflightPromise: Promise<void> | null = null;
  private flushing = false;
  private pendingFatalFlush = false;

  private lastFlushAt: string | null = null;
  private lastFlushStatus: number | null = null;
  private lastError: string | null = null;

  private listeners = new Set<() => void>();
  private cachedSnapshot: TelemetryDebugSnapshot | null = null;

  constructor(private readonly opts: TelemetryEngineOptions) {
    this.now = opts.now ?? (() => Date.now());
    this.randomBytes = opts.randomBytes;
    this.screenLinkWindowMs = opts.screenLinkWindowMs ?? TELEMETRY_SCREEN_LINK_WINDOW_MS;
    this.idleDebounceMs = opts.idleDebounceMs ?? TELEMETRY_IDLE_DEBOUNCE_MS;
    this.maxWaitMs = opts.maxWaitMs ?? TELEMETRY_MAX_WAIT_MS;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? TELEMETRY_REQUEST_TIMEOUT_MS;
    this.backoffStepsMs = opts.backoffStepsMs ?? TELEMETRY_BACKOFF_STEPS_MS;
    this.maxBodyBytes = opts.maxBodyBytes ?? TELEMETRY_MAX_BODY_BYTES;
    this.maxBufferedSpans = opts.maxBufferedSpans ?? TELEMETRY_MAX_BUFFERED_SPANS;
    this.maxBufferedLogs = opts.maxBufferedLogs ?? TELEMETRY_MAX_BUFFERED_LOGS;
    this.enabled = opts.initialEnabled ?? true;
    this.privacyReady = opts.initialReady ?? true;

    this.resourceAttributes = toSanitizedOtlpAttrs({
      "service.name": "diana-mobile",
      "service.version": opts.appVersion,
      "diana.origin": "app",
      "app.platform": opts.platform,
      "app.version": opts.appVersion,
      "app.build": opts.build,
      "os.name": opts.platform,
      "os.version": opts.osVersion,
    });
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setPrivacyReady(enabled: boolean): void {
    const wasReady = this.privacyReady;
    this.privacyReady = true;
    if (!enabled) {
      if (this.enabled) {
        this.setEnabled(false);
      } else if (!wasReady) {
        this.clearAllTimers();
        this.pendingFatalFlush = false;
        this.spans = [];
        this.logs = [];
        this.activeScreenTrace = null;
        this.emitSnapshot();
      }
      return;
    }

    if (!this.enabled) {
      this.setEnabled(true);
      return;
    }

    if (!wasReady) {
      this.emitSnapshot();
      if (this.pendingFatalFlush && this.logs.length > 0) {
        this.pendingFatalFlush = false;
        void this.flush();
      } else if (this.spans.length > 0 || this.logs.length > 0) {
        this.scheduleFlush();
      }
    }
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;

    if (!enabled) {
      this.optOutEpoch += 1;
      this.clearAllTimers();
      if (this.inflightController) {
        this.inflightController.abort();
        this.inflightController = null;
      }
      this.flushing = false;
      this.inflightPromise = null;
      this.pendingFatalFlush = false;
      this.consecutiveFailures = 0;
      this.spans = [];
      this.logs = [];
      this.activeScreenTrace = null;
    }

    this.emitSnapshot();
  }

  private getActiveScreenTraceIfFresh(nowMs: number): ActiveScreenTrace | null {
    if (!this.activeScreenTrace) return null;
    if (nowMs - this.activeScreenTrace.startedAtMs > this.screenLinkWindowMs) {
      return null;
    }
    return this.activeScreenTrace;
  }

  private pushSpan(span: OtlpSpan): void {
    if (!this.enabled) return;
    this.spans.push(span);
    if (this.spans.length > this.maxBufferedSpans) {
      this.spans.splice(0, this.spans.length - this.maxBufferedSpans);
    }
    if (this.privacyReady) {
      this.scheduleFlush();
    }
    this.emitSnapshot();
  }

  startScreenNavigation(screenId: string): ScreenNavigationHandle {
    if (!this.enabled) {
      return { traceId: null, spanId: null, end: () => {} };
    }
    const cleanScreen = screenId.trim().slice(0, 120) || "unknown";
    const traceId = generateTraceId(this.randomBytes);
    const spanId = generateSpanId(this.randomBytes);
    const startMs = this.now();
    const epoch = this.optOutEpoch;
    this.activeScreenTrace = { traceId, spanId, screenId: cleanScreen, startedAtMs: startMs };

    let ended = false;
    return {
      traceId,
      spanId,
      end: (opts?: { interrupted?: boolean }) => {
        if (ended || !this.enabled || epoch !== this.optOutEpoch) return;
        ended = true;
        const endMs = Math.max(startMs, this.now());
        const durationMs = Math.max(0, Math.round(endMs - startMs));
        this.pushSpan({
          traceId,
          spanId,
          name: `screen.navigation.${cleanScreen}`,
          kind: 1,
          startTimeUnixNano: msToUnixNanoString(startMs),
          endTimeUnixNano: msToUnixNanoString(endMs),
          attributes: toSanitizedOtlpAttrs({
            "screen.id": cleanScreen,
            "screen.name": cleanScreen,
            "screen.interrupted": Boolean(opts?.interrupted),
            duration_ms: durationMs,
          }),
          status: { code: 1 },
        });
      },
    };
  }

  startApiSpan(method: string, rawPath: string, opts?: { screenId?: string; detached?: boolean }): ApiSpanHandle {
    if (!this.enabled || !this.privacyReady) {
      return { traceId: null, spanId: null, traceparent: null, end: () => {} };
    }

    const startMs = this.now();
    const epoch = this.optOutEpoch;
    const activeScreen = opts?.detached ? null : this.getActiveScreenTraceIfFresh(startMs);
    const traceId = activeScreen ? activeScreen.traceId : generateTraceId(this.randomBytes);
    const parentSpanId = activeScreen ? activeScreen.spanId : undefined;
    const spanId = generateSpanId(this.randomBytes);
    const traceparent = formatTraceparent(traceId, spanId, true);
    const upperMethod = (method || "GET").toUpperCase();
    const route = redactApiPath(rawPath);
    const screenId = opts?.screenId ?? activeScreen?.screenId;

    let ended = false;
    return {
      traceId,
      spanId,
      traceparent,
      end: (result?: { statusCode?: number; error?: unknown }) => {
        if (ended || !this.enabled || epoch !== this.optOutEpoch) return;
        ended = true;
        const endMs = Math.max(startMs, this.now());
        const durationMs = Math.max(0, Math.round(endMs - startMs));
        const hasError = Boolean(result?.error) || (typeof result?.statusCode === "number" && result.statusCode >= 500);
        const sanitizedErr = result?.error ? sanitizeErrorForLog(result.error) : null;

        this.pushSpan({
          traceId,
          spanId,
          ...(parentSpanId ? { parentSpanId } : {}),
          name: `${upperMethod} ${route}`,
          kind: 3,
          startTimeUnixNano: msToUnixNanoString(startMs),
          endTimeUnixNano: msToUnixNanoString(endMs),
          attributes: toSanitizedOtlpAttrs({
            "http.request.method": upperMethod,
            "http.route": route,
            "http.response.status_code": result?.statusCode,
            duration_ms: durationMs,
            "screen.id": screenId,
            "error.type": sanitizedErr?.type,
          }),
          status: hasError
            ? { code: 2, ...(sanitizedErr ? { message: sanitizedErr.body.slice(0, 200) } : {}) }
            : { code: 1 },
        });
      },
    };
  }

  recordErrorLog(err: unknown, context?: ErrorLogContext): void {
    if (!this.enabled) return;
    const nowMs = this.now();
    const { type, body } = sanitizeErrorForLog(err);
    const activeScreen = this.getActiveScreenTraceIfFresh(nowMs);
    const isFatal = Boolean(context?.isFatal);

    const record: OtlpLogRecord = {
      timeUnixNano: msToUnixNanoString(nowMs),
      severityNumber: isFatal ? 21 : 17,
      severityText: isFatal ? "FATAL" : "ERROR",
      body: { stringValue: body },
      attributes: toSanitizedOtlpAttrs({
        "error.type": type,
        "error.message": body,
        "screen.id": context?.screenId ?? activeScreen?.screenId,
      }),
      ...(context?.traceId ? { traceId: context.traceId } : activeScreen ? { traceId: activeScreen.traceId } : {}),
      ...(context?.spanId ? { spanId: context.spanId } : activeScreen ? { spanId: activeScreen.spanId } : {}),
    };

    if (isFatal) {
      this.logs.unshift(record);
      if (this.logs.length > this.maxBufferedLogs) {
        this.logs.length = this.maxBufferedLogs;
      }
      if (!this.privacyReady || this.inflightPromise) {
        this.pendingFatalFlush = true;
      }
      this.emitSnapshot();
      if (this.privacyReady) {
        void this.flush();
      }
      return;
    }

    this.logs.push(record);
    if (this.logs.length > this.maxBufferedLogs) {
      this.logs.splice(0, this.logs.length - this.maxBufferedLogs);
    }
    if (this.privacyReady) {
      this.scheduleFlush();
    }
    this.emitSnapshot();
  }

  onAppStateChange(nextState: "active" | "background" | "inactive"): void {
    if (
      nextState === "background" &&
      this.enabled &&
      this.privacyReady &&
      (this.spans.length > 0 || this.logs.length > 0)
    ) {
      void this.flush();
    }
  }

  onWebVisibilityChange(hidden: boolean): void {
    if (hidden && this.enabled && this.privacyReady && (this.spans.length > 0 || this.logs.length > 0)) {
      void this.flush({ keepalive: true });
    }
  }

  private buildPayload(spanSlice: OtlpSpan[], logSlice: OtlpLogRecord[]): OtlpTelemetryRequest {
    const req: OtlpTelemetryRequest = {};
    if (spanSlice.length > 0) {
      req.resourceSpans = [
        {
          resource: { attributes: this.resourceAttributes },
          scopeSpans: [
            {
              scope: { name: "diana-mobile-telemetry", version: this.opts.appVersion },
              spans: spanSlice,
            },
          ],
        },
      ];
    }
    if (logSlice.length > 0) {
      req.resourceLogs = [
        {
          resource: { attributes: this.resourceAttributes },
          scopeLogs: [
            {
              scope: { name: "diana-mobile-telemetry", version: this.opts.appVersion },
              logRecords: logSlice,
            },
          ],
        },
      ];
    }
    return req;
  }

  private fitBatch(): {
    spans: OtlpSpan[];
    logs: OtlpLogRecord[];
    body: string;
    dropOversized: "span" | "log" | null;
  } {
    let spanCount = Math.min(this.spans.length, TELEMETRY_MAX_SPANS_PER_SCOPE);
    let logCount = Math.min(this.logs.length, TELEMETRY_MAX_LOGS_PER_SCOPE);

    const serialize = (sc: number, lc: number) =>
      JSON.stringify(this.buildPayload(this.spans.slice(0, sc), this.logs.slice(0, lc)));

    let body = serialize(spanCount, logCount);
    while (
      utf8ByteLength(body) > this.maxBodyBytes &&
      (spanCount > 1 || logCount > 1 || (spanCount > 0 && logCount > 0))
    ) {
      // Prioritize logs over spans when trimming so errors are delivered promptly.
      if (spanCount > 0 && logCount > 0) {
        if (spanCount > 1) {
          spanCount = Math.floor(spanCount / 2);
        } else {
          spanCount = 0;
        }
      } else if (spanCount > 1) {
        spanCount = Math.floor(spanCount / 2);
      } else if (logCount > 1) {
        logCount = Math.floor(logCount / 2);
      }
      body = serialize(spanCount, logCount);
    }

    if (utf8ByteLength(body) > this.maxBodyBytes) {
      return {
        spans: [],
        logs: [],
        body: "",
        dropOversized: logCount > 0 ? "log" : spanCount > 0 ? "span" : null,
      };
    }

    return {
      spans: this.spans.slice(0, spanCount),
      logs: this.logs.slice(0, logCount),
      body,
      dropOversized: null,
    };
  }

  async flush(options?: { keepalive?: boolean }): Promise<void> {
    if (!this.enabled || !this.privacyReady) return;
    if (this.spans.length === 0 && this.logs.length === 0) return;
    if (this.inflightPromise) return this.inflightPromise;

    this.clearFlushTimers();

    let finished = false;
    const run = async () => {
      const epoch = this.optOutEpoch;
      this.flushing = true;
      this.emitSnapshot();

      try {
        while (this.enabled && epoch === this.optOutEpoch && (this.spans.length > 0 || this.logs.length > 0)) {
          const { spans: sentSpans, logs: sentLogs, body, dropOversized } = this.fitBatch();
          if (dropOversized === "log") {
            this.logs.shift();
            continue;
          }
          if (dropOversized === "span") {
            this.spans.shift();
            continue;
          }
          if (sentSpans.length === 0 && sentLogs.length === 0) break;

          const baseUrl = this.opts.serverUrl().replace(/\/+$/, "");
          if (!baseUrl) {
            this.lastError = "No diagnostics server URL configured";
            this.scheduleBackoff();
            break;
          }

          const controller = new AbortController();
          this.inflightController = controller;
          const timeoutId = setTimeout(() => controller.abort(), this.requestTimeoutMs);

          try {
            const init: RequestInit = {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body,
              signal: controller.signal,
              ...(options?.keepalive ? { keepalive: true } : {}),
            };
            const response = await this.opts.fetchFn(`${baseUrl}/api/diagnostics/telemetry`, init);

            if (!this.enabled || epoch !== this.optOutEpoch) {
              return;
            }

            this.lastFlushStatus = response.status;

            if (response.ok) {
              if (sentSpans.length > 0) {
                const sentSpanSet = new Set(sentSpans);
                this.spans = this.spans.filter((s) => !sentSpanSet.has(s));
              }
              if (sentLogs.length > 0) {
                const sentLogSet = new Set(sentLogs);
                this.logs = this.logs.filter((l) => !sentLogSet.has(l));
              }
              this.consecutiveFailures = 0;
              this.clearBackoffTimer();
              this.lastFlushAt = new Date(this.now()).toISOString();
              this.lastError = null;
              this.emitSnapshot();
              if (this.spans.length > 0 || this.logs.length > 0) {
                this.scheduleFlush();
              }
              break;
            } else if (response.status >= 400 && response.status < 500 && response.status !== 429) {
              if (sentSpans.length > 0) {
                const sentSpanSet = new Set(sentSpans);
                this.spans = this.spans.filter((s) => !sentSpanSet.has(s));
              }
              if (sentLogs.length > 0) {
                const sentLogSet = new Set(sentLogs);
                this.logs = this.logs.filter((l) => !sentLogSet.has(l));
              }
              this.consecutiveFailures = 0;
              this.clearBackoffTimer();
              this.lastError = `HTTP ${response.status}`;
              this.emitSnapshot();
              if (this.spans.length > 0 || this.logs.length > 0) {
                this.scheduleFlush();
              }
              break;
            } else {
              this.lastError = `HTTP ${response.status}`;
              this.scheduleBackoff();
              break;
            }
          } catch (err: unknown) {
            if (!this.enabled || epoch !== this.optOutEpoch) {
              return;
            }
            this.lastError = err instanceof Error ? err.message : "Network error";
            this.scheduleBackoff();
            break;
          } finally {
            clearTimeout(timeoutId);
            if (this.inflightController === controller) {
              this.inflightController = null;
            }
          }
        }
      } finally {
        finished = true;
        if (epoch === this.optOutEpoch) {
          this.flushing = false;
          this.inflightPromise = null;
          this.emitSnapshot();
          const shouldFollowUp = this.pendingFatalFlush;
          this.pendingFatalFlush = false;
          if (shouldFollowUp && this.enabled && this.privacyReady && this.logs.length > 0) {
            void this.flush();
          }
        }
      }
    };

    const promise = run();
    if (!finished) {
      this.inflightPromise = promise;
    }
    return promise;
  }

  private clearBackoffTimer(): void {
    if (this.backoffTimer !== null) {
      clearTimeout(this.backoffTimer);
      this.backoffTimer = null;
    }
  }

  private scheduleFlush(): void {
    if (!this.enabled || !this.privacyReady || this.backoffTimer !== null) return;

    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      void this.flush();
    }, this.idleDebounceMs);

    if (this.maxWaitTimer === null) {
      this.maxWaitTimer = setTimeout(() => {
        this.maxWaitTimer = null;
        void this.flush();
      }, this.maxWaitMs);
    }
  }

  private scheduleBackoff(): void {
    if (!this.enabled) return;
    this.clearAllTimers();
    const idx = Math.min(this.consecutiveFailures, this.backoffStepsMs.length - 1);
    const delay = this.backoffStepsMs[idx] ?? TELEMETRY_BACKOFF_STEPS_MS[TELEMETRY_BACKOFF_STEPS_MS.length - 1];
    this.consecutiveFailures += 1;
    this.backoffTimer = setTimeout(() => {
      this.backoffTimer = null;
      void this.flush();
    }, delay);
  }

  private clearFlushTimers(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.maxWaitTimer !== null) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }
  }

  private clearAllTimers(): void {
    this.clearFlushTimers();
    if (this.backoffTimer !== null) {
      clearTimeout(this.backoffTimer);
      this.backoffTimer = null;
    }
  }

  getDebugSnapshot(): TelemetryDebugSnapshot {
    if (!this.cachedSnapshot) {
      this.cachedSnapshot = {
        enabled: this.enabled,
        bufferedSpans: this.spans.length,
        bufferedLogs: this.logs.length,
        lastFlushAt: this.lastFlushAt,
        lastFlushStatus: this.lastFlushStatus,
        lastError: this.lastError,
        flushing: this.flushing,
      };
    }
    return this.cachedSnapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitSnapshot(): void {
    this.cachedSnapshot = null;
    for (const listener of this.listeners) {
      listener();
    }
  }

  dispose(): void {
    this.clearAllTimers();
    if (this.inflightController) {
      this.inflightController.abort();
      this.inflightController = null;
    }
    this.flushing = false;
    this.inflightPromise = null;
    this.pendingFatalFlush = false;
  }
}
