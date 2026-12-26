import { z } from "zod";
import { SyncPlatformSchema } from "./sync";

export const AuthUserSchema = z.object({
  ownerId: z.string().min(1).max(128),
  googleSub: z.string().min(1).max(128),
  email: z.string().email().max(256),
  name: z.string().min(1).max(200).optional(),
  picture: z.string().url().max(1024).optional(),
  boundAt: z.string().min(1).max(64),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const GoogleAuthExchangeRequestSchema = z.object({
  idToken: z.string().min(10).max(8192),
  currentOwnerId: z.string().min(1).max(128).optional(),
  deviceId: z.string().min(1).max(128).optional(),
  platform: SyncPlatformSchema.optional(),
});
export type GoogleAuthExchangeRequest = z.infer<typeof GoogleAuthExchangeRequestSchema>;

export const GoogleAuthExchangeResponseSchema = z.object({
  ok: z.literal(true),
  sessionToken: z.string().min(16).max(256),
  expiresAt: z.string().min(1).max(64),
  user: AuthUserSchema,
  adoptedExistingOwner: z.boolean(),
});
export type GoogleAuthExchangeResponse = z.infer<typeof GoogleAuthExchangeResponseSchema>;

export const AuthMeResponseSchema = z.object({
  authenticated: z.boolean(),
  user: AuthUserSchema.nullable(),
});
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;
