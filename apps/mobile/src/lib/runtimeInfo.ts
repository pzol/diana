import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import type { AppAnalyticsPlatform } from "@diana/contracts";

const DEFAULT_SYNC_API_URL = "https://mini2.tail5a0500.ts.net:10000";

export function getSyncApiUrl(): string {
  const configured =
    process.env.EXPO_PUBLIC_SYNC_API_URL?.trim() ||
    (Constants.expoConfig?.extra as { syncApiUrl?: string } | undefined)?.syncApiUrl?.trim() ||
    DEFAULT_SYNC_API_URL;
  return configured.replace(/\/+$/, "");
}

export function resolveRuntimePlatform(): AppAnalyticsPlatform {
  if (Platform.OS === "android" || Platform.OS === "ios" || Platform.OS === "web") {
    return Platform.OS;
  }
  return "web";
}

export function resolveAppVersion(): string {
  return Constants.expoConfig?.version ?? "1.0.0";
}

export function resolveBuildNumber(): number {
  const raw = (Constants.expoConfig?.extra as { build?: unknown } | undefined)?.build;
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) return raw;
  const androidCode = Constants.expoConfig?.android?.versionCode;
  if (typeof androidCode === "number" && Number.isInteger(androidCode) && androidCode >= 0) return androidCode;
  const iosBuild = Constants.expoConfig?.ios?.buildNumber;
  if (iosBuild) {
    const parsed = Number.parseInt(iosBuild, 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return 0;
}

export function resolveOsVersion(): string | undefined {
  return typeof Platform.Version === "string" || typeof Platform.Version === "number"
    ? String(Platform.Version)
    : undefined;
}

export function makeUuidV4(): string {
  try {
    if (typeof Crypto.randomUUID === "function") {
      return Crypto.randomUUID();
    }
  } catch {
    // Fall through to Web Crypto / Math.random fallback.
  }
  const cryptoObj = globalThis.crypto as
    { randomUUID?: () => string; getRandomValues?: (arr: Uint8Array) => Uint8Array } | undefined;
  if (typeof cryptoObj?.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof cryptoObj?.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
