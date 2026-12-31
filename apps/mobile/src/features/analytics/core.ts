import {
  APP_ANALYTICS_ALLOWED_PARAMS,
  APP_ANALYTICS_EVENT_SCHEMAS,
  APP_ANALYTICS_MAX_BATCH_EVENTS,
  APP_ANALYTICS_MAX_BODY_BYTES,
  APP_ANALYTICS_SCHEMA_VERSION,
  isKnownAppAnalyticsEventId,
  looksLikePii,
  type AppAnalyticsBatchRequest,
  type AppAnalyticsEventEnvelope,
  type AppAnalyticsEventId,
  type AppAnalyticsEventParamsMap,
  type AppAnalyticsNetworkState,
  type AppAnalyticsPlatform,
  type AppAnalyticsUserProperties,
} from "@diana/contracts";
import { AnalyticsQueue, type AnalyticsKeyValueStorage } from "./queue";

export const ANALYTICS_INSTALL_ID_KEY = "diana.analytics.install_id.v1";
export const ANALYTICS_IDLE_DEBOUNCE_MS = 5_000;
export const ANALYTICS_MAX_WAIT_MS = 30_000;
export const ANALYTICS_SESSION_TIMEOUT_MS = 30 * 60 * 1000;
export const ANALYTICS_REQUEST_TIMEOUT_MS = 15_000;
export const ANALYTICS_BACKOFF_STEPS_MS = [5_000, 15_000, 45_000, 120_000, 300_000] as const;

export type AnalyticsDebugSnapshot = {
  enabled: boolean;
  installId: string;
  queueCount: number;
  lastFlushAt: string | null;
  lastFlushStatus: number | null;
  lastError: string | null;
  flushing: boolean;
};

export type AnalyticsEngineOptions = {
  storage: AnalyticsKeyValueStorage;
  fetchFn: typeof fetch;
  serverUrl: () => string;
  platform: AppAnalyticsPlatform;
  appVersion: string;
  build: number;
  osVersion?: string;
  randomUUID: () => string;
  now?: () => number;
  isDev?: boolean;
  onDevViolation?: (message: string) => void;
  initialEnabled?: boolean;
  initialReady?: boolean;
  initialNetworkState?: AppAnalyticsNetworkState;
  idleDebounceMs?: number;
  maxWaitMs?: number;
  sessionTimeoutMs?: number;
  requestTimeoutMs?: number;
  backoffStepsMs?: readonly number[];
  maxBodyBytes?: number;
  maxQueueEvents?: number;
  maxEventAgeMs?: number;
};

export function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Pure, Node-testable Xenia-style mobile analytics engine (Spec 0205).
 * - Opt-out model (enabled by default); opting out immediately aborts in-flight sends,
 *   wipes memory + AsyncStorage chunks, clears debug buffer, and rotates `install_id`.
 * - Never sends `Authorization`, `X-Device-Id`, or `ownerId`.
 */
export class AnalyticsEngine {
  private readonly queue: AnalyticsQueue;
  private readonly now: () => number;
  private readonly isDev: boolean;
  private readonly idleDebounceMs: number;
  private readonly maxWaitMs: number;
  private readonly sessionTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly backoffStepsMs: readonly number[];
  private readonly maxBodyBytes: number;

  private enabled: boolean;
  private privacyReady: boolean;
  private installIdReady = false;
  private installId: string;
  private installIdRotated = false;
  private sessionId: number;
  private sequenceIndex = 0;
  private lastEventName = "session_start";
  private lastEventTsMs: number;
  private networkState: AppAnalyticsNetworkState | undefined;
  private foregroundStartMs: number | null;
  private backgroundedAtMs: number | null = null;
  private engagementTimeMs = 0;
  private currentScreen: string | null = null;
  private loggedIn = false;

  private optOutEpoch = 0;
  private initPromise: Promise<void> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffTimer: ReturnType<typeof setTimeout> | null = null;
  private consecutiveFailures = 0;

  private inflightController: AbortController | null = null;
  private inflightPromise: Promise<void> | null = null;
  private flushing = false;

  private lastFlushAt: string | null = null;
  private lastFlushStatus: number | null = null;
  private lastError: string | null = null;

  private listeners = new Set<() => void>();
  private cachedSnapshot: AnalyticsDebugSnapshot | null = null;

