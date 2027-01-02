import { MedalRevealSheet } from "./MedalRevealSheet";
import { MedalToastBanner } from "./MedalToastBanner";
import { TrophyCaseSheet } from "./TrophyCaseSheet";

export function MealMedalsHost() {
  return (
    <>
      <MedalToastBanner />
      <MedalRevealSheet />
      <TrophyCaseSheet />
    </>
  );
}
