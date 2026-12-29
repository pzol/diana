import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import { formatBowelTime, getBristolCategory, getBristolMeta, type BowelEntry, type DateKey } from "@diana/contracts";
import { bristolBucketColors, bristolCategoryLabel, bristolCategoryToken } from "@/features/bowel/bowelColors";
import { useTimedUndo } from "@/features/shared/useTimedUndo";
import { Button, Icon, Sheet, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";
import {
  BOWEL_DETAIL_RANGE_OPTIONS,
  buildBowelDetailModel,
  computeBowelBarLayout,
  computeBowelChartScale,
  type BowelDetailRange,
  type BowelDetailModel,
} from "./bowelDetails";
import { formatShortDate } from "./formatters";
import { topRoundedRectPath } from "./weeklyMacrosMath";

const CHART_HEIGHT = 132;
const PAD_TOP = 14;
const PAD_BOTTOM = 6;
const PAD_LEFT = 28;
const PAD_RIGHT = 6;
const MODAL_HANDOFF_DELAY_MS = 500;
const INITIAL_RECENT_LIMIT = 25;

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
  },
  headerLogBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: space.sm,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primary,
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
  rangeRow: {
    flexDirection: "row",
    alignSelf: "flex-start",
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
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
    backgroundColor: c.primarySoft,
  },
  chartWrap: {
    width: "100%",
    height: CHART_HEIGHT,
    overflow: "hidden",
  },
  axisRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  emptyHint: {
    paddingVertical: space.xs,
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
  undoBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  undoBtn: {
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.xs,
    backgroundColor: c.primarySoft,
  },
  historyCard: {
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.xs,
  },
  historyHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  historyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  historyRowBorder: {
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  historyRowMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingVertical: 8,
  },
  historyDateCol: {
    width: 54,
  },
  historyTimeCol: {
    width: 44,
  },
  historyTypeCol: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  typeDot: {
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
  deleteBtn: {
    padding: space.xs,
    borderRadius: radius.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  showMoreBtn: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
}));

export interface BowelDetailSheetProps {
  visible: boolean;
  onClose: () => void;
  entries: readonly BowelEntry[];
  todayDate: DateKey;
  onLogNew: () => void;
  onEditEntry: (entry: BowelEntry) => void;
  onDeleteEntry: (id: string) => void;
  onRestoreEntry: (entry: BowelEntry) => void;
}

