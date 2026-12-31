import { useMemo, useState } from "react";
import { View } from "react-native";
import Svg, { G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import {
  ALCOHOL_KCAL_PER_GRAM,
  alcoholGramsToStandardDrinks,
  computeAlcoholFreeStreak,
  computeDailySeriesWithEma,
  DEFAULT_STANDARD_DRINK_GRAMS,
  formatKcal,
  parseDateKey,
  roundKcal,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type StandardDrinkGrams,
} from "@diana/contracts";
import { Badge, Card, Heading, Icon, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";
import { AlcoholHeatmapSheet } from "./AlcoholHeatmapSheet";
import { formatAlcoholGrams, formatDrinks, formatStreakDays } from "./alcoholHeatmap";
import { formatStreakStartSubtitle } from "./alcoholStreakStartHelpers";
import {
  EU_ALCOHOL_LOW_RISK_MEN_G,
  EU_ALCOHOL_LOW_RISK_WOMEN_G,
  evaluateAlcoholAvgEuBadge,
  evaluateAlcoholFreeDaysEuBadge,
  pickEuReferenceLabelSide,
} from "./euGuidelines";
import { topRoundedRectPath } from "./weeklyMacrosMath";

type AlcoholWindow = 7 | 30 | 90;

const WINDOW_OPTIONS: readonly AlcoholWindow[] = [7, 30, 90];
const CHART_HEIGHT = 132;
const PAD_TOP = 14;
const PAD_BOTTOM = 6;
const PAD_LEFT = 32;
const PAD_RIGHT = 6;

const useSt = themedStyles((c) => ({
  card: {
    gap: space.sm,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  headerBlock: {
    flex: 1,
    gap: 2,
  },
  segBar: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.sm,
    padding: 2,
    gap: 2,
  },
  segBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  segBtnActive: {
    backgroundColor: c.surface,
  },
  chartCard: {
    backgroundColor: c.page,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.xs,
  },
  chartWrap: {
    width: "100%",
    height: CHART_HEIGHT,
    overflow: "hidden",
  },
  bottomDateStrip: {
    flexDirection: "row",
    alignItems: "center",
  },
  bottomDateCell: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 4,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: "transparent",
  },
  bottomDateCellSelected: {
    backgroundColor: c.alcoholSoft,
    borderColor: c.alcohol,
  },
  axisTicksRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  statsGrid: {
    gap: space.xs,
  },
  statsRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  statBox: {
    flex: 1,
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    gap: 2,
  },
  statHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    columnGap: space.xs,
    rowGap: 2,
  },
  euBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  euFootnote: {
    fontSize: 10,
    lineHeight: 14,
  },
  statSubtitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  statSubtitleText: {
    flex: 1,
  },
}));

function formatInspectorDate(dateKey: DateKey, windowDays: AlcoholWindow): string {
  const d = parseDateKey(dateKey);
  const weekday = d.toLocaleDateString("en-GB", { weekday: "short" });
  if (windowDays === 7) return weekday;
  const day = d.getDate();
  const month = d.toLocaleDateString("en-GB", { month: "short" });
  return `${weekday}, ${day} ${month}`;
}

function formatShortDate(dateKey: DateKey): string {
  const d = parseDateKey(dateKey);
  const day = d.getDate();
  const month = d.toLocaleDateString("en-GB", { month: "short" });
  return `${day} ${month}`;
}

