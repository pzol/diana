import { AppleAuthExchangeRequestSchema } from "@diana/contracts";
import { AppleAuthError, verifyAppleIdentityToken } from "@/lib/appleAuth";
import { handleAuthExchangePost } from "@/lib/authRoute";
import { optionsCors } from "@/lib/cors";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return handleAuthExchangePost(request, {
    routeName: "POST /api/auth/apple",
    provider: "apple",
    schema: AppleAuthExchangeRequestSchema,
    invalidPayloadError: "Invalid Apple auth payload",
    verifyFailedError: "Apple token verification failed",
    verifyIdentity: async (payload) => {
      const identity = await verifyAppleIdentityToken(payload.identityToken, {
        rawNonce: payload.rawNonce,
      });
      const trimmedName = payload.fullName?.trim();
      // Never trust client-supplied email; only use the verified email claim from Apple's signed JWT.
      return {
        provider: "apple",
        sub: identity.sub,
        email: identity.email,
        name: trimmedName && trimmedName.length > 0 ? trimmedName : undefined,
      };
    },
    isProviderAuthError: (error): error is AppleAuthError => error instanceof AppleAuthError,
  });
}
