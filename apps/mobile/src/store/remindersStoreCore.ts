import {
  DEFAULT_REMINDER_PREFERENCES,
  EveningCloseOutReminderSchema,
  InactivityComebackReminderSchema,
  MealNudgeReminderSchema,
  MorningWeighInReminderSchema,
  ReminderPreferencesSchema,
  ReminderQuietHoursSchema,
  WeeklyCheckInReminderSchema,
  WeeklyReviewReminderSchema,
  type ReminderPreferences,
} from "@diana/contracts";

export const REMINDERS_STORAGE_KEY = "diana.reminders.v1";

export type RemindersStoreSnapshot = {
  hydrated: boolean;
  preferences: ReminderPreferences;
};

export type RemindersStorageLike = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
};

export function parsePersistedReminders(raw: string | null): ReminderPreferences {
  if (!raw) return DEFAULT_REMINDER_PREFERENCES;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_REMINDER_PREFERENCES;
    }
    const obj = parsed as Record<string, unknown>;
    const quietHours = ReminderQuietHoursSchema.safeParse(obj.quietHours);
    const weeklyCheckIn = WeeklyCheckInReminderSchema.safeParse(obj.weeklyCheckIn);
    const weeklyReview = WeeklyReviewReminderSchema.safeParse(obj.weeklyReview);
    const mealNudge = MealNudgeReminderSchema.safeParse(obj.mealNudge);
    const eveningCloseOut = EveningCloseOutReminderSchema.safeParse(obj.eveningCloseOut);
    const morningWeighIn = MorningWeighInReminderSchema.safeParse(obj.morningWeighIn);
    const inactivityComeback = InactivityComebackReminderSchema.safeParse(obj.inactivityComeback);

    return {
      enabled: typeof obj.enabled === "boolean" ? obj.enabled : DEFAULT_REMINDER_PREFERENCES.enabled,
      quietHours: quietHours.success ? quietHours.data : DEFAULT_REMINDER_PREFERENCES.quietHours,
      weeklyCheckIn: weeklyCheckIn.success ? weeklyCheckIn.data : DEFAULT_REMINDER_PREFERENCES.weeklyCheckIn,
      weeklyReview: weeklyReview.success ? weeklyReview.data : DEFAULT_REMINDER_PREFERENCES.weeklyReview,
      mealNudge: mealNudge.success ? mealNudge.data : DEFAULT_REMINDER_PREFERENCES.mealNudge,
      eveningCloseOut: eveningCloseOut.success ? eveningCloseOut.data : DEFAULT_REMINDER_PREFERENCES.eveningCloseOut,
      morningWeighIn: morningWeighIn.success ? morningWeighIn.data : DEFAULT_REMINDER_PREFERENCES.morningWeighIn,
      inactivityComeback: inactivityComeback.success
        ? inactivityComeback.data
        : DEFAULT_REMINDER_PREFERENCES.inactivityComeback,
    };
  } catch {
    return DEFAULT_REMINDER_PREFERENCES;
  }
}

export function createRemindersStore(storage: RemindersStorageLike) {
  let snapshot: RemindersStoreSnapshot = {
    hydrated: false,
    preferences: DEFAULT_REMINDER_PREFERENCES,
  };
  let hydratePromise: Promise<void> | null = null;
  let mutated = false;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  async function hydrate(): Promise<void> {
    if (mutated || snapshot.hydrated) return;
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      let preferences: ReminderPreferences = DEFAULT_REMINDER_PREFERENCES;
      try {
        preferences = parsePersistedReminders(await storage.getItem(REMINDERS_STORAGE_KEY));
      } catch {
        preferences = DEFAULT_REMINDER_PREFERENCES;
      }
      if (mutated) return;
      snapshot = {
        hydrated: true,
        preferences,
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
    getSnapshot: (): RemindersStoreSnapshot => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate,
    updatePreferences: async (
      updater: ReminderPreferences | ((prev: ReminderPreferences) => ReminderPreferences),
    ): Promise<ReminderPreferences> => {
      if (!snapshot.hydrated && !mutated) {
        await hydrate();
      }
      const candidate = typeof updater === "function" ? updater(snapshot.preferences) : updater;
      const parsed = ReminderPreferencesSchema.safeParse(candidate);
      if (!parsed.success) {
        return snapshot.preferences;
      }

      mutated = true;
      snapshot = {
        hydrated: true,
        preferences: parsed.data,
      };
      emit();

      try {
        await storage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(parsed.data));
      } catch {
        // Persistence errors shouldn't block reminder settings updates.
      }
      return parsed.data;
    },
    clear: async (options?: { throwOnError?: boolean }): Promise<void> => {
      mutated = true;
      snapshot = {
        hydrated: true,
        preferences: DEFAULT_REMINDER_PREFERENCES,
      };
      emit();
      try {
        if (storage.removeItem) {
          await storage.removeItem(REMINDERS_STORAGE_KEY);
        } else {
          await storage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(DEFAULT_REMINDER_PREFERENCES));
        }
      } catch (err) {
        if (options?.throwOnError) {
          throw err;
        }
      }
    },
  };
}
