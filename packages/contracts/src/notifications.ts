import { z } from "zod";
import { SHARE_MAX_ITEMS, SharedMealPayloadSchema, ShareIdSchema } from "./share";

// ---------------------------------------------------------------------------
// In-App Notification Schemas
// ---------------------------------------------------------------------------

export const InAppNotificationKindSchema = z.enum(["friend_invite", "shopping_list_invite", "meal_share"]);

export const FriendInviteNotificationSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.literal("friend_invite"),
  friendshipId: z.string().min(1).max(200),
  senderName: z.string().min(1).max(200).optional(),
  senderEmailMasked: z.string().min(1).max(320),
  requesterSharesLog: z.boolean(),
  createdAt: z.string().min(1).max(100),
});
export type FriendInviteNotification = z.infer<typeof FriendInviteNotificationSchema>;

export const ShoppingListInviteNotificationSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.literal("shopping_list_invite"),
  shareId: z.string().min(1).max(200),
  ownerId: z.string().min(1).max(200),
  senderName: z.string().min(1).max(200).optional(),
  senderEmailMasked: z.string().min(1).max(320),
  createdAt: z.string().min(1).max(100),
});
export type ShoppingListInviteNotification = z.infer<typeof ShoppingListInviteNotificationSchema>;

export const MealShareNotificationSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.literal("meal_share"),
  shareId: ShareIdSchema,
  senderName: z.string().min(1).max(200).optional(),
  senderEmailMasked: z.string().min(1).max(320),
  mealTitle: z.string().min(1).max(120),
  mealKcal: z
    .number()
    .finite()
    .min(0)
    .max(SHARE_MAX_ITEMS * 50_000),
  itemCount: z.number().int().min(1).max(SHARE_MAX_ITEMS),
  createdAt: z.string().min(1).max(100),
});
export type MealShareNotification = z.infer<typeof MealShareNotificationSchema>;

export const InAppNotificationSchema = z.discriminatedUnion("kind", [
  FriendInviteNotificationSchema,
  ShoppingListInviteNotificationSchema,
  MealShareNotificationSchema,
]);
export type InAppNotification = z.infer<typeof InAppNotificationSchema>;

export const ListNotificationsResponseSchema = z.object({
  ok: z.literal(true),
  notifications: z.array(InAppNotificationSchema),
});
export type ListNotificationsResponse = z.infer<typeof ListNotificationsResponseSchema>;

export const NotificationIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9:_-]+$/);

export const DismissNotificationResponseSchema = z.object({
  ok: z.literal(true),
});
export type DismissNotificationResponse = z.infer<typeof DismissNotificationResponseSchema>;

// ---------------------------------------------------------------------------
// Direct In-App Meal Share to Friend Schemas
// ---------------------------------------------------------------------------

export const SendMealToFriendRequestSchema = z.object({
  friendOwnerId: z.string().trim().min(1).max(200),
  meal: SharedMealPayloadSchema,
});
export type SendMealToFriendRequest = z.infer<typeof SendMealToFriendRequestSchema>;

export const SendMealToFriendResponseSchema = z.object({
  ok: z.literal(true),
  notificationId: z.string().min(1).max(200),
  shareId: ShareIdSchema,
  createdAt: z.string().min(1).max(100),
});
export type SendMealToFriendResponse = z.infer<typeof SendMealToFriendResponseSchema>;
