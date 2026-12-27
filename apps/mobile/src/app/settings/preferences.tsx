import { PreferencesSettingsCard } from "@/features/settings/PreferencesSettingsCard";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";

export default function PreferencesSettingsRoute() {
  return (
    <SettingsSubscreen title="Preferences">
      <PreferencesSettingsCard />
    </SettingsSubscreen>
  );
}
