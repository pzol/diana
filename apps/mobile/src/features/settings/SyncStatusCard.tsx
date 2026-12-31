import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, View } from "react-native";
import type { AuthUser } from "@diana/contracts";
import { track } from "@/features/analytics";
import {
  AppleSignInButton,
  AuthSignInButtons,
  GoogleSignInButton,
  hasConfiguredGoogleClientId,
  useAppleSignInAvailable,
} from "@/features/shared/AuthSignInButtons";
import { getAuthDisplayLabel, getGoogleAuthClientIds, signOutAccount, useAuthSession } from "@/lib/auth/authStore";
import { checkIsOnlineNow, useNetworkState } from "@/lib/networkState";
import {
  enqueueFullBackfill,
  hasConfiguredSyncToken,
  pullAllFromServer,
  pullSyncIfNewer,
  triggerSyncNow,
  useSyncStatus,
} from "@/lib/sync/syncClient";
import { formatSyncLastSyncedSummary, isAuthExpiredStatus, resolveSyncDisplayState } from "@/lib/sync/syncStatusCore";
import { applyPulledSyncRecords, getFoodLogStateSnapshot } from "@/store/foodLogStore";
import { Badge, Button, Card, Icon, Tappable, Text, themedStyles, radius, space } from "@/ui";
import { DeleteAccountSheet } from "./DeleteAccountSheet";

const useSt = themedStyles((c) => ({
  stack: {
    gap: space.md,
  },
  bannerCard: {
    gap: space.sm,
  },
  bannerWarning: {
    backgroundColor: c.warningBg,
    borderColor: c.warning,
  },
  bannerDanger: {
    backgroundColor: c.dangerBg,
    borderColor: c.danger,
  },
  bannerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  card: {
    gap: space.md,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  accountIdentity: {
    flex: 1,
    gap: 2,
  },
  syncSummary: {
    flex: 1,
    gap: 2,
  },
  secondaryActionRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  accordionCard: {
    padding: 0,
    overflow: "hidden",
  },
  accordionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  accordionBody: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.sm,
    backgroundColor: c.surfaceMuted,
  },
  detailRow: {
    gap: 2,
  },
  dangerCard: {
    gap: space.sm,
    borderColor: c.danger,
  },
  successBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.successBg,
    borderWidth: 1,
    borderColor: c.success,
  },
  errorBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.dangerBg,
    borderWidth: 1,
    borderColor: c.danger,
  },
}));

