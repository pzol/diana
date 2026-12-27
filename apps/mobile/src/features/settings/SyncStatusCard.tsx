import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import * as Google from "expo-auth-session/providers/google";
import * as WebBrowser from "expo-web-browser";
import type { AuthUser } from "@diana/contracts";
import {
  exchangeGoogleIdToken,
  getGoogleAuthClientIds,
  signOutGoogleAccount,
  useAuthSession,
  type GoogleAuthClientIds,
} from "@/lib/auth/authStore";
import {
  enqueueFullBackfill,
  pullAllFromServer,
  pullSyncIfNewer,
  triggerSyncNow,
  useSyncStatus,
} from "@/lib/sync/syncClient";
import { applyPulledSyncRecords, getFoodLogStateSnapshot } from "@/store/foodLogStore";
import { Badge, Button, Card, Heading, Text, themedStyles, radius, space, type BadgeTone } from "@/ui";
import { DeleteAccountSheet } from "./DeleteAccountSheet";

WebBrowser.maybeCompleteAuthSession();

const useSt = themedStyles((c) => ({
  card: {
    gap: space.md,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  accountBox: {
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.sm,
  },
  accountHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    flexWrap: "wrap",
  },
  accountIdentity: {
    gap: 2,
  },
  accountActions: {
    flexDirection: "row",
    gap: space.sm,
  },
  accountDivider: {
    height: 1,
    backgroundColor: c.border,
  },
  statsRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  statTile: {
    flex: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: 2,
  },
  detailsBox: {
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.xs,
  },
  detailRow: {
    gap: 2,
  },
  actionRow: {
    flexDirection: "row",
    gap: space.sm,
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

function formatLastSyncAt(iso: string | null): string {
  if (!iso) return "Never";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function hasConfiguredClientId(clientIds: GoogleAuthClientIds): boolean {
  if (Platform.OS === "ios") return Boolean(clientIds.iosClientId);
  if (Platform.OS === "android") return Boolean(clientIds.androidClientId);
  return Boolean(clientIds.webClientId);
}

function GoogleSignInButton({
  clientIds,
  disabled,
  onSuccess,
  onError,
}: {
  clientIds: GoogleAuthClientIds;
  disabled: boolean;
  onSuccess: (user: AuthUser) => void;
  onError: (message: string) => void;
}) {
  const [exchanging, setExchanging] = useState(false);
  const mountedRef = useRef(true);
  const handledResponseRef = useRef<unknown>(null);

  const [request, response, promptAsync] = Google.useIdTokenAuthRequest({
    webClientId: clientIds.webClientId,
    androidClientId: clientIds.androidClientId,
    iosClientId: clientIds.iosClientId,
    selectAccount: true,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!response || response === handledResponseRef.current) return;
    handledResponseRef.current = response;

    if (response.type === "error") {
      onError(response.error?.message || "Google sign-in failed.");
      return;
    }

    if (response.type !== "success") return;

    const idToken = response.authentication?.idToken ?? response.params?.id_token;
    if (!idToken) {
      onError("Google sign-in did not return an ID token.");
      void Promise.resolve().then(() => {
        if (mountedRef.current) {
          setExchanging(false);
        }
      });
      return;
    }

    void exchangeGoogleIdToken(idToken)
      .then((user) => {
        if (mountedRef.current) {
          onSuccess(user);
        }
      })
      .catch((err: unknown) => {
        if (mountedRef.current) {
          onError(err instanceof Error ? err.message : "Google sign-in failed.");
        }
      })
      .finally(() => {
        if (mountedRef.current) {
          setExchanging(false);
        }
      });
  }, [response, onSuccess, onError]);

  const handlePress = () => {
    onError("");
    setExchanging(true);
    void promptAsync()
      .then((result) => {
        if (mountedRef.current && result.type !== "success") {
          setExchanging(false);
        }
      })
      .catch((err: unknown) => {
        if (mountedRef.current) {
          setExchanging(false);
          onError(err instanceof Error ? err.message : "Unable to start Google sign-in.");
        }
      });
  };

  return (
    <Button
      title="Sign in with Google"
      variant="primary"
      size="sm"
      loading={exchanging}
      disabled={disabled || !request || exchanging}
      onPress={handlePress}
    />
  );
}

export function SyncStatusCard() {
  const st = useSt();
  const status = useSyncStatus();
  const auth = useAuthSession();
  const clientIds = getGoogleAuthClientIds();
  const canSignInWithGoogle = hasConfiguredClientId(clientIds);

  const [busyAction, setBusyAction] = useState<"sync" | "restore" | "backfill" | "signout" | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [deleteSheetOpen, setDeleteSheetOpen] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const badge: { label: string; tone: BadgeTone } = (() => {
    if (
      status.flushing ||
      status.pulling ||
      busyAction === "sync" ||
      busyAction === "restore" ||
      busyAction === "backfill"
    ) {
      return { label: "Syncing…", tone: "primary" };
    }
    if (status.lastError) {
      return { label: "Error", tone: "danger" };
    }
    if (status.queueSize > 0) {
      return { label: `${status.queueSize} pending`, tone: "warning" };
    }
    return { label: "Synced", tone: status.lastSyncAt ? "success" : "neutral" };
  })();

  const handleSyncNow = async () => {
    if (busyAction !== null || status.flushing || status.pulling) return;
    setBusyAction("sync");
    try {
      await Promise.resolve(triggerSyncNow());
      await Promise.resolve(pullSyncIfNewer(applyPulledSyncRecords, { force: true }));
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleRestoreFromServer = async () => {
    if (busyAction !== null || status.flushing || status.pulling) return;
    setBusyAction("restore");
    try {
      await Promise.resolve(pullAllFromServer(applyPulledSyncRecords));
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleFullBackfill = async () => {
    if (busyAction !== null || status.flushing || status.pulling) return;
    setBusyAction("backfill");
    try {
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
      await signOutGoogleAccount();
    } catch (err) {
      if (mountedRef.current) {
        setAuthError(err instanceof Error ? err.message : "Failed to sign out.");
      }
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleAuthSuccess = (user: AuthUser) => {
    setAuthError(null);
    setAuthNotice(`Bound ownerId to ${user.email}`);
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

  return (
    <Card style={st.card}>
      <View style={st.rowBetween}>
        <View style={{ flex: 1 }}>
          <Heading level={3}>Server Sync</Heading>
          <Text variant="small" color="textMuted">
            Backs up food logs, weigh-ins, meals, targets, and preferences to your sync server.
          </Text>
        </View>
        <Badge label={badge.label} tone={badge.tone} />
      </View>

      <View style={st.accountBox}>
        <View style={st.accountHeader}>
          <Text variant="caption" color="textMuted">
            GOOGLE ACCOUNT
          </Text>
          {auth.user ? (
            <Badge label={`Bound · ${auth.user.email}`} tone="success" />
          ) : (
            <Badge label={auth.loading ? "Checking…" : "Not signed in"} tone="neutral" />
          )}
        </View>

        {auth.user ? (
          <>
            <View style={st.accountIdentity}>
              {auth.user.name ? (
                <Text variant="bodyStrong" numberOfLines={1}>
                  {auth.user.name}
                </Text>
              ) : null}
              <Text variant="small" color="textMuted" numberOfLines={1}>
                {auth.user.email}
              </Text>
            </View>
            <View style={st.accountActions}>
              <Button
                title="Sign out"
                variant="outline"
                size="sm"
                loading={busyAction === "signout"}
                disabled={busyAction !== null}
                style={{ flex: 1 }}
                onPress={() => void handleSignOut()}
              />
              <Button
                title="Delete Account"
                icon="trash"
                variant="danger"
                size="sm"
                disabled={busyAction !== null}
                style={{ flex: 1 }}
                onPress={() => {
                  setAuthError(null);
                  setDeleteSheetOpen(true);
                }}
              />
            </View>
          </>
        ) : (
          <>
            <Text variant="small" color="textMuted">
              Sign in with Google to bind this device&apos;s Owner ID and sync the same history across devices.
            </Text>
            {canSignInWithGoogle ? (
              <GoogleSignInButton
                clientIds={clientIds}
                disabled={auth.loading || busyAction !== null}
                onSuccess={handleAuthSuccess}
                onError={handleAuthError}
              />
            ) : (
              <>
                <Button title="Sign in with Google" variant="secondary" size="sm" disabled onPress={() => {}} />
                <Text variant="caption" color="textSubtle">
                  Configure EXPO_PUBLIC_GOOGLE_*_CLIENT_ID to enable Google Sign-In
                </Text>
              </>
            )}
            <View style={st.accountDivider} />
            <Text variant="caption" color="textSubtle">
              Sign in to delete a cloud account, or use Clear All Logs in Data below to clear local food log entries.
            </Text>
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
      </View>

      <View style={st.statsRow}>
        <View style={st.statTile}>
          <Text variant="caption" color="textMuted">
            QUEUE
          </Text>
          <Text variant="bodyStrong" tabular>
            {status.queueSize} {status.queueSize === 1 ? "record" : "records"}
          </Text>
          <Text variant="caption" color="textSubtle" tabular>
            Pushed: {status.lastSyncedCount} · Pulled: {status.lastPulledCount}
          </Text>
        </View>
        <View style={st.statTile}>
          <Text variant="caption" color="textMuted">
            LAST SYNCED
          </Text>
          <Text variant="bodyStrong" tabular numberOfLines={1}>
            {formatLastSyncAt(status.lastSyncAt)}
          </Text>
          <Text variant="caption" color="textSubtle" tabular>
            {status.lastStatus !== null ? `HTTP ${status.lastStatus}` : "Waiting"} · Seq #{status.lastServerSeq}
          </Text>
        </View>
      </View>

      <View style={st.detailsBox}>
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
      </View>

      {status.lastError ? (
        <View style={st.errorBox}>
          <Text variant="caption" color="danger">
            {status.lastError}
          </Text>
        </View>
      ) : null}

      <View style={st.actionRow}>
        <Button
          title="Sync Now"
          icon="refresh"
          size="sm"
          loading={busyAction === "sync" || (status.flushing && busyAction === null)}
          disabled={isBusy}
          style={{ flex: 1 }}
          onPress={() => void handleSyncNow()}
        />
        <Button
          title="Restore"
          icon="download"
          variant="secondary"
          size="sm"
          loading={busyAction === "restore"}
          disabled={isBusy}
          style={{ flex: 1 }}
          onPress={() => void handleRestoreFromServer()}
        />
        <Button
          title="Backfill"
          icon="upload"
          variant="outline"
          size="sm"
          loading={busyAction === "backfill"}
          disabled={isBusy}
          style={{ flex: 1 }}
          onPress={() => void handleFullBackfill()}
        />
      </View>

      <DeleteAccountSheet
        visible={deleteSheetOpen}
        user={auth.user}
        onClose={() => setDeleteSheetOpen(false)}
        onDeleted={handleAccountDeleted}
      />
    </Card>
  );
}
