export type HealthConnectionStatus = {
  isSupportedPlatform: boolean;
  moduleAvailable: boolean;
  sdkStatus: "available" | "unavailable" | "update_required";
  permissions: {
    read: boolean;
    write?: boolean;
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
