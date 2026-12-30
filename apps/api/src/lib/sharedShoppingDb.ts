import crypto from "node:crypto";
import type { Client, InStatement, Row } from "@libsql/client";
import {
  applySharedShoppingMutationToSnapshot,
  buildShoppingItemKey,
  buildShoppingMealGroups,
  clampTimestampToNow,
  compareTimestamps,
  maskEmailForDisplay,
  SharedShoppingActivityEventSchema,
  SharedShoppingSnapshotPayloadSchema,
  stripTombstonedAddedMealIngredients,
  type InviteShoppingMemberResponse,
  type ListSharedShoppingListsResponse,
  type MutateSharedShoppingListResponse,
  type RespondShoppingInviteResponse,
  type SharedShoppingActivityEvent,
  type SharedShoppingInvite,
  type SharedShoppingListEnvelope,
  type SharedShoppingMember,
  type SharedShoppingMutation,
  type SharedShoppingSnapshotPayload,
  type SharedShoppingTombstones,
  type ShoppingAcquiredRecord,
  type ShoppingDismissedRecord,
} from "@diana/contracts";
import { ensureAuthSchema } from "./authDb";
import { ensureFriendsSchema, isActiveFriendPair, listActiveFriendOwnerIds } from "./friendsDb";
import { INVITE_DECLINE_COOLDOWN_MS } from "./inviteConstants";
import { ensureLocalSqlitePragmas, hashOwnerId } from "./syncDb";

const MAX_RECENT_ACTIVITY_EVENTS = 25;
export const MAX_SERIALIZED_SNAPSHOT_BYTES = 1024 * 1024;
export { INVITE_DECLINE_COOLDOWN_MS };

export class SelfShareError extends Error {
  readonly status = 400 as const;

  constructor(message = "You cannot share a shopping list with yourself") {
    super(message);
    this.name = "SelfShareError";
  }
}

export class ForbiddenShareError extends Error {
  readonly status = 403 as const;

  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenShareError";
  }
}

export class NotFoundShareError extends Error {
  readonly status = 404 as const;

  constructor(message = "Not found") {
    super(message);
    this.name = "NotFoundShareError";
  }
}

export class RangeMismatchShareError extends Error {
  readonly status = 409 as const;

  constructor(message = "Shopping list date range has changed; refresh before applying changes") {
    super(message);
    this.name = "RangeMismatchShareError";
  }
}

export class PayloadTooLargeShareError extends Error {
  readonly status = 413 as const;

  constructor(message = `Shopping list snapshot exceeds ${MAX_SERIALIZED_SNAPSHOT_BYTES} bytes`) {
    super(message);
    this.name = "PayloadTooLargeShareError";
  }
}

export class InviteCooldownError extends Error {
  readonly status = 429 as const;
  readonly retryAfterSec: number;

  constructor(retryAfterSec: number, message = "This user recently declined an invite. Please try again later.") {
    super(message);
    this.name = "InviteCooldownError";
    this.retryAfterSec = Math.max(1, Math.ceil(retryAfterSec));
  }
}

