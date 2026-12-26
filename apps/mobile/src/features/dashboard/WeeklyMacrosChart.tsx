import { useMemo, useState } from "react";
import { View } from "react-native";
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import {
  computeDailySeriesWithEma,
  computeMacroCompliance,
  formatGrams,
  formatKcal,
  parseDateKey,
  type ComplianceStatus,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type MacroMetricCompliance,
} from "@diana/contracts";
import { Card, Heading, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";
import { computeEnergySplit, computeMacroRowScale, computeTargetBand, type MacroKind } from "./weeklyMacrosMath";

type MacroGraphMode = "rows" | "stacked";

const ROW_CHART_HEIGHT = 96;
const ROW_PAD_TOP = 12;
const ROW_PAD_BOTTOM = 6;
const ROW_PAD_LEFT = 32;
const ROW_PAD_RIGHT = 6;

const STACK_CHART_HEIGHT = 212;
const STACK_PAD_TOP = 24;
const STACK_PAD_BOTTOM = 8;
const STACK_PAD_LEFT = 36;
const STACK_PAD_RIGHT = 6;

const useSt = themedStyles((c) => ({
  card: {
    gap: space.md,
  },
  headerBlock: {
    gap: 2,
  },
  modeBar: {
    flexDirection: "row",
    backgroundColor: c.page,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    padding: 3,
    gap: 3,
  },
  modeBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    borderRadius: radius.sm,
  },
  modeBtnActive: {
    backgroundColor: c.surfaceMuted,
  },
  summaryBox: {
    backgroundColor: c.page,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.sm,
  },
  summaryTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  summaryDateWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 1,
  },
  todayPill: {
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    borderRadius: radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  kcalPill: {
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  summaryMacroRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  summaryMacroPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 4,
  },
  summaryMacroLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: radius.pill,
  },
  topDayStrip: {
    flexDirection: "row",
    alignItems: "center",
  },
  topDayCell: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 4,
    borderRadius: radius.sm,
    gap: 2,
  },
  topDayCellSelected: {
    backgroundColor: c.primarySoft,
  },
  topDayDot: {
    width: 4,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: c.primary,
  },
  rowsStack: {
    gap: space.sm,
  },
  rowCard: {
    backgroundColor: c.page,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.xs,
  },
  rowHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  rowHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
  },
  avgPill: {
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  compliancePill: {
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  rowChartWrap: {
    width: "100%",
    height: ROW_CHART_HEIGHT,
    overflow: "hidden",
  },
  legendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  legendPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: c.page,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  stackChartWrap: {
    width: "100%",
    height: STACK_CHART_HEIGHT,
    overflow: "hidden",
  },
  caption: {
    textAlign: "center",
    paddingHorizontal: space.xs,
  },
  bottomDateStrip: {
    flexDirection: "row",
    alignItems: "center",
  },
  bottomDateCell: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 5,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: "transparent",
  },
  bottomDateCellSelected: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
}));

function formatSelectedDate(dateKey: DateKey): string {
  const d = parseDateKey(dateKey);
  const weekday = d.toLocaleDateString("en-GB", { weekday: "short" });
  const day = d.getDate();
  const month = d.toLocaleDateString("en-GB", { month: "short" });
  return `${weekday}, ${day} ${month}`;
}

function topRoundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0 || w <= 0) return "";
  const cr = Math.min(r, w / 2, h);
  return [
    `M ${x} ${y + h}`,
    `L ${x} ${y + cr}`,
    `Q ${x} ${y} ${x + cr} ${y}`,
    `L ${x + w - cr} ${y}`,
    `Q ${x + w} ${y} ${x + w} ${y + cr}`,
    `L ${x + w} ${y + h}`,
    "Z",
  ].join(" ");
}

