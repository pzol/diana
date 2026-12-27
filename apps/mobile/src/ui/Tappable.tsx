import type { ReactNode } from "react";
import {
  Pressable,
  type AccessibilityRole,
  type GestureResponderEvent,
  type Insets,
  type StyleProp,
  type ViewStyle,
} from "react-native";

export function Tappable({
  children,
  label,
  role = "button",
  onPress,
  onLongPress,
  disabled,
  selected,
  hitSlop,
  style,
}: {
  children: ReactNode;
  label: string;
  role?: AccessibilityRole;
  onPress?: (event: GestureResponderEvent) => void;
  onLongPress?: (event: GestureResponderEvent) => void;
  disabled?: boolean;
  selected?: boolean;
  hitSlop?: Insets | number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled), selected: Boolean(selected) }}
      disabled={disabled}
      hitSlop={hitSlop}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [style, pressed && !disabled ? { opacity: 0.78 } : null]}
    >
      {children}
    </Pressable>
  );
}
