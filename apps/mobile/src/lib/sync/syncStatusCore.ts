import type { SyncClientStatus } from "./syncEngine";

export type SyncBadgeTone = "neutral" | "primary" | "success" | "warning" | "danger";

export type SyncDisplayKind =
  "loading" | "signed_out" | "syncing" | "session_expired" | "offline" | "error" | "pending" | "synced";

export type SyncDisplayStateInput = {
  authLoading: boolean;
  hasSessionToken: boolean;
  accountLabel: string | null;
  isOnline: boolean;
  syncStatus: Pick<SyncClientStatus, "flushing" | "pulling" | "lastStatus" | "lastError" | "queueSize" | "lastSyncAt">;
  busyAction?: "sync" | "restore" | "backfill" | "signout" | null;
};

export type SyncDisplayState = {
  kind: SyncDisplayKind;
  /** Subtitle shown on MoreHubScreen's Account & Server Sync row. */
  moreSubtitle: string;
  /** Optional status pill on MoreHubScreen's Account & Server Sync row. */
  moreBadge: { label: string; tone: SyncBadgeTone } | null;
  /** Status pill shown in SyncStatusCard's Sync Status header. */
  statusBadge: { label: string; tone: SyncBadgeTone };
  /** Actionable banner text when user intervention or awareness is needed. */
  banner: {
    tone: "neutral" | "warning" | "danger";
    title: string;
    detail?: string;
    showSignInCta?: boolean;
  } | null;
};

export function isAuthExpiredStatus(lastStatus: number | null): boolean {
  return lastStatus === 401 || lastStatus === 403;
}

export function resolveSyncDisplayState(input: SyncDisplayStateInput): SyncDisplayState {
  const { authLoading, hasSessionToken, accountLabel, isOnline, syncStatus, busyAction = null } = input;
  const { flushing, pulling, lastStatus, lastError, queueSize, lastSyncAt } = syncStatus;

  if (authLoading && !hasSessionToken) {
    return {
      kind: "loading",
      moreSubtitle: "Checking account…",
      moreBadge: null,
      statusBadge: { label: "Checking…", tone: "neutral" },
      banner: null,
    };
  }

  if (!hasSessionToken) {
    return {
      kind: "signed_out",
      moreSubtitle: "Local only · Sign in to back up",
      moreBadge: { label: "Local only", tone: "neutral" },
      statusBadge: { label: "Local only", tone: "neutral" },
      banner: {
        tone: "neutral",
        title: "Local only · Sign in to back up",
        detail:
          queueSize > 0
            ? `${queueSize} local ${queueSize === 1 ? "change" : "changes"} saved on device. Sign in to sync across devices.`
            : "Your food logs are saved on this device. Sign in to back up and sync across devices.",
        showSignInCta: true,
      },
    };
  }

  const isBusySyncing =
    flushing || pulling || busyAction === "sync" || busyAction === "restore" || busyAction === "backfill";
  const isManualSyncing = busyAction === "sync" || busyAction === "restore" || busyAction === "backfill";

  if (isAuthExpiredStatus(lastStatus) && !isManualSyncing) {
    return {
      kind: "session_expired",
      moreSubtitle: "Session expired · Sign in",
      moreBadge: { label: "Session expired", tone: "warning" },
      statusBadge: { label: "Session expired", tone: "warning" },
      banner: {
        tone: "warning",
        title: "Session expired · Sign in",
        detail:
          queueSize > 0
            ? `${queueSize} ${queueSize === 1 ? "change is" : "changes are"} safely queued locally. Sign in again to resume cloud sync.`
            : "Your sign-in session expired. Sign in again to resume cloud backup.",
        showSignInCta: true,
      },
    };
  }

  if (isOnline && isBusySyncing) {
    return {
      kind: "syncing",
      moreSubtitle: accountLabel ? `Syncing… · ${accountLabel}` : "Syncing…",
      moreBadge: null,
      statusBadge: { label: "Syncing…", tone: "primary" },
      banner: null,
    };
  }

  if (!isOnline) {
    return {
      kind: "offline",
      moreSubtitle: queueSize > 0 ? `Offline · ${queueSize} queued` : "Offline",
      moreBadge: { label: "Offline", tone: "warning" },
      statusBadge: { label: "Offline", tone: "warning" },
      banner: {
        tone: "warning",
        title: queueSize > 0 ? `Offline · ${queueSize} queued` : "Offline",
        detail: "Changes are saved locally and will sync automatically when you're back online.",
      },
    };
  }

  if (lastError) {
    return {
      kind: "error",
      moreSubtitle: "Sync error · Retry",
      moreBadge: { label: "Sync error", tone: "danger" },
      statusBadge: { label: "Sync error", tone: "danger" },
      banner: {
        tone: "danger",
        title: "Sync error · Retry",
        detail: lastError,
      },
    };
  }

  if (queueSize > 0) {
    return {
      kind: "pending",
      moreSubtitle: accountLabel ? `${queueSize} pending · ${accountLabel}` : `${queueSize} pending`,
      moreBadge: null,
      statusBadge: { label: `${queueSize} pending`, tone: "warning" },
      banner: null,
    };
  }

  return {
    kind: "synced",
    moreSubtitle: accountLabel ? (lastSyncAt ? `Synced · ${accountLabel}` : `Signed in · ${accountLabel}`) : "Synced",
    moreBadge: null,
    statusBadge: lastSyncAt ? { label: "Up to date", tone: "success" } : { label: "Synced", tone: "neutral" },
    banner: null,
  };
}

export function formatSyncLastSyncedSummary(
  lastSyncAt: string | null,
  queueSize: number,
  now = new Date(),
  lastServerSeq = 0,
): string {
  const pendingPart = `${queueSize} pending`;
  if (!lastSyncAt) {
    return lastServerSeq > 0 ? `Synced earlier · ${pendingPart}` : `Not synced yet · ${pendingPart}`;
  }
  const parsed = new Date(lastSyncAt);
  if (Number.isNaN(parsed.getTime())) {
    return `${lastSyncAt} · ${pendingPart}`;
  }
  const isSameDay =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();

  const timeStr = parsed.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  if (isSameDay) {
    return `Today, ${timeStr} · ${pendingPart}`;
  }

  const dateStr = parsed.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
  return `${dateStr}, ${timeStr} · ${pendingPart}`;
}
