import { useEffect, useMemo, useRef, type ComponentRef } from "react";
import { ScrollView, View } from "react-native";
import {
  calorieAdherence,
  formatKcal,
  parseDateKey,
  shiftDateKey,
  toDateKey,
  type CalorieAdherence,
  type DateKey,
} from "@diana/contracts";
import { Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";

const ITEM_WIDTH = 56;
const ITEM_GAP = 6;
const ITEM_STRIDE = ITEM_WIDTH + ITEM_GAP;
const DAYS_BEFORE = 30;
const DAYS_AFTER = 10;

const useSt = themedStyles((c) => ({
  wrap: {
    paddingBottom: space.sm,
  },
  content: {
    paddingHorizontal: space.lg,
    gap: ITEM_GAP,
  },
  cell: {
    width: ITEM_WIDTH,
    alignItems: "center",
    paddingVertical: 6,
    paddingHorizontal: 3,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    gap: 2,
  },
  selectedCell: {
    borderColor: c.primary,
    borderWidth: 1.5,
    backgroundColor: c.primarySoft,
  },
  todayCell: {
    borderColor: c.borderStrong,
  },
  bar: {
    width: 24,
    height: 3,
    borderRadius: radius.pill,
    marginTop: 2,
  },
}));

function barColorFor(adherence: CalorieAdherence, c: ReturnType<typeof useColors>): string {
  switch (adherence) {
    case "empty":
      return c.border;
    case "under":
      return c.carbs;
    case "on-target":
      return c.success;
    case "near-over":
      return c.warning;
    case "over":
      return c.danger;
  }
}

export function DayScrollbar({
  selectedDate,
  todayDate,
  caloriesByDate,
  plannedCaloriesByDate,
  targetKcal,
  onSelectDate,
}: {
  selectedDate: DateKey;
  todayDate?: DateKey;
  caloriesByDate: Readonly<Record<DateKey, number>>;
  plannedCaloriesByDate?: Readonly<Record<DateKey, number>>;
  targetKcal: number;
  onSelectDate: (date: DateKey) => void;
}) {
  const st = useSt();
  const c = useColors();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const containerWidthRef = useRef(360);
  const todayKey = todayDate ?? toDateKey(new Date());

  // Build scrollable window centered around selectedDate (or today if within range)
  const days = useMemo<DateKey[]>(() => {
    const out: DateKey[] = [];
    for (let offset = -DAYS_BEFORE; offset <= DAYS_AFTER; offset += 1) {
      out.push(shiftDateKey(selectedDate, offset));
    }
    return out;
  }, [selectedDate]);

  useEffect(() => {
    const selectedIdx = DAYS_BEFORE;
    const x = Math.max(0, selectedIdx * ITEM_STRIDE + space.lg - containerWidthRef.current / 2 + ITEM_WIDTH / 2);
    scrollRef.current?.scrollTo({ x, animated: false });
  }, [selectedDate]);

  return (
    <View
      style={st.wrap}
      onLayout={(e) => {
        const width = e.nativeEvent.layout.width;
        if (width > 0) {
          containerWidthRef.current = width;
          const x = Math.max(0, DAYS_BEFORE * ITEM_STRIDE + space.lg - width / 2 + ITEM_WIDTH / 2);
          scrollRef.current?.scrollTo({ x, animated: false });
        }
      }}
    >
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={st.content}
        onContentSizeChange={() => {
          const width = containerWidthRef.current;
          if (width > 0) {
            const x = Math.max(0, DAYS_BEFORE * ITEM_STRIDE + space.lg - width / 2 + ITEM_WIDTH / 2);
            scrollRef.current?.scrollTo({ x, animated: false });
          }
        }}
      >
        {days.map((dateKey) => {
          const d = parseDateKey(dateKey);
          const weekday = d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 3);
          const dayNum = d.getDate();
          const kcal = caloriesByDate[dateKey] ?? 0;
          const plannedKcal = plannedCaloriesByDate?.[dateKey] ?? 0;
          const isPlannedOnly = kcal === 0 && plannedKcal > 0;
          const plannedRemaining = targetKcal - plannedKcal;
          const isPlannedHardOver = isPlannedOnly && targetKcal > 0 && plannedKcal > targetKcal * 1.05;
          const isSelected = dateKey === selectedDate;
          const isToday = dateKey === todayKey;
          const adherence = calorieAdherence(kcal, targetKcal);
          const valueText =
            kcal > 0
              ? formatKcal(kcal)
              : isPlannedOnly
                ? plannedRemaining < 0
                  ? `+${formatKcal(Math.abs(plannedRemaining))}`
                  : formatKcal(plannedRemaining)
                : "—";
          const valueColor =
            kcal > 0 ? "textBody" : isPlannedHardOver ? "danger" : isPlannedOnly ? "warning" : "textSubtle";
          const indicatorColor = isPlannedHardOver ? c.danger : isPlannedOnly ? c.warning : barColorFor(adherence, c);

          return (
            <Tappable
              key={dateKey}
              selected={isSelected}
              label={
                isPlannedOnly
                  ? plannedRemaining < 0
                    ? `${weekday} ${dayNum}, ${plannedKcal} planned calories, ${Math.abs(plannedRemaining)} over target`
                    : `${weekday} ${dayNum}, ${plannedKcal} planned calories, ${plannedRemaining} remaining`
                  : plannedKcal > 0
                    ? `${weekday} ${dayNum}, ${kcal} calories logged, ${plannedKcal} planned`
                    : `${weekday} ${dayNum}, ${kcal} calories`
              }
              onPress={() => onSelectDate(dateKey)}
              style={[st.cell, isToday && !isSelected ? st.todayCell : null, isSelected ? st.selectedCell : null]}
            >
              <Text variant="caption" color={isSelected ? "primary" : isToday ? "text" : "textMuted"}>
                {isToday ? "Today" : weekday}
              </Text>
              <Text variant="bodyStrong" color={isSelected ? "primary" : "text"} tabular>
                {dayNum}
              </Text>
              <Text variant="caption" color={valueColor} numberOfLines={1} tabular>
                {valueText}
              </Text>
              <View style={[st.bar, { backgroundColor: indicatorColor }]} />
            </Tappable>
          );
        })}
      </ScrollView>
    </View>
  );
}
