import { AppState, Platform } from "react-native";
import { shiftDateKey, toDateKey, type ActivitySource, type WeightEntry } from "@diana/contracts";
import { track } from "@/features/analytics";
import { recordErrorLog } from "@/features/telemetry";
import { activityStoreActions } from "@/store/activityStore";
import { foodLogActions, getFoodLogStateSnapshot } from "@/store/foodLogStore";
import {
  getSdkStatus,
  hasWeightPermissions,
  isHealthConnectModuleAvailable,
  openHealthConnectSettings,
  readBodyFatRecords,
  readDailyActiveCalories,
  readDailyStepTotals,
  readLeanBodyMassRecords,
  readWeightRecords,
  requestWeightPermissions,
  writeWeightRecord,
  type HealthConnectPermissions,
  type HealthConnectSdkStatus,
} from "../../modules/diana-health-connect";
import { DEFAULT_ACTIVITY_SYNC_DAYS, mapHealthConnectDailyActivity, MAX_ACTIVITY_RETENTION_DAYS } from "./activitySync";
import {
  areBodyFatEntriesEqual,
  areLeanBodyMassEntriesEqual,
  mapHealthConnectBodyFatRecords,
  mapHealthConnectLeanBodyMassRecords,
  mergeBodyFatEntries,
  mergeLeanBodyMassEntries,
} from "./bodyCompositionSync";
import { normalizePlatformHealthPermissions } from "./healthConnectState";
import {
  areWeightEntriesEqual,
  computeHealthConnectReplaceWindow,
  DEFAULT_HEALTH_CONNECT_SYNC_DAYS,
  mapHealthConnectRecords,
  mergeWeightEntries,
} from "./weightSync";

export type HealthConnectStatusSnapshot = {
  isSupportedPlatform: boolean;
  isAndroid: boolean;
  isIos: boolean;
  moduleAvailable: boolean;
  sdkStatus: HealthConnectSdkStatus;
  permissions: HealthConnectPermissions;
  checkFailed?: boolean;
};

export type HealthConnectSyncResult =
  | { status: "synced"; readingsCount: number; changedCount: number; syncedAt: string }
  | { status: "unavailable"; sdkStatus: HealthConnectSdkStatus }
  | { status: "no-permission" }
  | { status: "error"; message: string };

const AUTO_SYNC_MIN_INTERVAL_MS = 60_000;

let syncInFlight: Promise<HealthConnectSyncResult> | null = null;
let syncInFlightDays = 0;
let syncInFlightRequiresTimestamp = false;
let lastAutoSyncAttemptMs = 0;

const EMPTY_PERMISSIONS: HealthConnectPermissions = {
  read: false,
  write: false,
  readBodyFat: false,
  readLeanBodyMass: false,
  readSteps: false,
  readActiveCalories: false,
};

export function isNativeHealthSyncSupported(): boolean {
  return (Platform.OS === "android" || Platform.OS === "ios") && isHealthConnectModuleAvailable();
}

export async function getHealthConnectStatus(): Promise<HealthConnectStatusSnapshot> {
  const isAndroid = Platform.OS === "android";
  const isIos = Platform.OS === "ios";
  const isSupportedPlatform = isAndroid || isIos;
  const moduleAvailable = isHealthConnectModuleAvailable();
  if (!isSupportedPlatform || !moduleAvailable) {
    return {
      isSupportedPlatform,
      isAndroid,
      isIos,
      moduleAvailable,
      sdkStatus: "unavailable",
      permissions: { ...EMPTY_PERMISSIONS },
    };
  }

  const sdkStatus = await getSdkStatus();
  if (sdkStatus !== "available") {
    return {
      isSupportedPlatform,
      isAndroid,
      isIos,
      moduleAvailable,
      sdkStatus,
      permissions: { ...EMPTY_PERMISSIONS },
    };
  }

  try {
    const permissions = normalizePlatformHealthPermissions(await hasWeightPermissions(), isIos);
    return {
      isSupportedPlatform,
      isAndroid,
      isIos,
      moduleAvailable,
      sdkStatus,
      permissions,
    };
  } catch (error) {
    recordErrorLog(error, { screenId: "settings_weight", isFatal: false });
    return {
      isSupportedPlatform,
      isAndroid,
      isIos,
      moduleAvailable,
      sdkStatus,
      permissions: { ...EMPTY_PERMISSIONS },
      checkFailed: true,
    };
  }
}

export async function requestAndSyncHealthConnect(days = DEFAULT_HEALTH_CONNECT_SYNC_DAYS): Promise<{
  permissions: HealthConnectPermissions;
  syncResult: HealthConnectSyncResult | null;
}> {
  if (!isNativeHealthSyncSupported()) {
    return { permissions: { ...EMPTY_PERMISSIONS }, syncResult: null };
  }

  let rawPermissions: HealthConnectPermissions;
  try {
    rawPermissions = await requestWeightPermissions();
  } catch (error) {
    recordErrorLog(error, { screenId: "settings_weight", isFatal: false });
    throw error;
  }

  const permissions = normalizePlatformHealthPermissions(rawPermissions, Platform.OS === "ios");
  if (!permissions.read) {
    return { permissions, syncResult: { status: "no-permission" } };
  }

  foodLogActions.setHealthConnectEnabled(true);
  const syncResult = await syncHealthConnectWeights({ days });
  return { permissions, syncResult };
}

