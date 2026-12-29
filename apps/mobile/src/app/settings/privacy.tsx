import { PrivacyDiagnosticsCard } from "@/features/settings/PrivacyDiagnosticsCard";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";
import { SystemPermissionsCard } from "@/features/settings/SystemPermissionsCard";

export default function PrivacySettingsRoute() {
  return (
    <SettingsSubscreen title="Privacy & Diagnostics">
      <SystemPermissionsCard />
      <PrivacyDiagnosticsCard />
    </SettingsSubscreen>
  );
}
