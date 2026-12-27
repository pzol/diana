import {
  appendWeeklyCheckInRecord,
  DateKeySchema,
  DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
  HourSchema,
  IsoWeekKeySchema,
  WEEKLY_CHECK_IN_MAX_HISTORY,
  WeeklyCheckInPreferencesSchema,
  WeeklyCheckInRecordSchema,
  WeeklyCheckInWeekdaySchema,
  type DateKey,
  type WeeklyCheckInPreferences,
  type WeeklyCheckInRecord,
} from "@diana/contracts";

export const WEEKLY_CHECK_IN_STORAGE_KEY = "diana.weeklyCheckIn.v1";

export type WeeklyCheckInStoreSnapshot = {
  hydrated: boolean;
  preferences: WeeklyCheckInPreferences;
};

export type WeeklyCheckInStorageLike = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
};

export type WeeklyCheckInPreferencePatch = Partial<
  Pick<WeeklyCheckInPreferences, "enabled" | "weekday" | "notifyEnabled" | "notifyHour">
>;

export type WeeklyCheckInStoreOptions = {
  onLocalChange?: (prefs: WeeklyCheckInPreferences) => void;
};

function cloneDefaultPreferences(): WeeklyCheckInPreferences {
  return {
    ...DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    history: [],
  };
}

/**
 * Parses persisted preferences defensively field-by-field and validates each history item
 * individually so a single malformed history entry never wipes the rest of the user's preferences.
 */
function parsePersistedPreferences(raw: string | null): WeeklyCheckInPreferences {
  if (!raw) return cloneDefaultPreferences();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return cloneDefaultPreferences();
    }
    const obj = parsed as Record<string, unknown>;
    const base = cloneDefaultPreferences();
    const weekday = WeeklyCheckInWeekdaySchema.safeParse(obj.weekday);
    const notifyHour = HourSchema.safeParse(obj.notifyHour);
    const lastWeekKey = IsoWeekKeySchema.safeParse(obj.lastCheckInWeekKey);
    const snoozedUntil = DateKeySchema.safeParse(obj.snoozedUntilDate);

    let history: WeeklyCheckInRecord[] = [];
    if (Array.isArray(obj.history)) {
      for (const item of obj.history) {
        const res = WeeklyCheckInRecordSchema.safeParse(item);
        if (res.success) {
          history = appendWeeklyCheckInRecord(history, res.data);
        }
      }
      history = history.slice(0, WEEKLY_CHECK_IN_MAX_HISTORY);
    }

    return {
      enabled: typeof obj.enabled === "boolean" ? obj.enabled : base.enabled,
      weekday: weekday.success ? weekday.data : base.weekday,
      notifyEnabled: typeof obj.notifyEnabled === "boolean" ? obj.notifyEnabled : base.notifyEnabled,
      notifyHour: notifyHour.success ? notifyHour.data : base.notifyHour,
      ...(lastWeekKey.success ? { lastCheckInWeekKey: lastWeekKey.data } : {}),
      ...(snoozedUntil.success ? { snoozedUntilDate: snoozedUntil.data } : {}),
      history,
    };
  } catch {
    return cloneDefaultPreferences();
  }
}

export function createWeeklyCheckInStore(storage: WeeklyCheckInStorageLike, options?: WeeklyCheckInStoreOptions) {
  let snapshot: WeeklyCheckInStoreSnapshot = {
    hydrated: false,
    preferences: cloneDefaultPreferences(),
  };
  let hydratePromise: Promise<void> | null = null;
  let clearedOrSyncedBeforeHydrate = false;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  async function persist(nextPrefs: WeeklyCheckInPreferences, notifyLocal: boolean): Promise<void> {
    snapshot = {
      hydrated: true,
      preferences: nextPrefs,
    };
    emit();
    if (notifyLocal) {
      options?.onLocalChange?.(nextPrefs);
    }
    try {
      await storage.setItem(WEEKLY_CHECK_IN_STORAGE_KEY, JSON.stringify(nextPrefs));
    } catch {
      // Persistence errors should not block UI state updates.
    }
  }

  async function hydrate(): Promise<void> {
    if (clearedOrSyncedBeforeHydrate || snapshot.hydrated) return;
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      let persisted: WeeklyCheckInPreferences = cloneDefaultPreferences();
      try {
        persisted = parsePersistedPreferences(await storage.getItem(WEEKLY_CHECK_IN_STORAGE_KEY));
      } catch {
        persisted = cloneDefaultPreferences();
      }
      if (clearedOrSyncedBeforeHydrate) return;
      snapshot = {
        hydrated: true,
        preferences: persisted,
      };
      emit();
    })();
    try {
      await hydratePromise;
    } finally {
      hydratePromise = null;
    }
  }

  return {
    getSnapshot: (): WeeklyCheckInStoreSnapshot => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate,
    updatePreferences: async (patch: WeeklyCheckInPreferencePatch): Promise<void> => {
      await hydrate();
      const candidate: WeeklyCheckInPreferences = {
        ...snapshot.preferences,
        ...patch,
      };
      const parsed = WeeklyCheckInPreferencesSchema.safeParse(candidate);
      if (!parsed.success) return;
      await persist(parsed.data, true);
    },
    recordDecision: async (record: WeeklyCheckInRecord): Promise<void> => {
      await hydrate();
      const { snoozedUntilDate: _clearedSnooze, ...rest } = snapshot.preferences;
      void _clearedSnooze;
      const nextPrefs: WeeklyCheckInPreferences = {
        ...rest,
        lastCheckInWeekKey: record.weekKey,
        history: appendWeeklyCheckInRecord(snapshot.preferences.history, record),
      };
      await persist(nextPrefs, true);
    },
    snoozeUntil: async (dateKey: DateKey): Promise<void> => {
      await hydrate();
      const nextPrefs: WeeklyCheckInPreferences = {
        ...snapshot.preferences,
        snoozedUntilDate: dateKey,
      };
      await persist(nextPrefs, true);
    },
    applySyncedPreferences: async (incoming: WeeklyCheckInPreferences): Promise<void> => {
      const parsed = WeeklyCheckInPreferencesSchema.safeParse(incoming);
      if (!parsed.success) return;
      clearedOrSyncedBeforeHydrate = true;
      await persist(parsed.data, false);
    },
    clear: async (clearOptions?: { throwOnError?: boolean }): Promise<void> => {
      clearedOrSyncedBeforeHydrate = true;
      snapshot = {
        hydrated: true,
        preferences: cloneDefaultPreferences(),
      };
      emit();
      try {
        if (storage.removeItem) {
          await storage.removeItem(WEEKLY_CHECK_IN_STORAGE_KEY);
        } else {
          await storage.setItem(WEEKLY_CHECK_IN_STORAGE_KEY, JSON.stringify(cloneDefaultPreferences()));
        }
      } catch (err) {
        if (clearOptions?.throwOnError) {
          throw err;
        }
      }
    },
  };
}
