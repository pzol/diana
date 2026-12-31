import { useState } from "react";
import { View } from "react-native";
import {
  formatHour,
  formatKcal,
  type CurrentWeekFocusProgress,
  type DateKey,
  type WeeklyFocusNutriDay,
  type WeeklyFocusNutriDayStatus,
  type WeeklyFocusNutriMeal,
  type WeeklyReviewSummary,
} from "@diana/contracts";
import { NutriScoreBadge } from "@/features/shared/NutriScoreBadge";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  IconButton,
  Tappable,
  Text,
  fixedColors,
  themedStyles,
  radius,
  space,
} from "@/ui";
import { formatWeekDateRange, formatWeekdayShortDate } from "./formatters";

const MAX_MEAL_DOTS = 5;

function nonLoggedDayStatusLabel(status: Exclude<WeeklyFocusNutriDayStatus, "logged">): string {
  switch (status) {
    case "today-empty":
      return "no meals logged yet today";
    case "partial":
      return "marked partial";
    case "fasting":
      return "fasting day";
    case "future":
      return "upcoming day";
    case "unlogged":
      return "no meals logged";
  }
}

const useSt = themedStyles((c) => ({
  card: {
    gap: space.sm,
    borderColor: c.primaryTint,
    backgroundColor: c.surface,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  focusTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  focusEyebrow: {
    flex: 1,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  metricsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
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
  progressFillActive: {
    backgroundColor: c.primary,
  },
  progressFillAchieved: {
    backgroundColor: c.success,
  },
  nutriSection: {
    gap: space.xs,
  },
  nutriStripRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 4,
  },
  nutriCol: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 4,
    paddingHorizontal: 2,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "transparent",
    gap: 4,
  },
  nutriColSelected: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  stampBase: {
    width: "100%",
    maxWidth: 38,
    aspectRatio: 1,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    overflow: "visible",
  },
  stampHit: {
    borderWidth: 2,
    borderColor: c.primary,
  },
  stampTodayEmpty: {
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  stampNeutral: {
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  stampFuture: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: c.border,
    backgroundColor: c.page,
    opacity: 0.65,
  },
  stampGradeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  stampEstimatedMark: {
    fontSize: 11,
    lineHeight: 14,
    opacity: 0.85,
  },
  starBadge: {
    position: "absolute",
    top: -5,
    right: -4,
    width: 15,
    height: 15,
    borderRadius: radius.pill,
    backgroundColor: c.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  starText: {
    color: c.onPrimary,
    fontSize: 9,
    lineHeight: 11,
  },
  mealDotsRow: {
    minHeight: 12,
    width: "100%",
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 2,
  },
  mealDot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
  },
  todayEmptyDot: {
    width: 5,
    height: 5,
    borderRadius: radius.pill,
    backgroundColor: c.borderStrong,
  },
  overflowText: {
    fontSize: 9,
    lineHeight: 11,
  },
  nutriHintRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  spotlightBox: {
    backgroundColor: c.surfaceElevated,
    borderColor: c.border,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.xs,
  },
  spotlightHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  spotlightTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flex: 1,
    minWidth: 0,
  },
  mealChipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  mealChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingTop: 2,
  },
  subDetail: {
    flex: 1,
  },
  closeWrap: {
    marginTop: -4,
    marginRight: -6,
    borderRadius: radius.pill,
  },
  reentryCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    backgroundColor: c.surface,
  },
  reentryLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  reentryIconBox: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    backgroundColor: c.primaryTint,
    alignItems: "center",
    justifyContent: "center",
  },
  reentryTextBlock: {
    flex: 1,
    gap: 2,
  },
}));

