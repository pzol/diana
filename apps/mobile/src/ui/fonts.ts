import { useFonts } from "expo-font";
import { Poppins_400Regular } from "@expo-google-fonts/poppins/400Regular";
import { Poppins_500Medium } from "@expo-google-fonts/poppins/500Medium";
import { Poppins_600SemiBold } from "@expo-google-fonts/poppins/600SemiBold";
import { Poppins_700Bold } from "@expo-google-fonts/poppins/700Bold";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { fontFamily } from "./tokens";

export function useAppFonts(): boolean {
  const [loaded, error] = useFonts({
    [fontFamily.regular]: Poppins_400Regular,
    [fontFamily.medium]: Poppins_500Medium,
    [fontFamily.semibold]: Poppins_600SemiBold,
    [fontFamily.bold]: Poppins_700Bold,
    ...MaterialCommunityIcons.font,
  });
  return loaded || !!error;
}
