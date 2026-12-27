import { useMemo, useState } from "react";
import { View } from "react-native";
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import {
  calorieAdherence,
  computeDailySeriesWithEma,
  formatKcal,
  getTargetsForDate,
  parseDateKey,
  type DailyTargets,
  type DailyTrendSummary,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
} from "@diana/contracts";
import { Card, Heading, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";

type WindowDays = 7 | 30 | 90;

const CHART_HEIGHT = 186;
const PAD_TOP = 20;
const PAD_BOTTOM = 26;
const PAD_LEFT = 42;
const PAD_RIGHT = 12;

const useSt = themedStyles((c) => ({
  card: {
    gap: space.md,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  windowRow: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.sm,
    padding: 2,
    gap: 2,
  },
  windowBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.xs,
  },
  windowBtnActive: {
    backgroundColor: c.surface,
  },
  kpiRow: {
    flexDirection: "row",
    gap: space.md,
  },
  kpi: {
    flex: 1,
    gap: 1,
  },
  chartWrap: {
    width: "100%",
    height: CHART_HEIGHT,
    overflow: "hidden",
  },
  legendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.md,
    alignItems: "center",
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  legendSwatch: {
    width: 10,
    height: 10,
    borderRadius: 3,
  },
  legendLine: {
    width: 14,
    height: 3,
    borderRadius: radius.pill,
  },
}));

function shortDayLabel(key: DateKey, windowDays: WindowDays): string {
  const d = parseDateKey(key);
  if (windowDays === 7) {
    return d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 3);
  }
  if (windowDays === 90) {
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  }
  return `${d.getDate()}`;
}

