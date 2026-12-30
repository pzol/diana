import { z } from "zod";
import {
  applySharedShoppingMutationToSnapshot,
  DateKeySchema,
  SharedShoppingInviteSchema,
  SharedShoppingListEnvelopeSchema,
  SharedShoppingMemberSchema,
  SharedShoppingMutationSchema,
  type DateKey,
  type InviteShoppingMemberResponse,
  type RespondShoppingInviteResponse,
  type SharedShoppingActivityEvent,
  type SharedShoppingActor,
  type SharedShoppingInvite,
  type SharedShoppingListEnvelope,
  type SharedShoppingMember,
  type SharedShoppingMutation,
  type SharedShoppingSnapshotPayload,
} from "@diana/contracts";
import {
  inviteShoppingMember,
  listSharedShoppingLists,
  mutateSharedShoppingList,
  publishSharedShoppingSnapshot,
  respondShoppingInvite,
  revokeShoppingMember,
  SharedShoppingApiError,
} from "../lib/sharedShoppingClient";

export const SHARED_SHOPPING_STORAGE_KEY = "diana.sharedShopping.v1";

const LIVE_WINDOW_MS = 60_000;

export const QueuedSharedMutationSchema = z.object({
  id: z.string().min(1),
  ownerId: z.string().min(1),
  weekKey: DateKeySchema,
  rangeStart: DateKeySchema,
  rangeEnd: DateKeySchema,
  mutation: SharedShoppingMutationSchema,
  enqueuedAt: z.string().min(1),
});
export type QueuedSharedMutation = z.infer<typeof QueuedSharedMutationSchema>;

export type SharedShoppingStorageLike = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
};

export type SharedShoppingAuthContext = {
  apiUrl: string;
  bearerToken: string;
  currentOwnerId: string;
  currentUserName?: string;
  fetchImpl?: typeof fetch;
};

export type SharedSyncStatusKind =
  "live" | "syncing" | "offline" | "stale" | "access-removed" | "auth-required" | "idle";

export type SharedSyncStatus = {
  kind: SharedSyncStatusKind;
  label: string;
  showGreenDot: boolean;
  pendingCount: number;
};

export type DeriveSharedSyncStatusInput = {
  lastSyncedAt: string | null;
  pendingCount: number;
  isOffline: boolean;
  isFlushing?: boolean;
  accessRemoved: boolean;
  authRequired?: boolean;
  nowMs?: number;
};

export function deriveSharedSyncStatus(input: DeriveSharedSyncStatusInput): SharedSyncStatus {
  const pendingCount = Math.max(0, Math.floor(input.pendingCount));

  if (input.accessRemoved) {
    return {
      kind: "access-removed",
      label: "Access removed",
      showGreenDot: false,
      pendingCount,
    };
  }

  if (input.authRequired) {
    return {
      kind: "auth-required",
      label: "Sign in to sync",
      showGreenDot: false,
      pendingCount,
    };
  }

  if (input.isOffline) {
    return {
      kind: "offline",
      label:
        pendingCount > 0 ? `Offline · ${pendingCount} ${pendingCount === 1 ? "change" : "changes"} waiting` : "Offline",
      showGreenDot: false,
      pendingCount,
    };
  }

  if (pendingCount > 0 && input.isFlushing) {
    return {
      kind: "syncing",
      label: "Syncing…",
      showGreenDot: false,
      pendingCount,
    };
  }

  if (pendingCount > 0) {
    return {
      kind: "offline",
      label: `Offline · ${pendingCount} ${pendingCount === 1 ? "change" : "changes"} waiting`,
      showGreenDot: false,
      pendingCount,
    };
  }

  if (!input.lastSyncedAt) {
    return {
      kind: "idle",
      label: "Not synced yet",
      showGreenDot: false,
      pendingCount: 0,
    };
  }

  const syncedMs = Date.parse(input.lastSyncedAt);
  const nowMs = input.nowMs ?? Date.now();
  if (!Number.isFinite(syncedMs)) {
    return {
      kind: "stale",
      label: "Last synced >1 min ago",
      showGreenDot: false,
      pendingCount: 0,
    };
  }

  const elapsedMs = Math.max(0, nowMs - syncedMs);
  if (elapsedMs <= LIVE_WINDOW_MS) {
    return {
      kind: "live",
      label: "Live",
      showGreenDot: true,
      pendingCount: 0,
    };
  }

  const mins = Math.max(1, Math.floor(elapsedMs / 60_000));
  return {
    kind: "stale",
    label: `Last synced ${mins} min ago`,
    showGreenDot: false,
    pendingCount: 0,
  };
}

export type PartnerActivitySummary = {
  actorName: string;
  addedCount: number;
  removedCount: number;
  checkedCount: number;
  needsMoreCount: number;
  totalEvents: number;
  label: string;
  latestEventAt: string;
};

