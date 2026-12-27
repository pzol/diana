import Constants from "expo-constants";
import { Platform } from "react-native";

export function resolveApiBaseUrl(): string {
  const configured =
    process.env.EXPO_PUBLIC_API_URL?.trim() ||
    (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl?.trim() ||
    "https://mini2.tail5a0500.ts.net:10000";

  if (Platform.OS === "android" && configured.includes("localhost")) {
    return configured.replace("localhost", "10.0.2.2").replace(/\/+$/, "");
  }
  return configured.replace(/\/+$/, "");
}

export function shouldSkipLocalBff(apiBase: string): boolean {
  if (Platform.OS !== "web") return false;
  const loc = (globalThis as { location?: { protocol?: string } }).location;
  // Static HTTPS hosts (e.g. GitHub Pages) cannot call http://localhost BFF due to mixed-content blocking.
  return loc?.protocol === "https:" && /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(apiBase);
}
