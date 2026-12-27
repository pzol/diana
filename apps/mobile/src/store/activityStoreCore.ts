import { DailyActivityEntrySchema, type DailyActivityEntry } from "@diana/contracts";
import {
  areDailyActivityEntriesEqual,
  mergeDailyActivityEntries,
  type MergeDailyActivityOptions,
} from "../lib/activitySync";

export const ACTIVITY_STORAGE_KEY = "diana.activity.v1";

export type ActivityStoreSnapshot = {
  hydrated: boolean;
  entries: DailyActivityEntry[];
};

export type ActivityStorageLike = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
};

type PersistedActivityPayload = {
  entries: DailyActivityEntry[];
};

function parsePersistedActivity(raw: string | null): PersistedActivityPayload {
  if (!raw) return { entries: [] };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { entries: [] };

    const record = parsed as Record<string, unknown>;
    const rawEntries = Array.isArray(record.entries) ? record.entries : [];
    const validEntries: DailyActivityEntry[] = [];
    for (const item of rawEntries) {
      const result = DailyActivityEntrySchema.safeParse(item);
      if (result.success) {
        validEntries.push(result.data);
      }
    }

    const entries = mergeDailyActivityEntries([], validEntries);
    return { entries };
  } catch {
    return { entries: [] };
  }
}

export function createActivityStore(storage: ActivityStorageLike) {
  let snapshot: ActivityStoreSnapshot = { hydrated: false, entries: [] };
  let hydratePromise: Promise<void> | null = null;
  let mutated = false;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  return {
    getSnapshot: (): ActivityStoreSnapshot => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate: async (): Promise<void> => {
      if (mutated || snapshot.hydrated) return;
      if (hydratePromise) return hydratePromise;
      hydratePromise = (async () => {
        let persisted: PersistedActivityPayload = { entries: [] };
        try {
          persisted = parsePersistedActivity(await storage.getItem(ACTIVITY_STORAGE_KEY));
        } catch {
          persisted = { entries: [] };
        }
        if (mutated) return;
        snapshot = {
          hydrated: true,
          entries: persisted.entries,
        };
        emit();
      })();
      try {
        await hydratePromise;
      } finally {
        hydratePromise = null;
      }
    },
    mergeSyncedActivity: async (
      incoming: readonly DailyActivityEntry[],
      options?: MergeDailyActivityOptions,
    ): Promise<void> => {
      const nextEntries = mergeDailyActivityEntries(snapshot.entries, incoming, options);
      if (areDailyActivityEntriesEqual(snapshot.entries, nextEntries)) {
        return;
      }

      mutated = true;
      snapshot = {
        hydrated: true,
        entries: nextEntries,
      };
      emit();

      const payload: PersistedActivityPayload = {
        entries: nextEntries,
      };
      try {
        await storage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Persistence errors shouldn't block activity sync updates.
      }
    },
    clear: async (options?: { throwOnError?: boolean }): Promise<void> => {
      mutated = true;
      snapshot = { hydrated: true, entries: [] };
      emit();
      try {
        if (storage.removeItem) {
          await storage.removeItem(ACTIVITY_STORAGE_KEY);
        } else {
          await storage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify({ entries: [] }));
        }
      } catch (err) {
        if (options?.throwOnError) {
          throw err;
        }
      }
    },
  };
}