function isTimestampAfter(candidateIso: string, referenceIso: string): boolean {
  const candidateMs = Date.parse(candidateIso);
  const referenceMs = Date.parse(referenceIso);
  if (Number.isFinite(candidateMs) && Number.isFinite(referenceMs)) {
    return candidateMs > referenceMs;
  }
  return candidateIso > referenceIso;
}

/**
 * Summarizes remote activity events performed by other users (excluding `currentOwnerId`)
 * after `sinceIso`, producing a concise banner label such as `"Anna added 2 items · 1 needs more"`.
 */
export function summarizePartnerActivity(
  events: readonly SharedShoppingActivityEvent[],
  currentOwnerId: string,
  sinceIso?: string | null,
): PartnerActivitySummary | null {
  const remote = events.filter((event) => {
    if (event.actorOwnerId === currentOwnerId) return false;
    if (sinceIso && !isTimestampAfter(event.createdAt, sinceIso)) return false;
    return true;
  });

  if (remote.length === 0) return null;

  let addedCount = 0;
  let removedCount = 0;
  let checkedCount = 0;
  let needsMoreCount = 0;
  let latestEvent = remote[0]!;
  const distinctActors = new Set<string>();

  for (const event of remote) {
    distinctActors.add(event.actorOwnerId);
    if (isTimestampAfter(event.createdAt, latestEvent.createdAt)) {
      latestEvent = event;
    }
    if (event.kind === "added-item" || event.kind === "added-meal") {
      addedCount += 1;
    } else if (event.kind === "removed-item" || event.kind === "removed-meal" || event.kind === "dismissed") {
      removedCount += 1;
    } else if (event.kind === "checked") {
      checkedCount += 1;
    }
    if (event.needsMore) {
      needsMoreCount += 1;
    }
  }

  const actorName = distinctActors.size === 1 ? latestEvent.actorName?.trim() || "Partner" : "Partner";

  const segments: string[] = [];
  if (addedCount > 0) {
    segments.push(`added ${addedCount} ${addedCount === 1 ? "item" : "items"}`);
  }
  if (removedCount > 0) {
    segments.push(`removed ${removedCount} ${removedCount === 1 ? "item" : "items"}`);
  }
  if (checkedCount > 0 && segments.length === 0) {
    segments.push(`checked off ${checkedCount} ${checkedCount === 1 ? "item" : "items"}`);
  }
  if (segments.length === 0) {
    segments.push(`updated ${remote.length} ${remote.length === 1 ? "item" : "items"}`);
  }

  const primary = `${actorName} ${segments[0]}`;
  const tail = segments.slice(1);
  if (needsMoreCount > 0) {
    tail.push(`${needsMoreCount} needs more`);
  }

  return {
    actorName,
    addedCount,
    removedCount,
    checkedCount,
    needsMoreCount,
    totalEvents: remote.length,
    label: tail.length > 0 ? `${primary} · ${tail.join(" · ")}` : primary,
    latestEventAt: latestEvent.createdAt,
  };
}

export type SharedShoppingStoreSnapshot = {
  hydrated: boolean;
  selectedListOwnerId: string | null;
  ownedMembers: SharedShoppingMember[];
  pendingInvites: SharedShoppingInvite[];
  activeMemberships: SharedShoppingInvite[];
  cachedListsByOwner: Record<string, SharedShoppingListEnvelope>;
  pendingQueue: QueuedSharedMutation[];
  cursor: string | null;
  lastSyncedAt: string | null;
  isOffline: boolean;
  isFlushing: boolean;
  accessRemovedOwnerIds: string[];
  authRequired: boolean;
  remotelyCheckedKeysInPlace: string[];
  lastSeenActivityAtByOwner: Record<string, string>;
};

export type SharedShoppingStoreOptions = {
  nowIso?: () => string;
};

type PersistedSharedShoppingPayload = {
  selectedListOwnerId: string | null;
  pendingQueue: QueuedSharedMutation[];
  cachedListsByOwner: Record<string, SharedShoppingListEnvelope>;
  ownedMembers: SharedShoppingMember[];
  pendingInvites: SharedShoppingInvite[];
  activeMemberships: SharedShoppingInvite[];
  lastSyncedAt: string | null;
  lastSeenActivityAtByOwner: Record<string, string>;
};

