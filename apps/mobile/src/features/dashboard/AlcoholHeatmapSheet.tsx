import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  ALCOHOL_KCAL_PER_GRAM,
  DEFAULT_STANDARD_DRINK_GRAMS,
  formatKcal,
  parseDateKey,
  roundKcal,
  type AlcoholFreeStreakSummary,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type StandardDrinkGrams,
} from "@diana/contracts";
import { Icon, Sheet, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";
import {
  buildAlcoholHeatmap,
  formatAlcoholGrams,
  formatDrinks,
  formatStreakDays,
  type AlcoholHeatmapDay,
  type AlcoholHeatmapRange,
  type AlcoholHeatmapWeek,
} from "./alcoholHeatmap";

const RANGE_META: Record<AlcoholHeatmapRange, { label: string; subtitle: string }> = {
  "3m": { label: "3M", subtitle: "Last 13 weeks · tap any day" },
  "6m": { label: "6M", subtitle: "Last 26 weeks · tap any day" },
  "1y": { label: "1Y", subtitle: "Last 52 weeks · tap any day" },
  "all": { label: "ALL", subtitle: "All logged history · tap any day" },
};

const RANGE_KEYS: readonly AlcoholHeatmapRange[] = ["3m", "6m", "1y", "all"];
const WEEKDAY_LABELS = ["M", "", "W", "", "F", "", "S"] as const;
const CELL_SIZE = 13;
const CELL_GAP = 3;
const MONTH_ROW_HEIGHT = 16;
const MODAL_HANDOFF_DELAY_MS = 500;

const LEVEL_OPACITY: Record<1 | 2 | 3 | 4, number> = {
  1: 0.28,
  2: 0.52,
  3: 0.78,
  4: 1,
};

const CLEAN_FILL_OPACITY = 0.28;
const LEGEND_LEVELS: readonly (1 | 2 | 3 | 4)[] = [1, 2, 3, 4];

function formatFullDate(dateKey: DateKey): string {
  const d = parseDateKey(dateKey);
  return d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function cellAccessibilityLabel(day: AlcoholHeatmapDay): string {
  if (day.alcoholGrams > 0) {
    return `${day.dateKey}, ${formatAlcoholGrams(day.alcoholGrams)}g alcohol`;
  }
  if (day.state === "clean") {
    return `${day.dateKey}, ${day.isFasting ? "fasting, alcohol-free" : "alcohol-free"}`;
  }
  return `${day.dateKey}, no entries`;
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
  statLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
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
  cellCleanBorder: {
    borderWidth: 1,
    borderColor: c.success,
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
    gap: space.sm,
    paddingTop: 2,
  },
  legendGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  legendScale: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  legendSwatch: {
    width: 11,
    height: 11,
    borderRadius: 2.5,
    overflow: "hidden",
  },
  inspectorBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  inspectorText: {
    flex: 1,
    gap: 2,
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
  alcoholColor,
  successColor,
  onSelectDateKey,
}: {
  week: AlcoholHeatmapWeek;
  selectedDateKey: DateKey | null;
  alcoholColor: string;
  successColor: string;
  onSelectDateKey: (dateKey: DateKey) => void;
}) {
  const st = useSt();

  return (
    <View style={st.weekCol}>
      {week.days.map((day) => {
        if (day.state === "future") {
          return <View key={day.dateKey} style={st.cellFuture} />;
        }

        const isSelected = selectedDateKey === day.dateKey;
        const levelOpacity = typeof day.state === "number" ? LEVEL_OPACITY[day.state] : null;

        return (
          <Pressable
            key={day.dateKey}
            accessibilityRole="button"
            accessibilityLabel={cellAccessibilityLabel(day)}
            accessibilityState={{ selected: isSelected }}
            onPress={() => onSelectDateKey(day.dateKey)}
            style={[
              st.cellBase,
              day.state === "unlogged" ? st.cellUnlogged : null,
              day.state === "clean" ? st.cellCleanBorder : null,
            ]}
          >
            {day.state === "clean" ? (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: successColor, opacity: CLEAN_FILL_OPACITY }]} />
            ) : null}
            {levelOpacity !== null ? (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: alcoholColor, opacity: levelOpacity }]} />
            ) : null}
            {isSelected ? <View pointerEvents="none" style={st.cellSelectedRing} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
});

export function AlcoholHeatmapSheet({
  visible,
  onClose,
  entries,
  dayFlags,
  endDateKey,
  standardDrinkGrams = DEFAULT_STANDARD_DRINK_GRAMS,
  alcoholStreak,
  onSelectDate,
  onPressStreakStart,
}: {
  visible: boolean;
  onClose: () => void;
  entries: readonly FoodEntry[];
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  endDateKey: DateKey;
  standardDrinkGrams?: StandardDrinkGrams;
  alcoholStreak: AlcoholFreeStreakSummary;
  onSelectDate?: (date: DateKey) => void;
  onPressStreakStart?: () => void;
}) {
  const st = useSt();
  const c = useColors();
  const [range, setRange] = useState<AlcoholHeatmapRange>("1y");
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
    () => (visible ? buildAlcoholHeatmap(entries, dayFlags, endDateKey, range, standardDrinkGrams) : null),
    [visible, entries, dayFlags, endDateKey, range, standardDrinkGrams],
  );

  const dayByDate = useMemo(() => {
    const map = new Map<DateKey, AlcoholHeatmapDay>();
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

  const { label: rangeLabel, subtitle: sheetSubtitle } = RANGE_META[range];
  const activeDateKey =
    selectedDateKey !== null && dayByDate.has(selectedDateKey) ? selectedDateKey : heatmap.defaultSelectedDateKey;
  const selectedDay = dayByDate.get(activeDateKey) ?? dayByDate.get(heatmap.defaultSelectedDateKey) ?? null;

  const hasStreakHistory = alcoholStreak.effectiveStartDate !== null;
  const longestStreakValue = hasStreakHistory ? formatStreakDays(alcoholStreak.longestStreak) : "—";

  const handleOpenDay = () => {
    if (!selectedDay || !onSelectDate) return;
    onClose();
    onSelectDate(selectedDay.dateKey);
  };

  const handleEditStreakStart = () => {
    if (!onPressStreakStart) return;
    onClose();
    if (handoffTimerRef.current !== null) {
      clearTimeout(handoffTimerRef.current);
    }
    handoffTimerRef.current = setTimeout(() => {
      handoffTimerRef.current = null;
      onPressStreakStart();
    }, MODAL_HANDOFF_DELAY_MS);
  };

  const longestStreakContent = (
    <>
      <View style={st.statLabelRow}>
        <Text variant="caption" color="textSubtle" numberOfLines={1} style={{ flex: 1 }}>
          Longest streak
        </Text>
        {onPressStreakStart ? <Icon name="pencil" size={11} color="textSubtle" /> : null}
      </View>
      <Text variant="bodyStrong" tabular numberOfLines={1}>
        {longestStreakValue}
      </Text>
    </>
  );

  return (
    <Sheet visible={visible} onClose={onClose} title="Alcohol Calendar" subtitle={sheetSubtitle} variant="bottom">
      <ScrollView contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        <View style={st.segBar}>
          {RANGE_KEYS.map((key) => {
            const active = range === key;
            const optLabel = RANGE_META[key].label;
            return (
              <Tappable
                key={key}
                label={`Show ${optLabel} alcohol calendar`}
                selected={active}
                onPress={() => {
                  setRange(key);
                  setSelectedDateKey(null);
                }}
                style={[st.segBtn, active ? st.segBtnActive : null]}
              >
                <Text variant="caption" style={{ fontWeight: "700" }} color={active ? "alcohol" : "textMuted"}>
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
                Current streak
              </Text>
              <Text
                variant="bodyStrong"
                color={hasStreakHistory && alcoholStreak.currentStreak > 0 ? "success" : "text"}
                tabular
                numberOfLines={1}
              >
                {hasStreakHistory ? formatStreakDays(alcoholStreak.currentStreak) : "—"}
              </Text>
            </View>

            {onPressStreakStart ? (
              <Tappable
                label={`Longest streak ${hasStreakHistory ? longestStreakValue : "none"}. Tap to change streak start date`}
                onPress={handleEditStreakStart}
                style={st.statTile}
              >
                {longestStreakContent}
              </Tappable>
            ) : (
              <View style={st.statTile}>{longestStreakContent}</View>
            )}

            <View style={st.statTile}>
              <Text variant="caption" color="textSubtle" numberOfLines={1}>
                Alcohol ({rangeLabel})
              </Text>
              <Text variant="bodyStrong" color={heatmap.alcoholDays > 0 ? "alcohol" : "text"} tabular numberOfLines={1}>
                {formatStreakDays(heatmap.alcoholDays)}
              </Text>
              <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                {formatDrinks(heatmap.totalStandardDrinks)}
              </Text>
            </View>
          </View>

          <View style={st.statsRow}>
            <View style={st.statTile}>
              <Text variant="caption" color="textSubtle" numberOfLines={1}>
                Avg / month
              </Text>
              <Text variant="bodyStrong" tabular numberOfLines={1}>
                {formatAlcoholGrams(heatmap.avgGramsPerMonth)} g
              </Text>
              <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                {formatDrinks(heatmap.avgDrinksPerMonth)} / mo
              </Text>
            </View>

            <View style={st.statTile}>
              <Text variant="caption" color="textSubtle" numberOfLines={1}>
                Avg / year
              </Text>
              <Text variant="bodyStrong" tabular numberOfLines={1}>
                {formatAlcoholGrams(heatmap.avgGramsPerYear)} g
              </Text>
              <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                {formatDrinks(heatmap.avgDrinksPerYear)} / yr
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
                        alcoholColor={c.alcohol}
                        successColor={c.success}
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
                <View style={[st.legendSwatch, st.cellCleanBorder]}>
                  <View
                    style={[StyleSheet.absoluteFill, { backgroundColor: c.success, opacity: CLEAN_FILL_OPACITY }]}
                  />
                </View>
                <Text variant="caption" color="textSubtle">
                  Alcohol-free
                </Text>
              </View>
            </View>

            <View style={st.legendScale}>
              <Text variant="caption" color="textSubtle">
                Less
              </Text>
              {LEGEND_LEVELS.map((lvl) => (
                <View key={lvl} style={st.legendSwatch}>
                  <View
                    style={[StyleSheet.absoluteFill, { backgroundColor: c.alcohol, opacity: LEVEL_OPACITY[lvl] }]}
                  />
                </View>
              ))}
              <Text variant="caption" color="textSubtle">
                More
              </Text>
            </View>
          </View>
        </View>

        {selectedDay ? (
          <View style={st.inspectorBar}>
            <View style={st.inspectorText}>
              <Text variant="smallStrong" numberOfLines={1}>
                {formatFullDate(selectedDay.dateKey)}
              </Text>
              {selectedDay.alcoholGrams > 0 ? (
                <Text variant="caption" color="alcohol" tabular numberOfLines={1}>
                  {formatAlcoholGrams(selectedDay.alcoholGrams)} g · {formatDrinks(selectedDay.standardDrinks)} ·{" "}
                  {formatKcal(roundKcal(selectedDay.alcoholGrams * ALCOHOL_KCAL_PER_GRAM))} kcal
                </Text>
              ) : selectedDay.state === "clean" ? (
                <Text variant="caption" color="success" numberOfLines={1}>
                  0 g · {selectedDay.isFasting ? "Fasting (alcohol-free)" : "Alcohol-free day"}
                </Text>
              ) : (
                <Text variant="caption" color="textMuted" numberOfLines={1}>
                  No food entries logged
                </Text>
              )}
            </View>

            {onSelectDate ? (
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
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
