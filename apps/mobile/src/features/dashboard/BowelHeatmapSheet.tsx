import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { formatBowelTime, getBristolCategory, parseDateKey, type BowelEntry, type DateKey } from "@diana/contracts";
import { bristolBucketColors } from "@/features/bowel/bowelColors";
import { Icon, Sheet, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";
import { formatStreakDays } from "./alcoholHeatmap";
import { buildBowelHeatmap, type BowelHeatmapDay, type BowelHeatmapRange, type BowelHeatmapWeek } from "./bowelHeatmap";

export type { BowelHeatmapRange } from "./bowelHeatmap";

const RANGE_META: Record<BowelHeatmapRange, { label: string }> = {
  "3m": { label: "3M" },
  "6m": { label: "6M" },
  "1y": { label: "1Y" },
  "all": { label: "ALL" },
};

const RANGE_KEYS: readonly BowelHeatmapRange[] = ["3m", "6m", "1y", "all"];
const WEEKDAY_LABELS = ["M", "", "W", "", "F", "", "S"] as const;
const CELL_SIZE = 13;
const CELL_GAP = 3;
const MONTH_ROW_HEIGHT = 16;
const MODAL_HANDOFF_DELAY_MS = 500;
const SINGLE_ENTRY_OPACITY = 0.55;
const MULTI_ENTRY_OPACITY = 1;

function formatFullDate(dateKey: DateKey): string {
  return parseDateKey(dateKey).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function cellAccessibilityLabel(day: BowelHeatmapDay): string {
  if (day.state === "logged" && day.avgBristol !== null) {
    const noun = day.count === 1 ? "entry" : "entries";
    return `${day.dateKey}, ${day.count} ${noun}, average Bristol ${day.avgBristol.toFixed(1)}`;
  }
  return `${day.dateKey}, no bowel entries`;
}

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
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
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  segBtnActive: {
    backgroundColor: c.surface,
  },
  statsGrid: {
    gap: space.xs,
  },
  statsRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  statTile: {
    flex: 1,
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    gap: 2,
  },
  calendarCard: {
    backgroundColor: c.page,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.sm,
  },
  gridRow: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  weekdayCol: {
    paddingTop: MONTH_ROW_HEIGHT + CELL_GAP,
    gap: CELL_GAP,
    marginRight: space.xs,
  },
  weekdayCell: {
    height: CELL_SIZE,
    justifyContent: "center",
    alignItems: "flex-end",
    minWidth: 12,
  },
  weekdayText: {
    fontSize: 9.5,
    lineHeight: CELL_SIZE,
  },
  gridScroll: {
    flex: 1,
  },
  gridColumnsWrap: {
    gap: CELL_GAP,
    paddingRight: 28,
  },
  monthRow: {
    flexDirection: "row",
    gap: CELL_GAP,
    height: MONTH_ROW_HEIGHT,
  },
  monthCell: {
    width: CELL_SIZE,
    overflow: "visible",
    justifyContent: "flex-end",
  },
  monthLabelText: {
    width: 48,
    fontSize: 10,
    lineHeight: 13,
  },
  weeksRow: {
    flexDirection: "row",
    gap: CELL_GAP,
  },
  weekCol: {
    gap: CELL_GAP,
  },
  cellBase: {
    width: CELL_SIZE,
    height: CELL_SIZE,
    borderRadius: 3,
    overflow: "hidden",
  },
  cellFuture: {
    width: CELL_SIZE,
    height: CELL_SIZE,
  },
  cellUnlogged: {
    backgroundColor: "transparent",
    borderWidth: 1,
    borderColor: c.border,
  },
  cellSelectedRing: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 3,
    borderWidth: 1.5,
    borderColor: c.text,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    columnGap: space.sm,
    rowGap: space.xs,
    paddingTop: 2,
  },
  legendGroup: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.sm,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  legendSwatch: {
    width: 11,
    height: 11,
    borderRadius: 2.5,
    overflow: "hidden",
  },
  inspectorBar: {
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.xs,
  },
  inspectorHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  inspectorActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  logDayBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primary,
    borderRadius: radius.pill,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  pillsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  entryPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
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
  openDayBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
}));