function countChangedReadings(prev: readonly WeightEntry[], next: readonly WeightEntry[]): number {
  const prevByDate = new Map(prev.map((e) => [e.date, e]));
  const nextDates = new Set<string>();
  let changes = 0;
  for (const entry of next) {
    nextDates.add(entry.date);
    const old = prevByDate.get(entry.date);
    if (
      !old ||
      old.weightKg !== entry.weightKg ||
      old.id !== entry.id ||
      old.recordedAt !== entry.recordedAt ||
      old.source !== entry.source
    ) {
      changes += 1;
    }
  }
  for (const old of prev) {
    if (!nextDates.has(old.date)) {
      changes += 1;
    }
  }
  return changes;
}

export async function syncHealthConnectWeights(options?: {
  days?: number;
  silentIfUnchanged?: boolean;
}): Promise<HealthConnectSyncResult> {
  const requestedDays = options?.days ?? DEFAULT_HEALTH_CONNECT_SYNC_DAYS;
  const requiresTimestamp = !options?.silentIfUnchanged;

  while (syncInFlight) {
    if (requiresTimestamp) syncInFlightRequiresTimestamp = true;
    if (requestedDays <= syncInFlightDays) {
      return syncInFlight;
    }
    await syncInFlight.catch(() => {});
  }

  syncInFlightDays = requestedDays;
  syncInFlightRequiresTimestamp = requiresTimestamp;

  const task = (async (): Promise<HealthConnectSyncResult> => {
    if (!isNativeHealthSyncSupported()) {
      return { status: "unavailable", sdkStatus: "unavailable" };
    }

    try {
      const sdkStatus = await getSdkStatus();
      if (sdkStatus !== "available") {
        return { status: "unavailable", sdkStatus };
      }

      const perms = normalizePlatformHealthPermissions(await hasWeightPermissions(), Platform.OS === "ios");
      if (!perms.read) {
        return { status: "no-permission" };
      }

      // Capture endDate before IPC so a sync crossing local midnight doesn't shift the replaceWindow.
      const startNow = new Date();
      const endDate = toDateKey(startNow);
      const activityDays = Math.max(requestedDays, DEFAULT_ACTIVITY_SYNC_DAYS);
      // Run the permitted reads in parallel. Body composition and activity reads are optional: each has its own
      // catch so a failure there never fails the weight sync. A weight read failure still rejects.
      const [rawRecords, mappedBodyFat, mappedLeanMass, rawSteps, rawActiveCalories] = await Promise.all([
        readWeightRecords(requestedDays),
        (async () => {
          if (!perms.readBodyFat) return undefined;
          try {
            return mapHealthConnectBodyFatRecords(await readBodyFatRecords(requestedDays));
          } catch {
            // Non-fatal: keep weight sync successful even if body fat read fails.
            return undefined;
          }
        })(),
        (async () => {
          if (!perms.readLeanBodyMass) return undefined;
          try {
            return mapHealthConnectLeanBodyMassRecords(await readLeanBodyMassRecords(requestedDays));
          } catch {
            // Non-fatal: keep weight sync successful even if lean body mass read fails.
            return undefined;
          }
        })(),
        (async () => {
          if (!perms.readSteps) return undefined;
          try {
            return await readDailyStepTotals(activityDays);
          } catch {
            // Non-fatal: keep weight sync successful even if daily steps read fails.
            return undefined;
          }
        })(),
        (async () => {
          if (!perms.readActiveCalories) return undefined;
          try {
            return await readDailyActiveCalories(activityDays);
          } catch {
            // Non-fatal: keep weight sync successful even if active calories read fails.
            return undefined;
          }
        })(),
        activityStoreActions.hydrate().catch(() => {}),
      ]);
      const mapped = mapHealthConnectRecords(rawRecords);
      const replaceWindow = computeHealthConnectReplaceWindow(endDate, requestedDays);

      const prevSnapshot = getFoodLogStateSnapshot();
      const prevEntries = prevSnapshot.weightEntries;
      const nextEntries = mergeWeightEntries(prevEntries, mapped, { replaceWindow });
      const unchanged = areWeightEntriesEqual(prevEntries, nextEntries);
      const changedCount = unchanged ? 0 : countChangedReadings(prevEntries, nextEntries);
      const syncedAt = new Date().toISOString();

      let timestampPersisted = false;
      if (!unchanged || syncInFlightRequiresTimestamp) {
        foodLogActions.mergeWeightEntries(mapped, { syncedAt, replaceWindow });
        timestampPersisted = true;
      }

      // Sync body fat % and lean body mass whenever their permissions are granted (read above).
      const bodyFatChanged =
        mappedBodyFat !== undefined &&
        !areBodyFatEntriesEqual(
          prevSnapshot.bodyFatEntries,
          mergeBodyFatEntries(prevSnapshot.bodyFatEntries, mappedBodyFat, { replaceWindow }),
        );
      const leanMassChanged =
        mappedLeanMass !== undefined &&
        !areLeanBodyMassEntriesEqual(
          prevSnapshot.leanBodyMassEntries,
          mergeLeanBodyMassEntries(prevSnapshot.leanBodyMassEntries, mappedLeanMass, { replaceWindow }),
        );

      if (bodyFatChanged || leanMassChanged) {
        foodLogActions.mergeBodyCompositionEntries({
          ...(mappedBodyFat !== undefined
            ? { bodyFatEntries: mappedBodyFat, replaceBodyFatWindow: replaceWindow }
            : {}),
          ...(mappedLeanMass !== undefined
            ? { leanBodyMassEntries: mappedLeanMass, replaceLeanMassWindow: replaceWindow }
            : {}),
          syncedAt,
        });
      } else if (!timestampPersisted && syncInFlightRequiresTimestamp) {
        foodLogActions.mergeBodyCompositionEntries({ syncedAt });
      }

      const clearAllSteps = !perms.readSteps;
      const clearAllActiveKcal = !perms.readActiveCalories;
      if (rawSteps !== undefined || rawActiveCalories !== undefined || clearAllSteps || clearAllActiveKcal) {
        try {
          const activitySource: ActivitySource = Platform.OS === "ios" ? "apple-health" : "health-connect";
          const mappedActivity = mapHealthConnectDailyActivity({
            steps: rawSteps,
            activeCalories: rawActiveCalories,
            source: activitySource,
          });
          const activityReplaceWindow = computeHealthConnectReplaceWindow(endDate, activityDays);
          await activityStoreActions.mergeSyncedActivity(mappedActivity, {
            replaceWindow: {
              startDate: activityReplaceWindow.startDate,
              endDate: activityReplaceWindow.endDate,
            },
            replaceSteps: rawSteps !== undefined,
            replaceActiveKcal: rawActiveCalories !== undefined,
            clearAllSteps,
            clearAllActiveKcal,
            retentionCutoffDate: shiftDateKey(endDate, -MAX_ACTIVITY_RETENTION_DAYS),
          });
        } catch {
          // Non-fatal: activity cache errors never fail weight sync.
        }
      }

      return { status: "synced", readingsCount: mapped.length, changedCount, syncedAt };
    } catch (error) {
      recordErrorLog(error, { isFatal: false });
      const message = error instanceof Error ? error.message : "Failed to sync Health Connect weights";
      return { status: "error", message };
    }
  })();

  syncInFlight = task;
  try {
    return await task;
  } finally {
    if (syncInFlight === task) {
      syncInFlight = null;
      syncInFlightDays = 0;
      syncInFlightRequiresTimestamp = false;
    }
  }
}

