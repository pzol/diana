import { z } from "zod";
import { DateKeySchema } from "./schemas";
import type { DateKey } from "./schemas";
import {
  IsoDateTimeSchema,
  ShoppingAcquiredRecordSchema,
  ShoppingAddedMealSchema,
  ShoppingAisleSchema,
  ShoppingDismissedRecordSchema,
  ShoppingItemMealContributionSchema,
  ShoppingItemStatusSchema,
  ShoppingManualItemSchema,
  buildShoppingItemKey,
  buildShoppingMealGroups,
  clampTimestampToNow,
  compareTimestamps,
  formatGramsWithUnit,
  inferShoppingAisle,
  isCookedFoodLabel,
  isFoldableManualItem,
  isTimestampBefore,
  roundTwo,
} from "./shoppingList";
import type {
  ShoppingAcquiredRecord,
  ShoppingAddedMeal,
  ShoppingAisle,
  ShoppingDismissedRecord,
  ShoppingHiddenItem,
  ShoppingItemMealContribution,
  ShoppingItemStatus,
  ShoppingManualItem,
} from "./shoppingList";

// ---------------------------------------------------------------------------
// Sharing & Live Sync Schemas
// ---------------------------------------------------------------------------

export const ShoppingShareStatusSchema = z.enum(["pending", "active"]);
export type ShoppingShareStatus = z.infer<typeof ShoppingShareStatusSchema>;

export const SharedShoppingMemberSchema = z.object({
  shareId: z.string().min(1).max(200),
  ownerId: z.string().min(1).max(200),
  memberOwnerId: z.string().min(1).max(200).optional(),
  memberEmailMasked: z.string().min(1).max(200),
  memberName: z.string().min(1).max(200).optional(),
  status: ShoppingShareStatusSchema,
  createdAt: z.string().min(1).max(100),
  acceptedAt: z.string().min(1).max(100).optional(),
});
export type SharedShoppingMember = z.infer<typeof SharedShoppingMemberSchema>;

export const SharedShoppingInviteSchema = z.object({
  shareId: z.string().min(1).max(200),
  ownerId: z.string().min(1).max(200),
  ownerName: z.string().min(1).max(200).optional(),
  ownerEmailMasked: z.string().min(1).max(200),
  status: ShoppingShareStatusSchema,
  createdAt: z.string().min(1).max(100),
});
export type SharedShoppingInvite = z.infer<typeof SharedShoppingInviteSchema>;

export const SharedShoppingActorSchema = z.object({
  ownerId: z.string().min(1).max(200),
  name: z.string().min(1).max(200).optional(),
});
export type SharedShoppingActor = z.infer<typeof SharedShoppingActorSchema>;

export const SharedShoppingActivityKindSchema = z.enum([
  "checked",
  "unchecked",
  "added-item",
  "removed-item",
  "updated-item",
  "added-meal",
  "removed-meal",
  "dismissed",
  "restored",
  "reset",
]);
export type SharedShoppingActivityKind = z.infer<typeof SharedShoppingActivityKindSchema>;

export const SharedShoppingActivityEventSchema = z.object({
  id: z.string().min(1).max(300),
  actorOwnerId: z.string().min(1).max(200),
  actorName: z.string().min(1).max(200).optional(),
  kind: SharedShoppingActivityKindSchema,
  itemName: z.string().min(1).max(200),
  needsMore: z.boolean().optional(),
  createdAt: z.string().min(1).max(100),
});
export type SharedShoppingActivityEvent = z.infer<typeof SharedShoppingActivityEventSchema>;

export const SharedShoppingSnapshotItemSchema = z.object({
  key: z.string().min(1).max(200),
  foodId: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(200),
  aisle: ShoppingAisleSchema,
  requiredGrams: z.number().min(0),
  requiredLabel: z.string().min(1).max(200),
  countablePieces: z.number().min(0).optional(),
  hasMixedUnknownUnits: z.boolean(),
  isCooked: z.boolean(),
  mealCount: z.number().int().min(0),
  plannedGrams: z.number().min(0),
  addedMealGrams: z.number().min(0),
  manualAddedGrams: z.number().min(0).optional(),
  addedMealCount: z.number().int().min(0),
  mealContributions: z.array(ShoppingItemMealContributionSchema).max(100),
  acquiredGrams: z.number().min(0),
  acquiredCount: z.number().min(0).optional(),
  status: ShoppingItemStatusSchema,
  deltaGrams: z.number().min(0).optional(),
  spareGrams: z.number().min(0).optional(),
  statusNote: z.string().min(1).max(300).optional(),
  checkedByOwnerId: z.string().min(1).max(200).optional(),
  checkedByName: z.string().min(1).max(200).optional(),
});
export type SharedShoppingSnapshotItem = z.infer<typeof SharedShoppingSnapshotItemSchema>;

export const ShoppingMealGroupItemSchema = z.object({
  key: z.string().min(1).max(200),
  foodId: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(200),
  aisle: ShoppingAisleSchema,
  grams: z.number().min(0),
  requiredLabel: z.string().min(1).max(200),
  totalRequiredGrams: z.number().min(0),
  acquiredGrams: z.number().min(0),
  checked: z.boolean(),
  partialAcquiredGrams: z.number().min(0).optional(),
  status: ShoppingItemStatusSchema,
  checkedByOwnerId: z.string().min(1).max(200).optional(),
  checkedByName: z.string().min(1).max(200).optional(),
  isCooked: z.boolean(),
});

export const ShoppingMealGroupSchema = z.object({
  id: z.string().min(1).max(200),
  sourceKind: z.enum(["week-plan", "added-meal"]),
  sourceId: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  subtitle: z.string().min(1).max(300),
  multiplierLabel: z.string().min(1).max(200).optional(),
  addedByName: z.string().min(1).max(200).optional(),
  items: z.array(ShoppingMealGroupItemSchema).max(500),
  totalItems: z.number().int().min(0),
  boughtCount: z.number().int().min(0),
  toBuyCount: z.number().int().min(0),
});

export const ShoppingHiddenItemSchema = z.object({
  key: z.string().min(1).max(200),
  foodId: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(200),
  aisle: ShoppingAisleSchema,
  requiredGrams: z.number().min(0),
  requiredLabel: z.string().min(1).max(200),
  reason: z.enum(["already-have", "removed"]),
  plannedGrams: z.number().min(0).optional(),
  addedMealGrams: z.number().min(0).optional(),
  addedMealCount: z.number().int().min(0).optional(),
  mealContributions: z.array(ShoppingItemMealContributionSchema).max(100).optional(),
  dismissedByOwnerId: z.string().min(1).max(200).optional(),
  dismissedByName: z.string().min(1).max(200).optional(),
  dismissedAt: z.string().min(1).max(100),
});

export const ShoppingRecipeBatchCandidateSchema = z.object({
  recipeKey: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  plannedServings: z.number().min(0),
  recipeServingsTotal: z.number().positive(),
  fullBatchesCount: z.number().int().min(1),
  fullBatchServings: z.number().positive(),
  isRoundedUp: z.boolean(),
});

export const SharedShoppingTombstonesSchema = z.object({
  unacquiredAtByKey: z.record(z.string().min(1).max(200), IsoDateTimeSchema).optional(),
  removedManualItemIds: z.record(z.string().min(1).max(200), IsoDateTimeSchema).optional(),
  removedMealIds: z.record(z.string().min(1).max(200), IsoDateTimeSchema).optional(),
  removedAddedMealIngredients: z.record(z.string().min(1).max(400), IsoDateTimeSchema).optional(),
  restoredItemKeys: z.record(z.string().min(1).max(200), IsoDateTimeSchema).optional(),
});
export type SharedShoppingTombstones = z.infer<typeof SharedShoppingTombstonesSchema>;

export const SharedShoppingSnapshotPayloadSchema = z.object({
  weekKey: DateKeySchema,
  rangeStart: DateKeySchema,
  rangeEnd: DateKeySchema,
  ownerName: z.string().min(1).max(200).optional(),
  items: z.array(SharedShoppingSnapshotItemSchema).max(1000),
  noLongerNeeded: z.array(SharedShoppingSnapshotItemSchema).max(1000),
  mealGroups: z.array(ShoppingMealGroupSchema).max(200),
  hiddenItems: z.array(ShoppingHiddenItemSchema).max(1000).optional(),
  recipeBatches: z.array(ShoppingRecipeBatchCandidateSchema).max(100),
  addedMeals: z.array(ShoppingAddedMealSchema).max(100),
  manualItems: z.array(ShoppingManualItemSchema).max(500),
  acquiredByKey: z.record(z.string().min(1).max(200), ShoppingAcquiredRecordSchema),
  dismissedByKey: z.record(z.string().min(1).max(200), ShoppingDismissedRecordSchema),
  aisleOverrides: z.record(z.string().min(1).max(200), ShoppingAisleSchema),
  tombstones: SharedShoppingTombstonesSchema.optional(),
});
export type SharedShoppingSnapshotPayload = z.infer<typeof SharedShoppingSnapshotPayloadSchema>;

// ---------------------------------------------------------------------------
// Collaborative Mutations
// ---------------------------------------------------------------------------

