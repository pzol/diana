import { ImportExportCsvCard } from "@/features/settings/ImportExportCsvCard";
import { LocalDataCard } from "@/features/settings/LocalDataCard";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";
import { useFoodLog } from "@/store/foodLogStore";

export default function DataSettingsRoute() {
  const { state } = useFoodLog();

  return (
    <SettingsSubscreen title="Import, Export & Data">
      <ImportExportCsvCard entries={state.entries} />
      <LocalDataCard />
    </SettingsSubscreen>
  );
}
