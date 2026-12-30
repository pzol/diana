import { z } from "zod";
import { roundKcal, roundMacro, scaleExtendedNutrients } from "./nutrition";
import {
  AllergenIdSchema,
  DateKeySchema,
  DietaryTagSchema,
  EntryStatusSchema,
  FoodSourceSchema,
  GlycemicIndexSchema,
  HourSchema,
  IngredientMetadataSourceSchema,
  NovaGroupSchema,
} from "./schemas";
import type { DateKey, FoodEntry, Hour } from "./schemas";

// ---------------------------------------------------------------------------
// Friends & Invites Schemas
// ---------------------------------------------------------------------------

export const FriendInviteDirectionSchema = z.enum(["incoming", "outgoing"]);

export const FriendMemberSchema = z.object({
  friendshipId: z.string().min(1).max(200),
  friendOwnerId: z.string().min(1).max(200),
  friendEmailMasked: z.string().min(1).max(200),
  friendName: z.string().min(1).max(200).optional(),
  /** Whether this friend can view the current user's food log. */
  canViewMyLog: z.boolean(),
  /** Whether the current user can view this friend's food log. */
  canViewTheirLog: z.boolean(),
  createdAt: z.string().min(1).max(100),
  acceptedAt: z.string().min(1).max(100).optional(),
});
export type FriendMember = z.infer<typeof FriendMemberSchema>;

export const FriendInviteSchema = z.object({
  friendshipId: z.string().min(1).max(200),
  direction: FriendInviteDirectionSchema,
  otherEmailMasked: z.string().min(1).max(200),
  /** Only populated for incoming invites; outgoing pending invites omit recipient display name for privacy. */
  otherName: z.string().min(1).max(200).optional(),
  requesterSharesLog: z.boolean(),
  createdAt: z.string().min(1).max(100),
});
export type FriendInvite = z.infer<typeof FriendInviteSchema>;

export const ListFriendsResponseSchema = z.object({
  ok: z.literal(true),
  friends: z.array(FriendMemberSchema),
  incomingInvites: z.array(FriendInviteSchema),
  outgoingInvites: z.array(FriendInviteSchema),
});
export type ListFriendsResponse = z.infer<typeof ListFriendsResponseSchema>;

export const InviteFriendRequestSchema = z.object({
  email: z.string().trim().email().max(320),
  shareMyLog: z.boolean().optional().default(true),
});

export const InviteFriendStatusSchema = z.enum([
  "invited",
  "accepted",
  "already-friends",
  "already-invited",
  "not-registered",
]);

export const InviteFriendResponseSchema = z.object({
  ok: z.literal(true),
  status: InviteFriendStatusSchema,
  invite: FriendInviteSchema.optional(),
  friend: FriendMemberSchema.optional(),
  emailMasked: z.string().min(1).max(200).optional(),
});
export type InviteFriendResponse = z.infer<typeof InviteFriendResponseSchema>;

export const RespondFriendInviteActionSchema = z.enum(["accept", "decline"]);
export type RespondFriendInviteAction = z.infer<typeof RespondFriendInviteActionSchema>;

export const RespondFriendInviteRequestSchema = z.object({
  action: RespondFriendInviteActionSchema,
  shareMyLog: z.boolean().optional().default(true),
});

export const RespondFriendInviteResponseSchema = z.object({
  ok: z.literal(true),
  status: z.enum(["accepted", "declined"]),
  friend: FriendMemberSchema.optional(),
});
export type RespondFriendInviteResponse = z.infer<typeof RespondFriendInviteResponseSchema>;

export const UpdateFriendSharingRequestSchema = z.object({
  canViewMyLog: z.boolean(),
});

export const UpdateFriendSharingResponseSchema = z.object({
  ok: z.literal(true),
  friend: FriendMemberSchema,
});
export type UpdateFriendSharingResponse = z.infer<typeof UpdateFriendSharingResponseSchema>;

export const RemoveFriendResponseSchema = z.object({
  ok: z.literal(true),
});
export type RemoveFriendResponse = z.infer<typeof RemoveFriendResponseSchema>;

// ---------------------------------------------------------------------------
// Shareable Friend Invite Link Schemas
// ---------------------------------------------------------------------------

export const FriendInviteTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);