export function BowelDetailSheet({
  visible,
  onClose,
  entries,
  todayDate,
  onLogNew,
  onEditEntry,
  onDeleteEntry,
  onRestoreEntry,
}: BowelDetailSheetProps) {
  const st = useSt();
  const c = useColors();
  const [range, setRange] = useState<BowelDetailRange>(30);
  const [chartWidth, setChartWidth] = useState(300);
  const [showAllEntries, setShowAllEntries] = useState(false);
  const handoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { undoItem: deletedEntry, scheduleUndo, clearUndo } = useTimedUndo<BowelEntry>();

  useEffect(() => {
    return () => {
      if (handoffTimerRef.current !== null) {
        clearTimeout(handoffTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!visible) {
      clearUndo();
    }
  }, [visible, clearUndo]);

  const model = useMemo(
    () => (visible ? buildBowelDetailModel(entries, range, todayDate) : null),
    [visible, entries, range, todayDate],
  );

  const scale = useMemo(() => (model ? computeBowelChartScale(model.points) : { maxY: 2, ticks: [0, 1, 2] }), [model]);

  if (!visible || !model) {
    return null;
  }

  const scheduleHandoff = (action: () => void) => {
    setShowAllEntries(false);
    onClose();
    if (handoffTimerRef.current !== null) {
      clearTimeout(handoffTimerRef.current);
    }
    handoffTimerRef.current = setTimeout(() => {
      handoffTimerRef.current = null;
      action();
    }, MODAL_HANDOFF_DELAY_MS);
  };

  const handleClose = () => {
    setShowAllEntries(false);
    onClose();
  };

  const handleLogNew = () => {
    scheduleHandoff(() => onLogNew());
  };

  const handleEditEntry = (entry: BowelEntry) => {
    scheduleHandoff(() => onEditEntry(entry));
  };

  const handleDelete = (entry: BowelEntry) => {
    onDeleteEntry(entry.id);
    scheduleUndo(entry);
  };

  const handleUndoDelete = () => {
    if (!deletedEntry) return;
    onRestoreEntry(deletedEntry);
    clearUndo();
  };

  const { allTime, windowSummary, points, recentEntries } = model as BowelDetailModel;
  const plotW = Math.max(120, chartWidth - PAD_LEFT - PAD_RIGHT);
  const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const { step, barW, barRadius } = computeBowelBarLayout(points.length, plotW);
  const baseY = PAD_TOP + plotH;
  const yFor = (val: number) => PAD_TOP + plotH - (Math.max(0, Math.min(scale.maxY, val)) / scale.maxY) * plotH;

  const avgBristolColor =
    allTime.avgBristolCategory !== null ? bristolCategoryToken(allTime.avgBristolCategory) : "text";
  const subtitle =
    entries.length === 0
      ? "No entries logged yet"
      : `${entries.length} ${entries.length === 1 ? "entry" : "entries"} logged`;

  const visibleRecent = showAllEntries ? recentEntries : recentEntries.slice(0, INITIAL_RECENT_LIMIT);
  const hasMoreRecent = recentEntries.length > INITIAL_RECENT_LIMIT;

  const footer = (
    <View style={{ gap: space.xs }}>
      {deletedEntry ? (
        <View style={st.undoBanner}>
          <Text variant="caption" color="text" style={{ flex: 1 }} numberOfLines={1}>
            Deleted {formatShortDate(deletedEntry.date)} · Type {deletedEntry.bristolType}
          </Text>
          <Tappable
            label={`Undo delete of ${formatShortDate(deletedEntry.date)} Type ${deletedEntry.bristolType}`}
            onPress={handleUndoDelete}
            style={st.undoBtn}
          >
            <Text variant="caption" color="primary" style={{ fontWeight: "700" }}>
              Undo
            </Text>
          </Tappable>
        </View>
      ) : null}
      <Button title="Log Bowel Movement" icon="plus" variant="secondary" size="sm" onPress={handleLogNew} />
    </View>
  );

  return (
    <Sheet
      visible={visible}
      onClose={handleClose}
      title="Bowel Log Over Time"
      subtitle={subtitle}
      variant="bottom"
      headerRight={
        <Tappable label="Log bowel movement" onPress={handleLogNew} style={st.headerLogBtn}>
          <Icon name="plus" size={13} color="primary" />
          <Text variant="caption" color="primary" style={{ fontWeight: "700" }}>
            Log
          </Text>
        </Tappable>
      }
      footer={footer}
    >
      <ScrollView contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        <View style={st.statsRow}>
          <View style={st.statTile}>
            <Text variant="caption" color="textMuted" numberOfLines={1}>
              TOTAL
            </Text>
            <Text variant="bodyStrong" tabular numberOfLines={1}>
              {allTime.totalCount}
            </Text>
            <Text variant="caption" color="textSubtle" tabular numberOfLines={1}>
              {allTime.loggedDays} {allTime.loggedDays === 1 ? "day" : "days"}
            </Text>
          </View>

          <View style={st.statTile}>
            <Text variant="caption" color="textMuted" numberOfLines={1}>
              AVG BRISTOL
            </Text>
            <Text variant="bodyStrong" color={avgBristolColor} tabular numberOfLines={1}>
              {allTime.avgBristol !== null ? allTime.avgBristol.toFixed(1) : "—"}
            </Text>
            <Text variant="caption" color="textSubtle" numberOfLines={1}>
              {allTime.avgBristolCategory !== null ? bristolCategoryLabel(allTime.avgBristolCategory) : "No entries"}
            </Text>
          </View>

          <View style={st.statTile}>
            <Text variant="caption" color="textMuted" numberOfLines={1}>
              IDEAL (3–4)
            </Text>
            <Text variant="bodyStrong" color={allTime.totalCount > 0 ? "success" : "text"} tabular numberOfLines={1}>
              {allTime.totalCount > 0 ? `${allTime.idealPct}%` : "—"}
            </Text>
            <Text
              variant="caption"
              color={allTime.redFlagCount > 0 ? "danger" : "textSubtle"}
              tabular
              numberOfLines={1}
            >
              {allTime.redFlagCount > 0
                ? `${allTime.redFlagCount} red ${allTime.redFlagCount === 1 ? "flag" : "flags"}`
                : `${allTime.avgPerDay.toFixed(1)} / day`}
            </Text>
          </View>
        </View>

        <View style={st.chartCard}>
          <View style={st.rangeRow}>
            {BOWEL_DETAIL_RANGE_OPTIONS.map((opt) => {
              const active = range === opt.id;
              return (
                <Tappable
                  key={opt.id}
                  label={`Show ${opt.label} bowel history`}
                  selected={active}
                  onPress={() => {
                    setRange(opt.id);
                    setShowAllEntries(false);
                  }}
                  style={[st.rangeBtn, active ? st.rangeBtnActive : null]}
                >
                  <Text variant="caption" color={active ? "primary" : "textMuted"} style={{ fontWeight: "700" }}>
                    {opt.label}
                  </Text>
                </Tappable>
              );
            })}
          </View>

          {windowSummary.totalCount === 0 ? (
            <View style={st.emptyHint}>
              <Text variant="caption" color="textMuted">
                No bowel entries logged in this range yet.
              </Text>
            </View>
          ) : (
            <>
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
                          strokeDasharray={tick === 0 ? undefined : "3 3"}
                          strokeWidth={1}
                        />
                        <SvgText x={PAD_LEFT - 6} y={y + 3} fontSize={9.5} fill={c.textSubtle} textAnchor="end">
                          {tick}
                        </SvgText>
                      </G>
                    );
                  })}

                  {points.map((pt, idx) => {
                    const cx = PAD_LEFT + step * idx + step / 2;
                    const x = cx - barW / 2;

                    if (pt.count <= 0 || pt.category === null) {
                      if (points.length > 90) return null;
                      return (
                        <Rect
                          key={pt.date}
                          x={x}
                          y={baseY - 2}
                          width={barW}
                          height={2}
                          rx={1}
                          fill={c.borderStrong}
                          fillOpacity={0.5}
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
                          fillOpacity={0.85}
                        />
                        {pt.hasRedFlag ? <Circle cx={cx} cy={Math.max(5, barY - 6)} r={3} fill={c.danger} /> : null}
                      </G>
                    );
                  })}
                </Svg>
              </View>

              {model.firstDate && model.lastDate ? (
                <View style={[st.axisRow, { paddingLeft: PAD_LEFT, paddingRight: PAD_RIGHT }]}>
                  <Text variant="caption" color="textSubtle" tabular>
                    {formatShortDate(model.firstDate)}
                  </Text>
                  <Text variant="caption" color="textSubtle" tabular>
                    {formatShortDate(model.lastDate)}
                  </Text>
                </View>
              ) : null}
            </>
          )}

          <View style={st.windowStatsRow}>
            <View style={st.windowStatCol}>
              <Text variant="caption" color="textMuted" numberOfLines={1}>
                LOGS
              </Text>
              <Text variant="smallStrong" tabular numberOfLines={1}>
                {windowSummary.totalCount}
              </Text>
            </View>
            <View style={st.windowStatCol}>
              <Text variant="caption" color="textMuted" numberOfLines={1}>
                AVG/DAY
              </Text>
              <Text variant="smallStrong" tabular numberOfLines={1}>
                {windowSummary.avgPerDay.toFixed(1)}
              </Text>
            </View>
            <View style={st.windowStatCol}>
              <Text variant="caption" color="textMuted" numberOfLines={1}>
                AVG BRISTOL
              </Text>
              <Text variant="smallStrong" tabular numberOfLines={1}>
                {windowSummary.avgBristol !== null ? windowSummary.avgBristol.toFixed(1) : "—"}
              </Text>
            </View>
            <View style={st.windowStatCol}>
              <Text variant="caption" color="textMuted" numberOfLines={1}>
                IDEAL
              </Text>
              <Text
                variant="smallStrong"
                color={windowSummary.totalCount > 0 ? "success" : "text"}
                tabular
                numberOfLines={1}
              >
                {windowSummary.totalCount > 0 ? `${windowSummary.idealPct}%` : "—"}
              </Text>
            </View>
          </View>
        </View>

        <View style={st.historyCard}>
          <View style={st.historyHeader}>
            <Text variant="caption" color="textMuted" style={{ fontWeight: "700" }}>
              RECENT ENTRIES
            </Text>
            <Text variant="caption" color="textSubtle">
              Tap row to edit
            </Text>
          </View>

          {visibleRecent.length === 0 ? (
            <Text variant="caption" color="textMuted">
              No bowel entries in this range.
            </Text>
          ) : (
            <>
              {visibleRecent.map((entry, idx) => {
                const category = getBristolCategory(entry.bristolType);
                const bucket = bristolBucketColors(c, category);
                const meta = getBristolMeta(entry.bristolType);
                const timeStr = formatBowelTime(entry.hour, entry.minute);
                const dateStr = formatShortDate(entry.date);
                const hasFlag = Boolean(entry.blood || entry.mucus);

                return (
                  <View key={entry.id} style={[st.historyRow, idx > 0 ? st.historyRowBorder : null]}>
                    <Tappable
                      label={`Edit bowel entry on ${dateStr} at ${timeStr}, Type ${entry.bristolType}, ${meta.label}`}
                      onPress={() => handleEditEntry(entry)}
                      style={st.historyRowMain}
                    >
                      <Text variant="caption" color="textMuted" tabular numberOfLines={1} style={st.historyDateCol}>
                        {dateStr}
                      </Text>
                      <Text variant="caption" color="textSubtle" tabular numberOfLines={1} style={st.historyTimeCol}>
                        {timeStr}
                      </Text>
                      <View style={st.historyTypeCol}>
                        <View style={[st.typeDot, { backgroundColor: bucket.fg }]} />
                        <Text variant="caption" color="text" numberOfLines={1} style={{ flex: 1 }}>
                          T{entry.bristolType} · {meta.label}
                        </Text>
                        {hasFlag ? <View style={st.flagDot} /> : null}
                      </View>
                    </Tappable>

                    <Tappable
                      label={`Delete bowel entry on ${dateStr} at ${timeStr}, Type ${entry.bristolType}`}
                      hitSlop={6}
                      onPress={() => handleDelete(entry)}
                      style={st.deleteBtn}
                    >
                      <Icon name="trash" size={14} color="textMuted" />
                    </Tappable>
                  </View>
                );
              })}

              {hasMoreRecent ? (
                <Tappable
                  label={showAllEntries ? "Show fewer entries" : `Show all ${recentEntries.length} entries`}
                  onPress={() => setShowAllEntries((prev) => !prev)}
                  style={st.showMoreBtn}
                >
                  <Text variant="caption" color="primary" style={{ fontWeight: "700" }}>
                    {showAllEntries ? "Show less" : `Show all (${recentEntries.length})`}
                  </Text>
                </Tappable>
              ) : null}
            </>
          )}
        </View>
      </ScrollView>
    </Sheet>
  );
}
