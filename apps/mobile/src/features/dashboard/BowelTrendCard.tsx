import { useMemo, useState } from "react";
import { View } from "react-native";
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import {
  BRISTOL_SCALE,
  computeBowelDietContext,
  computeBowelTrends,
  formatBowelTime,
  getBristolCategory,
  parseDateKey,
  toDateKey,
  type BowelEntry,
  type BowelWeightCorrelation,
  type BristolType,
  type DateKey,
  type FoodEntry,
  type Hour,
} from "@diana/contracts";
import { BowelLogSheet, type BowelLogSheetSaveInput } from "@/features/bowel/BowelLogSheet";
import { bristolBucketColors } from "@/features/bowel/bowelColors";
import { useTimedUndo } from "@/features/shared/useTimedUndo";
import { foodLogActions } from "@/store/foodLogStore";
import { Card, Heading, Icon, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";
import { BowelDetailSheet } from "./BowelDetailSheet";
import { computeBowelBarLayout, computeBowelChartScale } from "./bowelDetails";
import { BowelHeatmapSheet } from "./BowelHeatmapSheet";
import { topRoundedRectPath } from "./weeklyMacrosMath";

type BowelWindow = 7 | 30 | 90;

type BowelSheetState =
  { mode: "create"; date: DateKey; hour: Hour; minute: number } | { mode: "edit"; entry: BowelEntry };

const WINDOW_OPTIONS: readonly BowelWindow[] = [7, 30, 90];
const CHART_HEIGHT = 132;
const PAD_TOP = 14;
const PAD_BOTTOM = 6;
const PAD_LEFT = 28;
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
  headerControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  logBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: space.sm,
    paddingVertical: 5,
    borderRadius: radius.sm,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primary,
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
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  segBtnActive: {
    backgroundColor: c.surface,
  },
  quickBox: {
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.xs,
  },
  quickRow: {
    flexDirection: "row",
    gap: 5,
  },
  quickBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: radius.sm,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  undoBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
  },
  undoBtn: {
    paddingHorizontal: space.sm,
    paddingVertical: 3,
    borderRadius: radius.xs,
    backgroundColor: c.primarySoft,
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
    backgroundColor: c.primarySoft,
    borderColor: c.primary,
  },
  axisTicksRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  inspectorWrap: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: space.xs,
    gap: space.xs,
  },
  inspectorHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  inspectorLogBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: space.xs,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primary,
  },
  pillsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  entryPill: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: radius.pill,
    borderWidth: 1,
    overflow: "hidden",
  },
  entryPillMain: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingLeft: space.sm,
    paddingRight: 6,
    paddingVertical: 4,
  },
  entryPillDelete: {
    paddingLeft: 4,
    paddingRight: 7,
    paddingVertical: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  pillDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  flagDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: c.danger,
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
  statBoxInteractive: {
    borderWidth: 1,
    borderColor: c.border,
  },
  statSubtitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 4,
  },
  calendarHint: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  contextSection: {
    gap: 4,
  },
}));

function formatInspectorDate(dateKey: DateKey): string {
  const d = parseDateKey(dateKey);
  const weekday = d.toLocaleDateString("en-GB", { weekday: "short" });
  const day = d.getDate();
  const month = d.toLocaleDateString("en-GB", { month: "short" });
  return `${weekday}, ${day} ${month}`;
}

function formatShortDate(dateKey: DateKey): string {
  const d = parseDateKey(dateKey);
  return `${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })}`;
}

export interface BowelTrendCardProps {
  bowelEntries: readonly BowelEntry[];
  foodEntries: readonly FoodEntry[];
  weightCorrelation?: BowelWeightCorrelation;
  todayDate: DateKey;
  onOpenDay?: (date: DateKey) => void;
}