export async function maybeAutoSyncHealthConnectWeights(): Promise<void> {
  if (!isNativeHealthSyncSupported()) return;
  if (AppState.currentState !== "active") return;
  const state = getFoodLogStateSnapshot();
  if (!state.healthConnectEnabled) return;

  const now = Date.now();
  if (now - lastAutoSyncAttemptMs < AUTO_SYNC_MIN_INTERVAL_MS) return;
  lastAutoSyncAttemptMs = now;

  const result = await syncHealthConnectWeights({ days: DEFAULT_HEALTH_CONNECT_SYNC_DAYS, silentIfUnchanged: true });
  if (result.status === "no-permission") {
    foodLogActions.setHealthConnectEnabled(false);
  } else if (result.status === "synced" && result.changedCount > 0) {
    track("weight_log", { source: "health_connect" });
  }
}

export async function logManualWeightAndSync(
  weightKg: number,
): Promise<{ entry: WeightEntry; syncedToHealthConnect: boolean }> {
  const entry = foodLogActions.logManualWeight({ weightKg });

  if (!isNativeHealthSyncSupported()) {
    return { entry, syncedToHealthConnect: false };
  }

  try {
    const state = getFoodLogStateSnapshot();
    if (!state.healthConnectEnabled) {
      return { entry, syncedToHealthConnect: false };
    }
    const perms = await hasWeightPermissions();
    if (!perms.write) {
      return { entry, syncedToHealthConnect: false };
    }
    const written = await writeWeightRecord(entry.weightKg, entry.recordedAt);
    if (written) {
      const mapped = mapHealthConnectRecords([written]);
      if (mapped.length > 0) {
        // Reconcile the newly written HC record so future HC edits/deletes stay in sync.
        foodLogActions.mergeWeightEntries(mapped);
        return { entry: mapped[0]!, syncedToHealthConnect: true };
      }
    }
    return { entry, syncedToHealthConnect: written !== null };
  } catch (error) {
    recordErrorLog(error, { screenId: "settings_weight", isFatal: false });
    return { entry, syncedToHealthConnect: false };
  }
}

export { openHealthConnectSettings };
