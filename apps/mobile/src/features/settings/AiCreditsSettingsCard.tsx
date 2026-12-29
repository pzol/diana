import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, View } from "react-native";
import { router } from "expo-router";
import { AI_DEFAULT_INITIAL_FREE_CREDITS, toDateKey } from "@diana/contracts";
import {
  AiFoodClientError,
  fetchAndCacheAiCredits,
  getCachedAiCredits,
  hydrateCachedAiCredits,
  subscribeAiCreditsCache,
} from "@/lib/aiFoodClient";
import { useAuthSession } from "@/lib/auth/authStore";
import { checkIsOnlineNow, getIsOnline, subscribeReconnect, useNetworkState } from "@/lib/networkState";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import { Badge, Button, Card, Heading, Icon, Text, radius, space, themedStyles, useColors } from "@/ui";
import { buildDailyUsageSummary } from "./aiCreditsFormatters";

const useSt = themedStyles((c) => ({
  stack: {
    gap: space.lg,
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
  balanceValueRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: space.sm,
  },
  statRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  statTile: {
    flex: 1,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: 2,
  },
  usageList: {
    gap: space.sm,
  },
  usageRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  usageDayLabel: {
    width: 84,
  },
  usageTrack: {
    flex: 1,
    height: 10,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    overflow: "hidden",
  },
  usageFill: {
    height: "100%",
    borderRadius: radius.pill,
    backgroundColor: c.primary,
  },
  usageCount: {
    width: 28,
  },
  loadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.sm,
  },
  errorCard: {
    borderColor: c.danger,
    backgroundColor: c.dangerBg,
    gap: space.sm,
  },
  offlineCard: {
    borderColor: c.warning,
    backgroundColor: c.warningBg,
  },
  offlineRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
  },
  offlineText: {
    flex: 1,
  },
  signedOutHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  buyCard: {
    gap: space.sm,
  },
}));

function BuyCreditsPlaceholderCard() {
  const st = useSt();
  return (
    <Card style={st.buyCard}>
      <Button title="Buy Credits" icon="sparkle" variant="primary" fullWidth disabled onPress={() => {}} />
      <Text variant="small" color="textMuted" align="center">
        Coming soon — credit packs will be available here.
      </Text>
    </Card>
  );
}

