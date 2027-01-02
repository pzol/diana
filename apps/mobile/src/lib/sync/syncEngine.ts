import {
  DIANA_API_VERSION_HEADER,
  isApiVersionUnsupported,
  MEAL_MEDALS_REQUIRED_API_VERSION,
  parseApiVersionHeader,
  SYNC_SCHEMA_VERSION,
  SyncEntityTypeSchema,
  SyncPullResponseSchema,
  SyncPushResponseSchema,
  type SyncEntityType,
  type SyncPlatform,
  type SyncPushRequest,
  type SyncPushResponse,
  type SyncRecordEnvelope,
  type SyncServerRecord,
} from "@diana/contracts";
import { SyncOutboxQueue, utf8ByteLength, type KeyValueStorage } from "./syncQueue";
import { isAuthExpiredStatus } from "./syncStatusCore";

export { utf8ByteLength };

export const OWNER_ID_KEY = "diana.sync.ownerId";
export const DEVICE_ID_KEY = "diana.sync.deviceId";
export const BACKFILLED_KEY = "diana.sync.backfilled.v1";
export const LAST_SERVER_SEQ_KEY = "diana.sync.lastServerSeq";
export const SYNC_CAPS_KEY = "diana.sync.caps";

export const IDLE_DEBOUNCE_MS = 5_000;
export const MAX_WAIT_MS = 60_000;
export const MAX_BATCH_RECORDS = 500;
export const MAX_BATCH_BYTES = 1024 * 1024;
export const KEEPALIVE_MAX_BATCH_BYTES = 60 * 1024;
export const REQUEST_TIMEOUT_MS = 20_000;
export const PULL_COOLDOWN_MS = 15_000;
export const BACKOFF_STEPS_MS = [5_000, 15_000, 45_000, 120_000, 300_000] as const;

export type SyncClientStatus = {
  ownerId: string;
  deviceId: string;
  serverUrl: string;
  queueSize: number;
  flushing: boolean;
  pulling: boolean;
  lastSyncAt: string | null;
  lastStatus: number | null;
  lastError: string | null;
  lastSyncedCount: number;
  lastPulledCount: number;
  lastServerSeq: number;
};

export type SyncEngineOptions = {
  storage: KeyValueStorage;
  fetchFn: typeof fetch;
  serverUrl: () => string;
  syncToken?: () => string | undefined;
  requireAuth?: boolean;
  platform: SyncPlatform;
  appVersion?: string;
  build?: number;
  randomUUID: () => string;
  now?: () => number;
  idleDebounceMs?: number;
  maxWaitMs?: number;
  requestTimeoutMs?: number;
  pullCooldownMs?: number;
  backoffStepsMs?: readonly number[];
  isOnline?: () => boolean;
  resolveFoodPhotoPayload?: (photoId: string) => Record<string, unknown> | null | undefined;
  onSyncComplete?: (info: { direction: "push" | "pull"; recordCount: number }) => void;
  onSyncError?: (info: { direction: "push" | "pull"; statusCode?: number; error?: unknown }) => void;
};

function isPermanentPayloadRejection(status: number): boolean {
  return status === 400 || status === 413 || status === 422;
}

function isDeferredPhotoRecord(rec: SyncRecordEnvelope): boolean {
  return rec.entityType === "food_photo" && rec.op === "upsert" && rec.payload?.__deferredPhoto === true;
}

/**
 * Drops records whose `entityType` is not recognized by this client before strict schema validation,
 * so future entity types added on the server never brick older mobile builds during pull.
 */
export function filterKnownPullResponseRecords(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.records)) return raw;
  const knownRecords = obj.records.filter(
    (rec) =>
      rec !== null &&
      typeof rec === "object" &&
      SyncEntityTypeSchema.safeParse((rec as Record<string, unknown>).entityType).success,
  );
  if (knownRecords.length === obj.records.length) return raw;
  return { ...obj, records: knownRecords };
}

/**
 * Pure, Node-testable Xenia-style mobile sync engine (Spec 0201).
 * - Holds mutations for `5 s` idle or at most `60 s` before flushing.
 * - Flushes immediately on app background / web visibility hidden.
 * - Keeps unsent records on 401/403/404/408/429/5xx/timeouts with exponential backoff;
 *   splits batches on 400/413/422 to isolate and drop only a malformed single record.
 * - Supports delta pull-on-activation (`pullIfNewer`) guarded by `lastServerSeq` and `pendingKeys`.
 */
export class SyncEngine {
  private readonly queue: SyncOutboxQueue;
  private readonly now: () => number;
  private readonly idleDebounceMs: number;
  private readonly maxWaitMs: number;
  private readonly requestTimeoutMs: number;
  private readonly pullCooldownMs: number;
  private readonly backoffStepsMs: readonly number[];
  private readonly isOnline: () => boolean;

  private ownerId: string;
  private deviceId: string;
  private authToken: string | null = null;
  private backfilled = false;
  private lastServerSeq = 0;
  private grantedCaps = new Set<string>();
  private lastPullCompletedAt: number | null = null;
  private pullNeedsRetry = false;
  private ownerEpoch = 0;
  private initPromise: Promise<void> | null = null;
  private initialized = false;
  private ownerReadFailed = false;

  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffTimer: ReturnType<typeof setTimeout> | null = null;
  private consecutiveFailures = 0;
  private batchLimitOverride: number | null = null;

