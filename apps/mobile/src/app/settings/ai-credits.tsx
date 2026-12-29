import { useState } from "react";
import { AiCreditsSettingsCard } from "@/features/settings/AiCreditsSettingsCard";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";
import { useAuthSession } from "@/lib/auth/authStore";
import { useNetworkState } from "@/lib/networkState";
import { IconButton } from "@/ui";

export default function AiCreditsSettingsRoute() {
  const auth = useAuthSession();
  const { isOnline } = useNetworkState();
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  return (
    <SettingsSubscreen
      title="AI Credits"
      right={
        auth.user && auth.sessionToken ? (
          <IconButton
            icon="refresh"
            label="Refresh AI credits"
            disabled={!isOnline || refreshing}
            onPress={() => setRefreshNonce((n) => n + 1)}
          />
        ) : undefined
      }
    >
      <AiCreditsSettingsCard refreshNonce={refreshNonce} onRefreshingChange={setRefreshing} />
    </SettingsSubscreen>
  );
}