export const SharedShoppingMutationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("set-acquired"),
    itemKey: z.string().min(1).max(200),
    grams: z.number().min(0),
    count: z.number().min(0).optional(),
    name: z.string().min(1).max(200),
    aisle: ShoppingAisleSchema.optional(),
    mealSourceKey: z.string().min(1).max(200).optional(),
    coveredDates: z.array(DateKeySchema).max(31).optional(),
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("unacquire"),
    itemKey: z.string().min(1).max(200),
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("add-manual-item"),
    item: ShoppingManualItemSchema,
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("toggle-manual-item"),
    itemId: z.string().min(1).max(200),
    checked: z.boolean(),
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("update-manual-item"),
    itemId: z.string().min(1).max(200),
    grams: z.number().min(0).optional(),
    count: z.number().min(0).optional(),
    quantityLabel: z.string().min(1).max(200).optional(),
    aisle: ShoppingAisleSchema.optional(),
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("remove-manual-item"),
    itemId: z.string().min(1).max(200),
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("add-meal"),
    meal: ShoppingAddedMealSchema,
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("remove-meal"),
    mealId: z.string().min(1).max(200),
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("remove-added-portion"),
    itemKey: z.string().min(1).max(200),
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("dismiss-item"),
    record: ShoppingDismissedRecordSchema,
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("restore-item"),
    itemKey: z.string().min(1).max(200),
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("set-aisle-override"),
    overrideKey: z.string().min(1).max(200),
    aisle: ShoppingAisleSchema,
    updatedAt: IsoDateTimeSchema,
  }),
  z.object({
    type: z.literal("reset-checks"),
    updatedAt: IsoDateTimeSchema,
  }),
]);
export type SharedShoppingMutation = z.infer<typeof SharedShoppingMutationSchema>;

// ---------------------------------------------------------------------------
// API Request & Response Schemas
// ---------------------------------------------------------------------------

export const InviteShoppingMemberRequestSchema = z.union([
  z.object({
    email: z.string().email().max(320),
    friendOwnerId: z.undefined().optional(),
  }),
  z.object({
    email: z.undefined().optional(),
    friendOwnerId: z.string().trim().min(1).max(200),
  }),
]);
export type InviteShoppingMemberRequest = z.infer<typeof InviteShoppingMemberRequestSchema>;

export const InviteShoppingMemberResponseSchema = z.object({
  ok: z.boolean(),
  status: z.enum(["invited", "already-shared", "not-registered"]),
  member: SharedShoppingMemberSchema.optional(),
  emailMasked: z.string().min(1).max(200).optional(),
});
export type InviteShoppingMemberResponse = z.infer<typeof InviteShoppingMemberResponseSchema>;

export const RespondShoppingInviteRequestSchema = z.object({
  action: z.enum(["accept", "decline"]),
});
export type RespondShoppingInviteRequest = z.infer<typeof RespondShoppingInviteRequestSchema>;

export const RespondShoppingInviteResponseSchema = z.object({
  ok: z.boolean(),
  status: z.enum(["accepted", "declined"]),
  shareId: z.string().min(1).max(200),
});
export type RespondShoppingInviteResponse = z.infer<typeof RespondShoppingInviteResponseSchema>;

export const SharedShoppingListEnvelopeSchema = z.object({
  shareId: z.string().min(1).max(200).optional(),
  ownerId: z.string().min(1).max(200),
  ownerName: z.string().min(1).max(200).optional(),
  role: z.enum(["owner", "member"]),
  weekKey: DateKeySchema,
  rangeStart: DateKeySchema,
  rangeEnd: DateKeySchema,
  rev: z.number().int().min(0),
  updatedAt: z.string().min(1).max(100),
  snapshot: SharedShoppingSnapshotPayloadSchema.nullable(),
  recentActivity: z.array(SharedShoppingActivityEventSchema).max(50),
});
export type SharedShoppingListEnvelope = z.infer<typeof SharedShoppingListEnvelopeSchema>;

export const ListSharedShoppingListsResponseSchema = z.object({
  ok: z.boolean(),
  unchanged: z.boolean().optional(),
  cursor: z.string().max(500),
  maxRev: z.number().int().min(0).optional(),
  ownedMembers: z.array(SharedShoppingMemberSchema).max(100),
  pendingInvites: z.array(SharedShoppingInviteSchema).max(100),
  activeMemberships: z.array(SharedShoppingInviteSchema).max(100),
  lists: z.array(SharedShoppingListEnvelopeSchema).max(100),
});
export type ListSharedShoppingListsResponse = z.infer<typeof ListSharedShoppingListsResponseSchema>;

export const PublishSharedShoppingSnapshotRequestSchema = z.object({
  weekKey: DateKeySchema,
  rangeStart: DateKeySchema,
  rangeEnd: DateKeySchema,
  snapshot: SharedShoppingSnapshotPayloadSchema,
});
export type PublishSharedShoppingSnapshotRequest = z.infer<typeof PublishSharedShoppingSnapshotRequestSchema>;

export const PublishSharedShoppingSnapshotResponseSchema = z.object({
  ok: z.boolean(),
  rev: z.number().int().min(0),
  updatedAt: z.string().min(1).max(100),
  snapshot: SharedShoppingSnapshotPayloadSchema,
});
export type PublishSharedShoppingSnapshotResponse = z.infer<typeof PublishSharedShoppingSnapshotResponseSchema>;

export const MutateSharedShoppingListRequestSchema = z.object({
  weekKey: DateKeySchema,
  rangeStart: DateKeySchema,
  rangeEnd: DateKeySchema,
  mutation: SharedShoppingMutationSchema,
});
export type MutateSharedShoppingListRequest = z.infer<typeof MutateSharedShoppingListRequestSchema>;

export const MutateSharedShoppingListResponseSchema = z.object({
  ok: z.boolean(),
  rev: z.number().int().min(0),
  updatedAt: z.string().min(1).max(100),
  snapshot: SharedShoppingSnapshotPayloadSchema,
  activityEvent: SharedShoppingActivityEventSchema.optional(),
});
export type MutateSharedShoppingListResponse = z.infer<typeof MutateSharedShoppingListResponseSchema>;

// ---------------------------------------------------------------------------
// Pure Helpers
// ---------------------------------------------------------------------------

const QUANTITY_TOLERANCE_GRAMS = 1;

/**
 * Masks an email address for display (e.g. `anna@example.com` -> `a•••@example.com`).
 */
export function maskEmailForDisplay(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0 || atIndex === trimmed.length - 1) {
    return "•••";
  }
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  const firstChar = local[0] ?? "";
  return `${firstChar}•••@${domain}`;
}

function unionDateKeys(a: readonly DateKey[] | undefined, b: readonly DateKey[] | undefined): DateKey[] | undefined {
  if (!a?.length && !b?.length) return undefined;
  const set = new Set<DateKey>();
  for (const d of a ?? []) set.add(d);
  for (const d of b ?? []) set.add(d);
  return Array.from(set).sort();
}

function resolveSnapshotItemAisle(
  key: string,
  foodId: string | undefined,
  name: string,
  aisleOverrides: Readonly<Record<string, ShoppingAisle>>,
  fallback?: ShoppingAisle,
): ShoppingAisle {
  if (Object.hasOwn(aisleOverrides, key)) {
    const byKey = aisleOverrides[key];
    if (byKey) return byKey;
  }
  if (foodId && Object.hasOwn(aisleOverrides, foodId)) {
    const byFood = aisleOverrides[foodId];
    if (byFood) return byFood;
  }
  if (fallback) return fallback;
  return inferShoppingAisle(name);
}

function recomputeItemStatus(
  item: SharedShoppingSnapshotItem,
  acquired: ShoppingAcquiredRecord | undefined,
): SharedShoppingSnapshotItem {
  const acquiredGrams = acquired ? roundTwo(Math.max(0, acquired.grams)) : 0;
  const acquiredCount = acquired?.count !== undefined ? roundTwo(Math.max(0, acquired.count)) : undefined;
  const hasAcquired = acquired !== undefined && (acquiredGrams > 0 || (acquiredCount ?? 0) > 0);

  let status: ShoppingItemStatus;
  let deltaGrams: number | undefined;
  let spareGrams: number | undefined;
  let statusNote: string | undefined;

  if (!hasAcquired) {
    status = "to-buy";
  } else if (item.requiredGrams > acquiredGrams + QUANTITY_TOLERANCE_GRAMS) {
    status = "need-more";
    deltaGrams = roundTwo(item.requiredGrams - acquiredGrams);
    statusNote = `Bought ${formatGramsWithUnit(acquiredGrams)} · Need +${formatGramsWithUnit(deltaGrams)} more`;
  } else {
    status = "acquired";
    if (acquiredGrams - item.requiredGrams > QUANTITY_TOLERANCE_GRAMS) {
      spareGrams = roundTwo(acquiredGrams - item.requiredGrams);
      statusNote = `${formatGramsWithUnit(spareGrams)} spare`;
    } else {
      statusNote = `${formatGramsWithUnit(acquiredGrams)} bought`;
    }
  }

  return {
    key: item.key,
    ...(item.foodId !== undefined ? { foodId: item.foodId } : {}),
    name: item.name,
    aisle: item.aisle,
    requiredGrams: item.requiredGrams,
    requiredLabel: item.requiredLabel,
    ...(item.countablePieces !== undefined ? { countablePieces: item.countablePieces } : {}),
    hasMixedUnknownUnits: item.hasMixedUnknownUnits,
    isCooked: item.isCooked,
    mealCount: item.mealCount,
    plannedGrams: item.plannedGrams,
    addedMealGrams: item.addedMealGrams,
    ...(item.manualAddedGrams !== undefined && item.manualAddedGrams > 0
      ? { manualAddedGrams: item.manualAddedGrams }
      : {}),
    addedMealCount: item.addedMealCount,
    mealContributions: item.mealContributions,
    acquiredGrams,
    ...(acquiredCount !== undefined ? { acquiredCount } : {}),
    status,
    ...(deltaGrams !== undefined ? { deltaGrams } : {}),
    ...(spareGrams !== undefined ? { spareGrams } : {}),
    ...(statusNote !== undefined ? { statusNote } : {}),
    ...(hasAcquired && acquired.checkedByOwnerId !== undefined ? { checkedByOwnerId: acquired.checkedByOwnerId } : {}),
    ...(hasAcquired && acquired.checkedByName !== undefined ? { checkedByName: acquired.checkedByName } : {}),
  };
}

