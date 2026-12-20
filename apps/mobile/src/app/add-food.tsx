import { useEffect } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { toDateKey } from "@diana/contracts";
import { parseWidgetScanParam } from "@/lib/widgetSnapshot";
import { openAddFoodModal } from "@/store/addFoodModalStore";
import { setSelectedDate } from "@/store/foodLogStore";

export default function AddFoodDeepLinkRoute() {
  const params = useLocalSearchParams<{ scan?: string | string[] }>();
  const openScanner = parseWidgetScanParam(params.scan);

  useEffect(() => {
    const today = toDateKey(new Date());
    setSelectedDate(today);
    openAddFoodModal(today, undefined, { initialOpenScanner: openScanner });
    if (router.canDismiss()) {
      router.dismissTo("/(tabs)/food-log");
    } else {
      router.replace("/(tabs)/food-log");
    }
  }, [openScanner]);

  return null;
}
