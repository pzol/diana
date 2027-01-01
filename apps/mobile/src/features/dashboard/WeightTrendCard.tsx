import { useEffect, useMemo, useState } from "react";
import { Platform, View } from "react-native";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";
import {
  toDateKey,
  type BodyFatEntry,
  type BowelWeightCorrelation,
  type DateKey,
  type LeanBodyMassEntry,
  type WeightEntry,
} from "@diana/contracts";
import { computeBodyFatTrend } from "@/lib/bodyCompositionSync";
import { computeWeightTrend } from "@/lib/weightSync";
import { Badge, Card, Heading, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";
import { BodyFatTrendSheet } from "./BodyFatTrendSheet";
import { ScaleWeightTrendSheet } from "./ScaleWeightTrendSheet";
import {
  BowelStripSvg,
  CarryForwardLegendSwatch,
  CarryForwardLineSvg,
  getBowelLegendLabel,
} from "./TrendDetailSections";
import { formatRelativeTime, formatShortDate, formatSignedKg } from "./formatters";
import {
  BOWEL_DOT_COLOR,
  computeBowelStripLayout,
  computeTrendChartGeometry,
  formatWeightSourceLabel,
  getSignedDeltaColor,
  type TrendSeriesPoint,
} from "./trendDetails";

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
  statsGrid: {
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
  statTileInteractive: {
    borderWidth: 1,
    borderColor: c.border,
  },
  statHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 4,
  },
  syncMeta: {
    alignItems: "flex-end",
    gap: 2,
  },
  chartWrap: {
    marginTop: space.xs,
    minHeight: CHART_HEIGHT + 24,
  },
  legendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.md,
    rowGap: 4,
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
  bowelContextPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
  bowelContextDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: c.warning,
  },
}));

