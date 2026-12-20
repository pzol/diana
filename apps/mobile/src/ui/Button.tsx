import { ActivityIndicator, Pressable, type StyleProp, type ViewStyle } from "react-native";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";
import { themedStyles, useColors } from "./theme";
import { layout, radius, space, type ColorToken } from "./tokens";

export type ButtonVariant = "primary" | "secondary" | "outline" | "danger" | "ghost";

export type ButtonProps = {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: "md" | "sm";
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  fullWidth?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
};

const useSt = themedStyles((c) => ({
  base: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  md: {
    minHeight: layout.button,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  sm: {
    minHeight: 36,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  fullWidth: {
    width: "100%",
  },
  primary: {
    backgroundColor: c.primary,
    borderColor: c.primary,
  },
  secondary: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  outline: {
    backgroundColor: c.surface,
    borderColor: c.borderStrong,
  },
  danger: {
    backgroundColor: c.dangerBg,
    borderColor: c.danger,
  },
  ghost: {
    backgroundColor: "transparent",
    borderColor: "transparent",
  },
  pressed: {
    opacity: 0.82,
  },
  disabled: {
    opacity: 0.45,
  },
}));

function textColorFor(variant: ButtonVariant): ColorToken {
  switch (variant) {
    case "primary":
      return "onPrimary";
    case "secondary":
      return "primaryText";
    case "outline":
    case "ghost":
      return "text";
    case "danger":
      return "danger";
  }
}

export function Button({
  title,
  onPress,
  variant = "primary",
  size = "md",
  icon,
  disabled,
  loading,
  fullWidth,
  accessibilityLabel,
  style,
}: ButtonProps) {
  const st = useSt();
  const c = useColors();
  const fg = textColorFor(variant);
  const isDisabled = Boolean(disabled || loading);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: isDisabled, busy: Boolean(loading) }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        st.base,
        size === "sm" ? st.sm : st.md,
        st[variant],
        fullWidth ? st.fullWidth : null,
        pressed && !isDisabled ? st.pressed : null,
        isDisabled ? st.disabled : null,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={c[fg]} />
      ) : icon ? (
        <Icon name={icon} size={size === "sm" ? 16 : 18} color={fg} />
      ) : null}
      <Text variant={size === "sm" ? "smallStrong" : "label"} color={fg} numberOfLines={1}>
        {title}
      </Text>
    </Pressable>
  );
}

export function IconButton({
  icon,
  label,
  onPress,
  variant = "ghost",
  size = 20,
  color = "text",
  disabled,
  style,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  variant?: "ghost" | "surface" | "primary";
  size?: number;
  color?: ColorToken;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  const bg = variant === "primary" ? c.primary : variant === "surface" ? c.surfaceMuted : "transparent";
  const fg: ColorToken = variant === "primary" ? "onPrimary" : color;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minWidth: layout.touch,
          minHeight: layout.touch,
          borderRadius: radius.pill,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: bg,
          opacity: disabled ? 0.4 : pressed ? 0.78 : 1,
        },
        style,
      ]}
    >
      <Icon name={icon} size={size} color={fg} />
    </Pressable>
  );
}
