export const PRIVACY_STORAGE_KEY = "diana.privacy.v1";

export type PrivacySnapshot = {
  loading: boolean;
  analyticsEnabled: boolean;
  errorReportingEnabled: boolean;
};

export type PrivacyStorageLike = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

export type PrivacyStore = {
  getSnapshot: () => PrivacySnapshot;
  subscribe: (listener: () => void) => () => void;
  hydrate: () => Promise<void>;
  setAnalyticsEnabled: (enabled: boolean) => Promise<void>;
  setErrorReportingEnabled: (enabled: boolean) => Promise<void>;
};

function parseStoredPrefs(raw: string | null): { analyticsEnabled: boolean; errorReportingEnabled: boolean } {
  if (!raw) {
    return { analyticsEnabled: true, errorReportingEnabled: true };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null) {
      return { analyticsEnabled: true, errorReportingEnabled: true };
    }
    const obj = parsed as Record<string, unknown>;
    return {
      analyticsEnabled: typeof obj.analyticsEnabled === "boolean" ? obj.analyticsEnabled : true,
      errorReportingEnabled: typeof obj.errorReportingEnabled === "boolean" ? obj.errorReportingEnabled : true,
    };
  } catch {
    return { analyticsEnabled: true, errorReportingEnabled: true };
  }
}

export function createPrivacyStore(storage: PrivacyStorageLike): PrivacyStore {
  let snapshot: PrivacySnapshot = {
    loading: true,
    analyticsEnabled: true,
    errorReportingEnabled: true,
  };
  let hydratePromise: Promise<void> | null = null;
  let hydrated = false;
  let dirtyAnalytics = false;
  let dirtyErrorReporting = false;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) {
      listener();
    }
  }

  async function persistCurrent() {
    const payload = JSON.stringify({
      analyticsEnabled: snapshot.analyticsEnabled,
      errorReportingEnabled: snapshot.errorReportingEnabled,
    });
    try {
      await storage.setItem(PRIVACY_STORAGE_KEY, payload);
    } catch {
      // Persistence errors shouldn't block privacy opt-out changes.
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate: async () => {
      if (hydrated) return;
      if (dirtyAnalytics && dirtyErrorReporting) {
        hydrated = true;
        return;
      }
      if (hydratePromise) return hydratePromise;
      hydratePromise = (async () => {
        let parsed: { analyticsEnabled: boolean; errorReportingEnabled: boolean };
        try {
          const saved = await storage.getItem(PRIVACY_STORAGE_KEY);
          parsed = parseStoredPrefs(saved);
        } catch {
          // Fail closed for the session on storage read error.
          parsed = { analyticsEnabled: false, errorReportingEnabled: false };
        }
        hydrated = true;
        snapshot = {
          loading: false,
          analyticsEnabled: dirtyAnalytics ? snapshot.analyticsEnabled : parsed.analyticsEnabled,
          errorReportingEnabled: dirtyErrorReporting ? snapshot.errorReportingEnabled : parsed.errorReportingEnabled,
        };
        emit();
        if (dirtyAnalytics || dirtyErrorReporting) {
          await persistCurrent();
        }
      })();
      return hydratePromise;
    },
    setAnalyticsEnabled: async (enabled: boolean) => {
      dirtyAnalytics = true;
      snapshot = {
        loading: false,
        analyticsEnabled: enabled,
        errorReportingEnabled: snapshot.errorReportingEnabled,
      };
      emit();
      if (hydrated || !hydratePromise) {
        await persistCurrent();
      }
    },
    setErrorReportingEnabled: async (enabled: boolean) => {
      dirtyErrorReporting = true;
      snapshot = {
        loading: false,
        analyticsEnabled: snapshot.analyticsEnabled,
        errorReportingEnabled: enabled,
      };
      emit();
      if (hydrated || !hydratePromise) {
        await persistCurrent();
      }
    },
  };
}
