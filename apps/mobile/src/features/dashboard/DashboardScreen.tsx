import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import {
  computeDailySeriesWithEma,
  computeDynamicTdee,
  daysBetweenDateKeys,
  formatKcal,
  GOAL_PRIORITY_META,
  goalDirectionLabel,
  parseDateKey,
  type DateKey,
} from "@diana/contracts";
import { MacroGapSheet } from "@/features/timeline/MacroGapSheet";
import { MacroSummaryCard } from "@/features/timeline/MacroSummaryCard";
import { dayMacros } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Badge, Button, Card, Heading, IconButton, Screen, Tappable, Text, themedStyles, radius, space } from "@/ui";
import { CalorieEmaChart } from "./CalorieEmaChart";
import { DynamicTdeeCard } from "./DynamicTdeeCard";
import { MacroComplianceCard } from "./MacroComplianceCard";
import { WeeklyMacrosChart } from "./WeeklyMacrosChart";
import { WeightTrendCard } from "./WeightTrendCard";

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
  const { state, todayDate: todayKey } = useFoodLog();
  const [macroGapOpen, setMacroGapOpen] = useState(false);
  const todayTotals = useMemo(() => dayMacros({ entries: state.entries }, todayKey), [state.entries, todayKey]);
  const weekTrend = useMemo(
    () => computeDailySeriesWithEma(state.entries, todayKey, 7, 7, state.dayFlags),
    [state.entries, todayKey, state.dayFlags],
  );
  const emaLatestKcal = weekTrend.latestEmaKcal;
  const dynamicTdee = useMemo(
    () =>
      computeDynamicTdee({
        entries: state.entries,
        weightEntries: state.weightEntries,
        todayKey,
        goalPlan: state.goalPlan,
        targets: state.targets,
        dayFlags: state.dayFlags,
      }),
    [state.entries, state.weightEntries, todayKey, state.goalPlan, state.targets, state.dayFlags],
  );
  const dynamicTargetKcal = dynamicTdee.status === "ready" ? dynamicTdee.suggestedTargetKcal : null;

  const goalPlan = state.goalPlan;
  const goalDaysLeft = goalPlan ? daysBetweenDateKeys(todayKey, goalPlan.targetDate) : 0;
  const goalDateFormatted = goalPlan
    ? parseDateKey(goalPlan.targetDate).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";
  const goalDailyDelta = goalPlan ? state.targets.kcal - goalPlan.estimatedMaintenanceKcal : 0;
  const goalWeeklyRateKg = goalPlan ? Math.round(((goalDailyDelta * 7) / 7700) * 100) / 100 : 0;
  const emaDiffFromPlan = goalPlan && emaLatestKcal !== null ? Math.round(emaLatestKcal - state.targets.kcal) : null;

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
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
          <IconButton
            icon="sparkle"
            label="What should I eat? Macro-gap finder"
            variant="surface"
            onPress={() => setMacroGapOpen(true)}
          />
          <IconButton
            icon="calendar"
            label="Open full calorie calendar"
            variant="surface"
            onPress={() => router.push("/calendar")}
          />
        </View>
      </View>

      <ScrollView contentContainerStyle={st.content}>
        <Tappable label="Open today's food log" onPress={() => openFoodLogFor(todayKey)}>
          <MacroSummaryCard totals={todayTotals} targets={state.targets} dynamicTargetKcal={dynamicTargetKcal} />
        </Tappable>

        <WeightTrendCard
          weightEntries={state.weightEntries}
          bodyFatEntries={state.bodyFatEntries}
          leanBodyMassEntries={state.leanBodyMassEntries}
          healthConnectEnabled={state.healthConnectEnabled}
          lastSyncedAt={state.healthConnectLastSyncedAt}
          onPressManage={() => router.navigate("/more")}
        />

        <DynamicTdeeCard
          tdee={dynamicTdee}
          entries={state.entries}
          weightEntries={state.weightEntries}
          todayKey={todayKey}
          goalPlan={goalPlan}
          targets={state.targets}
          dayFlags={state.dayFlags}
          onPressSyncWeight={() => router.navigate("/more")}
        />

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
                label={
                  goalDailyDelta < -50
                    ? Math.abs(goalWeeklyRateKg) > 0.75
                      ? "Aggressive Cut"
                      : "Steady Cut"
                    : goalDailyDelta > 50
                      ? "Lean Bulk"
                      : goalDirectionLabel(goalPlan)
                }
                tone={goalDailyDelta < 0 ? "primary" : goalDailyDelta > 0 ? "success" : "neutral"}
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
                  {formatKcal(state.targets.kcal)} kcal
                </Text>
                <Text variant="caption" color="textSubtle" tabular>
                  {goalDailyDelta >= 0 ? "+" : ""}
                  {formatKcal(goalDailyDelta)} / day
                </Text>
              </View>

              <View style={st.goalStatTile}>
                <Text variant="caption" color="textMuted">
                  TARGET PACE
                </Text>
                <Text variant="bodyStrong" tabular>
                  {goalWeeklyRateKg >= 0 ? "+" : ""}
                  {goalWeeklyRateKg.toFixed(2)} kg/wk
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
              <Badge label={`P ${state.targets.protein}g`} tone="protein" />
              <Badge label={`F ${state.targets.fat}g`} tone="fat" />
              <Badge label={`C ${state.targets.carbs}g`} tone="carbs" />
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
          dayFlags={state.dayFlags}
          weekTrend={weekTrend}
          onSelectDate={openFoodLogFor}
        />

        <WeeklyMacrosChart
          entries={state.entries}
          targets={state.targets}
          endDateKey={todayKey}
          dayFlags={state.dayFlags}
          onSelectDate={openFoodLogFor}
        />

        <MacroComplianceCard
          entries={state.entries}
          targets={state.targets}
          endDateKey={todayKey}
          dayFlags={state.dayFlags}
          onSelectDate={openFoodLogFor}
        />
      </ScrollView>

      <MacroGapSheet visible={macroGapOpen} date={todayKey} onClose={() => setMacroGapOpen(false)} />
    </Screen>
  );
}
