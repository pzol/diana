import { RemindersSettingsCard } from "@/features/settings/RemindersSettingsCard";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";

export default function RemindersSettingsRoute() {
  return (
    <SettingsSubscreen title="Reminders & Notifications">
      <RemindersSettingsCard />
    </SettingsSubscreen>
  );
}
