import { useMemo, useState } from "react";
import { View } from "react-native";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";
import { daysBetweenDateKeys, parseDateKey, type WeightEntry } from "@diana/contracts";
import { computeWeightTrend } from "@/lib/weightSync";
import { Badge, Button, Card, Heading, Text, themedStyles, useColors, radius, space } from "@/ui";

const CHART_HEIGHT = 128;
const PAD_TOP = 14;
const PAD_BOTTOM = 22;
const PAD_LEFT = 38;
const PAD_RIGHT = 12;

const useSt = themedStyles((c) => ({
  card: {
    gap: space.sm,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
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
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chartWrap: {
    marginTop: space.xs,
    minHeight: CHART_HEIGHT + 24,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  legendLine: {
    width: 14,
    height: 2.5,
    borderRadius: 2,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
}));

function formatShortDate(dateKey: string): string {
  try {
    return parseDateKey(dateKey).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
    });
  } catch {
    return dateKey;
  }
}

export function WeightTrendCard({
  weightEntries,
  healthConnectEnabled,
  lastSyncedAt,
  onPressManage,
}: {
  weightEntries: readonly WeightEntry[];
  healthConnectEnabled: boolean;
  lastSyncedAt?: string;
  onPressManage: () => void;
}) {
  const st = useSt();
  const c = useColors();
  const [chartWidth, setChartWidth] = useState(0);
  const trend = useMemo(() => computeWeightTrend(weightEntries), [weightEntries]);

  const chartPoints = useMemo(() => trend.points.slice(-30), [trend.points]);

  if (trend.latestScaleKg === null || trend.latestTrendKg === null || !trend.latestEntry) {
    return null;
  }

  const safeDelta = trend.delta7dKg !== null && Math.abs(trend.delta7dKg) < 0.05 ? 0 : trend.delta7dKg;
  const deltaText = safeDelta === null ? "—" : `${safeDelta > 0 ? "+" : ""}${safeDelta.toFixed(1)} kg`;
  const deltaColor = safeDelta === null || safeDelta === 0 ? "textMuted" : safeDelta < 0 ? "primary" : "warning";

  const syncBadgeLabel = healthConnectEnabled
    ? lastSyncedAt
      ? "HC Synced"
      : "HC Auto-Sync"
    : trend.latestEntry.source === "health-connect"
      ? "Health Connect"
      : "Manual";

  const chartGeometry = (() => {
    if (chartPoints.length < 2 || chartWidth <= PAD_LEFT + PAD_RIGHT + 20) return null;
    const firstDate = chartPoints[0]!.date;
    const lastDate = chartPoints[chartPoints.length - 1]!.date;
    const totalDays = Math.max(1, daysBetweenDateKeys(firstDate, lastDate));

    const allWeights = chartPoints.flatMap((pt) => [pt.scaleWeightKg, pt.trendWeightKg]);
    const rawMin = Math.min(...allWeights);
    const rawMax = Math.max(...allWeights);
    const pad = Math.max(0.4, (rawMax - rawMin) * 0.18);
    const minKg = rawMin - pad;
    const maxKg = rawMax + pad;
    const spanKg = Math.max(0.5, maxKg - minKg);

    const innerW = chartWidth - PAD_LEFT - PAD_RIGHT;
    const innerH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

    const toX = (date: string) => PAD_LEFT + (daysBetweenDateKeys(firstDate, date) / totalDays) * innerW;
    const toY = (kg: number) => PAD_TOP + (1 - (kg - minKg) / spanKg) * innerH;

    const coords = chartPoints.map((pt) => ({
      date: pt.date,
      x: toX(pt.date),
      scaleY: toY(pt.scaleWeightKg),
      trendY: toY(pt.trendWeightKg),
    }));

    const trendPath = coords
      .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.trendY.toFixed(1)}`)
      .join(" ");

    const topY = toY(rawMax);
    const bottomY = toY(rawMin);
    const showBottomAxis = bottomY - topY >= 16;

    return {
      coords,
      trendPath,
      minLabel: rawMin.toFixed(1),
      maxLabel: rawMax.toFixed(1),
      topY,
      bottomY,
      showBottomAxis,
      firstDateLabel: formatShortDate(firstDate),
      lastDateLabel: formatShortDate(lastDate),
    };
  })();

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="caption" color="textMuted">
            WEIGHT & TREND
          </Text>
          <Heading level={3} tabular>
            {trend.latestTrendKg.toFixed(1)} kg trend
          </Heading>
        </View>
        <View style={st.badgeRow}>
          <Badge label={syncBadgeLabel} tone={healthConnectEnabled ? "success" : "neutral"} />
          <Button title="Sync" variant="secondary" size="sm" onPress={onPressManage} />
        </View>
      </View>

      <View style={st.statsRow}>
        <View style={st.statTile}>
          <Text variant="caption" color="textMuted">
            SCALE WEIGHT
          </Text>
          <Text variant="bodyStrong" tabular>
            {trend.latestScaleKg.toFixed(1)} kg
          </Text>
          <Text variant="caption" color="textSubtle">
            {formatShortDate(trend.latestEntry.date)}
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
            {trend.entryCount} {trend.entryCount === 1 ? "reading" : "readings"}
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
            {trend.delta7dKg === null ? "Need ~7d span" : "vs ~7d ago"}
          </Text>
        </View>
      </View>

      {chartPoints.length >= 2 ? (
        <View
          style={st.chartWrap}
          accessible
          accessibilityLabel={`Weight trend chart from ${formatShortDate(chartPoints[0]!.date)} to ${formatShortDate(
            chartPoints[chartPoints.length - 1]!.date,
          )}, latest trend ${trend.latestTrendKg.toFixed(1)} kilograms`}
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 0 && w !== chartWidth) setChartWidth(w);
          }}
        >
          {chartGeometry ? (
            <>
              <Svg width={chartWidth} height={CHART_HEIGHT}>
                <Line
                  x1={PAD_LEFT}
                  y1={chartGeometry.topY}
                  x2={chartWidth - PAD_RIGHT}
                  y2={chartGeometry.topY}
                  stroke={c.border}
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                <SvgText x={0} y={chartGeometry.topY + 4} fill={c.textSubtle} fontSize={10}>
                  {chartGeometry.maxLabel}
                </SvgText>
                {chartGeometry.showBottomAxis ? (
                  <>
                    <Line
                      x1={PAD_LEFT}
                      y1={chartGeometry.bottomY}
                      x2={chartWidth - PAD_RIGHT}
                      y2={chartGeometry.bottomY}
                      stroke={c.border}
                      strokeWidth={1}
                      strokeDasharray="3 3"
                    />
                    <SvgText x={0} y={chartGeometry.bottomY + 4} fill={c.textSubtle} fontSize={10}>
                      {chartGeometry.minLabel}
                    </SvgText>
                  </>
                ) : null}

                {chartGeometry.coords.map((pt) => (
                  <Circle key={pt.date} cx={pt.x} cy={pt.scaleY} r={3} fill={c.textSubtle} opacity={0.65} />
                ))}

                <Path
                  d={chartGeometry.trendPath}
                  fill="none"
                  stroke={c.primary}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                <Circle
                  cx={chartGeometry.coords[chartGeometry.coords.length - 1]!.x}
                  cy={chartGeometry.coords[chartGeometry.coords.length - 1]!.trendY}
                  r={4.5}
                  fill={c.primary}
                  stroke={c.surface}
                  strokeWidth={1.5}
                />

                <SvgText x={PAD_LEFT} y={CHART_HEIGHT - 4} fill={c.textSubtle} fontSize={10}>
                  {chartGeometry.firstDateLabel}
                </SvgText>
                <SvgText
                  x={chartWidth - PAD_RIGHT}
                  y={CHART_HEIGHT - 4}
                  fill={c.textSubtle}
                  fontSize={10}
                  textAnchor="end"
                >
                  {chartGeometry.lastDateLabel}
                </SvgText>
              </Svg>

              <View style={st.legendRow}>
                <View style={st.legendItem}>
                  <View style={[st.legendLine, { backgroundColor: c.primary }]} />
                  <Text variant="caption" color="textMuted">
                    7d Trend (EMA)
                  </Text>
                </View>
                <View style={st.legendItem}>
                  <View style={[st.legendDot, { backgroundColor: c.textSubtle }]} />
                  <Text variant="caption" color="textMuted">
                    Scale weight
                  </Text>
                </View>
              </View>
            </>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}
