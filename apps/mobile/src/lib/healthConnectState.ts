import type { BodyFatEntry, DateKey, WeightEntry } from "@diana/contracts";
import { mapHealthConnectRecords, type RawHealthConnectWeightRecord } from "./weightSync";

export type HealthConnectionStatus = {
  isSupportedPlatform: boolean;
  moduleAvailable: boolean;
  sdkStatus: "available" | "unavailable" | "update_required";
  permissions: {
    read: boolean;
    write?: boolean;
    readBodyFat?: boolean;
    readLeanBodyMass?: boolean;
    readSteps?: boolean;
    readActiveCalories?: boolean;
  };
  checkFailed?: boolean;
};

/**
 * Normalizes native permission flags per platform.
 * On iOS, HealthKit hides read authorization status for privacy and older native builds checked
 * all read types in a single request; if weight write is explicitly authorized, treat Apple Health
 * as connected so the toggle is never stuck disabled when permissions are already granted.
 */
export function normalizePlatformHealthPermissions<T extends { read: boolean; write: boolean }>(
  permissions: T,
  isIos: boolean,
): T {
  if (!isIos || permissions.read || !permissions.write) return permissions;
  return {
    ...permissions,
    read: true,
  };
}

/**
 * Returns true when native health integration (Health Connect on Android or Apple Health on iOS)
 * is available and has read permission granted.
 */
export function isHealthConnectConnected(status: HealthConnectionStatus | null): boolean {
  if (!status) return false;
  return (
    status.isSupportedPlatform && status.moduleAvailable && status.sdkStatus === "available" && status.permissions.read
  );
}

/**
 * Derives the auto-sync toggle state for the Health Connect / Apple Health settings card.
 * Auto-sync is always off and disabled unless the native health integration is connected.
 */
export function getAutoSyncControlState(params: {
  status: HealthConnectionStatus | null;
  healthConnectEnabled: boolean;
  busy: boolean;
}): {
  connected: boolean;
  value: boolean;
  disabled: boolean;
} {
  const connected = isHealthConnectConnected(params.status);
  return {
    connected,
    value: connected && params.healthConnectEnabled,
    disabled: params.busy || !connected,
  };
}

export const AUTO_HEALTH_SYNC_MIN_INTERVAL_MS = 10_000;

export function shouldRunAutoHealthSync(params: {
  supported: boolean;
  appState: string | null | undefined;
  assumeActive?: boolean;
  healthConnectEnabled: boolean;
  nowMs: number;
  lastAttemptMs: number;
  minIntervalMs?: number;
}): boolean {
  if (!params.supported) return false;
  if (!params.assumeActive && params.appState !== "active") return false;
  if (!params.healthConnectEnabled) return false;
  const minInterval = params.minIntervalMs ?? AUTO_HEALTH_SYNC_MIN_INTERVAL_MS;
  if (params.lastAttemptMs > 0 && params.nowMs - params.lastAttemptMs < minInterval) {
    return false;
  }
  return true;
}

/**
 * Returns true when a persisted `healthConnectEnabled` flag should be turned off because
 * the native health integration SDK is available on Android or iOS and read permission is
 * confirmed missing/revoked.
 */
export function shouldDisableAutoSyncForStatus(
  status: HealthConnectionStatus | null,
  healthConnectEnabled: boolean,
): boolean {
  if (!healthConnectEnabled || !status) return false;
  if (status.checkFailed) return false;
  if (!status.isSupportedPlatform || !status.moduleAvailable) return false;
  if (status.sdkStatus !== "available") return false;
  return !status.permissions.read;
}

/**
 * Returns human-readable labels for any Health Connect / Apple Health permissions not yet granted.
 * Returns an empty list if the platform/module/SDK is unavailable or the permission check failed.
 */
export function getMissingHealthPermissionLabels(status: HealthConnectionStatus | null, isIos: boolean): string[] {
  if (
    !status ||
    status.checkFailed ||
    !status.isSupportedPlatform ||
    !status.moduleAvailable ||
    status.sdkStatus !== "available"
  ) {
    return [];
  }

  const missing: string[] = [];
  if (!status.permissions.read) missing.push("Weight");
  if (!isIos && !status.permissions.write) missing.push("Write Weight");
  if (!status.permissions.readBodyFat) missing.push("Body Fat");
  if (!status.permissions.readLeanBodyMass) missing.push("Lean Body Mass");
  if (!status.permissions.readSteps) missing.push("Steps");
  if (!status.permissions.readActiveCalories) missing.push("Active Calories");
  return missing;
}

/**
 * Parses a persisted JSON array of dismissed permission labels.
 */
export function parseDismissedPermissionLabels(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      result.push(trimmed);
    }
    return result;
  } catch {
    return [];
  }
}

/**
 * Returns missing permission labels that have not yet been prompted/dismissed.
 */
export function getUnpromptedMissingPermissions(
  missingLabels: readonly string[],
  dismissedLabels: readonly string[],
): string[] {
  const dismissed = new Set(dismissedLabels);
  return missingLabels.filter((label) => !dismissed.has(label));
}

