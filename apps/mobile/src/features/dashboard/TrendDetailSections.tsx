import { Fragment, useState } from "react";
import { Platform, View } from "react-native";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";
import type { DateKey } from "@diana/contracts";
import { Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";
import { formatShortDate } from "./formatters";
import {
  BOWEL_DOT_COLOR,
  BOWEL_DOT_HALO_COLOR,
  TREND_RANGE_OPTIONS,
  computeBowelStripLayout,
  computeTrendChartGeometry,
  formatWeightSourceLabel,
  getSignedDeltaColor,
  type BowelDotCoord,
  type BowelDotRadii,
  type TrendChartCarryForward,
  type TrendHistoryItem,
  type TrendRangeDays,
  type TrendSeriesPoint,
  type TrendWindowStats,
} from "./trendDetails";

const CHART_HEIGHT = 172;
const PAD_TOP = 16;
const PAD_BOTTOM = 24;
const PAD_RIGHT = 12;

const useSt = themedStyles((c) => ({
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
    columnGap: space.md,
    rowGap: 4,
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
  windowStatsRow: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: space.xs,
    marginTop: space.xs,
    gap: space.xs,
  },
  windowStatCol: {
    flex: 1,
    gap: 2,
  },
  historyCard: {
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.xs,
  },
  historyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingVertical: 4,
  },
  historyRowSelected: {
    backgroundColor: c.surface,
    borderRadius: radius.xs,
    paddingHorizontal: space.xs,
    marginHorizontal: -space.xs,
  },
  historyRowBorder: {
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  historyRowNote: {
    paddingBottom: 4,
  },
  historyDateCol: {
    flex: 1.1,
  },
  historyValueCol: {
    flex: 1.2,
  },
  historyDeltaCol: {
    flex: 1.2,
  },
  historySourceCol: {
    flex: 1.8,
  },
}));

export function getBowelLegendLabel(dots: readonly BowelDotCoord[]): string {
  return dots.some((dot) => dot.count >= 2) ? "Bowel log (ring = 2+)" : "Bowel log";
}

const CARRY_FORWARD_STROKE_OPACITY = 0.82;
const CARRY_FORWARD_STROKE_WIDTH = 2.5;
const CARRY_FORWARD_DASHARRAY = "2 4";

export function CarryForwardLineSvg({ carryForward, color }: { carryForward: TrendChartCarryForward; color: string }) {
  return (
    <Line
      x1={carryForward.x1}
      y1={carryForward.y}
      x2={carryForward.x2}
      y2={carryForward.y}
      stroke={color}
      strokeOpacity={CARRY_FORWARD_STROKE_OPACITY}
      strokeWidth={CARRY_FORWARD_STROKE_WIDTH}
      strokeDasharray={CARRY_FORWARD_DASHARRAY}
      strokeLinecap="round"
    />
  );
}

