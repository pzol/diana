import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_REMINDER_PREFERENCES, type ReminderPreferences } from "@diana/contracts";
import {
  REMINDERS_STORAGE_KEY,
  createRemindersStore,
  parsePersistedReminders,
  type RemindersStorageLike,
} from "./remindersStoreCore";

function makeMemoryStorage(initial: Record<string, string> = {}): {
  storage: RemindersStorageLike;
  map: Map<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    storage: {
      getItem: async (key) => map.get(key) ?? null,
      setItem: async (key, value) => {
        map.set(key, value);
      },
      removeItem: async (key) => {
        map.delete(key);
      },
    },
  };
}

describe("parsePersistedReminders", () => {
  it("falls back to defaults on null, malformed JSON, or invalid schema", () => {
    assert.deepEqual(parsePersistedReminders(null), DEFAULT_REMINDER_PREFERENCES);
    assert.deepEqual(parsePersistedReminders("{not-json"), DEFAULT_REMINDER_PREFERENCES);
    assert.deepEqual(parsePersistedReminders(JSON.stringify({ enabled: "yes" })), DEFAULT_REMINDER_PREFERENCES);
  });

  it("preserves valid sections when one section is invalid", () => {
    const partial = parsePersistedReminders(
      JSON.stringify({
        enabled: true,
        quietHours: { startHour: 23, startMinute: 0, endHour: 6, endMinute: 0 },
        eveningCloseOut: { enabled: true, hour: 99, minute: 0 }, // invalid section
      }),
    );
    assert.equal(partial.enabled, true);
    assert.deepEqual(partial.quietHours, { startHour: 23, startMinute: 0, endHour: 6, endMinute: 0 });
    assert.deepEqual(partial.eveningCloseOut, DEFAULT_REMINDER_PREFERENCES.eveningCloseOut);
    assert.deepEqual(partial.morningWeighIn, DEFAULT_REMINDER_PREFERENCES.morningWeighIn);
  });

  it("parses valid persisted preferences", () => {
    const custom: ReminderPreferences = {
      ...DEFAULT_REMINDER_PREFERENCES,
      enabled: true,
      eveningCloseOut: { enabled: true, hour: 20, minute: 30 },
    };
    assert.deepEqual(parsePersistedReminders(JSON.stringify(custom)), custom);
  });
});

describe("createRemindersStore", () => {
  it("hydrates persisted preferences and notifies listeners", async () => {
    const stored: ReminderPreferences = {
      ...DEFAULT_REMINDER_PREFERENCES,
      enabled: true,
      morningWeighIn: { enabled: false, hour: 7, minute: 30 },
    };
    const { storage } = makeMemoryStorage({
      [REMINDERS_STORAGE_KEY]: JSON.stringify(stored),
    });

    const store = createRemindersStore(storage);
    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });

    assert.equal(store.getSnapshot().hydrated, false);
    await store.hydrate();
    assert.equal(store.getSnapshot().hydrated, true);
    assert.deepEqual(store.getSnapshot().preferences, stored);
    assert.equal(notifications, 1);

    // Calling hydrate again is a no-op
    await store.hydrate();
    assert.equal(notifications, 1);
    unsub();
  });

  it("persists updates and ignores invalid preference payloads", async () => {
    const { storage, map } = makeMemoryStorage();
    const store = createRemindersStore(storage);
    await store.hydrate();

    const updated = await store.updatePreferences((prev) => ({
      ...prev,
      enabled: true,
      mealNudge: { enabled: true, mode: "manual", manualHours: [12, 18] },
    }));
    assert.equal(updated.enabled, true);
    assert.deepEqual(updated.mealNudge.manualHours, [12, 18]);
    assert.ok(map.has(REMINDERS_STORAGE_KEY));

    // Invalid update (hour 25) is rejected and state remains unchanged
    const rejected = await store.updatePreferences((prev) => ({
      ...prev,
      eveningCloseOut: { enabled: true, hour: 25, minute: 0 },
    }));
    assert.deepEqual(rejected, updated);
    assert.deepEqual(store.getSnapshot().preferences, updated);
  });

  it("hydrates before applying a pre-hydration updatePreferences call", async () => {
    const stored: ReminderPreferences = {
      ...DEFAULT_REMINDER_PREFERENCES,
      enabled: true,
      quietHours: { startHour: 23, startMinute: 0, endHour: 6, endMinute: 0 },
    };
    const { storage } = makeMemoryStorage({
      [REMINDERS_STORAGE_KEY]: JSON.stringify(stored),
    });
    const store = createRemindersStore(storage);

    const updated = await store.updatePreferences((prev) => ({
      ...prev,
      morningWeighIn: { enabled: false, hour: 7, minute: 0 },
    }));
    assert.equal(updated.enabled, true);
    assert.deepEqual(updated.quietHours, { startHour: 23, startMinute: 0, endHour: 6, endMinute: 0 });
    assert.equal(updated.morningWeighIn.enabled, false);
  });

  it("clears stored preferences and propagates errors when throwOnError is set", async () => {
    const { storage, map } = makeMemoryStorage();
    const store = createRemindersStore(storage);
    await store.updatePreferences((prev) => ({ ...prev, enabled: true }));
    assert.equal(store.getSnapshot().preferences.enabled, true);

    await store.clear({ throwOnError: true });
    assert.deepEqual(store.getSnapshot().preferences, DEFAULT_REMINDER_PREFERENCES);
    assert.equal(map.has(REMINDERS_STORAGE_KEY), false);

    const failingStore = createRemindersStore({
      getItem: async () => null,
      setItem: async () => {},
      removeItem: async () => {
        throw new Error("storage remove failed");
      },
    });
    await assert.rejects(() => failingStore.clear({ throwOnError: true }), /storage remove failed/);
  });
});