export const CreateFriendInviteLinkRequestSchema = z.object({
  shareMyLog: z.boolean().optional().default(true),
});

export const CreateFriendInviteLinkResponseSchema = z.object({
  ok: z.literal(true),
  token: FriendInviteTokenSchema,
  deepLinkUrl: z.string().min(1).max(300),
  shareUrl: z.string().min(1).max(500),
  expiresAt: z.string().min(1).max(100),
  creatorSharesLog: z.boolean(),
});
export type CreateFriendInviteLinkResponse = z.infer<typeof CreateFriendInviteLinkResponseSchema>;

export const GetFriendInviteLinkResponseSchema = z.object({
  ok: z.literal(true),
  status: z.enum(["active", "expired", "used"]),
  inviterName: z.string().min(1).max(200).optional(),
  inviterEmailMasked: z.string().min(1).max(200).optional(),
  creatorSharesLog: z.boolean().optional(),
  expiresAt: z.string().min(1).max(100).optional(),
});
export type GetFriendInviteLinkResponse = z.infer<typeof GetFriendInviteLinkResponseSchema>;

export const AcceptFriendInviteLinkRequestSchema = z.object({
  shareMyLog: z.boolean().optional().default(true),
});

export const AcceptFriendInviteLinkResponseSchema = z.object({
  ok: z.literal(true),
  status: z.enum(["accepted", "already-friends"]),
  friend: FriendMemberSchema,
});
export type AcceptFriendInviteLinkResponse = z.infer<typeof AcceptFriendInviteLinkResponseSchema>;

// ---------------------------------------------------------------------------
// Read-Only Friend Food Log Schemas
// ---------------------------------------------------------------------------

/**
 * Strictly allowlisted read-only view of a friend's FoodEntry.
 * Never includes private fields such as `photoId`, `planWeekKey`, `planSlotId`,
 * `aiRecognized`, notes, or any unallowlisted properties.
 */
export const FriendFoodLogEntrySchema = z.object({
  id: z.string().min(1).max(200),
  date: DateKeySchema,
  hour: HourSchema,
  status: EntryStatusSchema.optional(),
  foodId: z.string().min(1).max(200),
  name: z.string().min(1).max(300),
  brand: z.string().min(1).max(200).optional(),
  source: FoodSourceSchema,
  servingId: z.string().min(1).max(200),
  servingLabel: z.string().min(1).max(200),
  servingGrams: z.number().finite().positive(),
  amount: z.number().finite().positive(),
  totalGrams: z.number().finite().positive(),
  kcal: z.number().finite().min(0),
  protein: z.number().finite().min(0),
  fat: z.number().finite().min(0),
  carbs: z.number().finite().min(0),
  fiber: z.number().finite().min(0).optional(),
  sugars: z.number().finite().min(0).optional(),
  saturatedFat: z.number().finite().min(0).optional(),
  salt: z.number().finite().min(0).optional(),
  alcohol: z.number().finite().min(0).optional(),
  glycemicIndex: GlycemicIndexSchema.optional(),
  novaGroup: NovaGroupSchema.optional(),
  allergens: z.array(AllergenIdSchema).max(20).optional(),
  traces: z.array(AllergenIdSchema).max(20).optional(),
  dietaryTags: z.array(DietaryTagSchema).max(30).optional(),
  ingredientMetadataSource: IngredientMetadataSourceSchema.optional(),
  loggedAt: z.string().min(1).max(100),
});
export type FriendFoodLogEntry = z.infer<typeof FriendFoodLogEntrySchema>;

export const FriendFoodLogResponseSchema = z.object({
  ok: z.literal(true),
  friendOwnerId: z.string().min(1).max(200),
  friendName: z.string().min(1).max(200).optional(),
  friendEmailMasked: z.string().min(1).max(200),
  date: DateKeySchema,
  entries: z.array(FriendFoodLogEntrySchema),
  fetchedAt: z.string().min(1).max(100),
});
export type FriendFoodLogResponse = z.infer<typeof FriendFoodLogResponseSchema>;

// ---------------------------------------------------------------------------
// Pure Helpers
// ---------------------------------------------------------------------------

