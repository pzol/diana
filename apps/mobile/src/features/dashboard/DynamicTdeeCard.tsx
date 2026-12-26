import { useState } from "react";
import { View } from "react-native";
import {
  formatKcal,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type DynamicTdeeEstimate,
  type FoodEntry,
  type GoalPlan,
  type WeightEntry,
} from "@diana/contracts";
import { Badge, Button, Card, Heading, Text, themedStyles, radius, space } from "@/ui";
import { DynamicTdeeSheet } from "./DynamicTdeeSheet";

const useSt = themedStyles((c) => ({
  card: {
    gap: space.sm,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  statsRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  statTile: {
    flex: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    gap: 2,
  },
  calloutBox: {
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.xs,
  },
  progressRow: {
    flexDirection: "row",
    gap: space.sm,
  },
}));

function confidenceBadge(confidence: "high" | "medium" | "low") {
  switch (confidence) {
    case "high":
      return { label: "High confidence", tone: "success" as const };
    case "medium":
      return { label: "Medium confidence", tone: "primary" as const };
    case "low":
      return { label: "Early estimate", tone: "warning" as const };
  }
}

function formatSignedKg(val: number, decimals: 1 | 2): string {
  const threshold = decimals === 1 ? 0.05 : 0.005;
  const safe = Math.abs(val) < threshold ? 0 : val;
  const sign = safe > 0 ? "+" : "";
  return `${sign}${safe.toFixed(decimals)} kg`;
}

export function DynamicTdeeCard({
  tdee,
  entries,
  weightEntries,
  todayKey,
  goalPlan,
  targets,
  dayFlags,
  onPressSyncWeight,
}: {
  tdee: DynamicTdeeEstimate;
  entries: readonly FoodEntry[];
  weightEntries: readonly WeightEntry[];
  todayKey: DateKey;
  goalPlan?: GoalPlan;
  targets?: DailyTargets;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  onPressSyncWeight: () => void;
}) {
  const st = useSt();
  const [detailOpen, setDetailOpen] = useState(false);

  if (tdee.status === "insufficient-data") {
    const foodLabel = tdee.reason === "need-food-days" ? "FOOD DAYS (WINDOW)" : "FOOD DAYS (30D)";
    const hintText =
      tdee.reason === "need-recent-weight-span"
        ? `Need at least 2 weigh-ins spanning ${tdee.requiredSpanDays}–30 days to compute real daily calorie burn.`
        : `Calculates your real daily calorie burn from logged intake and weight change (needs ${tdee.requiredFoodDays}+ logged food days and ${tdee.requiredSpanDays}+ days of weigh-ins).`;

    return (
      <Card style={st.card}>
        <View style={st.headerRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="caption" color="textMuted">
              ESTIMATED EXPENDITURE · DYNAMIC TDEE
            </Text>
            <Heading level={3} tabular>
              {tdee.formulaBaselineKcal !== null ? `~${formatKcal(tdee.formulaBaselineKcal)} kcal` : "Calibrating…"}
            </Heading>
          </View>
          <Badge label="Collecting data" tone="neutral" />
        </View>

        <Text variant="small" color="textMuted">
          {hintText}
        </Text>

        <View style={st.progressRow}>
          <View style={st.statTile}>
            <Text variant="caption" color="textMuted">
              {foodLabel}
            </Text>
            <Text
              variant="bodyStrong"
              color={tdee.trackedFoodDays >= tdee.requiredFoodDays ? "primary" : "text"}
              tabular
            >
              {tdee.trackedFoodDays} / {tdee.requiredFoodDays}d
            </Text>
          </View>
          <View style={st.statTile}>
            <Text variant="caption" color="textMuted">
              RECENT WEIGHT SPAN
            </Text>
            <Text
              variant="bodyStrong"
              color={tdee.weightSpanDays >= tdee.requiredSpanDays ? "primary" : "text"}
              tabular
            >
              {tdee.weightSpanDays} / {tdee.requiredSpanDays}d
            </Text>
          </View>
        </View>

        <Button
          title={tdee.weightReadingCount === 0 ? "Connect Health Connect / Log Weight" : "Sync or Log Weight"}
          icon="settings"
          variant="secondary"
          size="sm"
          onPress={onPressSyncWeight}
        />
      </Card>
    );
  }

  const badge = confidenceBadge(tdee.confidence);
  const balanceSign = tdee.impliedDailyBalanceKcal > 0 ? "+" : "";
  const isBulkGoal = Boolean(goalPlan && goalPlan.targetWeightKg > goalPlan.currentWeightKg);
  const balanceColor =
    Math.abs(tdee.impliedDailyBalanceKcal) < 50
      ? "textMuted"
      : (isBulkGoal ? tdee.impliedDailyBalanceKcal > 0 : tdee.impliedDailyBalanceKcal < 0)
        ? "primary"
        : "warning";

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="caption" color="textMuted">
            ESTIMATED EXPENDITURE · DYNAMIC TDEE
          </Text>
          <Heading level={2} color="primary" tabular>
            {formatKcal(tdee.estimatedTdeeKcal)} kcal / day
          </Heading>
          <Text variant="caption" color="textSubtle" tabular>
            Based on {tdee.spanDays}d window · {tdee.trackedFoodDays} logged food days · {tdee.weightPointsInWindow}{" "}
            weigh-ins
          </Text>
        </View>
        <View style={st.headerActions}>
          <Badge label={badge.label} tone={badge.tone} />
          <Button title="More" variant="secondary" size="sm" onPress={() => setDetailOpen(true)} />
        </View>
      </View>

      <View style={st.statsRow}>
        <View style={st.statTile}>
          <Text variant="caption" color="textMuted">
            AVG INTAKE
          </Text>
          <Text variant="bodyStrong" tabular>
            {formatKcal(tdee.avgIntakeKcal)}
          </Text>
          <Text variant="caption" color="textSubtle">
            kcal / day
          </Text>
        </View>

        <View style={st.statTile}>
          <Text variant="caption" color="textMuted">
            WEIGHT RATE
          </Text>
          <Text variant="bodyStrong" color={balanceColor} tabular>
            {formatSignedKg(tdee.weeklyWeightChangeKg, 2)}
          </Text>
          <Text variant="caption" color="textSubtle" tabular>
            per wk ({formatSignedKg(tdee.trendDeltaKg, 1)})
          </Text>
        </View>

        <View style={st.statTile}>
          <Text variant="caption" color="textMuted">
            REAL BALANCE
          </Text>
          <Text variant="bodyStrong" color={balanceColor} tabular>
            {balanceSign}
            {formatKcal(tdee.impliedDailyBalanceKcal)}
          </Text>
          <Text variant="caption" color="textSubtle">
            kcal / day
          </Text>
        </View>
      </View>

      {tdee.deltaVsFormulaKcal !== null && goalPlan ? (
        <View style={st.calloutBox}>
          <Text variant="small" color="textBody" tabular>
            Real expenditure is{" "}
            <Text variant="smallStrong" color={tdee.deltaVsFormulaKcal >= 0 ? "primary" : "warning"}>
              {tdee.deltaVsFormulaKcal >= 0 ? "+" : ""}
              {formatKcal(tdee.deltaVsFormulaKcal)} kcal/day
            </Text>{" "}
            vs static formula ({formatKcal(goalPlan.estimatedMaintenanceKcal)} kcal).
          </Text>
          {tdee.suggestedTargetKcal !== null && tdee.goalPaceWeeklyKg !== null ? (
            <Text variant="caption" color="textMuted" tabular>
              To stay on your {formatSignedKg(tdee.goalPaceWeeklyKg, 2)}/wk goal trajectory, real target ≈{" "}
              {formatKcal(tdee.suggestedTargetKcal)} kcal/day.
            </Text>
          ) : null}
        </View>
      ) : null}
      <DynamicTdeeSheet
        visible={detailOpen}
        onClose={() => setDetailOpen(false)}
        tdee={tdee}
        entries={entries}
        weightEntries={weightEntries}
        todayKey={todayKey}
        goalPlan={goalPlan}
        targets={targets}
        dayFlags={dayFlags}
      />
    </Card>
  );
}