  private inflightController: AbortController | null = null;
  private inflightPromise: Promise<void> | null = null;
  private pullInflightPromise: Promise<{ pulled: number; serverSeq: number }> | null = null;
  private flushing = false;
  private flushingKeepalive = false;
  private webHidden = false;

  private lastSyncAt: string | null = null;
  private lastStatus: number | null = null;
  private lastError: string | null = null;
  private lastSyncedCount = 0;
  private lastPulledCount = 0;
  private pulling = false;
  private serverApiVersion: number | null = null;
  private mealMedalPushDeferred = false;

  private listeners = new Set<() => void>();
  private cachedStatus: SyncClientStatus | null = null;

  constructor(private readonly opts: SyncEngineOptions) {
    this.now = opts.now ?? (() => Date.now());
    this.idleDebounceMs = opts.idleDebounceMs ?? IDLE_DEBOUNCE_MS;
    this.maxWaitMs = opts.maxWaitMs ?? MAX_WAIT_MS;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    this.pullCooldownMs = opts.pullCooldownMs ?? PULL_COOLDOWN_MS;
    this.backoffStepsMs = opts.backoffStepsMs ?? BACKOFF_STEPS_MS;
    this.isOnline = opts.isOnline ?? (() => true);
    this.queue = new SyncOutboxQueue(opts.storage);
    this.ownerId = opts.randomUUID();
    this.deviceId = opts.randomUUID();
  }

  getOwnerId(): string {
    return this.ownerId;
  }

  getDeviceId(): string {
    return this.deviceId;
  }

  getQueueSize(): number {
    return this.queue.size;
  }

  getLastServerSeq(): number {
    return this.lastServerSeq;
  }

  getServerApiVersion(): number | null {
    return this.serverApiVersion;
  }

  private recordServerApiVersion(res: Response): void {
    const parsed = parseApiVersionHeader(res.headers?.get?.(DIANA_API_VERSION_HEADER));
    if (parsed !== null) {
      this.serverApiVersion = parsed;
      if (!isApiVersionUnsupported(MEAL_MEDALS_REQUIRED_API_VERSION, parsed)) {
        this.mealMedalPushDeferred = false;
      }
    }
  }

  private isMealMedalServerSupported(): boolean {
    if (this.mealMedalPushDeferred) {
      return false;
    }
    if (
      this.serverApiVersion !== null &&
      isApiVersionUnsupported(MEAL_MEDALS_REQUIRED_API_VERSION, this.serverApiVersion)
    ) {
      return false;
    }
    return true;
  }

  private resolveAuthToken(): string | undefined {
    return this.authToken ?? this.opts.syncToken?.();
  }

  private hasActiveAuth(): boolean {
    return !this.opts.requireAuth || Boolean(this.resolveAuthToken());
  }

  private canAutoSync(): boolean {
    return this.hasActiveAuth() && !isAuthExpiredStatus(this.lastStatus);
  }

  setAuthToken(token: string | null): void {
    const normalized = token?.trim() ?? "";
    this.authToken = normalized.length > 0 ? normalized : null;
    this.emitStatus();
  }

  private lastServerSeqKeyFor(ownerId: string): string {
    return `${LAST_SERVER_SEQ_KEY}.${ownerId}`;
  }

  private syncCapsKeyFor(ownerId: string): string {
    return `${SYNC_CAPS_KEY}.${ownerId}`;
  }

