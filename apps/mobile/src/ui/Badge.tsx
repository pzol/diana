import { View, type StyleProp, type ViewStyle } from "react-native";
import { Text } from "./Text";
import { themedStyles } from "./theme";
import { radius, space, type ColorToken } from "./tokens";

export type BadgeTone =
  "neutral" | "primary" | "success" | "warning" | "danger" | "protein" | "fat" | "carbs" | "fiber" | "alcohol";

const useSt = themedStyles((c) => ({
  base: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    alignSelf: "flex-start",
  },
  neutral: { backgroundColor: c.surfaceMuted },
  primary: { backgroundColor: c.primarySoft },
  success: { backgroundColor: c.successBg },
  warning: { backgroundColor: c.warningBg },
  danger: { backgroundColor: c.dangerBg },
  protein: { backgroundColor: c.proteinSoft },
  fat: { backgroundColor: c.fatSoft },
  carbs: { backgroundColor: c.carbsSoft },
  fiber: { backgroundColor: c.fiberSoft },
  alcohol: { backgroundColor: c.alcoholSoft },
}));

function fgFor(tone: BadgeTone): ColorToken {
  switch (tone) {
    case "neutral":
      return "textMuted";
    case "primary":
      return "primaryText";
    case "success":
      return "success";
    case "warning":
      return "warning";
    case "danger":
      return "danger";
    case "protein":
      return "protein";
    case "fat":
      return "fat";
    case "carbs":
      return "carbs";
    case "fiber":
      return "fiber";
    case "alcohol":
      return "alcohol";
  }
}

export function Badge({
  label,
  tone = "neutral",
  style,
}: {
  label: string;
  tone?: BadgeTone;
  style?: StyleProp<ViewStyle>;
}) {
  const st = useSt();
  return (
    <View style={[st.base, st[tone], style]}>
      <Text variant="caption" color={fgFor(tone)} tabular>
        {label}
      </Text>
    </View>
  );
}