/**
 * Validates a raw synced `FoodEntry` payload and returns a strictly sanitized
 * `FriendFoodLogEntry` with all non-allowlisted fields (e.g. `photoId`, `notes`,
 * `aiCaptureId`, `planWeekKey`, `planSlotId`, `mealId`, `mealLabel`) stripped.
 * Oversized display strings (`name`, `brand`, `servingLabel`) are truncated before
 * validation so legacy/long entries are preserved rather than silently dropped.
 * Returns `null` if invalid.
 */
export function sanitizeFoodEntryForFriendLog(raw: unknown): FriendFoodLogEntry | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const needsNameTrunc = typeof record["name"] === "string" && record["name"].length > 300;
  const needsBrandTrunc = typeof record["brand"] === "string" && record["brand"].length > 200;
  const needsServingLabelTrunc = typeof record["servingLabel"] === "string" && record["servingLabel"].length > 120;

  const candidate =
    needsNameTrunc || needsBrandTrunc || needsServingLabelTrunc
      ? {
          ...record,
          ...(needsNameTrunc ? { name: (record["name"] as string).slice(0, 300) } : {}),
          ...(needsBrandTrunc ? { brand: (record["brand"] as string).slice(0, 200) } : {}),
          ...(needsServingLabelTrunc ? { servingLabel: (record["servingLabel"] as string).slice(0, 120) } : {}),
        }
      : record;

  const parsed = FriendFoodLogEntrySchema.safeParse(candidate);
  if (!parsed.success) {
    return null;
  }
  return parsed.data;
}

export type ScaledFriendFoodLogEntry = {
  servingId: string;
  servingLabel: string;
  servingGrams: number;
  totalGrams: number;
  amount: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  sugars?: number;
  saturatedFat?: number;
  salt?: number;
  alcohol?: number;
};

export type BuildCopiedEntriesParams = {
  entries: readonly FriendFoodLogEntry[];
  targetDate: DateKey;
  /** Optional current local date used to mark future-dated copies as `"planned"` when `status` is not explicitly set. */
  todayDate?: DateKey;
  /** Optional explicit status override (`"eaten"` or `"planned"`). Takes precedence over `todayDate`. */
  status?: "eaten" | "planned";
  /** When provided, overrides every copied entry's hour. When omitted, preserves each entry's original hour. */
  targetHour?: Hour;
  /** Optional target total grams (primarily for single-item copy with portion adjustment). */
  overrideGrams?: number;
  /** Generates a fresh unique ID for each copied local `FoodEntry`. */
  makeId: () => string;
  /** ISO timestamp stamped as `loggedAt` on each copied `FoodEntry`. */
  nowIso: string;
};

function roundAmount(value: number): number {
  return Math.max(0.01, Math.round(value * 100) / 100);
}

/**
 * Scales a `FriendFoodLogEntry`'s portion, macros, and extended nutrients to `overrideGrams`
 * using `@diana/contracts` rounding rules. Shared between mobile copy previews and saved copies.
 */
export function scaleFriendFoodLogEntry(entry: FriendFoodLogEntry, overrideGrams: number): ScaledFriendFoodLogEntry {
  if (!Number.isFinite(overrideGrams) || overrideGrams <= 0 || overrideGrams === entry.totalGrams) {
    return {
      servingId: entry.servingId,
      servingLabel: entry.servingLabel,
      servingGrams: entry.servingGrams,
      totalGrams: entry.totalGrams,
      amount: entry.amount,
      kcal: entry.kcal,
      protein: entry.protein,
      carbs: entry.carbs,
      fat: entry.fat,
      ...(entry.fiber !== undefined ? { fiber: entry.fiber } : {}),
      ...(entry.sugars !== undefined ? { sugars: entry.sugars } : {}),
      ...(entry.saturatedFat !== undefined ? { saturatedFat: entry.saturatedFat } : {}),
      ...(entry.salt !== undefined ? { salt: entry.salt } : {}),
      ...(entry.alcohol !== undefined ? { alcohol: entry.alcohol } : {}),
    };
  }

  const factor = overrideGrams / entry.totalGrams;
  const totalGrams = Math.max(0.1, roundMacro(overrideGrams));

  let servingId = entry.servingId;
  let servingLabel = entry.servingLabel;
  let servingGrams = entry.servingGrams;
  let amount: number;

  if (entry.servingGrams === 1) {
    amount = totalGrams;
  } else {
    const candidateAmount = roundAmount(totalGrams / entry.servingGrams);
    if (Math.abs(candidateAmount * entry.servingGrams - totalGrams) < 0.05) {
      amount = candidateAmount;
    } else {
      servingId = "g";
      servingLabel = "g";
      servingGrams = 1;
      amount = totalGrams;
    }
  }

  const extended = scaleExtendedNutrients(entry, factor);
  return {
    servingId,
    servingLabel,
    servingGrams,
    totalGrams,
    amount,
    kcal: roundKcal(entry.kcal * factor),
    protein: roundMacro(entry.protein * factor),
    carbs: roundMacro(entry.carbs * factor),
    fat: roundMacro(entry.fat * factor),
    ...(extended.fiber !== undefined ? { fiber: extended.fiber } : {}),
    ...(extended.sugars !== undefined ? { sugars: extended.sugars } : {}),
    ...(extended.saturatedFat !== undefined ? { saturatedFat: extended.saturatedFat } : {}),
    ...(extended.salt !== undefined ? { salt: extended.salt } : {}),
    ...(extended.alcohol !== undefined ? { alcohol: extended.alcohol } : {}),
  };
}

