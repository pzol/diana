import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  ALCOHOL_KCAL_PER_GRAM,
  alcoholGramsToStandardDrinks,
  buildWeeklyReviewSummary,
  computeWeeklyMedalSummary,
  DEFAULT_STANDARD_DRINK_GRAMS,
  DEFAULT_WEEKLY_FOCUS_NUTRI_MIN_GRADE,
  formatKcal,
  getCompletedWeekRange,
  getLeagueForXp,
  LeaderboardAliasSchema,
  roundKcal,
  shiftDateKey,
  WEEKDAY_TINY_LABELS,
  type DailyActivityEntry,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type GoalPlan,
  type NutriScoreGrade,
  type NutriScoreSystem,
  type StandardDrinkGrams,
  type WeeklyReviewClaimRecord,
  type WeeklyReviewFocusKind,
  type WeeklyReviewFocusOption,
  type WeeklyReviewFocusRecord,
  type WeeklyReviewStamp,
  type WeeklyReviewStampId,
  type WeightEntry,
} from "@diana/contracts";
import { useAuthSession } from "@/lib/auth/authStore";
import { syncLeaderboardMe } from "@/lib/leaderboardClient";
import { useFoodLog } from "@/store/foodLogStore";
import { mealMedalsUiActions } from "@/store/mealMedalsUiStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  IconButton,
  Sheet,
  Tappable,
  Text,
  themedStyles,
  useColors,
  radius,
  space,
  type IconName,
} from "@/ui";
import { formatWeekDateRange, formatWeekdayShortDate } from "./formatters";
import { LeaderboardCard } from "./LeaderboardCard";
import { canAutoSyncLeaderboard } from "./leaderboardCardCore";

const useSt = themedStyles((c) => ({
  scrollContent: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.xl,
    gap: space.md,
  },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  navCenter: {
    flex: 1,
    alignItems: "center",
    gap: 2,
  },
  heroCard: {
    gap: space.sm,
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  heroTopRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  streakChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: space.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.primaryTint,
  },
  stampsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
    paddingTop: 2,
  },
  stampTile: {
    flexGrow: 1,
    flexBasis: "47%",
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  stampGold: {
    backgroundColor: c.alcoholSoft,
    borderColor: c.alcohol,
  },
  stampSuccess: {
    backgroundColor: c.successBg,
    borderColor: c.success,
  },
  stampPrimary: {
    backgroundColor: c.surface,
    borderColor: c.primaryTint,
  },
  sectionCard: {
    gap: space.sm,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  barsRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: space.xs,
    paddingTop: space.xs,
  },
  barCol: {
    flex: 1,
    alignItems: "center",
    gap: 4,
  },
  barTrack: {
    width: "100%",
    height: 68,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceMuted,
    justifyContent: "flex-end",
    overflow: "hidden",
    borderWidth: 1,
    borderColor: c.border,
    position: "relative",
  },
  barTrackSelected: {
    borderColor: c.primary,
    borderWidth: 2,
  },
  targetLine: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 2,
    backgroundColor: c.textMuted,
    opacity: 0.65,
    zIndex: 2,
  },
  barFill: {
    width: "100%",
    borderRadius: radius.xs,
  },
  inspectorBox: {
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    gap: 4,
  },
  inspectorHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  inspectorTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 1,
  },
  tipBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
  },
  driverRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingVertical: 4,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  statGrid: {
    flexDirection: "row",
    gap: space.sm,
  },
  statTile: {
    flex: 1,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    gap: 2,
  },
  statHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 4,
  },
  alcoholSummaryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.alcoholSoft,
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  proteinRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  proteinLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  rankCircle: {
    width: 24,
    height: 24,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  focusOption: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
  focusOptionSelected: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  claimedBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.successBg,
  },
  medalsStripCard: {
    gap: space.sm,
  },
  medalsStatsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  medalsStatBlock: {
    flex: 1,
    gap: 2,
  },
}));

function iconForStamp(id: WeeklyReviewStampId): IconName {
  switch (id) {
    case "streak-milestone":
      return "fire";
    case "perfect-week":
      return "checkCircle";
    case "on-pace":
      return "bolt";
    case "protein-anchor":
      return "sparkle";
    case "clean-week":
      return "check";
    case "personal-best":
      return "scale";
  }
}

function focusOptionKey(opt: { kind: WeeklyReviewFocusKind; minGrade?: NutriScoreGrade }): string {
  return opt.kind === "nutri-grade-days"
    ? `${opt.kind}:${opt.minGrade ?? DEFAULT_WEEKLY_FOCUS_NUTRI_MIN_GRADE}`
    : opt.kind;
}

