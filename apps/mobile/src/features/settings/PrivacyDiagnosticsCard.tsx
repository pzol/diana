import { useMemo, useState } from "react";
import { Switch, View } from "react-native";
import { flushAnalytics, useAnalyticsDebugSnapshot } from "@/features/analytics";
import { estimateBase64ByteSize, formatPhotoStorageSize } from "@/features/entry/aiPhotoPrepCore";
import { confirmDestructiveAction } from "@/features/shared/confirmDestructiveAction";
import { flushTelemetry, useTelemetryDebugSnapshot } from "@/features/telemetry";
import { setAnalyticsEnabled, setErrorReportingEnabled, usePrivacyPrefs } from "@/lib/privacyClient";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Badge, Button, Card, Heading, Icon, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";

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
  divider: {
    height: 1,
    backgroundColor: c.border,
  },
  debugToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: space.xs,
  },
  debugBox: {
    borderRadius: radius.md,
    padding: space.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.sm,
  },
  debugRow: {
    gap: 2,
  },
  debugStats: {
    flexDirection: "row",
    gap: space.sm,
  },
  debugTile: {
    flex: 1,
    gap: 2,
  },
}));

function formatFlushStatus(status: number | null, error: string | null, lastFlushAt: string | null): string {
  if (error) return error;
  if (status !== null) {
    const timeLabel = lastFlushAt
      ? new Date(lastFlushAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
      : "";
    return timeLabel ? `HTTP ${status} · ${timeLabel}` : `HTTP ${status}`;
  }
  return "Waiting";
}

function isDiagnosticsFooterVisible(): boolean {
  return typeof __DEV__ !== "undefined" && __DEV__;
}

export function PrivacyDiagnosticsCard() {
  const st = useSt();
  const c = useColors();
  const privacy = usePrivacyPrefs();
  const { state: foodLogState } = useFoodLog();
  const { storeAiFoodPhotos, foodPhotos } = foodLogState;
  const analyticsDebug = useAnalyticsDebugSnapshot();
  const telemetryDebug = useTelemetryDebugSnapshot();

  const [debugExpanded, setDebugExpanded] = useState(false);
  const [flushingNow, setFlushingNow] = useState(false);

  const showDebugFooter = isDiagnosticsFooterVisible();

  const photoCount = foodPhotos.length;
  const totalPhotoBytes = useMemo(
    () => foodPhotos.reduce((sum, photo) => sum + estimateBase64ByteSize(photo.imageBase64), 0),
    [foodPhotos],
  );

  const handleDeleteAllPhotos = () => {
    if (photoCount === 0) return;
    const message = `Delete all ${photoCount} saved AI meal ${photoCount === 1 ? "photo" : "photos"} (${formatPhotoStorageSize(totalPhotoBytes)}) from this device and synced devices? Your logged food entries will stay intact.`;
    confirmDestructiveAction({
      title: "Delete saved AI photos?",
      message,
      confirmLabel: "Delete All",
      onConfirm: () => foodLogActions.deleteAllFoodPhotos(),
    });
  };

  const handleFlushNow = async () => {
    if (flushingNow) return;
    setFlushingNow(true);
    try {
      await Promise.all([flushAnalytics({ drainAll: true }), flushTelemetry()]);
    } finally {
      setFlushingNow(false);
    }
  };

  return (
    <Card style={st.card}>
      <View style={st.rowBetween}>
        <Heading level={3}>Privacy & Diagnostics</Heading>
        <Badge
          label={privacy.analyticsEnabled || privacy.errorReportingEnabled ? "Active" : "Opted Out"}
          tone={privacy.analyticsEnabled || privacy.errorReportingEnabled ? "primary" : "neutral"}
        />
      </View>

      <View style={st.rowBetween}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">Usage Analytics</Text>
          <Text variant="small" color="textMuted">
            Send anonymous feature & screen events to your Diana server. Turning off clears queued events.
          </Text>
        </View>
        <Switch
          accessibilityLabel="Usage Analytics"
          value={privacy.analyticsEnabled}
          disabled={privacy.loading}
          onValueChange={(value) => void setAnalyticsEnabled(value)}
          trackColor={{ false: c.borderStrong, true: c.primary }}
        />
      </View>

      <View style={st.divider} />

      <View style={st.rowBetween}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">Error & Crash Reporting</Text>
          <Text variant="small" color="textMuted">
            Send sanitized crash logs & performance timings to your Diana server. Turning off clears buffered logs.
          </Text>
        </View>
        <Switch
          accessibilityLabel="Error & Crash Reporting"
          value={privacy.errorReportingEnabled}
          disabled={privacy.loading}
          onValueChange={(value) => void setErrorReportingEnabled(value)}
          trackColor={{ false: c.borderStrong, true: c.primary }}
        />
      </View>

      <View style={st.divider} />

      <View style={st.rowBetween}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">Store AI Food Photos</Text>
          <Text variant="small" color="textMuted">
            Save downscaled meal photos with AI-logged entries and sync them across your devices.
          </Text>
        </View>
        <Switch
          accessibilityLabel="Store AI Food Photos"
          value={storeAiFoodPhotos}
          onValueChange={(value) => foodLogActions.setStoreAiFoodPhotos(value)}
          trackColor={{ false: c.borderStrong, true: c.primary }}
        />
      </View>

      <View style={st.divider} />

      <View style={st.rowBetween}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">Saved AI Photos</Text>
          <Text variant="small" color="textMuted" tabular>
            {photoCount > 0
              ? `${photoCount} ${photoCount === 1 ? "photo" : "photos"} · ${formatPhotoStorageSize(totalPhotoBytes)} synced`
              : "No photos stored"}
          </Text>
        </View>
        <Button
          title="Delete All"
          icon="trash"
          variant="outline"
          size="sm"
          disabled={photoCount === 0}
          onPress={handleDeleteAllPhotos}
        />
      </View>

      {showDebugFooter ? (
        <>
          <View style={st.divider} />
          <Tappable
            label={debugExpanded ? "Hide diagnostics details" : "Show diagnostics details"}
            onPress={() => setDebugExpanded((prev) => !prev)}
            style={st.debugToggle}
          >
            <Text variant="caption" color="textMuted">
              DIAGNOSTICS (DEV)
            </Text>
            <Icon name={debugExpanded ? "chevronDown" : "chevronRight"} size={16} color="textMuted" />
          </Tappable>

          {debugExpanded ? (
            <View style={st.debugBox}>
              <View style={st.debugRow}>
                <Text variant="caption" color="textMuted">
                  INSTALL ID
                </Text>
                <Text variant="caption" color="textBody" selectable tabular>
                  {analyticsDebug.installId}
                </Text>
              </View>

              <View style={st.debugStats}>
                <View style={st.debugTile}>
                  <Text variant="caption" color="textMuted">
                    QUEUED EVENTS
                  </Text>
                  <Text variant="bodyStrong" tabular>
                    {analyticsDebug.queueCount}
                  </Text>
                </View>
                <View style={st.debugTile}>
                  <Text variant="caption" color="textMuted">
                    SPANS / LOGS
                  </Text>
                  <Text variant="bodyStrong" tabular>
                    {telemetryDebug.bufferedSpans} / {telemetryDebug.bufferedLogs}
                  </Text>
                </View>
              </View>

              <View style={st.debugRow}>
                <Text variant="caption" color="textMuted">
                  LAST SEND STATUS
                </Text>
                <Text variant="caption" color="textBody" tabular>
                  Analytics:{" "}
                  {formatFlushStatus(
                    analyticsDebug.lastFlushStatus,
                    analyticsDebug.lastError,
                    analyticsDebug.lastFlushAt,
                  )}
                </Text>
                <Text variant="caption" color="textBody" tabular>
                  Diagnostics:{" "}
                  {formatFlushStatus(
                    telemetryDebug.lastFlushStatus,
                    telemetryDebug.lastError,
                    telemetryDebug.lastFlushAt,
                  )}
                </Text>
              </View>

              <Button
                title="Flush Now"
                icon="refresh"
                variant="secondary"
                size="sm"
                loading={flushingNow || analyticsDebug.flushing || telemetryDebug.flushing}
                disabled={flushingNow || (!privacy.analyticsEnabled && !privacy.errorReportingEnabled)}
                onPress={() => void handleFlushNow()}
              />
            </View>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}