  constructor(private readonly opts: AnalyticsEngineOptions) {
    this.now = opts.now ?? (() => Date.now());
    this.isDev = opts.isDev ?? false;
    this.idleDebounceMs = opts.idleDebounceMs ?? ANALYTICS_IDLE_DEBOUNCE_MS;
    this.maxWaitMs = opts.maxWaitMs ?? ANALYTICS_MAX_WAIT_MS;
    this.sessionTimeoutMs = opts.sessionTimeoutMs ?? ANALYTICS_SESSION_TIMEOUT_MS;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? ANALYTICS_REQUEST_TIMEOUT_MS;
    this.backoffStepsMs = opts.backoffStepsMs ?? ANALYTICS_BACKOFF_STEPS_MS;
    this.maxBodyBytes = opts.maxBodyBytes ?? APP_ANALYTICS_MAX_BODY_BYTES;
    this.enabled = opts.initialEnabled ?? true;
    this.privacyReady = opts.initialReady ?? true;
    this.installId = opts.randomUUID();

    const startMs = this.now();
    this.sessionId = Math.max(1, Math.floor(startMs / 1000));
    this.sequenceIndex = 0;
    this.lastEventName = "session_start";
    this.lastEventTsMs = startMs;
    this.networkState = opts.initialNetworkState;
    this.foregroundStartMs = startMs;

    this.queue = new AnalyticsQueue(opts.storage, {
      maxEvents: opts.maxQueueEvents,
      maxEventAgeMs: opts.maxEventAgeMs,
      now: this.now,
    });
  }

  getInstallId(): string {
    return this.installId;
  }

  getSessionId(): number {
    return this.sessionId;
  }

