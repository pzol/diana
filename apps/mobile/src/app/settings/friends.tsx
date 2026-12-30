import { useCallback, useState } from "react";
import { RefreshControl } from "react-native";
import { FriendsSettingsScreen } from "@/features/settings/FriendsSettingsScreen";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";
import { useAuthSession } from "@/lib/auth/authStore";
import { useNetworkState } from "@/lib/networkState";
import { friendsActions, useFriendsStore } from "@/store/friendsStore";
import { IconButton, useColors } from "@/ui";

export default function FriendsSettingsRoute() {
  const auth = useAuthSession();
  const { isOnline } = useNetworkState();
  const { loading } = useFriendsStore();
  const c = useColors();
  const isSignedIn = Boolean(auth.sessionToken?.trim());
  const [pullRefreshing, setPullRefreshing] = useState(false);

  const handleRefresh = useCallback(() => {
    if (!isSignedIn) return;
    setPullRefreshing(true);
    void friendsActions.refreshFriends().finally(() => {
      setPullRefreshing(false);
    });
  }, [isSignedIn]);

  return (
    <SettingsSubscreen
      title="Friends"
      right={
        isSignedIn ? (
          <IconButton
            icon="refresh"
            label="Refresh friends"
            disabled={!isOnline || loading || pullRefreshing}
            onPress={handleRefresh}
          />
        ) : undefined
      }
      refreshControl={
        isSignedIn ? (
          <RefreshControl
            refreshing={pullRefreshing}
            onRefresh={handleRefresh}
            tintColor={c.primary}
            colors={[c.primary]}
          />
        ) : undefined
      }
    >
      <FriendsSettingsScreen />
    </SettingsSubscreen>
  );
}