/**
 * Converts one or more read-only `FriendFoodLogEntry` items into independent local
 * `FoodEntry` records for the viewer's own log:
 * - assigns fresh IDs via `makeId()` and stamps `loggedAt: nowIso`
 * - uses explicit `status` when provided; otherwise marks future dates (`targetDate > todayDate`)
 *   as `"planned"` and today/past (or omitted `todayDate`) as `"eaten"`
 * - optionally overrides `targetHour` or `overrideGrams`, scaling macros and extended
 *   nutrients via `scaleFriendFoodLogEntry`
 */
export function buildCopiedEntriesFromFriendEntries(params: BuildCopiedEntriesParams): FoodEntry[] {
  const { entries, targetDate, todayDate, status, targetHour, overrideGrams, makeId, nowIso } = params;
  const hasOverrideGrams = overrideGrams !== undefined && Number.isFinite(overrideGrams) && overrideGrams > 0;
  const resolvedStatus: "eaten" | "planned" =
    status ?? (todayDate !== undefined && targetDate > todayDate ? "planned" : "eaten");

  return entries.map((entry): FoodEntry => {
    const scaled = scaleFriendFoodLogEntry(entry, hasOverrideGrams ? overrideGrams : entry.totalGrams);

    return {
      id: makeId(),
      date: targetDate,
      hour: targetHour ?? entry.hour,
      status: resolvedStatus,
      foodId: entry.foodId,
      name: entry.name,
      ...(entry.brand !== undefined ? { brand: entry.brand } : {}),
      source: entry.source,
      servingId: scaled.servingId,
      servingLabel: scaled.servingLabel,
      servingGrams: scaled.servingGrams,
      amount: scaled.amount,
      totalGrams: scaled.totalGrams,
      kcal: scaled.kcal,
      protein: scaled.protein,
      fat: scaled.fat,
      carbs: scaled.carbs,
      ...(scaled.fiber !== undefined ? { fiber: scaled.fiber } : {}),
      ...(scaled.sugars !== undefined ? { sugars: scaled.sugars } : {}),
      ...(scaled.saturatedFat !== undefined ? { saturatedFat: scaled.saturatedFat } : {}),
      ...(scaled.salt !== undefined ? { salt: scaled.salt } : {}),
      ...(scaled.alcohol !== undefined ? { alcohol: scaled.alcohol } : {}),
      ...(entry.glycemicIndex !== undefined ? { glycemicIndex: entry.glycemicIndex } : {}),
      ...(entry.novaGroup !== undefined ? { novaGroup: entry.novaGroup } : {}),
      ...(entry.allergens !== undefined ? { allergens: [...entry.allergens] } : {}),
      ...(entry.traces !== undefined ? { traces: [...entry.traces] } : {}),
      ...(entry.dietaryTags !== undefined ? { dietaryTags: [...entry.dietaryTags] } : {}),
      ...(entry.ingredientMetadataSource !== undefined
        ? { ingredientMetadataSource: entry.ingredientMetadataSource }
        : {}),
      loggedAt: nowIso,
    };
  });
}
