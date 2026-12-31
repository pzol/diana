import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import {
  toAnalyticsCountBucket,
  type AppAnalyticsErrorCode,
  type SyncPlatform,
  type SyncServerRecord,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { startBridgedApiSpan } from "@/features/telemetry/apiSpanBridge";
import { dianaApiFetch } from "@/lib/dianaApiFetch";
import { getIsOnline } from "@/lib/networkState";
import { getSyncApiUrl, makeUuidV4, resolveBuildNumber, resolveRuntimePlatform } from "@/lib/runtimeInfo";
import type { FoodLogState } from "../../store/foodLogEngine";
import { diffFoodLogState, hasSyncableUserData, snapshotAllSyncRecords } from "./syncDiff";
import { SyncEngine, type SyncClientStatus } from "./syncEngine";

export type { SyncClientStatus };
export { getSyncApiUrl };

function resolveSyncToken(): string | undefined {
  const configured =
    process.env.EXPO_PUBLIC_SYNC_TOKEN?.trim() ||
    (Constants.expoConfig?.extra as { syncToken?: string } | undefined)?.syncToken?.trim();
  return configured || undefined;
}

let engineInstance: SyncEngine | null = null;
let foodPhotoPayloadResolver: ((photoId: string) => Record<string, unknown> | null | undefined) | null = null;

export function setFoodPhotoPayloadResolver(
  resolver: ((photoId: string) => Record<string, unknown> | null | undefined) | null,
): void {
  foodPhotoPayloadResolver = resolver;
}

function classifySyncErrorCode(statusCode?: number, error?: unknown): AppAnalyticsErrorCode {
  if (statusCode === 401 || statusCode === 403) return "auth_error";
  if (typeof statusCode === "number" && statusCode >= 500) return "server_error";
  if (error instanceof Error && /timed?\s*out/i.test(error.message)) return "timeout";
  if (error && statusCode === undefined) return "network_error";
  return "sync_error";
}

function getEngine(): SyncEngine {
  if (!engineInstance) {
    engineInstance = new SyncEngine({
      storage: AsyncStorage,
      fetchFn: async (input, init) => {
        const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        let pathname = "/api/sync";
        try {
          pathname = new URL(urlStr).pathname;
        } catch {
          // Keep default pathname when URL parsing fails.
        }
        const method = (init?.method ?? "GET").toUpperCase();
        const span = startBridgedApiSpan(method, pathname, { detached: true });
        const headers = new Headers(init?.headers);
        if (span.traceparent) {
          headers.set("traceparent", span.traceparent);
        }
        try {
          const res = await dianaApiFetch(input, { ...init, headers });
          span.end({ statusCode: res.status });
          return res;
        } catch (err) {
          span.end({ error: err });
          throw err;
        }
      },
      serverUrl: getSyncApiUrl,
      syncToken: resolveSyncToken,
      requireAuth: true,
      platform: resolveRuntimePlatform(),
      appVersion: Constants.expoConfig?.version,
      build: (() => {
        const b = resolveBuildNumber();
        return b > 0 ? b : undefined;
      })(),
      randomUUID: makeUuidV4,
      isOnline: getIsOnline,
      resolveFoodPhotoPayload: (photoId) => {
        if (!foodPhotoPayloadResolver) return undefined;
        return foodPhotoPayloadResolver(photoId);
      },
      onSyncComplete: ({ direction, recordCount }) => {
        track("sync_complete", {
          direction,
          record_count_bucket: toAnalyticsCountBucket(recordCount),
        });
      },
      onSyncError: ({ statusCode, error }) => {
        track("sync_error", {
          error_code: classifySyncErrorCode(statusCode, error),
        });
      },
    });
  }
  return engineInstance;
}

export function initMobileSync(): Promise<void> {
  return getEngine().init();
}

export function getSyncOwnerId(): string {
  return getEngine().getOwnerId();
}

export function getSyncDeviceId(): string {
  return getEngine().getDeviceId();
}

export function getSyncPlatform(): SyncPlatform {
  return resolveRuntimePlatform();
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

export function hasConfiguredSyncToken(): boolean {
  return Boolean(resolveSyncToken());
}

export function triggerSyncNow(): Promise<void> {
  return getEngine().flush({ drainAll: true, manual: true });
}

export function handleSyncOnline(
  applyRecords: (records: readonly SyncServerRecord[], pendingKeys: ReadonlySet<string>) => number,
): Promise<void> {
  return getEngine().handleOnline(applyRecords);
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
