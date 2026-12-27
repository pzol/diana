import type { LoggingStreakSummary } from "@diana/contracts";
import { Icon, Tappable, Text, themedStyles, radius, space } from "@/ui";

const useSt = themedStyles((c) => ({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  pillActive: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  pillPending: {
    backgroundColor: c.warningBg,
    borderColor: c.warning,
  },
  pillExempt: {
    backgroundColor: c.primarySoft,
    borderColor: c.border,
  },
  pillIdle: {
    backgroundColor: c.surfaceMuted,
    borderColor: c.border,
  },
}));

export function LoggingStreakPill({ streak, onPress }: { streak: LoggingStreakSummary; onPress: () => void }) {
  const st = useSt();

  const isActive = streak.todayLogged;
  const isExempt = streak.todayStatus === "exempt" && streak.currentStreak > 0;
  const isPendingWithStreak = streak.todayStatus === "pending" && streak.currentStreak > 0;

  const pillStyle = isActive
    ? st.pillActive
    : isPendingWithStreak
      ? st.pillPending
      : isExempt
        ? st.pillExempt
        : st.pillIdle;

  const tone = isActive ? "primary" : isPendingWithStreak ? "warning" : isExempt ? "primary" : "textMuted";
  const statusPhrase = isActive ? "logged today" : streak.todayStatus === "exempt" ? "exempt today" : "pending today";

  const daysText = streak.currentStreak === 1 ? "1 day" : `${streak.currentStreak} days`;

  return (
    <Tappable
      label={`Logging streak: ${daysText}, ${statusPhrase}. Tap for details.`}
      onPress={onPress}
      style={[st.pill, pillStyle]}
    >
      <Icon name="fire" size={15} color={tone} />
      <Text variant="smallStrong" color={tone} tabular>
        {streak.currentStreak}d
      </Text>
    </Tappable>
  );
}
