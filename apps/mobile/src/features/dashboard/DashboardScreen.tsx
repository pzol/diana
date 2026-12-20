import { useMemo } from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import { parseDateKey, toDateKey, type DateKey } from "@diana/contracts";
import { MacroSummaryCard } from "@/features/timeline/MacroSummaryCard";
import { dayMacros } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Button, Card, Heading, IconButton, Screen, Tappable, Text, themedStyles, space } from "@/ui";
import { CalorieEmaChart } from "./CalorieEmaChart";
import { WeeklyMacrosChart } from "./WeeklyMacrosChart";

const useSt = themedStyles(() => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xs,
    gap: space.sm,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.xxxl,
    gap: space.md,
  },
  sectionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
}));

export function DashboardScreen() {
  const st = useSt();
  const { state } = useFoodLog();
  const todayKey = toDateKey(new Date());
  const todayTotals = useMemo(() => dayMacros(state, todayKey), [state, todayKey]);

  const todayFormatted = parseDateKey(todayKey).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const openFoodLogFor = (date: DateKey) => {
    foodLogActions.setSelectedDate(date);
    router.navigate("/food-log");
  };

  return (
    <Screen>
      <View style={st.header}>
        <View style={{ flex: 1 }}>
          <Heading level={1}>Dashboard</Heading>
          <Text variant="small" color="textMuted">
            {todayFormatted}
          </Text>
        </View>
        <IconButton
          icon="calendar"
          label="Open full calorie calendar"
          variant="surface"
          onPress={() => router.push("/calendar")}
        />
      </View>

      <ScrollView contentContainerStyle={st.content}>
        <Tappable label="Open today's food log" onPress={() => openFoodLogFor(todayKey)}>
          <MacroSummaryCard totals={todayTotals} targets={state.targets} />
        </Tappable>

        <CalorieEmaChart
          entries={state.entries}
          endDateKey={todayKey}
          targetKcal={state.targets.kcal}
          onSelectDate={openFoodLogFor}
        />

        <WeeklyMacrosChart entries={state.entries} endDateKey={todayKey} onSelectDate={openFoodLogFor} />

        <Card style={{ gap: space.sm }}>
          <View style={st.sectionRow}>
            <View style={{ flex: 1 }}>
              <Heading level={3}>Calorie Calendar</Heading>
              <Text variant="small" color="textMuted">
                Inspect every day&apos;s calories at a glance or copy a full day.
              </Text>
            </View>
            <Button
              title="Open"
              icon="calendar"
              variant="secondary"
              size="sm"
              onPress={() => router.push("/calendar")}
            />
          </View>
        </Card>
      </ScrollView>
    </Screen>
  );
}