export function WeeklyReviewCard({
  summary,
  onOpen,
  onDismiss,
}: {
  summary: WeeklyReviewSummary;
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const st = useSt();
  const rangeLabel = formatWeekDateRange(summary.startDate, summary.endDate);

  const subParts: string[] = [
    `${summary.loggedDays}/7 days · ${formatKcal(summary.countedEatenKcal)} / ${formatKcal(summary.countedBudgetKcal)} kcal`,
  ];
  if (summary.weightTrendDeltaKg !== null) {
    const sign = summary.weightTrendDeltaKg > 0 ? "+" : "";
    subParts.push(`7d EMA ${sign}${summary.weightTrendDeltaKg.toFixed(1)} kg`);
  }

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <View style={st.titleBlock}>
          <Text variant="caption" color="primary">
            WEEKLY RECAP READY · {rangeLabel.toUpperCase()}
          </Text>
          <Heading level={3}>{summary.headline}</Heading>
        </View>
        <View style={st.closeWrap}>
          <IconButton icon="close" size={16} label="Dismiss weekly review banner" onPress={onDismiss} />
        </View>
      </View>

      <View style={st.metricsRow}>
        {summary.streakMilestone !== null ? (
          <Badge label={`${summary.streakMilestone.toLocaleString("en-US")}d milestone`} tone="alcohol" />
        ) : summary.streakAtEnd >= 7 ? (
          <Badge label={`${summary.streakAtEnd.toLocaleString("en-US")}d streak`} tone="primary" />
        ) : null}
        {summary.stamps.length > 0 ? (
          <Badge
            label={`${summary.stamps.length} ${summary.stamps.length === 1 ? "stamp" : "stamps"} ready`}
            tone="success"
          />
        ) : null}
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
      </View>

      <View style={st.footerRow}>
        <Text variant="small" color="textMuted" numberOfLines={2} style={st.subDetail} tabular>
          {subParts.join(" · ")}
        </Text>
        <Button title="Open Recap" variant="primary" size="sm" onPress={onOpen} />
      </View>
    </Card>
  );
}

