import { AppearanceSettingsCard } from "@/features/settings/AppearanceSettingsCard";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";

export default function AppearanceSettingsRoute() {
  return (
    <SettingsSubscreen title="Appearance & Display">
      <AppearanceSettingsCard />
    </SettingsSubscreen>
  );
}
