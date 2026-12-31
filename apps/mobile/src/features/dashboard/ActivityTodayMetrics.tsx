import { View } from "react-native";
import { Text, radius, space, themedStyles, type ColorToken } from "@/ui";
import { formatActiveKcalOrDash, formatStepsOrDash } from "./activityDetails";

const useSt = themedStyles((c) => ({
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  titleRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: c.primary,
  },
  metricsRow: {
    flexDirection: "row",
    alignItems: "stretch",
  },
  metricColLeft: {
    flex: 1,
    paddingRight: space.sm,
    gap: 2,
  },
  metricColRight: {
    flex: 1,
    paddingLeft: space.md,
    gap: 2,
  },
  verticalDivider: {
    width: 1,
    backgroundColor: c.border,
  },
}));

export function ActivityTodayMetrics({
  title,
  trailingLabel,
  trailingColor,
  steps,
  activeKcal,
  stepsCaption = "Steps",
}: {
  title: string;
  trailingLabel: string;
  trailingColor: ColorToken;
  steps: number | null;
  activeKcal: number | null;
  stepsCaption?: string;
}) {
  const st = useSt();

  return (
    <>
      <View style={st.topRow}>
        <View style={st.titleRow}>
          <View style={st.liveDot} />
          <Text variant="smallStrong" color="text" numberOfLines={1}>
            {title}
          </Text>
        </View>
        <Text variant="caption" color={trailingColor}>
          {trailingLabel}
        </Text>
      </View>

      <View style={st.metricsRow}>
        <View style={st.metricColLeft}>
          <Text variant="metric" color="primary" tabular numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {formatStepsOrDash(steps)}
          </Text>
          <Text variant="caption" color="textMuted" tabular numberOfLines={1}>
            {stepsCaption}
          </Text>
        </View>

        <View style={st.verticalDivider} />

        <View style={st.metricColRight}>
          <Text variant="metric" color="fat" tabular numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {formatActiveKcalOrDash(activeKcal)}
          </Text>
          <Text variant="caption" color="textMuted" numberOfLines={1}>
            Active Burn
          </Text>
        </View>
      </View>
    </>
  );
}