function makeActivityEvent(
  actor: SharedShoppingActor,
  kind: SharedShoppingActivityKind,
  itemName: string,
  createdAt: string,
  needsMore?: boolean,
): SharedShoppingActivityEvent {
  return {
    id: `${createdAt}:${actor.ownerId}:${kind}:${itemName}`.slice(0, 300),
    actorOwnerId: actor.ownerId,
    ...(actor.name !== undefined ? { actorName: actor.name } : {}),
    kind,
    itemName: itemName.slice(0, 200),
    ...(needsMore !== undefined ? { needsMore } : {}),
    createdAt,
  };
}

function recordTombstone(map: Record<string, string>, key: string, timestamp: string): void {
  const existing = Object.hasOwn(map, key) ? map[key] : undefined;
  if (!existing || isTimestampBefore(existing, timestamp)) {
    map[key] = timestamp;
  }
}

function buildTombstonesPayload(maps: {
  unacquiredAtByKey: Record<string, string>;
  removedManualItemIds: Record<string, string>;
  removedMealIds: Record<string, string>;
  removedAddedMealIngredients: Record<string, string>;
  restoredItemKeys: Record<string, string>;
}): SharedShoppingTombstones | undefined {
  const out: SharedShoppingTombstones = {};
  if (Object.keys(maps.unacquiredAtByKey).length > 0) {
    out.unacquiredAtByKey = maps.unacquiredAtByKey;
  }
  if (Object.keys(maps.removedManualItemIds).length > 0) {
    out.removedManualItemIds = maps.removedManualItemIds;
  }
  if (Object.keys(maps.removedMealIds).length > 0) {
    out.removedMealIds = maps.removedMealIds;
  }
  if (Object.keys(maps.removedAddedMealIngredients).length > 0) {
    out.removedAddedMealIngredients = maps.removedAddedMealIngredients;
  }
  if (Object.keys(maps.restoredItemKeys).length > 0) {
    out.restoredItemKeys = maps.restoredItemKeys;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function moveToNoLongerNeededIfAcquired(
  item: SharedShoppingSnapshotItem,
  acquiredByKey: Readonly<Record<string, ShoppingAcquiredRecord>>,
  noLongerNeeded: SharedShoppingSnapshotItem[],
): void {
  const acquired = Object.hasOwn(acquiredByKey, item.key) ? acquiredByKey[item.key] : undefined;
  if (!acquired || acquired.grams <= 0) return;
  if (noLongerNeeded.some((n) => n.key === item.key)) return;
  noLongerNeeded.push({
    ...item,
    requiredGrams: 0,
    requiredLabel: "0 g",
    mealCount: 0,
    plannedGrams: 0,
    addedMealGrams: 0,
    addedMealCount: 0,
    mealContributions: [],
    acquiredGrams: roundTwo(acquired.grams),
    status: "no-longer-needed",
    statusNote: `No longer needed (${formatGramsWithUnit(acquired.grams)} bought)`,
  });
}

function foldContributionIntoItems(params: {
  items: SharedShoppingSnapshotItem[];
  hiddenItems: ShoppingHiddenItem[];
  noLongerNeeded: SharedShoppingSnapshotItem[];
  acquiredByKey: Readonly<Record<string, ShoppingAcquiredRecord>>;
  dismissedByKey: Readonly<Record<string, ShoppingDismissedRecord>>;
  aisleOverrides: Readonly<Record<string, ShoppingAisle>>;
  key: string;
  foodId?: string;
  name: string;
  grams: number;
  isCooked: boolean;
  fallbackAisle?: ShoppingAisle;
  contribution: ShoppingItemMealContribution;
  isManualItem: boolean;
}): {
  items: SharedShoppingSnapshotItem[];
  hiddenItems: ShoppingHiddenItem[];
  noLongerNeeded: SharedShoppingSnapshotItem[];
  reopened: boolean;
} {
  const itemsByKey = new Map<string, SharedShoppingSnapshotItem>();
  for (const item of params.items) {
    itemsByKey.set(item.key, item);
  }
  const hiddenItems = [...params.hiddenItems];
  let noLongerNeeded = params.noLongerNeeded;
  let reopened = false;

  const ingGrams = roundTwo(params.grams);
  const hiddenIdx = hiddenItems.findIndex((h) => h.key === params.key);
  const dismissed = Object.hasOwn(params.dismissedByKey, params.key) ? params.dismissedByKey[params.key] : undefined;
  let existing = itemsByKey.get(params.key);

  if (!existing && hiddenIdx >= 0) {
    const hidden = hiddenItems[hiddenIdx]!;
    const nextRequired = roundTwo(hidden.requiredGrams + ingGrams);
    const nextHiddenAddedGrams = roundTwo((hidden.addedMealGrams ?? 0) + ingGrams);
    const nextHiddenContribs = [...(hidden.mealContributions ?? []), params.contribution];

    if (dismissed && nextRequired <= dismissed.dismissedRequiredGrams + QUANTITY_TOLERANCE_GRAMS) {
      hiddenItems[hiddenIdx] = {
        ...hidden,
        requiredGrams: nextRequired,
        requiredLabel: `${formatGramsWithUnit(nextRequired)}${params.isCooked ? " cooked" : ""}`,
        addedMealGrams: nextHiddenAddedGrams,
        addedMealCount: (hidden.addedMealCount ?? 0) + (params.isManualItem ? 0 : 1),
        mealContributions: nextHiddenContribs,
      };
      return {
        items: Array.from(itemsByKey.values()),
        hiddenItems,
        noLongerNeeded,
        reopened: false,
      };
    }

    // Resurface from hiddenItems while preserving its stored meal links.
    hiddenItems.splice(hiddenIdx, 1);
    const aisle = resolveSnapshotItemAisle(
      params.key,
      params.foodId ?? hidden.foodId,
      hidden.name,
      params.aisleOverrides,
      hidden.aisle,
    );
    const restoredContribs = hidden.mealContributions ? hidden.mealContributions.map((c) => ({ ...c })) : [];
    const restoredMealCount =
      restoredContribs.length > 0 ? restoredContribs.reduce((sum, c) => sum + c.mealCount, 0) : 1;
    existing = recomputeItemStatus(
      {
        key: params.key,
        ...(params.foodId !== undefined
          ? { foodId: params.foodId }
          : hidden.foodId !== undefined
            ? { foodId: hidden.foodId }
            : {}),
        name: hidden.name,
        aisle,
        requiredGrams: hidden.requiredGrams,
        requiredLabel: hidden.requiredLabel,
        hasMixedUnknownUnits: false,
        isCooked: params.isCooked,
        mealCount: restoredMealCount,
        plannedGrams: hidden.plannedGrams ?? hidden.requiredGrams,
        addedMealGrams: hidden.addedMealGrams ?? 0,
        addedMealCount: hidden.addedMealCount ?? 0,
        mealContributions: restoredContribs,
        acquiredGrams: 0,
        status: "to-buy",
      },
      Object.hasOwn(params.acquiredByKey, params.key) ? params.acquiredByKey[params.key] : undefined,
    );
    itemsByKey.set(params.key, existing);
  }

  if (existing) {
    const wasAcquired = existing.status === "acquired";
    const nextRequired = roundTwo(existing.requiredGrams + ingGrams);
    const nextAddedMealGrams = roundTwo(existing.addedMealGrams + ingGrams);
    const nextManualAddedGrams = params.isManualItem
      ? roundTwo((existing.manualAddedGrams ?? 0) + ingGrams)
      : existing.manualAddedGrams;
    const updated = recomputeItemStatus(
      {
        ...existing,
        requiredGrams: nextRequired,
        requiredLabel: `${formatGramsWithUnit(nextRequired)}${existing.isCooked ? " cooked" : ""}`,
        mealCount: existing.mealCount + 1,
        addedMealGrams: nextAddedMealGrams,
        ...(nextManualAddedGrams !== undefined && nextManualAddedGrams > 0
          ? { manualAddedGrams: nextManualAddedGrams }
          : {}),
        addedMealCount: existing.addedMealCount + (params.isManualItem ? 0 : 1),
        mealContributions: [...existing.mealContributions, params.contribution],
      },
      Object.hasOwn(params.acquiredByKey, params.key) ? params.acquiredByKey[params.key] : undefined,
    );
    if (wasAcquired && updated.status === "need-more") {
      reopened = true;
    }
    itemsByKey.set(params.key, updated);
  } else {
    const acquired = Object.hasOwn(params.acquiredByKey, params.key) ? params.acquiredByKey[params.key] : undefined;
    const aisle = resolveSnapshotItemAisle(
      params.key,
      params.foodId,
      params.name,
      params.aisleOverrides,
      params.fallbackAisle ?? acquired?.aisle,
    );
    const created = recomputeItemStatus(
      {
        key: params.key,
        ...(params.foodId !== undefined ? { foodId: params.foodId } : {}),
        name: params.name,
        aisle,
        requiredGrams: ingGrams,
        requiredLabel: `${formatGramsWithUnit(ingGrams)}${params.isCooked ? " cooked" : ""}`,
        hasMixedUnknownUnits: false,
        isCooked: params.isCooked,
        mealCount: 1,
        plannedGrams: 0,
        addedMealGrams: ingGrams,
        ...(params.isManualItem ? { manualAddedGrams: ingGrams } : {}),
        addedMealCount: params.isManualItem ? 0 : 1,
        mealContributions: [params.contribution],
        acquiredGrams: 0,
        status: "to-buy",
      },
      acquired,
    );
    if (created.status === "need-more") {
      reopened = true;
    }
    itemsByKey.set(params.key, created);
    noLongerNeeded = noLongerNeeded.filter((item) => item.key !== params.key);
  }

  return {
    items: Array.from(itemsByKey.values()),
    hiddenItems,
    noLongerNeeded,
    reopened,
  };
}

function removeAddedItemContribution(params: {
  items: SharedShoppingSnapshotItem[];
  hiddenItems: ShoppingHiddenItem[];
  noLongerNeeded: SharedShoppingSnapshotItem[];
  acquiredByKey: Readonly<Record<string, ShoppingAcquiredRecord>>;
  manualId: string;
}): {
  items: SharedShoppingSnapshotItem[];
  hiddenItems: ShoppingHiddenItem[];
  noLongerNeeded: SharedShoppingSnapshotItem[];
} {
  const noLongerNeeded = [...params.noLongerNeeded];
  const nextItems: SharedShoppingSnapshotItem[] = [];

  for (const item of params.items) {
    const matching = item.mealContributions.filter(
      (c) => c.sourceKind === "added-item" && c.sourceId === params.manualId,
    );
    if (matching.length === 0) {
      nextItems.push(item);
      continue;
    }
    const removedGrams = matching.reduce((sum, c) => sum + c.grams, 0);
    const remaining = item.mealContributions.filter(
      (c) => !(c.sourceKind === "added-item" && c.sourceId === params.manualId),
    );
    const nextRequired = Math.max(0, roundTwo(item.requiredGrams - removedGrams));
    const nextAddedMealGrams = Math.max(0, roundTwo(item.addedMealGrams - removedGrams));
    const nextManualAddedGrams = Math.max(0, roundTwo((item.manualAddedGrams ?? 0) - removedGrams));
    const nextMealCount = Math.max(0, item.mealCount - matching.length);

    if (nextRequired <= 0.5 && remaining.length === 0) {
      moveToNoLongerNeededIfAcquired(item, params.acquiredByKey, noLongerNeeded);
      continue;
    }

    nextItems.push(
      recomputeItemStatus(
        {
          ...item,
          requiredGrams: nextRequired,
          requiredLabel: `${formatGramsWithUnit(nextRequired)}${item.isCooked ? " cooked" : ""}`,
          mealCount: nextMealCount,
          addedMealGrams: nextAddedMealGrams,
          ...(nextManualAddedGrams > 0 ? { manualAddedGrams: nextManualAddedGrams } : { manualAddedGrams: undefined }),
          mealContributions: remaining,
        },
        Object.hasOwn(params.acquiredByKey, item.key) ? params.acquiredByKey[item.key] : undefined,
      ),
    );
  }

  const nextHidden: ShoppingHiddenItem[] = [];
  for (const hidden of params.hiddenItems) {
    const contribs = hidden.mealContributions ?? [];
    const matching = contribs.filter((c) => c.sourceKind === "added-item" && c.sourceId === params.manualId);
    if (matching.length === 0) {
      nextHidden.push(hidden);
      continue;
    }
    const removedGrams = matching.reduce((sum, c) => sum + c.grams, 0);
    const remaining = contribs.filter((c) => !(c.sourceKind === "added-item" && c.sourceId === params.manualId));
    const nextRequired = Math.max(0, roundTwo(hidden.requiredGrams - removedGrams));
    if (nextRequired <= 0.5 && remaining.length === 0) continue;
    nextHidden.push({
      ...hidden,
      requiredGrams: nextRequired,
      requiredLabel: `${formatGramsWithUnit(nextRequired)}${isCookedFoodLabel(hidden.name) ? " cooked" : ""}`,
      addedMealGrams: Math.max(0, roundTwo((hidden.addedMealGrams ?? 0) - removedGrams)),
      mealContributions: remaining,
    });
  }

  return { items: nextItems, hiddenItems: nextHidden, noLongerNeeded };
}

export type ApplySharedShoppingMutationOptions = {
  nowIso?: string;
};

export type ApplySharedShoppingMutationResult = {
  snapshot: SharedShoppingSnapshotPayload;
  applied: boolean;
  activityEvent?: SharedShoppingActivityEvent;
};

/**
 * Pure, deterministic state transition for applying a collaborative mutation to a
 * shared shopping list snapshot with per-item LWW timestamp guards, tombstones,
 * and server-side actor attribution enforcement.
 */
export function applySharedShoppingMutationToSnapshot(
  snapshot: SharedShoppingSnapshotPayload,
  mutation: SharedShoppingMutation,
  actor: SharedShoppingActor,
  options?: ApplySharedShoppingMutationOptions,
): ApplySharedShoppingMutationResult {
  const effectiveUpdatedAt = options?.nowIso
    ? clampTimestampToNow(mutation.updatedAt, options.nowIso)
    : mutation.updatedAt;

  const acquiredByKey: Record<string, ShoppingAcquiredRecord> = {};
  for (const [k, v] of Object.entries(snapshot.acquiredByKey)) {
    if (!Object.hasOwn(snapshot.acquiredByKey, k)) continue;
    acquiredByKey[k] = {
      ...v,
      ...(v.coveredDates !== undefined ? { coveredDates: [...v.coveredDates] } : {}),
      ...(v.acquiredByMealSource !== undefined ? { acquiredByMealSource: { ...v.acquiredByMealSource } } : {}),
    };
  }

  const dismissedByKey: Record<string, ShoppingDismissedRecord> = {};
  for (const [k, v] of Object.entries(snapshot.dismissedByKey)) {
    if (!Object.hasOwn(snapshot.dismissedByKey, k)) continue;
    dismissedByKey[k] = {
      ...v,
      ...(v.mealContributions !== undefined ? { mealContributions: v.mealContributions.map((c) => ({ ...c })) } : {}),
    };
  }

  const aisleOverrides: Record<string, ShoppingAisle> = { ...snapshot.aisleOverrides };
  const unacquiredAtByKey: Record<string, string> = { ...(snapshot.tombstones?.unacquiredAtByKey ?? {}) };
  const removedManualItemIds: Record<string, string> = { ...(snapshot.tombstones?.removedManualItemIds ?? {}) };
  const removedMealIds: Record<string, string> = { ...(snapshot.tombstones?.removedMealIds ?? {}) };
  const removedAddedMealIngredients: Record<string, string> = {
    ...(snapshot.tombstones?.removedAddedMealIngredients ?? {}),
  };
  const restoredItemKeys: Record<string, string> = { ...(snapshot.tombstones?.restoredItemKeys ?? {}) };

  let items: SharedShoppingSnapshotItem[] = snapshot.items.map((item) => ({
    ...item,
    mealContributions: item.mealContributions.map((c) => ({ ...c })),
  }));
  let noLongerNeeded: SharedShoppingSnapshotItem[] = snapshot.noLongerNeeded.map((item) => ({ ...item }));
  let hiddenItems: ShoppingHiddenItem[] = (snapshot.hiddenItems ?? []).map((item) => ({
    ...item,
    ...(item.mealContributions !== undefined
      ? { mealContributions: item.mealContributions.map((c) => ({ ...c })) }
      : {}),
  }));
  let manualItems: ShoppingManualItem[] = snapshot.manualItems.map((item) => ({ ...item }));
  let addedMeals: ShoppingAddedMeal[] = snapshot.addedMeals.map((meal) => ({
    ...meal,
    ingredients: meal.ingredients.map((i) => ({ ...i })),
  }));

  let activityEvent: SharedShoppingActivityEvent | undefined;

  switch (mutation.type) {
    case "set-acquired": {
      const existing = Object.hasOwn(acquiredByKey, mutation.itemKey) ? acquiredByKey[mutation.itemKey] : undefined;
      if (existing && isTimestampBefore(effectiveUpdatedAt, existing.updatedAt)) {
        return { snapshot, applied: false };
      }
      const unacquiredAt = Object.hasOwn(unacquiredAtByKey, mutation.itemKey)
        ? unacquiredAtByKey[mutation.itemKey]
        : undefined;
      if (unacquiredAt && isTimestampBefore(effectiveUpdatedAt, unacquiredAt)) {
        return { snapshot, applied: false };
      }

      const nextGrams = roundTwo(mutation.grams);
      const nextCount = mutation.count !== undefined ? roundTwo(mutation.count) : undefined;

      // Setting grams (and count) to 0 acts as an explicit unacquire.
      if (nextGrams <= 0 && (nextCount ?? 0) <= 0) {
        delete acquiredByKey[mutation.itemKey];
        recordTombstone(unacquiredAtByKey, mutation.itemKey, effectiveUpdatedAt);
        items = items.map((item) => (item.key === mutation.itemKey ? recomputeItemStatus(item, undefined) : item));
        noLongerNeeded = noLongerNeeded.filter((item) => item.key !== mutation.itemKey);
        activityEvent = makeActivityEvent(actor, "unchecked", mutation.name, effectiveUpdatedAt);
        break;
      }

      const targetItem = items.find((i) => i.key === mutation.itemKey);
      const mergedCoveredDates = unionDateKeys(existing?.coveredDates, mutation.coveredDates);

      let nextByMealSource: Record<string, number> | undefined;
      if (mutation.mealSourceKey !== undefined) {
        const prevGrams = existing?.grams ?? 0;
        const delta = roundTwo(nextGrams - prevGrams);
        const bySource: Record<string, number> = { ...(existing?.acquiredByMealSource ?? {}) };

        // If the item was previously acquired globally (without per-meal attribution)
        // and the user unticks one specific meal, seed the other meals so they stay checked.
        if (
          delta < 0 &&
          Object.keys(bySource).length === 0 &&
          targetItem &&
          prevGrams + QUANTITY_TOLERANCE_GRAMS >= targetItem.requiredGrams
        ) {
          for (const contrib of targetItem.mealContributions) {
            if (contrib.sourceKind === "added-item") continue;
            const compositeKey = `${contrib.sourceKind}:${contrib.sourceId}`;
            const matchingGroup = snapshot.mealGroups.find(
              (g) => g.sourceKind === contrib.sourceKind && g.sourceId === contrib.sourceId,
            );
            const groupId = matchingGroup?.id ?? compositeKey;
            bySource[groupId] = roundTwo(contrib.grams);
          }
        }

        const currentSourceGrams = Object.hasOwn(bySource, mutation.mealSourceKey)
          ? (bySource[mutation.mealSourceKey] ?? 0)
          : 0;
        const updatedSourceGrams = roundTwo(currentSourceGrams + delta);
        if (updatedSourceGrams > QUANTITY_TOLERANCE_GRAMS) {
          bySource[mutation.mealSourceKey] = updatedSourceGrams;
        } else {
          delete bySource[mutation.mealSourceKey];
        }
        if (Object.keys(bySource).length > 0) {
          nextByMealSource = bySource;
        }
      } else if (
        targetItem &&
        nextGrams + QUANTITY_TOLERANCE_GRAMS < targetItem.requiredGrams &&
        existing?.acquiredByMealSource &&
        nextGrams >= existing.grams
      ) {
        nextByMealSource = { ...existing.acquiredByMealSource };
      }

      const resolvedAisle = mutation.aisle ?? existing?.aisle;
      acquiredByKey[mutation.itemKey] = {
        grams: nextGrams,
        ...(nextCount !== undefined ? { count: nextCount } : {}),
        name: mutation.name,
        ...(resolvedAisle !== undefined ? { aisle: resolvedAisle } : {}),
        ...(mergedCoveredDates !== undefined ? { coveredDates: mergedCoveredDates } : {}),
        ...(nextByMealSource !== undefined ? { acquiredByMealSource: nextByMealSource } : {}),
        checkedByOwnerId: actor.ownerId,
        ...(actor.name !== undefined ? { checkedByName: actor.name } : {}),
        updatedAt: effectiveUpdatedAt,
      };
      items = items.map((item) =>
        item.key === mutation.itemKey ? recomputeItemStatus(item, acquiredByKey[mutation.itemKey]) : item,
      );
      activityEvent = makeActivityEvent(actor, "checked", mutation.name, effectiveUpdatedAt);
      break;
    }

    case "unacquire": {
      const existing = Object.hasOwn(acquiredByKey, mutation.itemKey) ? acquiredByKey[mutation.itemKey] : undefined;
      if (existing && isTimestampBefore(effectiveUpdatedAt, existing.updatedAt)) {
        return { snapshot, applied: false };
      }
      const unacquiredAt = Object.hasOwn(unacquiredAtByKey, mutation.itemKey)
        ? unacquiredAtByKey[mutation.itemKey]
        : undefined;
      if (unacquiredAt && isTimestampBefore(effectiveUpdatedAt, unacquiredAt)) {
        return { snapshot, applied: false };
      }
      const itemName = existing?.name ?? items.find((i) => i.key === mutation.itemKey)?.name ?? mutation.itemKey;
      delete acquiredByKey[mutation.itemKey];
      recordTombstone(unacquiredAtByKey, mutation.itemKey, effectiveUpdatedAt);
      items = items.map((item) => (item.key === mutation.itemKey ? recomputeItemStatus(item, undefined) : item));
      noLongerNeeded = noLongerNeeded.filter((item) => item.key !== mutation.itemKey);
      activityEvent = makeActivityEvent(actor, "unchecked", itemName, effectiveUpdatedAt);
      break;
    }

    case "add-manual-item": {
      const removedAt = Object.hasOwn(removedManualItemIds, mutation.item.id)
        ? removedManualItemIds[mutation.item.id]
        : undefined;
      if (removedAt && compareTimestamps(effectiveUpdatedAt, removedAt) <= 0) {
        return { snapshot, applied: false };
      }

      const existingIdx = manualItems.findIndex((m) => m.id === mutation.item.id);
      if (existingIdx >= 0) {
        const existing = manualItems[existingIdx]!;
        const existingTs = existing.updatedAt ?? existing.createdAt;
        if (compareTimestamps(effectiveUpdatedAt, existingTs) <= 0) {
          return { snapshot, applied: false };
        }
      }

      // Always enforce actor attribution from the authenticated actor (never client-supplied fields).
      const clampedCreatedAt = options?.nowIso
        ? clampTimestampToNow(mutation.item.createdAt, options.nowIso)
        : mutation.item.createdAt;
      const enriched: ShoppingManualItem = {
        id: mutation.item.id,
        name: mutation.item.name,
        ...(mutation.item.quantityLabel !== undefined ? { quantityLabel: mutation.item.quantityLabel } : {}),
        ...(mutation.item.foodId !== undefined ? { foodId: mutation.item.foodId } : {}),
        ...(mutation.item.grams !== undefined ? { grams: roundTwo(mutation.item.grams) } : {}),
        ...(mutation.item.count !== undefined ? { count: roundTwo(mutation.item.count) } : {}),
        ...(mutation.item.unitLabel !== undefined ? { unitLabel: mutation.item.unitLabel } : {}),
        aisle: mutation.item.aisle,
        checked: mutation.item.checked,
        addedByOwnerId: actor.ownerId,
        ...(actor.name !== undefined ? { addedByName: actor.name } : {}),
        ...(mutation.item.checked ? { checkedByOwnerId: actor.ownerId } : {}),
        ...(mutation.item.checked && actor.name !== undefined ? { checkedByName: actor.name } : {}),
        createdAt: clampedCreatedAt,
        updatedAt: effectiveUpdatedAt,
      };

      if (existingIdx >= 0) {
        const previous = manualItems[existingIdx]!;
        if (isFoldableManualItem(previous)) {
          const stripped = removeAddedItemContribution({
            items,
            hiddenItems,
            noLongerNeeded,
            acquiredByKey,
            manualId: previous.id,
          });
          items = stripped.items;
          hiddenItems = stripped.hiddenItems;
          noLongerNeeded = stripped.noLongerNeeded;
        }
        manualItems[existingIdx] = enriched;
      } else {
        manualItems = [...manualItems, enriched];
      }

      let reopened = false;
      if (isFoldableManualItem(enriched)) {
        const key = buildShoppingItemKey({ foodId: enriched.foodId, name: enriched.name });
        const contribution: ShoppingItemMealContribution = {
          sourceKind: "added-item",
          sourceId: enriched.id,
          title: enriched.addedByName ? `Added by ${enriched.addedByName}` : "Added item",
          mealCount: 1,
          grams: roundTwo(enriched.grams ?? 0),
          ...(enriched.count !== undefined ? { count: roundTwo(enriched.count) } : {}),
        };
        const folded = foldContributionIntoItems({
          items,
          hiddenItems,
          noLongerNeeded,
          acquiredByKey,
          dismissedByKey,
          aisleOverrides,
          key,
          foodId: enriched.foodId,
          name: enriched.name,
          grams: enriched.grams ?? 0,
          isCooked: isCookedFoodLabel(enriched.name),
          fallbackAisle: enriched.aisle,
          contribution,
          isManualItem: true,
        });
        items = folded.items;
        hiddenItems = folded.hiddenItems;
        noLongerNeeded = folded.noLongerNeeded;
        reopened = folded.reopened;
      }

      activityEvent = makeActivityEvent(
        actor,
        "added-item",
        enriched.name,
        effectiveUpdatedAt,
        reopened ? true : undefined,
      );
      break;
    }

    case "toggle-manual-item": {
      const existing = manualItems.find((m) => m.id === mutation.itemId);
      if (!existing) {
        return { snapshot, applied: false };
      }
      const existingTs = existing.updatedAt ?? existing.createdAt;
      if (isTimestampBefore(effectiveUpdatedAt, existingTs)) {
        return { snapshot, applied: false };
      }
      manualItems = manualItems.map((m) => {
        if (m.id !== mutation.itemId) return m;
        return {
          id: m.id,
          name: m.name,
          ...(m.quantityLabel !== undefined ? { quantityLabel: m.quantityLabel } : {}),
          ...(m.foodId !== undefined ? { foodId: m.foodId } : {}),
          ...(m.grams !== undefined ? { grams: m.grams } : {}),
          ...(m.count !== undefined ? { count: m.count } : {}),
          ...(m.unitLabel !== undefined ? { unitLabel: m.unitLabel } : {}),
          aisle: m.aisle,
          checked: mutation.checked,
          ...(m.addedByOwnerId !== undefined ? { addedByOwnerId: m.addedByOwnerId } : {}),
          ...(m.addedByName !== undefined ? { addedByName: m.addedByName } : {}),
          ...(mutation.checked ? { checkedByOwnerId: actor.ownerId } : {}),
          ...(mutation.checked && actor.name !== undefined ? { checkedByName: actor.name } : {}),
          createdAt: m.createdAt,
          updatedAt: effectiveUpdatedAt,
        };
      });
      activityEvent = makeActivityEvent(
        actor,
        mutation.checked ? "checked" : "unchecked",
        existing.name,
        effectiveUpdatedAt,
      );
      break;
    }

    case "update-manual-item": {
      const existing = manualItems.find((m) => m.id === mutation.itemId);
      if (!existing) {
        return { snapshot, applied: false };
      }
      const existingTs = existing.updatedAt ?? existing.createdAt;
      if (isTimestampBefore(effectiveUpdatedAt, existingTs)) {
        return { snapshot, applied: false };
      }
      const updatedManual: ShoppingManualItem = {
        ...existing,
        ...(mutation.grams !== undefined ? { grams: roundTwo(mutation.grams) } : {}),
        ...(mutation.count !== undefined ? { count: roundTwo(mutation.count) } : {}),
        ...(mutation.quantityLabel !== undefined ? { quantityLabel: mutation.quantityLabel } : {}),
        ...(mutation.aisle !== undefined ? { aisle: mutation.aisle } : {}),
        updatedAt: effectiveUpdatedAt,
      };
      manualItems = manualItems.map((m) => (m.id === mutation.itemId ? updatedManual : m));

      if (isFoldableManualItem(existing)) {
        const stripped = removeAddedItemContribution({
          items,
          hiddenItems,
          noLongerNeeded,
          acquiredByKey,
          manualId: existing.id,
        });
        items = stripped.items;
        hiddenItems = stripped.hiddenItems;
        noLongerNeeded = stripped.noLongerNeeded;
      }

      if (isFoldableManualItem(updatedManual)) {
        const key = buildShoppingItemKey({ foodId: updatedManual.foodId, name: updatedManual.name });
        const contribution: ShoppingItemMealContribution = {
          sourceKind: "added-item",
          sourceId: updatedManual.id,
          title: updatedManual.addedByName ? `Added by ${updatedManual.addedByName}` : "Added item",
          mealCount: 1,
          grams: roundTwo(updatedManual.grams ?? 0),
          ...(updatedManual.count !== undefined ? { count: roundTwo(updatedManual.count) } : {}),
        };
        const folded = foldContributionIntoItems({
          items,
          hiddenItems,
          noLongerNeeded,
          acquiredByKey,
          dismissedByKey,
          aisleOverrides,
          key,
          foodId: updatedManual.foodId,
          name: updatedManual.name,
          grams: updatedManual.grams ?? 0,
          isCooked: isCookedFoodLabel(updatedManual.name),
          fallbackAisle: updatedManual.aisle,
          contribution,
          isManualItem: true,
        });
        items = folded.items;
        hiddenItems = folded.hiddenItems;
        noLongerNeeded = folded.noLongerNeeded;
      }

      activityEvent = makeActivityEvent(actor, "updated-item", existing.name, effectiveUpdatedAt);
      break;
    }

    case "remove-manual-item": {
      const existing = manualItems.find((m) => m.id === mutation.itemId);
      if (!existing) {
        return { snapshot, applied: false };
      }
      const existingTs = existing.updatedAt ?? existing.createdAt;
      if (isTimestampBefore(effectiveUpdatedAt, existingTs)) {
        return { snapshot, applied: false };
      }
      manualItems = manualItems.filter((m) => m.id !== mutation.itemId);
      recordTombstone(removedManualItemIds, mutation.itemId, effectiveUpdatedAt);

      if (isFoldableManualItem(existing)) {
        const stripped = removeAddedItemContribution({
          items,
          hiddenItems,
          noLongerNeeded,
          acquiredByKey,
          manualId: existing.id,
        });
        items = stripped.items;
        hiddenItems = stripped.hiddenItems;
        noLongerNeeded = stripped.noLongerNeeded;
      }

      activityEvent = makeActivityEvent(actor, "removed-item", existing.name, effectiveUpdatedAt);
      break;
    }

    case "add-meal": {
      const removedAt = Object.hasOwn(removedMealIds, mutation.meal.id) ? removedMealIds[mutation.meal.id] : undefined;
      if (removedAt && compareTimestamps(effectiveUpdatedAt, removedAt) <= 0) {
        return { snapshot, applied: false };
      }

      if (addedMeals.some((m) => m.id === mutation.meal.id)) {
        return { snapshot, applied: false };
      }

      // Always enforce actor attribution from the authenticated actor.
      const clampedMealCreatedAt = options?.nowIso
        ? clampTimestampToNow(mutation.meal.createdAt, options.nowIso)
        : mutation.meal.createdAt;
      const enrichedMeal: ShoppingAddedMeal = {
        id: mutation.meal.id,
        sourceKind: mutation.meal.sourceKind,
        sourceId: mutation.meal.sourceId,
        title: mutation.meal.title,
        multiplierLabel: mutation.meal.multiplierLabel,
        ...(mutation.meal.servings !== undefined ? { servings: mutation.meal.servings } : {}),
        ...(mutation.meal.batches !== undefined ? { batches: mutation.meal.batches } : {}),
        ingredients: mutation.meal.ingredients.map((i) => ({ ...i })),
        addedByOwnerId: actor.ownerId,
        ...(actor.name !== undefined ? { addedByName: actor.name } : {}),
        createdAt: clampedMealCreatedAt,
      };
      addedMeals = [...addedMeals, enrichedMeal];

      let reopenedAny = false;
      for (const ing of enrichedMeal.ingredients) {
        const key = buildShoppingItemKey({ foodId: ing.foodId, name: ing.name });
        const ingGrams = roundTwo(ing.grams);
        const ingIsCooked = ing.isCooked ?? isCookedFoodLabel(ing.name);
        const contribution: ShoppingItemMealContribution = {
          sourceKind: "added-meal",
          sourceId: enrichedMeal.id,
          title: enrichedMeal.title,
          mealCount: 1,
          grams: ingGrams,
          ...(ing.count !== undefined ? { count: roundTwo(ing.count) } : {}),
        };
        const folded = foldContributionIntoItems({
          items,
          hiddenItems,
          noLongerNeeded,
          acquiredByKey,
          dismissedByKey,
          aisleOverrides,
          key,
          foodId: ing.foodId,
          name: ing.name,
          grams: ingGrams,
          isCooked: ingIsCooked,
          fallbackAisle: ing.aisle,
          contribution,
          isManualItem: false,
        });
        items = folded.items;
        hiddenItems = folded.hiddenItems;
        noLongerNeeded = folded.noLongerNeeded;
        if (folded.reopened) {
          reopenedAny = true;
        }
      }

      activityEvent = makeActivityEvent(
        actor,
        "added-meal",
        enrichedMeal.title,
        effectiveUpdatedAt,
        reopenedAny ? true : undefined,
      );
      break;
    }

    case "remove-meal": {
      const meal = addedMeals.find((m) => m.id === mutation.mealId);
      if (!meal) {
        return { snapshot, applied: false };
      }
      addedMeals = addedMeals.filter((m) => m.id !== mutation.mealId);
      recordTombstone(removedMealIds, mutation.mealId, effectiveUpdatedAt);

      const nextItems: SharedShoppingSnapshotItem[] = [];
      for (const item of items) {
        const matchingContribs = item.mealContributions.filter(
          (c) => c.sourceKind === "added-meal" && c.sourceId === mutation.mealId,
        );
        if (matchingContribs.length === 0) {
          nextItems.push(item);
          continue;
        }
        const removedGrams = matchingContribs.reduce((sum, c) => sum + c.grams, 0);
        const remainingContribs = item.mealContributions.filter(
          (c) => !(c.sourceKind === "added-meal" && c.sourceId === mutation.mealId),
        );
        const nextRequired = Math.max(0, roundTwo(item.requiredGrams - removedGrams));
        const nextAddedMealGrams = Math.max(0, roundTwo(item.addedMealGrams - removedGrams));
        const nextAddedMealCount = Math.max(0, item.addedMealCount - 1);
        const nextMealCount = Math.max(0, item.mealCount - matchingContribs.length);

        if (nextRequired <= 0.5 && remainingContribs.length === 0) {
          moveToNoLongerNeededIfAcquired(item, acquiredByKey, noLongerNeeded);
          continue;
        }

        const updated = recomputeItemStatus(
          {
            ...item,
            requiredGrams: nextRequired,
            requiredLabel: `${formatGramsWithUnit(nextRequired)}${item.isCooked ? " cooked" : ""}`,
            mealCount: nextMealCount,
            addedMealGrams: nextAddedMealGrams,
            addedMealCount: nextAddedMealCount,
            mealContributions: remainingContribs,
          },
          Object.hasOwn(acquiredByKey, item.key) ? acquiredByKey[item.key] : undefined,
        );
        nextItems.push(updated);
      }
      items = nextItems;

      // Also update hidden items whose mealContributions included this meal (P2 #18).
      const nextHidden: ShoppingHiddenItem[] = [];
      for (const hidden of hiddenItems) {
        const contribs = hidden.mealContributions ?? [];
        const matching = contribs.filter((c) => c.sourceKind === "added-meal" && c.sourceId === mutation.mealId);
        if (matching.length === 0) {
          nextHidden.push(hidden);
          continue;
        }
        const removedGrams = matching.reduce((sum, c) => sum + c.grams, 0);
        const remaining = contribs.filter((c) => !(c.sourceKind === "added-meal" && c.sourceId === mutation.mealId));
        const nextRequired = Math.max(0, roundTwo(hidden.requiredGrams - removedGrams));
        if (nextRequired <= 0.5 && remaining.length === 0) {
          continue;
        }
        nextHidden.push({
          ...hidden,
          requiredGrams: nextRequired,
          requiredLabel: `${formatGramsWithUnit(nextRequired)}${isCookedFoodLabel(hidden.name) ? " cooked" : ""}`,
          addedMealGrams: Math.max(0, roundTwo((hidden.addedMealGrams ?? 0) - removedGrams)),
          addedMealCount: Math.max(0, (hidden.addedMealCount ?? 0) - 1),
          mealContributions: remaining,
        });
      }
      hiddenItems = nextHidden;

      activityEvent = makeActivityEvent(actor, "removed-meal", meal.title, effectiveUpdatedAt);
      break;
    }

    case "remove-added-portion": {
      let removedSomething = false;
      let itemName =
        items.find((i) => i.key === mutation.itemKey)?.name ??
        hiddenItems.find((h) => h.key === mutation.itemKey)?.name ??
        mutation.itemKey;

      // 1. Remove only the matching ingredient from each addedMeal, preserving other ingredients.
      const nextAddedMeals: ShoppingAddedMeal[] = [];
      for (const meal of addedMeals) {
        const remainingIngredients = meal.ingredients.filter(
          (ing) => buildShoppingItemKey({ foodId: ing.foodId, name: ing.name }) !== mutation.itemKey,
        );
        if (remainingIngredients.length < meal.ingredients.length) {
          removedSomething = true;
          recordTombstone(removedAddedMealIngredients, `${meal.id}::${mutation.itemKey}`, effectiveUpdatedAt);
          if (remainingIngredients.length === 0) {
            recordTombstone(removedMealIds, meal.id, effectiveUpdatedAt);
            continue;
          }
          nextAddedMeals.push({
            ...meal,
            ingredients: remainingIngredients,
          });
        } else {
          nextAddedMeals.push(meal);
        }
      }
      addedMeals = nextAddedMeals;

      // 2. Remove matching foldable manual items and record their tombstones.
      const nextManualItems: ShoppingManualItem[] = [];
      for (const manual of manualItems) {
        if (
          isFoldableManualItem(manual) &&
          buildShoppingItemKey({ foodId: manual.foodId, name: manual.name }) === mutation.itemKey
        ) {
          removedSomething = true;
          itemName = manual.name;
          recordTombstone(removedManualItemIds, manual.id, effectiveUpdatedAt);
          continue;
        }
        nextManualItems.push(manual);
      }
      manualItems = nextManualItems;

      // 3. Recompute the matching item in `items` and `hiddenItems`.
      const nextItems: SharedShoppingSnapshotItem[] = [];
      for (const item of items) {
        if (item.key !== mutation.itemKey) {
          nextItems.push(item);
          continue;
        }
        const addedContribs = item.mealContributions.filter(
          (c) => c.sourceKind === "added-meal" || c.sourceKind === "added-item",
        );
        if (addedContribs.length === 0 && item.addedMealGrams <= 0) {
          nextItems.push(item);
          continue;
        }
        removedSomething = true;
        itemName = item.name;

        const removedGrams =
          addedContribs.length > 0 ? addedContribs.reduce((sum, c) => sum + c.grams, 0) : item.addedMealGrams;
        const remainingContribs = item.mealContributions.filter((c) => c.sourceKind === "week-plan");
        const nextRequired = Math.max(0, roundTwo(item.requiredGrams - removedGrams));
        const nextMealCount =
          remainingContribs.length > 0
            ? remainingContribs.reduce((sum, c) => sum + c.mealCount, 0)
            : Math.max(0, item.mealCount - addedContribs.length);

        if (nextRequired <= 0.5 && remainingContribs.length === 0) {
          continue;
        }

        nextItems.push(
          recomputeItemStatus(
            {
              ...item,
              requiredGrams: nextRequired,
              requiredLabel: `${formatGramsWithUnit(nextRequired)}${item.isCooked ? " cooked" : ""}`,
              mealCount: nextMealCount,
              addedMealGrams: 0,
              manualAddedGrams: undefined,
              addedMealCount: 0,
              mealContributions: remainingContribs,
            },
            Object.hasOwn(acquiredByKey, item.key) ? acquiredByKey[item.key] : undefined,
          ),
        );
      }
      items = nextItems;

      const nextHidden: ShoppingHiddenItem[] = [];
      for (const hidden of hiddenItems) {
        if (hidden.key !== mutation.itemKey) {
          nextHidden.push(hidden);
          continue;
        }
        const contribs = hidden.mealContributions ?? [];
        const addedContribs = contribs.filter((c) => c.sourceKind === "added-meal" || c.sourceKind === "added-item");
        if (addedContribs.length === 0 && (hidden.addedMealGrams ?? 0) <= 0) {
          nextHidden.push(hidden);
          continue;
        }
        removedSomething = true;
        itemName = hidden.name;

        const removedGrams =
          addedContribs.length > 0 ? addedContribs.reduce((sum, c) => sum + c.grams, 0) : (hidden.addedMealGrams ?? 0);
        const remaining = contribs.filter((c) => c.sourceKind === "week-plan");
        const nextRequired = Math.max(0, roundTwo(hidden.requiredGrams - removedGrams));
        if (nextRequired <= 0.5 && remaining.length === 0) {
          continue;
        }
        nextHidden.push({
          ...hidden,
          requiredGrams: nextRequired,
          requiredLabel: `${formatGramsWithUnit(nextRequired)}${isCookedFoodLabel(hidden.name) ? " cooked" : ""}`,
          addedMealGrams: 0,
          addedMealCount: 0,
          mealContributions: remaining,
        });
      }
      hiddenItems = nextHidden;

      if (!removedSomething) {
        return { snapshot, applied: false };
      }

      // If no planned/remaining occurrences of this item exist in `items` or `hiddenItems`,
      // clear acquired/dismissed/noLongerNeeded state so deleting a checked-off item removes it cleanly.
      const stillInItems = items.some((i) => i.key === mutation.itemKey);
      const stillInHidden = hiddenItems.some((h) => h.key === mutation.itemKey);
      if (!stillInItems && !stillInHidden) {
        if (Object.hasOwn(acquiredByKey, mutation.itemKey)) {
          delete acquiredByKey[mutation.itemKey];
          recordTombstone(unacquiredAtByKey, mutation.itemKey, effectiveUpdatedAt);
        }
        if (Object.hasOwn(dismissedByKey, mutation.itemKey)) {
          delete dismissedByKey[mutation.itemKey];
          recordTombstone(restoredItemKeys, mutation.itemKey, effectiveUpdatedAt);
        }
        noLongerNeeded = noLongerNeeded.filter((n) => n.key !== mutation.itemKey);
      }

      activityEvent = makeActivityEvent(actor, "removed-item", itemName, effectiveUpdatedAt);
      break;
    }

    case "dismiss-item": {
      const existing = Object.hasOwn(dismissedByKey, mutation.record.key)
        ? dismissedByKey[mutation.record.key]
        : undefined;
      if (existing && isTimestampBefore(effectiveUpdatedAt, existing.dismissedAt)) {
        return { snapshot, applied: false };
      }
      const restoredAt = Object.hasOwn(restoredItemKeys, mutation.record.key)
        ? restoredItemKeys[mutation.record.key]
        : undefined;
      if (restoredAt && isTimestampBefore(effectiveUpdatedAt, restoredAt)) {
        return { snapshot, applied: false };
      }

      const targetItem = items.find((i) => i.key === mutation.record.key);
      const preservedFoodId = targetItem?.foodId ?? mutation.record.foodId;
      const preservedPlannedGrams = targetItem?.plannedGrams ?? mutation.record.plannedGrams;
      const preservedAddedMealGrams = targetItem?.addedMealGrams ?? mutation.record.addedMealGrams;
      const preservedAddedMealCount = targetItem?.addedMealCount ?? mutation.record.addedMealCount;
      const preservedMealContributions =
        targetItem?.mealContributions.map((c) => ({ ...c })) ??
        mutation.record.mealContributions?.map((c) => ({ ...c }));

      // Always enforce actor attribution from the authenticated actor.
      const enrichedRecord: ShoppingDismissedRecord = {
        key: mutation.record.key,
        ...(preservedFoodId !== undefined ? { foodId: preservedFoodId } : {}),
        name: mutation.record.name,
        aisle: mutation.record.aisle,
        dismissedRequiredGrams: roundTwo(mutation.record.dismissedRequiredGrams),
        reason: mutation.record.reason,
        ...(preservedPlannedGrams !== undefined ? { plannedGrams: roundTwo(preservedPlannedGrams) } : {}),
        ...(preservedAddedMealGrams !== undefined ? { addedMealGrams: roundTwo(preservedAddedMealGrams) } : {}),
        ...(preservedAddedMealCount !== undefined ? { addedMealCount: preservedAddedMealCount } : {}),
        ...(preservedMealContributions !== undefined ? { mealContributions: preservedMealContributions } : {}),
        dismissedByOwnerId: actor.ownerId,
        ...(actor.name !== undefined ? { dismissedByName: actor.name } : {}),
        dismissedAt: effectiveUpdatedAt,
      };
      dismissedByKey[enrichedRecord.key] = enrichedRecord;

      if (targetItem && targetItem.requiredGrams <= enrichedRecord.dismissedRequiredGrams + QUANTITY_TOLERANCE_GRAMS) {
        items = items.filter((i) => i.key !== enrichedRecord.key);
        const hiddenEntry: ShoppingHiddenItem = {
          key: targetItem.key,
          ...(targetItem.foodId !== undefined ? { foodId: targetItem.foodId } : {}),
          name: targetItem.name,
          aisle: targetItem.aisle,
          requiredGrams: targetItem.requiredGrams,
          requiredLabel: targetItem.requiredLabel,
          reason: enrichedRecord.reason,
          plannedGrams: targetItem.plannedGrams,
          addedMealGrams: targetItem.addedMealGrams,
          addedMealCount: targetItem.addedMealCount,
          mealContributions: targetItem.mealContributions.map((c) => ({ ...c })),
          dismissedByOwnerId: actor.ownerId,
          ...(actor.name !== undefined ? { dismissedByName: actor.name } : {}),
          dismissedAt: effectiveUpdatedAt,
        };
        hiddenItems = [...hiddenItems.filter((h) => h.key !== enrichedRecord.key), hiddenEntry];
      }
      activityEvent = makeActivityEvent(actor, "dismissed", enrichedRecord.name, effectiveUpdatedAt);
      break;
    }

    case "restore-item": {
      const existing = Object.hasOwn(dismissedByKey, mutation.itemKey) ? dismissedByKey[mutation.itemKey] : undefined;
      if (existing && isTimestampBefore(effectiveUpdatedAt, existing.dismissedAt)) {
        return { snapshot, applied: false };
      }
      const hidden = hiddenItems.find((h) => h.key === mutation.itemKey);
      const itemName = hidden?.name ?? existing?.name ?? mutation.itemKey;
      delete dismissedByKey[mutation.itemKey];
      recordTombstone(restoredItemKeys, mutation.itemKey, effectiveUpdatedAt);

      if (hidden) {
        hiddenItems = hiddenItems.filter((h) => h.key !== mutation.itemKey);
        if (!items.some((i) => i.key === hidden.key)) {
          const restoredContribs = (hidden.mealContributions ?? existing?.mealContributions ?? []).map((c) => ({
            ...c,
          }));
          const restoredMealCount =
            restoredContribs.length > 0 ? restoredContribs.reduce((sum, c) => sum + c.mealCount, 0) : 1;
          const restoredFoodId = hidden.foodId ?? existing?.foodId;
          const restored = recomputeItemStatus(
            {
              key: hidden.key,
              ...(restoredFoodId !== undefined ? { foodId: restoredFoodId } : {}),
              name: hidden.name,
              aisle: resolveSnapshotItemAisle(hidden.key, restoredFoodId, hidden.name, aisleOverrides, hidden.aisle),
              requiredGrams: hidden.requiredGrams,
              requiredLabel: hidden.requiredLabel,
              hasMixedUnknownUnits: false,
              isCooked: isCookedFoodLabel(hidden.name),
              mealCount: restoredMealCount,
              plannedGrams: hidden.plannedGrams ?? existing?.plannedGrams ?? hidden.requiredGrams,
              addedMealGrams: hidden.addedMealGrams ?? existing?.addedMealGrams ?? 0,
              addedMealCount: hidden.addedMealCount ?? existing?.addedMealCount ?? 0,
              mealContributions: restoredContribs,
              acquiredGrams: 0,
              status: "to-buy",
            },
            Object.hasOwn(acquiredByKey, hidden.key) ? acquiredByKey[hidden.key] : undefined,
          );
          items = [...items, restored];
        }
      }
      activityEvent = makeActivityEvent(actor, "restored", itemName, effectiveUpdatedAt);
      break;
    }

    case "set-aisle-override": {
      aisleOverrides[mutation.overrideKey] = mutation.aisle;
      const matchesOverride = (key: string, foodId?: string): boolean =>
        key === mutation.overrideKey || (foodId !== undefined && foodId === mutation.overrideKey);

      items = items.map((item) => (matchesOverride(item.key, item.foodId) ? { ...item, aisle: mutation.aisle } : item));
      noLongerNeeded = noLongerNeeded.map((item) =>
        matchesOverride(item.key, item.foodId) ? { ...item, aisle: mutation.aisle } : item,
      );
      hiddenItems = hiddenItems.map((item) =>
        matchesOverride(item.key, item.foodId) ? { ...item, aisle: mutation.aisle } : item,
      );
      break;
    }

    case "reset-checks": {
      for (const key of Object.keys(acquiredByKey)) {
        recordTombstone(unacquiredAtByKey, key, effectiveUpdatedAt);
        delete acquiredByKey[key];
      }
      for (const item of items) {
        recordTombstone(unacquiredAtByKey, item.key, effectiveUpdatedAt);
      }
      for (const item of noLongerNeeded) {
        recordTombstone(unacquiredAtByKey, item.key, effectiveUpdatedAt);
      }
      noLongerNeeded = [];
      items = items.map((item) => recomputeItemStatus(item, undefined));
      manualItems = manualItems.map((m) => ({
        id: m.id,
        name: m.name,
        ...(m.quantityLabel !== undefined ? { quantityLabel: m.quantityLabel } : {}),
        ...(m.foodId !== undefined ? { foodId: m.foodId } : {}),
        ...(m.grams !== undefined ? { grams: m.grams } : {}),
        ...(m.count !== undefined ? { count: m.count } : {}),
        ...(m.unitLabel !== undefined ? { unitLabel: m.unitLabel } : {}),
        aisle: m.aisle,
        checked: false,
        ...(m.addedByOwnerId !== undefined ? { addedByOwnerId: m.addedByOwnerId } : {}),
        ...(m.addedByName !== undefined ? { addedByName: m.addedByName } : {}),
        createdAt: m.createdAt,
        updatedAt: effectiveUpdatedAt,
      }));
      activityEvent = makeActivityEvent(actor, "reset", "Shopping list", effectiveUpdatedAt);
      break;
    }
  }

  const mealGroups = buildShoppingMealGroups({
    items,
    acquiredByKey,
    addedMeals,
    existingMealGroups: snapshot.mealGroups,
  });

  const tombstones = buildTombstonesPayload({
    unacquiredAtByKey,
    removedManualItemIds,
    removedMealIds,
    removedAddedMealIngredients,
    restoredItemKeys,
  });

  return {
    snapshot: {
      ...snapshot,
      items,
      noLongerNeeded,
      mealGroups,
      hiddenItems,
      addedMeals,
      manualItems,
      acquiredByKey,
      dismissedByKey,
      aisleOverrides,
      ...(tombstones !== undefined ? { tombstones } : {}),
    },
    applied: true,
    ...(activityEvent !== undefined ? { activityEvent } : {}),
  };
}

/**
 * Strips individual ingredients from `addedMeals` (and their corresponding contributions from
 * `items`, `hiddenItems`, and `mealGroups`) when a `removedAddedMealIngredients` tombstone
 * exists for `${meal.id}::${itemKey}` with a timestamp `>= meal.createdAt`.
 * Drops a meal only if 0 ingredients remain.
 */
export function stripTombstonedAddedMealIngredients(
  snapshot: SharedShoppingSnapshotPayload,
  removedAddedMealIngredients: Readonly<Record<string, string>>,
): SharedShoppingSnapshotPayload {
  const strippedByMealId = new Map<string, Set<string>>();
  const nextAddedMeals: ShoppingAddedMeal[] = [];

  for (const meal of snapshot.addedMeals) {
    const strippedKeys = new Set<string>();
    const remainingIngredients = meal.ingredients.filter((ing) => {
      const itemKey = buildShoppingItemKey({ foodId: ing.foodId, name: ing.name });
      const tombstoneKey = `${meal.id}::${itemKey}`;
      const removedAt = Object.hasOwn(removedAddedMealIngredients, tombstoneKey)
        ? removedAddedMealIngredients[tombstoneKey]
        : undefined;
      if (removedAt && compareTimestamps(meal.createdAt, removedAt) <= 0) {
        strippedKeys.add(itemKey);
        return false;
      }
      return true;
    });

    if (strippedKeys.size > 0) {
      strippedByMealId.set(meal.id, strippedKeys);
      if (remainingIngredients.length > 0) {
        nextAddedMeals.push({
          ...meal,
          ingredients: remainingIngredients,
        });
      }
    } else {
      nextAddedMeals.push(meal);
    }
  }

  if (strippedByMealId.size === 0) {
    return snapshot;
  }

  const noLongerNeeded = snapshot.noLongerNeeded.map((item) => ({ ...item }));
  const nextItems: SharedShoppingSnapshotItem[] = [];

  for (const item of snapshot.items) {
    const matchingContribs = item.mealContributions.filter(
      (c) => c.sourceKind === "added-meal" && strippedByMealId.get(c.sourceId)?.has(item.key),
    );
    if (matchingContribs.length === 0) {
      nextItems.push(item);
      continue;
    }
    const removedGrams = matchingContribs.reduce((sum, c) => sum + c.grams, 0);
    const remainingContribs = item.mealContributions.filter(
      (c) => !(c.sourceKind === "added-meal" && strippedByMealId.get(c.sourceId)?.has(item.key)),
    );
    const nextRequired = Math.max(0, roundTwo(item.requiredGrams - removedGrams));
    const nextAddedMealGrams = Math.max(0, roundTwo(item.addedMealGrams - removedGrams));
    const removedMealsForItem = new Set(matchingContribs.map((c) => c.sourceId)).size;
    const nextAddedMealCount = Math.max(0, item.addedMealCount - removedMealsForItem);
    const nextMealCount = Math.max(0, item.mealCount - matchingContribs.length);

    if (nextRequired <= 0.5 && remainingContribs.length === 0) {
      moveToNoLongerNeededIfAcquired(item, snapshot.acquiredByKey, noLongerNeeded);
      continue;
    }

    nextItems.push(
      recomputeItemStatus(
        {
          ...item,
          requiredGrams: nextRequired,
          requiredLabel: `${formatGramsWithUnit(nextRequired)}${item.isCooked ? " cooked" : ""}`,
          mealCount: nextMealCount,
          addedMealGrams: nextAddedMealGrams,
          addedMealCount: nextAddedMealCount,
          mealContributions: remainingContribs,
        },
        Object.hasOwn(snapshot.acquiredByKey, item.key) ? snapshot.acquiredByKey[item.key] : undefined,
      ),
    );
  }

  const nextHidden: ShoppingHiddenItem[] = [];
  for (const hidden of snapshot.hiddenItems ?? []) {
    const contribs = hidden.mealContributions ?? [];
    const matching = contribs.filter(
      (c) => c.sourceKind === "added-meal" && strippedByMealId.get(c.sourceId)?.has(hidden.key),
    );
    if (matching.length === 0) {
      nextHidden.push(hidden);
      continue;
    }
    const removedGrams = matching.reduce((sum, c) => sum + c.grams, 0);
    const remaining = contribs.filter(
      (c) => !(c.sourceKind === "added-meal" && strippedByMealId.get(c.sourceId)?.has(hidden.key)),
    );
    const nextRequired = Math.max(0, roundTwo(hidden.requiredGrams - removedGrams));
    if (nextRequired <= 0.5 && remaining.length === 0) {
      continue;
    }
    const removedMealsForHidden = new Set(matching.map((c) => c.sourceId)).size;
    nextHidden.push({
      ...hidden,
      requiredGrams: nextRequired,
      requiredLabel: `${formatGramsWithUnit(nextRequired)}${isCookedFoodLabel(hidden.name) ? " cooked" : ""}`,
      addedMealGrams: Math.max(0, roundTwo((hidden.addedMealGrams ?? 0) - removedGrams)),
      addedMealCount: Math.max(0, (hidden.addedMealCount ?? 0) - removedMealsForHidden),
      mealContributions: remaining,
    });
  }

  const mealGroups = buildShoppingMealGroups({
    items: nextItems,
    acquiredByKey: snapshot.acquiredByKey,
    addedMeals: nextAddedMeals,
    existingMealGroups: snapshot.mealGroups,
  });

  return {
    ...snapshot,
    items: nextItems,
    noLongerNeeded,
    mealGroups,
    hiddenItems: nextHidden,
    addedMeals: nextAddedMeals,
  };
}