function formatSignedDelta(value: number, suffix: string): string {
  if (value > 0) return `+${value}${suffix}`;
  if (value < 0) return `−${Math.abs(value)}${suffix}`;
  return `0${suffix}`;
}

export function WeeklyReviewSheet({
  visible,
  onClose,
  todayKey,
  entries,
  baseTargets,
  dayFlags,
  weightEntries,
  activityEntries,
  showAlcohol = true,
  standardDrinkGrams = DEFAULT_STANDARD_DRINK_GRAMS,
  nutriScoreSystem,
  goalPlan = null,
  weeklyReviewClaims,
  weeklyReviewFocuses,
  leaderboardOptIn = false,
  leaderboardAlias,
  leaderboardOwnerId,
  onClaimWeeklyReview,
  onSaveLeaderboardSettings,
}: {
  visible: boolean;
  onClose: () => void;
  todayKey: DateKey;
  entries: readonly FoodEntry[];
  baseTargets: DailyTargets;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  weightEntries: readonly WeightEntry[];
  activityEntries: readonly DailyActivityEntry[];
  showAlcohol?: boolean;
  standardDrinkGrams?: StandardDrinkGrams;
  nutriScoreSystem?: NutriScoreSystem;
  goalPlan?: GoalPlan | null;
  weeklyReviewClaims?: Readonly<Record<DateKey, WeeklyReviewClaimRecord>>;
  weeklyReviewFocuses?: Readonly<Record<DateKey, WeeklyReviewFocusRecord>>;
  leaderboardOptIn?: boolean;
  leaderboardAlias?: string;
  leaderboardOwnerId?: string;
  onClaimWeeklyReview?: (input: {
    weekKey: DateKey;
    stampIds: readonly WeeklyReviewStampId[];
    claimedAt: string;
    nextWeekFocus?: WeeklyReviewFocusRecord | null;
  }) => void;
  onSaveLeaderboardSettings?: (input: { optIn: boolean; alias?: string; ownerId?: string }) => void;
}) {
  const st = useSt();
  const c = useColors();
  const authSession = useAuthSession();
  const { state: foodLogState } = useFoodLog();
  const currentOwnerId = authSession.user?.ownerId ?? null;
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDayKey, setSelectedDayKey] = useState<DateKey | null>(null);
  const [selectedFocusKey, setSelectedFocusKey] = useState<string | null>(null);

  const range = useMemo(() => getCompletedWeekRange(todayKey, weekOffset), [todayKey, weekOffset]);
  const lockedFocus = weeklyReviewFocuses?.[range.weekKey] ?? null;
  const summary = useMemo(
    () =>
      buildWeeklyReviewSummary({
        entries,
        baseTargets,
        weekStartDate: range.startDate,
        dayFlags,
        weightEntries,
        activityEntries,
        goalPlan,
        showAlcohol,
        nutriScoreSystem,
        lockedFocus,
      }),
    [
      entries,
      baseTargets,
      range.startDate,
      dayFlags,
      weightEntries,
      activityEntries,
      goalPlan,
      showAlcohol,
      nutriScoreSystem,
      lockedFocus,
    ],
  );

  const handleChangeWeek = (nextOffset: number) => {
    setWeekOffset(Math.max(0, nextOffset));
    setSelectedDayKey(null);
    setSelectedFocusKey(null);
  };

  const rangeTitle = formatWeekDateRange(summary.startDate, summary.endDate, true);
  const weekRelativeLabel = weekOffset === 0 ? "Last completed week" : `${weekOffset + 1} weeks ago`;
  const deltaSign = summary.calorieDeltaKcal > 0 ? "+" : summary.calorieDeltaKcal < 0 ? "−" : "";
  const deltaLabel = `${deltaSign}${formatKcal(Math.abs(summary.calorieDeltaKcal))} kcal`;
  const withinBudget =
    summary.countedBudgetKcal > 0 && Math.abs(summary.calorieDeltaKcal) <= summary.countedBudgetKcal * 0.05;

  const maxBarKcal = Math.max(1, ...summary.days.map((d) => Math.max(d.eatenKcal, d.targetKcal)));

  const effectiveSelectedDay = useMemo(() => {
    if (selectedDayKey) {
      const found = summary.days.find((d) => d.dateKey === selectedDayKey);
      if (found) return found;
    }
    if (summary.bestDay) {
      const foundBest = summary.days.find((d) => d.dateKey === summary.bestDay?.dateKey);
      if (foundBest) return foundBest;
    }
    return summary.days.find((d) => d.isComplete) ?? summary.days[0] ?? null;
  }, [selectedDayKey, summary.days, summary.bestDay]);

  const hasBodyOrActivity =
    summary.weightTrendDeltaKg !== null ||
    summary.endTrendWeightKg !== null ||
    summary.avgSteps !== null ||
    summary.avgActiveKcal !== null;
  const alcoholDrinks = alcoholGramsToStandardDrinks(summary.totalAlcohol, standardDrinkGrams);
  const alcoholKcal = roundKcal(summary.totalAlcohol * ALCOHOL_KCAL_PER_GRAM);

  const hasWeight90dLow = summary.personalBests.some((pb) => pb.kind === "weight-90d-low");
  const hasCompliance8wHigh = summary.personalBests.some((pb) => pb.kind === "compliance-8w-high");
  const hasSteps8wHigh = summary.personalBests.some((pb) => pb.kind === "steps-8w-high");

  const nextWeekKey = shiftDateKey(summary.weekKey, 7);
  const existingClaim = weeklyReviewClaims?.[summary.weekKey] ?? null;
  const existingNextWeekFocus = weeklyReviewFocuses?.[nextWeekKey] ?? null;

  const focusOptions = useMemo<readonly WeeklyReviewFocusOption[]>(() => {
    if (
      existingNextWeekFocus &&
      !summary.suggestedFocuses.some((opt) => focusOptionKey(opt) === focusOptionKey(existingNextWeekFocus))
    ) {
      return [
        {
          kind: existingNextWeekFocus.kind,
          title: existingNextWeekFocus.title,
          subtitle: "Currently locked focus for next week",
          targetValue: existingNextWeekFocus.targetValue,
          ...(existingNextWeekFocus.minGrade ? { minGrade: existingNextWeekFocus.minGrade } : {}),
          recommended: false,
        },
        ...summary.suggestedFocuses,
      ];
    }
    return summary.suggestedFocuses;
  }, [existingNextWeekFocus, summary.suggestedFocuses]);

  const effectiveFocusKey: string | null =
    selectedFocusKey ??
    (existingNextWeekFocus ? focusOptionKey(existingNextWeekFocus) : null) ??
    (() => {
      const rec = focusOptions.find((opt) => opt.recommended) ?? focusOptions[0];
      return rec ? focusOptionKey(rec) : null;
    })();

  const selectedFocusOption = focusOptions.find((opt) => focusOptionKey(opt) === effectiveFocusKey) ?? null;

  const handleClaim = () => {
    if (!onClaimWeeklyReview) return;
    const nowIso = new Date().toISOString();
    const nextWeekFocus: WeeklyReviewFocusRecord | null = selectedFocusOption
      ? {
          weekKey: nextWeekKey,
          kind: selectedFocusOption.kind,
          targetValue: selectedFocusOption.targetValue,
          ...(selectedFocusOption.minGrade ? { minGrade: selectedFocusOption.minGrade } : {}),
          title: selectedFocusOption.title,
          lockedAt: nowIso,
        }
      : null;
    onClaimWeeklyReview({
      weekKey: summary.weekKey,
      stampIds: existingClaim ? existingClaim.stampIds : summary.stamps.map((s) => s.id),
      claimedAt: existingClaim ? existingClaim.claimedAt : nowIso,
      nextWeekFocus,
    });

    if (
      weekOffset === 0 &&
      canAutoSyncLeaderboard({
        optIn: leaderboardOptIn,
        alias: leaderboardAlias,
        storedOwnerId: leaderboardOwnerId,
        currentOwnerId,
        weekOffset,
      })
    ) {
      const parsedAlias = LeaderboardAliasSchema.safeParse(leaderboardAlias ?? "");
      if (parsedAlias.success) {
        void syncLeaderboardMe({
          alias: parsedAlias.data,
          weekKey: summary.weekKey,
          currentStreak: summary.streakAtEnd,
          weeklyCompliancePct: summary.overallMacroCompliancePct,
          loggedDays: summary.loggedDays,
          perfectWeeksStreak: summary.perfectWeeksStreak,
        });
      }
    }
  };

  const renderStampStyle = (tone: WeeklyReviewStamp["tone"]) => {
    switch (tone) {
      case "gold":
        return st.stampGold;
      case "success":
        return st.stampSuccess;
      case "primary":
        return st.stampPrimary;
    }
  };

  const renderStampColor = (tone: WeeklyReviewStamp["tone"]) => {
    switch (tone) {
      case "gold":
        return "alcohol" as const;
      case "success":
        return "success" as const;
      case "primary":
        return "primary" as const;
    }
  };

  const selectedDayDelta =
    effectiveSelectedDay && effectiveSelectedDay.isComplete
      ? roundKcal(effectiveSelectedDay.eatenKcal - effectiveSelectedDay.targetKcal)
      : null;

  const weeklyMedals = useMemo(
    () =>
      foodLogState.showMealMedals
        ? computeWeeklyMedalSummary(foodLogState.mealMedals, summary.startDate, summary.endDate)
        : null,
    [foodLogState.mealMedals, foodLogState.showMealMedals, summary.endDate, summary.startDate],
  );
  const currentLeague = useMemo(
    () => (foodLogState.showMealMedals ? getLeagueForXp(foodLogState.mealMedals.totalXp) : null),
    [foodLogState.mealMedals.totalXp, foodLogState.showMealMedals],
  );

  const handleOpenTrophyCase = () => {
    onClose();
    setTimeout(() => {
      mealMedalsUiActions.openTrophyCase();
    }, 250);
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Weekly Review" subtitle={rangeTitle} variant="bottom">
      <ScrollView contentContainerStyle={st.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={st.navRow}>
          <IconButton
            icon="chevronLeft"
            label="Previous week"
            variant="surface"
            onPress={() => handleChangeWeek(weekOffset + 1)}
          />
          <View style={st.navCenter}>
            <Text variant="bodyStrong" tabular>
              {rangeTitle}
            </Text>
            <Text variant="caption" color="textMuted">
              {weekRelativeLabel}
            </Text>
          </View>
          <IconButton
            icon="chevronRight"
            label="Next week"
            variant="surface"
            disabled={weekOffset === 0}
            onPress={() => handleChangeWeek(weekOffset - 1)}
          />
        </View>

        <Card style={st.heroCard}>
          {summary.streakAtEnd > 0 || summary.focusResult ? (
            <View style={st.heroTopRow}>
              {summary.streakAtEnd > 0 ? (
                <View style={st.streakChip}>
                  <Icon name="fire" size={14} color="primary" />
                  <Text variant="caption" color="text" tabular>
                    {summary.streakAtEnd.toLocaleString("en-US")}d streak
                    {summary.streakDelta > 0 ? ` · +${summary.streakDelta}` : ""}
                  </Text>
                </View>
              ) : null}
              {summary.focusResult ? (
                <Badge
                  label={summary.focusResult.achieved ? "✓ Focus won" : summary.focusResult.summaryText}
                  tone={summary.focusResult.achieved ? "success" : "neutral"}
                />
              ) : null}
            </View>
          ) : null}

          <Heading level={2}>{summary.headline}</Heading>
          <Text variant="small" color="textBody">
            {summary.highlight}
          </Text>

          {summary.stamps.length > 0 ? (
            <View style={st.stampsGrid}>
              {summary.stamps.map((stamp) => {
                const accent = renderStampColor(stamp.tone);
                return (
                  <View key={stamp.id} style={[st.stampTile, renderStampStyle(stamp.tone)]}>
                    <Icon name={iconForStamp(stamp.id)} size={16} color={accent} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text variant="caption" color="text" numberOfLines={1}>
                        {stamp.label}
                      </Text>
                      <Text variant="caption" color="textMuted" numberOfLines={1}>
                        {stamp.detail}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          ) : null}
        </Card>

        {weeklyMedals && currentLeague ? (
          <Card style={st.medalsStripCard}>
            <View style={st.rowBetween}>
              <Text variant="caption" color="textMuted">
                MEDALS &amp; XP THIS WEEK
              </Text>
              <Badge label={currentLeague.name} tone="primary" />
            </View>
            <View style={st.medalsStatsRow}>
              <View style={st.medalsStatBlock}>
                <Text variant="bodyStrong" tabular>
                  {weeklyMedals.medalsWon} {weeklyMedals.medalsWon === 1 ? "medal" : "medals"} · +
                  {weeklyMedals.xpEarned.toLocaleString("en-US")} XP
                </Text>
                <Text variant="caption" color="textMuted" tabular>
                  {weeklyMedals.unseenCount > 0
                    ? `${weeklyMedals.unseenCount} unseen in your Trophy Case`
                    : `${foodLogState.mealMedals.totalXp.toLocaleString("en-US")} lifetime Collector XP`}
                </Text>
              </View>
              <Button
                title="Open Trophy Case"
                variant="secondary"
                size="sm"
                icon="sparkle"
                onPress={handleOpenTrophyCase}
              />
            </View>
          </Card>
        ) : null}

        <Card style={st.sectionCard}>
          <View style={st.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text variant="caption" color="textMuted">
                {summary.isFullWeekCounted
                  ? "WEEKLY CALORIE BALANCE"
                  : `CALORIE BALANCE (${summary.countedDays} COUNTED DAYS)`}
              </Text>
              <Heading level={3} tabular>
                {formatKcal(summary.countedEatenKcal)} / {formatKcal(summary.countedBudgetKcal)} kcal
              </Heading>
            </View>
            <Badge
              label={deltaLabel}
              tone={summary.countedDays === 0 ? "neutral" : withinBudget ? "success" : "primary"}
            />
          </View>

          <View style={st.barsRow}>
            {summary.days.map((day, idx) => {
              const fillPct = Math.min(100, Math.round((day.eatenKcal / maxBarKcal) * 100));
              const targetPct = Math.min(96, Math.max(4, Math.round((day.targetKcal / maxBarKcal) * 100)));
              const ratio = day.targetKcal > 0 ? day.eatenKcal / day.targetKcal : 0;
              const isSelected = effectiveSelectedDay?.dateKey === day.dateKey;
              const fillColor = !day.isComplete
                ? c.textSubtle
                : ratio >= 0.85 && ratio <= 1.05
                  ? c.success
                  : ratio > 1.15
                    ? c.danger
                    : ratio > 1.05
                      ? c.warning
                      : c.primary;
              return (
                <Tappable
                  key={day.dateKey}
                  label={`Inspect ${formatWeekdayShortDate(day.dateKey)}`}
                  selected={isSelected}
                  onPress={() => setSelectedDayKey(day.dateKey)}
                  style={st.barCol}
                >
                  <View style={[st.barTrack, isSelected ? st.barTrackSelected : null]}>
                    {day.targetKcal > 0 ? <View style={[st.targetLine, { bottom: `${targetPct}%` }]} /> : null}
                    <View style={[st.barFill, { height: `${fillPct}%`, backgroundColor: fillColor }]} />
                  </View>
                  <Text variant="caption" color={isSelected ? "primaryText" : "textMuted"}>
                    {WEEKDAY_TINY_LABELS[idx]}
                  </Text>
                  <Text variant="caption" color={day.isComplete ? "text" : "textSubtle"} numberOfLines={1} tabular>
                    {day.flag === "fasting"
                      ? "Fast"
                      : day.flag === "partial"
                        ? "Part"
                        : day.eatenKcal > 0
                          ? formatKcal(day.eatenKcal)
                          : "—"}
                  </Text>
                </Tappable>
              );
            })}
          </View>

          {effectiveSelectedDay ? (
            <View style={st.inspectorBox}>
              <View style={st.inspectorHeader}>
                <View style={st.inspectorTitleRow}>
                  <Text variant="smallStrong">{formatWeekdayShortDate(effectiveSelectedDay.dateKey)}</Text>
                  {summary.bestDay?.dateKey === effectiveSelectedDay.dateKey ? (
                    <Badge label="★ Best day" tone="success" />
                  ) : null}
                </View>
                {effectiveSelectedDay.compliancePct !== null ? (
                  <Badge
                    label={`${effectiveSelectedDay.compliancePct}%`}
                    tone={
                      effectiveSelectedDay.compliancePct >= 85
                        ? "success"
                        : effectiveSelectedDay.compliancePct >= 65
                          ? "warning"
                          : "neutral"
                    }
                  />
                ) : null}
              </View>
              {effectiveSelectedDay.isComplete ? (
                <View style={st.rowBetween}>
                  <Text variant="caption" color="textMuted" tabular>
                    P {Math.round(effectiveSelectedDay.protein)}g · F {Math.round(effectiveSelectedDay.fat)}g · C{" "}
                    {Math.round(effectiveSelectedDay.carbs)}g
                  </Text>
                  <Text variant="caption" color="text" tabular>
                    {selectedDayDelta !== null
                      ? selectedDayDelta === 0
                        ? "On target"
                        : `${selectedDayDelta > 0 ? "+" : "−"}${formatKcal(Math.abs(selectedDayDelta))} kcal`
                      : ""}
                  </Text>
                </View>
              ) : (
                <Text variant="caption" color="textMuted">
                  {effectiveSelectedDay.flag === "fasting"
                    ? "Marked as fasting day."
                    : effectiveSelectedDay.flag === "partial"
                      ? "Marked as partial day (excluded from weekly balance)."
                      : "No complete meals logged on this day."}
                </Text>
              )}
            </View>
          ) : null}
        </Card>

        {summary.lever ? (
          <Card style={st.sectionCard}>
            <View style={st.rowBetween}>
              <Text variant="caption" color="textMuted">
                1 LEVER FOR NEXT WEEK
              </Text>
              <View style={st.badgeRow}>
                {summary.proteinPct !== null && (summary.lever.macro === "protein" || summary.proteinPct < 90) ? (
                  <Badge label={`Prot ${summary.proteinPct}%`} tone="protein" />
                ) : null}
                {summary.fatPct !== null && (summary.lever.macro === "fat" || summary.fatPct > 108) ? (
                  <Badge label={`Fat ${summary.fatPct}%`} tone="fat" />
                ) : null}
                {summary.carbsPct !== null && summary.lever.macro === "carbs" ? (
                  <Badge label={`Carbs ${summary.carbsPct}%`} tone="carbs" />
                ) : null}
              </View>
            </View>

            <Heading level={3}>{summary.lever.headline}</Heading>
            <Text variant="small" color="textBody">
              {summary.lever.body}
            </Text>

            <View style={st.tipBox}>
              <Icon name="bolt" size={16} color="primary" />
              <Text variant="small" color="text" style={{ flex: 1 }}>
                {summary.lever.tip}
              </Text>
            </View>

            {summary.lever.topDrivers && summary.lever.topDrivers.length > 0 ? (
              <View>
                <Text variant="caption" color="textMuted" style={{ marginBottom: 4 }}>
                  TOP DRIVERS
                </Text>
                {summary.lever.topDrivers.map((driver, idx) => (
                  <View
                    key={`${driver.foodId}-${idx}`}
                    style={[st.driverRow, idx === 0 ? { borderTopWidth: 0 } : null]}
                  >
                    <Text variant="small" color="text" numberOfLines={1} style={{ flex: 1 }}>
                      {driver.name}
                    </Text>
                    <Text variant="caption" color="textMuted" tabular>
                      {driver.totalGrams}g · {formatKcal(driver.totalKcal)} kcal
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}

            {summary.topFatDrivers.length > 0 &&
            !(summary.lever.macro === "fat" && (summary.lever.topDrivers?.length ?? 0) > 0) ? (
              <View>
                <Text variant="caption" color="textMuted" style={{ marginBottom: 4 }}>
                  TOP FAT DRIVERS
                </Text>
                {summary.topFatDrivers.map((driver, idx) => (
                  <View
                    key={`fat-${driver.foodId}-${idx}`}
                    style={[st.driverRow, idx === 0 ? { borderTopWidth: 0 } : null]}
                  >
                    <Text variant="small" color="text" numberOfLines={1} style={{ flex: 1 }}>
                      {driver.name}
                    </Text>
                    <Text variant="caption" color="textMuted" tabular>
                      {driver.totalGrams}g fat · {formatKcal(driver.totalKcal)} kcal
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </Card>
        ) : null}

        <Card style={st.sectionCard}>
          <View style={st.rowBetween}>
            <Text variant="caption" color="textMuted">
              CONSISTENCY & PROGRESS
            </Text>
            <View style={st.badgeRow}>
              {summary.overallMacroCompliancePct !== null ? (
                <Badge
                  label={`${summary.overallMacroCompliancePct}% macros`}
                  tone={
                    summary.overallMacroCompliancePct >= 80
                      ? "success"
                      : summary.overallMacroCompliancePct >= 60
                        ? "warning"
                        : "neutral"
                  }
                />
              ) : null}
              {summary.wowDeltas.macroComplianceDeltaPct !== null ? (
                <Badge
                  label={`${formatSignedDelta(summary.wowDeltas.macroComplianceDeltaPct, "%")} WoW`}
                  tone={
                    summary.wowDeltas.macroComplianceDeltaPct > 0
                      ? "success"
                      : summary.wowDeltas.macroComplianceDeltaPct < 0
                        ? "warning"
                        : "neutral"
                  }
                />
              ) : null}
              {hasCompliance8wHigh ? <Badge label="8W HIGH" tone="primary" /> : null}
            </View>
          </View>

          <View style={st.statGrid}>
            <View style={st.statTile}>
              <Text variant="caption" color="textMuted">
                LOGGED DAYS
              </Text>
              <Text variant="bodyStrong" tabular>
                {summary.loggedDays} / 7
              </Text>
              <Text variant="caption" color="textSubtle" tabular>
                {summary.fastingDays > 0
                  ? `${summary.fastingDays} fasting`
                  : summary.partialDays > 0
                    ? `${summary.partialDays} partial`
                    : "Complete days"}
              </Text>
            </View>

            <View style={st.statTile}>
              <Text variant="caption" color="textMuted">
                AVG LOGGED DAY
              </Text>
              <Text variant="bodyStrong" color="primary" tabular>
                {summary.loggedDays > 0 ? `${formatKcal(summary.avgLoggedKcal)} kcal` : "—"}
              </Text>
              <Text variant="caption" color="textSubtle" tabular>
                {summary.loggedDays > 0
                  ? `P${Math.round(summary.avgLoggedProtein)} F${Math.round(summary.avgLoggedFat)} C${Math.round(summary.avgLoggedCarbs)}`
                  : "No complete days"}
              </Text>
            </View>
          </View>

          {summary.loggedDays > 0 ? (
            <View style={st.badgeRow}>
              {summary.proteinPct !== null ? (
                <Badge
                  label={
                    summary.wowDeltas.avgProteinDeltaG !== null && summary.wowDeltas.avgProteinDeltaG !== 0
                      ? `Protein ${summary.proteinPct}% (${formatSignedDelta(summary.wowDeltas.avgProteinDeltaG, "g")})`
                      : `Protein ${summary.proteinPct}%`
                  }
                  tone="protein"
                />
              ) : null}
              {summary.fatPct !== null ? <Badge label={`Fat ${summary.fatPct}%`} tone="fat" /> : null}
              {summary.carbsPct !== null ? <Badge label={`Carbs ${summary.carbsPct}%`} tone="carbs" /> : null}
            </View>
          ) : null}

          {showAlcohol && summary.totalAlcohol > 0 ? (
            <View style={st.alcoholSummaryRow}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="caption" color="alcohol">
                  ALCOHOL
                </Text>
                <Text variant="smallStrong" color="text" tabular>
                  {summary.totalAlcohol} g · {alcoholDrinks} {alcoholDrinks === 1 ? "drink" : "drinks"} ·{" "}
                  {formatKcal(alcoholKcal)} kcal
                </Text>
              </View>
              <Badge
                label={`${summary.alcoholDays} ${summary.alcoholDays === 1 ? "drinking day" : "drinking days"}`}
                tone="alcohol"
              />
            </View>
          ) : null}

          {hasBodyOrActivity ? (
            <View style={st.statGrid}>
              {summary.endTrendWeightKg !== null || summary.weightTrendDeltaKg !== null ? (
                <View style={st.statTile}>
                  <View style={st.statHeaderRow}>
                    <Text variant="caption" color="textMuted">
                      7D EMA WEIGHT
                    </Text>
                    {hasWeight90dLow ? <Badge label="90D LOW" tone="success" /> : null}
                  </View>
                  <Text variant="bodyStrong" tabular>
                    {summary.weightTrendDeltaKg !== null
                      ? `${summary.weightTrendDeltaKg > 0 ? "+" : ""}${summary.weightTrendDeltaKg.toFixed(1)} kg`
                      : summary.endTrendWeightKg !== null
                        ? `${summary.endTrendWeightKg.toFixed(1)} kg`
                        : "—"}
                  </Text>
                  <Text variant="caption" color="textSubtle" tabular>
                    {summary.endTrendWeightKg !== null
                      ? `End ${summary.endTrendWeightKg.toFixed(1)} kg`
                      : "Trend delta"}
                  </Text>
                  {summary.goalPace ? (
                    <Text
                      variant="caption"
                      color={summary.goalPace.status === "behind" ? "warning" : "primaryText"}
                      tabular
                    >
                      {summary.goalPace.label}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {summary.avgSteps !== null || summary.avgActiveKcal !== null ? (
                <View style={st.statTile}>
                  <View style={st.statHeaderRow}>
                    <Text variant="caption" color="textMuted">
                      AVG ACTIVITY
                    </Text>
                    {hasSteps8wHigh ? <Badge label="8W HIGH" tone="success" /> : null}
                  </View>
                  <Text variant="bodyStrong" tabular>
                    {summary.avgSteps !== null ? `${formatKcal(summary.avgSteps)} steps` : "—"}
                  </Text>
                  {summary.wowDeltas.avgStepsDelta !== null ? (
                    <Text
                      variant="caption"
                      color={summary.wowDeltas.avgStepsDelta >= 0 ? "success" : "textMuted"}
                      tabular
                    >
                      {formatSignedDelta(summary.wowDeltas.avgStepsDelta, "/d")} WoW
                    </Text>
                  ) : null}
                  <Text variant="caption" color="textSubtle" tabular>
                    {summary.avgActiveKcal !== null
                      ? `${formatKcal(summary.avgActiveKcal)} active kcal/d`
                      : "Daily avg"}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </Card>

        {summary.topProteinSources.length > 0 ? (
          <Card style={st.sectionCard}>
            <Text variant="caption" color="textMuted">
              TOP PROTEIN SOURCES
            </Text>
            <View>
              {summary.topProteinSources.map((src, idx) => (
                <View key={`${src.foodId}-${idx}`} style={[st.proteinRow, idx === 0 ? { borderTopWidth: 0 } : null]}>
                  <View style={st.proteinLeft}>
                    <View style={st.rankCircle}>
                      <Text variant="caption" color="primary" style={{ fontWeight: "700" }} tabular>
                        {idx + 1}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text variant="smallStrong" numberOfLines={1}>
                        {src.name}
                      </Text>
                      <Text variant="caption" color="textMuted" tabular>
                        {src.entriesCount} {src.entriesCount === 1 ? "entry" : "entries"} · {formatKcal(src.totalKcal)}{" "}
                        kcal
                      </Text>
                    </View>
                  </View>
                  <Badge label={`${src.totalProteinG}g P`} tone="protein" />
                </View>
              ))}
            </View>
          </Card>
        ) : null}

        {weekOffset === 0 && onSaveLeaderboardSettings ? (
          <LeaderboardCard
            weekKey={summary.weekKey}
            weekOffset={weekOffset}
            optIn={leaderboardOptIn}
            alias={leaderboardAlias}
            storedOwnerId={leaderboardOwnerId}
            currentOwnerId={currentOwnerId}
            currentStreak={summary.streakAtEnd}
            weeklyCompliancePct={summary.overallMacroCompliancePct}
            loggedDays={summary.loggedDays}
            perfectWeeksStreak={summary.perfectWeeksStreak}
            onSaveSettings={onSaveLeaderboardSettings}
          />
        ) : null}

        {weekOffset === 0 && summary.loggedDays > 0 && onClaimWeeklyReview ? (
          <Card style={st.sectionCard}>
            <View style={st.rowBetween}>
              <Text variant="caption" color="textMuted">
                NEXT WEEK&apos;S FOCUS
              </Text>
              <Text variant="caption" color="textSubtle">
                Graded next Monday
              </Text>
            </View>

            {focusOptions.map((opt) => {
              const optKey = focusOptionKey(opt);
              const isSelected = effectiveFocusKey === optKey;
              return (
                <Tappable
                  key={optKey}
                  label={opt.title}
                  role="radio"
                  selected={isSelected}
                  onPress={() => setSelectedFocusKey(optKey)}
                  style={[st.focusOption, isSelected ? st.focusOptionSelected : null]}
                >
                  <Icon
                    name={isSelected ? "checkCircle" : "circleOutline"}
                    size={20}
                    color={isSelected ? "primary" : "textMuted"}
                  />
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={st.rowBetween}>
                      <Text variant="smallStrong" color="text" style={{ flex: 1 }}>
                        {opt.title}
                      </Text>
                      {opt.recommended ? <Badge label="Suggested" tone="primary" /> : null}
                    </View>
                    <Text variant="caption" color="textMuted">
                      {opt.subtitle}
                    </Text>
                  </View>
                </Tappable>
              );
            })}

            {existingClaim ? (
              <View style={{ gap: space.xs }}>
                <View style={st.claimedBanner}>
                  <Icon name="checkCircle" size={16} color="success" />
                  <Text variant="smallStrong" color="success" tabular>
                    Review Completed
                    {existingClaim.stampIds.length > 0
                      ? ` · ${existingClaim.stampIds.length} ${existingClaim.stampIds.length === 1 ? "Stamp" : "Stamps"} Claimed`
                      : ""}
                  </Text>
                </View>
                {selectedFocusOption &&
                (!existingNextWeekFocus ||
                  focusOptionKey(existingNextWeekFocus) !== focusOptionKey(selectedFocusOption)) ? (
                  <Button title="Update Next Week's Focus" variant="secondary" fullWidth onPress={handleClaim} />
                ) : null}
              </View>
            ) : (
              <Button
                title={
                  summary.stamps.length > 0
                    ? `Lock Focus & Claim ${summary.stamps.length} ${summary.stamps.length === 1 ? "Stamp" : "Stamps"}`
                    : "Lock Focus & Complete Review"
                }
                variant="primary"
                fullWidth
                onPress={handleClaim}
              />
            )}
          </Card>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