/**
 * Merges newly dismissed permission labels into the existing dismissed list (deduplicated & sorted).
 */
export function mergeDismissedPermissionLabels(
  existing: readonly string[],
  newlyDismissed: readonly string[],
): string[] {
  const merged = new Set<string>();
  for (const label of existing) {
    const trimmed = label.trim();
    if (trimmed) merged.add(trimmed);
  }
  for (const label of newlyDismissed) {
    const trimmed = label.trim();
    if (trimmed) merged.add(trimmed);
  }
  return [...merged].sort();
}

function joinNaturalList(items: readonly string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0]!;
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/**
 * Formats an accurate startup permission prompt body for any combination of missing
 * Health Connect / Apple Health permissions (weight, body composition, write weight, steps, active calories).
 */
export function formatMissingHealthPermissionsPromptBody(
  missingLabels: readonly string[],
  platformLabel: string,
): string {
  const writeLabels = missingLabels.filter((label) => label === "Write Weight");
  const readLabels = missingLabels.filter((label) => label !== "Write Weight");

  const hasWrite = writeLabels.length > 0;
  const hasActivity = readLabels.some((label) => label === "Steps" || label === "Active Calories");
  const hasBody = readLabels.some((label) => label !== "Steps" && label !== "Active Calories");

  let actionPhrase: string;
  if (readLabels.length > 0 && hasWrite) {
    actionPhrase = `read ${joinNaturalList(readLabels)} and save manual weigh-ins (Write Weight) with ${platformLabel}`;
  } else if (hasWrite) {
    actionPhrase = `save manual weigh-ins to ${platformLabel} (Write Weight)`;
  } else {
    actionPhrase = `read ${joinNaturalList(readLabels)} from ${platformLabel}`;
  }

  let purposePhrase: string;
  if (hasActivity && hasBody) {
    purposePhrase = "to keep your body trends, Activity chart, and Goal Plan up to date.";
  } else if (hasActivity && hasWrite) {
    purposePhrase = "to show your Activity chart, calibrate your Goal Plan, and keep manual weigh-ins synced.";
  } else if (hasActivity) {
    purposePhrase = "to show your Activity chart and calibrate your Goal Plan.";
  } else if (hasBody && hasWrite) {
    purposePhrase = "to track your body trends and keep manual weigh-ins synced.";
  } else if (hasBody) {
    purposePhrase = "to track your weight and body composition trends.";
  } else {
    purposePhrase = "to keep manual weigh-ins logged in Diana synced.";
  }

  return `Diana can also ${actionPhrase} ${purposePhrase}`;
}

export type ManualWeightSyncDeps = {
  logManualWeight: (input: { weightKg: number }) => WeightEntry;
  logManualBodyFat: (input: { percentage: number; date: DateKey; recordedAt: string }) => BodyFatEntry;
  isNativeHealthSyncSupported: () => boolean;
  isHealthConnectEnabled: () => boolean;
  hasWritePermission: () => Promise<boolean>;
  writeWeightRecord: (weightKg: number, recordedAt: string) => Promise<RawHealthConnectWeightRecord | null>;
  mergeWeightEntries: (entries: readonly WeightEntry[]) => void;
  recordError: (error: unknown) => void;
};

export async function executeManualWeightAndSync(
  weightKg: number,
  options: { bodyFatPct?: number | null } | undefined,
  deps: ManualWeightSyncDeps,
): Promise<{ entry: WeightEntry; bodyFatEntry: BodyFatEntry | null; syncedToHealthConnect: boolean }> {
  const entry = deps.logManualWeight({ weightKg });
  const bodyFatEntry =
    options?.bodyFatPct != null
      ? deps.logManualBodyFat({
          percentage: options.bodyFatPct,
          date: entry.date,
          recordedAt: entry.recordedAt,
        })
      : null;

  if (!deps.isNativeHealthSyncSupported()) {
    return { entry, bodyFatEntry, syncedToHealthConnect: false };
  }

  try {
    if (!deps.isHealthConnectEnabled()) {
      return { entry, bodyFatEntry, syncedToHealthConnect: false };
    }
    if (!(await deps.hasWritePermission())) {
      return { entry, bodyFatEntry, syncedToHealthConnect: false };
    }
    const written = await deps.writeWeightRecord(entry.weightKg, entry.recordedAt);
    if (written) {
      const mapped = mapHealthConnectRecords([written]);
      if (mapped.length > 0) {
        // Reconcile the newly written HC record so future HC edits/deletes stay in sync.
        deps.mergeWeightEntries(mapped);
        return { entry: mapped[0]!, bodyFatEntry, syncedToHealthConnect: true };
      }
    }
    return { entry, bodyFatEntry, syncedToHealthConnect: written !== null };
  } catch (error) {
    deps.recordError(error);
    return { entry, bodyFatEntry, syncedToHealthConnect: false };
  }
}
