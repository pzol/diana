import { z } from "zod";

export const SOCIAL_NOTIFICATIONS_ANDROID_CHANNEL_ID = "diana-social-notifications";

export const PushPlatformSchema = z.enum(["ios", "android"]);
export type PushPlatform = z.infer<typeof PushPlatformSchema>;

export const ApnsEnvironmentSchema = z.enum(["production", "sandbox"]);
export type ApnsEnvironment = z.infer<typeof ApnsEnvironmentSchema>;

const PUSH_TOKEN_PATTERN = /^[^\s\u0000-\u001f]+$/;

export const PushTokenStringSchema = z.string().trim().min(16).max(512).regex(PUSH_TOKEN_PATTERN);

export const RegisterPushTokenRequestSchema = z.object({
  platform: PushPlatformSchema,
  token: PushTokenStringSchema,
  apnsEnvironment: ApnsEnvironmentSchema.optional(),
  deviceId: z.string().trim().min(1).max(128).optional(),
  appVersion: z.string().trim().min(1).max(64).optional(),
});
export type RegisterPushTokenRequest = z.infer<typeof RegisterPushTokenRequestSchema>;

export const RegisterPushTokenResponseSchema = z.object({
  ok: z.literal(true),
});
export type RegisterPushTokenResponse = z.infer<typeof RegisterPushTokenResponseSchema>;

export const UnregisterPushTokenRequestSchema = z.object({
  token: PushTokenStringSchema,
});
export type UnregisterPushTokenRequest = z.infer<typeof UnregisterPushTokenRequestSchema>;

export const UnregisterPushTokenResponseSchema = z.object({
  ok: z.literal(true),
});
export type UnregisterPushTokenResponse = z.infer<typeof UnregisterPushTokenResponseSchema>;

export const RemotePushPayloadDataSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("friend_invite"),
    friendshipId: z.string().trim().min(1).max(128),
  }),
  z.object({
    kind: z.literal("shopping_list_invite"),
    shareId: z.string().trim().min(1).max(128),
    ownerId: z.string().trim().min(1).max(128),
  }),
  z.object({
    kind: z.literal("meal_share"),
    shareId: z.string().trim().min(1).max(128),
    notificationId: z.string().trim().min(1).max(128).optional(),
  }),
]);
export type RemotePushPayloadData = z.infer<typeof RemotePushPayloadDataSchema>;

export function parseRemotePushPayloadData(raw: unknown): RemotePushPayloadData | null {
  const parsed = RemotePushPayloadDataSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
