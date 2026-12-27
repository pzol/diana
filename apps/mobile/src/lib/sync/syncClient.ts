import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import type { SyncPlatform, SyncServerRecord } from "@diana/contracts";
import type { FoodLogState } from "../../store/foodLogEngine";
import { diffFoodLogState, hasSyncableUserData, snapshotAllSyncRecords } from "./syncDiff";
import { SyncEngine, type SyncClientStatus } from "./syncEngine";

export type { SyncClientStatus };

const DEFAULT_SYNC_API_URL = "https://mini2.tail5a0500.ts.net:10000";

function resolveSyncApiUrl(): string {
  const configured =
    process.env.EXPO_PUBLIC_SYNC_API_URL?.trim() ||
    (Constants.expoConfig?.extra as { syncApiUrl?: string } | undefined)?.syncApiUrl?.trim() ||
    DEFAULT_SYNC_API_URL;
  return configured.replace(/\/+$/, "");
}

function resolveSyncToken(): string | undefined {
  const configured =
    process.env.EXPO_PUBLIC_SYNC_TOKEN?.trim() ||
    (Constants.expoConfig?.extra as { syncToken?: string } | undefined)?.syncToken?.trim();
  return configured || undefined;
}

function resolveSyncPlatform(): SyncPlatform {
  if (Platform.OS === "android" || Platform.OS === "ios" || Platform.OS === "web") {
    return Platform.OS;
  }
  return "web";
}

function resolveBuildNumber(): number | undefined {
  const raw = (Constants.expoConfig?.extra as { build?: unknown } | undefined)?.build;
  return typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? raw : undefined;
}

function makeUuidV4(): string {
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

let engineInstance: SyncEngine | null = null;

function getEngine(): SyncEngine {
  if (!engineInstance) {
    engineInstance = new SyncEngine({
      storage: AsyncStorage,
      fetchFn: (url, init) => fetch(url, init),
      serverUrl: resolveSyncApiUrl,
      syncToken: resolveSyncToken,
      platform: resolveSyncPlatform(),
      appVersion: Constants.expoConfig?.version,
      build: resolveBuildNumber(),
      randomUUID: makeUuidV4,
    });
  }
  return engineInstance;
}

export function initMobileSync(): Promise<void> {
  return getEngine().init();
}

export function getSyncApiUrl(): string {
  return resolveSyncApiUrl();
}

export function getSyncOwnerId(): string {
  return getEngine().getOwnerId();
}

export function getSyncDeviceId(): string {
  return getEngine().getDeviceId();
}

export function getSyncPlatform(): SyncPlatform {
  return resolveSyncPlatform();
}

export function applyAuthSessionToSync(ownerId: string, sessionToken: string): Promise<{ switchedOwner: boolean }> {
  return getEngine().adoptAuthenticatedOwner(ownerId, sessionToken);
}

export function clearAuthSessionFromSync(): void {
  getEngine().clearAuthToken();
}

export function resetSyncForAccountDeletion(): Promise<void> {
  return getEngine().resetForAccountDeletion();
}

export function enqueueStateDiff(prev: FoodLogState, next: FoodLogState): void {
  const engine = getEngine();
  const records = diffFoodLogState(prev, next, engine.getOwnerId(), new Date().toISOString(), makeUuidV4);
  if (records.length > 0) {
    engine.enqueue(records);
  }
}

export function enqueueFullBackfill(state: FoodLogState): void {
  const engine = getEngine();
  const records = snapshotAllSyncRecords(state, engine.getOwnerId(), new Date().toISOString(), makeUuidV4);
  if (records.length > 0) {
    engine.enqueue(records);
  }
}

export function maybeInitialBackfill(getState: () => FoodLogState): Promise<void> {
  return getEngine().maybeInitialBackfill(
    () => hasSyncableUserData(getState()),
    (ownerId, nowIso, makeMutationId) => snapshotAllSyncRecords(getState(), ownerId, nowIso, makeMutationId),
  );
}

export function pullSyncIfNewer(
  applyRecords: (records: readonly SyncServerRecord[], pendingKeys: ReadonlySet<string>) => number,
  options?: { force?: boolean; forceFullPull?: boolean },
): Promise<{ pulled: number; serverSeq: number }> {
  return getEngine().pullIfNewer(applyRecords, options);
}

export function pullAllFromServer(
  applyRecords: (records: readonly SyncServerRecord[], pendingKeys: ReadonlySet<string>) => number,
): Promise<{ pulled: number; serverSeq: number }> {
  return getEngine().pullIfNewer(applyRecords, { force: true, forceFullPull: true });
}

export function triggerSyncNow(): Promise<void> {
  return getEngine().flush({ drainAll: true });
}

export function handleSyncAppStateChange(nextState: "active" | "background" | "inactive"): void {
  getEngine().onAppStateChange(nextState);
}

export function handleSyncWebVisibilityChange(hidden: boolean): void {
  getEngine().onWebVisibilityChange(hidden);
}

export function getSyncStatusSnapshot(): SyncClientStatus {
  return getEngine().getStatus();
}

export function useSyncStatus(): SyncClientStatus {
  return useSyncExternalStore(
    (listener) => getEngine().subscribe(listener),
    () => getEngine().getStatus(),
    () => getEngine().getStatus(),
  );
}
