import { useMemo, useState } from "react";
import { View } from "react-native";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";
import { daysBetweenDateKeys, parseDateKey, type BodyFatEntry, type LeanBodyMassEntry } from "@diana/contracts";
import { computeBodyFatTrend, computeLeanBodyMassTrend } from "@/lib/bodyCompositionSync";
import { Button, Sheet, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";

type RangeDays = 30 | 90 | 0;

const CHART_HEIGHT = 172;
const PAD_TOP = 16;
const PAD_BOTTOM = 24;
const PAD_LEFT = 42;
const PAD_RIGHT = 12;

const useSt = themedStyles((c) => ({
  content: {
    gap: space.md,
  },
  rangeRow: {
    flexDirection: "row",
    alignSelf: "flex-start",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.sm,
    padding: 2,
    gap: 2,
  },
  rangeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.xs,
  },
  rangeBtnActive: {
    backgroundColor: c.surface,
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
  chartCard: {
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.xs,
  },
  chartWrap: {
    minHeight: CHART_HEIGHT,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingTop: 2,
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
  const [range, setRange] = useState<RangeDays>(30);
  const [chartWidth, setChartWidth] = useState(0);

  // Hidden on every Dashboard render, so skip the trend work until the sheet is open.
  const bfTrend = useMemo(() => computeBodyFatTrend(visible ? bodyFatEntries : []), [visible, bodyFatEntries]);
  const lbmTrend = useMemo(
    () => computeLeanBodyMassTrend(visible ? leanBodyMassEntries : []),
    [visible, leanBodyMassEntries],
  );

  const chartPoints = useMemo(() => {
    if (range === 0 || bfTrend.points.length <= 1) return bfTrend.points;
    const latestDate = bfTrend.points[bfTrend.points.length - 1]!.date;
    return bfTrend.points.filter((pt) => daysBetweenDateKeys(pt.date, latestDate) <= range);
  }, [bfTrend.points, range]);

  const safeDelta = bfTrend.delta7dPct !== null && Math.abs(bfTrend.delta7dPct) < 0.05 ? 0 : bfTrend.delta7dPct;
  const deltaText =
    safeDelta === null
      ? "—"
      : safeDelta === 0
        ? "→ 0.0%"
        : `${safeDelta < 0 ? "↓" : "↑"} ${safeDelta > 0 ? "+" : ""}${safeDelta.toFixed(1)}%`;
  const deltaColor = safeDelta === null || safeDelta === 0 ? "textMuted" : safeDelta < 0 ? "primary" : "warning";

  const chartGeometry = (() => {
    if (chartPoints.length < 2 || chartWidth <= PAD_LEFT + PAD_RIGHT + 20) return null;
    const firstDate = chartPoints[0]!.date;
    const lastDate = chartPoints[chartPoints.length - 1]!.date;
    const totalDays = Math.max(1, daysBetweenDateKeys(firstDate, lastDate));

    const allPcts = chartPoints.flatMap((pt) => [pt.bodyFatPct, pt.trendPct]);
    const rawMin = Math.min(...allPcts);
    const rawMax = Math.max(...allPcts);
    const pad = Math.max(0.4, (rawMax - rawMin) * 0.18);
    const minPct = Math.max(0, rawMin - pad);
    const maxPct = rawMax + pad;
    const spanPct = Math.max(0.5, maxPct - minPct);

    const innerW = chartWidth - PAD_LEFT - PAD_RIGHT;
    const innerH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

    const toX = (date: string) => PAD_LEFT + (daysBetweenDateKeys(firstDate, date) / totalDays) * innerW;
    const toY = (pct: number) => PAD_TOP + (1 - (pct - minPct) / spanPct) * innerH;

    const coords = chartPoints.map((pt) => ({
      date: pt.date,
      x: toX(pt.date),
      rawY: toY(pt.bodyFatPct),
      trendY: toY(pt.trendPct),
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
      minLabel: `${rawMin.toFixed(1)}%`,
      maxLabel: `${rawMax.toFixed(1)}%`,
      topY,
      bottomY,
      showBottomAxis,
      firstDateLabel: formatShortDate(firstDate),
      lastDateLabel: formatShortDate(lastDate),
    };
  })();

  const lbmDelta = lbmTrend.delta7dKg !== null && Math.abs(lbmTrend.delta7dKg) < 0.05 ? 0 : lbmTrend.delta7dKg;
  const lbmDeltaText = lbmDelta === null ? "Need ~7d span" : `${lbmDelta > 0 ? "+" : ""}${lbmDelta.toFixed(1)} kg (7d)`;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Body Fat % Over Time"
      subtitle={
        bfTrend.entryCount > 0
          ? `${bfTrend.entryCount} ${bfTrend.entryCount === 1 ? "reading" : "readings"} synced`
          : "Health Connect body composition"
      }
      variant="bottom"
    >
      <View style={st.content}>
        {bfTrend.latestPct !== null && bfTrend.latestTrendPct !== null && bfTrend.latestEntry ? (
          <>
            <View style={st.statsRow}>
              <View style={st.statTile}>
                <Text variant="caption" color="textMuted">
                  CURRENT
                </Text>
                <Text variant="bodyStrong" tabular>
                  {bfTrend.latestPct.toFixed(1)}%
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
                  {bfTrend.latestTrendPct.toFixed(1)}%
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

            <View style={st.chartCard}>
              <View style={st.rangeRow}>
                {(
                  [
                    { id: 30, label: "30D" },
                    { id: 90, label: "90D" },
                    { id: 0, label: "ALL" },
                  ] as const
                ).map((opt) => {
                  const active = range === opt.id;
                  return (
                    <Tappable
                      key={opt.id}
                      label={`Show ${opt.label} body fat range`}
                      selected={active}
                      onPress={() => setRange(opt.id)}
                      style={[st.rangeBtn, active ? st.rangeBtnActive : null]}
                    >
                      <Text variant="caption" color={active ? "primaryText" : "textMuted"}>
                        {opt.label}
                      </Text>
                    </Tappable>
                  );
                })}
              </View>

              {chartPoints.length >= 2 ? (
                <View
                  style={st.chartWrap}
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
                          <Circle key={pt.date} cx={pt.x} cy={pt.rawY} r={3} fill={c.textSubtle} opacity={0.7} />
                        ))}

                        <Path
                          d={chartGeometry.trendPath}
                          fill="none"
                          stroke={c.fat}
                          strokeWidth={2.5}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />

                        <Circle
                          cx={chartGeometry.coords[chartGeometry.coords.length - 1]!.x}
                          cy={chartGeometry.coords[chartGeometry.coords.length - 1]!.trendY}
                          r={4.5}
                          fill={c.fat}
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
                          <View style={[st.legendLine, { backgroundColor: c.fat }]} />
                          <Text variant="caption" color="textMuted">
                            7d Trend (EMA)
                          </Text>
                        </View>
                        <View style={st.legendItem}>
                          <View style={[st.legendDot, { backgroundColor: c.textSubtle }]} />
                          <Text variant="caption" color="textMuted">
                            Scale reading
                          </Text>
                        </View>
                      </View>
                    </>
                  ) : null}
                </View>
              ) : (
                <Text variant="small" color="textMuted">
                  Need at least 2 body fat readings on different days to plot a trend line.
                </Text>
              )}
            </View>
          </>
        ) : (
          <View style={st.emptyBox}>
            <Text variant="bodyStrong">No body fat % readings yet</Text>
            <Text variant="small" color="textMuted">
              Grant Body Fat % & Lean Body Mass read permissions in Health Connect (More & Settings) and sync your smart
              scale readings.
            </Text>
            <Button
              title="Open Health Connect Sync"
              variant="secondary"
              size="sm"
              onPress={() => {
                onClose();
                onPressManageHealthConnect();
              }}
            />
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
      </View>
    </Sheet>
  );
}
