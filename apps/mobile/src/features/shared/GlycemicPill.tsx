import { View, type StyleProp, type ViewStyle } from "react-native";
import type { GlycemicBand } from "@diana/contracts";
import { Tappable, Text, fontFamily, radius, space, themedStyles, type ColorToken } from "@/ui";
import { formatGlycemicBandLabel, formatGlycemicLoad } from "./glycemicHelpers";

const useSt = themedStyles((c) => ({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
    borderRadius: radius.pill,
  },
  sm: {
    minHeight: 22,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
  },
  md: {
    minHeight: 28,
    paddingHorizontal: space.md,
    paddingVertical: 4,
  },
  smText: {
    fontFamily: fontFamily.bold,
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 0.2,
  },
  mdText: {
    fontFamily: fontFamily.bold,
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: 0.2,
  },
  low: {
    backgroundColor: c.successBg,
  },
  medium: {
    backgroundColor: c.warningBg,
  },
  high: {
    backgroundColor: c.dangerBg,
  },
}));

function fgColorForBand(band: GlycemicBand): ColorToken {
  switch (band) {
    case "low":
      return "success";
    case "medium":
      return "warning";
    case "high":
      return "danger";
  }
}

export type GlycemicPillProps = {
  kind: "gi" | "gl";
  value: number;
  band: GlycemicBand;
  isEstimated?: boolean;
  showBandLabel?: boolean;
  size?: "sm" | "md";
  onPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
};

export function GlycemicPill({
  kind,
  value,
  band,
  isEstimated = false,
  showBandLabel = false,
  size = "sm",
  onPress,
  accessibilityLabel,
  style,
}: GlycemicPillProps) {
  const st = useSt();
  const isMd = size === "md";
  const prefix = isEstimated ? "~" : "";
  const metric = kind === "gi" ? "GI" : "GL";
  const formattedValue = kind === "gi" ? String(Math.round(value)) : formatGlycemicLoad(value);
  const bandText = formatGlycemicBandLabel(band);
  const labelText = `${prefix}${metric} ${formattedValue}${showBandLabel ? ` · ${bandText}` : ""}`;

  const resolvedA11y =
    accessibilityLabel ??
    `${kind === "gi" ? "Glycemic Index" : "Glycemic Load"} ${formattedValue}, ${bandText}${isEstimated ? " (estimated)" : ""}${onPress ? ", tap for breakdown" : ""}`;

  const content = (
    <View
      style={[st.pill, isMd ? st.md : st.sm, st[band], !onPress ? style : null]}
      accessible={!onPress}
      accessibilityLabel={!onPress ? resolvedA11y : undefined}
    >
      <Text
        variant={isMd ? "smallStrong" : "caption"}
        color={fgColorForBand(band)}
        style={isMd ? st.mdText : st.smText}
        tabular
      >
        {labelText}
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
      style={style}
    >
      {content}
    </Tappable>
  );
}
