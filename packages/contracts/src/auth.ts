import { z } from "zod";
import { SyncPlatformSchema } from "./sync";

export const AuthProviderSchema = z.enum(["google", "apple"]);
export type AuthProvider = z.infer<typeof AuthProviderSchema>;

export const AuthUserSchema = z
  .object({
    ownerId: z.string().min(1).max(128),
    provider: AuthProviderSchema.default("google"),
    providerSub: z.string().min(1).max(128).optional(),
    googleSub: z.string().min(1).max(128).optional(),
    appleSub: z.string().min(1).max(128).optional(),
    email: z.string().email().max(256).optional(),
    name: z.string().min(1).max(200).optional(),
    picture: z.string().url().max(1024).optional(),
    boundAt: z.string().min(1).max(64),
  })
  .refine((user) => Boolean(user.providerSub ?? user.googleSub ?? user.appleSub), {
    message: "AuthUser must include at least one provider subject (providerSub, googleSub, or appleSub)",
  });
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const GoogleAuthExchangeRequestSchema = z.object({
  idToken: z.string().min(10).max(8192),
  currentOwnerId: z.string().min(1).max(128).optional(),
  deviceId: z.string().min(1).max(128).optional(),
  platform: SyncPlatformSchema.optional(),
});
export type GoogleAuthExchangeRequest = z.infer<typeof GoogleAuthExchangeRequestSchema>;

export const AppleAuthExchangeRequestSchema = z.object({
  identityToken: z.string().min(10).max(8192),
  rawNonce: z.string().min(8).max(256).optional(),
  fullName: z.string().min(1).max(200).optional(),
  email: z.string().email().max(256).optional(),
  currentOwnerId: z.string().min(1).max(128).optional(),
  deviceId: z.string().min(1).max(128).optional(),
  platform: SyncPlatformSchema.optional(),
});
export type AppleAuthExchangeRequest = z.infer<typeof AppleAuthExchangeRequestSchema>;

export const AuthExchangeResponseSchema = z.object({
  ok: z.literal(true),
  sessionToken: z.string().min(16).max(256),
  expiresAt: z.string().min(1).max(64),
  user: AuthUserSchema,
  adoptedExistingOwner: z.boolean(),
});
export type AuthExchangeResponse = z.infer<typeof AuthExchangeResponseSchema>;

export const GoogleAuthExchangeResponseSchema = AuthExchangeResponseSchema;
export type GoogleAuthExchangeResponse = z.infer<typeof GoogleAuthExchangeResponseSchema>;

export const AppleAuthExchangeResponseSchema = AuthExchangeResponseSchema;
export type AppleAuthExchangeResponse = z.infer<typeof AppleAuthExchangeResponseSchema>;

export const AuthMeResponseSchema = z.object({
  authenticated: z.boolean(),
  user: AuthUserSchema.nullable(),
});
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;

export const DeleteAccountResponseSchema = z.object({
  ok: z.literal(true),
  deletedOwnerId: z.string().min(1).max(128),
  deleted: z.object({
    syncRecords: z.number().int().nonnegative(),
    syncDevices: z.number().int().nonnegative(),
    authSessions: z.number().int().nonnegative(),
    oauthTokens: z.number().int().nonnegative(),
    sharedMeals: z.number().int().nonnegative(),
  }),
});
export type DeleteAccountResponse = z.infer<typeof DeleteAccountResponseSchema>;
