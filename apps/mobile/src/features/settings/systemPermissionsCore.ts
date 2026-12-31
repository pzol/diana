export type SystemPermissionId =
  "camera" | "photos" | "microphone" | "location" | "notifications" | "exact_alarms" | "health";

export type SystemPermissionStatus = "granted" | "missing" | "denied" | "partial" | "unavailable";

export type SystemPermissionAction = { kind: "request"; label: string } | { kind: "settings"; label: string } | null;

export type SystemPermissionItem = {
  id: SystemPermissionId;
  title: string;
  description: string;
  status: SystemPermissionStatus;
  detail?: string;
  canAskAgain: boolean;
  action: SystemPermissionAction;
};

export type SystemPermissionsSummary = {
  grantedCount: number;
  missingCount: number;
  totalApplicable: number;
  badgeLabel: string;
  badgeTone: "success" | "warning" | "neutral";
};

export function mapExpoPermissionStatus(
  status: string | undefined,
  granted: boolean | undefined,
  canAskAgain: boolean | undefined,
  accessPrivileges?: string,
): { status: SystemPermissionStatus; canAskAgain: boolean } {
  if (accessPrivileges === "limited") {
    return { status: "partial", canAskAgain: false };
  }

  if (granted === true || status === "granted") {
    return { status: "granted", canAskAgain: canAskAgain ?? true };
  }

  if (status === "limited") {
    return { status: "partial", canAskAgain: canAskAgain ?? false };
  }

  if (status === "undetermined") {
    return { status: "missing", canAskAgain: canAskAgain ?? true };
  }

  if (status === "denied") {
    return { status: "denied", canAskAgain: canAskAgain === true };
  }

  if (canAskAgain === true) {
    return { status: "missing", canAskAgain: true };
  }

  return { status: "denied", canAskAgain: false };
}

export function resolvePermissionAction(
  status: SystemPermissionStatus,
  canAskAgain: boolean,
  canOpenSettings = true,
): SystemPermissionAction {
  switch (status) {
    case "granted":
    case "unavailable":
      return null;
    case "missing":
      if (canAskAgain) return { kind: "request", label: "Allow" };
      return canOpenSettings ? { kind: "settings", label: "Open Settings" } : null;
    case "partial":
    case "denied":
      if (canAskAgain) return { kind: "request", label: "Re-request" };
      return canOpenSettings ? { kind: "settings", label: "Open Settings" } : null;
  }
}

export function summarizeSystemPermissions(items: readonly SystemPermissionItem[]): SystemPermissionsSummary {
  const applicable = items.filter((item) => item.status !== "unavailable");
  const totalApplicable = applicable.length;

  if (totalApplicable === 0) {
    return {
      grantedCount: 0,
      missingCount: 0,
      totalApplicable: 0,
      badgeLabel: "Unavailable",
      badgeTone: "neutral",
    };
  }

  const grantedCount = applicable.filter((item) => item.status === "granted").length;
  const missingCount = totalApplicable - grantedCount;

  if (missingCount === 0) {
    return {
      grantedCount,
      missingCount: 0,
      totalApplicable,
      badgeLabel: "All Granted",
      badgeTone: "success",
    };
  }

  return {
    grantedCount,
    missingCount,
    totalApplicable,
    badgeLabel: `${missingCount} Missing`,
    badgeTone: "warning",
  };
}
