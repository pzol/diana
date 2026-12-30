import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  formatHour,
  formatKcal,
  getMonthGrid,
  parseDateKey,
  shiftDateKey,
  WEEKDAY_SHORT_LABELS,
  type DateKey,
  type FoodEntry,
  type Hour,
} from "@diana/contracts";
import { dayCaloriesAndPlannedMaps } from "@/store/foodLogEngine";
import {
  Button,
  Heading,
  IconButton,
  Sheet,
  Tappable,
  Text,
  themedStyles,
  useColors,
  layout,
  radius,
  space,
} from "@/ui";
import {
  formatMealCalendarCtaLabel,
  formatMealCalendarDayHint,
  formatMealCalendarDayLabel,
  formatMealCalendarMonthTitle,
  getCalendarDayStatus,
  shiftCalendarMonth,
} from "./mealDayCalendarHelpers";

type MealDayCalendarSheetProps = {
  visible: boolean;
  mealTitle: string;
  mealKcal: number;
  typicalHour: Hour;
  todayKey: DateKey;
  entries: readonly FoodEntry[];
  onClose: () => void;
  onConfirm: (dateKey: DateKey) => void;
};

const useSt = themedStyles((c) => ({
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.md,
    gap: space.md,
  },
  quickPickRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  quickPickPill: {
    minHeight: layout.touch,
    justifyContent: "center",
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  quickPickPillActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  calendarCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.page,
    padding: space.sm,
    gap: space.xs,
  },
  monthNavRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  weekdayRow: {
    flexDirection: "row",
    paddingVertical: 2,
  },
  weekdayCell: {
    flex: 1,
    alignItems: "center",
  },
  weeksContainer: {
    gap: space.xs,
    minHeight: 6 * layout.touch + 5 * space.xs,
  },
  weekRow: {
    flexDirection: "row",
    gap: 2,
  },
  dayCell: {
    flex: 1,
    minHeight: layout.touch,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: "transparent",
    gap: 2,
  },
  dayCellOut: {
    opacity: 0.35,
  },
  dayCellToday: {
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  dayCellSelected: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  statusDot: {
    width: 4,
    height: 4,
    borderRadius: radius.pill,
  },
  calendarFooter: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingTop: space.sm,
    marginTop: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  legendDot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
  },
  dayHint: {
    flexShrink: 1,
  },
}));

export function MealDayCalendarSheet({ visible, ...rest }: MealDayCalendarSheetProps) {
  if (!visible) return null;
  return <MealDayCalendarSheetContent key={rest.todayKey} {...rest} />;
}

