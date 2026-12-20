import { readFileSync } from "node:fs";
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

export default ({ config }: ConfigContext): ExpoConfig => {
  const build = buildNumber();
  const apiUrl =
    process.env.EXPO_PUBLIC_API_URL?.trim() || (config.extra?.apiUrl as string | undefined) || "http://localhost:8000";
  const baseUrl = process.env.EXPO_PUBLIC_BASE_URL?.trim();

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
    },
    experiments: {
      ...config.experiments,
      ...(baseUrl ? { baseUrl } : {}),
    },
    extra: {
      ...config.extra,
      apiUrl,
      build,
    },
  };
};