export function BowelTrendCard({
  bowelEntries,
  foodEntries,
  weightCorrelation,
  todayDate,
  onOpenDay,
}: BowelTrendCardProps) {
  const st = useSt();
  const c = useColors();
  const [windowDays, setWindowDays] = useState<BowelWindow>(30);
  const [selection, setSelection] = useState<{ anchor: DateKey; window: BowelWindow; idx: number } | null>(null);
  const [chartWidth, setChartWidth] = useState(300);
  const [detailOpen, setDetailOpen] = useState(false);
  const [heatmapOpen, setHeatmapOpen] = useState(false);
  const [bowelSheet, setBowelSheet] = useState<BowelSheetState | null>(null);
  const {
    undoItem: lastQuickLog,
    scheduleUndo: scheduleQuickUndo,
    clearUndo: clearQuickUndo,
  } = useTimedUndo<{ id: string; bristolType: BristolType }>();

  const trend = useMemo(
    () => computeBowelTrends(bowelEntries, windowDays, todayDate),
    [bowelEntries, windowDays, todayDate],
  );

  const dietContext = useMemo(() => computeBowelDietContext(bowelEntries, foodEntries), [bowelEntries, foodEntries]);

  const activeUndoEntry = useMemo(() => {
    if (!lastQuickLog) return null;
    const stillExists = bowelEntries.some((e) => e.id === lastQuickLog.id);
    return stillExists ? lastQuickLog : null;
  }, [lastQuickLog, bowelEntries]);

  const fallbackIdx = useMemo(() => {
    for (let i = trend.points.length - 1; i >= 0; i -= 1) {
      if ((trend.points[i]?.count ?? 0) > 0) return i;
    }
    return Math.max(0, trend.points.length - 1);
  }, [trend.points]);

  const rawIdx =
    selection && selection.anchor === todayDate && selection.window === windowDays ? selection.idx : fallbackIdx;
  const safeIdx = Math.max(0, Math.min(trend.points.length - 1, rawIdx));
  const selectedPoint = trend.points[safeIdx];

  const scale = useMemo(() => computeBowelChartScale(trend.points), [trend.points]);

  const dayMeta7 = useMemo(() => {
    if (windowDays !== 7) return [];
    return trend.points.map((pt) => {
      const d = parseDateKey(pt.date);
      return {
        dateKey: pt.date,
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
      return pt ? formatShortDate(pt.date) : "";
    });
  }, [windowDays, trend.points]);

  const plotW = Math.max(120, chartWidth - PAD_LEFT - PAD_RIGHT);
  const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const { step, barW, barRadius } = computeBowelBarLayout(trend.points.length, plotW);
  const baseY = PAD_TOP + plotH;
  const yFor = (val: number) => PAD_TOP + plotH - (Math.max(0, Math.min(scale.maxY, val)) / scale.maxY) * plotH;

  const handleSelectIdx = (idx: number) => {
    setSelection({ anchor: todayDate, window: windowDays, idx });
  };

  const handleQuickLog = (bristolType: BristolType) => {
    const now = new Date();
    const date = toDateKey(now);
    const created = foodLogActions.logBowelEntry({
      date,
      hour: now.getHours() as Hour,
      minute: now.getMinutes(),
      bristolType,
    });
    scheduleQuickUndo({ id: created.id, bristolType });
    const loggedIdx = trend.points.findIndex((p) => p.date === date);
    if (loggedIdx >= 0) {
      setSelection({ anchor: todayDate, window: windowDays, idx: loggedIdx });
    }
  };

  const handleUndoQuickLog = () => {
    if (!activeUndoEntry) return;
    foodLogActions.deleteBowelEntry(activeUndoEntry.id);
    clearQuickUndo();
  };

  const handleOpenNewLog = (date?: DateKey) => {
    const now = new Date();
    setBowelSheet({
      mode: "create",
      date: date ?? toDateKey(now),
      hour: now.getHours() as Hour,
      minute: now.getMinutes(),
    });
  };

  const handleEditEntry = (entry: BowelEntry) => {
    setBowelSheet({ mode: "edit", entry });
  };

  const handleSaveSheet = (input: BowelLogSheetSaveInput, editingId?: string) => {
    if (editingId) {
      foodLogActions.updateBowelEntry(editingId, {
        date: input.date,
        hour: input.hour,
        minute: input.minute,
        bristolType: input.bristolType,
        volume: input.volume,
        urgency: input.urgency,
        symptoms: input.symptoms ?? [],
        blood: input.blood ?? false,
        mucus: input.mucus ?? false,
        note: input.note ?? "",
      });
    } else {
      foodLogActions.logBowelEntry(input);
    }
  };

  const handleDeleteEntry = (id: string) => {
    foodLogActions.deleteBowelEntry(id);
    if (lastQuickLog?.id === id) {
      clearQuickUndo();
    }
  };

  const handleRestoreEntry = (entry: BowelEntry) => {
    foodLogActions.logBowelEntry({
      date: entry.date,
      hour: entry.hour,
      ...(entry.minute !== undefined ? { minute: entry.minute } : {}),
      bristolType: entry.bristolType,
      ...(entry.volume !== undefined ? { volume: entry.volume } : {}),
      ...(entry.urgency !== undefined ? { urgency: entry.urgency } : {}),
      ...(entry.symptoms !== undefined ? { symptoms: [...entry.symptoms] } : {}),
      ...(entry.blood !== undefined ? { blood: entry.blood } : {}),
      ...(entry.mucus !== undefined ? { mucus: entry.mucus } : {}),
      ...(entry.note !== undefined ? { note: entry.note } : {}),
    });
  };

  const fiberContextParts = useMemo(() => {
    if (!dietContext.hasEnoughData) return [];
    const parts: string[] = [];
    const { ideal, constipated, loose } = dietContext.byCategory;
    if (ideal.avgFiberG !== null) parts.push(`Ideal ${ideal.avgFiberG.toFixed(0)} g`);
    if (constipated.avgFiberG !== null) parts.push(`Constip. ${constipated.avgFiberG.toFixed(0)} g`);
    if (loose.avgFiberG !== null) parts.push(`Loose ${loose.avgFiberG.toFixed(0)} g`);
    return parts;
  }, [dietContext]);

  const scaleImpactText = useMemo(() => {
    if (!weightCorrelation?.hasEnoughData || weightCorrelation.deltaKg === null) return null;
    const sign = weightCorrelation.deltaKg >= 0 ? "+" : "";
    const base = `Scale impact · 2+d gap: ${sign}${weightCorrelation.deltaKg.toFixed(2)} kg vs trend`;
    if (weightCorrelation.avgPostReliefDropKg !== null) {
      const dropSign = weightCorrelation.avgPostReliefDropKg >= 0 ? "+" : "";
      return `${base} (avg ${dropSign}${weightCorrelation.avgPostReliefDropKg.toFixed(2)} kg after relief)`;
    }
    return base;
  }, [weightCorrelation]);

  const { summary } = trend;

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <View style={st.headerBlock}>
          <Heading level={3}>Bowel</Heading>
          <Text variant="caption" color="textMuted" tabular>
            Last {windowDays}d · Bristol Stool Scale
          </Text>
        </View>

        <View style={st.headerControls}>
          <Tappable label="Log bowel movement with details" onPress={() => handleOpenNewLog()} style={st.logBtn}>
            <Icon name="plus" size={13} color="primary" />
            <Text variant="caption" color="primary" style={{ fontWeight: "700" }}>
              Log
            </Text>
          </Tappable>

          <View style={st.segBar}>
            {WINDOW_OPTIONS.map((w) => {
              const active = windowDays === w;
              return (
                <Tappable
                  key={w}
                  label={`Show ${w}-day bowel trend`}
                  selected={active}
                  onPress={() => {
                    setWindowDays(w);
                    setSelection(null);
                  }}
                  style={[st.segBtn, active ? st.segBtnActive : null]}
                >
                  <Text variant="caption" style={{ fontWeight: "700" }} color={active ? "primary" : "textMuted"}>
                    {w}d
                  </Text>
                </Tappable>
              );
            })}
          </View>
        </View>
      </View>

      <View style={st.quickBox}>
        <Text variant="caption" color="textMuted" style={{ fontWeight: "600" }}>
          Quick check-in (now)
        </Text>
        <View style={st.quickRow}>
          {BRISTOL_SCALE.map((meta) => {
            const bucket = bristolBucketColors(c, meta.category);
            return (
              <Tappable
                key={meta.type}
                label={`Quick log Bristol Type ${meta.type}, ${meta.label}`}
                onPress={() => handleQuickLog(meta.type)}
                style={[st.quickBtn, { backgroundColor: bucket.bg, borderColor: bucket.fg }]}
              >
                <Text variant="bodyStrong" tabular style={{ color: bucket.fg }}>
                  {meta.type}
                </Text>
              </Tappable>
            );
          })}
        </View>
        <Text variant="caption" color="textSubtle">
          1–2 Constipated · 3–4 Ideal · 5–7 Loose
        </Text>

        {activeUndoEntry ? (
          <View style={st.undoBanner}>
            <Text variant="caption" color="text" style={{ flex: 1 }}>
              Logged Type {activeUndoEntry.bristolType}
            </Text>
            <Tappable
              label={`Undo Type ${activeUndoEntry.bristolType} bowel log`}
              onPress={handleUndoQuickLog}
              style={st.undoBtn}
            >
              <Text variant="caption" color="primary" style={{ fontWeight: "700" }}>
                Undo
              </Text>
            </Tappable>
          </View>
        ) : null}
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
            {scale.ticks.map((tick) => {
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
                    {tick}
                  </SvgText>
                </G>
              );
            })}

            {trend.points.length > 0 ? (
              <Rect
                x={PAD_LEFT + step * safeIdx + 1}
                y={PAD_TOP - 2}
                width={Math.max(4, step - 2)}
                height={plotH + 4}
                rx={windowDays === 7 ? 6 : 3}
                fill={c.primary}
                fillOpacity={0.08}
                stroke={c.primary}
                strokeOpacity={0.35}
                strokeWidth={1}
              />
            ) : null}

            {trend.points.map((pt, idx) => {
              const cx = PAD_LEFT + step * idx + step / 2;
              const x = cx - barW / 2;
              const isSelected = idx === safeIdx;

              if (pt.count <= 0 || pt.category === null) {
                return (
                  <Rect
                    key={pt.date}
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

              const rawY = yFor(pt.count);
              const barH = Math.max(4, baseY - rawY);
              const barY = baseY - barH;
              const barColor = bristolBucketColors(c, pt.category).fg;

              return (
                <G key={pt.date}>
                  <Path
                    d={topRoundedRectPath(x, barY, barW, barH, barRadius)}
                    fill={barColor}
                    fillOpacity={isSelected ? 1 : 0.68}
                  />
                  {pt.hasRedFlag ? <Circle cx={cx} cy={Math.max(5, barY - 6)} r={3} fill={c.danger} /> : null}
                </G>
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
                pt.count > 0 && pt.avgBristol !== null
                  ? `${formatInspectorDate(pt.date)}, ${pt.count} ${pt.count === 1 ? "entry" : "entries"}, average Bristol ${pt.avgBristol.toFixed(1)}`
                  : `${formatInspectorDate(pt.date)}, no bowel entries`;
              return (
                <Tappable
                  key={`bowel-hit-${pt.date}`}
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
                  key={`bowel-day-${d.dateKey}`}
                  label={`Select ${d.weekdayShort} ${d.dayNum}`}
                  selected={isSelected}
                  onPress={() => handleSelectIdx(idx)}
                  style={[st.bottomDateCell, isSelected ? st.bottomDateCellSelected : null]}
                >
                  <Text variant="caption" color={isSelected ? "primary" : "textMuted"}>
                    {d.weekdayShort}
                  </Text>
                  <Text variant="caption" color={isSelected ? "primary" : "textSubtle"} tabular>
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

        {selectedPoint ? (
          <View style={st.inspectorWrap}>
            <View style={st.inspectorHeader}>
              <Text variant="caption" color="textMuted" style={{ fontWeight: "600", flex: 1 }} numberOfLines={1}>
                {formatInspectorDate(selectedPoint.date)} ·{" "}
                {selectedPoint.count === 0
                  ? "No entries"
                  : `${selectedPoint.count} ${selectedPoint.count === 1 ? "entry" : "entries"}`}
              </Text>
              <Tappable
                label={`Log bowel movement for ${formatInspectorDate(selectedPoint.date)}`}
                onPress={() => handleOpenNewLog(selectedPoint.date)}
                style={st.inspectorLogBtn}
              >
                <Icon name="plus" size={11} color="primary" />
                <Text variant="caption" color="primary" style={{ fontWeight: "700" }}>
                  Log
                </Text>
              </Tappable>
            </View>

            {selectedPoint.entries.length > 0 ? (
              <View style={st.pillsRow}>
                {selectedPoint.entries.map((entry) => {
                  const category = getBristolCategory(entry.bristolType);
                  const bucket = bristolBucketColors(c, category);
                  const timeStr = formatBowelTime(entry.hour, entry.minute);
                  const hasFlag = Boolean(entry.blood || entry.mucus);
                  return (
                    <View key={entry.id} style={[st.entryPill, { backgroundColor: bucket.bg, borderColor: bucket.fg }]}>
                      <Tappable
                        label={`Edit bowel entry at ${timeStr}, Type ${entry.bristolType}`}
                        onPress={() => handleEditEntry(entry)}
                        style={st.entryPillMain}
                      >
                        <View style={[st.pillDot, { backgroundColor: bucket.fg }]} />
                        <Text variant="caption" color="text" tabular style={{ fontWeight: "600" }}>
                          {timeStr} · T{entry.bristolType}
                        </Text>
                        {hasFlag ? <View style={st.flagDot} /> : null}
                      </Tappable>
                      <Tappable
                        label={`Delete bowel entry at ${timeStr}, Type ${entry.bristolType}`}
                        hitSlop={6}
                        onPress={() => handleDeleteEntry(entry.id)}
                        style={st.entryPillDelete}
                      >
                        <Icon name="close" size={12} color="textMuted" />
                      </Tappable>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      <View style={st.statsRow}>
        <Tappable
          label={`Open bowel log details, ${summary.totalCount} total, ${summary.avgPerDay.toFixed(1)} per day`}
          onPress={() => setDetailOpen(true)}
          style={[st.statBox, st.statBoxInteractive]}
        >
          <View style={st.statSubtitleRow}>
            <Text variant="caption" color="textSubtle" numberOfLines={1}>
              Total / Avg
            </Text>
            <Text variant="caption" color="primaryText">
              ↗
            </Text>
          </View>
          <Text variant="bodyStrong" tabular numberOfLines={1}>
            {summary.totalCount} · {summary.avgPerDay.toFixed(1)} / day
          </Text>
          <Text variant="caption" color="textSubtle" numberOfLines={1} tabular>
            {summary.loggedDays} of {windowDays} days logged
          </Text>
        </Tappable>

        <Tappable
          label={`Ideal Bristol 3 to 4: ${summary.totalCount > 0 ? `${summary.idealPct} percent` : "no entries"}. Open Bowel Calendar`}
          onPress={() => setHeatmapOpen(true)}
          style={[st.statBox, st.statBoxInteractive]}
        >
          <View style={st.statSubtitleRow}>
            <Text variant="caption" color="textSubtle" numberOfLines={1}>
              Ideal (3–4)
            </Text>
            <View style={st.calendarHint}>
              <Icon name="calendar" size={11} color="primary" />
              <Text variant="caption" color="primary" style={{ fontWeight: "600" }}>
                Calendar
              </Text>
              <Icon name="chevronRight" size={12} color="primary" />
            </View>
          </View>
          <Text variant="bodyStrong" color={summary.totalCount > 0 ? "success" : "text"} tabular numberOfLines={1}>
            {summary.totalCount > 0 ? `${summary.idealPct}%` : "—"}
          </Text>
          <Text variant="caption" color={summary.redFlagCount > 0 ? "danger" : "textSubtle"} numberOfLines={1} tabular>
            {summary.avgBristol !== null ? `Avg Bristol ${summary.avgBristol.toFixed(1)}` : "No entries"}
            {summary.redFlagCount > 0 ? ` · ${summary.redFlagCount} flag${summary.redFlagCount === 1 ? "" : "s"}` : ""}
          </Text>
        </Tappable>
      </View>

      {fiberContextParts.length > 0 || scaleImpactText ? (
        <View style={st.contextSection}>
          {fiberContextParts.length > 0 ? (
            <Text variant="caption" color="textMuted" tabular>
              24h avg fiber · {fiberContextParts.join(" · ")}
            </Text>
          ) : null}
          {scaleImpactText ? (
            <Text variant="caption" color="textMuted" tabular>
              {scaleImpactText}
            </Text>
          ) : null}
        </View>
      ) : null}

      <BowelLogSheet
        visible={bowelSheet !== null}
        date={bowelSheet?.mode === "edit" ? bowelSheet.entry.date : (bowelSheet?.date ?? todayDate)}
        maxDate={todayDate}
        initialHour={bowelSheet?.mode === "create" ? bowelSheet.hour : undefined}
        initialMinute={bowelSheet?.mode === "create" ? bowelSheet.minute : undefined}
        editingEntry={bowelSheet?.mode === "edit" ? bowelSheet.entry : null}
        onClose={() => setBowelSheet(null)}
        onSave={handleSaveSheet}
        onDelete={handleDeleteEntry}
      />

      <BowelDetailSheet
        visible={detailOpen}
        onClose={() => setDetailOpen(false)}
        entries={bowelEntries}
        todayDate={todayDate}
        onLogNew={() => handleOpenNewLog()}
        onEditEntry={handleEditEntry}
        onDeleteEntry={handleDeleteEntry}
        onRestoreEntry={handleRestoreEntry}
      />

      <BowelHeatmapSheet
        visible={heatmapOpen}
        onClose={() => setHeatmapOpen(false)}
        entries={bowelEntries}
        endDateKey={todayDate}
        onOpenDay={onOpenDay}
        onEditEntry={handleEditEntry}
        onLogForDate={(date) => handleOpenNewLog(date)}
      />
    </Card>
  );
}
