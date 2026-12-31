import { HealthConnectCard } from "@/features/settings/HealthConnectCard";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";
import { useFoodLog } from "@/store/foodLogStore";

export default function WeightSettingsRoute() {
  const { state } = useFoodLog();

  return (
    <SettingsSubscreen title="Weight & Health Connect">
      <HealthConnectCard
        weightEntries={state.weightEntries}
        bodyFatEntries={state.bodyFatEntries}
        healthConnectEnabled={state.healthConnectEnabled}
        lastSyncedAt={state.healthConnectLastSyncedAt}
        hasGoalPlan={Boolean(state.goalPlan)}
      />
    </SettingsSubscreen>
  );
}
