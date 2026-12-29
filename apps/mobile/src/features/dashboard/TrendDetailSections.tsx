import { useState } from "react";
import { Platform, View } from "react-native";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";
import { Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";
import { formatShortDate } from "./formatters";
import {
  TREND_RANGE_OPTIONS,
  computeTrendChartGeometry,
  formatWeightSourceLabel,
  getSignedDeltaColor,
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
}) {
  const st = useSt();
  const c = useColors();
  const [chartWidth, setChartWidth] = useState(0);

  const chartGeometry = computeTrendChartGeometry({
    points: chartPoints,
    chartWidth,
    chartHeight: CHART_HEIGHT,
    padTop: PAD_TOP,
    padBottom: PAD_BOTTOM,
    padLeft,
    padRight: PAD_RIGHT,
    clampMinZero,
    formatAxisLabel: formatValue,
  });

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
          accessibilityLabel={chartAccessibilityLabel}
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 0 && w !== chartWidth) setChartWidth(w);
          }}
        >
          {chartGeometry ? (
            <>
              <Svg width={chartWidth} height={CHART_HEIGHT}>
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

                <Circle
                  cx={chartGeometry.lastCoord.x}
                  cy={chartGeometry.lastCoord.trendY}
                  r={4.5}
                  fill={lineColor}
                  stroke={c.surface}
                  strokeWidth={1.5}
                />

                <SvgText x={padLeft} y={CHART_HEIGHT - 4} fill={c.textSubtle} fontSize={10}>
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
