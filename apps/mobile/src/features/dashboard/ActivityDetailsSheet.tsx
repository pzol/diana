import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import type { ActivityWindowDays, DailyActivityEntry, DateKey } from "@diana/contracts";
import { Badge, Sheet, Tappable, Text, radius, space, themedStyles } from "@/ui";
import { ActivityTodayMetrics } from "./ActivityTodayMetrics";
import {
  buildActivityDailyLog,
  buildActivityWindowAverages,
  computeTodayVsAvgPct,
  formatActiveKcalOrDash,
  formatStepsOrDash,
} from "./activityDetails";
import { formatShortDate, formatWeekdayShortDate } from "./formatters";

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
  },
  todayHero: {
    backgroundColor: c.surfaceElevated,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.primaryTint,
    padding: space.md,
    gap: space.sm,
  },
  section: {
    gap: space.xs,
  },
  averagesRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  avgTile: {
    flex: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: 2,
  },
  avgTileSelected: {
    backgroundColor: c.surfaceElevated,
    borderColor: c.primary,
  },
  logCard: {
    backgroundColor: c.surfaceElevated,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    overflow: "hidden",
  },
  logEmpty: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  logRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  logRowBorder: {
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  logDateCol: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  logValuesRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  logStepsCol: {
    minWidth: 54,
  },
  logKcalCol: {
    minWidth: 68,
  },
}));

export function ActivityDetailsSheet({
  visible,
  onClose,
  entries,
  todayKey,
  initialWindowDays,
  sourceLabel,
  activityLevelLabel,
}: {
  visible: boolean;
  onClose: () => void;
  entries: readonly DailyActivityEntry[];
  todayKey: DateKey;
  initialWindowDays: ActivityWindowDays;
  sourceLabel: string;
  activityLevelLabel: string | null;
}) {
  const st = useSt();
  const [selectedWindow, setSelectedWindow] = useState<ActivityWindowDays>(initialWindowDays);
  const [wasVisible, setWasVisible] = useState(visible);

  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setSelectedWindow(initialWindowDays);
    }
  }

  const windowAverages = useMemo(
    () => (visible ? buildActivityWindowAverages(entries, todayKey) : []),
    [visible, entries, todayKey],
  );

  const activeWindowAverage = windowAverages.find((item) => item.summary.windowDays === selectedWindow) ?? null;

  const dailyLog = useMemo(
    () => (activeWindowAverage ? buildActivityDailyLog(activeWindowAverage.summary) : []),
    [activeWindowAverage],
  );

  if (!visible || !activeWindowAverage) {
    return null;
  }

  const activeSummary = activeWindowAverage.summary;
  const stepsDeltaPct = computeTodayVsAvgPct(activeSummary.todaySteps, activeSummary.avgSteps);
  const subtitle = activityLevelLabel ? `${sourceLabel} · ${activityLevelLabel} activity` : sourceLabel;
  const hasPastDays = dailyLog.some((row) => !row.isToday);

  return (
    <Sheet visible={visible} onClose={onClose} title="Activity" subtitle={subtitle} variant="bottom">
      <ScrollView contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        <View style={st.todayHero}>
          <ActivityTodayMetrics
            title={`Today · ${formatWeekdayShortDate(todayKey)}`}
            trailingLabel="In progress"
            trailingColor="textSubtle"
            steps={activeSummary.todaySteps}
            activeKcal={activeSummary.todayActiveKcal}
            stepsCaption={stepsDeltaPct ? `Steps (${stepsDeltaPct} vs ${selectedWindow}d)` : "Steps"}
          />
        </View>

        <View style={st.section}>
          <Text variant="caption" color="textMuted">
            AVERAGES (COMPLETE DAYS)
          </Text>
          <View style={st.averagesRow}>
            {windowAverages.map((item) => {
              const days = item.summary.windowDays;
              const isSelected = days === selectedWindow;
              const avgStepsText = formatStepsOrDash(item.summary.avgSteps);
              const avgKcalText = formatActiveKcalOrDash(item.summary.avgActiveKcal);
              const daysLabel = `${item.completeDaysCount} ${item.completeDaysCount === 1 ? "day" : "days"}`;

              return (
                <Tappable
                  key={days}
                  label={`${days}-day average: ${avgStepsText} steps, ${avgKcalText}, ${daysLabel}`}
                  selected={isSelected}
                  onPress={() => setSelectedWindow(days)}
                  style={[st.avgTile, isSelected ? st.avgTileSelected : null]}
                >
                  <Text variant="caption" color={isSelected ? "primaryText" : "textMuted"} tabular>
                    {days}D avg
                  </Text>
                  <Text variant="bodyStrong" color="primary" tabular numberOfLines={1} adjustsFontSizeToFit>
                    {avgStepsText}
                  </Text>
                  <Text variant="caption" color="fat" tabular numberOfLines={1} adjustsFontSizeToFit>
                    {avgKcalText}
                  </Text>
                  <Text variant="caption" color="textMuted" tabular>
                    {daysLabel}
                  </Text>
                </Tappable>
              );
            })}
          </View>
        </View>

        <View style={st.section}>
          <Text variant="caption" color="textMuted">
            DAILY LOG ({selectedWindow}D)
          </Text>
          <View style={st.logCard}>
            {dailyLog.map((row, idx) => {
              const dateLabel = formatShortDate(row.date);
              const stepsAccessibility =
                row.steps !== null ? `${formatStepsOrDash(row.steps)} steps` : "no steps recorded";
              const kcalAccessibility =
                row.activeKcal !== null
                  ? `${formatStepsOrDash(row.activeKcal)} active kilocalories`
                  : "no active burn recorded";
              const rowLabel = `${row.isToday ? `Today, ${dateLabel}` : dateLabel}: ${stepsAccessibility}, ${kcalAccessibility}`;

              return (
                <View
                  key={row.date}
                  accessible
                  accessibilityLabel={rowLabel}
                  style={[st.logRow, idx > 0 ? st.logRowBorder : null]}
                >
                  <View style={st.logDateCol}>
                    <Text variant="smallStrong" color={row.isToday ? "text" : "textBody"} numberOfLines={1}>
                      {dateLabel}
                    </Text>
                    {row.isToday ? <Badge label="Today" tone="primary" /> : null}
                  </View>

                  <View style={st.logValuesRow}>
                    <Text variant="smallStrong" color="primary" align="right" tabular style={st.logStepsCol}>
                      {formatStepsOrDash(row.steps)}
                    </Text>
                    <Text variant="small" color="fat" align="right" tabular style={st.logKcalCol}>
                      {formatActiveKcalOrDash(row.activeKcal)}
                    </Text>
                  </View>
                </View>
              );
            })}

            {!hasPastDays ? (
              <View style={st.logEmpty}>
                <Text variant="small" color="textMuted">
                  No earlier activity recorded in the last {selectedWindow} days.
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </ScrollView>
    </Sheet>
  );
}