const HeatmapWeekColumn = memo(function HeatmapWeekColumn({
  week,
  selectedDateKey,
  onSelectDateKey,
}: {
  week: BowelHeatmapWeek;
  selectedDateKey: DateKey | null;
  onSelectDateKey: (dateKey: DateKey) => void;
}) {
  const st = useSt();
  const c = useColors();

  return (
    <View style={st.weekCol}>
      {week.days.map((day) => {
        if (day.state === "future") {
          return <View key={day.dateKey} style={st.cellFuture} />;
        }

        const isSelected = selectedDateKey === day.dateKey;
        const fillColor = day.category !== null ? bristolBucketColors(c, day.category).fg : null;
        const fillOpacity = day.intensity === 2 ? MULTI_ENTRY_OPACITY : SINGLE_ENTRY_OPACITY;

        return (
          <Pressable
            key={day.dateKey}
            accessibilityRole="button"
            accessibilityLabel={cellAccessibilityLabel(day)}
            accessibilityState={{ selected: isSelected }}
            onPress={() => onSelectDateKey(day.dateKey)}
            style={[st.cellBase, day.state === "unlogged" ? st.cellUnlogged : null]}
          >
            {fillColor !== null ? (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: fillColor, opacity: fillOpacity }]} />
            ) : null}
            {isSelected ? <View pointerEvents="none" style={st.cellSelectedRing} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
});

export interface BowelHeatmapSheetProps {
  visible: boolean;
  onClose: () => void;
  entries: readonly BowelEntry[];
  endDateKey: DateKey;
  onOpenDay?: (date: DateKey) => void;
  onEditEntry?: (entry: BowelEntry) => void;
  onLogForDate?: (date: DateKey) => void;
}

export function BowelHeatmapSheet({
  visible,
  onClose,
  entries,
  endDateKey,
  onOpenDay,
  onEditEntry,
  onLogForDate,
}: BowelHeatmapSheetProps) {
  const st = useSt();
  const c = useColors();
  const [range, setRange] = useState<BowelHeatmapRange>("1y");
  const [selectedDateKey, setSelectedDateKey] = useState<DateKey | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const handoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (handoffTimerRef.current !== null) {
        clearTimeout(handoffTimerRef.current);
      }
    };
  }, []);

  const heatmap = useMemo(
    () => (visible ? buildBowelHeatmap(entries, range, endDateKey) : null),
    [visible, entries, range, endDateKey],
  );

  const dayByDate = useMemo(() => {
    const map = new Map<DateKey, BowelHeatmapDay>();
    if (!heatmap) return map;
    for (const week of heatmap.weeks) {
      for (const day of week.days) {
        if (day.state !== "future") {
          map.set(day.dateKey, day);
        }
      }
    }
    return map;
  }, [heatmap]);

  const handleSelectDateKey = useCallback((dateKey: DateKey) => {
    setSelectedDateKey(dateKey);
  }, []);

  if (!visible || !heatmap) {
    return null;
  }

  const rangeLabel = RANGE_META[range].label;
  const sheetSubtitle = `Last ${heatmap.weekCount} weeks · tap any day`;
  const activeDateKey =
    selectedDateKey !== null && dayByDate.has(selectedDateKey) ? selectedDateKey : heatmap.defaultSelectedDateKey;
  const selectedDay = dayByDate.get(activeDateKey) ?? dayByDate.get(heatmap.defaultSelectedDateKey) ?? null;

  const handleOpenDay = () => {
    if (!selectedDay || !onOpenDay) return;
    onClose();
    onOpenDay(selectedDay.dateKey);
  };

  const scheduleHandoff = (action: () => void) => {
    onClose();
    if (handoffTimerRef.current !== null) {
      clearTimeout(handoffTimerRef.current);
    }
    handoffTimerRef.current = setTimeout(() => {
      handoffTimerRef.current = null;
      action();
    }, MODAL_HANDOFF_DELAY_MS);
  };

  const handlePressEntry = (entry: BowelEntry) => {
    if (!onEditEntry) return;
    scheduleHandoff(() => onEditEntry(entry));
  };

  const handleLogForDate = () => {
    if (!selectedDay || !onLogForDate) return;
    const dateKey = selectedDay.dateKey;
    scheduleHandoff(() => onLogForDate(dateKey));
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Bowel Calendar" subtitle={sheetSubtitle} variant="bottom">
      <ScrollView contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        <View style={st.segBar}>
          {RANGE_KEYS.map((key) => {
            const active = range === key;
            const optLabel = RANGE_META[key].label;
            return (
              <Tappable
                key={key}
                label={`Show ${optLabel} bowel calendar`}
                selected={active}
                onPress={() => {
                  setRange(key);
                  setSelectedDateKey(null);
                }}
                style={[st.segBtn, active ? st.segBtnActive : null]}
              >
                <Text variant="caption" style={{ fontWeight: "700" }} color={active ? "primary" : "textMuted"}>
                  {optLabel}
                </Text>
              </Tappable>
            );
          })}
        </View>

        <View style={st.statsGrid}>
          <View style={st.statsRow}>
            <View style={st.statTile}>
              <Text variant="caption" color="textSubtle" numberOfLines={1}>
                Ideal streak
              </Text>
              <Text
                variant="bodyStrong"
                color={heatmap.currentIdealStreak > 0 ? "success" : "text"}
                tabular
                numberOfLines={1}
              >
                {formatStreakDays(heatmap.currentIdealStreak)}
              </Text>
            </View>

            <View style={st.statTile}>
              <Text variant="caption" color="textSubtle" numberOfLines={1}>
                Longest streak
              </Text>
              <Text variant="bodyStrong" tabular numberOfLines={1}>
                {formatStreakDays(heatmap.longestIdealStreak)}
              </Text>
            </View>

            <View style={st.statTile}>
              <Text variant="caption" color="textSubtle" numberOfLines={1}>
                Logged ({rangeLabel})
              </Text>
              <Text variant="bodyStrong" tabular numberOfLines={1}>
                {formatStreakDays(heatmap.loggedDays)}
              </Text>
              <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                {heatmap.totalEntries} {heatmap.totalEntries === 1 ? "entry" : "entries"}
              </Text>
            </View>
          </View>

          <View style={st.statsRow}>
            <View style={st.statTile}>
              <Text variant="caption" color="textSubtle" numberOfLines={1}>
                Ideal (3–4)
              </Text>
              <Text
                variant="bodyStrong"
                color={heatmap.totalEntries > 0 ? "success" : "text"}
                tabular
                numberOfLines={1}
              >
                {heatmap.totalEntries > 0 ? `${heatmap.idealPct}%` : "—"}
              </Text>
              <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                {heatmap.avgBristol !== null ? `Avg Bristol ${heatmap.avgBristol.toFixed(1)}` : "No entries"}
              </Text>
            </View>

            <View style={st.statTile}>
              <Text variant="caption" color="textSubtle" numberOfLines={1}>
                Avg / week
              </Text>
              <Text variant="bodyStrong" tabular numberOfLines={1}>
                {heatmap.totalEntries > 0 ? `${heatmap.avgPerWeek.toFixed(1)} / wk` : "—"}
              </Text>
              <Text
                variant="caption"
                color={heatmap.redFlagCount > 0 ? "danger" : "textMuted"}
                numberOfLines={1}
                tabular
              >
                {heatmap.redFlagCount > 0
                  ? `${heatmap.redFlagCount} red ${heatmap.redFlagCount === 1 ? "flag" : "flags"}`
                  : "0 red flags"}
              </Text>
            </View>
          </View>
        </View>

        <View style={st.calendarCard}>
          <View style={st.gridRow}>
            <View style={st.weekdayCol}>
              {WEEKDAY_LABELS.map((label, idx) => (
                <View key={idx} style={st.weekdayCell}>
                  {label ? (
                    <Text variant="caption" color="textSubtle" style={st.weekdayText}>
                      {label}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>

            <ScrollView
              ref={scrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              style={st.gridScroll}
              onContentSizeChange={() => {
                scrollRef.current?.scrollToEnd({ animated: false });
              }}
            >
              <View style={st.gridColumnsWrap}>
                <View style={st.monthRow}>
                  {heatmap.weeks.map((week) => (
                    <View key={`m-${week.weekStartKey}`} style={st.monthCell}>
                      {week.monthLabel ? (
                        <Text variant="caption" color="textSubtle" numberOfLines={1} style={st.monthLabelText}>
                          {week.monthLabel}
                        </Text>
                      ) : null}
                    </View>
                  ))}
                </View>

                <View style={st.weeksRow}>
                  {heatmap.weeks.map((week) => {
                    const weekEndKey = week.days[6]?.dateKey ?? week.weekStartKey;
                    const weekHasSelected =
                      selectedDay !== null &&
                      selectedDay.dateKey >= week.weekStartKey &&
                      selectedDay.dateKey <= weekEndKey;
                    return (
                      <HeatmapWeekColumn
                        key={week.weekStartKey}
                        week={week}
                        selectedDateKey={weekHasSelected ? selectedDay.dateKey : null}
                        onSelectDateKey={handleSelectDateKey}
                      />
                    );
                  })}
                </View>
              </View>
            </ScrollView>
          </View>

          <View style={st.legendRow}>
            <View style={st.legendGroup}>
              <View style={st.legendItem}>
                <View style={[st.legendSwatch, st.cellUnlogged]} />
                <Text variant="caption" color="textSubtle">
                  No log
                </Text>
              </View>
              <View style={st.legendItem}>
                <View style={st.legendSwatch}>
                  <View style={[StyleSheet.absoluteFill, { backgroundColor: c.warning }]} />
                </View>
                <Text variant="caption" color="textSubtle">
                  Constipated (1–2)
                </Text>
              </View>
              <View style={st.legendItem}>
                <View style={st.legendSwatch}>
                  <View style={[StyleSheet.absoluteFill, { backgroundColor: c.success }]} />
                </View>
                <Text variant="caption" color="textSubtle">
                  Ideal (3–4)
                </Text>
              </View>
              <View style={st.legendItem}>
                <View style={st.legendSwatch}>
                  <View style={[StyleSheet.absoluteFill, { backgroundColor: c.danger }]} />
                </View>
                <Text variant="caption" color="textSubtle">
                  Loose (5–7)
                </Text>
              </View>
            </View>

            <View style={st.legendItem}>
              <View style={st.legendSwatch}>
                <View
                  style={[StyleSheet.absoluteFill, { backgroundColor: c.success, opacity: SINGLE_ENTRY_OPACITY }]}
                />
              </View>
              <Text variant="caption" color="textSubtle">
                1x
              </Text>
              <View style={st.legendSwatch}>
                <View style={[StyleSheet.absoluteFill, { backgroundColor: c.success, opacity: MULTI_ENTRY_OPACITY }]} />
              </View>
              <Text variant="caption" color="textSubtle">
                2x+
              </Text>
            </View>
          </View>
        </View>

        {selectedDay ? (
          <View style={st.inspectorBar}>
            <View style={st.inspectorHeader}>
              <Text variant="smallStrong" numberOfLines={1} style={{ flex: 1 }}>
                {formatFullDate(selectedDay.dateKey)}
              </Text>
              <View style={st.inspectorActions}>
                {onLogForDate ? (
                  <Tappable
                    label={`Log bowel movement for ${formatFullDate(selectedDay.dateKey)}`}
                    onPress={handleLogForDate}
                    style={st.logDayBtn}
                  >
                    <Icon name="plus" size={12} color="primary" />
                    <Text variant="caption" color="primary" style={{ fontWeight: "700" }}>
                      Log
                    </Text>
                  </Tappable>
                ) : null}
                {onOpenDay ? (
                  <Tappable
                    label={`Open ${formatFullDate(selectedDay.dateKey)} in Food Log`}
                    onPress={handleOpenDay}
                    style={st.openDayBtn}
                  >
                    <Text variant="caption" color="text" style={{ fontWeight: "600" }}>
                      Open Day
                    </Text>
                    <Icon name="chevronRight" size={13} color="textMuted" />
                  </Tappable>
                ) : null}
              </View>
            </View>

            {selectedDay.entries.length > 0 ? (
              <View style={st.pillsRow}>
                {selectedDay.entries.map((entry) => {
                  const category = getBristolCategory(entry.bristolType);
                  const bucket = bristolBucketColors(c, category);
                  const timeStr = formatBowelTime(entry.hour, entry.minute);
                  const hasFlag = Boolean(entry.blood || entry.mucus);
                  return (
                    <Tappable
                      key={entry.id}
                      label={`Edit bowel entry at ${timeStr}, Type ${entry.bristolType}`}
                      disabled={!onEditEntry}
                      onPress={() => handlePressEntry(entry)}
                      style={[st.entryPill, { backgroundColor: bucket.bg, borderColor: bucket.fg }]}
                    >
                      <View style={[st.pillDot, { backgroundColor: bucket.fg }]} />
                      <Text variant="caption" color="text" tabular style={{ fontWeight: "600" }}>
                        {timeStr} · T{entry.bristolType}
                      </Text>
                      {hasFlag ? <View style={st.flagDot} /> : null}
                    </Tappable>
                  );
                })}
              </View>
            ) : (
              <Text variant="caption" color="textMuted">
                No bowel entries logged
              </Text>
            )}
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