export function WeeklyFocusCard({
  progress,
  onOpenReview,
  onInspectNutriDay,
  onInspectNutriMeal,
}: {
  progress: CurrentWeekFocusProgress;
  onOpenReview: () => void;
  onInspectNutriDay?: (day: WeeklyFocusNutriDay) => void;
  onInspectNutriMeal?: (day: WeeklyFocusNutriDay, meal: WeeklyFocusNutriMeal) => void;
}) {
  const st = useSt();
  const [selectedDateKey, setSelectedDateKey] = useState<DateKey | null>(null);
  const rangeLabel = formatWeekDateRange(progress.weekStartDate, progress.weekEndDate);

  const nutriDays = progress.nutriDays && progress.nutriDays.length > 0 ? progress.nutriDays : null;
  const selectedDay =
    nutriDays?.find((d) => d.dateKey === selectedDateKey && d.status === "logged" && d.dailyNutriScore !== null) ??
    null;
  const hasAnyLoggedDay = nutriDays?.some((d) => d.status === "logged" && d.dailyNutriScore !== null) ?? false;

  return (
    <Card style={st.card}>
      <View style={st.focusTopRow}>
        <Text variant="caption" color="primary" numberOfLines={1} style={st.focusEyebrow}>
          THIS WEEK&apos;S FOCUS · {rangeLabel.toUpperCase()}
        </Text>
        <Badge label={progress.badgeLabel} tone={progress.achieved ? "success" : "primary"} />
      </View>

      <Heading level={3}>{progress.focus.title}</Heading>

      {nutriDays ? (
        <View style={st.nutriSection}>
          <View style={st.nutriStripRow}>
            {nutriDays.map((day) => {
              const isLogged = day.status === "logged" && day.dailyNutriScore !== null;
              const isSelected = selectedDay?.dateKey === day.dateKey;
              const grade = day.dailyNutriScore?.grade ?? null;
              const gradePalette = grade ? fixedColors.nutriScore[grade] : null;
              const visibleMeals = day.meals.slice(0, MAX_MEAL_DOTS);
              const overflowCount = Math.max(0, day.meals.length - MAX_MEAL_DOTS);

              const colContent = (
                <>
                  <Text variant="caption" color={day.isToday ? "primary" : "textMuted"}>
                    {day.weekdayLetter}
                  </Text>

                  {isLogged && grade && gradePalette ? (
                    <View style={[st.stampBase, { backgroundColor: gradePalette.bg }, day.isHit ? st.stampHit : null]}>
                      <View style={st.stampGradeRow}>
                        <Text variant="bodyStrong" style={{ color: gradePalette.fg }} tabular>
                          {grade}
                        </Text>
                        {day.dailyNutriScore?.isEstimated ? (
                          <Text variant="caption" style={[st.stampEstimatedMark, { color: gradePalette.fg }]}>
                            ~
                          </Text>
                        ) : null}
                      </View>
                      {day.isHit ? (
                        <View style={st.starBadge}>
                          <Text variant="caption" style={st.starText}>
                            ★
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ) : day.status === "today-empty" ? (
                    <View style={[st.stampBase, st.stampTodayEmpty]}>
                      <Text variant="bodyStrong" color="primary">
                        ·
                      </Text>
                    </View>
                  ) : day.status === "future" ? (
                    <View style={[st.stampBase, st.stampFuture]} />
                  ) : (
                    <View style={[st.stampBase, st.stampNeutral]}>
                      <Text variant="small" color="textSubtle">
                        –
                      </Text>
                    </View>
                  )}

                  <View style={st.mealDotsRow}>
                    {isLogged && visibleMeals.length > 0 ? (
                      <>
                        {visibleMeals.map((meal) => (
                          <View
                            key={meal.hour}
                            style={[st.mealDot, { backgroundColor: fixedColors.nutriScore[meal.nutriScore.grade].bg }]}
                          />
                        ))}
                        {overflowCount > 0 ? (
                          <Text variant="caption" color="textSubtle" style={st.overflowText} tabular>
                            +{overflowCount}
                          </Text>
                        ) : null}
                      </>
                    ) : day.status === "today-empty" ? (
                      <View style={st.todayEmptyDot} />
                    ) : null}
                  </View>
                </>
              );

              if (isLogged && grade) {
                const isEstimated = day.dailyNutriScore?.isEstimated ?? false;
                return (
                  <Tappable
                    key={day.dateKey}
                    label={`${formatWeekdayShortDate(day.dateKey)}, daily Nutri-Score ${grade}${isEstimated ? " (estimated)" : ""}${day.isHit ? ", target hit" : ""}, ${day.meals.length} ${day.meals.length === 1 ? "meal" : "meals"}`}
                    selected={isSelected}
                    expanded={isSelected}
                    onPress={() => setSelectedDateKey((prev) => (prev === day.dateKey ? null : day.dateKey))}
                    style={[st.nutriCol, isSelected ? st.nutriColSelected : null]}
                  >
                    {colContent}
                  </Tappable>
                );
              }

              const nonLoggedStatus: Exclude<WeeklyFocusNutriDayStatus, "logged"> =
                day.status === "logged" ? "unlogged" : day.status;

              return (
                <View
                  key={day.dateKey}
                  style={st.nutriCol}
                  accessible
                  accessibilityLabel={`${formatWeekdayShortDate(day.dateKey)}, ${nonLoggedDayStatusLabel(nonLoggedStatus)}`}
                >
                  {colContent}
                </View>
              );
            })}
          </View>

          {hasAnyLoggedDay ? (
            <View style={st.nutriHintRow}>
              <Text variant="caption" color="textSubtle">
                Dots = each meal&apos;s grade
              </Text>
              <Text variant="caption" color="textSubtle">
                Tap a day to inspect
              </Text>
            </View>
          ) : null}

          {selectedDay && selectedDay.dailyNutriScore ? (
            <View style={st.spotlightBox}>
              <View style={st.spotlightHeader}>
                <View style={st.spotlightTitleRow}>
                  <Text variant="smallStrong" numberOfLines={1}>
                    {formatWeekdayShortDate(selectedDay.dateKey)}
                  </Text>
                  <Text variant="caption" color="textMuted">
                    · Daily
                  </Text>
                  <NutriScoreBadge
                    grade={selectedDay.dailyNutriScore.grade}
                    isEstimated={selectedDay.dailyNutriScore.isEstimated}
                    accessibilityLabel={`Daily Nutri-Score ${selectedDay.dailyNutriScore.grade}${selectedDay.dailyNutriScore.isEstimated ? " (estimated)" : ""}`}
                    size="sm"
                  />
                </View>
                {onInspectNutriDay ? (
                  <Tappable
                    label={`Open daily Nutri-Score breakdown for ${formatWeekdayShortDate(selectedDay.dateKey)}`}
                    hitSlop={8}
                    onPress={() => onInspectNutriDay(selectedDay)}
                  >
                    <Text variant="caption" color="primary">
                      Breakdown ▸
                    </Text>
                  </Tappable>
                ) : null}
              </View>

              {selectedDay.meals.length > 0 ? (
                <View style={st.mealChipsRow}>
                  {selectedDay.meals.map((meal) => (
                    <Tappable
                      key={meal.hour}
                      label={`${formatHour(meal.hour)} meal, Nutri-Score ${meal.nutriScore.grade}${meal.nutriScore.isEstimated ? " (estimated)" : ""}, tap for breakdown`}
                      hitSlop={6}
                      onPress={() => onInspectNutriMeal?.(selectedDay, meal)}
                      style={st.mealChip}
                    >
                      <Text variant="caption" color="text" tabular>
                        {formatHour(meal.hour)}
                      </Text>
                      <NutriScoreBadge
                        grade={meal.nutriScore.grade}
                        isEstimated={meal.nutriScore.isEstimated}
                        size="sm"
                      />
                    </Tappable>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : (
        <View style={st.progressTrack}>
          <View
            style={[
              st.progressFill,
              progress.achieved ? st.progressFillAchieved : st.progressFillActive,
              { width: `${progress.progressPct}%` },
            ]}
          />
        </View>
      )}

      <View style={st.footerRow}>
        <Text variant="small" color="textMuted" numberOfLines={1} style={st.subDetail} tabular>
          {progress.detailLabel}
        </Text>
        <Button title="Weekly Review" variant="secondary" size="sm" onPress={onOpenReview} />
      </View>
    </Card>
  );
}

export function WeeklyReviewReentryCard({
  summary,
  claimedStampCount,
  onOpen,
}: {
  summary: WeeklyReviewSummary;
  claimedStampCount?: number;
  onOpen: () => void;
}) {
  const st = useSt();
  const rangeLabel = formatWeekDateRange(summary.startDate, summary.endDate);

  let subtitle: string;
  if (claimedStampCount !== undefined && claimedStampCount > 0) {
    subtitle = `${rangeLabel} · ${claimedStampCount} ${claimedStampCount === 1 ? "stamp" : "stamps"} claimed`;
  } else if (claimedStampCount !== undefined) {
    subtitle = `${rangeLabel} · Review completed`;
  } else if (summary.loggedDays > 0) {
    subtitle = `${rangeLabel} · ${summary.loggedDays}/7 days logged`;
  } else {
    subtitle = `${rangeLabel} · View past recaps`;
  }

  return (
    <Card style={st.reentryCard}>
      <View style={st.reentryLeft}>
        <View style={st.reentryIconBox}>
          <Icon name="history" size={18} color="primary" />
        </View>
        <View style={st.reentryTextBlock}>
          <Text variant="smallStrong">Weekly Review</Text>
          <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
            {subtitle}
          </Text>
        </View>
      </View>
      <Button title="Open" variant="secondary" size="sm" onPress={onOpen} />
    </Card>
  );
}
