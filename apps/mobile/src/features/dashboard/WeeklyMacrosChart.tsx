import { useMemo, useState } from "react";
import { View } from "react-native";
import Svg, { G, Line, Rect, Text as SvgText } from "react-native-svg";
import { computeDailySeriesWithEma, formatGrams, parseDateKey, type DateKey, type FoodEntry } from "@diana/contracts";
import { Badge, Card, Heading, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";

type MacroGraphMode = "grams" | "kcal-split";

const CHART_HEIGHT = 176;
const PAD_TOP = 16;
const PAD_BOTTOM = 26;
const PAD_LEFT = 36;
const PAD_RIGHT = 10;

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
  modeRow: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.sm,
    padding: 2,
    gap: 2,
  },
  modeBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.xs,
  },
  modeBtnActive: {
    backgroundColor: c.surface,
  },
  avgRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chartWrap: {
    width: "100%",
    height: CHART_HEIGHT,
    overflow: "hidden",
  },
}));

export function WeeklyMacrosChart({
  entries,
  endDateKey,
  onSelectDate,
}: {
  entries: readonly FoodEntry[];
  endDateKey: DateKey;
  onSelectDate?: (date: DateKey) => void;
}) {
  const st = useSt();
  const c = useColors();
  const [mode, setMode] = useState<MacroGraphMode>("grams");
  const [chartWidth, setChartWidth] = useState(320);

  const trend = useMemo(() => computeDailySeriesWithEma(entries, endDateKey, 7, 7), [entries, endDateKey]);

  const plotW = Math.max(120, chartWidth - PAD_LEFT - PAD_RIGHT);
  const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

  const maxY = useMemo(() => {
    if (mode === "grams") {
      let hi = 100;
      for (const p of trend.points) {
        hi = Math.max(hi, p.protein, p.fat, p.carbs);
      }
      return Math.ceil(hi / 50) * 50;
    }
    let hi = 1000;
    for (const p of trend.points) {
      const total = p.protein * 4 + p.fat * 9 + p.carbs * 4;
      if (total > hi) hi = total;
    }
    return Math.ceil(hi / 250) * 250;
  }, [trend.points, mode]);

  const yFor = (val: number) => PAD_TOP + plotH - (Math.max(0, val) / maxY) * plotH;
  const step = plotW / Math.max(1, trend.points.length);
  const ticks = [0, Math.round(maxY / 2), maxY];

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <View style={{ flex: 1 }}>
          <Heading level={3}>Last 7d Macros</Heading>
          <Text variant="caption" color="textMuted">
            {mode === "grams" ? "Daily Protein, Fat & Carbs (grams)" : "Daily calorie contribution by macro (kcal)"}
          </Text>
        </View>

        <View style={st.modeRow}>
          {(
            [
              { id: "grams", label: "Grams" },
              { id: "kcal-split", label: "Stacked" },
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
                <Text variant="caption" color={active ? "primary" : "textMuted"}>
                  {opt.label}
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      <View style={st.avgRow}>
        <Badge label={`Avg P ${formatGrams(trend.avgProtein)}g`} tone="protein" />
        <Badge label={`Avg F ${formatGrams(trend.avgFat)}g`} tone="fat" />
        <Badge label={`Avg C ${formatGrams(trend.avgCarbs)}g`} tone="carbs" />
      </View>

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
                <Line x1={PAD_LEFT} y1={y} x2={chartWidth - PAD_RIGHT} y2={y} stroke={c.border} strokeWidth={1} />
                <SvgText x={PAD_LEFT - 6} y={y + 4} fontSize={10} fill={c.textSubtle} textAnchor="end">
                  {tick}
                </SvgText>
              </G>
            );
          })}

          {trend.points.map((pt, idx) => {
            const cx = PAD_LEFT + step * idx + step / 2;
            const dayLabel = parseDateKey(pt.dateKey).toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 3);
            const isToday = idx === trend.points.length - 1;

            if (mode === "grams") {
              const groupW = Math.min(30, step * 0.72);
              const barW = Math.max(4, (groupW - 4) / 3);
              const startX = cx - groupW / 2;
              const bars = [
                { val: pt.protein, color: c.protein },
                { val: pt.fat, color: c.fat },
                { val: pt.carbs, color: c.carbs },
              ];
              return (
                <G key={pt.dateKey}>
                  {bars.map((b, bIdx) => {
                    const y = yFor(b.val);
                    const h = Math.max(0, PAD_TOP + plotH - y);
                    return (
                      <Rect
                        key={bIdx}
                        x={startX + bIdx * (barW + 2)}
                        y={b.val > 0 ? y : PAD_TOP + plotH - 2}
                        width={barW}
                        height={b.val > 0 ? Math.max(2, h) : 2}
                        rx={2}
                        fill={b.val > 0 ? b.color : c.borderStrong}
                      />
                    );
                  })}
                  <SvgText
                    x={cx}
                    y={CHART_HEIGHT - 6}
                    fontSize={10}
                    fill={isToday ? c.primaryText : c.textMuted}
                    fontWeight={isToday ? "700" : "500"}
                    textAnchor="middle"
                  >
                    {dayLabel}
                  </SvgText>
                </G>
              );
            }

            // Stacked kcal contribution (bottom -> top: Protein, Fat, Carbs)
            const barW = Math.min(24, step * 0.56);
            const x = cx - barW / 2;
            const pKcal = pt.protein * 4;
            const fKcal = pt.fat * 9;
            const cKcal = pt.carbs * 4;
            const total = pKcal + fKcal + cKcal;

            const hP = (pKcal / maxY) * plotH;
            const hF = (fKcal / maxY) * plotH;
            const hC = (cKcal / maxY) * plotH;
            const baseY = PAD_TOP + plotH;

            return (
              <G key={pt.dateKey}>
                {total > 0 ? (
                  <>
                    <Rect x={x} y={baseY - hP} width={barW} height={Math.max(0, hP)} fill={c.protein} />
                    <Rect x={x} y={baseY - hP - hF} width={barW} height={Math.max(0, hF)} fill={c.fat} />
                    <Rect x={x} y={baseY - hP - hF - hC} width={barW} height={Math.max(0, hC)} rx={3} fill={c.carbs} />
                  </>
                ) : (
                  <Rect x={x} y={baseY - 2} width={barW} height={2} rx={1} fill={c.borderStrong} />
                )}
                <SvgText
                  x={cx}
                  y={CHART_HEIGHT - 6}
                  fontSize={10}
                  fill={isToday ? c.primaryText : c.textMuted}
                  fontWeight={isToday ? "700" : "500"}
                  textAnchor="middle"
                >
                  {dayLabel}
                </SvgText>
              </G>
            );
          })}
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
                label={`Open ${pt.dateKey} macros`}
                onPress={() => onSelectDate(pt.dateKey)}
                style={{ flex: 1 }}
              >
                <View />
              </Tappable>
            ))}
          </View>
        ) : null}
      </View>
    </Card>
  );
}
