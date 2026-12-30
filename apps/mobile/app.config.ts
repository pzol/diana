import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";

function buildNumber(): number {
  try {
    const raw = JSON.parse(readFileSync(join(__dirname, "../../build.json"), "utf8")) as { number?: unknown };
    const n = Number(raw.number);
    return Number.isInteger(n) && n > 0 ? n : 1;
  } catch {
    return 1;
  }
}

function readLatestWhatsNew(fallbackBuild: number): { build: number; items: string[] } | null {
  try {
    const md = readFileSync(join(__dirname, "../../CHANGELOG.md"), "utf8");
    const lines = md.split(/\r?\n/);
    let build: number | null = null;
    const items: string[] = [];
    for (const line of lines) {
      const headingMatch = /^##\s+Build\s+(\d+)\b/i.exec(line.trim());
      if (headingMatch) {
        if (build !== null) break;
        const parsed = Number(headingMatch[1]);
        build = Number.isInteger(parsed) && parsed > 0 ? parsed : fallbackBuild;
        continue;
      }
      if (build !== null) {
        const bulletMatch = /^\s*[-*]\s+(.+)$/.exec(line);
        if (bulletMatch?.[1]) {
          const cleaned = bulletMatch[1]
            .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
            .replace(/\*\*([^*]+)\*\*/g, "$1")
            .replace(/`([^`]+)`/g, "$1")
            .replace(/\s+/g, " ")
            .trim();
          if (cleaned.length > 0 && items.length < 8) {
            items.push(cleaned);
          }
        }
      }
    }
    if (build === null || build !== fallbackBuild || items.length === 0) return null;
    return { build, items };
  } catch {
    return null;
  }
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const build = buildNumber();
  const whatsNew = readLatestWhatsNew(build);
  const apiUrl =
    process.env.EXPO_PUBLIC_API_URL?.trim() ||
    (config.extra?.apiUrl as string | undefined) ||
    "https://mini2.tail5a0500.ts.net:10000";
  const syncApiUrl =
    process.env.EXPO_PUBLIC_SYNC_API_URL?.trim() ||
    (config.extra?.syncApiUrl as string | undefined) ||
    "https://mini2.tail5a0500.ts.net:10000";
  const googleWebClientId =
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ||
    (config.extra?.googleWebClientId as string | undefined) ||
    "701219312723-ojrki8fcqvgils0mmfq20fg3e75gh9e8.apps.googleusercontent.com";
  const googleAndroidClientId =
    process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID?.trim() ||
    (config.extra?.googleAndroidClientId as string | undefined) ||
    "701219312723-nr5s74t83f8b9n3k8phkujdm74e0scl0.apps.googleusercontent.com";
  const googleIosClientId =
    process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() ||
    (config.extra?.googleIosClientId as string | undefined) ||
    "701219312723-i1j3id2l91fpaq1q667ooogs35prka9v.apps.googleusercontent.com";
  const baseUrl = process.env.EXPO_PUBLIC_BASE_URL?.trim();
  const hasGoogleServices = existsSync(join(__dirname, "google-services.json"));

  return {
    ...config,
    name: config.name ?? "Diana",
    slug: config.slug ?? "diana",
    ios: {
      ...config.ios,
      buildNumber: String(build),
    },
    android: {
      ...config.android,
      versionCode: build,
      ...(hasGoogleServices ? { googleServicesFile: "./google-services.json" } : {}),
    },
    experiments: {
      ...config.experiments,
      ...(baseUrl ? { baseUrl } : {}),
    },
    extra: {
      ...config.extra,
      apiUrl,
      syncApiUrl,
      googleWebClientId,
      googleAndroidClientId,
      googleIosClientId,
      ...(whatsNew ? { whatsNew } : {}),
      build,
    },
  };
};
