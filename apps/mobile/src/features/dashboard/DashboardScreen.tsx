import { useEffect, useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import {
  buildUpdatedGoalPlanFromCheckIn,
  buildWeeklyReviewSummary,
  computeActivityWindowSummary,
  computeBowelWeightCorrelation,
  computeCurrentWeekFocusProgress,
  computeDailySeriesWithEma,
  computeDynamicTdee,
  computeLoggingStreak,
  daysBetweenDateKeys,
  evaluateWeeklyCheckIn,
  findFirstAlcoholDate,
  findSevenDayReferencePoint,
  formatKcal,
  getCompletedWeekRange,
  getTargetsForDate,
  parseDateKey,
  shiftDateKey,
  type DateKey,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { MacroGapSheet } from "@/features/timeline/MacroGapSheet";
import { MacroSummaryCard } from "@/features/timeline/MacroSummaryCard";
import { computeWeightTrend } from "@/lib/weightSync";
import { useActivityStore } from "@/store/activityStore";
import { dayMacros } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { useWeeklyCheckInStore, weeklyCheckInStoreActions } from "@/store/weeklyCheckInStore";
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
import { ActivityCard } from "./ActivityCard";
import { AlcoholStreakStartSheet } from "./AlcoholStreakStartSheet";
import { AlcoholTrendCard } from "./AlcoholTrendCard";
import { BowelTrendCard } from "./BowelTrendCard";
import { CalorieEmaChart } from "./CalorieEmaChart";
import { DynamicTdeeCard } from "./DynamicTdeeCard";
import { computeGoalPlanProgress, type GoalPlanProgressTone } from "./goalPlanProgress";
import { LoggingStreakPill } from "./LoggingStreakPill";
import { LoggingStreakSheet } from "./LoggingStreakSheet";
import { WeeklyCheckInCard } from "./WeeklyCheckInCard";
import { WeeklyCheckInSheet } from "./WeeklyCheckInSheet";
import { WeeklyMacrosChart } from "./WeeklyMacrosChart";
import { WeeklyFocusCard, WeeklyReviewCard, WeeklyReviewReentryCard } from "./WeeklyReviewCard";
import { WeeklyReviewSheet } from "./WeeklyReviewSheet";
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
  goalHeaderRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  progressBox: {
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    gap: space.xs,
  },
  progressTrackWrap: {
    position: "relative",
    height: 8,
    justifyContent: "center",
  },
  progressTrack: {
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: c.border,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: radius.pill,
  },
  expectedTick: {
    position: "absolute",
    top: -2,
    bottom: -2,
    width: 2,
    borderRadius: 1,
    backgroundColor: c.text,
  },
  progressCaptionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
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
  const c = useColors();
  const { state, todayDate: todayKey } = useFoodLog();
  const activity = useActivityStore();
  const weeklyCheckInStore = useWeeklyCheckInStore();
  const params = useLocalSearchParams<{
    openCheckIn?: string | string[];
    openWeeklyReview?: string | string[];
  }>();
  const hasRecentActivity = useMemo(() => {
    if (activity.entries.length === 0) return false;
    const summary90 = computeActivityWindowSummary(activity.entries, todayKey, 90);
    return summary90.hasAnySteps || summary90.hasAnyActiveKcal;
  }, [activity.entries, todayKey]);
  const [macroGapOpen, setMacroGapOpen] = useState(false);
  const [checkInSheetOpen, setCheckInSheetOpen] = useState(false);
  const [prevDeepLinkActive, setPrevDeepLinkActive] = useState(false);
  const [prevWeeklyReviewDeepLinkActive, setPrevWeeklyReviewDeepLinkActive] = useState(false);
  const [prevCheckInDue, setPrevCheckInDue] = useState(false);
  const [weeklyReviewOpen, setWeeklyReviewOpen] = useState(false);
  const [streakSheetOpen, setStreakSheetOpen] = useState(false);
  const [alcoholStartSheetOpen, setAlcoholStartSheetOpen] = useState(false);
  const firstAlcoholDate = useMemo(() => findFirstAlcoholDate(state.entries, todayKey), [state.entries, todayKey]);
  const todayTargets = useMemo(() => getTargetsForDate(todayKey, state.targets), [todayKey, state.targets]);
  const loggingStreak = useMemo(
    () => computeLoggingStreak(state.entries, state.dayFlags, todayKey),
    [state.entries, state.dayFlags, todayKey],
  );
  const todayTotals = useMemo(() => dayMacros({ entries: state.entries }, todayKey), [state.entries, todayKey]);
  const latestCompletedWeek = useMemo(() => getCompletedWeekRange(todayKey, 0), [todayKey]);
  const latestWeeklyReview = useMemo(
    () =>
      buildWeeklyReviewSummary({
        entries: state.entries,
        baseTargets: state.targets,
        weekStartDate: latestCompletedWeek.startDate,
        dayFlags: state.dayFlags,
        weightEntries: state.weightEntries,
        activityEntries: activity.entries,
        goalPlan: state.goalPlan,
        showAlcohol: state.showAlcohol,
        lockedFocus: state.weeklyReviewFocuses?.[latestCompletedWeek.weekKey] ?? null,
      }),
    [
      state.entries,
      state.targets,
      latestCompletedWeek.startDate,
      latestCompletedWeek.weekKey,
      state.dayFlags,
      state.weightEntries,
      activity.entries,
      state.goalPlan,
      state.showAlcohol,
      state.weeklyReviewFocuses,
    ],
  );
  const showWeeklyReviewBanner =
    latestWeeklyReview.loggedDays >= 3 &&
    state.lastDismissedReviewWeekKey !== latestCompletedWeek.weekKey &&
    !state.weeklyReviewClaims?.[latestCompletedWeek.weekKey];
  const currentWeekKey = useMemo(() => shiftDateKey(latestCompletedWeek.weekKey, 7), [latestCompletedWeek.weekKey]);
  const activeWeekFocus = state.weeklyReviewFocuses?.[currentWeekKey] ?? null;
  const activeWeekFocusProgress = useMemo(
    () =>
      activeWeekFocus
        ? computeCurrentWeekFocusProgress({
            focus: activeWeekFocus,
            todayKey,
            entries: state.entries,
            baseTargets: state.targets,
            dayFlags: state.dayFlags,
            activityEntries: activity.entries,
          })
        : null,
    [activeWeekFocus, todayKey, state.entries, state.targets, state.dayFlags, activity.entries],
  );
  const latestWeekClaim = state.weeklyReviewClaims?.[latestCompletedWeek.weekKey] ?? null;
  const weekTrend = useMemo(
    () => computeDailySeriesWithEma(state.entries, todayKey, 7, 7, state.dayFlags),
    [state.entries, todayKey, state.dayFlags],
  );
  const emaLatestKcal = weekTrend.latestEmaKcal;
  const weightTrend = useMemo(() => computeWeightTrend(state.weightEntries), [state.weightEntries]);
  const bowelWeightCorrelation = useMemo(() => {
    if (!state.showBowelTracking) return undefined;
    return computeBowelWeightCorrelation(
      state.bowelEntries,
      weightTrend.points.map((pt) => ({
        date: pt.date,
        scaleKg: pt.scaleWeightKg,
        trendKg: pt.trendWeightKg,
      })),
      todayKey,
    );
  }, [state.showBowelTracking, state.bowelEntries, weightTrend.points, todayKey]);
  const dynamicTdee = useMemo(
    () =>
      computeDynamicTdee({
        entries: state.entries,
        weightEntries: state.weightEntries,
        todayKey,
        goalPlan: state.goalPlan,
        dayFlags: state.dayFlags,
      }),
    [state.entries, state.weightEntries, todayKey, state.goalPlan, state.dayFlags],
  );
  const dynamicTargetKcal =
    dynamicTdee.status === "ready" && dynamicTdee.suggestedTargetKcal !== null
      ? Math.max(500, dynamicTdee.suggestedTargetKcal + (todayTargets.kcal - state.targets.kcal))
      : null;

  const weeklyCheckIn = useMemo(
    () =>
      evaluateWeeklyCheckIn({
        todayKey,
        goalPlan: state.goalPlan,
        currentTargets: state.targets,
        dynamicTdee,
        entries: state.entries,
        weightEntries: state.weightEntries,
        dayFlags: state.dayFlags,
        preferences: weeklyCheckInStore.preferences,
      }),
    [
      todayKey,
      state.goalPlan,
      state.targets,
      dynamicTdee,
      state.entries,
      state.weightEntries,
      state.dayFlags,
      weeklyCheckInStore.preferences,
    ],
  );

  const openCheckInParam = Array.isArray(params.openCheckIn) ? params.openCheckIn[0] : params.openCheckIn;
  const wantsCheckInOpen = openCheckInParam === "1" || openCheckInParam === "true";
  const openWeeklyReviewParam = Array.isArray(params.openWeeklyReview)
    ? params.openWeeklyReview[0]
    : params.openWeeklyReview;
  const wantsWeeklyReviewOpen = openWeeklyReviewParam === "1" || openWeeklyReviewParam === "true";
  const isCheckInDue = weeklyCheckInStore.hydrated && weeklyCheckIn.status === "due";
  const deepLinkActive = wantsCheckInOpen && weeklyCheckInStore.hydrated;

  if (prevCheckInDue !== isCheckInDue) {
    setPrevCheckInDue(isCheckInDue);
    if (!isCheckInDue && checkInSheetOpen) {
      setCheckInSheetOpen(false);
    }
  }

  if (prevDeepLinkActive !== deepLinkActive) {
    setPrevDeepLinkActive(deepLinkActive);
    if (deepLinkActive && isCheckInDue) {
      setCheckInSheetOpen(true);
    }
  }

  if (prevWeeklyReviewDeepLinkActive !== wantsWeeklyReviewOpen) {
    setPrevWeeklyReviewDeepLinkActive(wantsWeeklyReviewOpen);
    if (wantsWeeklyReviewOpen) {
      setWeeklyReviewOpen(true);
    }
  }

  useEffect(() => {
    if (!deepLinkActive) return;
    router.setParams({ openCheckIn: undefined });
  }, [deepLinkActive]);

  useEffect(() => {
    if (!wantsWeeklyReviewOpen) return;
    router.setParams({ openWeeklyReview: undefined });
  }, [wantsWeeklyReviewOpen]);

  const recordWeeklyCheckIn = (decision: "accepted" | "kept", recordedAt: string) => {
    if (weeklyCheckIn.status !== "due") return;
    const snap = weeklyCheckIn.snapshot;
    void weeklyCheckInStoreActions.recordDecision({
      weekKey: snap.weekKey,
      date: todayKey,
      decision,
      previousMaintenanceKcal: snap.previousMaintenanceKcal,
      newMaintenanceKcal: snap.newMaintenanceKcal,
      previousTargets: snap.currentTargets,
      proposedTargets: snap.proposedTargets,
      appliedTargets: decision === "accepted" ? snap.proposedTargets : snap.currentTargets,
      recordedAt,
    });
    setCheckInSheetOpen(false);
  };

  const handleAcceptCheckIn = () => {
    if (weeklyCheckIn.status !== "due" || !state.goalPlan) return;
    const nowIso = new Date().toISOString();
    const updatedPlan = buildUpdatedGoalPlanFromCheckIn(state.goalPlan, weeklyCheckIn.snapshot, nowIso);
    foodLogActions.applyGoalPlan(updatedPlan);
    track("targets_update", {});
    recordWeeklyCheckIn("accepted", nowIso);
  };

  const handleKeepCheckIn = () => {
    recordWeeklyCheckIn("kept", new Date().toISOString());
  };

  const handleSnoozeCheckIn = () => {
    void weeklyCheckInStoreActions.snoozeUntil(shiftDateKey(todayKey, 1));
    setCheckInSheetOpen(false);
  };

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
  const emaDiffFromPlan = goalPlan && emaLatestKcal !== null ? Math.round(emaLatestKcal - state.targets.kcal) : null;

  const latestWeightKg = weightTrend.latestTrendKg ?? weightTrend.latestScaleKg;
  const latestWeightKind = weightTrend.latestTrendKg !== null ? "trend" : "scale";
  const isWeightStale = !weightTrend.latestEntry || daysBetweenDateKeys(weightTrend.latestEntry.date, todayKey) > 21;
  const actualWeeklyRateKg = useMemo(() => {
    if (isWeightStale) return null;
    if (dynamicTdee.status === "ready") return dynamicTdee.weeklyWeightChangeKg;
    const latestPoint = weightTrend.points[weightTrend.points.length - 1];
    if (!latestPoint) return null;
    const refPoint = findSevenDayReferencePoint(weightTrend.points, latestPoint.date);
    if (!refPoint) return null;
    const spanDays = daysBetweenDateKeys(refPoint.date, latestPoint.date);
    if (spanDays < 3) return null;
    return Math.round(((latestPoint.trendWeightKg - refPoint.trendWeightKg) / spanDays) * 7 * 100) / 100;
  }, [isWeightStale, dynamicTdee, weightTrend.points]);

  const isMaintenancePlan = goalPlan ? Math.abs(goalPlan.targetWeightKg - goalPlan.currentWeightKg) < 0.1 : false;

  const goalProgress = useMemo(
    () =>
      goalPlan
        ? computeGoalPlanProgress({
            goalPlan,
            activeTargets: state.targets,
            latestWeightKg,
            isWeightStale,
            actualWeeklyRateKg,
            emaLatestKcal,
            targetKcal: state.targets.kcal,
            todayKey,
          })
        : null,
    [goalPlan, state.targets, latestWeightKg, isWeightStale, actualWeeklyRateKg, emaLatestKcal, todayKey],
  );

  const progressFillColor = (tone: GoalPlanProgressTone): string => {
    switch (tone) {
      case "success":
        return c.success;
      case "primary":
        return c.primary;
      case "warning":
        return c.warning;
      case "danger":
        return c.danger;
      case "neutral":
        return c.textSubtle;
    }
  };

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
          <LoggingStreakPill streak={loggingStreak} onPress={() => setStreakSheetOpen(true)} />
          <IconButton
            icon="history"
            label="Open Weekly Review"
            variant="surface"
            onPress={() => setWeeklyReviewOpen(true)}
          />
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
        {weeklyCheckInStore.hydrated && weeklyCheckIn.status === "due" ? (
          <WeeklyCheckInCard
            snapshot={weeklyCheckIn.snapshot}
            todayKey={todayKey}
            onReview={() => setCheckInSheetOpen(true)}
          />
        ) : null}

        <Tappable label="Open today's food log" onPress={() => openFoodLogFor(todayKey)}>
          <MacroSummaryCard totals={todayTotals} targets={todayTargets} dynamicTargetKcal={dynamicTargetKcal} />
        </Tappable>

        {showWeeklyReviewBanner ? (
          <WeeklyReviewCard
            summary={latestWeeklyReview}
            onOpen={() => setWeeklyReviewOpen(true)}
            onDismiss={() => foodLogActions.dismissWeeklyReview(latestCompletedWeek.weekKey)}
          />
        ) : activeWeekFocusProgress ? (
          <WeeklyFocusCard progress={activeWeekFocusProgress} onOpenReview={() => setWeeklyReviewOpen(true)} />
        ) : (
          <WeeklyReviewReentryCard
            summary={latestWeeklyReview}
            claimedStampCount={latestWeekClaim ? latestWeekClaim.stampIds.length : undefined}
            onOpen={() => setWeeklyReviewOpen(true)}
          />
        )}

        <WeightTrendCard
          weightEntries={state.weightEntries}
          bodyFatEntries={state.bodyFatEntries}
          leanBodyMassEntries={state.leanBodyMassEntries}
          healthConnectEnabled={state.healthConnectEnabled}
          lastSyncedAt={state.healthConnectLastSyncedAt}
          bowelWeightCorrelation={bowelWeightCorrelation}
          onPressManage={() => router.push("/settings/weight")}
        />

        {hasRecentActivity ? <ActivityCard entries={activity.entries} todayKey={todayKey} /> : null}

        <DynamicTdeeCard
          tdee={dynamicTdee}
          entries={state.entries}
          weightEntries={state.weightEntries}
          todayKey={todayKey}
          goalPlan={goalPlan}
          dayFlags={state.dayFlags}
          onPressSyncWeight={() => router.push("/settings/weight")}
        />

        {goalPlan && goalProgress ? (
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
              <View style={st.goalHeaderRight}>
                <Badge label={goalProgress.statusLabel} tone={goalProgress.statusTone} />
                <Button
                  title="Edit"
                  icon="pencil"
                  variant="secondary"
                  size="sm"
                  onPress={() => router.push("/goal-plan")}
                />
              </View>
            </View>

            {goalProgress.progressPct !== null || latestWeightKg !== null ? (
              <View style={st.progressBox}>
                <View style={st.sectionRow}>
                  <Text variant="smallStrong" tabular style={{ flex: 1 }}>
                    {latestWeightKg !== null ? `${latestWeightKg.toFixed(1)} kg ${latestWeightKind}` : ""}
                    {goalProgress.remainingKg !== null
                      ? isMaintenancePlan
                        ? ` · vs ${goalPlan.targetWeightKg.toFixed(1)} kg target`
                        : goalProgress.status === "goal-reached"
                          ? " · Goal reached"
                          : ` · ${goalProgress.remainingKg.toFixed(1)} kg to go`
                      : ""}
                  </Text>
                  {goalProgress.progressPct !== null ? (
                    <Badge label={`${goalProgress.progressPct}%`} tone={goalProgress.statusTone} />
                  ) : null}
                </View>

                {goalProgress.progressPct !== null ? (
                  <>
                    <View style={st.progressTrackWrap}>
                      <View style={st.progressTrack}>
                        <View
                          style={[
                            st.progressFill,
                            {
                              width: `${goalProgress.progressPct}%`,
                              backgroundColor: progressFillColor(goalProgress.statusTone),
                            },
                          ]}
                        />
                      </View>
                      {goalProgress.expectedProgressPct !== null ? (
                        <View style={[st.expectedTick, { left: `${goalProgress.expectedProgressPct}%` }]} />
                      ) : null}
                    </View>
                    <View style={st.progressCaptionRow}>
                      <Text variant="caption" color="textSubtle" tabular>
                        Start {goalPlan.currentWeightKg.toFixed(1)}
                      </Text>
                      {goalProgress.expectedProgressPct !== null ? (
                        <Text
                          variant="caption"
                          color="textSubtle"
                          tabular
                          style={{ flexShrink: 1, textAlign: "center" }}
                        >
                          {goalProgress.expectedWeightKg !== null
                            ? `Expected today ${goalProgress.expectedWeightKg.toFixed(1)} kg (${goalProgress.expectedProgressPct}%)`
                            : `Expected today (${goalProgress.expectedProgressPct}%)`}
                        </Text>
                      ) : null}
                      <Text variant="caption" color="textSubtle" tabular>
                        Goal {goalPlan.targetWeightKg.toFixed(1)}
                      </Text>
                    </View>
                  </>
                ) : null}

                <Text variant="small" color="textMuted" tabular>
                  {goalProgress.paceSummary}
                </Text>
              </View>
            ) : (
              <Text variant="small" color="textMuted" tabular>
                {goalProgress.paceSummary}
              </Text>
            )}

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
                  7D CALORIE EMA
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

              <View style={st.goalStatTile}>
                <Text variant="caption" color="textMuted">
                  TIMELINE
                </Text>
                <Text variant="bodyStrong" tabular>
                  {goalDaysLeft > 0
                    ? `${goalDaysLeft}d left`
                    : goalDaysLeft === 0
                      ? "Today"
                      : `${Math.abs(goalDaysLeft)}d past`}
                </Text>
                <Text variant="caption" color="textSubtle" tabular>
                  {goalDateFormatted}
                </Text>
              </View>
            </View>

            <View style={st.badgeRow}>
              <Badge label={goalProgress.macroModeBadge} tone="primary" />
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
              <Button
                title="Plan"
                icon="bolt"
                variant="secondary"
                size="sm"
                onPress={() => router.push("/goal-plan")}
              />
            </View>
          </Card>
        )}

        <CalorieEmaChart
          entries={state.entries}
          endDateKey={todayKey}
          targetKcal={state.targets.kcal}
          targets={state.targets}
          dayFlags={state.dayFlags}
          weekTrend={weekTrend}
          onSelectDate={openFoodLogFor}
        />

        <WeeklyMacrosChart
          entries={state.entries}
          targets={state.targets}
          endDateKey={todayKey}
          dayFlags={state.dayFlags}
          showAlcohol={state.showAlcohol}
          onSelectDate={openFoodLogFor}
        />

        {state.showAlcohol ? (
          <AlcoholTrendCard
            entries={state.entries}
            endDateKey={todayKey}
            dayFlags={state.dayFlags}
            standardDrinkGrams={state.standardDrinkGrams}
            alcoholTrackingStartDate={state.alcoholTrackingStartDate}
            onSelectDate={openFoodLogFor}
            onPressStreakStart={() => setAlcoholStartSheetOpen(true)}
          />
        ) : null}

        {state.showBowelTracking ? (
          <BowelTrendCard
            bowelEntries={state.bowelEntries}
            foodEntries={state.entries}
            weightCorrelation={bowelWeightCorrelation}
            todayDate={todayKey}
            onOpenDay={openFoodLogFor}
          />
        ) : null}
      </ScrollView>

      <MacroGapSheet visible={macroGapOpen} date={todayKey} onClose={() => setMacroGapOpen(false)} />
      {weeklyCheckIn.status === "due" ? (
        <WeeklyCheckInSheet
          visible={checkInSheetOpen}
          snapshot={weeklyCheckIn.snapshot}
          onClose={() => setCheckInSheetOpen(false)}
          onAccept={handleAcceptCheckIn}
          onKeep={handleKeepCheckIn}
          onSnooze={handleSnoozeCheckIn}
        />
      ) : null}

      {weeklyReviewOpen ? (
        <WeeklyReviewSheet
          visible
          onClose={() => setWeeklyReviewOpen(false)}
          todayKey={todayKey}
          entries={state.entries}
          baseTargets={state.targets}
          dayFlags={state.dayFlags}
          weightEntries={state.weightEntries}
          activityEntries={activity.entries}
          showAlcohol={state.showAlcohol}
          standardDrinkGrams={state.standardDrinkGrams}
          goalPlan={state.goalPlan}
          weeklyReviewClaims={state.weeklyReviewClaims}
          weeklyReviewFocuses={state.weeklyReviewFocuses}
          leaderboardOptIn={state.leaderboardOptIn}
          leaderboardAlias={state.leaderboardAlias}
          leaderboardOwnerId={state.leaderboardOwnerId}
          onClaimWeeklyReview={foodLogActions.claimWeeklyReview}
          onSaveLeaderboardSettings={foodLogActions.setLeaderboardSettings}
        />
      ) : null}

      <LoggingStreakSheet
        visible={streakSheetOpen}
        streak={loggingStreak}
        onClose={() => setStreakSheetOpen(false)}
        onOpenDate={openFoodLogFor}
      />

      <AlcoholStreakStartSheet
        visible={alcoholStartSheetOpen}
        todayKey={todayKey}
        customStartDate={state.alcoholTrackingStartDate}
        firstAlcoholDate={firstAlcoholDate}
        onSelectDate={foodLogActions.setAlcoholTrackingStartDate}
        onClose={() => setAlcoholStartSheetOpen(false)}
      />
    </Screen>
  );
}
