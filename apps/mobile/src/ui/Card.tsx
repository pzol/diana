import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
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
}));

export function Card({
  children,
  tone = "default",
  style,
}: {
  children: ReactNode;
  tone?: CardTone;
  style?: StyleProp<ViewStyle>;
}) {
  const st = useSt();
  return <View style={[st.base, st[tone], style]}>{children}</View>;
}