export function SyncStatusCard() {
  const st = useSt();
  const status = useSyncStatus();
  const auth = useAuthSession();
  const { isOnline } = useNetworkState();
  const clientIds = getGoogleAuthClientIds();
  const canSignInWithGoogle = hasConfiguredGoogleClientId(clientIds);
  const appleSignInAvailable = useAppleSignInAvailable();

  const [busyAction, setBusyAction] = useState<"sync" | "restore" | "backfill" | "signout" | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [deleteSheetOpen, setDeleteSheetOpen] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const hasSessionToken = Boolean(auth.sessionToken?.trim()) || hasConfiguredSyncToken();
  const accountLabel = auth.user ? getAuthDisplayLabel(auth.user) : null;

  const syncDisplay = useMemo(
    () =>
      resolveSyncDisplayState({
        authLoading: auth.loading,
        hasSessionToken,
        accountLabel,
        isOnline,
        syncStatus: status,
        busyAction,
      }),
    [auth.loading, hasSessionToken, accountLabel, isOnline, status, busyAction],
  );

  const handleSyncNow = async () => {
    if (!hasSessionToken || busyAction !== null || status.flushing || status.pulling) return;
    setBusyAction("sync");
    try {
      const onlineNow = await checkIsOnlineNow();
      if (!onlineNow) return;
      await Promise.resolve(triggerSyncNow());
      await Promise.resolve(pullSyncIfNewer(applyPulledSyncRecords, { force: true }));
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleRestoreFromServer = async () => {
    if (!hasSessionToken || busyAction !== null || status.flushing || status.pulling) return;
    setBusyAction("restore");
    try {
      const onlineNow = await checkIsOnlineNow();
      if (!onlineNow) return;
      await Promise.resolve(pullAllFromServer(applyPulledSyncRecords));
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleFullBackfill = async () => {
    if (!hasSessionToken || busyAction !== null || status.flushing || status.pulling) return;
    setBusyAction("backfill");
    try {
      const onlineNow = await checkIsOnlineNow();
      if (!onlineNow) return;
      await Promise.resolve(enqueueFullBackfill(getFoodLogStateSnapshot()));
      await Promise.resolve(triggerSyncNow());
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleSignOut = async () => {
    if (busyAction !== null) return;
    setBusyAction("signout");
    setAuthError(null);
    setAuthNotice(null);
    try {
      await signOutAccount();
      track("auth_sign_out", {});
    } catch (err) {
      if (mountedRef.current) {
        setAuthError(err instanceof Error ? err.message : "Failed to sign out.");
      }
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleAuthSuccess = (user: AuthUser, linkedProvider?: "apple" | "google") => {
    setAuthError(null);
    if (linkedProvider) {
      const providerLabel = linkedProvider === "apple" ? "Apple" : "Google";
      setAuthNotice(`Linked ${providerLabel} account (${getAuthDisplayLabel(user)})`);
      return;
    }
    setAuthNotice(`Signed in as ${getAuthDisplayLabel(user)}`);
  };

  const handleAuthError = (message: string) => {
    setAuthNotice(null);
    setAuthError(message || null);
  };

  const handleAccountDeleted = () => {
    setDeleteSheetOpen(false);
    setAuthError(null);
    setAuthNotice("Your account and all synced data have been permanently deleted.");
  };

  const isBusy = busyAction !== null || status.flushing || status.pulling;
  const syncActionsDisabled = !hasSessionToken || isBusy || !isOnline;

  const providerLine = auth.user
    ? `${auth.user.provider === "apple" ? "Apple" : "Google"} · ${auth.user.email ?? getAuthDisplayLabel(auth.user)}`
    : null;

  const lastSyncedSummary = formatSyncLastSyncedSummary(
    status.lastSyncAt,
    status.queueSize,
    undefined,
    status.lastServerSeq,
  );
  const showExpiredReauth = hasSessionToken && isAuthExpiredStatus(status.lastStatus);

  return (
    <View style={st.stack}>
      {syncDisplay.banner ? (
        <Card
          style={[
            st.bannerCard,
            syncDisplay.banner.tone === "warning" ? st.bannerWarning : null,
            syncDisplay.banner.tone === "danger" ? st.bannerDanger : null,
          ]}
        >
          <View style={st.bannerHeader}>
            <Text
              variant="smallStrong"
              color={
                syncDisplay.banner.tone === "warning"
                  ? "warning"
                  : syncDisplay.banner.tone === "danger"
                    ? "danger"
                    : "text"
              }
              style={{ flex: 1 }}
            >
              {syncDisplay.banner.title}
            </Text>
            <Badge label={syncDisplay.statusBadge.label} tone={syncDisplay.statusBadge.tone} />
          </View>
          {syncDisplay.banner.detail ? (
            <Text
              variant="caption"
              color={
                syncDisplay.banner.tone === "warning"
                  ? "warning"
                  : syncDisplay.banner.tone === "danger"
                    ? "danger"
                    : "textMuted"
              }
            >
              {syncDisplay.banner.detail}
            </Text>
          ) : null}
          {showExpiredReauth ? (
            <AuthSignInButtons
              size="sm"
              restrictProvider={auth.user?.provider}
              disabled={busyAction !== null || !isOnline}
              onSuccess={handleAuthSuccess}
              onError={handleAuthError}
            />
          ) : null}
          {syncDisplay.kind === "error" ? (
            <Button
              title="Retry Sync"
              icon="refresh"
              variant="secondary"
              size="sm"
              fullWidth
              loading={busyAction === "sync"}
              disabled={syncActionsDisabled}
              onPress={() => void handleSyncNow()}
            />
          ) : null}
        </Card>
      ) : null}

      <Card style={st.card}>
        <Text variant="caption" color="textMuted">
          ACCOUNT
        </Text>

        {auth.user ? (
          <>
            <View style={st.rowBetween}>
              <View style={st.accountIdentity}>
                <Text variant="bodyStrong" numberOfLines={1}>
                  {auth.user.name || getAuthDisplayLabel(auth.user)}
                </Text>
                {providerLine ? (
                  <Text variant="small" color="textMuted" numberOfLines={1}>
                    {providerLine}
                  </Text>
                ) : null}
              </View>
              <Button
                title="Sign out"
                variant="outline"
                size="sm"
                loading={busyAction === "signout"}
                disabled={busyAction !== null}
                onPress={() => void handleSignOut()}
              />
            </View>

            {auth.user.provider === "google" && Platform.OS === "ios" && appleSignInAvailable ? (
              <AppleSignInButton
                mode="link"
                disabled={busyAction !== null || !isOnline}
                onSuccess={(user) => handleAuthSuccess(user, "apple")}
                onError={handleAuthError}
              />
            ) : null}
            {auth.user.provider === "apple" && canSignInWithGoogle ? (
              <GoogleSignInButton
                clientIds={clientIds}
                mode="link"
                title="Link Google account"
                variant="secondary"
                size="sm"
                disabled={busyAction !== null || !isOnline}
                onSuccess={(user) => handleAuthSuccess(user, "google")}
                onError={handleAuthError}
              />
            ) : null}
          </>
        ) : (
          <>
            <Text variant="small" color="textMuted">
              {appleSignInAvailable
                ? "Sign in with Apple or Google to back up your logs and sync across devices."
                : "Sign in with Google to back up your logs and sync across devices."}
            </Text>
            <AuthSignInButtons
              size="sm"
              disabled={auth.loading || busyAction !== null || !isOnline}
              onSuccess={handleAuthSuccess}
              onError={handleAuthError}
            />
          </>
        )}

        {authNotice ? (
          <View style={st.successBox}>
            <Text variant="caption" color="success">
              {authNotice}
            </Text>
          </View>
        ) : null}

        {authError ? (
          <View style={st.errorBox}>
            <Text variant="caption" color="danger">
              {authError}
            </Text>
          </View>
        ) : null}
      </Card>

      <Card style={st.card}>
        <View style={st.rowBetween}>
          <View style={st.syncSummary}>
            <Text variant="caption" color="textMuted">
              LAST SYNCED
            </Text>
            <Text variant="bodyStrong" tabular numberOfLines={1}>
              {lastSyncedSummary}
            </Text>
          </View>
          <Badge label={syncDisplay.statusBadge.label} tone={syncDisplay.statusBadge.tone} />
        </View>

        <Button
          title="Sync Now"
          icon="refresh"
          fullWidth
          loading={busyAction === "sync" || (status.flushing && busyAction === null)}
          disabled={syncActionsDisabled}
          onPress={() => void handleSyncNow()}
        />

        <View style={st.secondaryActionRow}>
          <Button
            title="Restore"
            icon="download"
            variant="secondary"
            size="sm"
            loading={busyAction === "restore"}
            disabled={syncActionsDisabled}
            style={{ flex: 1 }}
            onPress={() => void handleRestoreFromServer()}
          />
          <Button
            title="Backfill"
            icon="upload"
            variant="outline"
            size="sm"
            loading={busyAction === "backfill"}
            disabled={syncActionsDisabled}
            style={{ flex: 1 }}
            onPress={() => void handleFullBackfill()}
          />
        </View>
      </Card>

      <Card style={st.accordionCard}>
        <Tappable
          label={diagnosticsOpen ? "Collapse technical diagnostics" : "Expand technical diagnostics"}
          onPress={() => setDiagnosticsOpen((open) => !open)}
          style={st.accordionHeader}
        >
          <Text variant="smallStrong" color="textMuted" style={{ flex: 1 }} numberOfLines={1}>
            Technical diagnostics (URL, Owner ID, Seq)
          </Text>
          <Icon name={diagnosticsOpen ? "chevronDown" : "chevronRight"} size={18} color="textSubtle" />
        </Tappable>

        {diagnosticsOpen ? (
          <View style={st.accordionBody}>
            <View style={st.detailRow}>
              <Text variant="caption" color="textMuted">
                SERVER URL
              </Text>
              <Text variant="caption" color="textBody" selectable numberOfLines={2}>
                {status.serverUrl || "Not configured"}
              </Text>
            </View>
            <View style={st.detailRow}>
              <Text variant="caption" color="textMuted">
                OWNER ID
              </Text>
              <Text variant="caption" color="textBody" selectable tabular>
                {status.ownerId || "Initializing…"}
              </Text>
            </View>
            <View style={st.detailRow}>
              <Text variant="caption" color="textMuted">
                DEVICE ID
              </Text>
              <Text variant="caption" color="textBody" selectable tabular>
                {status.deviceId || "Initializing…"}
              </Text>
            </View>
            <View style={st.detailRow}>
              <Text variant="caption" color="textMuted">
                SYNC METADATA
              </Text>
              <Text variant="caption" color="textBody" tabular>
                {status.lastStatus !== null ? `HTTP ${status.lastStatus}` : "No requests yet"} · Seq #
                {status.lastServerSeq} · Queue: {status.queueSize} (Pushed: {status.lastSyncedCount}, Pulled:{" "}
                {status.lastPulledCount})
              </Text>
            </View>
          </View>
        ) : null}
      </Card>

      <Card style={st.dangerCard}>
        <Text variant="caption" color="danger">
          DANGER ZONE
        </Text>
        {auth.user ? (
          <Button
            title="Delete Account & Cloud Data"
            icon="trash"
            variant="danger"
            size="sm"
            fullWidth
            disabled={busyAction !== null || !isOnline}
            onPress={() => {
              setAuthError(null);
              setDeleteSheetOpen(true);
            }}
          />
        ) : (
          <Text variant="caption" color="textMuted">
            Sign in to delete a cloud account, or use Clear All Logs in Import, Export & Data to clear local food log
            entries.
          </Text>
        )}
      </Card>

      <DeleteAccountSheet
        visible={deleteSheetOpen}
        user={auth.user}
        onClose={() => setDeleteSheetOpen(false)}
        onDeleted={handleAccountDeleted}
      />
    </View>
  );
}
