import { GoogleAuthExchangeRequestSchema } from "@diana/contracts";
import { handleAuthExchangePost } from "@/lib/authRoute";
import { optionsCors } from "@/lib/cors";
import { GoogleAuthError, verifyGoogleIdToken } from "@/lib/googleAuth";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return handleAuthExchangePost(request, {
    routeName: "POST /api/auth/google",
    provider: "google",
    schema: GoogleAuthExchangeRequestSchema,
    invalidPayloadError: "Invalid Google auth payload",
    verifyFailedError: "Google token verification failed",
    verifyIdentity: async (payload) => {
      const identity = await verifyGoogleIdToken(payload.idToken);
      return {
        provider: "google",
        sub: identity.sub,
        email: identity.email,
        name: identity.name,
        picture: identity.picture,
      };
    },
    isProviderAuthError: (error): error is GoogleAuthError => error instanceof GoogleAuthError,
  });
}
