import { useState } from "react";
import { isDefaultDashboardLayout } from "@diana/contracts";
import { DashboardSettingsCard } from "@/features/settings/DashboardSettingsCard";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Button, Text } from "@/ui";

export default function DashboardSettingsRoute() {
  const { state } = useFoodLog();
  const [isDragging, setIsDragging] = useState(false);
  const isDefault = isDefaultDashboardLayout(state.dashboardLayout);

  return (
    <SettingsSubscreen
      title="Dashboard"
      scrollEnabled={!isDragging}
      right={
        <Button
          title="Reset"
          variant="secondary"
          size="sm"
          disabled={isDefault || isDragging}
          onPress={() => foodLogActions.resetDashboardLayout()}
        />
      }
    >
      <Text variant="small" color="textMuted">
        Show, hide, and reorder cards on your Dashboard. Drag the handle or use arrows to change order.
      </Text>
      <DashboardSettingsCard onDraggingChange={setIsDragging} />
    </SettingsSubscreen>
  );
}