const SHARED_SHOPPING_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS shopping_list_shares (
    share_id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    member_owner_id TEXT NOT NULL,
    member_email TEXT NOT NULL,
    member_name TEXT,
    owner_name TEXT,
    owner_email TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    accepted_at TEXT,
    declined_at TEXT,
    UNIQUE(owner_id, member_owner_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shopping_list_shares_owner_id ON shopping_list_shares (owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_shopping_list_shares_member_owner_id ON shopping_list_shares (member_owner_id)`,
  `CREATE TABLE IF NOT EXISTS shared_shopping_lists (
    owner_id TEXT NOT NULL,
    week_key TEXT NOT NULL,
    range_start TEXT NOT NULL,
    range_end TEXT NOT NULL,
    rev INTEGER NOT NULL DEFAULT 1,
    snapshot_json TEXT NOT NULL,
    recent_activity_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (owner_id, week_key)
  )`,
  `CREATE TABLE IF NOT EXISTS shared_shopping_owner_state (
    owner_id TEXT PRIMARY KEY,
    active_week_key TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  // Must stay last: its result tells ensureSharedShoppingSchema whether the declined_at column migration is needed.
  `SELECT 1 AS present FROM pragma_table_info('shopping_list_shares') WHERE name = 'declined_at'`,
] as const;

const initializedSharedShoppingClients = new WeakMap<Client, Promise<void>>();

export async function ensureSharedShoppingSchema(client: Client): Promise<void> {
  let pending = initializedSharedShoppingClients.get(client);
  if (!pending) {
    pending = (async () => {
      await ensureLocalSqlitePragmas(client);
      const results = await client.batch(
        SHARED_SHOPPING_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
      const declinedAtCheck = results[results.length - 1];
      if (!declinedAtCheck || declinedAtCheck.rows.length === 0) {
        try {
          await client.execute(`ALTER TABLE shopping_list_shares ADD COLUMN declined_at TEXT`);
        } catch (error) {
          if (!/duplicate column/i.test(String(error))) {
            throw error;
          }
        }
      }
    })();
    initializedSharedShoppingClients.set(client, pending);
    pending.catch(() => {
      initializedSharedShoppingClients.delete(client);
    });
  }
  await pending;
}

function generateShareId(): string {
  return crypto.randomBytes(16).toString("base64url");
}

function optionalNonEmptyString(value: unknown): string | undefined {
  if (value == null) return undefined;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseShareStatus(value: unknown): "pending" | "active" {
  return value === "active" ? "active" : "pending";
}

function rowToMember(row: Row, activeFriendOwnerIds?: ReadonlySet<string>): SharedShoppingMember {
  const status = parseShareStatus(row.status);
  const isActive = status === "active";
  const rawMemberOwnerId = String(row.member_owner_id);
  const revealIdentity = isActive || (activeFriendOwnerIds?.has(rawMemberOwnerId) ?? false);
  const memberName = revealIdentity ? optionalNonEmptyString(row.member_name) : undefined;
  const acceptedAt = isActive ? optionalNonEmptyString(row.accepted_at) : undefined;
  return {
    shareId: String(row.share_id),
    ownerId: String(row.owner_id),
    ...(revealIdentity ? { memberOwnerId: rawMemberOwnerId } : {}),
    memberEmailMasked: maskEmailForDisplay(String(row.member_email)),
    ...(memberName !== undefined ? { memberName } : {}),
    status,
    createdAt: String(row.created_at),
    ...(acceptedAt !== undefined ? { acceptedAt } : {}),
  };
}

function rowToInvite(row: Row): SharedShoppingInvite {
  const ownerName = optionalNonEmptyString(row.owner_name);
  const ownerEmailRaw = optionalNonEmptyString(row.owner_email);
  return {
    shareId: String(row.share_id),
    ownerId: String(row.owner_id),
    ...(ownerName !== undefined ? { ownerName } : {}),
    ownerEmailMasked: ownerEmailRaw ? maskEmailForDisplay(ownerEmailRaw) : "•••",
    status: parseShareStatus(row.status),
    createdAt: String(row.created_at),
  };
}

function parseActivityList(raw: unknown): SharedShoppingActivityEvent[] {
  if (typeof raw !== "string" || raw.trim().length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: SharedShoppingActivityEvent[] = [];
    for (const entry of parsed) {
      const checked = SharedShoppingActivityEventSchema.safeParse(entry);
      if (checked.success) {
        result.push(checked.data);
      }
    }
    return result;
  } catch {
    return [];
  }
}

function parseSnapshotJson(raw: unknown): SharedShoppingSnapshotPayload | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const checked = SharedShoppingSnapshotPayloadSchema.safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

function serializeSnapshotWithinLimit(snapshot: SharedShoppingSnapshotPayload): string {
  const checked = SharedShoppingSnapshotPayloadSchema.safeParse(snapshot);
  if (!checked.success) {
    throw new PayloadTooLargeShareError("Shopping list snapshot exceeds schema limits");
  }
  const json = JSON.stringify(checked.data);
  if (Buffer.byteLength(json, "utf8") > MAX_SERIALIZED_SNAPSHOT_BYTES) {
    throw new PayloadTooLargeShareError();
  }
  return json;
}

function clampTimestampMap(
  map: Readonly<Record<string, string>> | undefined,
  nowIso: string,
): Record<string, string> | undefined {
  if (!map) return undefined;
  const out: Record<string, string> = {};
  for (const [key, ts] of Object.entries(map)) {
    if (!Object.hasOwn(map, key)) continue;
    out[key] = clampTimestampToNow(ts, nowIso);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function clampSnapshotTimestampsToNow(
  snapshot: SharedShoppingSnapshotPayload,
  nowIso: string,
): SharedShoppingSnapshotPayload {
  const acquiredByKey: Record<string, ShoppingAcquiredRecord> = {};
  for (const [key, rec] of Object.entries(snapshot.acquiredByKey)) {
    if (!Object.hasOwn(snapshot.acquiredByKey, key)) continue;
    acquiredByKey[key] = {
      ...rec,
      updatedAt: clampTimestampToNow(rec.updatedAt, nowIso),
    };
  }

  const dismissedByKey: Record<string, ShoppingDismissedRecord> = {};
  for (const [key, rec] of Object.entries(snapshot.dismissedByKey)) {
    if (!Object.hasOwn(snapshot.dismissedByKey, key)) continue;
    dismissedByKey[key] = {
      ...rec,
      dismissedAt: clampTimestampToNow(rec.dismissedAt, nowIso),
    };
  }

  const manualItems = snapshot.manualItems.map((item) => ({
    ...item,
    createdAt: clampTimestampToNow(item.createdAt, nowIso),
    ...(item.updatedAt !== undefined ? { updatedAt: clampTimestampToNow(item.updatedAt, nowIso) } : {}),
  }));

  const addedMeals = snapshot.addedMeals.map((meal) => ({
    ...meal,
    createdAt: clampTimestampToNow(meal.createdAt, nowIso),
  }));

  const hiddenItems = snapshot.hiddenItems?.map((item) => ({
    ...item,
    dismissedAt: clampTimestampToNow(item.dismissedAt, nowIso),
  }));

  let tombstones: SharedShoppingTombstones | undefined;
  if (snapshot.tombstones) {
    const unacquiredAtByKey = clampTimestampMap(snapshot.tombstones.unacquiredAtByKey, nowIso);
    const removedManualItemIds = clampTimestampMap(snapshot.tombstones.removedManualItemIds, nowIso);
    const removedMealIds = clampTimestampMap(snapshot.tombstones.removedMealIds, nowIso);
    const removedAddedMealIngredients = clampTimestampMap(snapshot.tombstones.removedAddedMealIngredients, nowIso);
    const restoredItemKeys = clampTimestampMap(snapshot.tombstones.restoredItemKeys, nowIso);
    const clamped: SharedShoppingTombstones = {};
    if (unacquiredAtByKey) clamped.unacquiredAtByKey = unacquiredAtByKey;
    if (removedManualItemIds) clamped.removedManualItemIds = removedManualItemIds;
    if (removedMealIds) clamped.removedMealIds = removedMealIds;
    if (removedAddedMealIngredients) clamped.removedAddedMealIngredients = removedAddedMealIngredients;
    if (restoredItemKeys) clamped.restoredItemKeys = restoredItemKeys;
    if (Object.keys(clamped).length > 0) {
      tombstones = clamped;
    }
  }

  return {
    ...snapshot,
    acquiredByKey,
    dismissedByKey,
    manualItems,
    addedMeals,
    ...(hiddenItems !== undefined ? { hiddenItems } : {}),
    ...(tombstones !== undefined ? { tombstones } : {}),
  };
}

function isTimestampNewer(candidateIso: string, baselineIso: string): boolean {
  return compareTimestamps(candidateIso, baselineIso) > 0;
}

function mergeTimestampMap(
  a: Readonly<Record<string, string>> | undefined,
  b: Readonly<Record<string, string>> | undefined,
): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const source of [a, b]) {
    if (!source) continue;
    for (const [key, ts] of Object.entries(source)) {
      if (!Object.hasOwn(source, key)) continue;
      const existing = Object.hasOwn(out, key) ? out[key] : undefined;
      if (!existing || isTimestampNewer(ts, existing)) {
        out[key] = ts;
      }
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function mergeTombstones(
  existing: SharedShoppingTombstones | undefined,
  incoming: SharedShoppingTombstones | undefined,
  sameRange: boolean,
): SharedShoppingTombstones | undefined {
  const removedManualItemIds = mergeTimestampMap(existing?.removedManualItemIds, incoming?.removedManualItemIds);
  const removedMealIds = mergeTimestampMap(existing?.removedMealIds, incoming?.removedMealIds);
  const removedAddedMealIngredients = mergeTimestampMap(
    existing?.removedAddedMealIngredients,
    incoming?.removedAddedMealIngredients,
  );
  const unacquiredAtByKey = sameRange
    ? mergeTimestampMap(existing?.unacquiredAtByKey, incoming?.unacquiredAtByKey)
    : mergeTimestampMap(undefined, incoming?.unacquiredAtByKey);
  const restoredItemKeys = sameRange
    ? mergeTimestampMap(existing?.restoredItemKeys, incoming?.restoredItemKeys)
    : mergeTimestampMap(undefined, incoming?.restoredItemKeys);

  const out: SharedShoppingTombstones = {};
  if (unacquiredAtByKey) out.unacquiredAtByKey = unacquiredAtByKey;
  if (removedManualItemIds) out.removedManualItemIds = removedManualItemIds;
  if (removedMealIds) out.removedMealIds = removedMealIds;
  if (removedAddedMealIngredients) out.removedAddedMealIngredients = removedAddedMealIngredients;
  if (restoredItemKeys) out.restoredItemKeys = restoredItemKeys;
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Merges newer per-item collaborator mutations and tombstones from an existing server snapshot into
 * a newly published owner snapshot so publishing a fresh WeekPlan never clobbers in-flight
 * collaborator check-offs, unchecks, added/removed items, added/removed meals, or dismissals.
 *
 * Week-level state (`addedMeals`, `manualItems`, `aisleOverrides`, and their tombstones) is always
 * merged even when `rangeStart`/`rangeEnd` changed. Range-scoped state (`acquiredByKey`,
 * `dismissedByKey`, and their tombstones) is merged only when `sameRange` is true.
 */
function mergeCollaboratorMutationsIntoOwnerSnapshot(
  existing: SharedShoppingSnapshotPayload,
  incoming: SharedShoppingSnapshotPayload,
  ownerId: string,
  sameRange: boolean,
): SharedShoppingSnapshotPayload {
  const mergedTombstones = mergeTombstones(existing.tombstones, incoming.tombstones, sameRange);

  let merged: SharedShoppingSnapshotPayload = {
    ...incoming,
    aisleOverrides: {
      ...existing.aisleOverrides,
      ...incoming.aisleOverrides,
    },
    ...(mergedTombstones !== undefined ? { tombstones: mergedTombstones } : {}),
  };

  // 1. Strip any incoming addedMeals that were already removed (tombstoned) on the server.
  const removedMealIds = mergedTombstones?.removedMealIds ?? {};
  for (const incomingMeal of [...merged.addedMeals]) {
    const removedAt = Object.hasOwn(removedMealIds, incomingMeal.id) ? removedMealIds[incomingMeal.id] : undefined;
    if (removedAt && compareTimestamps(incomingMeal.createdAt, removedAt) <= 0) {
      const res = applySharedShoppingMutationToSnapshot(
        merged,
        {
          type: "remove-meal",
          mealId: incomingMeal.id,
          updatedAt: removedAt,
        },
        { ownerId },
      );
      merged = res.snapshot;
    }
  }

  // 1b. Strip any individual addedMeal ingredients that were partially removed (tombstoned).
  const removedAddedMealIngredients = mergedTombstones?.removedAddedMealIngredients ?? {};
  if (Object.keys(removedAddedMealIngredients).length > 0) {
    merged = stripTombstonedAddedMealIngredients(merged, removedAddedMealIngredients);
  }

  // 2. Preserve collaborator-added meals not yet present in the owner's snapshot (respecting tombstones).
  const incomingMealIds = new Set(merged.addedMeals.map((m) => m.id));
  for (const existingMeal of existing.addedMeals) {
    if (incomingMealIds.has(existingMeal.id)) continue;
    const removedAt = Object.hasOwn(removedMealIds, existingMeal.id) ? removedMealIds[existingMeal.id] : undefined;
    if (removedAt && compareTimestamps(existingMeal.createdAt, removedAt) <= 0) {
      continue;
    }
    const remainingIngredients = existingMeal.ingredients.filter((ing) => {
      const itemKey = buildShoppingItemKey({ foodId: ing.foodId, name: ing.name });
      const tombstoneKey = `${existingMeal.id}::${itemKey}`;
      const ingRemovedAt = Object.hasOwn(removedAddedMealIngredients, tombstoneKey)
        ? removedAddedMealIngredients[tombstoneKey]
        : undefined;
      return !(ingRemovedAt && compareTimestamps(existingMeal.createdAt, ingRemovedAt) <= 0);
    });
    if (remainingIngredients.length === 0) {
      continue;
    }
    if (existingMeal.addedByOwnerId !== undefined && existingMeal.addedByOwnerId !== ownerId) {
      const mealToAdd =
        remainingIngredients.length === existingMeal.ingredients.length
          ? existingMeal
          : { ...existingMeal, ingredients: remainingIngredients };
      const res = applySharedShoppingMutationToSnapshot(
        merged,
        {
          type: "add-meal",
          meal: mealToAdd,
          updatedAt: existingMeal.createdAt,
        },
        {
          ownerId: existingMeal.addedByOwnerId,
          ...(existingMeal.addedByName !== undefined ? { name: existingMeal.addedByName } : {}),
        },
      );
      merged = res.snapshot;
    }
  }

  // 3. Strip any incoming manualItems that were already removed (tombstoned) on the server.
  const removedManualItemIds = mergedTombstones?.removedManualItemIds ?? {};
  for (const incomingItem of [...merged.manualItems]) {
    const removedAt = Object.hasOwn(removedManualItemIds, incomingItem.id)
      ? removedManualItemIds[incomingItem.id]
      : undefined;
    const incomingTs = incomingItem.updatedAt ?? incomingItem.createdAt;
    if (removedAt && compareTimestamps(incomingTs, removedAt) <= 0) {
      const res = applySharedShoppingMutationToSnapshot(
        merged,
        {
          type: "remove-manual-item",
          itemId: incomingItem.id,
          updatedAt: removedAt,
        },
        { ownerId },
      );
      merged = res.snapshot;
    }
  }

  // 4. Preserve collaborator-added or newer manual items (respecting tombstones).
  const incomingManualById = new Map(merged.manualItems.map((m) => [m.id, m]));
  for (const existingItem of existing.manualItems) {
    const existingTs = existingItem.updatedAt ?? existingItem.createdAt;
    const removedAt = Object.hasOwn(removedManualItemIds, existingItem.id)
      ? removedManualItemIds[existingItem.id]
      : undefined;
    if (removedAt && compareTimestamps(existingTs, removedAt) <= 0) {
      continue;
    }

    const incomingItem = incomingManualById.get(existingItem.id);
    if (!incomingItem) {
      if (existingItem.addedByOwnerId !== undefined && existingItem.addedByOwnerId !== ownerId) {
        const res = applySharedShoppingMutationToSnapshot(
          merged,
          {
            type: "add-manual-item",
            item: existingItem,
            updatedAt: existingTs,
          },
          {
            ownerId: existingItem.addedByOwnerId,
            ...(existingItem.addedByName !== undefined ? { name: existingItem.addedByName } : {}),
          },
        );
        merged = res.snapshot;
      }
      continue;
    }

    const incomingTs = incomingItem.updatedAt ?? incomingItem.createdAt;
    if (isTimestampNewer(existingTs, incomingTs)) {
      const fieldsChanged =
        existingItem.grams !== incomingItem.grams ||
        existingItem.count !== incomingItem.count ||
        existingItem.quantityLabel !== incomingItem.quantityLabel ||
        existingItem.aisle !== incomingItem.aisle;

      if (fieldsChanged) {
        const res = applySharedShoppingMutationToSnapshot(
          merged,
          {
            type: "update-manual-item",
            itemId: existingItem.id,
            ...(existingItem.grams !== undefined ? { grams: existingItem.grams } : {}),
            ...(existingItem.count !== undefined ? { count: existingItem.count } : {}),
            ...(existingItem.quantityLabel !== undefined ? { quantityLabel: existingItem.quantityLabel } : {}),
            aisle: existingItem.aisle,
            updatedAt: existingTs,
          },
          {
            ownerId: existingItem.addedByOwnerId ?? ownerId,
            ...(existingItem.addedByName !== undefined ? { name: existingItem.addedByName } : {}),
          },
        );
        merged = res.snapshot;
      }

      if (existingItem.checked !== incomingItem.checked) {
        const res = applySharedShoppingMutationToSnapshot(
          merged,
          {
            type: "toggle-manual-item",
            itemId: existingItem.id,
            checked: existingItem.checked,
            updatedAt: existingTs,
          },
          {
            ownerId: existingItem.checkedByOwnerId ?? existingItem.addedByOwnerId ?? ownerId,
            ...(existingItem.checkedByName !== undefined
              ? { name: existingItem.checkedByName }
              : existingItem.addedByName !== undefined
                ? { name: existingItem.addedByName }
                : {}),
          },
        );
        merged = res.snapshot;
      }
    }
  }

  if (!sameRange) {
    return merged;
  }

  // 5. Respect unacquire tombstones so stale owner publishes never resurrect unchecked items.
  const unacquiredAtByKey = mergedTombstones?.unacquiredAtByKey ?? {};
  for (const [key, incomingRec] of Object.entries(merged.acquiredByKey)) {
    if (!Object.hasOwn(merged.acquiredByKey, key)) continue;
    const unacquiredAt = Object.hasOwn(unacquiredAtByKey, key) ? unacquiredAtByKey[key] : undefined;
    if (unacquiredAt && compareTimestamps(incomingRec.updatedAt, unacquiredAt) <= 0) {
      const res = applySharedShoppingMutationToSnapshot(
        merged,
        {
          type: "unacquire",
          itemKey: key,
          updatedAt: unacquiredAt,
        },
        { ownerId },
      );
      merged = res.snapshot;
    }
  }

  // 6. Preserve newer or collaborator-only acquiredByKey check-offs (respecting unacquire tombstones).
  let needsMealGroupsRebuild = false;
  for (const [key, existingRec] of Object.entries(existing.acquiredByKey)) {
    if (!Object.hasOwn(existing.acquiredByKey, key)) continue;
    const unacquiredAt = Object.hasOwn(unacquiredAtByKey, key) ? unacquiredAtByKey[key] : undefined;
    if (unacquiredAt && compareTimestamps(existingRec.updatedAt, unacquiredAt) <= 0) {
      continue;
    }

    const incomingRec = Object.hasOwn(merged.acquiredByKey, key) ? merged.acquiredByKey[key] : undefined;
    const shouldPreserve =
      (!incomingRec && existingRec.checkedByOwnerId !== undefined && existingRec.checkedByOwnerId !== ownerId) ||
      (incomingRec !== undefined && isTimestampNewer(existingRec.updatedAt, incomingRec.updatedAt));

    if (shouldPreserve) {
      const res = applySharedShoppingMutationToSnapshot(
        merged,
        {
          type: "set-acquired",
          itemKey: key,
          grams: existingRec.grams,
          ...(existingRec.count !== undefined ? { count: existingRec.count } : {}),
          name: existingRec.name,
          ...(existingRec.aisle !== undefined ? { aisle: existingRec.aisle } : {}),
          ...(existingRec.coveredDates !== undefined ? { coveredDates: existingRec.coveredDates } : {}),
          updatedAt: existingRec.updatedAt,
        },
        {
          ownerId: existingRec.checkedByOwnerId ?? ownerId,
          ...(existingRec.checkedByName !== undefined ? { name: existingRec.checkedByName } : {}),
        },
      );
      const appliedRec = Object.hasOwn(res.snapshot.acquiredByKey, key) ? res.snapshot.acquiredByKey[key] : undefined;
      if (appliedRec) {
        const nextAcquiredByKey = { ...res.snapshot.acquiredByKey };
        const updatedRec: ShoppingAcquiredRecord = { ...appliedRec };
        if (existingRec.acquiredByMealSource !== undefined) {
          updatedRec.acquiredByMealSource = { ...existingRec.acquiredByMealSource };
        } else {
          delete updatedRec.acquiredByMealSource;
        }
        nextAcquiredByKey[key] = updatedRec;
        merged = { ...res.snapshot, acquiredByKey: nextAcquiredByKey };
        needsMealGroupsRebuild = true;
      } else {
        merged = res.snapshot;
      }
    }
  }

  if (needsMealGroupsRebuild) {
    merged = {
      ...merged,
      mealGroups: buildShoppingMealGroups({
        items: merged.items,
        acquiredByKey: merged.acquiredByKey,
        addedMeals: merged.addedMeals,
        existingMealGroups: merged.mealGroups,
      }),
    };
  }

  // 7. Respect restore tombstones so stale owner publishes never re-dismiss restored items.
  const restoredItemKeys = mergedTombstones?.restoredItemKeys ?? {};
  for (const [key, incomingDismiss] of Object.entries(merged.dismissedByKey)) {
    if (!Object.hasOwn(merged.dismissedByKey, key)) continue;
    const restoredAt = Object.hasOwn(restoredItemKeys, key) ? restoredItemKeys[key] : undefined;
    if (restoredAt && compareTimestamps(incomingDismiss.dismissedAt, restoredAt) <= 0) {
      const res = applySharedShoppingMutationToSnapshot(
        merged,
        {
          type: "restore-item",
          itemKey: key,
          updatedAt: restoredAt,
        },
        { ownerId },
      );
      merged = res.snapshot;
    }
  }

  // 8. Preserve newer or collaborator-only dismissedByKey entries (respecting restore tombstones).
  for (const [key, existingDismiss] of Object.entries(existing.dismissedByKey)) {
    if (!Object.hasOwn(existing.dismissedByKey, key)) continue;
    const restoredAt = Object.hasOwn(restoredItemKeys, key) ? restoredItemKeys[key] : undefined;
    if (restoredAt && compareTimestamps(existingDismiss.dismissedAt, restoredAt) <= 0) {
      continue;
    }

    const incomingDismiss = Object.hasOwn(merged.dismissedByKey, key) ? merged.dismissedByKey[key] : undefined;
    const shouldPreserve =
      (!incomingDismiss &&
        existingDismiss.dismissedByOwnerId !== undefined &&
        existingDismiss.dismissedByOwnerId !== ownerId) ||
      (incomingDismiss !== undefined && isTimestampNewer(existingDismiss.dismissedAt, incomingDismiss.dismissedAt));

    if (shouldPreserve) {
      const res = applySharedShoppingMutationToSnapshot(
        merged,
        {
          type: "dismiss-item",
          record: existingDismiss,
          updatedAt: existingDismiss.dismissedAt,
        },
        {
          ownerId: existingDismiss.dismissedByOwnerId ?? ownerId,
          ...(existingDismiss.dismissedByName !== undefined ? { name: existingDismiss.dismissedByName } : {}),
        },
      );
      merged = res.snapshot;
    }
  }

  return merged;
}

function computeSharedShoppingCursor(params: {
  envelopes: readonly SharedShoppingListEnvelope[];
  ownedMembers: readonly SharedShoppingMember[];
  pendingInvites: readonly SharedShoppingInvite[];
  activeMemberships: readonly SharedShoppingInvite[];
}): string {
  const canonical = {
    lists: params.envelopes
      .map((e) => [e.ownerId, e.weekKey, e.rev] as const)
      .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0]))),
    ownedMembers: params.ownedMembers
      .map((m) => [m.shareId, m.status, m.memberOwnerId ?? "", m.memberName ?? ""] as const)
      .sort((a, b) => a[0].localeCompare(b[0])),
    pendingInvites: params.pendingInvites
      .map((i) => [i.shareId, i.status] as const)
      .sort((a, b) => a[0].localeCompare(b[0])),
    activeMemberships: params.activeMemberships
      .map((m) => [m.shareId, m.ownerId, m.status] as const)
      .sort((a, b) => a[0].localeCompare(b[0])),
  };
  return crypto.createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

export type InviteShoppingListMemberParams = {
  ownerId: string;
  ownerName?: string;
  ownerEmail?: string;
  nowIso?: string;
} & ({ targetEmail: string; friendOwnerId?: undefined } | { friendOwnerId: string; targetEmail?: undefined });

async function isOwnerDeleted(client: Client, ownerId: string): Promise<boolean> {
  const res = await client.execute({
    sql: `SELECT 1 FROM deleted_owners WHERE owner_id_hash = ? LIMIT 1`,
    args: [hashOwnerId(ownerId)],
  });
  return res.rows.length > 0;
}

function buildPendingSharedMember(params: {
  shareId: string;
  ownerId: string;
  memberOwnerId: string;
  emailMasked: string;
  memberName?: string;
  createdAt: string;
  isActiveFriend: boolean;
}): SharedShoppingMember {
  // Omit memberOwnerId and memberName while invite is pending for non-friends to prevent user enumeration.
  return {
    shareId: params.shareId,
    ownerId: params.ownerId,
    ...(params.isActiveFriend ? { memberOwnerId: params.memberOwnerId } : {}),
    memberEmailMasked: params.emailMasked,
    ...(params.isActiveFriend && params.memberName !== undefined ? { memberName: params.memberName } : {}),
    status: "pending",
    createdAt: params.createdAt,
  };
}

export async function inviteShoppingListMember(
  client: Client,
  params: InviteShoppingListMemberParams,
): Promise<InviteShoppingMemberResponse> {
  await Promise.all([ensureSharedShoppingSchema(client), ensureAuthSchema(client), ensureFriendsSchema(client)]);

  let memberOwnerId: string;
  let normalizedEmail: string;
  let memberName: string | undefined;
  let isActiveFriend: boolean;

  if (params.friendOwnerId !== undefined) {
    const targetFriendOwnerId = params.friendOwnerId.trim();
    if (targetFriendOwnerId === params.ownerId) {
      throw new SelfShareError();
    }

    const activeFriend = await isActiveFriendPair(client, params.ownerId, targetFriendOwnerId);
    if (!activeFriend) {
      throw new ForbiddenShareError("You can only invite active friends by ID");
    }

    if (await isOwnerDeleted(client, targetFriendOwnerId)) {
      throw new NotFoundShareError("This friend account is no longer available");
    }

    const identityRes = await client.execute({
      sql: `SELECT email, name
            FROM owner_identities
            WHERE owner_id = ?
            ORDER BY updated_at DESC
            LIMIT 1`,
      args: [targetFriendOwnerId],
    });

    const identityRow = identityRes.rows[0];
    const resolvedEmail = optionalNonEmptyString(identityRow?.email);
    if (!resolvedEmail) {
      throw new NotFoundShareError("This friend account is no longer available");
    }

    memberOwnerId = targetFriendOwnerId;
    normalizedEmail = resolvedEmail.toLowerCase();
    memberName = optionalNonEmptyString(identityRow?.name);
    isActiveFriend = true;
  } else {
    normalizedEmail = params.targetEmail.trim().toLowerCase();
    const emailMasked = maskEmailForDisplay(normalizedEmail);

    if (params.ownerEmail && params.ownerEmail.trim().toLowerCase() === normalizedEmail) {
      throw new SelfShareError();
    }

    const candidates = await client.execute({
      sql: `SELECT owner_id, email, name
            FROM owner_identities
            WHERE LOWER(email) = ?
            ORDER BY updated_at DESC
            LIMIT 10`,
      args: [normalizedEmail],
    });

    let targetRow: Row | undefined;
    for (const candidate of candidates.rows) {
      const candidateOwnerId = String(candidate.owner_id);
      if (!(await isOwnerDeleted(client, candidateOwnerId))) {
        targetRow = candidate;
        break;
      }
    }

    if (!targetRow) {
      return {
        ok: true,
        status: "not-registered",
        emailMasked,
      };
    }

    memberOwnerId = String(targetRow.owner_id);
    if (memberOwnerId === params.ownerId) {
      throw new SelfShareError();
    }

    memberName = optionalNonEmptyString(targetRow.name);
    isActiveFriend = await isActiveFriendPair(client, params.ownerId, memberOwnerId);
  }

  const emailMasked = maskEmailForDisplay(normalizedEmail);
  const activeFriendSet = isActiveFriend ? new Set([memberOwnerId]) : undefined;
  const nowIso = params.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const ownerName = optionalNonEmptyString(params.ownerName);
  const ownerEmail = optionalNonEmptyString(params.ownerEmail)?.toLowerCase();

  const existingShare = await client.execute({
    sql: `SELECT share_id, owner_id, member_owner_id, member_email, member_name, owner_name, owner_email, status, created_at, accepted_at, declined_at
          FROM shopping_list_shares
          WHERE owner_id = ? AND member_owner_id = ?
          LIMIT 1`,
    args: [params.ownerId, memberOwnerId],
  });

  const existingRow = existingShare.rows[0];
  if (existingRow) {
    const existingStatus = String(existingRow.status);
    if (existingStatus === "pending" || existingStatus === "active") {
      return {
        ok: true,
        status: "already-shared",
        member: rowToMember(existingRow, activeFriendSet),
        emailMasked,
      };
    }

    if (existingStatus === "declined") {
      const declinedAtRaw =
        optionalNonEmptyString(existingRow.declined_at) ??
        optionalNonEmptyString(existingRow.accepted_at) ??
        String(existingRow.created_at);
      const declinedMs = Date.parse(declinedAtRaw);
      if (Number.isFinite(nowMs) && Number.isFinite(declinedMs)) {
        const elapsedMs = nowMs - declinedMs;
        if (elapsedMs < INVITE_DECLINE_COOLDOWN_MS) {
          const retryAfterSec = Math.max(1, Math.ceil((INVITE_DECLINE_COOLDOWN_MS - elapsedMs) / 1000));
          throw new InviteCooldownError(retryAfterSec);
        }
      }

      const freshShareId = generateShareId();
      await client.execute({
        sql: `UPDATE shopping_list_shares
              SET share_id = ?, member_email = ?, member_name = ?, owner_name = ?, owner_email = ?,
                  status = 'pending', created_at = ?, accepted_at = NULL, declined_at = NULL
              WHERE owner_id = ? AND member_owner_id = ? AND status = 'declined'`,
        args: [
          freshShareId,
          normalizedEmail,
          memberName ?? null,
          ownerName ?? null,
          ownerEmail ?? null,
          nowIso,
          params.ownerId,
          memberOwnerId,
        ],
      });

      const member = buildPendingSharedMember({
        shareId: freshShareId,
        ownerId: params.ownerId,
        memberOwnerId,
        emailMasked,
        ...(memberName !== undefined ? { memberName } : {}),
        createdAt: nowIso,
        isActiveFriend,
      });
      return {
        ok: true,
        status: "invited",
        member,
        emailMasked,
      };
    }
  }

  const shareId = generateShareId();

  try {
    await client.execute({
      sql: `INSERT INTO shopping_list_shares (
              share_id, owner_id, member_owner_id, member_email, member_name, owner_name, owner_email, status, created_at, accepted_at, declined_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL, NULL)`,
      args: [
        shareId,
        params.ownerId,
        memberOwnerId,
        normalizedEmail,
        memberName ?? null,
        ownerName ?? null,
        ownerEmail ?? null,
        nowIso,
      ],
    });
  } catch (error) {
    if (/unique/i.test(String(error))) {
      const refetched = await client.execute({
        sql: `SELECT share_id, owner_id, member_owner_id, member_email, member_name, owner_name, owner_email, status, created_at, accepted_at, declined_at
              FROM shopping_list_shares
              WHERE owner_id = ? AND member_owner_id = ?
              LIMIT 1`,
        args: [params.ownerId, memberOwnerId],
      });
      if (refetched.rows[0] && String(refetched.rows[0].status) !== "declined") {
        return {
          ok: true,
          status: "already-shared",
          member: rowToMember(refetched.rows[0], activeFriendSet),
          emailMasked,
        };
      }
    }
    throw error;
  }

  const member = buildPendingSharedMember({
    shareId,
    ownerId: params.ownerId,
    memberOwnerId,
    emailMasked,
    ...(memberName !== undefined ? { memberName } : {}),
    createdAt: nowIso,
    isActiveFriend,
  });

  return {
    ok: true,
    status: "invited",
    member,
    emailMasked,
  };
}

export interface RespondToShoppingListInviteParams {
  shareId: string;
  memberOwnerId: string;
  action: "accept" | "decline";
  nowIso?: string;
}

export async function respondToShoppingListInvite(
  client: Client,
  params: RespondToShoppingListInviteParams,
): Promise<RespondShoppingInviteResponse> {
  await ensureSharedShoppingSchema(client);

  const existing = await client.execute({
    sql: `SELECT share_id, member_owner_id, status
          FROM shopping_list_shares
          WHERE share_id = ?
          LIMIT 1`,
    args: [params.shareId],
  });

  const row = existing.rows[0];
  if (!row) {
    throw new NotFoundShareError("Invite not found");
  }
  if (String(row.member_owner_id) !== params.memberOwnerId) {
    throw new ForbiddenShareError("Invite does not belong to this user");
  }
  if (String(row.status) !== "pending") {
    throw new NotFoundShareError("Invite is no longer pending");
  }

  const nowIso = params.nowIso ?? new Date().toISOString();

  if (params.action === "accept") {
    await client.execute({
      sql: `UPDATE shopping_list_shares
            SET status = 'active', accepted_at = ?, declined_at = NULL
            WHERE share_id = ? AND member_owner_id = ? AND status = 'pending'`,
      args: [nowIso, params.shareId, params.memberOwnerId],
    });
    return {
      ok: true,
      status: "accepted",
      shareId: params.shareId,
    };
  }

  await client.execute({
    sql: `UPDATE shopping_list_shares
          SET status = 'declined', declined_at = ?
          WHERE share_id = ? AND member_owner_id = ? AND status = 'pending'`,
    args: [nowIso, params.shareId, params.memberOwnerId],
  });
  return {
    ok: true,
    status: "declined",
    shareId: params.shareId,
  };
}

export interface RevokeShoppingListMemberParams {
  shareId: string;
  actorOwnerId: string;
}

export async function revokeShoppingListMember(
  client: Client,
  params: RevokeShoppingListMemberParams,
): Promise<{ ok: true; removed: boolean }> {
  await ensureSharedShoppingSchema(client);

  const existing = await client.execute({
    sql: `SELECT share_id, owner_id, member_owner_id, status
          FROM shopping_list_shares
          WHERE share_id = ?
          LIMIT 1`,
    args: [params.shareId],
  });

  const row = existing.rows[0];
  if (!row) {
    return { ok: true, removed: false };
  }

  const isOwner = String(row.owner_id) === params.actorOwnerId;
  const isMember = String(row.member_owner_id) === params.actorOwnerId;
  if (!isOwner && !isMember) {
    throw new ForbiddenShareError("Not authorized to revoke this share");
  }

  // Do not allow deleting declined rows via revoke so decline cooldowns remain enforced.
  if (String(row.status) === "declined") {
    return { ok: true, removed: false };
  }

  const result = await client.execute({
    sql: `DELETE FROM shopping_list_shares
          WHERE share_id = ? AND status IN ('pending', 'active') AND (owner_id = ? OR member_owner_id = ?)`,
    args: [params.shareId, params.actorOwnerId, params.actorOwnerId],
  });

  return { ok: true, removed: result.rowsAffected > 0 };
}

export interface ListSharedShoppingListsParams {
  ownerId: string;
  cursor?: string;
  weekKey?: string;
}

export async function listSharedShoppingListsForUser(
  client: Client,
  params: ListSharedShoppingListsParams,
): Promise<ListSharedShoppingListsResponse> {
  await Promise.all([ensureSharedShoppingSchema(client), ensureFriendsSchema(client)]);

  const [[ownedRes, pendingRes, activeMemberRes], activeFriendOwnerIds] = await Promise.all([
    client.batch(
      [
        {
          sql: `SELECT share_id, owner_id, member_owner_id, member_email, member_name, owner_name, owner_email, status, created_at, accepted_at
                FROM shopping_list_shares
                WHERE owner_id = ? AND status IN ('pending', 'active')
                ORDER BY created_at ASC`,
          args: [params.ownerId],
        },
        {
          sql: `SELECT share_id, owner_id, member_owner_id, member_email, member_name, owner_name, owner_email, status, created_at, accepted_at
                FROM shopping_list_shares
                WHERE member_owner_id = ? AND status = 'pending'
                ORDER BY created_at ASC`,
          args: [params.ownerId],
        },
        {
          sql: `SELECT share_id, owner_id, member_owner_id, member_email, member_name, owner_name, owner_email, status, created_at, accepted_at
                FROM shopping_list_shares
                WHERE member_owner_id = ? AND status = 'active'
                ORDER BY created_at ASC`,
          args: [params.ownerId],
        },
      ],
      "read",
    ),
    listActiveFriendOwnerIds(client, params.ownerId),
  ]);

  const ownedMembers: SharedShoppingMember[] = (ownedRes?.rows ?? []).map((row) =>
    rowToMember(row, activeFriendOwnerIds),
  );
  const pendingInvites: SharedShoppingInvite[] = (pendingRes?.rows ?? []).map(rowToInvite);
  const activeMemberships: SharedShoppingInvite[] = (activeMemberRes?.rows ?? []).map(rowToInvite);

  const activeOwnerNames = new Map<string, string>();
  const activeShareIds = new Map<string, string>();
  const memberOwnerIds: string[] = [];
  for (const membership of activeMemberships) {
    if (!activeShareIds.has(membership.ownerId)) {
      memberOwnerIds.push(membership.ownerId);
    }
    activeShareIds.set(membership.ownerId, membership.shareId);
    if (membership.ownerName) {
      activeOwnerNames.set(membership.ownerId, membership.ownerName);
    }
  }

  const allVisibleOwnerIds = [params.ownerId, ...memberOwnerIds];
  const statePlaceholders = allVisibleOwnerIds.map(() => "?").join(", ");
  const ownerStateRes = await client.execute({
    sql: `SELECT owner_id, active_week_key
          FROM shared_shopping_owner_state
          WHERE owner_id IN (${statePlaceholders})`,
    args: allVisibleOwnerIds,
  });

  const activeWeekByOwner = new Map<string, string>();
  for (const row of ownerStateRes.rows) {
    const wk = optionalNonEmptyString(row.active_week_key);
    if (wk) {
      activeWeekByOwner.set(String(row.owner_id), wk);
    }
  }

  const listQueries: InStatement[] = [];

  // 1. Caller's own list: honor explicit weekKey if provided, otherwise use active_week_key / latest.
  if (params.weekKey) {
    listQueries.push({
      sql: `SELECT owner_id, week_key, range_start, range_end, rev, snapshot_json, recent_activity_json, updated_at
            FROM shared_shopping_lists
            WHERE owner_id = ? AND week_key = ?
            LIMIT 1`,
      args: [params.ownerId, params.weekKey],
    });
  } else {
    const ownActiveWeek = activeWeekByOwner.get(params.ownerId);
    if (ownActiveWeek) {
      listQueries.push({
        sql: `SELECT owner_id, week_key, range_start, range_end, rev, snapshot_json, recent_activity_json, updated_at
              FROM shared_shopping_lists
              WHERE owner_id = ?
              ORDER BY CASE WHEN week_key = ? THEN 0 ELSE 1 END, updated_at DESC
              LIMIT 1`,
        args: [params.ownerId, ownActiveWeek],
      });
    } else {
      listQueries.push({
        sql: `SELECT owner_id, week_key, range_start, range_end, rev, snapshot_json, recent_activity_json, updated_at
              FROM shared_shopping_lists
              WHERE owner_id = ?
              ORDER BY updated_at DESC
              LIMIT 1`,
        args: [params.ownerId],
      });
    }
  }

  // 2. Each active membership: ALWAYS fetch that owner's active week (or latest), NEVER filtered by viewer's weekKey.
  for (const sharedOwnerId of memberOwnerIds) {
    const activeWeek = activeWeekByOwner.get(sharedOwnerId);
    if (activeWeek) {
      listQueries.push({
        sql: `SELECT owner_id, week_key, range_start, range_end, rev, snapshot_json, recent_activity_json, updated_at
              FROM shared_shopping_lists
              WHERE owner_id = ?
              ORDER BY CASE WHEN week_key = ? THEN 0 ELSE 1 END, updated_at DESC
              LIMIT 1`,
        args: [sharedOwnerId, activeWeek],
      });
    } else {
      listQueries.push({
        sql: `SELECT owner_id, week_key, range_start, range_end, rev, snapshot_json, recent_activity_json, updated_at
              FROM shared_shopping_lists
              WHERE owner_id = ?
              ORDER BY updated_at DESC
              LIMIT 1`,
        args: [sharedOwnerId],
      });
    }
  }

  const listResults = listQueries.length > 0 ? await client.batch(listQueries, "read") : [];

  let maxRev = 0;
  const envelopes: SharedShoppingListEnvelope[] = [];

  for (const res of listResults) {
    const row = res?.rows[0];
    if (!row) continue;

    const rev = Number(row.rev) || 0;
    if (rev > maxRev) {
      maxRev = rev;
    }
    const rowOwnerId = String(row.owner_id);
    const role: "owner" | "member" = rowOwnerId === params.ownerId ? "owner" : "member";
    const snapshot = parseSnapshotJson(row.snapshot_json);
    const ownerName = snapshot?.ownerName ?? activeOwnerNames.get(rowOwnerId);
    const shareId = role === "member" ? activeShareIds.get(rowOwnerId) : undefined;

    envelopes.push({
      ...(shareId !== undefined ? { shareId } : {}),
      ownerId: rowOwnerId,
      ...(ownerName !== undefined ? { ownerName } : {}),
      role,
      weekKey: String(row.week_key),
      rangeStart: String(row.range_start),
      rangeEnd: String(row.range_end),
      rev,
      updatedAt: String(row.updated_at),
      snapshot,
      recentActivity: parseActivityList(row.recent_activity_json),
    });
  }

  envelopes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const cursor = computeSharedShoppingCursor({
    envelopes,
    ownedMembers,
    pendingInvites,
    activeMemberships,
  });

  if (params.cursor !== undefined && params.cursor === cursor) {
    return {
      ok: true,
      unchanged: true,
      cursor,
      maxRev,
      ownedMembers: [],
      pendingInvites: [],
      activeMemberships: [],
      lists: [],
    };
  }

  return {
    ok: true,
    unchanged: false,
    cursor,
    maxRev,
    ownedMembers,
    pendingInvites,
    activeMemberships,
    lists: envelopes,
  };
}

export interface PublishOwnerShoppingListSnapshotParams {
  ownerId: string;
  ownerName?: string;
  weekKey: string;
  rangeStart: string;
  rangeEnd: string;
  snapshot: SharedShoppingSnapshotPayload;
  nowIso?: string;
}

export interface PublishOwnerShoppingListSnapshotResult {
  ok: true;
  rev: number;
  updatedAt: string;
  snapshot: SharedShoppingSnapshotPayload;
}

export async function publishOwnerShoppingListSnapshot(
  client: Client,
  params: PublishOwnerShoppingListSnapshotParams,
): Promise<PublishOwnerShoppingListSnapshotResult> {
  await ensureSharedShoppingSchema(client);

  const nowIso = params.nowIso ?? new Date().toISOString();
  const parsedIncoming = SharedShoppingSnapshotPayloadSchema.parse(params.snapshot);
  const ownerName = optionalNonEmptyString(params.ownerName) ?? parsedIncoming.ownerName;
  const normalizedIncoming: SharedShoppingSnapshotPayload = clampSnapshotTimestampsToNow(
    {
      ...parsedIncoming,
      weekKey: params.weekKey,
      rangeStart: params.rangeStart,
      rangeEnd: params.rangeEnd,
      ...(ownerName !== undefined ? { ownerName } : {}),
    },
    nowIso,
  );

  const tx = await client.transaction("write");
  try {
    const existingRes = await tx.execute({
      sql: `SELECT range_start, range_end, rev, snapshot_json, recent_activity_json
            FROM shared_shopping_lists
            WHERE owner_id = ? AND week_key = ?
            LIMIT 1`,
      args: [params.ownerId, params.weekKey],
    });

    const existingRow = existingRes.rows[0];
    let mergedSnapshot = normalizedIncoming;
    let nextRev = 1;
    let recentActivityJson = "[]";

    if (existingRow) {
      nextRev = (Number(existingRow.rev) || 0) + 1;
      const sameRange =
        String(existingRow.range_start) === params.rangeStart && String(existingRow.range_end) === params.rangeEnd;
      const existingSnapshot = parseSnapshotJson(existingRow.snapshot_json);
      if (existingSnapshot) {
        mergedSnapshot = mergeCollaboratorMutationsIntoOwnerSnapshot(
          existingSnapshot,
          normalizedIncoming,
          params.ownerId,
          sameRange,
        );
      }
      if (sameRange) {
        recentActivityJson =
          typeof existingRow.recent_activity_json === "string" ? existingRow.recent_activity_json : "[]";
      }
    }

    const serializedSnapshot = serializeSnapshotWithinLimit(mergedSnapshot);

    await tx.batch([
      {
        sql: `INSERT INTO shared_shopping_lists (
                owner_id, week_key, range_start, range_end, rev, snapshot_json, recent_activity_json, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(owner_id, week_key) DO UPDATE SET
                range_start = excluded.range_start,
                range_end = excluded.range_end,
                rev = excluded.rev,
                snapshot_json = excluded.snapshot_json,
                recent_activity_json = excluded.recent_activity_json,
                updated_at = excluded.updated_at`,
        args: [
          params.ownerId,
          params.weekKey,
          params.rangeStart,
          params.rangeEnd,
          nextRev,
          serializedSnapshot,
          recentActivityJson,
          nowIso,
        ],
      },
      {
        sql: `INSERT INTO shared_shopping_owner_state (owner_id, active_week_key, updated_at)
              VALUES (?, ?, ?)
              ON CONFLICT(owner_id) DO UPDATE SET
                active_week_key = excluded.active_week_key,
                updated_at = excluded.updated_at`,
        args: [params.ownerId, params.weekKey, nowIso],
      },
    ]);

    await tx.commit();
    return {
      ok: true,
      rev: nextRev,
      updatedAt: nowIso,
      snapshot: mergedSnapshot,
    };
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

export interface ApplySharedShoppingMutationParams {
  listOwnerId: string;
  actorOwnerId: string;
  actorName?: string;
  weekKey: string;
  rangeStart: string;
  rangeEnd: string;
  mutation: SharedShoppingMutation;
  nowIso?: string;
}

export async function applySharedShoppingMutation(
  client: Client,
  params: ApplySharedShoppingMutationParams,
): Promise<MutateSharedShoppingListResponse> {
  await ensureSharedShoppingSchema(client);

  const isOwner = params.actorOwnerId === params.listOwnerId;
  if (params.mutation.type === "reset-checks" && !isOwner) {
    throw new ForbiddenShareError("Only the list owner can reset checks");
  }

  const nowIso = params.nowIso ?? new Date().toISOString();
  const tx = await client.transaction("write");
  try {
    if (!isOwner) {
      const accessRes = await tx.execute({
        sql: `SELECT 1
              FROM shopping_list_shares
              WHERE owner_id = ? AND member_owner_id = ? AND status = 'active'
              LIMIT 1`,
        args: [params.listOwnerId, params.actorOwnerId],
      });
      if (accessRes.rows.length === 0) {
        throw new ForbiddenShareError("Not authorized to mutate this shared shopping list");
      }
    }

    const listRes = await tx.execute({
      sql: `SELECT range_start, range_end, rev, snapshot_json, recent_activity_json, updated_at
            FROM shared_shopping_lists
            WHERE owner_id = ? AND week_key = ?
            LIMIT 1`,
      args: [params.listOwnerId, params.weekKey],
    });

    const row = listRes.rows[0];
    if (!row) {
      throw new NotFoundShareError("Shared shopping list not found for this week");
    }

    const currentSnapshot = parseSnapshotJson(row.snapshot_json);
    if (!currentSnapshot) {
      throw new NotFoundShareError("Shared shopping list snapshot is invalid");
    }

    if (
      String(row.range_start) !== params.rangeStart ||
      String(row.range_end) !== params.rangeEnd ||
      currentSnapshot.rangeStart !== params.rangeStart ||
      currentSnapshot.rangeEnd !== params.rangeEnd
    ) {
      throw new RangeMismatchShareError();
    }

    const currentRev = Number(row.rev) || 0;
    const currentUpdatedAt = String(row.updated_at);
    const actorName = optionalNonEmptyString(params.actorName);

    const mutationResult = applySharedShoppingMutationToSnapshot(
      currentSnapshot,
      params.mutation,
      {
        ownerId: params.actorOwnerId,
        ...(actorName !== undefined ? { name: actorName } : {}),
      },
      { nowIso },
    );

    if (!mutationResult.applied) {
      await tx.commit();
      return {
        ok: true,
        rev: currentRev,
        updatedAt: currentUpdatedAt,
        snapshot: currentSnapshot,
      };
    }

    const serializedSnapshot = serializeSnapshotWithinLimit(mutationResult.snapshot);
    const nextRev = currentRev + 1;
    const existingActivity = parseActivityList(row.recent_activity_json);
    const nextActivity = mutationResult.activityEvent
      ? [...existingActivity, mutationResult.activityEvent].slice(-MAX_RECENT_ACTIVITY_EVENTS)
      : existingActivity;

    await tx.execute({
      sql: `UPDATE shared_shopping_lists
            SET rev = ?, snapshot_json = ?, recent_activity_json = ?, updated_at = ?
            WHERE owner_id = ? AND week_key = ?`,
      args: [nextRev, serializedSnapshot, JSON.stringify(nextActivity), nowIso, params.listOwnerId, params.weekKey],
    });

    await tx.commit();
    return {
      ok: true,
      rev: nextRev,
      updatedAt: nowIso,
      snapshot: mutationResult.snapshot,
      ...(mutationResult.activityEvent !== undefined ? { activityEvent: mutationResult.activityEvent } : {}),
    };
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

export async function getShoppingShareMemberOwnerId(client: Client, shareId: string): Promise<string | null> {
  await ensureSharedShoppingSchema(client);
  const res = await client.execute({
    sql: `SELECT member_owner_id FROM shopping_list_shares WHERE share_id = ? LIMIT 1`,
    args: [shareId],
  });
  const raw = res.rows[0]?.member_owner_id;
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}
