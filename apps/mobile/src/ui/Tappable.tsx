import type { ReactNode } from "react";
import { Pressable, type AccessibilityRole, type StyleProp, type ViewStyle } from "react-native";

export function Tappable({
  children,
  label,
  role = "button",
  onPress,
  onLongPress,
  disabled,
  selected,
  style,
}: {
  children: ReactNode;
  label: string;
  role?: AccessibilityRole;
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled), selected: Boolean(selected) }}
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [style, pressed && !disabled ? { opacity: 0.78 } : null]}
    >
      {children}
    </Pressable>
  );
}
