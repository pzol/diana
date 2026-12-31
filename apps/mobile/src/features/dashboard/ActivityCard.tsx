import { useMemo, useState } from "react";
import { View } from "react-native";
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import {
  ACTIVITY_LEVEL_META,
  ACTIVITY_STEPS_CUTOFFS,
  calibrateActivityLevel,
  computeActivityWindowSummary,
  parseDateKey,
  type ActivityWindowDays,
  type DailyActivityEntry,
  type DateKey,
} from "@diana/contracts";
import { Badge, Card, Heading, Tappable, Text, radius, space, themedStyles, useColors } from "@/ui";
import { ActivityDetailsSheet } from "./ActivityDetailsSheet";
import { ActivityTodayMetrics } from "./ActivityTodayMetrics";
import { ACTIVITY_WINDOWS, formatStepsOrDash } from "./activityDetails";

const CHART_HEIGHT = 176;
const PAD_TOP = 16;
const PAD_BOTTOM = 24;
const PAD_LEFT = 36;
const PAD_RIGHT_WITH_KCAL = 36;
const PAD_RIGHT_ONLY_STEPS = 12;

const useSt = themedStyles((c) => ({
  card: {
    gap: space.md,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  headerLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.xs,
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
  todayHero: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.sm,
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
  legendDashed: {
    width: 14,
    height: 2,
    borderRadius: radius.pill,
    opacity: 0.75,
  },
}));

function formatStepsAxis(value: number): string {
  if (value <= 0) return "0";
  if (value >= 1000) {
    const k = value / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return `${value}`;
}

function shortDayLabel(key: DateKey, windowDays: ActivityWindowDays, isToday: boolean): string {
  if (isToday) return "Now";
  const d = parseDateKey(key);
  if (windowDays === 7) {
    return d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 3);
  }
  if (windowDays === 90) {
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  }
  return `${d.getDate()}`;
}

export function ActivityCard({ entries, todayKey }: { entries: readonly DailyActivityEntry[]; todayKey: DateKey }) {
  const st = useSt();
  const c = useColors();
  const [windowDays, setWindowDays] = useState<ActivityWindowDays>(30);
  const [chartWidth, setChartWidth] = useState(320);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const summary = useMemo(
    () => computeActivityWindowSummary(entries, todayKey, windowDays),
    [entries, todayKey, windowDays],
  );
  const calibration = useMemo(() => calibrateActivityLevel(entries, todayKey), [entries, todayKey]);

  const maxSteps = useMemo(() => {
    let hi = 12000;
    for (const p of summary.points) {
      if (p.steps !== null && p.steps > hi) hi = p.steps;
    }
    return Math.ceil(hi / 2000) * 2000;
  }, [summary.points]);

  const maxActiveKcal = useMemo(() => {
    let hi = 600;
    for (const p of summary.points) {
      if (p.activeKcal !== null && p.activeKcal > hi) hi = p.activeKcal;
    }
    return Math.ceil(hi / 200) * 200;
  }, [summary.points]);

  const sourceLabel = useMemo(() => {
    const source = calibration?.source ?? entries[entries.length - 1]?.source;
    return source === "apple-health" ? "Apple Health" : "Health Connect";
  }, [calibration?.source, entries]);

  const padRight = summary.hasAnyActiveKcal ? PAD_RIGHT_WITH_KCAL : PAD_RIGHT_ONLY_STEPS;
  const plotW = Math.max(120, chartWidth - PAD_LEFT - padRight);
  const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

  const yForSteps = (val: number) => PAD_TOP + plotH - (Math.max(0, val) / maxSteps) * plotH;
  const yForKcal = (val: number) => PAD_TOP + plotH - (Math.max(0, val) / maxActiveKcal) * plotH;

  const count = Math.max(1, summary.points.length);
  const step = plotW / count;
  const barWidth =
    windowDays === 90
      ? Math.max(1, step * 0.72)
      : windowDays === 30
        ? Math.max(3, Math.min(14, step * 0.6))
        : Math.max(8, Math.min(26, step * 0.56));
  const barRadius = windowDays === 90 ? Math.min(1.5, barWidth / 2) : 4;

  // Build solid active-kcal path for complete days and a dashed connector into today.
  let activeKcalPath = "";
  let lastCompleteKcalPoint: { x: number; y: number } | null = null;
  let todayKcalPoint: { x: number; y: number } | null = null;

  summary.points.forEach((pt, idx) => {
    if (pt.activeKcal === null) return;
    const x = PAD_LEFT + step * idx + step / 2;
    const y = yForKcal(pt.activeKcal);
    if (pt.isToday) {
      todayKcalPoint = { x, y };
      return;
    }
    activeKcalPath +=
      activeKcalPath === "" ? `M ${x.toFixed(1)} ${y.toFixed(1)}` : ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
    lastCompleteKcalPoint = { x, y };
  });

  const stepTicks = [0, Math.round(maxSteps / 2), maxSteps];
  const kcalTicks = [0, Math.round(maxActiveKcal / 2), maxActiveKcal];
  const thresholdY = yForSteps(ACTIVITY_STEPS_CUTOFFS.moderate);
  const todayHeroLabel = `Today's activity: ${
    summary.todaySteps !== null ? `${formatStepsOrDash(summary.todaySteps)} steps` : "no steps recorded"
  }, ${
    summary.todayActiveKcal !== null
      ? `${formatStepsOrDash(summary.todayActiveKcal)} active kilocalories`
      : "no active burn recorded"
  }`;

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <View style={st.headerLeft}>
          <Heading level={3}>Activity</Heading>
          {calibration ? <Badge label={ACTIVITY_LEVEL_META[calibration.suggestedLevel].label} tone="primary" /> : null}
        </View>

        <View style={st.windowRow}>
          {ACTIVITY_WINDOWS.map((days) => {
            const active = windowDays === days;
            return (
              <Tappable
                key={days}
                label={`Show last ${days} days of activity`}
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

      <Tappable
        label={todayHeroLabel}
        hint="Opens averages and daily log"
        onPress={() => setDetailsOpen(true)}
        style={st.todayHero}
      >
        <ActivityTodayMetrics
          title="Today"
          trailingLabel="Averages & log ›"
          trailingColor="primaryText"
          steps={summary.todaySteps}
          activeKcal={summary.todayActiveKcal}
        />
      </Tappable>

      <View
        style={st.chartWrap}
        onLayout={(e) => {
          const w = Math.floor(e.nativeEvent.layout.width);
          if (w > 80 && Math.abs(w - chartWidth) > 2) setChartWidth(w);
        }}
      >
        <Svg width={chartWidth} height={CHART_HEIGHT}>
          {stepTicks.map((tick, i) => {
            const y = yForSteps(tick);
            const rightTick = kcalTicks[i];
            return (
              <G key={tick}>
                <Line x1={PAD_LEFT} y1={y} x2={chartWidth - padRight} y2={y} stroke={c.border} strokeWidth={1} />
                {summary.hasAnySteps ? (
                  <SvgText x={PAD_LEFT - 6} y={y + 4} fontSize={10} fill={c.textSubtle} textAnchor="end">
                    {formatStepsAxis(tick)}
                  </SvgText>
                ) : null}
                {summary.hasAnyActiveKcal && rightTick !== undefined ? (
                  <SvgText x={chartWidth - padRight + 6} y={y + 4} fontSize={10} fill={c.fat} textAnchor="start">
                    {rightTick}
                  </SvgText>
                ) : null}
              </G>
            );
          })}

          {summary.hasAnySteps ? (
            <Line
              x1={PAD_LEFT}
              y1={thresholdY}
              x2={chartWidth - padRight}
              y2={thresholdY}
              stroke={c.primaryText}
              strokeWidth={1.2}
              strokeDasharray="4,4"
              opacity={0.7}
            />
          ) : null}

          {summary.points.map((pt, idx) => {
            const cx = PAD_LEFT + step * idx + step / 2;
            const x = cx - barWidth / 2;
            const lastIdx = summary.points.length - 1;
            const showLabel =
              windowDays === 7 ||
              idx === 0 ||
              idx === lastIdx ||
              (windowDays === 30 ? idx % 6 === 0 && lastIdx - idx >= 3 : idx % 18 === 0 && lastIdx - idx >= 10);
            const labelAnchor =
              windowDays === 90 ? (idx === 0 ? "start" : idx === lastIdx ? "end" : "middle") : "middle";

            const barY = pt.steps !== null ? yForSteps(pt.steps) : PAD_TOP + plotH;
            const barH = pt.steps !== null ? Math.max(2, PAD_TOP + plotH - barY) : 0;

            return (
              <G key={pt.date}>
                {summary.hasAnySteps ? (
                  pt.steps !== null ? (
                    pt.isToday ? (
                      <Rect
                        x={x}
                        y={barY}
                        width={barWidth}
                        height={barH}
                        rx={barRadius}
                        fill={c.primaryTint}
                        stroke={c.primary}
                        strokeWidth={1.2}
                        strokeDasharray="3,2"
                      />
                    ) : (
                      <Rect
                        x={x}
                        y={barY}
                        width={barWidth}
                        height={barH}
                        rx={barRadius}
                        fill={c.primary}
                        opacity={0.84}
                      />
                    )
                  ) : (
                    <Rect x={x} y={PAD_TOP + plotH - 2} width={barWidth} height={2} rx={1} fill={c.borderStrong} />
                  )
                ) : null}

                {showLabel ? (
                  <SvgText
                    x={cx}
                    y={CHART_HEIGHT - 6}
                    fontSize={10}
                    fill={pt.isToday ? c.primaryText : c.textMuted}
                    fontWeight={pt.isToday ? "700" : "500"}
                    textAnchor={labelAnchor}
                  >
                    {shortDayLabel(pt.date, windowDays, pt.isToday)}
                  </SvgText>
                ) : null}
              </G>
            );
          })}

          {activeKcalPath ? (
            <Path
              d={activeKcalPath}
              fill="none"
              stroke={c.fat}
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}

          {lastCompleteKcalPoint !== null && todayKcalPoint !== null ? (
            <Line
              x1={(lastCompleteKcalPoint as { x: number; y: number }).x}
              y1={(lastCompleteKcalPoint as { x: number; y: number }).y}
              x2={(todayKcalPoint as { x: number; y: number }).x}
              y2={(todayKcalPoint as { x: number; y: number }).y}
              stroke={c.fat}
              strokeWidth={2.2}
              strokeDasharray="4,3"
              strokeLinecap="round"
            />
          ) : null}

          {windowDays === 7
            ? summary.points.map((pt, idx) => {
                if (pt.activeKcal === null) return null;
                const cx = PAD_LEFT + step * idx + step / 2;
                const cy = yForKcal(pt.activeKcal);
                return (
                  <Circle
                    key={`kcal-dot-${pt.date}`}
                    cx={cx}
                    cy={cy}
                    r={3.5}
                    fill={pt.isToday ? c.surface : c.fat}
                    stroke={pt.isToday ? c.fat : c.surface}
                    strokeWidth={1.75}
                  />
                );
              })
            : null}
        </Svg>
      </View>

      <View style={st.legendRow}>
        {summary.hasAnySteps ? (
          <View style={st.legendItem}>
            <View style={[st.legendSwatch, { backgroundColor: c.primary }]} />
            <Text variant="caption" color="textMuted">
              Steps (left)
            </Text>
          </View>
        ) : null}
        {summary.hasAnyActiveKcal ? (
          <View style={st.legendItem}>
            <View style={[st.legendLine, { backgroundColor: c.fat }]} />
            <Text variant="caption" color="textMuted">
              Active kcal (right)
            </Text>
          </View>
        ) : null}
        {summary.hasAnySteps ? (
          <View style={st.legendItem}>
            <View style={[st.legendDashed, { backgroundColor: c.primaryText }]} />
            <Text variant="caption" color="textMuted">
              8k Light/Mod
            </Text>
          </View>
        ) : null}
      </View>

      <Text variant="caption" color="textSubtle">
        {sourceLabel} · Tap Today for averages &amp; daily data
      </Text>

      <ActivityDetailsSheet
        visible={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        entries={entries}
        todayKey={todayKey}
        initialWindowDays={windowDays}
        sourceLabel={sourceLabel}
        activityLevelLabel={calibration ? ACTIVITY_LEVEL_META[calibration.suggestedLevel].label : null}
      />
    </Card>
  );
}
