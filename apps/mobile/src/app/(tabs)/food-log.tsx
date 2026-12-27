import { useEffect } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { TimelineScreen } from "@/features/timeline/TimelineScreen";
import { parseWidgetDateParam } from "@/lib/widgetSnapshot";
import { setFoodLogDateFromDeepLink } from "@/store/foodLogStore";

export default function FoodLogRoute() {
  const params = useLocalSearchParams<{ date?: string | string[] }>();
  const deepLinkDate = parseWidgetDateParam(params.date);

  useEffect(() => {
    if (!deepLinkDate) return;
    setFoodLogDateFromDeepLink(deepLinkDate);
    router.setParams({ date: undefined });
  }, [deepLinkDate]);

  return <TimelineScreen />;
}
