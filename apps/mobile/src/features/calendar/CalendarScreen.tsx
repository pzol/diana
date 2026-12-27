import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import {
  calorieAdherence,
  computeLoggingStreak,
  formatGrams,
  formatHour,
  formatKcal,
  getMonthGrid,
  getTargetsForDate,
  parseDateKey,
  sumMacros,
  type CalorieAdherence,
  type DateKey,
} from "@diana/contracts";
import { LoggingStreakPill } from "@/features/dashboard/LoggingStreakPill";
import { LoggingStreakSheet } from "@/features/dashboard/LoggingStreakSheet";
import { CopyMoveSheet } from "@/features/timeline/CopyMoveSheet";
import { dayCaloriesMap, dayMacros, entriesByHour, monthSummary } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  IconButton,
  Screen,
  Tappable,
  Text,
  themedStyles,
  useColors,
  radius,
  space,
} from "@/ui";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const useSt = themedStyles((c) => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  monthNav: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xxxl,
    gap: space.md,
  },
  statsRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  statCard: {
    flex: 1,
    padding: space.md,
    gap: 2,
  },
  weekdayRow: {
    flexDirection: "row",
    marginBottom: space.xs,
  },
  weekdayCell: {
    flex: 1,
    alignItems: "center",
  },
  weekRow: {
    flexDirection: "row",
    gap: 4,
    marginBottom: 4,
  },
  dayCell: {
    flex: 1,
    minHeight: 58,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    paddingVertical: 5,
    paddingHorizontal: 2,
    alignItems: "center",
    justifyContent: "space-between",
  },
  dayCellOut: {
    opacity: 0.35,
  },
  dayCellSelected: {
    borderColor: c.primary,
    borderWidth: 2,
  },
  dayBar: {
    width: "75%",
    height: 3,
    borderRadius: radius.pill,
  },
  legendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.md,
    paddingTop: space.xs,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  legendDot: {
    width: 10,
    height: 10,
    borderRadius: radius.pill,
  },
  detailActions: {
    flexDirection: "row",
    gap: space.sm,
  },
  hourPreviewRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
}));

