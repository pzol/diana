import { View } from "react-native";
import { formatKcal, type WeeklyReviewSummary } from "@diana/contracts";
import { Badge, Button, Card, Heading, IconButton, Text, themedStyles, radius, space } from "@/ui";
import { formatWeekDateRange } from "./formatters";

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
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  metricsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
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
  const topProtein = summary.topProteinSources[0];

  const subParts: string[] = [];
  if (topProtein) {
    subParts.push(`Top protein: ${topProtein.name} (${topProtein.totalProteinG}g)`);
  }
  if (summary.weightTrendDeltaKg !== null) {
    const sign = summary.weightTrendDeltaKg > 0 ? "+" : "";
    subParts.push(`Weight trend: ${sign}${summary.weightTrendDeltaKg.toFixed(1)} kg`);
  }

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <View style={st.titleBlock}>
          <Text variant="caption" color="primary">
            YOUR WEEK IN REVIEW · {rangeLabel.toUpperCase()}
          </Text>
          <Heading level={3} tabular>
            {summary.loggedDays}/7 days logged · {formatKcal(summary.countedEatenKcal)} /{" "}
            {formatKcal(summary.countedBudgetKcal)} kcal
          </Heading>
        </View>
        <View style={st.closeWrap}>
          <IconButton icon="close" size={16} label="Dismiss weekly review banner" onPress={onDismiss} />
        </View>
      </View>

      <View style={st.metricsRow}>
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
        <Badge label={`Protein hit ${summary.proteinHitDays}/${summary.loggedDays}d`} tone="protein" />
        {summary.fastingDays > 0 ? <Badge label={`${summary.fastingDays} fasting`} tone="neutral" /> : null}
      </View>

      <View style={st.footerRow}>
        <Text variant="small" color="textMuted" numberOfLines={2} style={st.subDetail} tabular>
          {subParts.length > 0 ? subParts.join(" · ") : summary.highlight}
        </Text>
        <Button title="Open Recap" variant="primary" size="sm" onPress={onOpen} />
      </View>
    </Card>
  );
}
