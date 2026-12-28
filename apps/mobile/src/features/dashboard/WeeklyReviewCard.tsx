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