  getQueueSize(): number {
    return this.queue.size;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setScreen(screenId: string | null): void {
    this.currentScreen = screenId && screenId.trim().length > 0 ? screenId.trim().slice(0, 120) : null;
  }

  setLoggedIn(loggedIn: boolean): void {
    this.loggedIn = loggedIn;
  }

  setNetworkState(state: AppAnalyticsNetworkState | undefined): void {
    this.networkState = state;
  }

  private resetSession(nowMs: number): void {
    this.sessionId = Math.max(1, Math.floor(nowMs / 1000));
    this.sequenceIndex = 0;
    this.lastEventName = "session_start";
    this.lastEventTsMs = nowMs;
    this.engagementTimeMs = 0;
  }

  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      try {
        const storedInstallId = await this.opts.storage.getItem(ANALYTICS_INSTALL_ID_KEY);
        if (!this.installIdRotated) {
          if (storedInstallId) {
            this.installId = storedInstallId;
          } else {
            await this.opts.storage.setItem(ANALYTICS_INSTALL_ID_KEY, this.installId).catch(() => {});
          }
        }
      } catch {
        // Keep in-memory installId on storage error.
      } finally {
        this.installIdReady = true;
      }

      if (!this.enabled) {
        await this.queue.wipe();
        this.emitSnapshot();
        return;
      }

      await this.queue.hydrate();
      if (!this.enabled) {
        await this.queue.wipe();
        this.emitSnapshot();
        return;
      }

      this.emitSnapshot();
      if (this.queue.size > 0) {
        this.scheduleFlush();
      }
    })();
    return this.initPromise;
  }

  private reportDevViolation(message: string): void {
    if (!this.isDev) return;
    if (this.opts.onDevViolation) {
      this.opts.onDevViolation(message);
    } else {
      console.warn(`[analytics] ${message}`);
    }
  }

  private captureEngagementMs(nowMs: number): number {
    if (this.foregroundStartMs !== null && nowMs > this.foregroundStartMs) {
      this.engagementTimeMs += nowMs - this.foregroundStartMs;
      this.foregroundStartMs = nowMs;
    }
    return Math.max(0, Math.round(this.engagementTimeMs));
  }

  track<K extends AppAnalyticsEventId>(id: K, params?: AppAnalyticsEventParamsMap[K]): boolean;
  track(id: string, params?: Record<string, unknown>): boolean;
  track(id: string, params?: Record<string, unknown>): boolean {
    if (!this.enabled) return false;

    if (!isKnownAppAnalyticsEventId(id)) {
      this.reportDevViolation(`Unknown analytics event id "${id}"`);
      return false;
    }

    const allowedKeys = APP_ANALYTICS_ALLOWED_PARAMS[id];
    const sanitizedParams: Record<string, unknown> = {};
    if (params && typeof params === "object") {
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined) continue;
        if (!allowedKeys.has(key)) {
          this.reportDevViolation(`Stripped unknown param "${key}" from analytics event "${id}"`);
          continue;
        }
        if (typeof value === "string" && looksLikePii(value)) {
          this.reportDevViolation(`Stripped PII-like param "${key}" from analytics event "${id}"`);
          continue;
        }
        sanitizedParams[key] = value;
      }
    }

    if (this.isDev) {
      const schema = APP_ANALYTICS_EVENT_SCHEMAS[id];
      const parsed = schema.safeParse(sanitizedParams);
      if (!parsed.success) {
        this.reportDevViolation(`Invalid params for analytics event "${id}": ${parsed.error.message}`);
      }
    }

    const nowMs = this.now();
    const engagementMs = this.captureEngagementMs(nowMs);
    const sequenceIndex = this.sequenceIndex;
    const predecessorEvent = this.lastEventName;
    const elapsedMsSincePrev = Math.max(0, Math.round(nowMs - this.lastEventTsMs));
    this.sequenceIndex += 1;
    this.lastEventName = id;
    this.lastEventTsMs = nowMs;

    const envelope: AppAnalyticsEventEnvelope = {
      id,
      event_id: this.opts.randomUUID(),
      timestamp: Math.max(1, Math.round(nowMs)),
      session_id: this.sessionId,
      sequence_index: sequenceIndex,
      predecessor_event: predecessorEvent,
      elapsed_ms_since_prev: elapsedMsSincePrev,
      ...(this.networkState ? { network_state: this.networkState } : {}),
      engagement_time_msec: engagementMs,
      ...(this.currentScreen ? { screen: this.currentScreen } : {}),
      params: sanitizedParams,
    };

    this.queue.enqueue(envelope);
    this.scheduleFlush();
    this.emitSnapshot();
    return true;
  }

  setPrivacyReady(enabled: boolean): void {
    const wasReady = this.privacyReady;
    this.privacyReady = true;
    if (!enabled) {
      if (this.enabled) {
        this.onEnabledChange(false);
      } else if (!wasReady) {
        this.clearAllTimers();
        void this.queue.wipe();
        this.emitSnapshot();
      }
      return;
    }

    if (!this.enabled) {
      this.onEnabledChange(true);
      return;
    }

    if (!wasReady) {
      this.emitSnapshot();
      if (this.queue.size > 0) {
        this.scheduleFlush();
      }
    }
  }

  onEnabledChange(enabled: boolean): void {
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
      this.consecutiveFailures = 0;
      this.installIdRotated = true;
      this.installId = this.opts.randomUUID();
      this.installIdReady = true;
      void this.opts.storage.setItem(ANALYTICS_INSTALL_ID_KEY, this.installId).catch(() => {});
      void this.queue.wipe();
      this.emitSnapshot();
      return;
    }

    const nowMs = this.now();
    this.resetSession(nowMs);
    this.foregroundStartMs = nowMs;
    this.backgroundedAtMs = null;
    void this.queue.hydrate();
    this.emitSnapshot();
  }

  onAppStateChange(nextState: "active" | "background" | "inactive"): void {
    const nowMs = this.now();
    if (nextState === "background") {
      this.captureEngagementMs(nowMs);
      this.foregroundStartMs = null;
      this.backgroundedAtMs = nowMs;
      void this.flush();
      return;
    }

    if (nextState === "active") {
      if (this.backgroundedAtMs !== null && nowMs - this.backgroundedAtMs >= this.sessionTimeoutMs) {
        this.resetSession(nowMs);
      }
      this.backgroundedAtMs = null;
      this.foregroundStartMs = nowMs;
    }
  }

  onWebVisibilityChange(hidden: boolean): void {
    const nowMs = this.now();
    if (hidden) {
      this.captureEngagementMs(nowMs);
      this.foregroundStartMs = null;
      this.backgroundedAtMs = nowMs;
      void this.flush({ keepalive: true });
      return;
    }

    if (this.backgroundedAtMs !== null && nowMs - this.backgroundedAtMs >= this.sessionTimeoutMs) {
      this.resetSession(nowMs);
    }
    this.backgroundedAtMs = null;
    this.foregroundStartMs = nowMs;
  }

  private buildUserProperties(): AppAnalyticsUserProperties {
    return {
      platform: this.opts.platform,
      app_version: this.opts.appVersion,
      build: this.opts.build,
      logged_in: this.loggedIn,
      ...(this.opts.osVersion ? { os_version: this.opts.osVersion } : {}),
    };
  }

  private buildSizedPayload(candidates: AppAnalyticsEventEnvelope[]): {
    batch: AppAnalyticsEventEnvelope[];
    body: string;
    oversizedSingleId: string | null;
  } {
    let batch = candidates.slice(0, APP_ANALYTICS_MAX_BATCH_EVENTS);
    const makeBody = (events: AppAnalyticsEventEnvelope[]) => {
      const req: AppAnalyticsBatchRequest = {
        schemaVersion: APP_ANALYTICS_SCHEMA_VERSION,
        install_id: this.installId,
        consent: {
          analytics: true,
          version: APP_ANALYTICS_SCHEMA_VERSION,
        },
        user_properties: this.buildUserProperties(),
        events,
      };
      return JSON.stringify(req);
    };

    let body = makeBody(batch);
    while (utf8ByteLength(body) > this.maxBodyBytes && batch.length > 1) {
      batch = batch.slice(0, Math.max(1, Math.floor(batch.length / 2)));
      body = makeBody(batch);
    }

    if (utf8ByteLength(body) > this.maxBodyBytes && batch.length === 1) {
      return {
        batch: [],
        body: "",
        oversizedSingleId: batch[0]?.event_id ?? null,
      };
    }

    return { batch, body, oversizedSingleId: null };
  }

  async flush(options?: { keepalive?: boolean; drainAll?: boolean }): Promise<void> {
    if (!this.enabled || !this.privacyReady || !this.installIdReady) return;
    if (this.queue.size === 0) return;
    if (this.inflightPromise) return this.inflightPromise;

    this.clearFlushTimers();

    let finished = false;
    const run = async () => {
      const epoch = this.optOutEpoch;
      this.flushing = true;
      this.emitSnapshot();

      try {
        while (this.enabled && epoch === this.optOutEpoch) {
          const candidates = this.queue.peekBatch(APP_ANALYTICS_MAX_BATCH_EVENTS);
          if (candidates.length === 0) break;

          const { batch, body, oversizedSingleId } = this.buildSizedPayload(candidates);
          if (oversizedSingleId) {
            this.queue.removeAcked([oversizedSingleId]);
            continue;
          }
          if (batch.length === 0) break;

          const baseUrl = this.opts.serverUrl().replace(/\/+$/, "");
          if (!baseUrl) {
            this.lastError = "No analytics server URL configured";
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
            const response = await this.opts.fetchFn(`${baseUrl}/api/analytics/events`, init);

            if (!this.enabled || epoch !== this.optOutEpoch) {
              return;
            }

            this.lastFlushStatus = response.status;

            if (response.ok) {
              this.queue.removeAcked(batch.map((e) => e.event_id));
              this.consecutiveFailures = 0;
              this.clearBackoffTimer();
              this.lastFlushAt = new Date(this.now()).toISOString();
              this.lastError = null;
              this.emitSnapshot();
              if (!options?.drainAll) {
                if (this.queue.size > 0) {
                  this.scheduleFlush();
                }
                break;
              }
            } else if (response.status >= 400 && response.status < 500 && response.status !== 429) {
              this.queue.removeAcked(batch.map((e) => e.event_id));
              this.consecutiveFailures = 0;
              this.clearBackoffTimer();
              this.lastError = `HTTP ${response.status}`;
              this.emitSnapshot();
              if (!options?.drainAll) {
                if (this.queue.size > 0) {
                  this.scheduleFlush();
                }
                break;
              }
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
    if (!this.enabled || !this.privacyReady || !this.installIdReady || this.backoffTimer !== null) return;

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
    const delay = this.backoffStepsMs[idx] ?? ANALYTICS_BACKOFF_STEPS_MS[ANALYTICS_BACKOFF_STEPS_MS.length - 1];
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

  getDebugSnapshot(): AnalyticsDebugSnapshot {
    if (!this.cachedSnapshot) {
      this.cachedSnapshot = {
        enabled: this.enabled,
        installId: this.installId,
        queueCount: this.queue.size,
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

  async flushPersistence(): Promise<void> {
    await this.queue.flushPersistence();
  }

  dispose(): void {
    this.clearAllTimers();
    if (this.inflightController) {
      this.inflightController.abort();
      this.inflightController = null;
    }
    this.flushing = false;
    this.inflightPromise = null;
  }
}
