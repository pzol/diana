import { useLocalSearchParams } from "expo-router";
import { GuidedOnboardingScreen } from "@/features/onboarding/GuidedOnboardingScreen";

export default function OnboardingRoute() {
  const params = useLocalSearchParams<{ replay?: string }>();
  return <GuidedOnboardingScreen mode={params.replay === "1" ? "replay" : "first-run"} />;
}
