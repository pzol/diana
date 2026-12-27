import { View, type StyleProp, type ViewStyle } from "react-native";
import type { NutriScoreGrade } from "@diana/contracts";
import { Tappable, Text, fontFamily, radius, themedStyles } from "@/ui";

const GRADE_COLORS: Record<NutriScoreGrade, { bg: string; fg: string }> = {
  A: { bg: "#038141", fg: "#FFFFFF" },
  B: { bg: "#85BB2F", fg: "#0F2900" },
  C: { bg: "#FECB02", fg: "#2B2100" },
  D: { bg: "#EE8100", fg: "#FFFFFF" },
  E: { bg: "#E63E11", fg: "#FFFFFF" },
};

const useSt = themedStyles(() => ({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
  },
  sm: {
    minWidth: 24,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 6,
  },
  md: {
    minWidth: 44,
    height: 44,
    paddingHorizontal: 10,
    borderRadius: radius.md,
  },
  smText: {
    fontFamily: fontFamily.bold,
    fontSize: 12,
    lineHeight: 15,
    letterSpacing: 0.2,
  },
  mdText: {
    fontFamily: fontFamily.bold,
    fontSize: 22,
    lineHeight: 26,
    letterSpacing: 0.3,
  },
  estimatedMarkSm: {
    fontFamily: fontFamily.semibold,
    fontSize: 11,
    lineHeight: 14,
    opacity: 0.85,
  },
  estimatedMarkMd: {
    fontFamily: fontFamily.semibold,
    fontSize: 16,
    lineHeight: 20,
    opacity: 0.85,
  },
}));

export type NutriScoreBadgeProps = {
  grade: NutriScoreGrade;
  isEstimated?: boolean;
  size?: "sm" | "md";
  onPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
};

export function NutriScoreBadge({
  grade,
  isEstimated = false,
  size = "sm",
  onPress,
  accessibilityLabel,
  style,
}: NutriScoreBadgeProps) {
  const st = useSt();
  const palette = GRADE_COLORS[grade];
  const isMd = size === "md";

  const resolvedLabel =
    accessibilityLabel ??
    `Meal Nutri-Score ${grade}${isEstimated ? " (estimated)" : ""}${onPress ? ", tap for breakdown" : ""}`;

  const content = (
    <View
      style={[st.badge, isMd ? st.md : st.sm, { backgroundColor: palette.bg }, !onPress ? style : null]}
      accessible={!onPress}
      accessibilityLabel={!onPress ? resolvedLabel : undefined}
    >
      <Text variant={isMd ? "h2" : "caption"} style={[isMd ? st.mdText : st.smText, { color: palette.fg }]} tabular>
        {grade}
      </Text>
      {isEstimated ? (
        <Text
          variant={isMd ? "h3" : "caption"}
          style={[isMd ? st.estimatedMarkMd : st.estimatedMarkSm, { color: palette.fg }]}
        >
          ~
        </Text>
      ) : null}
    </View>
  );

  if (!onPress) {
    return content;
  }

  return (
    <Tappable
      label={resolvedLabel}
      hitSlop={8}
      onPress={(e) => {
        e.stopPropagation();
        onPress();
      }}
      style={style}
    >
      {content}
    </Tappable>
  );
}