export function CarryForwardLegendSwatch({ color }: { color: string }) {
  return (
    <Svg width={15} height={4}>
      <Line
        x1={1}
        y1={2}
        x2={14}
        y2={2}
        stroke={color}
        strokeOpacity={CARRY_FORWARD_STROKE_OPACITY}
        strokeWidth={CARRY_FORWARD_STROKE_WIDTH}
        strokeDasharray={CARRY_FORWARD_DASHARRAY}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function BowelStripSvg({
  dots,
  radii,
  y,
  x1,
  x2,
  hairlineColor,
}: {
  dots: readonly BowelDotCoord[];
  radii: BowelDotRadii;
  y: number;
  x1: number;
  x2: number;
  hairlineColor: string;
}) {
  return (
    <>
      <Line x1={x1} y1={y} x2={x2} y2={y} stroke={hairlineColor} strokeWidth={1} opacity={0.6} />
      {dots.map((dot) =>
        dot.count >= 2 ? (
          <Fragment key={dot.date}>
            <Circle cx={dot.x} cy={y} r={radii.halo} fill={BOWEL_DOT_HALO_COLOR} />
            <Circle cx={dot.x} cy={y} r={radii.multi} fill={BOWEL_DOT_COLOR} />
          </Fragment>
        ) : (
          <Circle key={dot.date} cx={dot.x} cy={y} r={radii.single} fill={BOWEL_DOT_COLOR} />
        ),
      )}
    </>
  );
}

export function TrendRangeCard({
  range,
  onSelectRange,
  chartPoints,
  windowStats,
  lineColor,
  padLeft,
  clampMinZero,
  rangeLabelNoun,
  emptyChartMessage,
  chartAccessibilityLabel,
  formatValue,
  formatDelta,
  bowelCountsByDate,
  extendToDate,
}: {
  range: TrendRangeDays;
  onSelectRange: (next: TrendRangeDays) => void;
  chartPoints: readonly TrendSeriesPoint[];
  windowStats: TrendWindowStats | null;
  lineColor: string;
  padLeft: number;
  clampMinZero?: boolean;
  rangeLabelNoun: string;
  emptyChartMessage: string;
  chartAccessibilityLabel: string;
  formatValue: (val: number) => string;
  formatDelta: (delta: number | null) => string;
  bowelCountsByDate?: Readonly<Record<DateKey, number>>;
  extendToDate?: DateKey;
}) {
  const st = useSt();
  const c = useColors();
  const [chartWidth, setChartWidth] = useState(0);

  const bowelStrip = computeBowelStripLayout({
    points: chartPoints,
    bowelCountsByDate,
    chartWidth,
    baseHeight: CHART_HEIGHT,
    basePadBottom: PAD_BOTTOM,
    padLeft,
    padRight: PAD_RIGHT,
    extendToDate,
  });

  const chartGeometry = computeTrendChartGeometry({
    points: chartPoints,
    chartWidth,
    chartHeight: bowelStrip.chartHeight,
    padTop: PAD_TOP,
    padBottom: bowelStrip.padBottom,
    padLeft,
    padRight: PAD_RIGHT,
    clampMinZero,
    formatAxisLabel: formatValue,
    extendToDate,
  });

  const resolvedAccessibilityLabel = bowelStrip.hasStrip
    ? `${chartAccessibilityLabel}, bowel logs on ${bowelStrip.dots.length} ${bowelStrip.dots.length === 1 ? "day" : "days"}`
    : chartAccessibilityLabel;

  return (
    <View style={st.chartCard}>
      <View style={st.rangeRow}>
        {TREND_RANGE_OPTIONS.map((opt) => {
          const active = range === opt.id;
          return (
            <Tappable
              key={opt.id}
              label={`Show ${opt.label} ${rangeLabelNoun} range`}
              selected={active}
              onPress={() => onSelectRange(opt.id)}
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
          accessible
          accessibilityLabel={resolvedAccessibilityLabel}
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 0 && w !== chartWidth) setChartWidth(w);
          }}
        >
          {chartGeometry ? (
            <>
              <Svg width={chartWidth} height={bowelStrip.chartHeight}>
                <Line
                  x1={padLeft}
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
                      x1={padLeft}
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
                  stroke={lineColor}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {chartGeometry.carryForward ? (
                  <CarryForwardLineSvg carryForward={chartGeometry.carryForward} color={lineColor} />
                ) : null}

                <Circle
                  cx={chartGeometry.lastCoord.x}
                  cy={chartGeometry.lastCoord.trendY}
                  r={4.5}
                  fill={lineColor}
                  stroke={c.surface}
                  strokeWidth={1.5}
                />

                {bowelStrip.hasStrip ? (
                  <BowelStripSvg
                    dots={bowelStrip.dots}
                    radii={bowelStrip.radii}
                    y={bowelStrip.stripY}
                    x1={padLeft}
                    x2={chartWidth - PAD_RIGHT}
                    hairlineColor={c.border}
                  />
                ) : null}

                <SvgText x={padLeft} y={bowelStrip.chartHeight - 4} fill={c.textSubtle} fontSize={10}>
                  {chartGeometry.firstDateLabel}
                </SvgText>
                <SvgText
                  x={chartWidth - PAD_RIGHT}
                  y={bowelStrip.chartHeight - 4}
                  fill={chartGeometry.carryForward ? lineColor : c.textSubtle}
                  fontWeight={chartGeometry.carryForward ? "600" : "400"}
                  fontSize={10}
                  textAnchor="end"
                >
                  {chartGeometry.lastDateLabel}
                </SvgText>
              </Svg>

              <View style={st.legendRow}>
                <View style={st.legendItem}>
                  <View style={[st.legendLine, { backgroundColor: lineColor }]} />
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
                {chartGeometry.carryForward ? (
                  <View style={st.legendItem}>
                    <CarryForwardLegendSwatch color={lineColor} />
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
      ) : (
        <Text variant="small" color="textMuted">
          {emptyChartMessage}
        </Text>
      )}

      {windowStats ? (
        <View style={st.windowStatsRow}>
          <View style={st.windowStatCol}>
            <Text variant="caption" color="textMuted">
              LOW
            </Text>
            <Text variant="small" tabular>
              {formatValue(windowStats.low)}
            </Text>
          </View>
          <View style={st.windowStatCol}>
            <Text variant="caption" color="textMuted">
              HIGH
            </Text>
            <Text variant="small" tabular>
              {formatValue(windowStats.high)}
            </Text>
          </View>
          <View style={st.windowStatCol}>
            <Text variant="caption" color="textMuted">
              AVG
            </Text>
            <Text variant="small" tabular>
              {formatValue(windowStats.avg)}
            </Text>
          </View>
          <View style={st.windowStatCol}>
            <Text variant="caption" color="textMuted">
              CHANGE
            </Text>
            <Text variant="small" color={getSignedDeltaColor(windowStats.change)} tabular>
              {formatDelta(windowStats.change)}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function TrendHistoryCard({
  title,
  items,
  formatValue,
  formatDelta,
  selectedDate,
  onSelectDate,
  noteByDate,
}: {
  title: string;
  items: readonly TrendHistoryItem[];
  formatValue: (val: number) => string;
  formatDelta: (delta: number | null) => string;
  selectedDate?: string | null;
  onSelectDate?: (date: string) => void;
  noteByDate?: Readonly<Record<string, string>>;
}) {
  const st = useSt();
  const isIos = Platform.OS === "ios";

  if (items.length === 0) return null;

  return (
    <View style={st.historyCard}>
      <Text variant="caption" color="textMuted">
        {title}
      </Text>
      {items.map((item, idx) => {
        const isSelected = selectedDate === item.date;
        const note = noteByDate?.[item.date];
        const rowContent = (
          <View style={st.historyRow}>
            <Text variant="small" color="textMuted" numberOfLines={1} style={st.historyDateCol}>
              {formatShortDate(item.date)}
            </Text>
            <Text variant="small" tabular numberOfLines={1} style={st.historyValueCol}>
              {formatValue(item.value)}
            </Text>
            <Text
              variant="small"
              color={getSignedDeltaColor(item.deltaFromPrev)}
              tabular
              numberOfLines={1}
              style={st.historyDeltaCol}
            >
              {formatDelta(item.deltaFromPrev)}
            </Text>
            <Text variant="caption" color="textSubtle" align="right" numberOfLines={1} style={st.historySourceCol}>
              {formatWeightSourceLabel(item.source, isIos)}
            </Text>
          </View>
        );

        return (
          <View
            key={item.date}
            style={[idx > 0 ? st.historyRowBorder : null, isSelected ? st.historyRowSelected : null]}
          >
            {onSelectDate ? (
              <Tappable
                label={`Inspect ${formatShortDate(item.date)}, ${formatValue(item.value)}`}
                selected={isSelected}
                onPress={() => onSelectDate(item.date)}
              >
                {rowContent}
              </Tappable>
            ) : (
              rowContent
            )}
            {note ? (
              <Text variant="caption" color="textMuted" style={st.historyRowNote}>
                {note}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
