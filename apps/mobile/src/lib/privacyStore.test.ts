import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createPrivacyStore, PRIVACY_STORAGE_KEY, type PrivacyStorageLike } from "./privacyStore";

function createMemoryStorage(initial?: Record<string, string>): PrivacyStorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    data,
    async getItem(key: string) {
      return data.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

describe("createPrivacyStore", () => {
  it("defaults to opt-out enabled (true/true) and hydrates persisted values", async () => {
    const storage = createMemoryStorage({
      [PRIVACY_STORAGE_KEY]: JSON.stringify({ analyticsEnabled: false, errorReportingEnabled: true }),
    });
    const store = createPrivacyStore(storage);

    assert.deepEqual(store.getSnapshot(), {
      loading: true,
      analyticsEnabled: true,
      errorReportingEnabled: true,
    });

    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });

    await store.hydrate();
    assert.equal(notifications, 1);
    assert.deepEqual(store.getSnapshot(), {
      loading: false,
      analyticsEnabled: false,
      errorReportingEnabled: true,
    });

    unsub();
  });

  it("falls back to true/true on corrupted JSON and fails closed (false/false) on storage read errors", async () => {
    const corruptStorage = createMemoryStorage({
      [PRIVACY_STORAGE_KEY]: "{not-valid-json",
    });
    const store1 = createPrivacyStore(corruptStorage);
    await store1.hydrate();
    assert.deepEqual(store1.getSnapshot(), {
      loading: false,
      analyticsEnabled: true,
      errorReportingEnabled: true,
    });

    const failingStorage: PrivacyStorageLike = {
      async getItem() {
        throw new Error("disk error");
      },
      async setItem() {
        throw new Error("disk error");
      },
    };
    const store2 = createPrivacyStore(failingStorage);
    await store2.hydrate();
    assert.deepEqual(store2.getSnapshot(), {
      loading: false,
      analyticsEnabled: false,
      errorReportingEnabled: false,
    });

    await store2.setAnalyticsEnabled(true);
    assert.equal(store2.getSnapshot().analyticsEnabled, true);
  });

  it("updates both switches independently and persists to storage", async () => {
    const storage = createMemoryStorage();
    const store = createPrivacyStore(storage);
    await store.hydrate();

    const snapshots: { analytics: boolean; errors: boolean }[] = [];
    store.subscribe(() => {
      const s = store.getSnapshot();
      snapshots.push({ analytics: s.analyticsEnabled, errors: s.errorReportingEnabled });
    });

    await store.setAnalyticsEnabled(false);
    await store.setErrorReportingEnabled(false);
    await store.setAnalyticsEnabled(true);

    assert.deepEqual(snapshots, [
      { analytics: false, errors: true },
      { analytics: false, errors: false },
      { analytics: true, errors: false },
    ]);

    const persisted = JSON.parse(storage.data.get(PRIVACY_STORAGE_KEY) ?? "{}") as {
      analyticsEnabled: boolean;
      errorReportingEnabled: boolean;
    };
    assert.deepEqual(persisted, { analyticsEnabled: true, errorReportingEnabled: false });
  });

  it("preserves user mutations made before hydration completes without clobbering storage", async () => {
    const holder: { resolve: ((value: string | null) => void) | null } = { resolve: null };
    const writes: string[] = [];
    const delayedStorage: PrivacyStorageLike = {
      getItem: () =>
        new Promise((resolve) => {
          holder.resolve = resolve;
        }),
      setItem: async (_key, value) => {
        writes.push(value);
      },
    };

    const store = createPrivacyStore(delayedStorage);
    const hydratePromise = store.hydrate();
    await store.setAnalyticsEnabled(false);

    // Must not have persisted stale errorReportingEnabled: true before hydrate resolved
    assert.equal(writes.length, 0);

    holder.resolve?.(JSON.stringify({ analyticsEnabled: true, errorReportingEnabled: false }));
    await hydratePromise;

    assert.deepEqual(store.getSnapshot(), {
      loading: false,
      analyticsEnabled: false,
      errorReportingEnabled: false,
    });
    assert.equal(writes.length, 1);
    assert.deepEqual(JSON.parse(writes[0] ?? "{}"), {
      analyticsEnabled: false,
      errorReportingEnabled: false,
    });
  });
});