export function WeeklyMacrosChart({
  entries,
  targets,
  endDateKey,
  dayFlags,
  onSelectDate,
}: {
  entries: readonly FoodEntry[];
  targets: DailyTargets;
  endDateKey: DateKey;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  onSelectDate?: (date: DateKey) => void;
}) {
  const st = useSt();
  const c = useColors();
  const [mode, setMode] = useState<MacroGraphMode>("rows");
  const [selection, setSelection] = useState<{ anchor: DateKey; idx: number }>({ anchor: endDateKey, idx: 6 });
  const [rowChartWidth, setRowChartWidth] = useState(300);
  const [stackChartWidth, setStackChartWidth] = useState(320);

  const selectedIdx = selection.anchor === endDateKey ? selection.idx : 6;

  const trend = useMemo(
    () => computeDailySeriesWithEma(entries, endDateKey, 7, 7, dayFlags),
    [entries, endDateKey, dayFlags],
  );
  const compliance = useMemo(
    () => computeMacroCompliance(entries, targets, endDateKey, 7, dayFlags),
    [entries, targets, endDateKey, dayFlags],
  );

  const safeIdx = Math.max(0, Math.min(trend.points.length - 1, selectedIdx));
  const selectedPoint = trend.points[safeIdx];
  const isSelectedToday = selectedPoint?.dateKey === endDateKey;

  const selectedDayKcal = selectedPoint
    ? Math.round(
        selectedPoint.kcal > 0
          ? selectedPoint.kcal
          : computeEnergySplit(selectedPoint.protein, selectedPoint.fat, selectedPoint.carbs).totalKcal,
      )
    : 0;

  const selectedStatuses: Record<MacroKind, ComplianceStatus> = {
    protein: compliance.protein.days[safeIdx]?.status ?? "empty",
    fat: compliance.fat.days[safeIdx]?.status ?? "empty",
    carbs: compliance.carbs.days[safeIdx]?.status ?? "empty",
  };

  const dayMeta = useMemo(
    () =>
      trend.points.map((pt) => {
        const d = parseDateKey(pt.dateKey);
        const weekdayShort = d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 3);
        return {
          dateKey: pt.dateKey,
          initial: weekdayShort.slice(0, 1).toUpperCase(),
          weekdayShort,
          dayNum: String(d.getDate()),
        };
      }),
    [trend.points],
  );

  const macroRows: readonly {
    kind: MacroKind;
    shortLabel: string;
    label: string;
    color: string;
    target: number;
    values: number[];
    metric: MacroMetricCompliance;
  }[] = useMemo(
    () => [
      {
        kind: "protein",
        shortLabel: "P",
        label: "Protein",
        color: c.protein,
        target: targets.protein,
        values: trend.points.map((p) => p.protein),
        metric: compliance.protein,
      },
      {
        kind: "fat",
        shortLabel: "F",
        label: "Fat",
        color: c.fat,
        target: targets.fat,
        values: trend.points.map((p) => p.fat),
        metric: compliance.fat,
      },
      {
        kind: "carbs",
        shortLabel: "C",
        label: "Carbs",
        color: c.carbs,
        target: targets.carbs,
        values: trend.points.map((p) => p.carbs),
        metric: compliance.carbs,
      },
    ],
    [c.protein, c.fat, c.carbs, targets.protein, targets.fat, targets.carbs, trend.points, compliance],
  );

  const handleDayPress = (idx: number) => {
    setSelection({ anchor: endDateKey, idx });
  };

  const handleOpenSelectedDay = () => {
    if (selectedPoint && onSelectDate) {
      onSelectDate(selectedPoint.dateKey);
    }
  };

  const activePadLeft = mode === "rows" ? ROW_PAD_LEFT + space.sm : STACK_PAD_LEFT;
  const activePadRight = mode === "rows" ? ROW_PAD_RIGHT + space.sm : STACK_PAD_RIGHT;

  return (
    <Card style={st.card}>
      <View style={st.headerBlock}>
        <Heading level={3}>Last 7d Macros</Heading>
        <Text variant="caption" color="textMuted">
          Daily Protein, Fat & Carbs (grams)
        </Text>
      </View>

      <View style={st.modeBar}>
        {(
          [
            { id: "rows", label: "Rows" },
            { id: "stacked", label: "Stacked (%)" },
          ] as const
        ).map((opt) => {
          const active = mode === opt.id;
          return (
            <Tappable
              key={opt.id}
              label={`Switch macro chart to ${opt.label}`}
              selected={active}
              onPress={() => setMode(opt.id)}
              style={[st.modeBtn, active ? st.modeBtnActive : null]}
            >
              <Text variant="smallStrong" color={active ? "primaryText" : "textMuted"}>
                {opt.label}
              </Text>
            </Tappable>
          );
        })}
      </View>

      {selectedPoint ? (
        <Tappable
          label={`Open ${selectedPoint.dateKey} in Food Log`}
          onPress={handleOpenSelectedDay}
          disabled={!onSelectDate}
          style={st.summaryBox}
        >
          <View style={st.summaryTop}>
            <View style={st.summaryDateWrap}>
              <Text variant="bodyStrong">{formatSelectedDate(selectedPoint.dateKey)}</Text>
              {isSelectedToday ? (
                <View style={st.todayPill}>
                  <Text variant="caption" color="primaryText">
                    TODAY
                  </Text>
                </View>
              ) : null}
            </View>
            <View style={st.kcalPill}>
              <Text variant="smallStrong" color="primaryText" tabular>
                {formatKcal(selectedDayKcal)} kcal
              </Text>
            </View>
          </View>

          <View style={st.summaryMacroRow}>
            {(
              [
                { kind: "protein", label: "P", value: selectedPoint.protein, color: c.protein },
                { kind: "fat", label: "F", value: selectedPoint.fat, color: c.fat },
                { kind: "carbs", label: "C", value: selectedPoint.carbs, color: c.carbs },
              ] as const
            ).map((item) => {
              const status = selectedStatuses[item.kind];
              const isHit = status === "hit";
              return (
                <View key={item.kind} style={st.summaryMacroPill}>
                  <View style={st.summaryMacroLeft}>
                    <View style={[st.dot, { backgroundColor: item.color }]} />
                    <Text variant="caption" color={item.kind}>
                      {item.label}
                    </Text>
                  </View>
                  <Text variant="smallStrong" color={isHit ? "primaryText" : "text"} tabular>
                    {formatGrams(item.value)}g{isHit ? " ✓" : ""}
                  </Text>
                </View>
              );
            })}
          </View>
        </Tappable>
      ) : null}

      <View style={[st.topDayStrip, { paddingLeft: activePadLeft, paddingRight: activePadRight }]}>
        {dayMeta.map((d, idx) => {
          const isSelected = idx === safeIdx;
          return (
            <Tappable
              key={`top-${d.dateKey}`}
              label={`Select ${d.weekdayShort} ${d.dayNum}`}
              selected={isSelected}
              onPress={() => handleDayPress(idx)}
              style={[st.topDayCell, isSelected ? st.topDayCellSelected : null]}
            >
              <Text variant="caption" color={isSelected ? "primaryText" : "textMuted"}>
                {d.initial}
              </Text>
              <View style={[st.topDayDot, { opacity: isSelected ? 1 : 0 }]} />
            </Tappable>
          );
        })}
      </View>

      {mode === "rows" ? (
        <>
          <View style={st.rowsStack}>
            {macroRows.map((row) => {
              const scale = computeMacroRowScale(row.kind, row.values, row.target);
              const band = computeTargetBand(row.kind, row.target, scale.maxY);
              const plotW = Math.max(120, rowChartWidth - ROW_PAD_LEFT - ROW_PAD_RIGHT);
              const plotH = ROW_CHART_HEIGHT - ROW_PAD_TOP - ROW_PAD_BOTTOM;
              const step = plotW / Math.max(1, trend.points.length);
              const barW = Math.min(24, step * 0.56);
              const yFor = (val: number) =>
                ROW_PAD_TOP + plotH - (Math.max(0, Math.min(scale.maxY, val)) / scale.maxY) * plotH;
              const baseY = ROW_PAD_TOP + plotH;
              const ticks = [0, scale.midY, scale.maxY];
              const bandTopY = yFor(band.high);
              const bandBottomY = yFor(band.low);
              const targetY = yFor(row.target);

              return (
                <View key={row.kind} style={st.rowCard}>
                  <View style={st.rowHeader}>
                    <View style={st.rowHeaderLeft}>
                      <View style={[st.dot, { backgroundColor: row.color }]} />
                      <Text variant="smallStrong">{row.label}</Text>
                      <View style={st.avgPill}>
                        <Text variant="caption" color="textMuted" tabular>
                          Avg {row.shortLabel}{" "}
                          <Text variant="caption" color="text" tabular>
                            {formatGrams(row.metric.avg)}
                          </Text>{" "}
                          / {formatGrams(row.target)}g
                        </Text>
                      </View>
                    </View>
                    <View style={st.compliancePill}>
                      <Text variant="caption" color="primaryText" tabular>
                        {row.metric.compliantDays}/{compliance.windowDays}d · {row.metric.compliancePct}%
                      </Text>
                    </View>
                  </View>

                  <View
                    style={st.rowChartWrap}
                    onLayout={(e) => {
                      const w = Math.floor(e.nativeEvent.layout.width);
                      if (w > 80 && Math.abs(w - rowChartWidth) > 2) setRowChartWidth(w);
                    }}
                  >
                    <Svg width={rowChartWidth} height={ROW_CHART_HEIGHT}>
                      {/* Target band */}
                      {row.target > 0 ? (
                        <G>
                          <Rect
                            x={ROW_PAD_LEFT}
                            y={bandTopY}
                            width={plotW}
                            height={Math.max(0, bandBottomY - bandTopY)}
                            fill={c.primary}
                            fillOpacity={0.14}
                          />
                          <Line
                            x1={ROW_PAD_LEFT}
                            y1={bandTopY}
                            x2={ROW_PAD_LEFT + plotW}
                            y2={bandTopY}
                            stroke={c.primary}
                            strokeOpacity={0.28}
                            strokeWidth={1}
                          />
                          <Line
                            x1={ROW_PAD_LEFT}
                            y1={bandBottomY}
                            x2={ROW_PAD_LEFT + plotW}
                            y2={bandBottomY}
                            stroke={c.primary}
                            strokeOpacity={0.28}
                            strokeWidth={1}
                          />
                        </G>
                      ) : null}

                      {/* Grid lines & Y-axis ticks */}
                      {ticks.map((tick) => {
                        const y = yFor(tick);
                        return (
                          <G key={tick}>
                            <Line
                              x1={ROW_PAD_LEFT}
                              y1={y}
                              x2={ROW_PAD_LEFT + plotW}
                              y2={y}
                              stroke={c.border}
                              strokeOpacity={tick === 0 ? 0.9 : 0.45}
                              strokeWidth={1}
                            />
                            <SvgText x={ROW_PAD_LEFT - 6} y={y + 3} fontSize={9.5} fill={c.textSubtle} textAnchor="end">
                              {tick}
                            </SvgText>
                          </G>
                        );
                      })}

                      {/* Selected column highlight */}
                      <Rect
                        x={ROW_PAD_LEFT + step * safeIdx + 1}
                        y={ROW_PAD_TOP - 2}
                        width={Math.max(4, step - 2)}
                        height={plotH + 4}
                        rx={6}
                        fill={c.primary}
                        fillOpacity={0.08}
                        stroke={c.primary}
                        strokeOpacity={0.35}
                        strokeWidth={1}
                      />

                      {/* Dashed target line */}
                      {row.target > 0 ? (
                        <Line
                          x1={ROW_PAD_LEFT}
                          y1={targetY}
                          x2={ROW_PAD_LEFT + plotW}
                          y2={targetY}
                          stroke={c.primary}
                          strokeOpacity={0.75}
                          strokeWidth={1}
                          strokeDasharray="3,3"
                        />
                      ) : null}

                      {/* Bars */}
                      {row.values.map((val, idx) => {
                        const cx = ROW_PAD_LEFT + step * idx + step / 2;
                        const x = cx - barW / 2;
                        const isSelected = idx === safeIdx;
                        const status = row.metric.days[idx]?.status ?? "empty";
                        const isOutOfBand = status === "under" || status === "over";
                        const y = yFor(val);
                        const h = Math.max(0, baseY - y);

                        if (val <= 0) {
                          return (
                            <Rect key={idx} x={x} y={baseY - 2} width={barW} height={2} rx={1} fill={c.borderStrong} />
                          );
                        }

                        if (!isSelected && isOutOfBand) {
                          return (
                            <G key={idx}>
                              <Path
                                d={topRoundedRectPath(x, y, barW, Math.max(3, h), 4)}
                                fill={row.color}
                                fillOpacity={0.22}
                                stroke={row.color}
                                strokeOpacity={0.6}
                                strokeWidth={1}
                              />
                              <Circle cx={cx} cy={Math.max(4, y - 5)} r={2.2} fill={row.color} fillOpacity={0.85} />
                            </G>
                          );
                        }

                        return (
                          <Path
                            key={idx}
                            d={topRoundedRectPath(x, y, barW, Math.max(3, h), 4)}
                            fill={row.color}
                            fillOpacity={isSelected ? 1 : 0.48}
                          />
                        );
                      })}
                    </Svg>

                    <View
                      style={{
                        position: "absolute",
                        top: 0,
                        bottom: 0,
                        left: ROW_PAD_LEFT,
                        right: ROW_PAD_RIGHT,
                        flexDirection: "row",
                      }}
                    >
                      {dayMeta.map((d, idx) => (
                        <Tappable
                          key={`hit-${row.kind}-${d.dateKey}`}
                          label={`Select ${d.weekdayShort} ${d.dayNum} ${row.label}`}
                          onPress={() => handleDayPress(idx)}
                          style={{ flex: 1 }}
                        >
                          <View />
                        </Tappable>
                      ))}
                    </View>
                  </View>
                </View>
              );
            })}
          </View>

          <Text variant="caption" color="textMuted" style={st.caption}>
            Each macro uses its own Y-axis scale with a{" "}
            <Text variant="caption" color="primaryText">
              shaded green target band
            </Text>{" "}
            so daily Fat swings stand out clearly.
          </Text>
        </>
      ) : (
        <>
          <View style={st.legendRow}>
            {(
              [
                { label: "Protein (4 kcal/g)", color: c.protein },
                { label: "Fat (9 kcal/g)", color: c.fat },
                { label: "Carbs (4 kcal/g)", color: c.carbs },
              ] as const
            ).map((item) => (
              <View key={item.label} style={st.legendPill}>
                <View style={[st.dot, { backgroundColor: item.color }]} />
                <Text variant="caption" color="textBody">
                  {item.label}
                </Text>
              </View>
            ))}
          </View>

          <View
            style={st.stackChartWrap}
            onLayout={(e) => {
              const w = Math.floor(e.nativeEvent.layout.width);
              if (w > 80 && Math.abs(w - stackChartWidth) > 2) setStackChartWidth(w);
            }}
          >
            {(() => {
              const plotW = Math.max(120, stackChartWidth - STACK_PAD_LEFT - STACK_PAD_RIGHT);
              const plotH = STACK_CHART_HEIGHT - STACK_PAD_TOP - STACK_PAD_BOTTOM;
              const step = plotW / Math.max(1, trend.points.length);
              const barW = Math.min(28, step * 0.62);
              const baseY = STACK_PAD_TOP + plotH;
              const yForPct = (pct: number) => STACK_PAD_TOP + plotH - (pct / 100) * plotH;
              const pctTicks = [0, 50, 100];

              return (
                <>
                  <Svg width={stackChartWidth} height={STACK_CHART_HEIGHT}>
                    {pctTicks.map((pct) => {
                      const y = yForPct(pct);
                      return (
                        <G key={pct}>
                          <Line
                            x1={STACK_PAD_LEFT}
                            y1={y}
                            x2={STACK_PAD_LEFT + plotW}
                            y2={y}
                            stroke={c.border}
                            strokeOpacity={pct === 0 ? 0.9 : 0.45}
                            strokeWidth={1}
                          />
                          <SvgText x={STACK_PAD_LEFT - 6} y={y + 3} fontSize={9.5} fill={c.textSubtle} textAnchor="end">
                            {pct}%
                          </SvgText>
                        </G>
                      );
                    })}

                    {/* Selected column frame */}
                    <Rect
                      x={STACK_PAD_LEFT + step * safeIdx + 1}
                      y={2}
                      width={Math.max(4, step - 2)}
                      height={STACK_CHART_HEIGHT - 4}
                      rx={6}
                      fill={c.primary}
                      fillOpacity={0.08}
                      stroke={c.primary}
                      strokeOpacity={0.35}
                      strokeWidth={1}
                    />

                    {trend.points.map((pt, idx) => {
                      const cx = STACK_PAD_LEFT + step * idx + step / 2;
                      const x = cx - barW / 2;
                      const isSelected = idx === safeIdx;
                      const split = computeEnergySplit(pt.protein, pt.fat, pt.carbs);
                      const displayKcal = Math.round(pt.kcal > 0 ? pt.kcal : split.totalKcal);
                      const fillOpacity = isSelected ? 1 : 0.48;

                      const hP = split.totalKcal > 0 ? (split.proteinKcal / split.totalKcal) * plotH : 0;
                      const hF = split.totalKcal > 0 ? (split.fatKcal / split.totalKcal) * plotH : 0;
                      const hC = split.totalKcal > 0 ? Math.max(0, plotH - hP - hF) : 0;

                      const yP = baseY - hP;
                      const yF = yP - hF;
                      const yC = STACK_PAD_TOP;

                      return (
                        <G key={pt.dateKey}>
                          <SvgText
                            x={cx}
                            y={15}
                            fontSize={10}
                            fontWeight={isSelected ? "700" : "500"}
                            fill={isSelected ? c.primaryText : c.textMuted}
                            textAnchor="middle"
                          >
                            {displayKcal > 0 ? String(displayKcal) : "—"}
                          </SvgText>

                          {split.totalKcal > 0 ? (
                            <>
                              {/* Carbs (top) */}
                              {hC > 0 ? (
                                <Path
                                  d={topRoundedRectPath(x, yC, barW, hC, 4)}
                                  fill={c.carbs}
                                  fillOpacity={fillOpacity}
                                />
                              ) : null}

                              {/* Fat (middle, rounded top only if no carbs above) */}
                              {hF > 0 ? (
                                hC <= 0 ? (
                                  <Path
                                    d={topRoundedRectPath(x, yF, barW, hF, 4)}
                                    fill={c.fat}
                                    fillOpacity={fillOpacity}
                                  />
                                ) : (
                                  <Rect x={x} y={yF} width={barW} height={hF} fill={c.fat} fillOpacity={fillOpacity} />
                                )
                              ) : null}

                              {/* Protein (bottom, rounded top only if nothing above) */}
                              {hP > 0 ? (
                                hC <= 0 && hF <= 0 ? (
                                  <Path
                                    d={topRoundedRectPath(x, yP, barW, hP, 4)}
                                    fill={c.protein}
                                    fillOpacity={fillOpacity}
                                  />
                                ) : (
                                  <Rect
                                    x={x}
                                    y={yP}
                                    width={barW}
                                    height={hP}
                                    fill={c.protein}
                                    fillOpacity={fillOpacity}
                                  />
                                )
                              ) : null}

                              {/* Inside-bar % labels for the selected day */}
                              {isSelected ? (
                                <>
                                  {hC >= 16 && split.carbsPct > 0 ? (
                                    <SvgText
                                      x={cx}
                                      y={yC + hC / 2 + 3.5}
                                      fontSize={9.5}
                                      fontWeight="700"
                                      fill={c.onPrimary}
                                      textAnchor="middle"
                                    >
                                      {split.carbsPct}%
                                    </SvgText>
                                  ) : null}
                                  {hF >= 16 && split.fatPct > 0 ? (
                                    <SvgText
                                      x={cx}
                                      y={yF + hF / 2 + 3.5}
                                      fontSize={9.5}
                                      fontWeight="700"
                                      fill={c.onPrimary}
                                      textAnchor="middle"
                                    >
                                      {split.fatPct}%
                                    </SvgText>
                                  ) : null}
                                  {hP >= 16 && split.proteinPct > 0 ? (
                                    <SvgText
                                      x={cx}
                                      y={yP + hP / 2 + 3.5}
                                      fontSize={9.5}
                                      fontWeight="700"
                                      fill={c.onPrimary}
                                      textAnchor="middle"
                                    >
                                      {split.proteinPct}%
                                    </SvgText>
                                  ) : null}
                                </>
                              ) : null}
                            </>
                          ) : (
                            <Rect x={x} y={baseY - 2} width={barW} height={2} rx={1} fill={c.borderStrong} />
                          )}
                        </G>
                      );
                    })}
                  </Svg>

                  <View
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      left: STACK_PAD_LEFT,
                      right: STACK_PAD_RIGHT,
                      flexDirection: "row",
                    }}
                  >
                    {dayMeta.map((d, idx) => (
                      <Tappable
                        key={`stack-hit-${d.dateKey}`}
                        label={`Select ${d.weekdayShort} ${d.dayNum}`}
                        onPress={() => handleDayPress(idx)}
                        style={{ flex: 1 }}
                      >
                        <View />
                      </Tappable>
                    ))}
                  </View>
                </>
              );
            })()}
          </View>

          <Text variant="caption" color="textMuted" style={st.caption}>
            Energy split weighted by calories (
            <Text variant="caption" color="text">
              P×4, F×9, C×4
            </Text>
            ). Total kcal shown above each bar.
          </Text>
        </>
      )}

      <View style={[st.bottomDateStrip, { paddingLeft: activePadLeft, paddingRight: activePadRight }]}>
        {dayMeta.map((d, idx) => {
          const isSelected = idx === safeIdx;
          return (
            <Tappable
              key={`bottom-${d.dateKey}`}
              label={`Select ${d.weekdayShort} ${d.dayNum}`}
              selected={isSelected}
              onPress={() => handleDayPress(idx)}
              style={[st.bottomDateCell, isSelected ? st.bottomDateCellSelected : null]}
            >
              <Text variant="caption" color={isSelected ? "primaryText" : "textMuted"}>
                {d.weekdayShort}
              </Text>
              <Text variant="caption" color={isSelected ? "primaryText" : "textSubtle"} tabular>
                {d.dayNum}
              </Text>
            </Tappable>
          );
        })}
      </View>
    </Card>
  );
}
