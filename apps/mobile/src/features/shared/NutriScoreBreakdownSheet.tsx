import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import type { MealNutriScoreResult, NutriScorePillar, OptionalNutriScoreNutrient } from "@diana/contracts";
import { Button, Card, Sheet, Text, radius, space, themedStyles, useColors } from "@/ui";
import { NutriScoreBadge } from "./NutriScoreBadge";

const NUTRIENT_LABELS: Record<OptionalNutriScoreNutrient, string> = {
  fiber: "fiber",
  sugars: "sugars",
  saturatedFat: "saturated fat",
  salt: "salt",
};

function systemDisplayLabel(system: MealNutriScoreResult["system"]): string {
  switch (system) {
    case "satiety":
      return "Satiety / Macro-NRF";
    case "nutriscore-2023":
      return "Nutri-Score 2023 (EU)";
  }
}

function formatScoreSummary(result: MealNutriScoreResult): string {
  switch (result.system) {
    case "satiety":
      return `${result.score} / ${result.maxScore}`;
    case "nutriscore-2023":
      return `Score ${result.score} (lower is better)`;
  }
}

function formatEstimatedNote(result: MealNutriScoreResult): string {
  const missing = result.missingNutrients.map((n) => NUTRIENT_LABELS[n]);
  const list = missing.length > 0 ? missing.join(", ") : "optional nutrients";
  if (result.system === "satiety" && result.missingNutrients.includes("fiber")) {
    return `Estimated — missing ${list} on logged items. Capped at B.`;
  }
  return `Estimated — missing ${list} on logged items.`;
}

function formatPillarPoints(pillar: NutriScorePillar, system: MealNutriScoreResult["system"]): string {
  if (system === "nutriscore-2023") {
    const sign = pillar.polarity === "negative" ? "+" : "-";
    return pillar.points === 0 ? `0 / ${pillar.maxPoints}` : `${sign}${pillar.points} / ${pillar.maxPoints}`;
  }
  return `${pillar.points} / ${pillar.maxPoints}`;
}

const useSt = themedStyles((c) => ({
  scrollContent: {
    padding: space.lg,
    gap: space.md,
  },
  summaryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  summaryText: {
    flex: 1,
    gap: 2,
  },
  pillarsList: {
    gap: space.sm,
  },
  pillarCard: {
    gap: 6,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
  pillarTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  pillarInfo: {
    flex: 1,
    gap: 1,
  },
  pointsPill: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  barTrack: {
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: c.border,
    overflow: "hidden",
  },
  barFill: {
    height: "100%",
    borderRadius: radius.pill,
  },
  estimatedBox: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
}));

export type NutriScoreBreakdownSheetProps = {
  visible: boolean;
  title: string;
  result: MealNutriScoreResult | null;
  onClose: () => void;
};

export function NutriScoreBreakdownSheet({ visible, title, result, onClose }: NutriScoreBreakdownSheetProps) {
  const st = useSt();
  const c = useColors();

  if (!visible || !result) return null;

  const systemLabel = systemDisplayLabel(result.system);

  const handleOpenSettings = () => {
    onClose();
    router.push("/settings/food-database");
  };

  return (
    <Sheet
      visible={visible}
      variant="bottom"
      onClose={onClose}
      title={title}
      subtitle={systemLabel}
      footer={
        <Button
          title="Change scoring system"
          icon="settings"
          variant="secondary"
          fullWidth
          onPress={handleOpenSettings}
        />
      }
    >
      <ScrollView contentContainerStyle={st.scrollContent}>
        <Card tone="muted">
          <View style={st.summaryRow}>
            <NutriScoreBadge grade={result.grade} isEstimated={result.isEstimated} size="md" />
            <View style={st.summaryText}>
              <Text variant="smallStrong" color="textMuted">
                {systemLabel}
              </Text>
              <Text variant="h2" tabular>
                {formatScoreSummary(result)}
              </Text>
            </View>
          </View>
        </Card>

        <View style={st.pillarsList}>
          {result.pillars.map((pillar) => {
            const ratio =
              pillar.maxPoints > 0 ? Math.max(0, Math.min(1, Math.max(0, pillar.points) / pillar.maxPoints)) : 0;
            const isNegative = pillar.polarity === "negative" || pillar.points < 0;
            const fillColor = isNegative ? (pillar.points !== 0 ? c.danger : c.borderStrong) : c.primary;
            const pillBg =
              pillar.points === 0
                ? c.surface
                : isNegative
                  ? c.dangerBg
                  : pillar.polarity === "positive"
                    ? c.successBg
                    : c.primarySoft;
            const pillTextColor =
              pillar.points === 0
                ? "textMuted"
                : isNegative
                  ? "danger"
                  : pillar.polarity === "positive"
                    ? "success"
                    : "primary";

            return (
              <View key={pillar.key} style={st.pillarCard}>
                <View style={st.pillarTop}>
                  <View style={st.pillarInfo}>
                    <Text variant="bodyStrong">{pillar.label}</Text>
                    <Text variant="caption" color="textMuted" tabular>
                      {pillar.valueLabel}
                    </Text>
                  </View>
                  <View style={[st.pointsPill, { backgroundColor: pillBg }]}>
                    <Text variant="caption" color={pillTextColor} tabular>
                      {formatPillarPoints(pillar, result.system)}
                    </Text>
                  </View>
                </View>
                <View style={st.barTrack}>
                  <View style={[st.barFill, { width: `${Math.round(ratio * 100)}%`, backgroundColor: fillColor }]} />
                </View>
              </View>
            );
          })}
        </View>

        {result.isEstimated ? (
          <View style={st.estimatedBox}>
            <Text variant="small" color="warning">
              {formatEstimatedNote(result)}
            </Text>
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
