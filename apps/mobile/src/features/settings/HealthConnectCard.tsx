import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { AppState, Platform, Switch, View, type TextInput } from "react-native";
import { useIsFocused } from "expo-router";
import {
  ACTIVITY_LEVEL_META,
  calibrateActivityLevel,
  formatKcal,
  toDateKey,
  type BodyFatEntry,
  type WeightEntry,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { formatSignedKg } from "@/features/dashboard/formatters";
import { computeBodyFatTrend, parseOptionalManualBodyFatPct } from "@/lib/bodyCompositionSync";
import {
  getAutoSyncControlState,
  getMissingHealthPermissionLabels,
  shouldDisableAutoSyncForStatus,
} from "@/lib/healthConnectState";
import {
  getHealthConnectStatus,
  logManualWeightAndSync,
  openHealthConnectSettings,
  requestAndSyncHealthConnect,
  syncHealthConnectWeights,
  type HealthConnectStatusSnapshot,
} from "@/lib/healthConnectSync";
import { computeWeightTrend, DEFAULT_HEALTH_CONNECT_SYNC_DAYS, parseManualWeightKg } from "@/lib/weightSync";
import { useActivityStore } from "@/store/activityStore";
import { foodLogActions, getFoodLogStateSnapshot } from "@/store/foodLogStore";
import { Badge, Button, Card, Heading, Text, TextField, themedStyles, useColors, radius, space } from "@/ui";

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
    gap: 2,
  },
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  manualRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-end",
    gap: space.sm,
  },
  noticeBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.surfaceMuted,
  },
}));

