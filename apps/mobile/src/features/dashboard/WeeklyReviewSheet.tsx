import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  ALCOHOL_KCAL_PER_GRAM,
  alcoholGramsToStandardDrinks,
  buildWeeklyReviewSummary,
  DEFAULT_STANDARD_DRINK_GRAMS,
  formatKcal,
  getCompletedWeekRange,
  parseDateKey,
  roundKcal,
  WEEKDAY_TINY_LABELS,
  type DailyActivityEntry,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type StandardDrinkGrams,
  type WeightEntry,
} from "@diana/contracts";
import { Badge, Card, Heading, Icon, IconButton, Sheet, Text, themedStyles, useColors, radius, space } from "@/ui";
import { formatWeekDateRange } from "./formatters";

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
  highlightBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
  },
  highlightText: {
    flex: 1,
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
    height: 56,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceMuted,
    justifyContent: "flex-end",
    overflow: "hidden",
    borderWidth: 1,
    borderColor: c.border,
  },
  barFill: {
    width: "100%",
    borderRadius: radius.xs,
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
}));

function formatDayShort(dateKey: DateKey): string {
  return parseDateKey(dateKey).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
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
}) {
  const st = useSt();
  const c = useColors();
  const [weekOffset, setWeekOffset] = useState(0);

  const range = useMemo(() => getCompletedWeekRange(todayKey, weekOffset), [todayKey, weekOffset]);
  const summary = useMemo(
    () =>
      buildWeeklyReviewSummary({
        entries,
        baseTargets,
        weekStartDate: range.startDate,
        dayFlags,
        weightEntries,
        activityEntries,
      }),
    [entries, baseTargets, range.startDate, dayFlags, weightEntries, activityEntries],
  );

  const rangeTitle = formatWeekDateRange(summary.startDate, summary.endDate, true);
  const weekRelativeLabel = weekOffset === 0 ? "Last completed week" : `${weekOffset + 1} weeks ago`;
  const deltaSign = summary.calorieDeltaKcal > 0 ? "+" : summary.calorieDeltaKcal < 0 ? "−" : "";
  const deltaLabel = `${deltaSign}${formatKcal(Math.abs(summary.calorieDeltaKcal))} kcal`;
  const withinBudget =
    summary.countedBudgetKcal > 0 && Math.abs(summary.calorieDeltaKcal) <= summary.countedBudgetKcal * 0.05;

  const maxBarKcal = Math.max(1, ...summary.days.map((d) => Math.max(d.eatenKcal, d.targetKcal)));

  const hasBodyOrActivity =
    summary.weightTrendDeltaKg !== null ||
    summary.endTrendWeightKg !== null ||
    summary.avgSteps !== null ||
    summary.avgActiveKcal !== null;
  const alcoholDrinks = alcoholGramsToStandardDrinks(summary.totalAlcohol, standardDrinkGrams);
  const alcoholKcal = roundKcal(summary.totalAlcohol * ALCOHOL_KCAL_PER_GRAM);

  return (
    <Sheet visible={visible} onClose={onClose} title="Weekly Review" subtitle={rangeTitle} variant="bottom">
      <ScrollView contentContainerStyle={st.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={st.navRow}>
          <IconButton
            icon="chevronLeft"
            label="Previous week"
            variant="surface"
            onPress={() => setWeekOffset((w) => w + 1)}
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
            onPress={() => setWeekOffset((w) => Math.max(0, w - 1))}
          />
        </View>

        <View style={st.highlightBox}>
          <Icon name="sparkle" size={18} color="primary" />
          <Text variant="small" color="text" style={st.highlightText}>
            {summary.highlight}
          </Text>
        </View>

        <Card style={st.sectionCard}>
          <View style={st.rowBetween}>
            <View>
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
              const ratio = day.targetKcal > 0 ? day.eatenKcal / day.targetKcal : 0;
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
                <View key={day.dateKey} style={st.barCol}>
                  <View style={st.barTrack}>
                    <View style={[st.barFill, { height: `${fillPct}%`, backgroundColor: fillColor }]} />
                  </View>
                  <Text variant="caption" color="textMuted">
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
                </View>
              );
            })}
          </View>
        </Card>

        <Card style={st.sectionCard}>
          <View style={st.rowBetween}>
            <Text variant="caption" color="textMuted">
              CONSISTENCY & MACROS
            </Text>
            {summary.overallMacroCompliancePct !== null ? (
              <Badge
                label={`${summary.overallMacroCompliancePct}% macro compliance`}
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
              {summary.proteinPct !== null ? <Badge label={`Protein ${summary.proteinPct}%`} tone="protein" /> : null}
              {summary.fatPct !== null ? <Badge label={`Fat ${summary.fatPct}%`} tone="fat" /> : null}
              {summary.carbsPct !== null ? <Badge label={`Carbs ${summary.carbsPct}%`} tone="carbs" /> : null}
              {summary.bestDay ? (
                <Badge
                  label={`Best: ${formatDayShort(summary.bestDay.dateKey)} (${summary.bestDay.compliancePct}%)`}
                  tone="success"
                />
              ) : null}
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
        </Card>

        {hasBodyOrActivity ? (
          <Card style={st.sectionCard}>
            <Text variant="caption" color="textMuted">
              BODY & ACTIVITY
            </Text>
            <View style={st.statGrid}>
              {summary.endTrendWeightKg !== null || summary.weightTrendDeltaKg !== null ? (
                <View style={st.statTile}>
                  <Text variant="caption" color="textMuted">
                    7D EMA WEIGHT
                  </Text>
                  <Text variant="bodyStrong" tabular>
                    {summary.weightTrendDeltaKg !== null
                      ? `${summary.weightTrendDeltaKg > 0 ? "+" : ""}${summary.weightTrendDeltaKg.toFixed(1)} kg`
                      : summary.endTrendWeightKg !== null
                        ? `${summary.endTrendWeightKg.toFixed(1)} kg`
                        : "—"}
                  </Text>
                  <Text variant="caption" color="textSubtle" tabular>
                    {summary.endTrendWeightKg !== null
                      ? `End: ${summary.endTrendWeightKg.toFixed(1)} kg`
                      : "Trend delta"}
                  </Text>
                </View>
              ) : null}

              {summary.avgSteps !== null || summary.avgActiveKcal !== null ? (
                <View style={st.statTile}>
                  <Text variant="caption" color="textMuted">
                    AVG ACTIVITY
                  </Text>
                  <Text variant="bodyStrong" tabular>
                    {summary.avgSteps !== null ? `${formatKcal(summary.avgSteps)} steps` : "—"}
                  </Text>
                  <Text variant="caption" color="textSubtle" tabular>
                    {summary.avgActiveKcal !== null
                      ? `${formatKcal(summary.avgActiveKcal)} active kcal/d`
                      : "Daily avg"}
                  </Text>
                </View>
              ) : null}
            </View>
          </Card>
        ) : null}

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
      </ScrollView>
    </Sheet>
  );
}
