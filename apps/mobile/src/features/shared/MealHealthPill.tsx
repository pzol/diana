import { View } from "react-native";
import type { MealHealthBadgeSummary, MealHealthBadgeTone } from "@diana/contracts";
import { Tappable, Text, fontFamily, radius, space, themedStyles, type ColorToken } from "@/ui";

const useSt = themedStyles((c) => ({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
    borderRadius: radius.pill,
    minHeight: 22,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
  },
  text: {
    fontFamily: fontFamily.bold,
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 0.2,
  },
  danger: {
    backgroundColor: c.dangerBg,
  },
  warning: {
    backgroundColor: c.warningBg,
  },
  success: {
    backgroundColor: c.successBg,
  },
}));

function fgColorForTone(tone: MealHealthBadgeTone): ColorToken {
  switch (tone) {
    case "danger":
      return "danger";
    case "warning":
      return "warning";
    case "success":
      return "success";
  }
}

export type MealHealthPillProps = {
  badge: MealHealthBadgeSummary;
  onPress?: () => void;
};

export function MealHealthPill({ badge, onPress }: MealHealthPillProps) {
  const st = useSt();
  const resolvedA11y = `Meal health status: ${badge.label}${onPress ? ", tap for breakdown" : ""}`;

  const content = (
    <View
      style={[st.pill, st[badge.tone]]}
      accessible={!onPress}
      accessibilityLabel={!onPress ? resolvedA11y : undefined}
    >
      <Text variant="caption" color={fgColorForTone(badge.tone)} style={st.text} numberOfLines={1}>
        {badge.label}
      </Text>
    </View>
  );

  if (!onPress) {
    return content;
  }

  return (
    <Tappable
      label={resolvedA11y}
      hitSlop={8}
      onPress={(e) => {
        e.stopPropagation();
        onPress();
      }}
    >
      {content}
    </Tappable>
  );
}