export function AlcoholTrendCard({
  entries,
  endDateKey,
  dayFlags,
  standardDrinkGrams = DEFAULT_STANDARD_DRINK_GRAMS,
  alcoholTrackingStartDate,
  onSelectDate,
  onPressStreakStart,
}: {
  entries: readonly FoodEntry[];
  endDateKey: DateKey;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  standardDrinkGrams?: StandardDrinkGrams;
  alcoholTrackingStartDate?: DateKey | null;
  onSelectDate?: (date: DateKey) => void;
  onPressStreakStart: () => void;
}) {
  const st = useSt();
  const c = useColors();
  const [windowDays, setWindowDays] = useState<AlcoholWindow>(30);
  const [selection, setSelection] = useState<{ anchor: DateKey; window: AlcoholWindow; idx: number } | null>(null);
  const [chartWidth, setChartWidth] = useState(300);
  const [heatmapOpen, setHeatmapOpen] = useState(false);

  const trend = useMemo(
    () => computeDailySeriesWithEma(entries, endDateKey, windowDays, 7, dayFlags),
    [entries, endDateKey, windowDays, dayFlags],
  );

  const alcoholStreak = useMemo(
    () => computeAlcoholFreeStreak(entries, dayFlags, endDateKey, alcoholTrackingStartDate),
    [entries, dayFlags, endDateKey, alcoholTrackingStartDate],
  );

  const fallbackIdx = useMemo(() => {
    for (let i = trend.points.length - 1; i >= 0; i -= 1) {
      if ((trend.points[i]?.alcohol ?? 0) > 0) return i;
    }
    return Math.max(0, trend.points.length - 1);
  }, [trend.points]);

  const rawIdx =
    selection && selection.anchor === endDateKey && selection.window === windowDays ? selection.idx : fallbackIdx;
  const safeIdx = Math.max(0, Math.min(trend.points.length - 1, rawIdx));
  const selectedPoint = trend.points[safeIdx];

  const scale = useMemo(() => {
    let peak = 20;
    for (const pt of trend.points) {
      if (pt.alcohol > peak) peak = pt.alcohol;
    }
    const step = peak <= 30 ? 5 : 10;
    const maxY = Math.max(step * 2, Math.ceil((peak * 1.12) / step) * step);
    return { maxY, midY: Math.round(maxY / 2) };
  }, [trend.points]);

  const dayMeta7 = useMemo(() => {
    if (windowDays !== 7) return [];
    return trend.points.map((pt) => {
      const d = parseDateKey(pt.dateKey);
      return {
        dateKey: pt.dateKey,
        weekdayShort: d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 3),
        dayNum: String(d.getDate()),
      };
    });
  }, [windowDays, trend.points]);

  const axisTicks = useMemo(() => {
    if (windowDays === 7 || trend.points.length === 0) return [];
    const lastIdx = trend.points.length - 1;
    const indices = [0, Math.round(lastIdx / 3), Math.round((2 * lastIdx) / 3), lastIdx];
    return indices.map((idx) => {
      const pt = trend.points[idx];
      return pt ? formatShortDate(pt.dateKey) : "";
    });
  }, [windowDays, trend.points]);

  const selectedSubtitle = useMemo(() => {
    if (!selectedPoint) return "No entries";
    const dateLabel = formatInspectorDate(selectedPoint.dateKey, windowDays);
    if (selectedPoint.alcohol <= 0) {
      return selectedPoint.hasEntries ? `${dateLabel} · 0 g (alcohol-free)` : `${dateLabel} · No entries`;
    }
    const drinks = alcoholGramsToStandardDrinks(selectedPoint.alcohol, standardDrinkGrams);
    const kcal = roundKcal(selectedPoint.alcohol * ALCOHOL_KCAL_PER_GRAM);
    return `${dateLabel} · ${formatAlcoholGrams(selectedPoint.alcohol)} g · ${formatDrinks(drinks)} · ${formatKcal(kcal)} kcal`;
  }, [selectedPoint, windowDays, standardDrinkGrams]);

  const totalDrinks = alcoholGramsToStandardDrinks(trend.totalAlcohol, standardDrinkGrams);
  const alcoholFreeDays = Math.max(0, trend.loggedDays - trend.alcoholDays);
  const avgAlcoholKcal = roundKcal(trend.avgAlcohol * ALCOHOL_KCAL_PER_GRAM);
  const rawAvgAlcohol = trend.loggedDays > 0 ? trend.totalAlcohol / trend.loggedDays : 0;
  const avgEuBadge = evaluateAlcoholAvgEuBadge(rawAvgAlcohol, trend.loggedDays);
  const freeDaysEuBadge = evaluateAlcoholFreeDaysEuBadge(alcoholFreeDays, trend.loggedDays);

  const plotW = Math.max(120, chartWidth - PAD_LEFT - PAD_RIGHT);
  const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const step = plotW / Math.max(1, trend.points.length);
  const barW =
    windowDays === 7
      ? Math.min(26, step * 0.56)
      : windowDays === 30
        ? Math.max(4, step * 0.64)
        : Math.max(2, step * 0.72);
  const barRadius = windowDays === 7 ? 4 : windowDays === 30 ? 2 : 1;
  const baseY = PAD_TOP + plotH;
  const yFor = (val: number) => PAD_TOP + plotH - (Math.max(0, Math.min(scale.maxY, val)) / scale.maxY) * plotH;
  const ticks = [0, scale.midY, scale.maxY];
  const showDualEuLines = scale.maxY <= 60;
  const euMenY = yFor(EU_ALCOHOL_LOW_RISK_MEN_G);
  const euWomenY = yFor(EU_ALCOHOL_LOW_RISK_WOMEN_G);
  const euMenLabelW = showDualEuLines ? 40 : 44;
  const euWomenLabelW = 38;
  const euLabelSide = pickEuReferenceLabelSide(
    trend.points.map((pt) => pt.alcohol),
    plotW,
    barW,
    euMenLabelW,
    showDualEuLines ? EU_ALCOHOL_LOW_RISK_WOMEN_G : EU_ALCOHOL_LOW_RISK_MEN_G,
  );
  const euLabelAnchor = euLabelSide === "left" ? "start" : "end";
  const euLabelTextX = euLabelSide === "left" ? PAD_LEFT + 4 : PAD_LEFT + plotW - 3;
  const euMenPillX = euLabelSide === "left" ? PAD_LEFT + 1 : PAD_LEFT + plotW - (euMenLabelW + 1);
  const euWomenPillX = euLabelSide === "left" ? PAD_LEFT + 1 : PAD_LEFT + plotW - (euWomenLabelW + 1);

  const handleSelectIdx = (idx: number) => {
    setSelection({ anchor: endDateKey, window: windowDays, idx });
  };

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <Tappable
          label={selectedPoint && onSelectDate ? `${selectedSubtitle}. Open in Food Log` : selectedSubtitle}
          disabled={!selectedPoint || !onSelectDate}
          onPress={() => {
            if (selectedPoint && onSelectDate) onSelectDate(selectedPoint.dateKey);
          }}
          style={st.headerBlock}
        >
          <Heading level={3}>Alcohol</Heading>
          <Text variant="caption" color={selectedPoint && selectedPoint.alcohol > 0 ? "alcohol" : "textMuted"} tabular>
            {selectedSubtitle}
          </Text>
        </Tappable>

        <View style={st.segBar}>
          {WINDOW_OPTIONS.map((w) => {
            const active = windowDays === w;
            return (
              <Tappable
                key={w}
                label={`Show ${w}-day alcohol trend`}
                selected={active}
                onPress={() => {
                  setWindowDays(w);
                  setSelection(null);
                }}
                style={[st.segBtn, active ? st.segBtnActive : null]}
              >
                <Text variant="caption" style={{ fontWeight: "700" }} color={active ? "alcohol" : "textMuted"}>
                  {w}d
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      <View style={st.chartCard}>
        <View
          style={st.chartWrap}
          onLayout={(e) => {
            const w = Math.floor(e.nativeEvent.layout.width);
            if (w > 80 && Math.abs(w - chartWidth) > 2) setChartWidth(w);
          }}
        >
          <Svg width={chartWidth} height={CHART_HEIGHT}>
            {ticks.map((tick) => {
              const y = yFor(tick);
              return (
                <G key={tick}>
                  <Line
                    x1={PAD_LEFT}
                    y1={y}
                    x2={PAD_LEFT + plotW}
                    y2={y}
                    stroke={c.border}
                    strokeOpacity={tick === 0 ? 0.9 : 0.45}
                    strokeWidth={1}
                  />
                  <SvgText x={PAD_LEFT - 6} y={y + 3} fontSize={9.5} fill={c.textSubtle} textAnchor="end">
                    {`${tick}g`}
                  </SvgText>
                </G>
              );
            })}

            {showDualEuLines ? (
              <Rect
                x={PAD_LEFT}
                y={euMenY}
                width={plotW}
                height={Math.max(0, euWomenY - euMenY)}
                fill={c.warning}
                fillOpacity={0.06}
              />
            ) : null}

            {trend.points.length > 0 ? (
              <Rect
                x={PAD_LEFT + step * safeIdx + 1}
                y={PAD_TOP - 2}
                width={Math.max(4, step - 2)}
                height={plotH + 4}
                rx={windowDays === 7 ? 6 : 3}
                fill={c.alcohol}
                fillOpacity={0.1}
                stroke={c.alcohol}
                strokeOpacity={0.35}
                strokeWidth={1}
              />
            ) : null}

            {showDualEuLines ? (
              <G>
                <Line
                  x1={PAD_LEFT}
                  y1={euWomenY}
                  x2={PAD_LEFT + plotW}
                  y2={euWomenY}
                  stroke={c.success}
                  strokeOpacity={0.75}
                  strokeWidth={1}
                  strokeDasharray="3,3"
                />
                <Rect
                  x={euWomenPillX}
                  y={euWomenY - 12}
                  width={euWomenLabelW}
                  height={11}
                  rx={3}
                  fill={c.page}
                  fillOpacity={0.88}
                />
                <SvgText
                  x={euLabelTextX}
                  y={euWomenY - 3.5}
                  fontSize={8.5}
                  fontWeight="600"
                  fill={c.success}
                  textAnchor={euLabelAnchor}
                >
                  10g (F)
                </SvgText>
              </G>
            ) : null}

            <G>
              <Line
                x1={PAD_LEFT}
                y1={euMenY}
                x2={PAD_LEFT + plotW}
                y2={euMenY}
                stroke={c.warning}
                strokeOpacity={0.8}
                strokeWidth={1}
                strokeDasharray="4,3"
              />
              <Rect
                x={euMenPillX}
                y={Math.min(baseY - 13, euMenY - 12)}
                width={euMenLabelW}
                height={11}
                rx={3}
                fill={c.page}
                fillOpacity={0.88}
              />
              <SvgText
                x={euLabelTextX}
                y={Math.min(baseY - 4.5, euMenY - 3.5)}
                fontSize={8.5}
                fontWeight="600"
                fill={c.warning}
                textAnchor={euLabelAnchor}
              >
                {showDualEuLines ? "20g (M)" : "EU ≤20g"}
              </SvgText>
            </G>

            {trend.points.map((pt, idx) => {
              const cx = PAD_LEFT + step * idx + step / 2;
              const x = cx - barW / 2;
              const isSelected = idx === safeIdx;

              if (pt.alcohol <= 0) {
                return (
                  <Rect
                    key={pt.dateKey}
                    x={x}
                    y={baseY - 3}
                    width={barW}
                    height={3}
                    rx={1.5}
                    fill={c.borderStrong}
                    fillOpacity={isSelected ? 0.95 : 0.65}
                  />
                );
              }

              const rawY = yFor(pt.alcohol);
              const barH = Math.max(4, baseY - rawY);
              const barY = baseY - barH;
              return (
                <Path
                  key={pt.dateKey}
                  d={topRoundedRectPath(x, barY, barW, barH, barRadius)}
                  fill={c.alcohol}
                  fillOpacity={isSelected ? 1 : 0.62}
                />
              );
            })}
          </Svg>

          <View
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: PAD_LEFT,
              right: PAD_RIGHT,
              flexDirection: "row",
            }}
          >
            {trend.points.map((pt, idx) => {
              const isSelected = idx === safeIdx;
              const label =
                pt.alcohol > 0
                  ? `${formatInspectorDate(pt.dateKey, windowDays)}, ${formatAlcoholGrams(pt.alcohol)} grams alcohol`
                  : pt.hasEntries
                    ? `${formatInspectorDate(pt.dateKey, windowDays)}, alcohol-free`
                    : `${formatInspectorDate(pt.dateKey, windowDays)}, no entries`;
              return (
                <Tappable
                  key={`alc-hit-${pt.dateKey}`}
                  label={label}
                  selected={isSelected}
                  onPress={() => handleSelectIdx(idx)}
                  style={{ flex: 1 }}
                >
                  <View />
                </Tappable>
              );
            })}
          </View>
        </View>

        {windowDays === 7 ? (
          <View style={[st.bottomDateStrip, { paddingLeft: PAD_LEFT, paddingRight: PAD_RIGHT }]}>
            {dayMeta7.map((d, idx) => {
              const isSelected = idx === safeIdx;
              return (
                <Tappable
                  key={`alc-day-${d.dateKey}`}
                  label={`Select ${d.weekdayShort} ${d.dayNum}`}
                  selected={isSelected}
                  onPress={() => handleSelectIdx(idx)}
                  style={[st.bottomDateCell, isSelected ? st.bottomDateCellSelected : null]}
                >
                  <Text variant="caption" color={isSelected ? "alcohol" : "textMuted"}>
                    {d.weekdayShort}
                  </Text>
                  <Text variant="caption" color={isSelected ? "alcohol" : "textSubtle"} tabular>
                    {d.dayNum}
                  </Text>
                </Tappable>
              );
            })}
          </View>
        ) : (
          <View style={[st.axisTicksRow, { paddingLeft: PAD_LEFT, paddingRight: PAD_RIGHT }]}>
            {axisTicks.map((tick, idx) => (
              <Text key={`${tick}-${idx}`} variant="caption" color="textSubtle" tabular>
                {tick}
              </Text>
            ))}
          </View>
        )}
      </View>

      <View style={st.statsGrid}>
        <View style={st.statsRow}>
          <View style={st.statBox}>
            <Text variant="bodyStrong" color={trend.totalAlcohol > 0 ? "alcohol" : "text"} tabular>
              {formatAlcoholGrams(trend.totalAlcohol)} g
            </Text>
            <Text variant="caption" color="textSubtle" numberOfLines={1} tabular>
              {formatDrinks(totalDrinks)} ({windowDays}d)
            </Text>
          </View>

          <View style={st.statBox}>
            <View style={st.statHeaderRow}>
              <Text variant="bodyStrong" tabular>
                {formatAlcoholGrams(trend.avgAlcohol)} g/d
              </Text>
              {avgEuBadge ? <Badge label={avgEuBadge.label} tone={avgEuBadge.tone} style={st.euBadge} /> : null}
            </View>
            <Text variant="caption" color="textSubtle" numberOfLines={1} tabular>
              Avg ({formatKcal(avgAlcoholKcal)} kcal/d)
            </Text>
          </View>
        </View>

        <View style={st.statsRow}>
          <View style={st.statBox}>
            <View style={st.statHeaderRow}>
              <Text variant="bodyStrong" tabular>
                {trend.loggedDays > 0 ? `${alcoholFreeDays} / ${trend.loggedDays}` : "—"}
              </Text>
              {freeDaysEuBadge ? (
                <Badge label={freeDaysEuBadge.label} tone={freeDaysEuBadge.tone} style={st.euBadge} />
              ) : null}
            </View>
            <Text variant="caption" color="textSubtle" numberOfLines={1}>
              Alcohol-free days ({windowDays}d)
            </Text>
          </View>

          <Tappable
            label={`${
              alcoholStreak.effectiveStartDate !== null ? formatStreakDays(alcoholStreak.longestStreak) : "No streak"
            }. ${formatStreakStartSubtitle(alcoholStreak.effectiveStartDate, endDateKey)}. Open alcohol calendar`}
            onPress={() => setHeatmapOpen(true)}
            style={st.statBox}
          >
            <Text variant="bodyStrong" tabular>
              {alcoholStreak.effectiveStartDate !== null ? formatStreakDays(alcoholStreak.longestStreak) : "—"}
            </Text>
            <View style={st.statSubtitleRow}>
              <Text variant="caption" color="textSubtle" numberOfLines={2} style={st.statSubtitleText}>
                {formatStreakStartSubtitle(alcoholStreak.effectiveStartDate, endDateKey)}
              </Text>
              <Icon name="chevronRight" size={14} color="textSubtle" />
            </View>
          </Tappable>
        </View>
      </View>

      <Text variant="caption" color="textSubtle" style={st.euFootnote}>
        WHO/EU: no safe level (0 g ideal) · EU low-risk ≤10 g/d (F) / ≤20 g/d (M) · ≥2 alcohol-free d/wk
      </Text>

      <AlcoholHeatmapSheet
        visible={heatmapOpen}
        onClose={() => setHeatmapOpen(false)}
        entries={entries}
        dayFlags={dayFlags}
        endDateKey={endDateKey}
        standardDrinkGrams={standardDrinkGrams}
        alcoholStreak={alcoholStreak}
        onSelectDate={onSelectDate}
        onPressStreakStart={onPressStreakStart}
      />
    </Card>
  );
}
