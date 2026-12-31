import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import type { BodyFatEntry, LeanBodyMassEntry } from "@diana/contracts";
import { computeBodyFatTrend, computeLeanBodyMassTrend, roundBodyFatPct } from "@/lib/bodyCompositionSync";
import { Button, Sheet, Text, themedStyles, useColors, radius, space } from "@/ui";
import { formatShortDate, formatSignedKg, formatSignedPct } from "./formatters";
import { TrendHistoryCard, TrendRangeCard } from "./TrendDetailSections";
import {
  buildRecentTrendHistory,
  computeTrendWindowStats,
  filterTrendPointsByRange,
  getSignedDeltaColor,
  type TrendRangeDays,
  type TrendSeriesPoint,
} from "./trendDetails";

const formatPctValue = (pct: number) => `${pct.toFixed(1)}%`;

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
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
  leanCard: {
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.xs,
  },
  leanHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  emptyBox: {
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.sm,
  },
}));

export function BodyFatTrendSheet({
  visible,
  onClose,
  bodyFatEntries,
  leanBodyMassEntries,
  onPressManageHealthConnect,
}: {
  visible: boolean;
  onClose: () => void;
  bodyFatEntries: readonly BodyFatEntry[];
  leanBodyMassEntries: readonly LeanBodyMassEntry[];
  onPressManageHealthConnect: () => void;
}) {
  const st = useSt();
  const c = useColors();
  const [range, setRange] = useState<TrendRangeDays>(30);

  // Hidden on every Dashboard render, so skip the trend work until the sheet is open.
  const bfTrend = useMemo(() => computeBodyFatTrend(visible ? bodyFatEntries : []), [visible, bodyFatEntries]);
  const lbmTrend = useMemo(
    () => computeLeanBodyMassTrend(visible ? leanBodyMassEntries : []),
    [visible, leanBodyMassEntries],
  );
  const allPoints = useMemo<TrendSeriesPoint[]>(
    () =>
      bfTrend.points.map((pt) => ({
        date: pt.date,
        value: pt.bodyFatPct,
        trend: pt.trendPct,
        source: pt.source,
      })),
    [bfTrend.points],
  );
  const chartPoints = useMemo(() => filterTrendPointsByRange(allPoints, range), [allPoints, range]);
  const windowStats = useMemo(() => computeTrendWindowStats(chartPoints, roundBodyFatPct), [chartPoints]);
  const recentHistory = useMemo(
    () => buildRecentTrendHistory(allPoints, chartPoints, roundBodyFatPct, 10),
    [allPoints, chartPoints],
  );

  const safeDelta = bfTrend.delta7dPct !== null && Math.abs(bfTrend.delta7dPct) < 0.05 ? 0 : bfTrend.delta7dPct;
  const deltaText =
    safeDelta === null
      ? "—"
      : safeDelta === 0
        ? "→ 0.0%"
        : `${safeDelta < 0 ? "↓" : "↑"} ${safeDelta > 0 ? "+" : ""}${safeDelta.toFixed(1)}%`;
  const deltaColor = getSignedDeltaColor(bfTrend.delta7dPct);

  const lbmDelta = lbmTrend.delta7dKg !== null && Math.abs(lbmTrend.delta7dKg) < 0.05 ? 0 : lbmTrend.delta7dKg;
  const lbmDeltaText = lbmDelta === null ? "Need ~7d span" : `${formatSignedKg(lbmDelta)} (7d)`;

  const firstPoint = chartPoints[0];
  const lastPoint = chartPoints[chartPoints.length - 1];
  const chartAccessibilityLabel =
    firstPoint && lastPoint && bfTrend.latestTrendPct !== null
      ? `Body fat percentage chart from ${formatShortDate(firstPoint.date)} to ${formatShortDate(
          lastPoint.date,
        )}, latest trend ${bfTrend.latestTrendPct.toFixed(1)} percent`
      : "Body fat percentage chart";

  const handlePressManage = () => {
    onClose();
    onPressManageHealthConnect();
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Body Fat % Over Time"
      subtitle={
        bfTrend.entryCount > 0
          ? `${bfTrend.entryCount} ${bfTrend.entryCount === 1 ? "reading" : "readings"}`
          : "Manual & health-synced body composition"
      }
      variant="bottom"
    >
      <ScrollView contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        {bfTrend.latestPct !== null && bfTrend.latestTrendPct !== null && bfTrend.latestEntry ? (
          <>
            <View style={st.statsRow}>
              <View style={st.statTile}>
                <Text variant="caption" color="textMuted">
                  CURRENT
                </Text>
                <Text variant="bodyStrong" tabular>
                  {formatPctValue(bfTrend.latestPct)}
                </Text>
                <Text variant="caption" color="textSubtle">
                  {formatShortDate(bfTrend.latestEntry.date)}
                </Text>
              </View>

              <View style={st.statTile}>
                <Text variant="caption" color="textMuted">
                  7D TREND
                </Text>
                <Text variant="bodyStrong" color="primary" tabular>
                  {formatPctValue(bfTrend.latestTrendPct)}
                </Text>
                <Text variant="caption" color="textSubtle">
                  EMA smoothed
                </Text>
              </View>

              <View style={st.statTile}>
                <Text variant="caption" color="textMuted">
                  7D DELTA
                </Text>
                <Text variant="bodyStrong" color={deltaColor} tabular>
                  {deltaText}
                </Text>
                <Text variant="caption" color="textSubtle">
                  {bfTrend.delta7dPct === null ? "Need ~7d span" : "vs ~7d ago"}
                </Text>
              </View>
            </View>

            <TrendRangeCard
              range={range}
              onSelectRange={setRange}
              chartPoints={chartPoints}
              windowStats={windowStats}
              lineColor={c.fat}
              padLeft={42}
              clampMinZero
              rangeLabelNoun="body fat"
              emptyChartMessage="Need at least 2 body fat readings on different days to plot a trend line."
              chartAccessibilityLabel={chartAccessibilityLabel}
              formatValue={formatPctValue}
              formatDelta={formatSignedPct}
            />
          </>
        ) : (
          <View style={st.emptyBox}>
            <Text variant="bodyStrong">No body fat % readings yet</Text>
            <Text variant="small" color="textMuted">
              Enter body fat % when logging weight, or grant Body Fat % read permissions in Health Connect / Apple
              Health to sync smart scale readings.
            </Text>
            <Button title="Open Health Connect Sync" variant="secondary" size="sm" onPress={handlePressManage} />
          </View>
        )}

        {lbmTrend.latestKg !== null && lbmTrend.latestTrendKg !== null && lbmTrend.latestEntry ? (
          <View style={st.leanCard}>
            <View style={st.leanHeader}>
              <Text variant="caption" color="textMuted">
                MUSCLE / LEAN BODY MASS
              </Text>
              <Text variant="caption" color="textSubtle">
                {formatShortDate(lbmTrend.latestEntry.date)}
              </Text>
            </View>
            <View style={st.leanHeader}>
              <Text variant="bodyStrong" tabular>
                {lbmTrend.latestKg.toFixed(1)} kg
              </Text>
              <Text
                variant="small"
                color={lbmDelta === null || lbmDelta === 0 ? "textMuted" : lbmDelta > 0 ? "primary" : "warning"}
                tabular
              >
                {lbmDeltaText}
              </Text>
            </View>
          </View>
        ) : null}

        <TrendHistoryCard
          title="RECENT READINGS"
          items={recentHistory}
          formatValue={formatPctValue}
          formatDelta={formatSignedPct}
        />

        {bfTrend.latestPct !== null ? (
          <Button title="Manage Weight & Health Sync" variant="secondary" size="sm" onPress={handlePressManage} />
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
