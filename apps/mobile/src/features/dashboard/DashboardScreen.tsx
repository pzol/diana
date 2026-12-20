import { useMemo } from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import {
  computeDailySeriesWithEma,
  daysBetweenDateKeys,
  formatKcal,
  GOAL_PRIORITY_META,
  goalDirectionLabel,
  parseDateKey,
  toDateKey,
  type DateKey,
} from "@diana/contracts";
import { MacroSummaryCard } from "@/features/timeline/MacroSummaryCard";
import { dayMacros } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Badge, Button, Card, Heading, IconButton, Screen, Tappable, Text, themedStyles, radius, space } from "@/ui";
import { CalorieEmaChart } from "./CalorieEmaChart";
import { WeeklyMacrosChart } from "./WeeklyMacrosChart";

const useSt = themedStyles((c) => ({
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
  goalStatsRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  goalStatTile: {
    flex: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    gap: 2,
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
}));

export function DashboardScreen() {
  const st = useSt();
  const { state } = useFoodLog();
  const todayKey = toDateKey(new Date());
  const todayTotals = useMemo(() => dayMacros(state, todayKey), [state, todayKey]);
  const emaLatestKcal = useMemo(
    () => computeDailySeriesWithEma(state.entries, todayKey, 7).latestEmaKcal,
    [state.entries, todayKey],
  );

  const goalPlan = state.goalPlan;
  const goalDaysLeft = goalPlan ? daysBetweenDateKeys(todayKey, goalPlan.targetDate) : 0;
  const goalDateFormatted = goalPlan
    ? parseDateKey(goalPlan.targetDate).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";
  const emaDiffFromPlan =
    goalPlan && emaLatestKcal !== null ? Math.round(emaLatestKcal - goalPlan.plannedTargets.kcal) : null;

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

        {goalPlan ? (
          <Card style={{ gap: space.sm }}>
            <View style={st.sectionRow}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="caption" color="textMuted">
                  CALORIE & WEIGHT GOAL PLAN
                </Text>
                <Heading level={3} tabular>
                  {goalPlan.currentWeightKg.toFixed(1)} kg → {goalPlan.targetWeightKg.toFixed(1)} kg
                </Heading>
              </View>
              <Button
                title="Edit"
                icon="pencil"
                variant="secondary"
                size="sm"
                onPress={() => router.navigate("/more")}
              />
            </View>

            <View style={st.badgeRow}>
              <Badge
                label={goalDirectionLabel(goalPlan)}
                tone={goalPlan.dailyDeltaKcal < 0 ? "primary" : goalPlan.dailyDeltaKcal > 0 ? "success" : "neutral"}
              />
              <Badge label={GOAL_PRIORITY_META[goalPlan.priority].shortLabel} tone="primary" />
              <Badge
                label={
                  goalDaysLeft > 0 ? `${goalDaysLeft}d left · ${goalDateFormatted}` : `Target ${goalDateFormatted}`
                }
                tone="neutral"
              />
            </View>

            <View style={st.goalStatsRow}>
              <View style={st.goalStatTile}>
                <Text variant="caption" color="textMuted">
                  DAILY GOAL
                </Text>
                <Text variant="bodyStrong" color="primary" tabular>
                  {formatKcal(goalPlan.plannedTargets.kcal)} kcal
                </Text>
                <Text variant="caption" color="textSubtle" tabular>
                  {goalPlan.dailyDeltaKcal >= 0 ? "+" : ""}
                  {formatKcal(goalPlan.dailyDeltaKcal)} / day
                </Text>
              </View>

              <View style={st.goalStatTile}>
                <Text variant="caption" color="textMuted">
                  TARGET PACE
                </Text>
                <Text variant="bodyStrong" tabular>
                  {goalPlan.weeklyRateKg >= 0 ? "+" : ""}
                  {goalPlan.weeklyRateKg.toFixed(2)} kg/wk
                </Text>
                <Text variant="caption" color="textSubtle" tabular>
                  Maint. ~{formatKcal(goalPlan.estimatedMaintenanceKcal)}
                </Text>
              </View>

              <View style={st.goalStatTile}>
                <Text variant="caption" color="textMuted">
                  7D EMA VS PLAN
                </Text>
                <Text variant="bodyStrong" tabular>
                  {emaLatestKcal !== null ? `${formatKcal(emaLatestKcal)} kcal` : "—"}
                </Text>
                <Text
                  variant="caption"
                  color={
                    emaDiffFromPlan === null ? "textSubtle" : Math.abs(emaDiffFromPlan) <= 120 ? "success" : "warning"
                  }
                  tabular
                >
                  {emaDiffFromPlan === null
                    ? "Log days to track"
                    : Math.abs(emaDiffFromPlan) <= 120
                      ? "On pace"
                      : `${emaDiffFromPlan > 0 ? "+" : ""}${formatKcal(emaDiffFromPlan)}/d`}
                </Text>
              </View>
            </View>

            <View style={st.badgeRow}>
              <Badge label={`P ${goalPlan.plannedTargets.protein}g`} tone="protein" />
              <Badge label={`F ${goalPlan.plannedTargets.fat}g`} tone="fat" />
              <Badge label={`C ${goalPlan.plannedTargets.carbs}g`} tone="carbs" />
            </View>
          </Card>
        ) : (
          <Card style={{ gap: space.sm }}>
            <View style={st.sectionRow}>
              <View style={{ flex: 1 }}>
                <Heading level={3}>Weight & Calorie Goal Plan</Heading>
                <Text variant="small" color="textMuted">
                  Enter current & target weight, date, and priority (e.g. High Protein) to calculate your daily calorie
                  goal.
                </Text>
              </View>
              <Button title="Plan" icon="bolt" variant="secondary" size="sm" onPress={() => router.navigate("/more")} />
            </View>
          </Card>
        )}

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