function formatSyncedAt(iso?: string): string {
  if (!iso) return "Never synced";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "Recently synced";
  return parsed.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function HealthConnectCard({
  weightEntries,
  bodyFatEntries,
  healthConnectEnabled,
  lastSyncedAt,
  hasGoalPlan,
}: {
  weightEntries: readonly WeightEntry[];
  bodyFatEntries: readonly BodyFatEntry[];
  healthConnectEnabled: boolean;
  lastSyncedAt?: string;
  hasGoalPlan: boolean;
}) {
  const st = useSt();
  const c = useColors();
  const isAndroid = Platform.OS === "android";
  const isIos = Platform.OS === "ios";
  const isNativeHealthSupported = isAndroid || isIos;
  const isFocused = useIsFocused();
  const platformLabel = isIos ? "Apple Health" : "Health Connect";

  const [status, setStatus] = useState<HealthConnectStatusSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [manualWeightText, setManualWeightText] = useState("");
  const [manualBodyFatText, setManualBodyFatText] = useState("");

  const mountedRef = useRef(true);
  const statusSeqRef = useRef(0);
  const manualBodyFatInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const trend = useMemo(() => computeWeightTrend(weightEntries), [weightEntries]);
  const bfTrend = useMemo(() => computeBodyFatTrend(bodyFatEntries), [bodyFatEntries]);
  const activity = useActivityStore();
  const todayKey = toDateKey(new Date());
  const activityCalibration = useMemo(
    () => calibrateActivityLevel(activity.entries, todayKey),
    [activity.entries, todayKey],
  );
  const missingPermissionLabels = useMemo(() => getMissingHealthPermissionLabels(status, isIos), [status, isIos]);

  const refreshStatus = useCallback(async () => {
    const seq = ++statusSeqRef.current;
    const snap = await getHealthConnectStatus();
    if (!mountedRef.current || statusSeqRef.current !== seq) return snap;
    setStatus(snap);
    if (shouldDisableAutoSyncForStatus(snap, getFoodLogStateSnapshot().healthConnectEnabled)) {
      foodLogActions.setHealthConnectEnabled(false);
    }
    return snap;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Native status IPC only while Weight & Health Connect is focused: refresh when focus is gained, and on app
  // resume only if still focused, so a hidden (kept-mounted) screen doesn't query on every foreground.
  useEffect(() => {
    if (!isNativeHealthSupported || !isFocused) return;
    void refreshStatus();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") void refreshStatus();
    });
    return () => {
      sub.remove();
    };
  }, [isFocused, isNativeHealthSupported, refreshStatus]);

  const handleConnect = async () => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const { permissions, syncResult } = await requestAndSyncHealthConnect(DEFAULT_HEALTH_CONNECT_SYNC_DAYS);
      await refreshStatus();
      if (!mountedRef.current) return;
      if (!permissions.read) {
        foodLogActions.setHealthConnectEnabled(false);
        setFeedback(`Weight read permission was not granted. You can enable it in ${platformLabel} settings.`);
      } else if (syncResult?.status === "synced") {
        if (syncResult.changedCount > 0) {
          track("weight_log", { source: "health_connect" });
        }
        setFeedback(
          syncResult.readingsCount > 0
            ? `Connected & synced ${syncResult.readingsCount} weight ${
                syncResult.readingsCount === 1 ? "reading" : "readings"
              }${syncResult.changedCount > 0 ? ` (${syncResult.changedCount} updated)` : ""}.`
            : `Connected to ${platformLabel}. No weight readings found in the last ${DEFAULT_HEALTH_CONNECT_SYNC_DAYS} days.`,
        );
      } else if (syncResult?.status === "error") {
        setFeedback(syncResult.message);
      }
    } catch (err) {
      if (mountedRef.current) {
        setFeedback(err instanceof Error ? err.message : `Could not connect to ${platformLabel}.`);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await syncHealthConnectWeights({ days: DEFAULT_HEALTH_CONNECT_SYNC_DAYS });
      await refreshStatus();
      if (!mountedRef.current) return;
      switch (result.status) {
        case "synced":
          if (result.changedCount > 0) {
            track("weight_log", { source: "health_connect" });
          }
          setFeedback(
            result.readingsCount > 0
              ? result.changedCount > 0
                ? `Synced ${result.readingsCount} weight ${
                    result.readingsCount === 1 ? "reading" : "readings"
                  } (${result.changedCount} updated).`
                : `Up to date (${result.readingsCount} ${
                    result.readingsCount === 1 ? "reading" : "readings"
                  } in last ${DEFAULT_HEALTH_CONNECT_SYNC_DAYS} days).`
              : `${platformLabel} checked — no weight readings in the last ${DEFAULT_HEALTH_CONNECT_SYNC_DAYS} days.`,
          );
          break;
        case "no-permission":
          foodLogActions.setHealthConnectEnabled(false);
          setFeedback(`${platformLabel} permissions were revoked. Tap Connect & Grant Permissions to reconnect.`);
          break;
        case "unavailable":
          setFeedback(
            result.sdkStatus === "update_required"
              ? `${platformLabel} needs an update before syncing.`
              : `${platformLabel} is unavailable on this device.`,
          );
          break;
        case "error":
          setFeedback(result.message);
          break;
      }
    } catch (err) {
      if (mountedRef.current) {
        setFeedback(err instanceof Error ? err.message : `Failed to sync ${platformLabel} weights.`);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const autoSyncControl = getAutoSyncControlState({ status, healthConnectEnabled, busy });

  const handleToggleAutoSync = (nextValue: boolean) => {
    if (!autoSyncControl.connected) {
      if (healthConnectEnabled) {
        foodLogActions.setHealthConnectEnabled(false);
      }
      return;
    }
    if (!nextValue) {
      foodLogActions.setHealthConnectEnabled(false);
      return;
    }
    foodLogActions.setHealthConnectEnabled(true);
    void handleSyncNow();
  };

  const handleOpenSettings = () => {
    void openHealthConnectSettings()
      .then((opened) => {
        if (!opened && mountedRef.current) {
          setFeedback(`Could not open ${platformLabel} settings on this device.`);
        }
      })
      .catch(() => {
        if (mountedRef.current) setFeedback(`Could not open ${platformLabel} settings on this device.`);
      });
  };

  const handleLogManual = () => {
    if (busy) return;
    const parsedWeight = parseManualWeightKg(manualWeightText);
    if (!parsedWeight.ok) {
      setFeedback(parsedWeight.error);
      return;
    }
    const parsedBodyFat = parseOptionalManualBodyFatPct(manualBodyFatText);
    if (!parsedBodyFat.ok) {
      setFeedback(parsedBodyFat.error);
      return;
    }
    setBusy(true);
    setFeedback(null);
    void logManualWeightAndSync(parsedWeight.weightKg, { bodyFatPct: parsedBodyFat.bodyFatPct })
      .then(({ entry, bodyFatEntry, syncedToHealthConnect }) => {
        if (!mountedRef.current) return;
        track("weight_log", { source: "manual" });
        setManualWeightText("");
        setManualBodyFatText("");
        if (bodyFatEntry) {
          setFeedback(
            syncedToHealthConnect
              ? `Logged ${entry.weightKg.toFixed(1)} kg & ${bodyFatEntry.percentage.toFixed(1)}% body fat (weight saved to ${platformLabel}).`
              : `Logged ${entry.weightKg.toFixed(1)} kg & ${bodyFatEntry.percentage.toFixed(1)}% body fat.`,
          );
        } else {
          setFeedback(
            syncedToHealthConnect
              ? `Logged ${entry.weightKg.toFixed(1)} kg & saved to ${platformLabel}.`
              : `Logged ${entry.weightKg.toFixed(1)} kg.`,
          );
        }
      })
      .catch((err: unknown) => {
        if (mountedRef.current) {
          setFeedback(err instanceof Error ? err.message : "Could not log weight.");
        }
      })
      .finally(() => {
        if (mountedRef.current) setBusy(false);
      });
  };

  const weightForGoal = trend.latestTrendKg ?? trend.latestScaleKg;
  const clampedGoalWeight = weightForGoal !== null ? Math.max(30, Math.min(300, weightForGoal)) : null;
  const handleSyncWeightToGoal = () => {
    if (clampedGoalWeight === null) return;
    foodLogActions.syncWeightToGoalPlan(clampedGoalWeight);
    setFeedback(
      `Updated Goal Plan current weight to ${clampedGoalWeight.toFixed(1)} kg and recalculated daily calorie & macro targets.`,
    );
  };

  const statusBadge = (() => {
    if (!isNativeHealthSupported) return { label: "Mobile only", tone: "neutral" as const };
    if (!status) return { label: "Checking…", tone: "neutral" as const };
    if (!status.moduleAvailable) return { label: "Native build required", tone: "warning" as const };
    if (status.sdkStatus === "update_required") return { label: "Update required", tone: "warning" as const };
    if (status.sdkStatus === "unavailable") return { label: "Unavailable", tone: "neutral" as const };
    if (status.permissions.read) {
      return healthConnectEnabled
        ? { label: "Connected", tone: "success" as const }
        : { label: "Permitted", tone: "primary" as const };
    }
    return { label: "Not connected", tone: "neutral" as const };
  })();

  return (
    <Card style={st.card}>
      <View style={st.rowBetween}>
        <View style={{ flex: 1 }}>
          <Heading level={3}>{platformLabel} (Body Sync)</Heading>
          <Text variant="small" color="textMuted">
            {isNativeHealthSupported
              ? `Sync body weight, body composition, daily steps, and active calories from smart scales & ${platformLabel}.`
              : "Native health sync is available on iOS & Android. You can still log your weight manually below to track your 7-day trend."}
          </Text>
        </View>
        <Badge label={statusBadge.label} tone={statusBadge.tone} />
      </View>

      {trend.latestScaleKg !== null && trend.latestTrendKg !== null ? (
        <View style={st.statsRow}>
          <View style={st.statTile}>
            <Text variant="caption" color="textMuted">
              LATEST SCALE
            </Text>
            <Text variant="bodyStrong" tabular>
              {trend.latestScaleKg.toFixed(1)} kg
            </Text>
            <Text variant="caption" color="textSubtle">
              {trend.latestEntry?.date ?? ""}
            </Text>
          </View>
          <View style={st.statTile}>
            <Text variant="caption" color="textMuted">
              7D TREND (EMA)
            </Text>
            <Text variant="bodyStrong" color="primary" tabular>
              {trend.latestTrendKg.toFixed(1)} kg
            </Text>
            <Text variant="caption" color="textSubtle" tabular>
              7d: {formatSignedKg(trend.delta7dKg)}
            </Text>
          </View>
        </View>
      ) : null}

      {isNativeHealthSupported ? (
        <>
          {status?.moduleAvailable && status.sdkStatus === "available" ? (
            <>
              <View style={st.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong" color={autoSyncControl.connected ? "text" : "textMuted"}>
                    Auto-sync on app open
                  </Text>
                  <Text variant="small" color="textMuted">
                    {autoSyncControl.connected
                      ? `Last synced: ${formatSyncedAt(lastSyncedAt)}`
                      : `Connect ${platformLabel} first to enable auto-sync`}
                  </Text>
                </View>
                <Switch
                  value={autoSyncControl.value}
                  onValueChange={handleToggleAutoSync}
                  disabled={autoSyncControl.disabled}
                  trackColor={{ false: c.borderStrong, true: c.primary }}
                />
              </View>

              <View style={st.actionRow}>
                {status.permissions.read ? (
                  <Button
                    title="Sync Now"
                    icon="history"
                    size="sm"
                    loading={busy}
                    onPress={() => void handleSyncNow()}
                    style={{ flex: 1 }}
                  />
                ) : (
                  <Button
                    title="Connect & Grant Permissions"
                    icon="check"
                    size="sm"
                    loading={busy}
                    onPress={() => void handleConnect()}
                    style={{ flex: 1 }}
                  />
                )}
                <Button
                  title={isIos ? "Apple Health" : "HC Settings"}
                  icon="settings"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onPress={handleOpenSettings}
                />
              </View>

              {status.permissions.read && activityCalibration ? (
                <View style={st.statsRow}>
                  <View style={st.statTile}>
                    <Text variant="caption" color="textMuted">
                      14D AVG STEPS
                    </Text>
                    <Text variant="bodyStrong" color="primary" tabular>
                      {activityCalibration.steps ? formatKcal(activityCalibration.steps.average) : "—"}
                    </Text>
                    <Text variant="caption" color="textSubtle" tabular>
                      {activityCalibration.steps
                        ? `${ACTIVITY_LEVEL_META[activityCalibration.steps.level].label} · ${activityCalibration.steps.recordedDays}d`
                        : "—"}
                    </Text>
                  </View>
                  <View style={st.statTile}>
                    <Text variant="caption" color="textMuted">
                      14D ACTIVE BURN
                    </Text>
                    <Text variant="bodyStrong" color="fat" tabular>
                      {activityCalibration.activeKcal
                        ? `${formatKcal(activityCalibration.activeKcal.average)} kcal`
                        : "—"}
                    </Text>
                    <Text variant="caption" color="textSubtle" tabular>
                      {activityCalibration.activeKcal
                        ? `${ACTIVITY_LEVEL_META[activityCalibration.activeKcal.level].label} · ${activityCalibration.activeKcal.recordedDays}d`
                        : "—"}
                    </Text>
                  </View>
                </View>
              ) : null}

              {status.permissions.read && missingPermissionLabels.length > 0 ? (
                <View style={{ gap: space.xs }}>
                  {!status.permissions.readSteps || !status.permissions.readActiveCalories ? (
                    <Text variant="caption" color="textMuted">
                      {`${[!status.permissions.readSteps ? "Steps" : null, !status.permissions.readActiveCalories ? "Active Calories" : null].filter(Boolean).join(" & ")} permission not yet granted — add permissions to show your Activity chart and calibrate Goal Plan.`}
                    </Text>
                  ) : null}
                  <Button
                    title={`Add Permissions (${missingPermissionLabels.join(", ")})`}
                    icon="check"
                    variant="secondary"
                    size="sm"
                    loading={busy}
                    onPress={() => void handleConnect()}
                  />
                </View>
              ) : null}
            </>
          ) : status?.moduleAvailable ? (
            <View style={st.actionRow}>
              <Button
                title={
                  status.sdkStatus === "update_required"
                    ? `Install / Update ${platformLabel}`
                    : `Open ${platformLabel} Settings`
                }
                icon="settings"
                variant="secondary"
                size="sm"
                onPress={handleOpenSettings}
                style={{ flex: 1 }}
              />
            </View>
          ) : null}
        </>
      ) : null}

      <View style={st.manualRow}>
        <TextField
          label="Manual Weight"
          value={manualWeightText}
          onChangeText={setManualWeightText}
          keyboardType="decimal-pad"
          placeholder={trend.latestScaleKg ? trend.latestScaleKg.toFixed(1) : "78.5"}
          suffix="kg"
          style={{ flex: 1.15, minWidth: 112 }}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => manualBodyFatInputRef.current?.focus()}
        />
        <TextField
          label="Body fat (opt.)"
          value={manualBodyFatText}
          onChangeText={setManualBodyFatText}
          keyboardType="decimal-pad"
          placeholder={bfTrend.latestPct !== null ? bfTrend.latestPct.toFixed(1) : "18.0"}
          suffix="%"
          style={{ flex: 1, minWidth: 100 }}
          inputRef={manualBodyFatInputRef}
          returnKeyType="done"
          onSubmitEditing={handleLogManual}
        />
        <Button title="Log" icon="plus" size="sm" disabled={busy} onPress={handleLogManual} />
      </View>

      {hasGoalPlan && clampedGoalWeight !== null ? (
        <Button
          title={`Recalculate Goal Plan (${clampedGoalWeight.toFixed(1)} kg trend)`}
          variant="outline"
          size="sm"
          onPress={handleSyncWeightToGoal}
        />
      ) : null}

      {feedback ? (
        <View style={st.noticeBox}>
          <Text variant="caption" color="textBody">
            {feedback}
          </Text>
        </View>
      ) : null}
    </Card>
  );
}
