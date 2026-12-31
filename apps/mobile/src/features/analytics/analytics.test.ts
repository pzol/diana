import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  APP_ANALYTICS_MAX_EVENT_AGE_MS,
  AppAnalyticsBatchRequestSchema,
  type AppAnalyticsBatchRequest,
  type AppAnalyticsEventEnvelope,
} from "@diana/contracts";
import { ANALYTICS_INSTALL_ID_KEY, AnalyticsEngine, utf8ByteLength } from "./core";
import {
  ANALYTICS_QUEUE_CHUNK_SIZE,
  ANALYTICS_QUEUE_INDEX_KEY,
  ANALYTICS_QUEUE_MAX_EVENTS,
  AnalyticsQueue,
  type AnalyticsKeyValueStorage,
} from "./queue";

function createMemoryStorage(): AnalyticsKeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItem(key: string) {
      return data.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      data.set(key, value);
    },
    async removeItem(key: string) {
      data.delete(key);
    },
    async getAllKeys() {
      return Array.from(data.keys());
    },
  };
}

function makeUuidGenerator(): () => string {
  let n = 0;
  return () => {
    n += 1;
    const hex = n.toString(16).padStart(12, "0");
    return `00000000-0000-4000-8000-${hex}`;
  };
}

function makeEnvelope(eventId: string, timestamp: number, screen?: string): AppAnalyticsEventEnvelope {
  return {
    id: "food_entry_add",
    event_id: eventId,
    timestamp,
    session_id: Math.floor(timestamp / 1000),
    engagement_time_msec: 100,
    ...(screen ? { screen } : {}),
    params: { source: "recents" },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("AnalyticsQueue", () => {
  it("persists in chunks of 20, hydrates cleanly, and removes by event_id", async () => {
    const storage = createMemoryStorage();
    const uuid = makeUuidGenerator();
    const nowMs = 1_700_000_000_000;
    const queue = new AnalyticsQueue(storage, { now: () => nowMs });
    await queue.hydrate();

    const ids: string[] = [];
    const total = ANALYTICS_QUEUE_CHUNK_SIZE * 2 + 5;
    for (let i = 0; i < total; i += 1) {
      const id = uuid();
      ids.push(id);
      queue.enqueue(makeEnvelope(id, nowMs + i * 1000));
    }
    await queue.flushPersistence();

    const indexRaw = storage.data.get(ANALYTICS_QUEUE_INDEX_KEY);
    assert.ok(indexRaw);
    const chunkIds = JSON.parse(indexRaw) as number[];
    assert.equal(chunkIds.length, 3);

    const reloaded = new AnalyticsQueue(storage, { now: () => nowMs + 60_000 });
    await reloaded.hydrate();
    assert.equal(reloaded.size, total);
    assert.equal(reloaded.peekBatch(total)[0]?.event_id, ids[0]);

    // Remove first 10 by event_id
    const removed = reloaded.removeAcked(ids.slice(0, 10));
    assert.equal(removed, 10);
    assert.equal(reloaded.size, total - 10);
    await reloaded.flushPersistence();

    const reloadedAfterAck = new AnalyticsQueue(storage, { now: () => nowMs + 60_000 });
    await reloadedAfterAck.hydrate();
    assert.equal(reloadedAfterAck.size, total - 10);
    assert.equal(reloadedAfterAck.peekBatch(1)[0]?.event_id, ids[10]);

    await reloadedAfterAck.wipe();
    assert.equal(reloadedAfterAck.size, 0);
    assert.equal(storage.data.size, 0);
  });

  it("enforces 500-event cap by dropping oldest chunk of 20 and drops events older than 72h", async () => {
    const storage = createMemoryStorage();
    const uuid = makeUuidGenerator();
    let clock = 1_700_000_000_000;
    const queue = new AnalyticsQueue(storage, { now: () => clock });
    await queue.hydrate();

    const ids: string[] = [];
    for (let i = 0; i < ANALYTICS_QUEUE_MAX_EVENTS + 1; i += 1) {
      const id = uuid();
      ids.push(id);
      queue.enqueue(makeEnvelope(id, clock));
    }

    // 501st event drops oldest 20 -> 481 events remaining
    assert.equal(queue.size, ANALYTICS_QUEUE_MAX_EVENTS + 1 - ANALYTICS_QUEUE_CHUNK_SIZE);
    assert.equal(queue.peekBatch(1)[0]?.event_id, ids[ANALYTICS_QUEUE_CHUNK_SIZE]);

    // Add a fresh event 73h later -> all old events expire
    clock += APP_ANALYTICS_MAX_EVENT_AGE_MS + 3600 * 1000;
    const freshId = uuid();
    queue.enqueue(makeEnvelope(freshId, clock));
    const batch = queue.peekBatch(25);
    assert.equal(batch.length, 1);
    assert.equal(batch[0]?.event_id, freshId);
  });
});

describe("AnalyticsEngine", () => {
  it("validates track(), strips unknown params, reports dev violations, and sends valid batches with no auth headers", async () => {
    const storage = createMemoryStorage();
    const violations: string[] = [];
    const sentBodies: AppAnalyticsBatchRequest[] = [];
    const sentHeaders: Record<string, string>[] = [];
    let clock = 1_700_000_000_000;

    const engine = new AnalyticsEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000/",
      platform: "ios",
      appVersion: "1.2.3",
      build: 45,
      randomUUID: makeUuidGenerator(),
      now: () => clock,
      isDev: true,
      onDevViolation: (msg) => violations.push(msg),
      idleDebounceMs: 30,
      maxWaitMs: 300,
      fetchFn: (async (url, init) => {
        assert.equal(String(url), "http://100.93.140.117:8000/api/analytics/events");
        const headers = (init?.headers ?? {}) as Record<string, string>;
        sentHeaders.push(headers);
        const body = JSON.parse(String(init?.body)) as AppAnalyticsBatchRequest;
        assert.equal(AppAnalyticsBatchRequestSchema.safeParse(body).success, true);
        sentBodies.push(body);
        return new Response(JSON.stringify({ ok: true, accepted: body.events.length, dropped: 0 }), { status: 202 });
      }) as typeof fetch,
    });

    await engine.init();
    engine.setScreen("timeline");
    engine.setLoggedIn(true);

    // Unknown event rejected
    assert.equal(engine.track("not_a_real_event", {}), false);
    assert.ok(violations.some((v) => v.includes("Unknown analytics event")));

    // Known event with extra unknown key + PII key stripped
    clock += 1500;
    assert.equal(
      engine.track("food_entry_add", {
        source: "recents",
        item_count: 2,
        foodName: "Secret Chicken",
      } as unknown as { source: "recents"; item_count: number }),
      true,
    );
    assert.ok(violations.some((v) => v.includes("foodName")));

    await sleep(70);
    assert.equal(sentBodies.length, 1);
    assert.equal(sentHeaders[0]?.Authorization, undefined);
    assert.equal(sentHeaders[0]?.["X-Device-Id"], undefined);
    assert.equal(sentHeaders[0]?.["x-device-id"], undefined);
    assert.equal(sentBodies[0]?.events.length, 1);
    assert.deepEqual(sentBodies[0]?.events[0]?.params, { source: "recents", item_count: 2 });
    assert.equal(sentBodies[0]?.events[0]?.screen, "timeline");
    assert.equal(sentBodies[0]?.events[0]?.engagement_time_msec, 1500);
    assert.equal(sentBodies[0]?.user_properties.logged_in, true);
    assert.equal(engine.getQueueSize(), 0);
    assert.equal(engine.getDebugSnapshot().lastFlushStatus, 202);
    engine.dispose();
  });

  it("opting out immediately aborts in-flight flush, wipes memory + storage, and rotates install_id", async () => {
    const storage = createMemoryStorage();
    let aborted = false;
    let resolveFetch: (() => void) | null = null;

    const engine = new AnalyticsEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "android",
      appVersion: "1.0.0",
      build: 10,
      randomUUID: makeUuidGenerator(),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: ((_url, init) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("Aborted"));
          });
          resolveFetch = () => reject(new Error("should not reach"));
        });
      }) as typeof fetch,
    });

    await engine.init();
    const initialInstallId = engine.getInstallId();
    engine.track("app_open", { source: "icon" });
    await engine.flushPersistence();
    assert.equal(engine.getQueueSize(), 1);
    assert.ok(storage.data.has(ANALYTICS_QUEUE_INDEX_KEY));

    const flushPromise = engine.flush();
    await sleep(10);

    // Opt out while flush is in-flight
    engine.onEnabledChange(false);
    await flushPromise;
    await engine.flushPersistence();

    assert.equal(aborted, true);
    assert.equal(engine.isEnabled(), false);
    assert.equal(engine.getQueueSize(), 0);
    assert.notEqual(engine.getInstallId(), initialInstallId);
    assert.equal(storage.data.get(ANALYTICS_INSTALL_ID_KEY), engine.getInstallId());
    assert.equal(storage.data.has(ANALYTICS_QUEUE_INDEX_KEY), false);

    // Subsequent tracks are dropped immediately
    assert.equal(engine.track("food_entry_edit", {}), false);
    assert.equal(engine.getQueueSize(), 0);
    void resolveFetch;
    engine.dispose();
  });

  it("flushes within maxWaitMs under continuous tracks, immediately on background, and with keepalive on web hidden", async () => {
    const storage = createMemoryStorage();
    const calls: { keepalive: boolean | undefined; count: number }[] = [];
    let clock = 1_700_000_000_000;

    const engine = new AnalyticsEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "web",
      appVersion: "1.0.0",
      build: 1,
      randomUUID: makeUuidGenerator(),
      now: () => clock,
      idleDebounceMs: 60,
      maxWaitMs: 130,
      sessionTimeoutMs: 30 * 60 * 1000,
      fetchFn: (async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as AppAnalyticsBatchRequest;
        calls.push({ keepalive: init?.keepalive, count: body.events.length });
        return new Response(JSON.stringify({ ok: true, accepted: body.events.length, dropped: 0 }), { status: 202 });
      }) as typeof fetch,
    });

    await engine.init();
    const firstSession = engine.getSessionId();

    for (let i = 0; i < 5; i += 1) {
      engine.track("food_entry_edit", {});
      await sleep(35);
    }
    assert.ok(calls.length >= 1, `expected maxWaitMs flush, got ${calls.length}`);

    // Background flush
    const beforeBg = calls.length;
    engine.track("targets_update", {});
    engine.onAppStateChange("background");
    await sleep(25);
    assert.equal(calls.length, beforeBg + 1);
    assert.equal(calls[beforeBg]?.keepalive, undefined);

    // Return after 31 min -> session renewed
    clock += 31 * 60 * 1000;
    engine.onAppStateChange("active");
    assert.ok(engine.getSessionId() > firstSession);

    // Web visibility hidden -> keepalive: true
    const beforeHidden = calls.length;
    engine.track("targets_update", {});
    engine.onWebVisibilityChange(true);
    await sleep(25);
    assert.equal(calls.length, beforeHidden + 1);
    assert.equal(calls[beforeHidden]?.keepalive, true);

    engine.dispose();
  });

  it("dynamically halves batches to fit under maxBodyBytes (64 KB) and applies exponential backoff", async () => {
    const storage = createMemoryStorage();
    const batchSizes: number[] = [];
    let attempt = 0;

    const engine = new AnalyticsEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "android",
      appVersion: "1.0.0",
      build: 1,
      randomUUID: makeUuidGenerator(),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      maxBodyBytes: 1200, // Small cap to exercise dynamic halving deterministically
      backoffStepsMs: [30, 60],
      fetchFn: (async (_url, init) => {
        attempt += 1;
        const raw = String(init?.body);
        assert.ok(utf8ByteLength(raw) <= 1200, `batch exceeded cap: ${utf8ByteLength(raw)}`);
        const body = JSON.parse(raw) as AppAnalyticsBatchRequest;
        if (attempt === 1) {
          return new Response("Rate limited", { status: 429 });
        }
        if (attempt === 2) {
          throw new Error("Offline");
        }
        batchSizes.push(body.events.length);
        return new Response(JSON.stringify({ ok: true, accepted: body.events.length, dropped: 0 }), { status: 202 });
      }) as typeof fetch,
    });

    await engine.init();
    for (let i = 0; i < 10; i += 1) {
      engine.track("screen_view", {
        screen_id: `screen_${"x".repeat(80)}_${i}`,
      });
    }

    // Attempt 1 -> 429, keeps all 10 queued and schedules backoff
    await engine.flush();
    assert.equal(engine.getQueueSize(), 10);
    assert.equal(engine.getDebugSnapshot().lastFlushStatus, 429);

    // Wait for backoff attempt 2 (network error) + attempt 3 (202 with halved batch)
    await sleep(160);
    assert.ok(batchSizes.length >= 1);
    assert.ok((batchSizes[0] ?? 10) < 10, `expected halved batch, got ${batchSizes[0]}`);
    assert.ok(engine.getQueueSize() < 10);

    engine.dispose();
  });

  it("drops rejected batch on 4xx (except 429) without retrying forever", async () => {
    const storage = createMemoryStorage();
    const engine = new AnalyticsEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "ios",
      appVersion: "1.0.0",
      build: 1,
      randomUUID: makeUuidGenerator(),
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: (async () => new Response("Bad Request", { status: 400 })) as typeof fetch,
    });

    await engine.init();
    engine.track("app_open", { source: "icon" });
    await engine.flush();
    assert.equal(engine.getQueueSize(), 0);
    assert.equal(engine.getDebugSnapshot().lastFlushStatus, 400);
    engine.dispose();
  });

  it("persists events immediately when re-enabled after launching opted-out", async () => {
    const storage = createMemoryStorage();
    const engine = new AnalyticsEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "ios",
      appVersion: "1.0.0",
      build: 1,
      randomUUID: makeUuidGenerator(),
      initialEnabled: false,
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: (async () =>
        new Response(JSON.stringify({ ok: true, accepted: 1, dropped: 0 }), { status: 202 })) as typeof fetch,
    });

    await engine.init();
    assert.equal(engine.track("app_open", { source: "icon" }), false);
    assert.equal(storage.data.has(ANALYTICS_QUEUE_INDEX_KEY), false);

    engine.onEnabledChange(true);
    assert.equal(engine.track("food_entry_edit", {}), true);
    await engine.flushPersistence();

    assert.equal(engine.getQueueSize(), 1);
    assert.equal(storage.data.has(ANALYTICS_QUEUE_INDEX_KEY), true);
    engine.dispose();
  });

  it("does not flush while privacy hydration is pending and wipes immediately if hydrated false", async () => {
    const storage = createMemoryStorage();
    let fetchCalls = 0;
    const engine = new AnalyticsEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "ios",
      appVersion: "1.0.0",
      build: 1,
      randomUUID: makeUuidGenerator(),
      initialReady: false,
      idleDebounceMs: 20,
      maxWaitMs: 40,
      fetchFn: (async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify({ ok: true, accepted: 1, dropped: 0 }), { status: 202 });
      }) as typeof fetch,
    });

    engine.track("app_open", { source: "icon" });
    await engine.flush();
    await sleep(60);
    assert.equal(fetchCalls, 0);

    engine.setPrivacyReady(false);
    await engine.flushPersistence();
    assert.equal(engine.getQueueSize(), 0);
    assert.equal(fetchCalls, 0);
    engine.dispose();
  });

  it("does not wedge flushing when backoff fires after a background flush already emptied the queue", async () => {
    const storage = createMemoryStorage();
    let fetchCalls = 0;
    const engine = new AnalyticsEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "ios",
      appVersion: "1.0.0",
      build: 1,
      randomUUID: makeUuidGenerator(),
      idleDebounceMs: 25,
      maxWaitMs: 60,
      backoffStepsMs: [30, 60],
      fetchFn: (async () => {
        fetchCalls += 1;
        if (fetchCalls === 1) {
          throw new Error("offline");
        }
        return new Response(JSON.stringify({ ok: true, accepted: 1, dropped: 0 }), { status: 202 });
      }) as typeof fetch,
    });

    await engine.init();
    // 1. Offline failure schedules backoff timer
    engine.track("app_open", { source: "icon" });
    await engine.flush();
    assert.equal(fetchCalls, 1);
    assert.equal(engine.getQueueSize(), 1);

    // 2. Background flush succeeds while back online and empties the queue (clearing backoff timer)
    engine.onAppStateChange("background");
    await sleep(10);
    assert.equal(fetchCalls, 2);
    assert.equal(engine.getQueueSize(), 0);

    // 3. Explicit flush on empty queue and waiting past backoff window must not wedge inflightPromise
    await engine.flush();
    await sleep(50);

    // 4. Subsequent tracked event flushes normally
    engine.track("food_entry_edit", {});
    await sleep(50);
    assert.equal(fetchCalls, 3);
    assert.equal(engine.getQueueSize(), 0);
    engine.dispose();
  });

  it("defers flushing until init() resolves and transmits with the persisted install_id", async () => {
    const persistedInstallId = "11111111-1111-4111-8111-111111111111";
    const baseStorage = createMemoryStorage();
    baseStorage.data.set(ANALYTICS_INSTALL_ID_KEY, persistedInstallId);

    let releaseInstallIdRead: () => void = () => {};
    const installIdGate = new Promise<void>((resolve) => {
      releaseInstallIdRead = resolve;
    });

    const storage: AnalyticsKeyValueStorage = {
      ...baseStorage,
      async getItem(key: string) {
        if (key === ANALYTICS_INSTALL_ID_KEY) {
          await installIdGate;
        }
        return baseStorage.getItem(key);
      },
    };

    const sentBodies: AppAnalyticsBatchRequest[] = [];
    const engine = new AnalyticsEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "ios",
      appVersion: "1.0.0",
      build: 1,
      randomUUID: makeUuidGenerator(),
      initialReady: true,
      idleDebounceMs: 15,
      maxWaitMs: 30,
      fetchFn: (async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as AppAnalyticsBatchRequest;
        sentBodies.push(body);
        return new Response(JSON.stringify({ ok: true, accepted: body.events.length, dropped: 0 }), { status: 202 });
      }) as typeof fetch,
    });

    const tempInstallId = engine.getInstallId();
    assert.notEqual(tempInstallId, persistedInstallId);

    const initPromise = engine.init();

    // Events tracked and explicit/background flushes before init() resolves must not transmit
    assert.equal(engine.track("app_open", { source: "icon" }), true);
    await engine.flush();
    engine.onAppStateChange("background");
    await sleep(50);
    assert.equal(sentBodies.length, 0);
    assert.equal(engine.getQueueSize(), 1);

    // Once init() resolves, scheduled flush transmits using the persisted install_id
    releaseInstallIdRead();
    await initPromise;
    await sleep(40);

    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0]?.install_id, persistedInstallId);
    assert.notEqual(sentBodies[0]?.install_id, tempInstallId);
    assert.equal(engine.getQueueSize(), 0);
    engine.dispose();
  });

  it("unblocks flushing with the fallback install_id when init() hits a storage error", async () => {
    const baseStorage = createMemoryStorage();
    const storage: AnalyticsKeyValueStorage = {
      ...baseStorage,
      async getItem(key: string) {
        if (key === ANALYTICS_INSTALL_ID_KEY) {
          throw new Error("storage unavailable");
        }
        return baseStorage.getItem(key);
      },
    };

    const sentBodies: AppAnalyticsBatchRequest[] = [];
    const engine = new AnalyticsEngine({
      storage,
      serverUrl: () => "http://100.93.140.117:8000",
      platform: "android",
      appVersion: "1.0.0",
      build: 1,
      randomUUID: makeUuidGenerator(),
      initialReady: true,
      idleDebounceMs: 10_000,
      maxWaitMs: 60_000,
      fetchFn: (async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as AppAnalyticsBatchRequest;
        sentBodies.push(body);
        return new Response(JSON.stringify({ ok: true, accepted: body.events.length, dropped: 0 }), { status: 202 });
      }) as typeof fetch,
    });

    const fallbackInstallId = engine.getInstallId();
    await engine.init();

    assert.equal(engine.track("app_open", { source: "icon" }), true);
    await engine.flush();

    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0]?.install_id, fallbackInstallId);
    assert.equal(engine.getQueueSize(), 0);
    engine.dispose();
  });

  it("tracks sequence_index, predecessor_event, elapsed_ms_since_prev, and network_state across session resets", async () => {
    const storage = createMemoryStorage();
    let nowMs = 1_700_000_000_000;
    const sentBodies: AppAnalyticsBatchRequest[] = [];
    const engine = new AnalyticsEngine({
      storage,
      serverUrl: () => "http://localhost:8000",
      platform: "ios",
      appVersion: "1.0.0",
      build: 100,
      randomUUID: makeUuidGenerator(),
      now: () => nowMs,
      initialReady: true,
      initialNetworkState: "wifi",
      idleDebounceMs: 60_000,
      maxWaitMs: 120_000,
      sessionTimeoutMs: 30 * 60 * 1000,
      fetchFn: (async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as AppAnalyticsBatchRequest;
        sentBodies.push(body);
        return new Response(JSON.stringify({ ok: true, accepted: body.events.length, dropped: 0 }), { status: 202 });
      }) as typeof fetch,
    });

    try {
      await engine.init();
      nowMs += 250;
      engine.track("app_open", { source: "icon" });

      nowMs += 1_500;
      engine.setNetworkState("cellular");
      engine.setScreen("timeline");
      engine.track("screen_view", { screen_id: "timeline" });

      nowMs += 4_200;
      engine.setNetworkState("offline");
      engine.track("food_entry_add", { source: "recents", item_count: 1 });

      await engine.flush({ drainAll: true });

      // Background > 30 min triggers a fresh session
      engine.onAppStateChange("background");
      nowMs += 31 * 60 * 1000;
      engine.onAppStateChange("active");

      nowMs += 500;
      engine.setNetworkState("wifi");
      engine.track("screen_view", { screen_id: "dashboard" });

      await engine.flush({ drainAll: true });

      const allEvents = sentBodies.flatMap((b) => b.events);
      assert.equal(allEvents.length, 4);
      assert.equal(allEvents[0]?.sequence_index, 0);
      assert.equal(allEvents[0]?.predecessor_event, "session_start");
      assert.equal(allEvents[0]?.elapsed_ms_since_prev, 250);
      assert.equal(allEvents[0]?.network_state, "wifi");

      assert.equal(allEvents[1]?.sequence_index, 1);
      assert.equal(allEvents[1]?.predecessor_event, "app_open");
      assert.equal(allEvents[1]?.elapsed_ms_since_prev, 1_500);
      assert.equal(allEvents[1]?.network_state, "cellular");

      assert.equal(allEvents[2]?.sequence_index, 2);
      assert.equal(allEvents[2]?.predecessor_event, "screen_view");
      assert.equal(allEvents[2]?.elapsed_ms_since_prev, 4_200);
      assert.equal(allEvents[2]?.network_state, "offline");

      // New session resets sequence_index and predecessor_event
      assert.notEqual(allEvents[3]?.session_id, allEvents[2]?.session_id);
      assert.equal(allEvents[3]?.sequence_index, 0);
      assert.equal(allEvents[3]?.predecessor_event, "session_start");
      assert.equal(allEvents[3]?.elapsed_ms_since_prev, 500);
      assert.equal(allEvents[3]?.network_state, "wifi");
    } finally {
      engine.dispose();
    }
  });
});
