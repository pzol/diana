import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";
import {
  computeDynamicTdeeHistory,
  daysBetweenDateKeys,
  formatKcal,
  parseDateKey,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type DynamicTdeeEstimate,
  type FoodEntry,
  type GoalPlan,
  type WeightEntry,
} from "@diana/contracts";
import { Sheet, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";

type RangeDays = 30 | 90 | 0;

const CHART_HEIGHT = 176;
const PAD_TOP = 16;
const PAD_BOTTOM = 24;
const PAD_LEFT = 46;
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
    flexWrap: "wrap",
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
  legendDashed: {
    width: 14,
    height: 0,
    borderTopWidth: 2,
    borderStyle: "dashed",
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  pointsCard: {
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.xs,
  },
  pointsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  pointRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  pointRowLast: {
    borderBottomWidth: 0,
    paddingBottom: 0,
  },
  pointCols: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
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

export function DynamicTdeeSheet({
  visible,
  onClose,
  tdee,
  entries,
  weightEntries,
  todayKey,
  goalPlan,
  targets,
  dayFlags,
}: {
  visible: boolean;
  onClose: () => void;
  tdee: DynamicTdeeEstimate;
  entries: readonly FoodEntry[];
  weightEntries: readonly WeightEntry[];
  todayKey: DateKey;
  goalPlan?: GoalPlan;
  targets?: DailyTargets;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
}) {
  const st = useSt();
  const c = useColors();
  const [range, setRange] = useState<RangeDays>(30);
  const [chartWidth, setChartWidth] = useState(0);

  const history = useMemo(
    () =>
      visible
        ? computeDynamicTdeeHistory({
            entries,
            weightEntries,
            todayKey,
            goalPlan,
            targets,
            dayFlags,
            maxDays: 180,
          })
        : {
            points: [],
            latestTdeeKcal: null,
            latestTrendKcal: null,
            delta7dKcal: null,
            minTdeeKcal: null,
            maxTdeeKcal: null,
            avgTdeeKcal: null,
          },
    [visible, entries, weightEntries, todayKey, goalPlan, targets, dayFlags],
  );

  const chartPoints = useMemo(() => {
    if (range === 0 || history.points.length <= 1) return history.points;
    const latestDate = history.points[history.points.length - 1]!.date;
    return history.points.filter((pt) => daysBetweenDateKeys(pt.date, latestDate) <= range);
  }, [history.points, range]);

  const formulaBaselineKcal = goalPlan?.estimatedMaintenanceKcal ?? null;

  const safeDelta = history.delta7dKcal !== null && Math.abs(history.delta7dKcal) < 10 ? 0 : history.delta7dKcal;
  const deltaText =
    safeDelta === null ? "—" : safeDelta === 0 ? "→ 0 kcal" : `${safeDelta > 0 ? "↑ +" : "↓ "}${formatKcal(safeDelta)}`;
  const deltaColor = safeDelta === null || safeDelta === 0 ? "textMuted" : safeDelta > 0 ? "primary" : "warning";

  const chartGeometry = (() => {
    if (chartPoints.length < 2 || chartWidth <= PAD_LEFT + PAD_RIGHT + 20) return null;
    const firstDate = chartPoints[0]!.date;
    const lastDate = chartPoints[chartPoints.length - 1]!.date;
    const totalDays = Math.max(1, daysBetweenDateKeys(firstDate, lastDate));

    const allVals = chartPoints.flatMap((pt) => [pt.estimatedTdeeKcal, pt.trendTdeeKcal]);
    if (formulaBaselineKcal !== null) allVals.push(formulaBaselineKcal);

    const rawMin = Math.min(...allVals);
    const rawMax = Math.max(...allVals);
    const pad = Math.max(80, (rawMax - rawMin) * 0.16);
    const minKcal = Math.max(0, rawMin - pad);
    const maxKcal = rawMax + pad;
    const spanKcal = Math.max(100, maxKcal - minKcal);

    const innerW = chartWidth - PAD_LEFT - PAD_RIGHT;
    const innerH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

    const toX = (date: string) => PAD_LEFT + (daysBetweenDateKeys(firstDate, date) / totalDays) * innerW;
    const toY = (kcal: number) => PAD_TOP + (1 - (kcal - minKcal) / spanKcal) * innerH;

    const coords = chartPoints.map((pt) => ({
      date: pt.date,
      x: toX(pt.date),
      rawY: toY(pt.estimatedTdeeKcal),
      trendY: toY(pt.trendTdeeKcal),
    }));

    const trendPath = coords
      .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.trendY.toFixed(1)}`)
      .join(" ");

    const topY = toY(rawMax);
    const bottomY = toY(rawMin);
    const showBottomAxis = bottomY - topY >= 16;
    const formulaY = formulaBaselineKcal !== null ? toY(formulaBaselineKcal) : null;

    return {
      coords,
      trendPath,
      minLabel: formatKcal(Math.round(rawMin)),
      maxLabel: formatKcal(Math.round(rawMax)),
      topY,
      bottomY,
      showBottomAxis,
      formulaY,
      firstDateLabel: formatShortDate(firstDate),
      lastDateLabel: formatShortDate(lastDate),
    };
  })();

  const recentPoints = useMemo(() => [...chartPoints].reverse().slice(0, 7), [chartPoints]);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Expenditure Over Time"
      subtitle={
        history.points.length > 0
          ? `${history.points.length} ${history.points.length === 1 ? "estimate" : "estimates"} · Dynamic TDEE`
          : "Dynamic TDEE history"
      }
      variant="bottom"
    >
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={st.content}>
        {tdee.status === "ready" ? (
          <>
            <View style={st.statsRow}>
              <View style={st.statTile}>
                <Text variant="caption" color="textMuted">
                  CURRENT
                </Text>
                <Text variant="bodyStrong" color="primary" tabular>
                  {formatKcal(tdee.estimatedTdeeKcal)}
                </Text>
                <Text variant="caption" color="textSubtle">
                  kcal / day
                </Text>
              </View>

              <View style={st.statTile}>
                <Text variant="caption" color="textMuted">
                  7D TREND
                </Text>
                <Text variant="bodyStrong" tabular>
                  {history.latestTrendKcal !== null ? formatKcal(history.latestTrendKcal) : "—"}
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
                  {history.delta7dKcal === null ? "Need ~7d span" : "vs ~7d ago"}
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
                      label={`Show ${opt.label} expenditure range`}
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

                        {chartGeometry.formulaY !== null ? (
                          <Line
                            x1={PAD_LEFT}
                            y1={chartGeometry.formulaY}
                            x2={chartWidth - PAD_RIGHT}
                            y2={chartGeometry.formulaY}
                            stroke={c.warning}
                            strokeOpacity={0.75}
                            strokeWidth={1.5}
                            strokeDasharray="4 4"
                          />
                        ) : null}

                        {chartGeometry.coords.map((pt) => (
                          <Circle key={pt.date} cx={pt.x} cy={pt.rawY} r={3} fill={c.textSubtle} opacity={0.7} />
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
                            Daily estimate
                          </Text>
                        </View>
                        {formulaBaselineKcal !== null ? (
                          <View style={st.legendItem}>
                            <View style={[st.legendDashed, { borderTopColor: c.warning }]} />
                            <Text variant="caption" color="textMuted">
                              Formula ({formatKcal(formulaBaselineKcal)})
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </>
                  ) : null}
                </View>
              ) : (
                <Text variant="small" color="textMuted">
                  Need at least 2 daily expenditure estimates to plot a trend line. Keep logging food and weigh-ins.
                </Text>
              )}
            </View>

            {recentPoints.length > 0 ? (
              <View style={st.pointsCard}>
                <View style={st.pointsHeader}>
                  <Text variant="caption" color="textMuted">
                    RECENT DATA POINTS
                  </Text>
                  <Text variant="caption" color="textSubtle">
                    TDEE · Intake · Balance
                  </Text>
                </View>
                {recentPoints.map((pt, idx) => {
                  const balSign = pt.impliedDailyBalanceKcal > 0 ? "+" : "";
                  return (
                    <View key={pt.date} style={[st.pointRow, idx === recentPoints.length - 1 ? st.pointRowLast : null]}>
                      <Text variant="small" color="textBody">
                        {formatShortDate(pt.date)}
                      </Text>
                      <View style={st.pointCols}>
                        <Text variant="smallStrong" color="primary" tabular>
                          {formatKcal(pt.estimatedTdeeKcal)}
                        </Text>
                        <Text variant="caption" color="textMuted" tabular>
                          {formatKcal(pt.avgIntakeKcal)} in
                        </Text>
                        <Text variant="caption" color="textSubtle" tabular>
                          {balSign}
                          {formatKcal(pt.impliedDailyBalanceKcal)}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </>
        ) : (
          <Text variant="small" color="textMuted">
            Keep logging food and weigh-ins to unlock your Dynamic TDEE expenditure trend over time.
          </Text>
        )}
      </ScrollView>
    </Sheet>
  );
}
