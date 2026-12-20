import type { ReactNode } from "react";
import { Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { themedStyles } from "./theme";
import { layout } from "./tokens";

const useSt = themedStyles((c) => ({
  root: {
    flex: 1,
    width: "100%",
    overflow: "hidden",
    backgroundColor: c.page,
  },
  inner: {
    flex: 1,
    width: "100%",
    overflow: "hidden",
    ...(Platform.OS === "web" ? { maxWidth: layout.maxContent } : {}),
    alignSelf: "center",
  },
}));

export function Screen({
  children,
  topInset = true,
  style,
}: {
  children: ReactNode;
  topInset?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const st = useSt();
  const insets = useSafeAreaInsets();
  return (
    <View style={[st.root, topInset ? { paddingTop: insets.top } : null]}>
      <View style={[st.inner, style]}>{children}</View>
    </View>
  );
}