export function AiCreditsSettingsCard({
  refreshNonce = 0,
  onRefreshingChange,
}: {
  refreshNonce?: number;
  onRefreshingChange?: (refreshing: boolean) => void;
}) {
  const st = useSt();
  const c = useColors();
  const auth = useAuthSession();
  const { isOnline } = useNetworkState();
  const ownerId = auth.user?.ownerId ?? null;
  const sessionToken = auth.sessionToken;

  const cachedCredits = useSyncExternalStore(
    subscribeAiCreditsCache,
    () => (ownerId ? getCachedAiCredits(ownerId) : null),
    () => (ownerId ? getCachedAiCredits(ownerId) : null),
  );

  const [hydratedOwnerId, setHydratedOwnerId] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [onlineEpoch, setOnlineEpoch] = useState(0);

  useEffect(() => {
    return subscribeReconnect(() => {
      setOnlineEpoch((n) => n + 1);
    });
  }, []);

  useEffect(() => {
    if (!ownerId) return;
    let cancelled = false;
    void hydrateCachedAiCredits(ownerId).finally(() => {
      if (!cancelled) {
        setHydratedOwnerId(ownerId);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ownerId]);

  const requestKey =
    ownerId && sessionToken && isOnline
      ? `${ownerId}:${sessionToken}:${refreshNonce}:${retryNonce}:${onlineEpoch}`
      : null;
  const [fetchResult, setFetchResult] = useState<{
    forKey: string;
    errorMessage: string | null;
  } | null>(null);

  const loading = Boolean(requestKey) && fetchResult?.forKey !== requestKey;
  const errorMessage = isOnline && requestKey && fetchResult?.forKey === requestKey ? fetchResult.errorMessage : null;
  const hydrating = Boolean(ownerId) && !cachedCredits && hydratedOwnerId !== ownerId;

  useEffect(() => {
    onRefreshingChange?.(loading);
    return () => onRefreshingChange?.(false);
  }, [loading, onRefreshingChange]);

  useEffect(() => {
    if (!ownerId || !sessionToken || !requestKey || !isOnline) {
      return;
    }

    let cancelled = false;
    const isManualRefresh = refreshNonce > 0 || retryNonce > 0;

    void (async () => {
      const onlineNow = isManualRefresh ? await checkIsOnlineNow() : getIsOnline();
      if (cancelled) return;
      if (!onlineNow) {
        setFetchResult({ forKey: requestKey, errorMessage: null });
        return;
      }

      try {
        await fetchAndCacheAiCredits({
          ownerId,
          sessionToken,
          baseUrl: getSyncApiUrl(),
          force: true,
        });
        if (cancelled) return;
        setFetchResult({ forKey: requestKey, errorMessage: null });
      } catch (err: unknown) {
        if (cancelled) return;
        if (!getIsOnline()) {
          setFetchResult({ forKey: requestKey, errorMessage: null });
          return;
        }
        const message =
          err instanceof AiFoodClientError
            ? err.message
            : "Could not load AI credits right now. Check your connection and try again.";
        setFetchResult({ forKey: requestKey, errorMessage: message });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ownerId, sessionToken, requestKey, isOnline, refreshNonce, retryNonce]);

  const snapshot = cachedCredits?.snapshot ?? null;
  const dailyUsageLast7d = snapshot?.dailyUsageLast7d;
  const todayKey = toDateKey(new Date());
  const usageSummary = useMemo(
    () => (dailyUsageLast7d ? buildDailyUsageSummary(dailyUsageLast7d, todayKey) : null),
    [dailyUsageLast7d, todayKey],
  );

  if (auth.loading) {
    return (
      <View style={st.stack}>
        <Card style={st.card}>
          <View style={st.loadingRow}>
            <ActivityIndicator size="small" color={c.primary} />
            <Text variant="body" color="textMuted">
              Checking account status…
            </Text>
          </View>
        </Card>
      </View>
    );
  }

  if (!ownerId || !sessionToken) {
    return (
      <View style={st.stack}>
        <Card style={st.card}>
          <View style={st.rowBetween}>
            <View style={st.signedOutHeader}>
              <View style={st.iconBox}>
                <Icon name="sparkle" size={20} color="primary" />
              </View>
              <Heading level={3}>AI Food Credits</Heading>
            </View>
            <Badge label={`${AI_DEFAULT_INITIAL_FREE_CREDITS} Free Credits`} tone="primary" />
          </View>
          <Text variant="body" color="textBody">
            Every Diana account includes {AI_DEFAULT_INITIAL_FREE_CREDITS} free starter AI credits to estimate calories
            and macros from meal photos (1 credit per snap). Sign in to view your balance and 7-day usage.
          </Text>
          <Button
            title="Go to Account & Server Sync"
            icon="cloud"
            variant="primary"
            fullWidth
            onPress={() => router.push("/settings/sync")}
          />
        </Card>

        <BuyCreditsPlaceholderCard />
      </View>
    );
  }

  const grantLabel =
    snapshot && snapshot.totalGranted === snapshot.initialFreeGrant ? "Starter Grant" : "Total Granted";

  return (
    <View style={st.stack}>
      {errorMessage ? (
        <Card style={st.errorCard}>
          <Text variant="smallStrong" color="danger">
            {errorMessage}
          </Text>
          <View style={{ alignSelf: "flex-start" }}>
            <Button
              title="Retry"
              icon="refresh"
              variant="outline"
              size="sm"
              onPress={() => setRetryNonce((n) => n + 1)}
            />
          </View>
        </Card>
      ) : null}

      {!cachedCredits && (loading || hydrating) ? (
        <Card style={st.card}>
          <View style={st.loadingRow}>
            <ActivityIndicator size="small" color={c.primary} />
            <Text variant="body" color="textMuted">
              Loading AI credit balance…
            </Text>
          </View>
        </Card>
      ) : null}

      {cachedCredits ? (
        <>
          <Card style={st.card}>
            <View style={st.rowBetween}>
              <Text variant="caption" color="textMuted">
                AVAILABLE BALANCE
              </Text>
              <Badge label="1 credit / snap" tone="primary" />
            </View>

            <View style={st.balanceValueRow}>
              <Text variant="display" tabular>
                {cachedCredits.balance}
              </Text>
              <Text variant="h3" color="textMuted">
                {cachedCredits.balance === 1 ? "credit" : "credits"}
              </Text>
            </View>

            {snapshot ? (
              <View style={st.statRow}>
                <View style={st.statTile}>
                  <Text variant="caption" color="textMuted">
                    Total Used
                  </Text>
                  <Text variant="metricSmall" tabular>
                    {snapshot.totalSpent}
                  </Text>
                </View>
                <View style={st.statTile}>
                  <Text variant="caption" color="textMuted">
                    {grantLabel}
                  </Text>
                  <Text variant="metricSmall" tabular>
                    {snapshot.totalGranted}
                  </Text>
                </View>
              </View>
            ) : null}
          </Card>

          <Card style={st.card}>
            <View style={st.rowBetween}>
              <Heading level={3}>Last 7 Days Usage</Heading>
              {usageSummary ? (
                <Text variant="smallStrong" color="textMuted" tabular>
                  {usageSummary.totalUsedLast7d} {usageSummary.totalUsedLast7d === 1 ? "credit" : "credits"} used
                </Text>
              ) : null}
            </View>

            {usageSummary ? (
              <View style={st.usageList}>
                {usageSummary.rows.map((row) => (
                  <View key={row.date} style={st.usageRow}>
                    <Text
                      variant={row.isToday ? "smallStrong" : "small"}
                      color={row.isToday ? "primary" : "textMuted"}
                      numberOfLines={1}
                      style={st.usageDayLabel}
                    >
                      {row.label}
                    </Text>
                    <View style={st.usageTrack}>
                      {row.barWidthPct > 0 ? <View style={[st.usageFill, { width: `${row.barWidthPct}%` }]} /> : null}
                    </View>
                    <Text
                      variant={row.creditsUsed > 0 ? "smallStrong" : "small"}
                      color={row.creditsUsed > 0 ? "text" : "textSubtle"}
                      align="right"
                      tabular
                      style={st.usageCount}
                    >
                      {row.creditsUsed}
                    </Text>
                  </View>
                ))}
              </View>
            ) : loading ? (
              <View style={st.loadingRow}>
                <ActivityIndicator size="small" color={c.primary} />
                <Text variant="small" color="textMuted">
                  Refreshing 7-day usage…
                </Text>
              </View>
            ) : (
              <Text variant="small" color="textMuted">
                Daily usage breakdown is currently unavailable.
              </Text>
            )}
          </Card>
        </>
      ) : null}

      {!isOnline && !hydrating ? (
        <Card style={st.offlineCard}>
          <View style={st.offlineRow}>
            <Icon name="wifiOff" size={18} color="warning" />
            <Text variant="small" color="warning" style={st.offlineText}>
              {cachedCredits
                ? "You're offline — showing cached credits. We'll check again when you're back online."
                : "You're offline — we'll load your AI credits automatically when you're back online."}
            </Text>
          </View>
        </Card>
      ) : null}

      <BuyCreditsPlaceholderCard />
    </View>
  );
}
