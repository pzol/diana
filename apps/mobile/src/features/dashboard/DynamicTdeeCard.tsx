import { useState } from "react";
import { View } from "react-native";
import {
  formatKcal,
  type DateKey,
  type DayLogFlag,
  type DynamicTdeeEstimate,
  type FoodEntry,
  type GoalPlan,
  type WeightEntry,
} from "@diana/contracts";
import { Badge, Button, Card, Heading, Text, themedStyles, radius, space, type ColorToken } from "@/ui";
import { buildTdeeEquation, buildTdeeTakeaway, type EquationTone } from "./dynamicTdeeCopy";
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
  equationRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 6,
  },
  eqBox: {
    flex: 1,
    paddingHorizontal: space.xs,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  eqOperator: {
    alignSelf: "center",
  },
  eqResultBase: {
    flex: 1.15,
    borderWidth: 1,
  },
  eqResultGood: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  eqResultWarn: {
    backgroundColor: c.warningBg,
    borderColor: c.border,
  },
  eqResultNeutral: {
    backgroundColor: c.surfaceMuted,
    borderColor: c.border,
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
  calloutHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: space.xs,
  },
}));

function confidenceBadge(confidence: "high" | "medium" | "low") {
  switch (confidence) {
    case "high":
      return { label: "High", accessibilityLabel: "High confidence", tone: "success" as const };
    case "medium":
      return { label: "Medium", accessibilityLabel: "Medium confidence", tone: "primary" as const };
    case "low":
      return { label: "Early", accessibilityLabel: "Early estimate", tone: "warning" as const };
  }
}

function resultTextColor(tone: EquationTone): ColorToken {
  switch (tone) {
    case "good":
      return "primary";
    case "warn":
      return "warning";
    case "neutral":
      return "textMuted";
  }
}

export function DynamicTdeeCard({
  tdee,
  entries,
  weightEntries,
  todayKey,
  goalPlan,
  dayFlags,
  onPressSyncWeight,
}: {
  tdee: DynamicTdeeEstimate;
  entries: readonly FoodEntry[];
  weightEntries: readonly WeightEntry[];
  todayKey: DateKey;
  goalPlan?: GoalPlan;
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
              {tdee.formulaBaselineKcal !== null ? "ESTIMATED BURN (FORMULA)" : "CALORIES YOU ACTUALLY BURN"}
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

        <View style={st.statsRow}>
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
  const equation = buildTdeeEquation(tdee, goalPlan);
  const takeaway = buildTdeeTakeaway(tdee, goalPlan);
  const resultColor = resultTextColor(equation.tone);
  const resultBoxStyle =
    equation.tone === "good" ? st.eqResultGood : equation.tone === "warn" ? st.eqResultWarn : st.eqResultNeutral;

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="caption" color="textMuted">
            CALORIES YOU ACTUALLY BURN
          </Text>
          <Heading level={2} color="primary" tabular>
            {formatKcal(tdee.estimatedTdeeKcal)} kcal / day
          </Heading>
        </View>
        <View style={st.headerActions}>
          <View accessible accessibilityLabel={badge.accessibilityLabel}>
            <Badge label={badge.label} tone={badge.tone} />
          </View>
          <Button title="More" variant="secondary" size="sm" onPress={() => setDetailOpen(true)} />
        </View>
      </View>

      <View style={{ gap: 2 }}>
        {tdee.deltaVsFormulaKcal !== null && goalPlan ? (
          Math.abs(tdee.deltaVsFormulaKcal) < 25 ? (
            <Text variant="caption" color="textMuted" tabular>
              Matches textbook estimate ({formatKcal(goalPlan.estimatedMaintenanceKcal)} kcal)
            </Text>
          ) : (
            <Text variant="caption" color="textMuted" tabular>
              <Text variant="smallStrong" color={tdee.deltaVsFormulaKcal >= 0 ? "primary" : "warning"} tabular>
                {tdee.deltaVsFormulaKcal > 0 ? "+" : ""}
                {formatKcal(tdee.deltaVsFormulaKcal)} kcal/day
              </Text>{" "}
              {tdee.deltaVsFormulaKcal >= 0 ? "higher" : "lower"} than textbook estimate (
              {formatKcal(goalPlan.estimatedMaintenanceKcal)} kcal)
            </Text>
          )
        ) : null}
        <Text variant="caption" color="textSubtle" tabular>
          {tdee.spanDays}d avg · {tdee.trackedFoodDays} food days · {tdee.weightPointsInWindow} weigh-ins
        </Text>
      </View>

      <View style={st.equationRow}>
        <View style={st.eqBox}>
          <Text variant="caption" color="textMuted">
            {equation.leftLabel}
          </Text>
          <Text variant="bodyStrong" tabular>
            {equation.leftValue}
          </Text>
          <Text variant="caption" color="textSubtle">
            kcal/day
          </Text>
        </View>

        <Text variant="bodyStrong" color="textSubtle" style={st.eqOperator}>
          −
        </Text>

        <View style={st.eqBox}>
          <Text variant="caption" color="textMuted">
            {equation.rightLabel}
          </Text>
          <Text variant="bodyStrong" tabular>
            {equation.rightValue}
          </Text>
          <Text variant="caption" color="textSubtle">
            kcal/day
          </Text>
        </View>

        <Text variant="bodyStrong" color="textSubtle" style={st.eqOperator}>
          =
        </Text>

        <View style={[st.eqBox, st.eqResultBase, resultBoxStyle]}>
          <Text variant="caption" color={resultColor}>
            {equation.resultLabel}
          </Text>
          <Text variant="bodyStrong" color={resultColor} tabular>
            {equation.resultValue}
          </Text>
          <Text variant="caption" color={resultColor} tabular>
            {equation.resultSub}
          </Text>
        </View>
      </View>

      {takeaway ? (
        <View style={st.calloutBox}>
          <View style={st.calloutHeader}>
            <Text variant="smallStrong" color="text">
              {takeaway.headline}
            </Text>
            {takeaway.targetChip ? <Badge label={takeaway.targetChip} tone="primary" /> : null}
          </View>
          <Text variant="caption" color="textMuted" tabular>
            {takeaway.body}
          </Text>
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
        dayFlags={dayFlags}
      />
    </Card>
  );
}
