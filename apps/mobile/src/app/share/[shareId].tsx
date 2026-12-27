import { useLocalSearchParams } from "expo-router";
import { SharedMealImportScreen } from "@/features/share/SharedMealImportScreen";

export default function ShareMealRoute() {
  const params = useLocalSearchParams<{ shareId?: string | string[] }>();
  const raw = Array.isArray(params.shareId) ? params.shareId[0] : params.shareId;
  return <SharedMealImportScreen shareId={raw ?? ""} />;
}
