import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";
import { SyncStatusCard } from "@/features/settings/SyncStatusCard";

export default function SyncSettingsRoute() {
  return (
    <SettingsSubscreen title="Account & Server Sync">
      <SyncStatusCard />
    </SettingsSubscreen>
  );
}
