import { View } from "react-native";
import { formatKcal, type CurrentWeekFocusProgress, type WeeklyReviewSummary } from "@diana/contracts";
import { Badge, Button, Card, Heading, Icon, IconButton, Text, themedStyles, radius, space } from "@/ui";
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
}: {
  progress: CurrentWeekFocusProgress;
  onOpenReview: () => void;
}) {
  const st = useSt();
  const rangeLabel = formatWeekDateRange(progress.weekStartDate, progress.weekEndDate);

  return (
    <Card style={st.card}>
      <View style={st.focusTopRow}>
        <Text variant="caption" color="primary" numberOfLines={1} style={st.focusEyebrow}>
          THIS WEEK&apos;S FOCUS · {rangeLabel.toUpperCase()}
        </Text>
        <Badge label={progress.badgeLabel} tone={progress.achieved ? "success" : "primary"} />
      </View>

      <Heading level={3}>{progress.focus.title}</Heading>

      <View style={st.progressTrack}>
        <View
          style={[
            st.progressFill,
            progress.achieved ? st.progressFillAchieved : st.progressFillActive,
            { width: `${progress.progressPct}%` },
          ]}
        />
      </View>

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
