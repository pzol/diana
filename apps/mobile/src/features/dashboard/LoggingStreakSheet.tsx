import { View } from "react-native";
import type { DateKey, LoggingStreakDayStatus, LoggingStreakSummary } from "@diana/contracts";
import { Button, Icon, Sheet, Text, themedStyles, radius, space } from "@/ui";
import { formatShortDate } from "./formatters";

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
  },
  statsRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  statTile: {
    flex: 1,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    gap: 2,
  },
  stripCard: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    gap: space.sm,
  },
  stripRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  dayCol: {
    flex: 1,
    alignItems: "center",
    gap: space.xs,
  },
  dot: {
    width: 26,
    height: 26,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  dotLogged: {
    backgroundColor: c.primary,
  },
  dotExempt: {
    backgroundColor: c.primarySoft,
    borderWidth: 2,
    borderColor: c.primary,
  },
  dotPending: {
    backgroundColor: c.warningBg,
    borderWidth: 2,
    borderColor: c.warning,
  },
  dotMissed: {
    backgroundColor: c.border,
  },
  legendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.md,
    paddingTop: space.xs,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  legendSwatch: {
    width: 10,
    height: 10,
    borderRadius: radius.pill,
  },
  explainerBox: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    gap: space.xs,
  },
  recoveryCard: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
    gap: space.sm,
  },
}));

function dayLabel(count: number): string {
  return count === 1 ? "1 day" : `${count} days`;
}

export function LoggingStreakSheet({
  visible,
  streak,
  onClose,
  onOpenDate,
}: {
  visible: boolean;
  streak: LoggingStreakSummary;
  onClose: () => void;
  onOpenDate: (date: DateKey) => void;
}) {
  const st = useSt();
  const todayDate = streak.recent7Days[streak.recent7Days.length - 1]?.date;

  const todayCaption =
    streak.todayStatus === "logged"
      ? "Logged today"
      : streak.todayStatus === "exempt"
        ? "Exempt today"
        : "Not logged yet today";

  const dotStyleFor = (status: LoggingStreakDayStatus) => {
    switch (status) {
      case "logged":
        return st.dotLogged;
      case "exempt":
        return st.dotExempt;
      case "pending":
        return st.dotPending;
      case "missed":
        return st.dotMissed;
    }
  };

  const gap = streak.recoverableGap;
  const gapLabel = gap ? formatShortDate(gap.gapDate) : "";

  return (
    <Sheet visible={visible} onClose={onClose} title="Logging Streak" subtitle={todayCaption}>
      <View style={st.content}>
        <View style={st.statsRow}>
          <View style={st.statTile}>
            <Text variant="caption" color="textMuted">
              CURRENT STREAK
            </Text>
            <Text variant="metric" color={streak.currentStreak > 0 ? "primary" : "text"} tabular>
              {dayLabel(streak.currentStreak)}
            </Text>
            <Text variant="caption" color="textSubtle">
              Consecutive logged
            </Text>
          </View>

          <View style={st.statTile}>
            <Text variant="caption" color="textMuted">
              BEST STREAK
            </Text>
            <Text variant="metric" tabular>
              {dayLabel(streak.longestStreak)}
            </Text>
            <Text variant="caption" color="textSubtle">
              All-time best
            </Text>
          </View>
        </View>

        <View style={st.stripCard}>
          <Text variant="caption" color="textMuted">
            LAST 7 DAYS
          </Text>
          <View style={st.stripRow}>
            {streak.recent7Days.map((day, idx) => {
              const isToday = idx === streak.recent7Days.length - 1;
              return (
                <View key={day.date} style={st.dayCol}>
                  <View style={[st.dot, dotStyleFor(day.status)]}>
                    {day.status === "logged" ? <Icon name="check" size={14} color="onPrimary" /> : null}
                  </View>
                  <Text variant="caption" color={isToday ? "text" : "textMuted"}>
                    {day.weekdayLabel}
                  </Text>
                </View>
              );
            })}
          </View>

          <View style={st.legendRow}>
            <View style={st.legendItem}>
              <View style={[st.legendSwatch, st.dotLogged]} />
              <Text variant="caption" color="textMuted">
                Logged
              </Text>
            </View>
            <View style={st.legendItem}>
              <View style={[st.legendSwatch, st.dotExempt]} />
              <Text variant="caption" color="textMuted">
                Exempt
              </Text>
            </View>
            <View style={st.legendItem}>
              <View style={[st.legendSwatch, st.dotPending]} />
              <Text variant="caption" color="textMuted">
                Due today
              </Text>
            </View>
            <View style={st.legendItem}>
              <View style={[st.legendSwatch, st.dotMissed]} />
              <Text variant="caption" color="textMuted">
                Missed
              </Text>
            </View>
          </View>
        </View>

        <View style={st.explainerBox}>
          <Text variant="smallStrong">Fasting & Partially Logged days are exempt</Text>
          <Text variant="small" color="textMuted">
            Marking a day as Fasting or Partially Logged bridges your streak without breaking it and without inflating
            your logged-day count.
          </Text>
        </View>

        {gap ? (
          <View style={st.recoveryCard}>
            <Text variant="smallStrong" color="warning">
              Recover your streak
            </Text>
            <Text variant="small" color="textBody">
              {gapLabel} is unlogged — log it to restore your {gap.restoredStreakIfLogged}-day streak, or mark it
              Fasting/Partial for {gap.restoredStreakIfExempt} days.
            </Text>
            <Button
              title={`Open ${gapLabel}`}
              icon="timeline"
              size="sm"
              onPress={() => {
                onClose();
                onOpenDate(gap.gapDate);
              }}
            />
          </View>
        ) : streak.todayStatus === "pending" && todayDate ? (
          <Button
            title={
              streak.currentStreak > 0
                ? `Log today to reach ${streak.currentStreak + 1} days`
                : "Log today to start a streak"
            }
            icon="plus"
            onPress={() => {
              onClose();
              onOpenDate(todayDate);
            }}
          />
        ) : null}
      </View>
    </Sheet>
  );
}