export function CalorieEmaChart({
  entries,
  endDateKey,
  targetKcal,
  targets,
  dayFlags,
  weekTrend,
  onSelectDate,
}: {
  entries: readonly FoodEntry[];
  endDateKey: DateKey;
  targetKcal: number;
  targets?: DailyTargets;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  /** Already-computed 7-day series for the same entries, end date and flags; reused by the 7D window. */
  weekTrend?: DailyTrendSummary;
  onSelectDate?: (date: DateKey) => void;
}) {
  const st = useSt();
  const c = useColors();
  const [windowDays, setWindowDays] = useState<WindowDays>(30);
  const [chartWidth, setChartWidth] = useState(320);

  const trend = useMemo(
    () =>
      windowDays === 7 && weekTrend
        ? weekTrend
        : computeDailySeriesWithEma(entries, endDateKey, windowDays, 7, dayFlags),
    [entries, endDateKey, windowDays, dayFlags, weekTrend],
  );

  const plotW = Math.max(120, chartWidth - PAD_LEFT - PAD_RIGHT);
  const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

  const maxVal = useMemo(() => {
    let hi = Math.max(targetKcal * 1.15, 1000);
    for (const p of trend.points) {
      if (p.kcal > hi) hi = p.kcal;
      if (p.emaKcal !== null && p.emaKcal > hi) hi = p.emaKcal;
    }
    return Math.ceil(hi / 250) * 250;
  }, [trend.points, targetKcal]);

  const yFor = (val: number) => PAD_TOP + plotH - (Math.max(0, val) / maxVal) * plotH;
  const step = plotW / Math.max(1, trend.points.length);
  const barWidth = Math.max(windowDays === 90 ? 1.5 : 4, Math.min(26, step * (windowDays === 90 ? 0.68 : 0.56)));
  const barRadius = windowDays === 90 ? Math.min(2, barWidth / 2) : 4;

  let emaPath = "";
  trend.points.forEach((p, idx) => {
    if (p.emaKcal === null) return;
    const x = PAD_LEFT + step * idx + step / 2;
    const y = yFor(p.emaKcal);
    emaPath += emaPath === "" ? `M ${x.toFixed(1)} ${y.toFixed(1)}` : ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
  });

  const gridTicks = [0, Math.round(maxVal / 2), maxVal];
  const targetY = yFor(targetKcal);

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <View style={{ flex: 1 }}>
          <Heading level={3}>Calories & 7d EMA</Heading>
          <Text variant="caption" color="textMuted">
            Daily total calories with 7-day exponential moving average
          </Text>
        </View>

        <View style={st.windowRow}>
          {([7, 30, 90] as const).map((days) => {
            const active = windowDays === days;
            return (
              <Tappable
                key={days}
                label={`Show last ${days} days`}
                selected={active}
                onPress={() => setWindowDays(days)}
                style={[st.windowBtn, active ? st.windowBtnActive : null]}
              >
                <Text variant="caption" color={active ? "primary" : "textMuted"} tabular>
                  {days}D
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      <View style={st.kpiRow}>
        <View style={st.kpi}>
          <Text variant="caption" color="textMuted">
            7D EMA
          </Text>
          <Text variant="h2" color="fat" tabular>
            {trend.latestEmaKcal !== null ? `${formatKcal(trend.latestEmaKcal)}` : "—"}
          </Text>
        </View>
        <View style={st.kpi}>
          <Text variant="caption" color="textMuted">
            {windowDays}D AVG
          </Text>
          <Text variant="h2" color="primary" tabular>
            {trend.loggedDays > 0 ? `${formatKcal(trend.avgKcal)}` : "—"}
          </Text>
        </View>
        <View style={st.kpi}>
          <Text variant="caption" color="textMuted">
            TARGET
          </Text>
          <Text variant="h2" tabular>
            {formatKcal(targetKcal)}
          </Text>
        </View>
      </View>

      <View
        style={st.chartWrap}
        onLayout={(e) => {
          const w = Math.floor(e.nativeEvent.layout.width);
          if (w > 80 && Math.abs(w - chartWidth) > 2) setChartWidth(w);
        }}
      >
        <Svg width={chartWidth} height={CHART_HEIGHT}>
          {gridTicks.map((tick) => {
            const y = yFor(tick);
            return (
              <G key={tick}>
                <Line x1={PAD_LEFT} y1={y} x2={chartWidth - PAD_RIGHT} y2={y} stroke={c.border} strokeWidth={1} />
                <SvgText x={PAD_LEFT - 6} y={y + 4} fontSize={10} fill={c.textSubtle} textAnchor="end">
                  {tick === 0 ? "0" : tick}
                </SvgText>
              </G>
            );
          })}

          <Line
            x1={PAD_LEFT}
            y1={targetY}
            x2={chartWidth - PAD_RIGHT}
            y2={targetY}
            stroke={c.primaryText}
            strokeWidth={1.2}
            strokeDasharray="4,4"
            opacity={0.75}
          />

          {trend.points.map((pt, idx) => {
            const cx = PAD_LEFT + step * idx + step / 2;
            const x = cx - barWidth / 2;
            const y = yFor(pt.kcal);
            const h = Math.max(0, PAD_TOP + plotH - y);
            const dayTargetKcal = targets ? getTargetsForDate(pt.dateKey, targets).kcal : targetKcal;
            const adherence = calorieAdherence(pt.kcal, dayTargetKcal);
            const fill =
              adherence === "over"
                ? c.danger
                : adherence === "near-over"
                  ? c.warning
                  : adherence === "on-target"
                    ? c.primary
                    : c.carbs;

            const lastIdx = trend.points.length - 1;
            const showLabel =
              windowDays === 7 ||
              idx === 0 ||
              idx === lastIdx ||
              (windowDays === 30 ? idx % 5 === 0 : idx % 18 === 0 && lastIdx - idx >= 10);
            const labelAnchor =
              windowDays === 90 ? (idx === 0 ? "start" : idx === lastIdx ? "end" : "middle") : "middle";

            return (
              <G key={pt.dateKey}>
                {pt.kcal > 0 ? (
                  <Rect
                    x={x}
                    y={y}
                    width={barWidth}
                    height={Math.max(2, h)}
                    rx={barRadius}
                    fill={fill}
                    opacity={0.82}
                  />
                ) : (
                  <Rect x={x} y={PAD_TOP + plotH - 2} width={barWidth} height={2} rx={1} fill={c.borderStrong} />
                )}

                {windowDays === 7 && pt.kcal > 0 ? (
                  <SvgText x={cx} y={Math.max(11, y - 5)} fontSize={9} fill={c.textMuted} textAnchor="middle">
                    {pt.kcal}
                  </SvgText>
                ) : null}

                {showLabel ? (
                  <SvgText
                    x={cx}
                    y={CHART_HEIGHT - 6}
                    fontSize={10}
                    fill={idx === lastIdx ? c.primaryText : c.textMuted}
                    fontWeight={idx === lastIdx ? "700" : "500"}
                    textAnchor={labelAnchor}
                  >
                    {shortDayLabel(pt.dateKey, windowDays)}
                  </SvgText>
                ) : null}
              </G>
            );
          })}

          {emaPath ? (
            <Path
              d={emaPath}
              fill="none"
              stroke={c.fat}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}

          {windowDays === 7
            ? trend.points.map((pt, idx) => {
                if (pt.emaKcal === null) return null;
                const cx = PAD_LEFT + step * idx + step / 2;
                const cy = yFor(pt.emaKcal);
                return (
                  <Circle
                    key={`dot-${pt.dateKey}`}
                    cx={cx}
                    cy={cy}
                    r={3.5}
                    fill={c.fat}
                    stroke={c.surface}
                    strokeWidth={1.5}
                  />
                );
              })
            : null}
        </Svg>
        {onSelectDate ? (
          <View
            style={{
              position: "absolute",
              top: PAD_TOP,
              bottom: PAD_BOTTOM,
              left: PAD_LEFT,
              right: PAD_RIGHT,
              flexDirection: "row",
            }}
          >
            {trend.points.map((pt) => (
              <Tappable
                key={`hit-${pt.dateKey}`}
                label={`Open ${pt.dateKey}, ${pt.kcal} calories`}
                onPress={() => onSelectDate(pt.dateKey)}
                style={{ flex: 1 }}
              >
                <View />
              </Tappable>
            ))}
          </View>
        ) : null}
      </View>

      <View style={st.legendRow}>
        <View style={st.legendItem}>
          <View style={[st.legendSwatch, { backgroundColor: c.primary }]} />
          <Text variant="caption" color="textMuted">
            Daily kcal
          </Text>
        </View>
        <View style={st.legendItem}>
          <View style={[st.legendLine, { backgroundColor: c.fat }]} />
          <Text variant="caption" color="textMuted">
            7d EMA smoothed
          </Text>
        </View>
        <View style={st.legendItem}>
          <View style={[st.legendLine, { backgroundColor: c.primaryText, opacity: 0.7 }]} />
          <Text variant="caption" color="textMuted">
            Target
          </Text>
        </View>
      </View>
    </Card>
  );
}
