import { Text as RNText, type StyleProp, type TextProps as RNTextProps, type TextStyle } from "react-native";
import { useColors } from "./theme";
import { fontScaleCap, typography, type ColorToken, type TextVariant } from "./tokens";

export type TextProps = Omit<RNTextProps, "style"> & {
  variant?: TextVariant;
  color?: ColorToken;
  align?: TextStyle["textAlign"];
  tabular?: boolean;
  style?: StyleProp<TextStyle>;
};

export function Text({
  variant = "body",
  color = "text",
  align,
  tabular,
  maxFontSizeMultiplier = fontScaleCap.body,
  style,
  ...rest
}: TextProps) {
  const palette = useColors();
  const resolvedColor = color === "primary" ? palette.primaryText : palette[color];
  return (
    <RNText
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      style={[
        typography[variant],
        { color: resolvedColor, textAlign: align },
        tabular ? { fontVariant: ["tabular-nums"] } : null,
        style,
      ]}
      {...rest}
    />
  );
}

export function Heading({ level = 2, ...props }: Omit<TextProps, "variant"> & { level?: 1 | 2 | 3 | "display" }) {
  const variant: TextVariant = level === "display" ? "display" : (`h${level}` as TextVariant);
  return <Text accessibilityRole="header" variant={variant} maxFontSizeMultiplier={fontScaleCap.heading} {...props} />;
}
