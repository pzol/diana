import type { ReactNode } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import { themedStyles } from "./theme";
import { radius, space } from "./tokens";

export type CardTone = "default" | "muted" | "brand";

const useSt = themedStyles((c) => ({
  base: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: space.lg,
  },
  default: {
    backgroundColor: c.surface,
    borderColor: c.border,
  },
  muted: {
    backgroundColor: c.surfaceMuted,
    borderColor: c.border,
  },
  brand: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  pressed: {
    opacity: 0.88,
  },
}));

export function Card({
  children,
  tone = "default",
  onPress,
  onLongPress,
  accessibilityLabel,
  style,
}: {
  children: ReactNode;
  tone?: CardTone;
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const st = useSt();
  if (onPress || onLongPress) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        onLongPress={onLongPress}
        style={({ pressed }) => [st.base, st[tone], pressed ? st.pressed : null, style]}
      >
        {children}
      </Pressable>
    );
  }
  return <View style={[st.base, st[tone], style]}>{children}</View>;
}