  private parseStoredCaps(raw: string | null): Set<string> {
    if (!raw) return new Set();
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((v): v is string => typeof v === "string" && v.length > 0));
      }
    } catch {
      // Fall back to comma-separated format.
    }
    return new Set(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }

  private async persistStoredCap(ownerId: string, cap: string): Promise<void> {
    if (this.grantedCaps.has(cap)) return;
    this.grantedCaps.add(cap);
    await this.opts.storage
      .setItem(this.syncCapsKeyFor(ownerId), JSON.stringify(Array.from(this.grantedCaps)))
      .catch(() => {});
  }

  private detachInflight(): void {
    this.ownerEpoch += 1;
    this.clearAllTimers();
    if (this.inflightController) {
      this.inflightController.abort();
      this.inflightController = null;
      this.flushing = false;
      this.flushingKeepalive = false;
      this.inflightPromise = null;
    }
    this.pullInflightPromise = null;
    this.pulling = false;
    this.lastPullCompletedAt = null;
    this.pullNeedsRetry = false;
  }

  async adoptAuthenticatedOwner(ownerId: string, sessionToken: string): Promise<{ switchedOwner: boolean }> {
    await this.init();
    // Bump epoch and cancel/detach any in-flight push or pull from the previous owner so stale
    // ACKs or pull cursors can never drop rewritten records or advance the canonical owner's cursor.
    this.detachInflight();

    const normalizedToken = sessionToken.trim();
    this.authToken = normalizedToken.length > 0 ? normalizedToken : null;

    const switchedOwner = this.ownerId !== ownerId;
    this.ownerId = ownerId;
    this.ownerReadFailed = false;
    await this.opts.storage.setItem(OWNER_ID_KEY, ownerId).catch(() => {});
    this.queue.rewriteOwnerId(ownerId);

    if (switchedOwner) {
      const [savedOwnerSeq, savedOwnerCaps] = await Promise.all([
        this.opts.storage.getItem(this.lastServerSeqKeyFor(ownerId)).catch(() => null),
        this.opts.storage.getItem(this.syncCapsKeyFor(ownerId)).catch(() => null),
      ]);
      const parsedOwnerSeq = savedOwnerSeq ? Number.parseInt(savedOwnerSeq, 10) : 0;
      this.lastServerSeq = Number.isFinite(parsedOwnerSeq) && parsedOwnerSeq >= 0 ? parsedOwnerSeq : 0;
      this.grantedCaps = this.parseStoredCaps(savedOwnerCaps);
      await this.opts.storage.setItem(this.lastServerSeqKeyFor(ownerId), String(this.lastServerSeq)).catch(() => {});
    }

    this.consecutiveFailures = 0;
    this.lastError = null;
    this.lastStatus = null;
    this.emitStatus();
    return { switchedOwner };
  }

  clearAuthToken(): void {
    this.detachInflight();
    this.authToken = null;
    this.consecutiveFailures = 0;
    this.lastError = null;
    this.lastStatus = null;
    this.emitStatus();
  }

  async resetForAccountDeletion(): Promise<void> {
    if (!this.initialized) {
      await this.init();
    }
    const previousOwnerId = this.ownerId;
    this.ownerId = this.opts.randomUUID();
    this.detachInflight();

    this.authToken = null;
    this.consecutiveFailures = 0;
    this.batchLimitOverride = null;
    this.lastError = null;
    this.lastStatus = null;
    this.lastSyncAt = null;
    this.lastSyncedCount = 0;
    this.lastPulledCount = 0;
    this.backfilled = false;
    this.lastServerSeq = 0;
    this.grantedCaps = new Set();
    this.ownerReadFailed = false;
    this.serverApiVersion = null;
    this.mealMedalPushDeferred = false;

    await this.queue.clear({ throwOnError: true });

    await Promise.all([
      this.opts.storage.removeItem(this.lastServerSeqKeyFor(previousOwnerId)),
      this.opts.storage.removeItem(this.syncCapsKeyFor(previousOwnerId)),
      this.opts.storage.removeItem(LAST_SERVER_SEQ_KEY),
      this.opts.storage.removeItem(BACKFILLED_KEY),
      this.opts.storage.setItem(OWNER_ID_KEY, this.ownerId),
    ]);

    this.emitStatus();
  }

  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      // Distinguish genuine empty read (null) from storage error so a transient storage failure
      // never overwrites an existing persisted ownerId or deviceId.
      try {
        const storedOwnerId = await this.opts.storage.getItem(OWNER_ID_KEY);
        if (storedOwnerId) {
          this.ownerId = storedOwnerId;
        } else {
          await this.opts.storage.setItem(OWNER_ID_KEY, this.ownerId).catch(() => {});
        }
      } catch {
        this.ownerReadFailed = true;
      }

      try {
        const storedDeviceId = await this.opts.storage.getItem(DEVICE_ID_KEY);
        if (storedDeviceId) {
          this.deviceId = storedDeviceId;
        } else {
          await this.opts.storage.setItem(DEVICE_ID_KEY, this.deviceId).catch(() => {});
        }
      } catch {
        // Keep in-memory deviceId without overwriting storage.
      }

      const [storedBackfilled, storedOwnerSeq, legacySeq, storedOwnerCaps] = await Promise.all([
        this.opts.storage.getItem(BACKFILLED_KEY).catch(() => null),
        this.opts.storage.getItem(this.lastServerSeqKeyFor(this.ownerId)).catch(() => null),
        this.opts.storage.getItem(LAST_SERVER_SEQ_KEY).catch(() => null),
        this.opts.storage.getItem(this.syncCapsKeyFor(this.ownerId)).catch(() => null),
      ]);

      this.backfilled = storedBackfilled === "1";
      this.grantedCaps = this.parseStoredCaps(storedOwnerCaps);
      const seqRaw = storedOwnerSeq ?? legacySeq;
      if (seqRaw) {
        const parsedSeq = Number.parseInt(seqRaw, 10);
        if (Number.isFinite(parsedSeq) && parsedSeq >= 0) {
          this.lastServerSeq = parsedSeq;
        }
      }

      await this.queue.hydrate();
      // Normalize ownerId AFTER hydration so both pre-init in-memory records and disk-loaded
      // records match the authoritative ownerId.
      if (!this.ownerReadFailed) {
        this.queue.rewriteOwnerId(this.ownerId);
      }

      this.initialized = true;
      this.emitStatus();

      if (this.canAutoSync() && this.queue.size > 0 && !this.flushing && this.backoffTimer === null) {
        this.scheduleFlush();
      }
    })();
    return this.initPromise;
  }

  enqueue(records: readonly SyncRecordEnvelope[]): void {
    if (records.length === 0) return;
    const toQueue = this.opts.resolveFoodPhotoPayload
      ? records.map((rec) =>
          rec.entityType === "food_photo" && rec.op === "upsert"
            ? { ...rec, payload: { id: rec.recordId, __deferredPhoto: true } }
            : rec,
        )
      : records;
    this.queue.enqueueMany(toQueue);
    this.emitStatus();
    if (this.canAutoSync() && this.backoffTimer === null) {
      this.scheduleFlush();
    }
  }

  async maybeInitialBackfill(
    getHasData: () => boolean,
    buildRecords: (ownerId: string, nowIso: string, makeMutationId: () => string) => SyncRecordEnvelope[],
  ): Promise<void> {
    await this.init();
    if (this.backfilled || !getHasData()) return;

    const nowIso = new Date(this.now()).toISOString();
    const records = buildRecords(this.ownerId, nowIso, this.opts.randomUUID);
    if (records.length > 0) {
      this.enqueue(records);
    }
    this.backfilled = true;
    await this.opts.storage.setItem(BACKFILLED_KEY, "1").catch(() => {});
    this.emitStatus();
  }

  onAppStateChange(state: "active" | "background" | "inactive"): void {
    if (!this.canAutoSync()) {
      this.clearAllTimers();
      return;
    }
    if (state === "background") {
      this.clearAllTimers();
      void this.flush();
    } else if (state === "active") {
      if (this.queue.size > 0 && !this.flushing && this.backoffTimer === null) {
        this.scheduleFlush();
      }
    }
  }

  onWebVisibilityChange(hidden: boolean): void {
    this.webHidden = hidden;
    if (!this.canAutoSync()) {
      this.clearAllTimers();
      return;
    }
    if (hidden) {
      this.clearAllTimers();
      void this.flush({ keepalive: true });
    } else if (this.queue.size > 0 && !this.flushing && this.backoffTimer === null) {
      this.scheduleFlush();
    }
  }

  private scheduleFlush(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
    }
    this.idleTimer = setTimeout(() => {
      this.clearFlushTimers();
      void this.flush({ drainAll: true });
    }, this.idleDebounceMs);

    if (this.maxWaitTimer === null) {
      this.maxWaitTimer = setTimeout(() => {
        this.clearFlushTimers();
        void this.flush({ drainAll: true });
      }, this.maxWaitMs);
    }
  }

  private scheduleBackoff(minDelayMs = 0): void {
    this.clearAllTimers();
    this.consecutiveFailures += 1;
    const stepIndex = Math.min(this.consecutiveFailures - 1, this.backoffStepsMs.length - 1);
    const baseDelayMs = this.backoffStepsMs[stepIndex] ?? BACKOFF_STEPS_MS[BACKOFF_STEPS_MS.length - 1] ?? 60_000;
    const delayMs = Math.max(baseDelayMs, minDelayMs);
    this.backoffTimer = setTimeout(() => {
      this.backoffTimer = null;
      void this.flush({ drainAll: true });
    }, delayMs);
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

  private fitBatchToCap(
    baseBody: Omit<SyncPushRequest, "records">,
    candidates: SyncRecordEnvelope[],
    maxBytes: number,
    skipOversized = false,
  ): { records: SyncRecordEnvelope[]; serialized: string } {
    if (skipOversized) {
      const fitting: SyncRecordEnvelope[] = [];
      let serialized = "";
      for (const rec of candidates) {
        const next = [...fitting, rec];
        const nextSerialized = JSON.stringify({ ...baseBody, records: next });
        if (utf8ByteLength(nextSerialized) <= maxBytes) {
          fitting.push(rec);
          serialized = nextSerialized;
        }
      }
      return { records: fitting, serialized };
    }
    let count = candidates.length;
    while (count > 1) {
      const slice = candidates.slice(0, count);
      const serialized = JSON.stringify({ ...baseBody, records: slice });
      if (utf8ByteLength(serialized) <= maxBytes) {
        return { records: slice, serialized };
      }
      count = Math.max(1, Math.floor(count / 2));
    }
    const single = candidates.slice(0, 1);
    return { records: single, serialized: JSON.stringify({ ...baseBody, records: single }) };
  }

  private async fetchWithTimeout(url: string, init: RequestInit, parentController: AbortController): Promise<Response> {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      parentController.abort();
    }, this.requestTimeoutMs);
    try {
      return await this.opts.fetchFn(url, { ...init, signal: parentController.signal });
    } catch (err) {
      if (timedOut) {
        throw new Error(`Sync request timed out after ${this.requestTimeoutMs}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async flush(opts: { keepalive?: boolean; drainAll?: boolean; manual?: boolean } = {}): Promise<void> {
    if (!opts.keepalive && !this.initialized) {
      await this.init();
    }
    if (this.ownerReadFailed) {
      this.lastError = "Storage error reading ownerId; sync paused to protect identity";
      this.emitStatus();
      return;
    }
    if (!this.hasActiveAuth() || (!opts.manual && isAuthExpiredStatus(this.lastStatus))) {
      this.clearAllTimers();
      return;
    }
    if (!this.isOnline()) {
      return;
    }

    if (this.flushing) {
      if (opts.keepalive && !this.flushingKeepalive) {
        this.inflightController?.abort();
        this.inflightController = null;
        this.flushing = false;
        this.flushingKeepalive = false;
      } else {
        await this.inflightPromise;
        if (opts.drainAll && this.queue.size > 0 && this.consecutiveFailures === 0) {
          return this.flush(opts);
        }
        return;
      }
    }

    this.clearAllTimers();
    if (this.queue.size === 0) return;

    const maxBytes = opts.keepalive ? KEEPALIVE_MAX_BATCH_BYTES : MAX_BATCH_BYTES;
    const flushEpoch = this.ownerEpoch;

    const run = (async () => {
      let shouldScheduleNext = false;
      let shouldBackoff = false;
      let retryAfterMs = 0;
      let totalAcked = 0;
      let onlyDeferredRemaining = false;

      while (this.queue.size > 0) {
        if (!this.isOnline()) break;
        const batchCap = this.batchLimitOverride ?? MAX_BATCH_RECORDS;
        const deferMealMedals = !this.isMealMedalServerSupported();
        const peekCount = deferMealMedals ? Math.max(batchCap + 1, 2) : batchCap;
        const rawCandidates = this.queue.peekBatch(peekCount);
        if (rawCandidates.length === 0) break;

        let filteredCandidates: SyncRecordEnvelope[] = rawCandidates;
        if (deferMealMedals) {
          filteredCandidates = rawCandidates.filter((rec) => rec.entityType !== "meal_medal").slice(0, batchCap);
          if (filteredCandidates.length === 0) {
            onlyDeferredRemaining = true;
            shouldScheduleNext = false;
            break;
          }
        }

        let candidates: SyncRecordEnvelope[] = filteredCandidates;
        if (this.opts.resolveFoodPhotoPayload) {
          const staleMutationIds: string[] = [];
          const hydrated: SyncRecordEnvelope[] = [];
          for (const rec of filteredCandidates) {
            if (isDeferredPhotoRecord(rec)) {
              const resolved = this.opts.resolveFoodPhotoPayload(rec.recordId);
              if (resolved === null) {
                staleMutationIds.push(rec.mutationId);
                continue;
              }
              if (resolved === undefined) {
                // Local store is not yet ready; keep stub queued without sending it.
                continue;
              }
              hydrated.push({ ...rec, payload: resolved });
            } else {
              hydrated.push(rec);
            }
          }
          if (staleMutationIds.length > 0) {
            this.queue.removeAcked(staleMutationIds);
            this.emitStatus();
          }
          candidates = hydrated;
          if (candidates.length === 0) {
            if (staleMutationIds.length > 0 && this.queue.size > 0) {
              continue;
            }
            break;
          }
        }

        const controller = new AbortController();
        this.inflightController = controller;
        this.flushing = true;
        this.flushingKeepalive = Boolean(opts.keepalive);
        this.emitStatus();

        let batchSucceeded = false;
        let retrySplitImmediately = false;

        try {
          const baseBody: Omit<SyncPushRequest, "records"> = {
            schemaVersion: SYNC_SCHEMA_VERSION,
            ownerId: this.ownerId,
            deviceId: this.deviceId,
            platform: this.opts.platform,
            ...(this.opts.appVersion ? { appVersion: this.opts.appVersion } : {}),
            ...(this.opts.build ? { build: this.opts.build } : {}),
          };

          const { records, serialized } = this.fitBatchToCap(baseBody, candidates, maxBytes, Boolean(opts.keepalive));
          if (records.length === 0) {
            break;
          }
          const endpoint = `${this.opts.serverUrl().replace(/\/+$/, "")}/api/sync/push`;
          const token = this.resolveAuthToken();

          const res = await this.fetchWithTimeout(
            endpoint,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: serialized,
              ...(opts.keepalive ? { keepalive: true } : {}),
            },
            controller,
          );

          if (controller.signal.aborted || flushEpoch !== this.ownerEpoch) break;

          this.recordServerApiVersion(res);
          this.lastStatus = res.status;

          if (res.ok) {
            let json: unknown;
            try {
              json = await res.json();
            } catch {
              json = null;
            }
            const parsed = SyncPushResponseSchema.safeParse(json);
            if (parsed.success) {
              this.queue.removeAcked(parsed.data.ackedMutationIds);
              if (flushEpoch === this.ownerEpoch) {
                this.fastForwardOwnPush(baseBody.ownerId, parsed.data);
              }
              this.consecutiveFailures = 0;
              this.batchLimitOverride = null;
              this.lastError = null;
              this.lastSyncAt = new Date(this.now()).toISOString();
              totalAcked += parsed.data.ackedMutationIds.length;
              this.lastSyncedCount = totalAcked;
              batchSucceeded = true;
              shouldScheduleNext = true;
              if (parsed.data.ackedMutationIds.length > 0) {
                this.opts.onSyncComplete?.({ direction: "push", recordCount: parsed.data.ackedMutationIds.length });
              }
            } else {
              this.lastError = "Invalid sync response";
              this.opts.onSyncError?.({ direction: "push", statusCode: res.status });
              shouldBackoff = true;
            }
          } else if (
            res.status === 400 &&
            records.some((r) => r.entityType === "meal_medal") &&
            isApiVersionUnsupported(MEAL_MEDALS_REQUIRED_API_VERSION, this.serverApiVersion)
          ) {
            // Forward-safe fallback: older un-updated API rejected `meal_medal`. Defer `meal_medal`
            // in the local outbox without erroring and immediately retry pushing all other records.
            this.mealMedalPushDeferred = true;
            this.batchLimitOverride = null;
            this.consecutiveFailures = 0;
            this.lastError = null;
            retrySplitImmediately = true;
          } else if (isPermanentPayloadRejection(res.status)) {
            const detail = await res.text().catch(() => "");
            this.lastError = detail.trim()
              ? `HTTP ${res.status}: ${detail.trim().slice(0, 160)}`
              : `HTTP ${res.status}`;
            this.opts.onSyncError?.({ direction: "push", statusCode: res.status });
            if (records.length > 1) {
              // Isolate the bad record instead of discarding up to 49 valid siblings.
              this.batchLimitOverride = Math.max(1, Math.floor(records.length / 2));
              retrySplitImmediately = true;
            } else {
              // Single record rejected as unprocessable: drop only this record so it doesn't wedge the queue.
              this.queue.removeAcked(records.map((r) => r.mutationId));
              this.batchLimitOverride = null;
              this.consecutiveFailures = 0;
              shouldScheduleNext = true;
            }
          } else if (isAuthExpiredStatus(res.status)) {
            // Session expired or unauthorized: keep all unsent records, surface status, and stop
            // automatic retry loops until auth is refreshed or the user manually retries.
            this.lastError = `HTTP ${res.status}`;
            this.opts.onSyncError?.({ direction: "push", statusCode: res.status });
            break;
          } else {
            // 404, 408, 429, 5xx: keep all unsent records and back off!
            this.lastError = `HTTP ${res.status}`;
            this.opts.onSyncError?.({ direction: "push", statusCode: res.status });
            if (res.status === 429) {
              const retryHeader = res.headers?.get?.("retry-after");
              const parsedSec = retryHeader ? Number.parseInt(retryHeader, 10) : NaN;
              if (Number.isFinite(parsedSec) && parsedSec > 0) {
                retryAfterMs = Math.min(parsedSec * 1000, 120_000);
              }
            }
            shouldBackoff = true;
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : "Network error";
          if (controller.signal.aborted && !message.includes("timed out")) {
            break;
          }
          if (!this.isOnline()) {
            break;
          }
          this.lastError = message;
          this.opts.onSyncError?.({ direction: "push", error: err });
          shouldBackoff = true;
        } finally {
          if (this.inflightController === controller) {
            this.inflightController = null;
            this.flushing = false;
            this.flushingKeepalive = false;
            this.inflightPromise = null;
          }
          this.emitStatus();
        }

        if (retrySplitImmediately && !opts.keepalive) {
          continue;
        }
        if (shouldBackoff) {
          break;
        }
        if (opts.drainAll && (batchSucceeded || shouldScheduleNext) && this.queue.size > 0) {
          continue;
        }
        break;
      }

      if (shouldBackoff && this.queue.size > 0 && !opts.keepalive) {
        this.scheduleBackoff(retryAfterMs);
      } else if (
        !onlyDeferredRemaining &&
        shouldScheduleNext &&
        this.queue.size > 0 &&
        (!opts.keepalive || !this.webHidden)
      ) {
        this.scheduleFlush();
      }
    })();

    this.inflightPromise = run;
    await run;
  }

  /**
   * Skips past the sequence numbers our own push just created so the next pull does not download
   * them again. Only safe when those numbers directly follow our cursor: any gap, stale record or
   * never-pulled cursor means the server holds changes this device has not seen.
   */
  private fastForwardOwnPush(ownerId: string, push: SyncPushResponse): void {
    if (
      this.lastServerSeq > 0 &&
      push.applied > 0 &&
      push.ignoredStale === 0 &&
      push.serverSeq === this.lastServerSeq + push.applied
    ) {
      this.lastServerSeq = push.serverSeq;
      void this.opts.storage.setItem(this.lastServerSeqKeyFor(ownerId), String(push.serverSeq)).catch(() => {});
    }
  }

  private isPullCoolingDown(): boolean {
    if (this.lastPullCompletedAt === null) return false;
    const elapsedMs = this.now() - this.lastPullCompletedAt;
    // A negative value means the wall clock moved back; pull rather than wait for it to catch up.
    return elapsedMs >= 0 && elapsedMs < this.pullCooldownMs;
  }

  /**
   * Pulls delta pages on app activation from `lastServerSeq` and passes the records and
   * current `pendingKeys` to `applyRecords`.
   * Skipped within `pullCooldownMs` of the last completed check unless `force` is set. Failed or
   * partial pulls do not start the cooldown, so the next activation retries them.
   */
  async pullIfNewer(
    applyRecords: (records: readonly SyncServerRecord[], pendingKeys: ReadonlySet<string>) => number,
    opts: { force?: boolean; forceFullPull?: boolean } = {},
  ): Promise<{ pulled: number; serverSeq: number }> {
    const forceFullPull = opts.forceFullPull === true;
    await this.init();
    if (this.ownerReadFailed) {
      return { pulled: 0, serverSeq: this.lastServerSeq };
    }
    if (!this.hasActiveAuth()) {
      return { pulled: 0, serverSeq: this.lastServerSeq };
    }
    if (!opts.force && !forceFullPull && isAuthExpiredStatus(this.lastStatus)) {
      return { pulled: 0, serverSeq: this.lastServerSeq };
    }
    if (this.pullInflightPromise) {
      return this.pullInflightPromise;
    }
    if (!this.isOnline()) {
      this.pullNeedsRetry = true;
      return { pulled: 0, serverSeq: this.lastServerSeq };
    }
    if (!opts.force && !forceFullPull && !this.pullNeedsRetry && this.isPullCoolingDown()) {
      return { pulled: 0, serverSeq: this.lastServerSeq };
    }

    const pullEpoch = this.ownerEpoch;
    const pullOwnerId = this.ownerId;
    const task = (async (): Promise<{ pulled: number; serverSeq: number }> => {
      const baseUrl = this.opts.serverUrl().replace(/\/+$/, "");
      const token = this.resolveAuthToken();
      const headers: Record<string, string> = {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };

      this.pullNeedsRetry = true;
      this.pulling = true;
      this.emitStatus();
      try {
        const SYNC_CAPABILITIES: readonly { cap: string; catchUpEntities: readonly SyncEntityType[] }[] = [
          { cap: "recipe", catchUpEntities: ["recipe"] },
          { cap: "bowel_entry", catchUpEntities: ["bowel_entry", "preferences"] },
          { cap: "food_photo", catchUpEntities: ["food_photo", "food_entry", "preferences"] },
          { cap: "meal_medal", catchUpEntities: ["meal_medal"] },
        ];
        const syncCapsParam = SYNC_CAPABILITIES.map((c) => c.cap).join(",");

        const initialCursor = forceFullPull ? 0 : this.lastServerSeq;
        const missingCaps = initialCursor > 0 ? SYNC_CAPABILITIES.filter((c) => !this.grantedCaps.has(c.cap)) : [];
        const catchUpEntities = Array.from(new Set(missingCaps.flatMap((c) => c.catchUpEntities)));
        const catchUpCollected: SyncServerRecord[] = [];
        let catchUpHasMore = false;
        let skippedMealMedalCap = false;

        for (const entityType of catchUpEntities) {
          if (entityType === "meal_medal" && !this.isMealMedalServerSupported()) {
            skippedMealMedalCap = true;
            continue;
          }
          let entityCursor = 0;
          let entityHasMore = true;
          let entityPages = 0;

          while (entityHasMore && entityPages < 200) {
            if (pullEpoch !== this.ownerEpoch) return { pulled: 0, serverSeq: this.lastServerSeq };
            entityPages += 1;
            const entityController = new AbortController();
            const entityUrl = `${baseUrl}/api/sync/pull?ownerId=${encodeURIComponent(pullOwnerId)}&entityType=${encodeURIComponent(entityType)}&sinceSeq=${entityCursor}&limit=500`;
            const entityRes = await this.fetchWithTimeout(entityUrl, { method: "GET", headers }, entityController);
            if (pullEpoch !== this.ownerEpoch) return { pulled: 0, serverSeq: this.lastServerSeq };
            this.recordServerApiVersion(entityRes);
            if (!entityRes.ok) {
              if (
                entityType === "meal_medal" &&
                entityRes.status === 400 &&
                isApiVersionUnsupported(MEAL_MEDALS_REQUIRED_API_VERSION, this.serverApiVersion)
              ) {
                this.mealMedalPushDeferred = true;
                skippedMealMedalCap = true;
                entityHasMore = false;
                break;
              }
              this.lastStatus = entityRes.status;
              this.lastError = `Pull HTTP ${entityRes.status}`;
              if (isAuthExpiredStatus(entityRes.status)) {
                this.pullNeedsRetry = false;
              }
              this.opts.onSyncError?.({ direction: "pull", statusCode: entityRes.status });
              return { pulled: 0, serverSeq: this.lastServerSeq };
            }

            const rawEntityPull: unknown = await entityRes.json().catch(() => null);
            const parsedEntityPull = SyncPullResponseSchema.safeParse(filterKnownPullResponseRecords(rawEntityPull));
            if (pullEpoch !== this.ownerEpoch) return { pulled: 0, serverSeq: this.lastServerSeq };
            if (!parsedEntityPull.success) {
              this.lastStatus = entityRes.status;
              this.lastError = "Invalid pull response";
              this.opts.onSyncError?.({ direction: "pull", statusCode: entityRes.status });
              return { pulled: 0, serverSeq: this.lastServerSeq };
            }

            catchUpCollected.push(...parsedEntityPull.data.records);
            if (parsedEntityPull.data.serverSeq > entityCursor) {
              entityCursor = parsedEntityPull.data.serverSeq;
            } else if (parsedEntityPull.data.hasMore) {
              break;
            }
            entityHasMore = parsedEntityPull.data.hasMore;
          }
          if (entityHasMore) {
            catchUpHasMore = true;
          }
        }

        let cursor = initialCursor;
        let hasMore = true;
        const incrementalCollected: SyncServerRecord[] = [];
        let pages = 0;

        while (hasMore && pages < 200) {
          if (pullEpoch !== this.ownerEpoch) return { pulled: 0, serverSeq: this.lastServerSeq };
          pages += 1;
          const pullController = new AbortController();
          const pullUrl = `${baseUrl}/api/sync/pull?ownerId=${encodeURIComponent(pullOwnerId)}&sinceSeq=${cursor}&limit=500&syncCaps=${encodeURIComponent(syncCapsParam)}`;
          const pullRes = await this.fetchWithTimeout(pullUrl, { method: "GET", headers }, pullController);
          if (pullEpoch !== this.ownerEpoch) return { pulled: 0, serverSeq: this.lastServerSeq };
          this.recordServerApiVersion(pullRes);
          if (!pullRes.ok) {
            this.lastStatus = pullRes.status;
            this.lastError = `Pull HTTP ${pullRes.status}`;
            if (isAuthExpiredStatus(pullRes.status)) {
              this.pullNeedsRetry = false;
            }
            this.opts.onSyncError?.({ direction: "pull", statusCode: pullRes.status });
            return { pulled: 0, serverSeq: this.lastServerSeq };
          }

          const rawPull: unknown = await pullRes.json().catch(() => null);
          const parsedPull = SyncPullResponseSchema.safeParse(filterKnownPullResponseRecords(rawPull));
          if (pullEpoch !== this.ownerEpoch) return { pulled: 0, serverSeq: this.lastServerSeq };
          if (!parsedPull.success) {
            this.lastStatus = pullRes.status;
            this.lastError = "Invalid pull response";
            this.opts.onSyncError?.({ direction: "pull", statusCode: pullRes.status });
            return { pulled: 0, serverSeq: this.lastServerSeq };
          }

          incrementalCollected.push(...parsedPull.data.records);
          if (parsedPull.data.serverSeq > cursor) {
            cursor = parsedPull.data.serverSeq;
          } else if (parsedPull.data.hasMore) {
            break;
          }
          hasMore = parsedPull.data.hasMore;
        }

        if (pullEpoch !== this.ownerEpoch) {
          return { pulled: 0, serverSeq: this.lastServerSeq };
        }

        let collected: SyncServerRecord[];
        if (catchUpCollected.length > 0 && incrementalCollected.length > 0) {
          const incrementalKeys = new Set(incrementalCollected.map((r) => `${r.entityType}:${r.recordId}`));
          collected = [
            ...catchUpCollected.filter((r) => !incrementalKeys.has(`${r.entityType}:${r.recordId}`)),
            ...incrementalCollected,
          ];
        } else if (catchUpCollected.length > 0) {
          collected = catchUpCollected;
        } else {
          collected = incrementalCollected;
        }

        const appliedCount = collected.length > 0 ? applyRecords(collected, this.queue.getPendingKeys()) : 0;

        if (cursor > this.lastServerSeq) {
          this.lastServerSeq = cursor;
          await this.opts.storage.setItem(this.lastServerSeqKeyFor(pullOwnerId), String(cursor)).catch(() => {});
        }
        if (pullEpoch !== this.ownerEpoch) return { pulled: 0, serverSeq: this.lastServerSeq };
        if (!hasMore && !catchUpHasMore) {
          const rawCapsToPersist =
            initialCursor === 0 ? SYNC_CAPABILITIES.map((c) => c.cap) : missingCaps.map((c) => c.cap);
          const mealMedalSupported =
            !skippedMealMedalCap &&
            !this.mealMedalPushDeferred &&
            !isApiVersionUnsupported(MEAL_MEDALS_REQUIRED_API_VERSION, this.serverApiVersion);
          const capsToPersist = mealMedalSupported
            ? rawCapsToPersist
            : rawCapsToPersist.filter((cap) => cap !== "meal_medal");
          for (const cap of capsToPersist) {
            await this.persistStoredCap(pullOwnerId, cap);
            if (pullEpoch !== this.ownerEpoch) return { pulled: 0, serverSeq: this.lastServerSeq };
          }
          this.lastStatus = 200;
          this.lastError = null;
          this.lastPullCompletedAt = this.now();
          this.pullNeedsRetry = false;
          if (collected.length > 0) {
            this.opts.onSyncComplete?.({ direction: "pull", recordCount: appliedCount });
          }
        }
        this.lastPulledCount = appliedCount;
        this.lastSyncAt = new Date(this.now()).toISOString();
        return { pulled: appliedCount, serverSeq: this.lastServerSeq };
      } catch (err) {
        if (pullEpoch === this.ownerEpoch) {
          if (!this.isOnline()) {
            this.pullNeedsRetry = true;
            return { pulled: 0, serverSeq: this.lastServerSeq };
          }
          this.lastError = err instanceof Error ? err.message : "Pull failed";
          this.opts.onSyncError?.({ direction: "pull", error: err });
        }
        return { pulled: 0, serverSeq: this.lastServerSeq };
      } finally {
        if (pullEpoch === this.ownerEpoch) {
          this.pulling = false;
          this.emitStatus();
        }
      }
    })();

    this.pullInflightPromise = task;
    try {
      return await task;
    } finally {
      if (this.pullInflightPromise === task) {
        this.pullInflightPromise = null;
      }
    }
  }

  async handleOnline(
    applyRecords?: (records: readonly SyncServerRecord[], pendingKeys: ReadonlySet<string>) => number,
  ): Promise<void> {
    if (!this.isOnline()) return;
    await this.init();
    if (!this.isOnline() || !this.canAutoSync()) return;

    this.clearAllTimers();
    this.consecutiveFailures = 0;
    if (this.lastError !== null) {
      this.lastError = null;
      this.emitStatus();
    }

    if (this.queue.size > 0) {
      await this.flush({ drainAll: true });
    }
    if (applyRecords && this.isOnline() && this.canAutoSync()) {
      if (this.pullInflightPromise) {
        await this.pullInflightPromise.catch(() => {});
      }
      if (this.isOnline() && this.canAutoSync()) {
        await this.pullIfNewer(applyRecords, { force: true });
      }
    }
  }

  getStatus(): SyncClientStatus {
    if (!this.cachedStatus) {
      this.cachedStatus = {
        ownerId: this.ownerId,
        deviceId: this.deviceId,
        serverUrl: this.opts.serverUrl().replace(/\/+$/, ""),
        queueSize: this.queue.size,
        flushing: this.flushing,
        pulling: this.pulling,
        lastSyncAt: this.lastSyncAt,
        lastStatus: this.lastStatus,
        lastError: this.lastError,
        lastSyncedCount: this.lastSyncedCount,
        lastPulledCount: this.lastPulledCount,
        lastServerSeq: this.lastServerSeq,
      };
    }
    return this.cachedStatus;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitStatus(): void {
    this.cachedStatus = null;
    if (this.listeners.size > 0) {
      for (const listener of this.listeners) {
        listener();
      }
    }
  }

  async waitForStorage(): Promise<void> {
    await this.queue.flushPersistence();
  }

  dispose(): void {
    this.clearAllTimers();
    if (this.inflightController) {
      this.inflightController.abort();
      this.inflightController = null;
    }
    this.flushing = false;
    this.flushingKeepalive = false;
    this.inflightPromise = null;
  }
}
