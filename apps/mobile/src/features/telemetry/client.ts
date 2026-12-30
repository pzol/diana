import { useSyncExternalStore } from "react";
import * as Crypto from "expo-crypto";
import { dianaApiFetch } from "@/lib/dianaApiFetch";
import { getPrivacySnapshot, hydratePrivacyPrefs, subscribePrivacyPrefs } from "@/lib/privacyClient";
import {
  getSyncApiUrl,
  resolveAppVersion,
  resolveBuildNumber,
  resolveOsVersion,
  resolveRuntimePlatform,
} from "@/lib/runtimeInfo";
import { registerApiSpanStarter } from "./apiSpanBridge";
import {
  TelemetryEngine,
  type ApiSpanHandle,
  type ErrorLogContext,
  type ScreenNavigationHandle,
  type TelemetryDebugSnapshot,
} from "./core";

export type { ApiSpanHandle, ErrorLogContext, ScreenNavigationHandle, TelemetryDebugSnapshot };

function getRandomBytesSync(length: number): Uint8Array {
  try {
    if (typeof Crypto.getRandomBytes === "function") {
      return Crypto.getRandomBytes(length);
    }
  } catch {
    // Fall through to Web Crypto / Math.random fallback.
  }
  const bytes = new Uint8Array(length);
  const cryptoObj = globalThis.crypto as { getRandomValues?: (arr: Uint8Array) => Uint8Array } | undefined;
  if (typeof cryptoObj?.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

let engineInstance: TelemetryEngine | null = null;
let privacySubscribed = false;

function getEngine(): TelemetryEngine {
  if (!engineInstance) {
    const privacy = getPrivacySnapshot();
    engineInstance = new TelemetryEngine({
      fetchFn: (url, init) => dianaApiFetch(url, init),
      serverUrl: getSyncApiUrl,
      platform: resolveRuntimePlatform(),
      appVersion: resolveAppVersion(),
      build: resolveBuildNumber(),
      osVersion: resolveOsVersion(),
      randomBytes: getRandomBytesSync,
      initialEnabled: privacy.errorReportingEnabled,
      initialReady: !privacy.loading,
    });
  }
  if (!privacySubscribed) {
    privacySubscribed = true;
    subscribePrivacyPrefs(() => {
      const snap = getPrivacySnapshot();
      if (!snap.loading) {
        engineInstance?.setPrivacyReady(snap.errorReportingEnabled);
      }
    });
  }
  return engineInstance;
}

export async function initTelemetry(): Promise<void> {
  registerApiSpanStarter(startApiSpan);
  const engine = getEngine();
  await hydratePrivacyPrefs();
  engine.setPrivacyReady(getPrivacySnapshot().errorReportingEnabled);
}

export function startApiSpan(
  method: string,
  rawPath: string,
  opts?: { screenId?: string; detached?: boolean },
): ApiSpanHandle {
  return getEngine().startApiSpan(method, rawPath, opts);
}

registerApiSpanStarter(startApiSpan);

export function startScreenNavigation(screenId: string): ScreenNavigationHandle {
  return getEngine().startScreenNavigation(screenId);
}

export function recordErrorLog(err: unknown, context?: ErrorLogContext): void {
  getEngine().recordErrorLog(err, context);
}

export function flushTelemetry(options?: { keepalive?: boolean }): Promise<void> {
  return getEngine().flush(options);
}

export function handleTelemetryAppStateChange(nextState: "active" | "background" | "inactive"): void {
  getEngine().onAppStateChange(nextState);
}

export function handleTelemetryWebVisibilityChange(hidden: boolean): void {
  getEngine().onWebVisibilityChange(hidden);
}

export function useTelemetryDebugSnapshot(): TelemetryDebugSnapshot {
  return useSyncExternalStore(
    (listener) => getEngine().subscribe(listener),
    () => getEngine().getDebugSnapshot(),
    () => getEngine().getDebugSnapshot(),
  );
}