export function WeightTrendCard({
  weightEntries,
  bodyFatEntries = [],
  leanBodyMassEntries = [],
  healthConnectEnabled,
  lastSyncedAt,
  bowelWeightCorrelation,
  bowelCountsByDate,
  todayDate,
  onPressManage,
}: {
  weightEntries: readonly WeightEntry[];
  bodyFatEntries?: readonly BodyFatEntry[];
  leanBodyMassEntries?: readonly LeanBodyMassEntry[];
  healthConnectEnabled: boolean;
  lastSyncedAt?: string;
  bowelWeightCorrelation?: BowelWeightCorrelation;
  bowelCountsByDate?: Readonly<Record<DateKey, number>>;
  todayDate?: DateKey;
  onPressManage: () => void;
}) {
  const st = useSt();
  const c = useColors();
  const resolvedTodayDate = todayDate ?? toDateKey(new Date());
  const [chartWidth, setChartWidth] = useState(0);
  const [bodyFatSheetOpen, setBodyFatSheetOpen] = useState(false);
  const [scaleWeightSheetOpen, setScaleWeightSheetOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const trend = useMemo(() => computeWeightTrend(weightEntries), [weightEntries]);
  const bfTrend = useMemo(() => computeBodyFatTrend(bodyFatEntries), [bodyFatEntries]);

  useEffect(() => {
    if (!lastSyncedAt) return;
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => clearInterval(id);
  }, [lastSyncedAt]);

  const seriesPoints: TrendSeriesPoint[] = trend.points.slice(-30).map((pt) => ({
    date: pt.date,
    value: pt.scaleWeightKg,
    trend: pt.trendWeightKg,
    source: pt.source,
  }));

  if (trend.latestScaleKg === null || trend.latestTrendKg === null || !trend.latestEntry) {
    return null;
  }

  const deltaText = formatSignedKg(trend.delta7dKg);
  const deltaColor = getSignedDeltaColor(trend.delta7dKg);

  const bfSafeDelta = bfTrend.delta7dPct !== null && Math.abs(bfTrend.delta7dPct) < 0.05 ? 0 : bfTrend.delta7dPct;
  const bfTrendText =
    bfTrend.latestPct === null
      ? "Tap to sync"
      : bfSafeDelta === null
        ? "Tap for graph"
        : bfSafeDelta === 0
          ? "→ 0.0% (7d)"
          : `${bfSafeDelta < 0 ? "↓" : "↑"} ${bfSafeDelta > 0 ? "+" : ""}${bfSafeDelta.toFixed(1)}% (7d)`;
  const bfTrendColor =
    bfSafeDelta === null || bfSafeDelta === 0 ? "textSubtle" : bfSafeDelta < 0 ? "primary" : "warning";

  const relativeSyncTime = formatRelativeTime(lastSyncedAt, nowMs);

  const isIos = Platform.OS === "ios";
  const syncBadgeLabel = healthConnectEnabled
    ? lastSyncedAt
      ? isIos
        ? "Health Synced"
        : "HC Synced"
      : isIos
        ? "Health Auto-Sync"
        : "HC Auto-Sync"
    : formatWeightSourceLabel(trend.latestEntry.source, isIos);

  const bowelStrip = computeBowelStripLayout({
    points: seriesPoints,
    bowelCountsByDate,
    chartWidth,
    baseHeight: CHART_HEIGHT,
    basePadBottom: PAD_BOTTOM,
    padLeft: PAD_LEFT,
    padRight: PAD_RIGHT,
    extendToDate: resolvedTodayDate,
  });

  const chartGeometry = computeTrendChartGeometry({
    points: seriesPoints,
    chartWidth,
    chartHeight: bowelStrip.chartHeight,
    padTop: PAD_TOP,
    padBottom: bowelStrip.padBottom,
    padLeft: PAD_LEFT,
    padRight: PAD_RIGHT,
    formatAxisLabel: (val) => val.toFixed(1),
    extendToDate: resolvedTodayDate,
  });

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
        <View style={st.syncMeta}>
          <Badge label={syncBadgeLabel} tone={healthConnectEnabled ? "success" : "neutral"} />
          {relativeSyncTime ? (
            <Text variant="caption" color="textSubtle" tabular>
              {healthConnectEnabled ? relativeSyncTime : `Synced ${relativeSyncTime}`}
            </Text>
          ) : healthConnectEnabled ? (
            <Text variant="caption" color="textSubtle">
              Not synced yet
            </Text>
          ) : null}
        </View>
      </View>

      <View style={st.statsGrid}>
        <View style={st.statsRow}>
          <Tappable
            label={`Open scale weight details, ${trend.latestScaleKg.toFixed(1)} kilograms, ${formatShortDate(trend.latestEntry.date)}`}
            onPress={() => setScaleWeightSheetOpen(true)}
            style={[st.statTile, st.statTileInteractive]}
          >
            <View style={st.statHeaderRow}>
              <Text variant="caption" color="textMuted">
                SCALE WEIGHT
              </Text>
              <Text variant="caption" color="primaryText">
                ↗
              </Text>
            </View>
            <Text variant="bodyStrong" tabular>
              {trend.latestScaleKg.toFixed(1)} kg
            </Text>
            <Text variant="caption" color="textSubtle">
              {formatShortDate(trend.latestEntry.date)}
            </Text>
          </Tappable>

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
        </View>

        <View style={st.statsRow}>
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

          <Tappable
            label={
              bfTrend.latestPct !== null
                ? `Open body fat percentage trend graph, ${bfTrend.latestPct.toFixed(1)} percent`
                : "Open body fat percentage trend graph"
            }
            onPress={() => setBodyFatSheetOpen(true)}
            style={[st.statTile, st.statTileInteractive]}
          >
            <View style={st.statHeaderRow}>
              <Text variant="caption" color="textMuted">
                BODY FAT %
              </Text>
              <Text variant="caption" color="primaryText">
                ↗
              </Text>
            </View>
            <Text variant="bodyStrong" tabular>
              {bfTrend.latestPct !== null ? `${bfTrend.latestPct.toFixed(1)}%` : "—"}
            </Text>
            <Text variant="caption" color={bfTrendColor} tabular>
              {bfTrendText}
            </Text>
          </Tappable>
        </View>
      </View>

      {bowelWeightCorrelation?.liveAlert ? (
        <View style={st.bowelContextPill}>
          <View style={st.bowelContextDot} />
          <Text variant="caption" color="textMuted" numberOfLines={1} tabular style={{ flex: 1 }}>
            No bowel log for {bowelWeightCorrelation.liveAlert.gapDays}d · scale +
            {bowelWeightCorrelation.liveAlert.residualKg.toFixed(1)} kg vs trend
          </Text>
        </View>
      ) : null}

      {seriesPoints.length >= 2 ? (
        <View
          style={st.chartWrap}
          accessible
          accessibilityLabel={`Weight trend chart from ${formatShortDate(seriesPoints[0]!.date)} to ${formatShortDate(
            seriesPoints[seriesPoints.length - 1]!.date,
          )}${
            seriesPoints[seriesPoints.length - 1]!.date < resolvedTodayDate
              ? `, carried forward to ${formatShortDate(resolvedTodayDate)}`
              : ""
          }, latest trend ${trend.latestTrendKg.toFixed(1)} kilograms${
            bowelStrip.hasStrip
              ? `, bowel logs on ${bowelStrip.dots.length} ${bowelStrip.dots.length === 1 ? "day" : "days"}`
              : ""
          }`}
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 0 && w !== chartWidth) setChartWidth(w);
          }}
        >
          {chartGeometry ? (
            <>
              <Svg width={chartWidth} height={bowelStrip.chartHeight}>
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
                  <Circle key={pt.date} cx={pt.x} cy={pt.rawY} r={3} fill={c.textSubtle} opacity={0.65} />
                ))}

                <Path
                  d={chartGeometry.trendPath}
                  fill="none"
                  stroke={c.primary}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {chartGeometry.carryForward ? (
                  <CarryForwardLineSvg carryForward={chartGeometry.carryForward} color={c.primary} />
                ) : null}

                <Circle
                  cx={chartGeometry.lastCoord.x}
                  cy={chartGeometry.lastCoord.trendY}
                  r={4.5}
                  fill={c.primary}
                  stroke={c.surface}
                  strokeWidth={1.5}
                />

                {bowelStrip.hasStrip ? (
                  <BowelStripSvg
                    dots={bowelStrip.dots}
                    radii={bowelStrip.radii}
                    y={bowelStrip.stripY}
                    x1={PAD_LEFT}
                    x2={chartWidth - PAD_RIGHT}
                    hairlineColor={c.border}
                  />
                ) : null}

                <SvgText x={PAD_LEFT} y={bowelStrip.chartHeight - 4} fill={c.textSubtle} fontSize={10}>
                  {chartGeometry.firstDateLabel}
                </SvgText>
                <SvgText
                  x={chartWidth - PAD_RIGHT}
                  y={bowelStrip.chartHeight - 4}
                  fill={chartGeometry.carryForward ? c.primary : c.textSubtle}
                  fontWeight={chartGeometry.carryForward ? "600" : "400"}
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
                {chartGeometry.carryForward ? (
                  <View style={st.legendItem}>
                    <CarryForwardLegendSwatch color={c.primary} />
                    <Text variant="caption" color="textMuted">
                      Carried forward
                    </Text>
                  </View>
                ) : null}
                {bowelStrip.hasStrip ? (
                  <View style={st.legendItem}>
                    <View style={[st.legendDot, { backgroundColor: BOWEL_DOT_COLOR }]} />
                    <Text variant="caption" color="textMuted">
                      {getBowelLegendLabel(bowelStrip.dots)}
                    </Text>
                  </View>
                ) : null}
              </View>
            </>
          ) : null}
        </View>
      ) : null}
      <BodyFatTrendSheet
        visible={bodyFatSheetOpen}
        onClose={() => setBodyFatSheetOpen(false)}
        bodyFatEntries={bodyFatEntries}
        leanBodyMassEntries={leanBodyMassEntries}
        onPressManageHealthConnect={onPressManage}
      />
      <ScaleWeightTrendSheet
        visible={scaleWeightSheetOpen}
        onClose={() => setScaleWeightSheetOpen(false)}
        weightEntries={weightEntries}
        bowelWeightCorrelation={bowelWeightCorrelation}
        bowelCountsByDate={bowelCountsByDate}
        todayDate={resolvedTodayDate}
        onPressManage={onPressManage}
      />
    </Card>
  );
}
