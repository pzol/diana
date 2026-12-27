import { FoodDatabaseSettingsCard } from "@/features/settings/FoodDatabaseSettingsCard";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";

export default function FoodDatabaseSettingsRoute() {
  return (
    <SettingsSubscreen title="Polish Food Database">
      <FoodDatabaseSettingsCard />
    </SettingsSubscreen>
  );
}
