import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import type { WeightEntry } from "@diana/contracts";
import { computeWeightTrend, roundWeightKg } from "@/lib/weightSync";
import { Button, Sheet, Text, themedStyles, useColors, radius, space } from "@/ui";
import { formatShortDate, formatSignedKg } from "./formatters";
import { TrendHistoryCard, TrendRangeCard } from "./TrendDetailSections";
import {
  buildRecentTrendHistory,
  computeTrendWindowStats,
  filterTrendPointsByRange,
  getSignedDeltaColor,
  type TrendRangeDays,
  type TrendSeriesPoint,
} from "./trendDetails";

const formatKgValue = (kg: number) => `${kg.toFixed(1)} kg`;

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
}));

export function ScaleWeightTrendSheet({
  visible,
  onClose,
  weightEntries,
  onPressManage,
}: {
  visible: boolean;
  onClose: () => void;
  weightEntries: readonly WeightEntry[];
  onPressManage: () => void;
}) {
  const st = useSt();
  const c = useColors();
  const [range, setRange] = useState<TrendRangeDays>(30);

  // Hidden on every Dashboard render, so skip trend/window/history derivations until the sheet is open.
  const trend = useMemo(() => computeWeightTrend(visible ? weightEntries : []), [visible, weightEntries]);
  const allPoints = useMemo<TrendSeriesPoint[]>(
    () =>
      trend.points.map((pt) => ({
        date: pt.date,
        value: pt.scaleWeightKg,
        trend: pt.trendWeightKg,
        source: pt.source,
      })),
    [trend.points],
  );
  const chartPoints = useMemo(() => filterTrendPointsByRange(allPoints, range), [allPoints, range]);
  const windowStats = useMemo(() => computeTrendWindowStats(chartPoints, roundWeightKg), [chartPoints]);
  const recentHistory = useMemo(
    () => buildRecentTrendHistory(allPoints, chartPoints, roundWeightKg, 10),
    [allPoints, chartPoints],
  );

  if (!visible || trend.latestScaleKg === null || trend.latestTrendKg === null || !trend.latestEntry) {
    return null;
  }

  const deltaColor = getSignedDeltaColor(trend.delta7dKg);
  const firstPoint = chartPoints[0];
  const lastPoint = chartPoints[chartPoints.length - 1];
  const chartAccessibilityLabel =
    firstPoint && lastPoint
      ? `Scale weight chart from ${formatShortDate(firstPoint.date)} to ${formatShortDate(
          lastPoint.date,
        )}, latest trend ${trend.latestTrendKg.toFixed(1)} kilograms`
      : "Scale weight chart";

  const handlePressManage = () => {
    onClose();
    onPressManage();
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Scale Weight Over Time"
      subtitle={`${trend.entryCount} ${trend.entryCount === 1 ? "reading" : "readings"} logged`}
      variant="bottom"
    >
      <ScrollView contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        <View style={st.statsRow}>
          <View style={st.statTile}>
            <Text variant="caption" color="textMuted">
              CURRENT
            </Text>
            <Text variant="bodyStrong" tabular>
              {formatKgValue(trend.latestScaleKg)}
            </Text>
            <Text variant="caption" color="textSubtle">
              {formatShortDate(trend.latestEntry.date)}
            </Text>
          </View>

          <View style={st.statTile}>
            <Text variant="caption" color="textMuted">
              7D TREND
            </Text>
            <Text variant="bodyStrong" color="primary" tabular>
              {formatKgValue(trend.latestTrendKg)}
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
              {formatSignedKg(trend.delta7dKg)}
            </Text>
            <Text variant="caption" color="textSubtle">
              {trend.delta7dKg === null ? "Need ~7d span" : "vs ~7d ago"}
            </Text>
          </View>
        </View>

        <TrendRangeCard
          range={range}
          onSelectRange={setRange}
          chartPoints={chartPoints}
          windowStats={windowStats}
          lineColor={c.primary}
          padLeft={48}
          rangeLabelNoun="scale weight"
          emptyChartMessage="Need at least 2 scale weight readings on different days to plot a trend line."
          chartAccessibilityLabel={chartAccessibilityLabel}
          formatValue={formatKgValue}
          formatDelta={formatSignedKg}
        />

        <TrendHistoryCard
          title="RECENT WEIGH-INS"
          items={recentHistory}
          formatValue={formatKgValue}
          formatDelta={formatSignedKg}
        />

        <Button title="Manage Weight & Health Sync" variant="secondary" size="sm" onPress={handlePressManage} />
      </ScrollView>
    </Sheet>
  );
}