function MealDayCalendarSheetContent({
  mealTitle,
  mealKcal,
  typicalHour,
  todayKey,
  entries,
  onClose,
  onConfirm,
}: Omit<MealDayCalendarSheetProps, "visible">) {
  const st = useSt();
  const c = useColors();

  const initialDate = parseDateKey(todayKey);
  const [selectedKey, setSelectedKey] = useState<DateKey>(todayKey);
  const [viewYear, setViewYear] = useState(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialDate.getMonth());

  const tomorrowKey = useMemo(() => shiftDateKey(todayKey, 1), [todayKey]);
  const { eaten, planned } = useMemo(() => dayCaloriesAndPlannedMaps(entries), [entries]);
  const grid = useMemo(() => getMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const selectDate = (dateKey: DateKey) => {
    const parsed = parseDateKey(dateKey);
    setSelectedKey(dateKey);
    setViewYear(parsed.getFullYear());
    setViewMonth(parsed.getMonth());
  };

  const handleShiftMonth = (delta: number) => {
    const next = shiftCalendarMonth(viewYear, viewMonth, delta);
    setViewYear(next.year);
    setViewMonth(next.monthIndex);
  };

  const selectedDayHint = formatMealCalendarDayHint(selectedKey, eaten, planned);

  return (
    <Sheet
      visible
      variant="bottom"
      onClose={onClose}
      title={`Add "${mealTitle}"`}
      subtitle={`${formatKcal(mealKcal)} kcal · adds to Food Log at ${formatHour(typicalHour)}`}
      footer={
        <Button
          title={formatMealCalendarCtaLabel(selectedKey, todayKey)}
          variant="primary"
          fullWidth
          onPress={() => onConfirm(selectedKey)}
        />
      }
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        <View style={st.quickPickRow}>
          {[
            { label: "Today", key: todayKey },
            { label: "Tomorrow", key: tomorrowKey },
          ].map((opt) => {
            const active = selectedKey === opt.key;
            return (
              <Tappable
                key={opt.label}
                label={`Select ${opt.label}`}
                selected={active}
                onPress={() => selectDate(opt.key)}
                style={[st.quickPickPill, active ? st.quickPickPillActive : null]}
              >
                <Text variant="smallStrong" color={active ? "primaryText" : "textBody"}>
                  {opt.label}
                </Text>
              </Tappable>
            );
          })}
        </View>

        <View style={st.calendarCard}>
          <View style={st.monthNavRow}>
            <IconButton icon="chevronLeft" label="Previous month" onPress={() => handleShiftMonth(-1)} />
            <Heading level={3} tabular>
              {formatMealCalendarMonthTitle(viewYear, viewMonth)}
            </Heading>
            <IconButton icon="chevronRight" label="Next month" onPress={() => handleShiftMonth(1)} />
          </View>

          <View style={st.weekdayRow}>
            {WEEKDAY_SHORT_LABELS.map((day) => (
              <View key={day} style={st.weekdayCell}>
                <Text variant="caption" color="textMuted">
                  {day}
                </Text>
              </View>
            ))}
          </View>

          <View style={st.weeksContainer}>
            {grid.map((week, weekIdx) => (
              <View key={weekIdx} style={st.weekRow}>
                {week.map((cell) => {
                  const isSelected = cell.dateKey === selectedKey;
                  const isToday = cell.dateKey === todayKey;
                  const status = getCalendarDayStatus(cell.dateKey, eaten, planned);
                  const dotColor = status === "logged" ? c.success : status === "planned" ? c.carbs : "transparent";
                  const cellLabel = `${formatMealCalendarDayLabel(cell.dateKey, todayKey)}, ${formatMealCalendarDayHint(cell.dateKey, eaten, planned)}`;

                  return (
                    <Tappable
                      key={cell.dateKey}
                      selected={isSelected}
                      label={cellLabel}
                      onPress={() => selectDate(cell.dateKey)}
                      style={[
                        st.dayCell,
                        !cell.inMonth ? st.dayCellOut : null,
                        isToday && !isSelected ? st.dayCellToday : null,
                        isSelected ? st.dayCellSelected : null,
                      ]}
                    >
                      <Text
                        variant={isSelected || isToday ? "bodyStrong" : "body"}
                        color={isSelected || isToday ? "primaryText" : "text"}
                        tabular
                      >
                        {cell.dayOfMonth}
                      </Text>
                      <View style={[st.statusDot, { backgroundColor: dotColor }]} />
                    </Tappable>
                  );
                })}
              </View>
            ))}
          </View>

          <View style={st.calendarFooter}>
            <View style={st.legendRow}>
              <View style={st.legendItem}>
                <View style={[st.legendDot, { backgroundColor: c.success }]} />
                <Text variant="caption" color="textMuted">
                  Logged
                </Text>
              </View>
              <View style={st.legendItem}>
                <View style={[st.legendDot, { backgroundColor: c.carbs }]} />
                <Text variant="caption" color="textMuted">
                  Planned
                </Text>
              </View>
            </View>
            <Text variant="caption" color="textMuted" style={st.dayHint} tabular>
              {selectedDayHint}
            </Text>
          </View>
        </View>
      </ScrollView>
    </Sheet>
  );
}
