import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNetworkState } from "@/lib/networkState";
import { Icon } from "./Icon";
import { Text } from "./Text";
import { themedStyles } from "./theme";
import { space } from "./tokens";

const useSt = themedStyles((c) => ({
  offlineBand: {
    width: "100%",
    backgroundColor: c.danger,
  },
  onlineBand: {
    width: "100%",
    backgroundColor: c.success,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs + 2,
    paddingVertical: space.xs + 2,
    paddingHorizontal: space.md,
  },
}));

export function ConnectivityBanner() {
  const st = useSt();
  const insets = useSafeAreaInsets();
  const { bannerPhase } = useNetworkState();

  if (bannerPhase === "hidden") {
    return null;
  }

  const isOffline = bannerPhase === "offline";
  const label = isOffline ? "No internet connection" : "Back online";

  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      style={[isOffline ? st.offlineBand : st.onlineBand, { paddingTop: insets.top }]}
    >
      <View style={st.row}>
        <Icon name={isOffline ? "wifiOff" : "check"} size={14} color="onPrimary" />
        <Text variant="smallStrong" color="onPrimary" numberOfLines={1}>
          {label}
        </Text>
      </View>
    </View>
  );
}