function adherenceAccent(adherence: CalorieAdherence, c: ReturnType<typeof useColors>): string {
  switch (adherence) {
    case "empty":
      return "transparent";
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

function adherenceBg(adherence: CalorieAdherence, c: ReturnType<typeof useColors>): string {
  switch (adherence) {
    case "empty":
      return c.surface;
    case "under":
      return c.carbsSoft;
    case "on-target":
      return c.successBg;
    case "near-over":
      return c.warningBg;
    case "over":
      return c.dangerBg;
  }
}

export function CalendarScreen() {
  const st = useSt();
  const c = useColors();
  const { state, selectedDate, todayDate: todayKey } = useFoodLog();

  const initialParsed = parseDateKey(selectedDate);
  const [viewYear, setViewYear] = useState(initialParsed.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialParsed.getMonth());
  const [pickedDate, setPickedDate] = useState<DateKey>(selectedDate);
  const [copyDaySource, setCopyDaySource] = useState<DateKey | null>(null);
  const [streakSheetOpen, setStreakSheetOpen] = useState(false);

  const loggingStreak = useMemo(
    () => computeLoggingStreak(state.entries, state.dayFlags, todayKey),
    [state.entries, state.dayFlags, todayKey],
  );

  const caloriesByDate = useMemo(() => dayCaloriesMap(state), [state]);
  const grid = useMemo(() => getMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const summary = useMemo(() => monthSummary(state, viewYear, viewMonth), [state, viewYear, viewMonth]);
  const pickedMacros = useMemo(() => dayMacros(state, pickedDate), [state, pickedDate]);
  const pickedDayTargets = useMemo(() => getTargetsForDate(pickedDate, state.targets), [pickedDate, state.targets]);
  const pickedEatenByHour = useMemo(
    () =>
      Array.from(entriesByHour(state, pickedDate).entries())
        .map(([hour, items]) => [hour, items.filter((item) => item.status !== "planned")] as const)
        .filter(([, items]) => items.length > 0)
        .sort((a, b) => a[0] - b[0]),
    [state, pickedDate],
  );
  const hasEatenEntries = pickedEatenByHour.length > 0;

  const monthTitle = new Date(viewYear, viewMonth, 1).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  return (
    <Screen>
      <View style={st.header}>
        <View style={st.monthNav}>
          <IconButton icon="chevronLeft" label="Back" onPress={() => router.back()} />
          <Heading level={2}>Calendar</Heading>
        </View>
        <View style={st.monthNav}>
          <LoggingStreakPill streak={loggingStreak} onPress={() => setStreakSheetOpen(true)} />
          <Button
            title="Today"
            variant="outline"
            size="sm"
            onPress={() => {
              const now = new Date();
              setViewYear(now.getFullYear());
              setViewMonth(now.getMonth());
              setPickedDate(todayKey);
            }}
          />
        </View>
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: space.md,
          paddingBottom: space.xs,
        }}
      >
        <IconButton icon="chevronLeft" label="Previous month" onPress={() => shiftMonth(-1)} />
        <Heading level={3}>{monthTitle}</Heading>
        <IconButton icon="chevronRight" label="Next month" onPress={() => shiftMonth(1)} />
      </View>

      <ScrollView contentContainerStyle={st.content}>
        <View style={st.statsRow}>
          <Card style={st.statCard}>
            <Text variant="caption" color="textMuted">
              DAYS LOGGED
            </Text>
            <Text variant="h2" tabular>
              {summary.loggedDays}
            </Text>
          </Card>
          <Card style={st.statCard}>
            <Text variant="caption" color="textMuted">
              AVG KCAL
            </Text>
            <Text variant="h2" color="primary" tabular>
              {summary.avgKcal > 0 ? formatKcal(summary.avgKcal) : "—"}
            </Text>
          </Card>
          <Card style={st.statCard}>
            <Text variant="caption" color="textMuted">
              AVG PROTEIN
            </Text>
            <Text variant="h2" color="protein" tabular>
              {summary.avgProtein > 0 ? `${formatGrams(summary.avgProtein)}g` : "—"}
            </Text>
          </Card>
        </View>

        <Card style={{ padding: space.md }}>
          <View style={st.weekdayRow}>
            {WEEKDAYS.map((day) => (
              <View key={day} style={st.weekdayCell}>
                <Text variant="caption" color="textMuted">
                  {day}
                </Text>
              </View>
            ))}
          </View>

          {grid.map((week, rowIdx) => (
            <View key={rowIdx} style={st.weekRow}>
              {week.map((cell) => {
                const kcal = caloriesByDate[cell.dateKey] ?? 0;
                const dayTargetKcal = getTargetsForDate(cell.dateKey, state.targets).kcal;
                const adherence = calorieAdherence(kcal, dayTargetKcal);
                const isSelected = cell.dateKey === pickedDate;
                const isToday = cell.dateKey === todayKey;

                return (
                  <Tappable
                    key={cell.dateKey}
                    selected={isSelected}
                    label={`${cell.dateKey}, ${kcal} calories`}
                    onPress={() => setPickedDate(cell.dateKey)}
                    style={[
                      st.dayCell,
                      { backgroundColor: adherenceBg(adherence, c) },
                      !cell.inMonth ? st.dayCellOut : null,
                      isSelected ? st.dayCellSelected : null,
                    ]}
                  >
                    <Text variant="smallStrong" color={isToday ? "primary" : "text"} tabular>
                      {cell.dayOfMonth}
                    </Text>
                    <Text variant="caption" color={kcal > 0 ? "textBody" : "textSubtle"} numberOfLines={1} tabular>
                      {kcal > 0 ? formatKcal(kcal) : "—"}
                    </Text>
                    <View style={[st.dayBar, { backgroundColor: adherenceAccent(adherence, c) }]} />
                  </Tappable>
                );
              })}
            </View>
          ))}

          <View style={st.legendRow}>
            {[
              { label: "On target", color: c.success },
              { label: "Under", color: c.carbs },
              { label: "Near over", color: c.warning },
              { label: "Over", color: c.danger },
            ].map((item) => (
              <View key={item.label} style={st.legendItem}>
                <View style={[st.legendDot, { backgroundColor: item.color }]} />
                <Text variant="caption" color="textMuted">
                  {item.label}
                </Text>
              </View>
            ))}
          </View>
        </Card>

        <Card style={{ gap: space.md }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
            <View>
              <Heading level={3}>
                {parseDateKey(pickedDate).toLocaleDateString("en-GB", {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                })}
              </Heading>
              <Text variant="small" color="textMuted" tabular>
                {formatKcal(pickedMacros.kcal)} / {formatKcal(pickedDayTargets.kcal)} kcal
              </Text>
            </View>
            <Badge
              label={hasEatenEntries ? `${formatKcal(pickedMacros.kcal)} kcal` : "No entries"}
              tone={hasEatenEntries ? "primary" : "neutral"}
            />
          </View>

          {hasEatenEntries ? (
            <>
              <View style={{ flexDirection: "row", gap: space.xs, flexWrap: "wrap" }}>
                <Badge label={`Protein ${formatGrams(pickedMacros.protein)}g`} tone="protein" />
                <Badge label={`Fat ${formatGrams(pickedMacros.fat)}g`} tone="fat" />
                <Badge label={`Carbs ${formatGrams(pickedMacros.carbs)}g`} tone="carbs" />
              </View>

              <View>
                {pickedEatenByHour.map(([hour, items]) => {
                  const totals = sumMacros(items);
                  return (
                    <View key={hour} style={st.hourPreviewRow}>
                      <View style={{ flex: 1, paddingRight: space.sm }}>
                        <Text variant="smallStrong" tabular>
                          {formatHour(hour)} · {items.map((i) => i.name).join(", ")}
                        </Text>
                      </View>
                      <Text variant="smallStrong" color="primary" tabular>
                        {formatKcal(totals.kcal)} kcal
                      </Text>
                    </View>
                  );
                })}
              </View>
            </>
          ) : (
            <Text variant="small" color="textMuted">
              Nothing logged on this day yet. Open it in the timeline to add foods or copy another day onto it.
            </Text>
          )}

          <View style={st.detailActions}>
            <Button
              title="Open Timeline"
              icon="timeline"
              style={{ flex: 1 }}
              onPress={() => {
                foodLogActions.setSelectedDate(pickedDate);
                router.navigate("/food-log");
              }}
            />
            {hasEatenEntries ? (
              <Button
                title="Copy Day"
                icon="copy"
                variant="outline"
                style={{ flex: 1 }}
                onPress={() => setCopyDaySource(pickedDate)}
              />
            ) : null}
          </View>
        </Card>
      </ScrollView>

      <CopyMoveSheet
        visible={copyDaySource !== null}
        initialMode="copy"
        allowModeSwitch={false}
        allowKeepHour
        subjectLabel={copyDaySource ? `day ${copyDaySource}` : "day"}
        defaultDate={todayKey}
        defaultHour="keep"
        onClose={() => setCopyDaySource(null)}
        onConfirm={(_mode, targetDate) => {
          if (!copyDaySource) return;
          foodLogActions.copyDay(copyDaySource, targetDate);
          setPickedDate(targetDate);
        }}
      />

      <LoggingStreakSheet
        visible={streakSheetOpen}
        streak={loggingStreak}
        onClose={() => setStreakSheetOpen(false)}
        onOpenDate={(date) => {
          foodLogActions.setSelectedDate(date);
          router.navigate("/food-log");
        }}
      />
    </Screen>
  );
}
