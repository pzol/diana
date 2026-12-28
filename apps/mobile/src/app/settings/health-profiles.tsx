import { HealthProfilesSettingsCard } from "@/features/settings/HealthProfilesSettingsCard";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";

export default function HealthProfilesSettingsRoute() {
  return (
    <SettingsSubscreen title="Health & Allergies">
      <HealthProfilesSettingsCard />
    </SettingsSubscreen>
  );
}