function createEmptyPersistedPayload(): PersistedSharedShoppingPayload {
  return {
    selectedListOwnerId: null,
    pendingQueue: [],
    cachedListsByOwner: {},
    ownedMembers: [],
    pendingInvites: [],
    activeMemberships: [],
    lastSyncedAt: null,
    lastSeenActivityAtByOwner: {},
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parsePersistedSharedShopping(raw: string | null): PersistedSharedShoppingPayload {
  if (!raw) return createEmptyPersistedPayload();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return createEmptyPersistedPayload();

    const selectedListOwnerId =
      typeof parsed.selectedListOwnerId === "string" && parsed.selectedListOwnerId.trim().length > 0
        ? parsed.selectedListOwnerId.trim()
        : null;

    const pendingQueue: QueuedSharedMutation[] = [];
    if (Array.isArray(parsed.pendingQueue)) {
      for (const entry of parsed.pendingQueue) {
        const result = QueuedSharedMutationSchema.safeParse(entry);
        if (result.success) {
          pendingQueue.push(result.data);
        }
      }
    }

    const cachedListsByOwner: Record<string, SharedShoppingListEnvelope> = {};
    if (isPlainObject(parsed.cachedListsByOwner)) {
      for (const [ownerId, value] of Object.entries(parsed.cachedListsByOwner)) {
        const trimmedOwner = ownerId.trim();
        if (!trimmedOwner) continue;
        const result = SharedShoppingListEnvelopeSchema.safeParse(value);
        if (result.success) {
          cachedListsByOwner[trimmedOwner] = result.data;
        }
      }
    }

    const ownedMembers: SharedShoppingMember[] = [];
    if (Array.isArray(parsed.ownedMembers)) {
      for (const entry of parsed.ownedMembers) {
        const result = SharedShoppingMemberSchema.safeParse(entry);
        if (result.success) {
          ownedMembers.push(result.data);
        }
      }
    }

    const pendingInvites: SharedShoppingInvite[] = [];
    if (Array.isArray(parsed.pendingInvites)) {
      for (const entry of parsed.pendingInvites) {
        const result = SharedShoppingInviteSchema.safeParse(entry);
        if (result.success) {
          pendingInvites.push(result.data);
        }
      }
    }

    const activeMemberships: SharedShoppingInvite[] = [];
    if (Array.isArray(parsed.activeMemberships)) {
      for (const entry of parsed.activeMemberships) {
        const result = SharedShoppingInviteSchema.safeParse(entry);
        if (result.success) {
          activeMemberships.push(result.data);
        }
      }
    }

    const lastSyncedAt =
      typeof parsed.lastSyncedAt === "string" && parsed.lastSyncedAt.trim().length > 0 ? parsed.lastSyncedAt : null;

    const lastSeenActivityAtByOwner: Record<string, string> = {};
    if (isPlainObject(parsed.lastSeenActivityAtByOwner)) {
      for (const [ownerId, ts] of Object.entries(parsed.lastSeenActivityAtByOwner)) {
        const trimmedOwner = ownerId.trim();
        if (trimmedOwner && typeof ts === "string" && ts.length > 0) {
          lastSeenActivityAtByOwner[trimmedOwner] = ts;
        }
      }
    }

    return {
      selectedListOwnerId,
      pendingQueue,
      cachedListsByOwner,
      ownedMembers,
      pendingInvites,
      activeMemberships,
      lastSyncedAt,
      lastSeenActivityAtByOwner,
    };
  } catch {
    return createEmptyPersistedPayload();
  }
}

function detectNewlyRemotelyCheckedKeys(
  prevSnapshot: SharedShoppingSnapshotPayload | null | undefined,
  nextSnapshot: SharedShoppingSnapshotPayload | null | undefined,
  currentOwnerId: string,
): string[] {
  if (!prevSnapshot || !nextSnapshot) return [];
  const newlyChecked: string[] = [];

  const prevStatusByKey = new Map<string, string>();
  for (const item of prevSnapshot.items) {
    prevStatusByKey.set(item.key, item.status);
  }
  for (const item of nextSnapshot.items) {
    const prevStatus = prevStatusByKey.get(item.key);
    if (
      prevStatus !== undefined &&
      prevStatus !== "acquired" &&
      item.status === "acquired" &&
      item.checkedByOwnerId !== undefined &&
      item.checkedByOwnerId !== currentOwnerId
    ) {
      newlyChecked.push(item.key);
    }
  }

  const prevManualCheckedById = new Map<string, boolean>();
  for (const m of prevSnapshot.manualItems) {
    prevManualCheckedById.set(m.id, m.checked);
  }
  for (const m of nextSnapshot.manualItems) {
    const wasChecked = prevManualCheckedById.get(m.id);
    if (
      wasChecked === false &&
      m.checked &&
      m.checkedByOwnerId !== undefined &&
      m.checkedByOwnerId !== currentOwnerId
    ) {
      newlyChecked.push(`manual:${m.id}`);
    }
  }

  return newlyChecked;
}

function applyQueuedMutationsForOwner(
  baseSnapshot: SharedShoppingSnapshotPayload,
  queue: readonly QueuedSharedMutation[],
  ownerId: string,
  actor: SharedShoppingActor,
): SharedShoppingSnapshotPayload {
  let current = baseSnapshot;
  for (const item of queue) {
    if (item.ownerId !== ownerId) continue;
    const applied = applySharedShoppingMutationToSnapshot(current, item.mutation, actor);
    current = applied.snapshot;
  }
  return current;
}

export function createSharedShoppingStore(storage: SharedShoppingStorageLike, options?: SharedShoppingStoreOptions) {
  let snapshot: SharedShoppingStoreSnapshot = {
    hydrated: false,
    selectedListOwnerId: null,
    ownedMembers: [],
    pendingInvites: [],
    activeMemberships: [],
    cachedListsByOwner: {},
    pendingQueue: [],
    cursor: null,
    lastSyncedAt: null,
    isOffline: false,
    isFlushing: false,
    accessRemovedOwnerIds: [],
    authRequired: false,
    remotelyCheckedKeysInPlace: [],
    lastSeenActivityAtByOwner: {},
  };

  let hydratePromise: Promise<void> | null = null;
  let flushPromise: Promise<void> | null = null;
  let refreshPromise: Promise<void> | null = null;
  let sessionGeneration = 0;
  let dropRefreshVersion = 0;
  let lastHandledDropRefreshVersion = 0;
  let clearedBeforeHydrate = false;
  let loadFailed = false;
  let queueIdCounter = 0;
  const listeners = new Set<() => void>();
  const getNowIso = options?.nowIso ?? (() => new Date().toISOString());

  function emit(): void {
    for (const listener of listeners) listener();
  }

  async function persistSnapshot(next: SharedShoppingStoreSnapshot): Promise<void> {
    snapshot = next;
    emit();
    if (loadFailed) return;
    const payload: PersistedSharedShoppingPayload = {
      selectedListOwnerId: next.selectedListOwnerId,
      pendingQueue: next.pendingQueue,
      cachedListsByOwner: next.cachedListsByOwner,
      ownedMembers: next.ownedMembers,
      pendingInvites: next.pendingInvites,
      activeMemberships: next.activeMemberships,
      lastSyncedAt: next.lastSyncedAt,
      lastSeenActivityAtByOwner: next.lastSeenActivityAtByOwner,
    };
    try {
      await storage.setItem(SHARED_SHOPPING_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Persistence errors should not block UI state updates.
    }
  }

  async function hydrate(): Promise<void> {
    if (clearedBeforeHydrate || snapshot.hydrated) return;
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      let persisted = createEmptyPersistedPayload();
      try {
        persisted = parsePersistedSharedShopping(await storage.getItem(SHARED_SHOPPING_STORAGE_KEY));
        loadFailed = false;
      } catch {
        loadFailed = true;
        persisted = createEmptyPersistedPayload();
      }
      if (clearedBeforeHydrate) return;

      snapshot = {
        ...snapshot,
        hydrated: true,
        selectedListOwnerId: persisted.selectedListOwnerId,
        pendingQueue: persisted.pendingQueue,
        cachedListsByOwner: persisted.cachedListsByOwner,
        ownedMembers: persisted.ownedMembers,
        pendingInvites: persisted.pendingInvites,
        activeMemberships: persisted.activeMemberships,
        // Keep cursor in-memory only so the first poll after cold start always fetches fresh memberships & lists.
        cursor: null,
        lastSyncedAt: persisted.lastSyncedAt,
        lastSeenActivityAtByOwner: persisted.lastSeenActivityAtByOwner,
      };
      emit();
    })();
    try {
      await hydratePromise;
    } finally {
      hydratePromise = null;
    }
  }

  async function flushPendingQueue(auth: SharedShoppingAuthContext): Promise<void> {
    if (!snapshot.hydrated) await hydrate();
    if (snapshot.pendingQueue.length === 0) return;
    if (flushPromise) return flushPromise;

    const gen = sessionGeneration;
    let needsRefreshAfterFlush = false;
    snapshot = { ...snapshot, isFlushing: true };
    emit();

    const currentFlush = (async () => {
      const actor: SharedShoppingActor = {
        ownerId: auth.currentOwnerId,
        ...(auth.currentUserName ? { name: auth.currentUserName } : {}),
      };

      while (gen === sessionGeneration && snapshot.pendingQueue.length > 0) {
        const nextItem = snapshot.pendingQueue[0]!;
        try {
          const res = await mutateSharedShoppingList({
            apiUrl: auth.apiUrl,
            bearerToken: auth.bearerToken,
            ownerId: nextItem.ownerId,
            weekKey: nextItem.weekKey,
            rangeStart: nextItem.rangeStart,
            rangeEnd: nextItem.rangeEnd,
            mutation: nextItem.mutation,
            fetchImpl: auth.fetchImpl,
          });
          if (gen !== sessionGeneration) return;

          const remainingQueue = snapshot.pendingQueue.slice(1);
          const existingEnvelope = Object.hasOwn(snapshot.cachedListsByOwner, nextItem.ownerId)
            ? snapshot.cachedListsByOwner[nextItem.ownerId]
            : undefined;
          const isStaleRev =
            existingEnvelope !== undefined &&
            existingEnvelope.weekKey === nextItem.weekKey &&
            res.rev < existingEnvelope.rev;
          const rebasedSnapshot = applyQueuedMutationsForOwner(res.snapshot, remainingQueue, nextItem.ownerId, actor);
          const nextEnvelope: SharedShoppingListEnvelope = isStaleRev
            ? existingEnvelope
            : existingEnvelope
              ? {
                  ...existingEnvelope,
                  weekKey: nextItem.weekKey,
                  rangeStart: nextItem.rangeStart,
                  rangeEnd: nextItem.rangeEnd,
                  rev: res.rev,
                  updatedAt: res.updatedAt,
                  snapshot: rebasedSnapshot,
                  recentActivity: res.activityEvent
                    ? [...existingEnvelope.recentActivity, res.activityEvent].slice(-50)
                    : existingEnvelope.recentActivity,
                }
              : {
                  ownerId: nextItem.ownerId,
                  ...(res.snapshot.ownerName !== undefined ? { ownerName: res.snapshot.ownerName } : {}),
                  role: nextItem.ownerId === auth.currentOwnerId ? "owner" : "member",
                  weekKey: nextItem.weekKey,
                  rangeStart: nextItem.rangeStart,
                  rangeEnd: nextItem.rangeEnd,
                  rev: res.rev,
                  updatedAt: res.updatedAt,
                  snapshot: rebasedSnapshot,
                  recentActivity: res.activityEvent ? [res.activityEvent] : [],
                };

          await persistSnapshot({
            ...snapshot,
            pendingQueue: remainingQueue,
            cachedListsByOwner: {
              ...snapshot.cachedListsByOwner,
              [nextItem.ownerId]: nextEnvelope,
            },
            lastSyncedAt: getNowIso(),
            isOffline: false,
            authRequired: false,
            accessRemovedOwnerIds: snapshot.accessRemovedOwnerIds.filter((id) => id !== nextItem.ownerId),
          });
        } catch (err) {
          if (gen !== sessionGeneration) return;
          if (err instanceof SharedShoppingApiError) {
            if (err.status === 403) {
              const filteredQueue = snapshot.pendingQueue.filter((q) => q.ownerId !== nextItem.ownerId);
              const nextRemoved = snapshot.accessRemovedOwnerIds.includes(nextItem.ownerId)
                ? snapshot.accessRemovedOwnerIds
                : [...snapshot.accessRemovedOwnerIds, nextItem.ownerId];
              await persistSnapshot({
                ...snapshot,
                pendingQueue: filteredQueue,
                accessRemovedOwnerIds: nextRemoved,
              });
              continue;
            }
            if (err.status === 401) {
              await persistSnapshot({
                ...snapshot,
                authRequired: true,
              });
              break;
            }
            if (err.status === 409 || err.status === 400 || err.status === 404 || err.status === 413) {
              // Non-retryable client/range conflict; drop it so FIFO queue does not wedge forever,
              // and force the next list call to omit cursor so rejected optimistic state is replaced.
              needsRefreshAfterFlush = true;
              dropRefreshVersion += 1;
              await persistSnapshot({
                ...snapshot,
                pendingQueue: snapshot.pendingQueue.slice(1),
              });
              continue;
            }
            // 429 / 5xx: transient failure, preserve queue and mark offline/stale.
            await persistSnapshot({
              ...snapshot,
              isOffline: true,
            });
            break;
          }
          // Network or timeout error: preserve queue and mark offline.
          await persistSnapshot({
            ...snapshot,
            isOffline: true,
          });
          break;
        }
      }
    })();

    flushPromise = currentFlush;
    try {
      await currentFlush;
    } finally {
      if (flushPromise === currentFlush) {
        flushPromise = null;
      }
      if (gen === sessionGeneration && snapshot.isFlushing) {
        snapshot = { ...snapshot, isFlushing: false };
        emit();
      }
    }

    if (needsRefreshAfterFlush && gen === sessionGeneration && !refreshPromise) {
      await refresh(auth, { force: true });
    }
  }

  async function refresh(
    auth: SharedShoppingAuthContext,
    refreshOptions?: { weekKey?: DateKey; force?: boolean },
  ): Promise<void> {
    if (refreshPromise) return refreshPromise;
    const gen = sessionGeneration;

    const currentRefresh = (async () => {
      if (!snapshot.hydrated) await hydrate();
      if (gen !== sessionGeneration) return;
      if (snapshot.pendingQueue.length > 0) {
        await flushPendingQueue(auth);
        if (gen !== sessionGeneration) return;
      }

      const dropVersionBeforeList = dropRefreshVersion;
      const mustForceFullList = Boolean(refreshOptions?.force) || dropVersionBeforeList > lastHandledDropRefreshVersion;
      const cursor = mustForceFullList ? undefined : (snapshot.cursor ?? undefined);
      try {
        const res = await listSharedShoppingLists({
          apiUrl: auth.apiUrl,
          bearerToken: auth.bearerToken,
          ...(cursor !== undefined ? { cursor } : {}),
          ...(refreshOptions?.weekKey !== undefined ? { weekKey: refreshOptions.weekKey } : {}),
          fetchImpl: auth.fetchImpl,
        });
        if (gen !== sessionGeneration) return;
        if (mustForceFullList) {
          lastHandledDropRefreshVersion = Math.max(lastHandledDropRefreshVersion, dropVersionBeforeList);
        }

        const nowIso = getNowIso();
        const nextCursor = res.cursor.trim().length > 0 ? res.cursor.trim() : snapshot.cursor;

        if (res.unchanged) {
          // Server returns empty arrays on unchanged short-circuit; preserve cached memberships, lists, and access state.
          await persistSnapshot({
            ...snapshot,
            cursor: nextCursor,
            lastSyncedAt: nowIso,
            isOffline: false,
            authRequired: false,
          });
          return;
        }

        const activeMembershipOwnerIds = new Set(res.activeMemberships.map((m) => m.ownerId));

        let nextAccessRemoved = snapshot.accessRemovedOwnerIds.filter((id) => !activeMembershipOwnerIds.has(id));
        if (
          snapshot.selectedListOwnerId !== null &&
          snapshot.selectedListOwnerId !== auth.currentOwnerId &&
          !activeMembershipOwnerIds.has(snapshot.selectedListOwnerId) &&
          !nextAccessRemoved.includes(snapshot.selectedListOwnerId)
        ) {
          nextAccessRemoved = [...nextAccessRemoved, snapshot.selectedListOwnerId];
        }

        const actor: SharedShoppingActor = {
          ownerId: auth.currentOwnerId,
          ...(auth.currentUserName ? { name: auth.currentUserName } : {}),
        };

        const nextCached: Record<string, SharedShoppingListEnvelope> = {};
        const newlyCheckedSet = new Set<string>(snapshot.remotelyCheckedKeysInPlace);

        for (const envelope of res.lists) {
          const prevEnvelope = Object.hasOwn(snapshot.cachedListsByOwner, envelope.ownerId)
            ? snapshot.cachedListsByOwner[envelope.ownerId]
            : undefined;

          // Monotonic rev guard: never let a slow poll overwrite a newer rev for the same (ownerId, weekKey).
          if (prevEnvelope && prevEnvelope.weekKey === envelope.weekKey && envelope.rev < prevEnvelope.rev) {
            nextCached[envelope.ownerId] = prevEnvelope;
            continue;
          }

          const detected = detectNewlyRemotelyCheckedKeys(
            prevEnvelope?.snapshot,
            envelope.snapshot,
            auth.currentOwnerId,
          );
          for (const key of detected) {
            newlyCheckedSet.add(key);
          }

          const rebasedSnapshot =
            envelope.snapshot !== null
              ? applyQueuedMutationsForOwner(envelope.snapshot, snapshot.pendingQueue, envelope.ownerId, actor)
              : null;
          nextCached[envelope.ownerId] = {
            ...envelope,
            snapshot: rebasedSnapshot,
          };
        }

        await persistSnapshot({
          ...snapshot,
          ownedMembers: res.ownedMembers,
          pendingInvites: res.pendingInvites,
          activeMemberships: res.activeMemberships,
          cachedListsByOwner: nextCached,
          cursor: nextCursor,
          lastSyncedAt: nowIso,
          isOffline: false,
          authRequired: false,
          accessRemovedOwnerIds: nextAccessRemoved,
          remotelyCheckedKeysInPlace: Array.from(newlyCheckedSet),
        });
      } catch (err) {
        if (gen !== sessionGeneration) return;
        if (err instanceof SharedShoppingApiError) {
          if (err.status === 401) {
            await persistSnapshot({ ...snapshot, authRequired: true });
            return;
          }
          if (err.status === 403 && snapshot.selectedListOwnerId) {
            const nextRemoved = snapshot.accessRemovedOwnerIds.includes(snapshot.selectedListOwnerId)
              ? snapshot.accessRemovedOwnerIds
              : [...snapshot.accessRemovedOwnerIds, snapshot.selectedListOwnerId];
            await persistSnapshot({ ...snapshot, accessRemovedOwnerIds: nextRemoved });
            return;
          }
        }
        await persistSnapshot({ ...snapshot, isOffline: true });
      }
    })();

    refreshPromise = currentRefresh;
    try {
      await currentRefresh;
    } finally {
      if (refreshPromise === currentRefresh) {
        refreshPromise = null;
      }
    }
  }

  async function upsertOwnedMemberFromInviteResponse(
    res: InviteShoppingMemberResponse,
  ): Promise<InviteShoppingMemberResponse> {
    if (res.member) {
      const filtered = snapshot.ownedMembers.filter((m) => m.shareId !== res.member!.shareId);
      await persistSnapshot({
        ...snapshot,
        ownedMembers: [...filtered, res.member],
      });
    }
    return res;
  }

  return {
    getSnapshot: (): SharedShoppingStoreSnapshot => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate,
    setSelectedListOwnerId: async (ownerId: string | null): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const normalized = ownerId && ownerId.trim().length > 0 ? ownerId.trim() : null;
      if (snapshot.selectedListOwnerId === normalized && snapshot.remotelyCheckedKeysInPlace.length === 0) return;
      await persistSnapshot({
        ...snapshot,
        selectedListOwnerId: normalized,
        remotelyCheckedKeysInPlace: [],
      });
    },
    flushRemotelyCheckedInPlace: (): void => {
      if (snapshot.remotelyCheckedKeysInPlace.length === 0) return;
      snapshot = {
        ...snapshot,
        remotelyCheckedKeysInPlace: [],
      };
      emit();
    },
    markActivitySeen: async (ownerId: string, upToIso?: string): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const trimmed = ownerId.trim();
      if (!trimmed) return;
      const ts = upToIso ?? getNowIso();
      await persistSnapshot({
        ...snapshot,
        lastSeenActivityAtByOwner: {
          ...snapshot.lastSeenActivityAtByOwner,
          [trimmed]: ts,
        },
      });
    },
    refresh,
    flushPendingQueue,
    enqueueAndMutate: async (
      auth: SharedShoppingAuthContext,
      input: {
        ownerId: string;
        weekKey: DateKey;
        rangeStart: DateKey;
        rangeEnd: DateKey;
        mutation: SharedShoppingMutation;
      },
    ): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const nowIso = getNowIso();
      queueIdCounter += 1;
      const queued: QueuedSharedMutation = {
        id: `q:${Date.now()}:${queueIdCounter}`,
        ownerId: input.ownerId,
        weekKey: input.weekKey,
        rangeStart: input.rangeStart,
        rangeEnd: input.rangeEnd,
        mutation: input.mutation,
        enqueuedAt: nowIso,
      };

      const actor: SharedShoppingActor = {
        ownerId: auth.currentOwnerId,
        ...(auth.currentUserName ? { name: auth.currentUserName } : {}),
      };

      const nextCached = { ...snapshot.cachedListsByOwner };
      const existingEnvelope = Object.hasOwn(nextCached, input.ownerId) ? nextCached[input.ownerId] : undefined;
      if (existingEnvelope?.snapshot) {
        const applied = applySharedShoppingMutationToSnapshot(existingEnvelope.snapshot, input.mutation, actor);
        nextCached[input.ownerId] = {
          ...existingEnvelope,
          snapshot: applied.snapshot,
          updatedAt: nowIso,
        };
      }

      await persistSnapshot({
        ...snapshot,
        cachedListsByOwner: nextCached,
        pendingQueue: [...snapshot.pendingQueue, queued],
      });

      await flushPendingQueue(auth);
    },
    publishSnapshot: async (
      auth: SharedShoppingAuthContext,
      input: {
        ownerId: string;
        weekKey: DateKey;
        rangeStart: DateKey;
        rangeEnd: DateKey;
        snapshot: SharedShoppingSnapshotPayload;
      },
    ): Promise<{ rev: number; updatedAt: string; snapshot: SharedShoppingSnapshotPayload } | null> => {
      if (!snapshot.hydrated) await hydrate();
      const gen = sessionGeneration;
      try {
        const res = await publishSharedShoppingSnapshot({
          apiUrl: auth.apiUrl,
          bearerToken: auth.bearerToken,
          ownerId: input.ownerId,
          weekKey: input.weekKey,
          rangeStart: input.rangeStart,
          rangeEnd: input.rangeEnd,
          snapshot: input.snapshot,
          fetchImpl: auth.fetchImpl,
        });
        if (gen !== sessionGeneration) return null;

        const existingEnvelope = Object.hasOwn(snapshot.cachedListsByOwner, input.ownerId)
          ? snapshot.cachedListsByOwner[input.ownerId]
          : undefined;
        const isStaleRev =
          existingEnvelope !== undefined &&
          existingEnvelope.weekKey === input.weekKey &&
          res.rev < existingEnvelope.rev;

        if (!isStaleRev) {
          const actor: SharedShoppingActor = {
            ownerId: auth.currentOwnerId,
            ...(auth.currentUserName ? { name: auth.currentUserName } : {}),
          };
          const rebasedSnapshot = applyQueuedMutationsForOwner(
            res.snapshot,
            snapshot.pendingQueue,
            input.ownerId,
            actor,
          );
          const nextEnvelope: SharedShoppingListEnvelope = {
            ownerId: input.ownerId,
            ...(res.snapshot.ownerName !== undefined
              ? { ownerName: res.snapshot.ownerName }
              : input.snapshot.ownerName !== undefined
                ? { ownerName: input.snapshot.ownerName }
                : existingEnvelope?.ownerName !== undefined
                  ? { ownerName: existingEnvelope.ownerName }
                  : {}),
            role: "owner",
            weekKey: input.weekKey,
            rangeStart: input.rangeStart,
            rangeEnd: input.rangeEnd,
            rev: res.rev,
            updatedAt: res.updatedAt,
            snapshot: rebasedSnapshot,
            recentActivity: existingEnvelope?.recentActivity ?? [],
          };
          await persistSnapshot({
            ...snapshot,
            cachedListsByOwner: {
              ...snapshot.cachedListsByOwner,
              [input.ownerId]: nextEnvelope,
            },
            lastSyncedAt: getNowIso(),
            isOffline: false,
            authRequired: false,
          });
        }
        return { rev: res.rev, updatedAt: res.updatedAt, snapshot: res.snapshot };
      } catch (err) {
        if (gen !== sessionGeneration) return null;
        if (err instanceof SharedShoppingApiError && err.status === 401) {
          await persistSnapshot({ ...snapshot, authRequired: true });
          return null;
        }
        await persistSnapshot({ ...snapshot, isOffline: true });
        return null;
      }
    },
    inviteMember: async (auth: SharedShoppingAuthContext, email: string): Promise<InviteShoppingMemberResponse> => {
      if (!snapshot.hydrated) await hydrate();
      const res = await inviteShoppingMember({
        apiUrl: auth.apiUrl,
        bearerToken: auth.bearerToken,
        email,
        fetchImpl: auth.fetchImpl,
      });
      return upsertOwnedMemberFromInviteResponse(res);
    },
    inviteFriend: async (
      auth: SharedShoppingAuthContext,
      friendOwnerId: string,
    ): Promise<InviteShoppingMemberResponse> => {
      if (!snapshot.hydrated) await hydrate();
      const res = await inviteShoppingMember({
        apiUrl: auth.apiUrl,
        bearerToken: auth.bearerToken,
        friendOwnerId,
        fetchImpl: auth.fetchImpl,
      });
      return upsertOwnedMemberFromInviteResponse(res);
    },
    respondInvite: async (
      auth: SharedShoppingAuthContext,
      shareId: string,
      action: "accept" | "decline",
    ): Promise<RespondShoppingInviteResponse> => {
      if (!snapshot.hydrated) await hydrate();
      const res = await respondShoppingInvite({
        apiUrl: auth.apiUrl,
        bearerToken: auth.bearerToken,
        shareId,
        action,
        fetchImpl: auth.fetchImpl,
      });
      await persistSnapshot({
        ...snapshot,
        pendingInvites: snapshot.pendingInvites.filter((inv) => inv.shareId !== shareId),
      });
      if (action === "accept") {
        await refresh(auth, { force: true });
      }
      return res;
    },
    revokeMember: async (auth: SharedShoppingAuthContext, shareId: string, removedOwnerId?: string): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const gen = sessionGeneration;
      await revokeShoppingMember({
        apiUrl: auth.apiUrl,
        bearerToken: auth.bearerToken,
        shareId,
        fetchImpl: auth.fetchImpl,
      });
      if (gen !== sessionGeneration) return;
      const nextCached = { ...snapshot.cachedListsByOwner };
      if (removedOwnerId && Object.hasOwn(nextCached, removedOwnerId)) {
        delete nextCached[removedOwnerId];
      }
      const nextSelected =
        removedOwnerId && snapshot.selectedListOwnerId === removedOwnerId ? null : snapshot.selectedListOwnerId;
      await persistSnapshot({
        ...snapshot,
        selectedListOwnerId: nextSelected,
        ownedMembers: snapshot.ownedMembers.filter((m) => m.shareId !== shareId),
        activeMemberships: snapshot.activeMemberships.filter((m) => m.shareId !== shareId),
        cachedListsByOwner: nextCached,
      });
    },
    clear: async (clearOptions?: { throwOnError?: boolean }): Promise<void> => {
      sessionGeneration += 1;
      dropRefreshVersion = 0;
      lastHandledDropRefreshVersion = 0;
      clearedBeforeHydrate = true;
      loadFailed = false;
      snapshot = {
        hydrated: true,
        selectedListOwnerId: null,
        ownedMembers: [],
        pendingInvites: [],
        activeMemberships: [],
        cachedListsByOwner: {},
        pendingQueue: [],
        cursor: null,
        lastSyncedAt: null,
        isOffline: false,
        isFlushing: false,
        accessRemovedOwnerIds: [],
        authRequired: false,
        remotelyCheckedKeysInPlace: [],
        lastSeenActivityAtByOwner: {},
      };
      emit();
      try {
        if (storage.removeItem) {
          await storage.removeItem(SHARED_SHOPPING_STORAGE_KEY);
        } else {
          await storage.setItem(SHARED_SHOPPING_STORAGE_KEY, JSON.stringify(createEmptyPersistedPayload()));
        }
      } catch (err) {
        if (clearOptions?.throwOnError) {
          throw err;
        }
      }
    },
  };
}
