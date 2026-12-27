import { PrivacyDiagnosticsCard } from "@/features/settings/PrivacyDiagnosticsCard";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";

export default function PrivacySettingsRoute() {
  return (
    <SettingsSubscreen title="Privacy & Diagnostics">
      <PrivacyDiagnosticsCard />
    </SettingsSubscreen>
  );
}
