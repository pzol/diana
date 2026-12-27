import { z } from "zod";
import { FoodSourceSchema, GlycemicIndexSchema, HourSchema } from "./schemas";

/**
 * Cryptographically random URL-safe base64url share IDs (16–43 chars, server-generated with 128 bits of entropy).
 * Strict charset prevents path traversal, SQL injection, and client-side tampering.
 */
export const SHARE_ID_REGEX = /^[A-Za-z0-9_-]{16,43}$/;
export const SHARE_MAX_ITEMS = 50;
export const SHARE_MAX_BODY_BYTES = 32 * 1024;
export const SHARE_DEEP_LINK_PREFIX = "diana://share/";

export const ShareIdSchema = z.string().regex(SHARE_ID_REGEX, "Invalid share ID");
export type ShareId = z.infer<typeof ShareIdSchema>;

export const SharedMealItemSchema = z
  .object({
    foodId: z.string().trim().min(1).max(160),
    name: z.string().trim().min(1).max(200),
    brand: z.string().trim().min(1).max(120).optional(),
    source: FoodSourceSchema,
    servingId: z.string().trim().min(1).max(120),
    servingLabel: z.string().trim().min(1).max(120),
    servingGrams: z.number().finite().positive().max(20_000),
    amount: z.number().finite().positive().max(1_000),
    totalGrams: z.number().finite().positive().max(50_000),
    kcal: z.number().finite().min(0).max(50_000),
    protein: z.number().finite().min(0).max(5_000),
    fat: z.number().finite().min(0).max(5_000),
    carbs: z.number().finite().min(0).max(5_000),
    fiber: z.number().finite().min(0).max(5_000).optional(),
    sugars: z.number().finite().min(0).max(5_000).optional(),
    saturatedFat: z.number().finite().min(0).max(5_000).optional(),
    salt: z.number().finite().min(0).max(5_000).optional(),
    alcohol: z.number().finite().min(0).max(5_000).optional(),
    glycemicIndex: GlycemicIndexSchema.optional(),
  })
  .strict();
export type SharedMealItem = z.infer<typeof SharedMealItemSchema>;

export const SharedMealPayloadSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    typicalHour: HourSchema,
    items: z.array(SharedMealItemSchema).min(1).max(SHARE_MAX_ITEMS),
  })
  .strict();
export type SharedMealPayload = z.infer<typeof SharedMealPayloadSchema>;

export const CreateShareRequestSchema = SharedMealPayloadSchema;
export type CreateShareRequest = z.infer<typeof CreateShareRequestSchema>;

export const CreateShareResponseSchema = z.object({
  ok: z.literal(true),
  shareId: ShareIdSchema,
  url: z.string().min(1),
  createdAt: z.string().min(1),
});
export type CreateShareResponse = z.infer<typeof CreateShareResponseSchema>;

export const GetShareResponseSchema = z.object({
  ok: z.literal(true),
  shareId: ShareIdSchema,
  meal: SharedMealPayloadSchema,
  createdAt: z.string().min(1),
});
export type GetShareResponse = z.infer<typeof GetShareResponseSchema>;

export function buildShareDeepLink(shareId: string): string {
  const valid = ShareIdSchema.parse(shareId);
  return `${SHARE_DEEP_LINK_PREFIX}${valid}`;
}

export function parseShareIdFromUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith(SHARE_DEEP_LINK_PREFIX)) {
    return null;
  }
  const rest = trimmed.slice(SHARE_DEEP_LINK_PREFIX.length);
  const candidate = rest.split(/[/?#]/)[0] ?? "";
  const parsed = ShareIdSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}
