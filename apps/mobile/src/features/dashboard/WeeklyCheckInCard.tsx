import { View } from "react-native";
import { formatKcal, parseDateKey, type DateKey, type WeeklyCheckInSnapshot } from "@diana/contracts";
import { Badge, Button, Card, Heading, Text, radius, space, themedStyles } from "@/ui";

const useSt = themedStyles((c) => ({
  card: {
    gap: space.sm,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  summaryText: {
    flex: 1,
  },
  weekChip: {
    borderRadius: radius.pill,
  },
}));

function formatWeekBadge(todayKey: DateKey, weekKey: string): string {
  const weekday = parseDateKey(todayKey).toLocaleDateString("en-GB", { weekday: "short" });
  const weekPart = weekKey.split("-")[1] ?? weekKey;
  return `${weekday} · ${weekPart}`;
}

function buildCardSummary(snapshot: WeeklyCheckInSnapshot): string {
  if (snapshot.noChangeNeeded) {
    return "Your estimated burn and daily targets are right on track vs your plan.";
  }
  if (snapshot.maintenanceDeltaKcal > 0) {
    return `Your estimated burn rose +${formatKcal(snapshot.maintenanceDeltaKcal)} kcal/day vs your plan.`;
  }
  if (snapshot.maintenanceDeltaKcal < 0) {
    return `Your estimated burn shifted ${formatKcal(snapshot.maintenanceDeltaKcal)} kcal/day vs your plan.`;
  }
  const targetDelta = snapshot.proposedTargets.kcal - snapshot.currentTargets.kcal;
  const sign = targetDelta > 0 ? "+" : "";
  return `Review a ${sign}${formatKcal(targetDelta)} kcal/day target update based on your Dynamic TDEE.`;
}

export function WeeklyCheckInCard({
  snapshot,
  todayKey,
  onReview,
}: {
  snapshot: WeeklyCheckInSnapshot;
  todayKey: DateKey;
  onReview: () => void;
}) {
  const st = useSt();

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <Heading level={3}>Weekly Check-In Ready</Heading>
        <Badge label={formatWeekBadge(todayKey, snapshot.weekKey)} tone="primary" style={st.weekChip} />
      </View>

      <View style={st.actionRow}>
        <Text variant="small" color="textMuted" style={st.summaryText}>
          {buildCardSummary(snapshot)}
        </Text>
        <Button title="Review Check-In" variant="primary" size="sm" onPress={onReview} />
      </View>
    </Card>
  );
}
