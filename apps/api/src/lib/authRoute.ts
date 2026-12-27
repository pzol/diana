import type { z } from "zod";
import { AuthExchangeResponseSchema, type AuthProvider } from "@diana/contracts";
import {
  AuthConflictError,
  bindProviderAccountAndCreateSession,
  extractBearerToken,
  getAuthSessionByToken,
  type VerifiedProviderIdentity,
} from "./authDb";
import { PayloadTooLargeError, readBoundedText } from "./bodyLimit";
import { jsonWithCors } from "./cors";
import { withOtelRoute } from "./otel";
import { checkRateLimit, rateLimitedResponse } from "./rateLimit";
import { DeletedOwnerError, getDefaultSyncDb } from "./syncDb";

const AUTH_MAX_BODY_BYTES = 32 * 1024;

export interface BaseAuthExchangePayload {
  currentOwnerId?: string;
  deviceId?: string;
  platform?: string;
}

export interface HandleAuthExchangeOptions<TPayload extends BaseAuthExchangePayload> {
  routeName: string;
  provider: AuthProvider;
  schema: z.ZodType<TPayload>;
  invalidPayloadError: string;
  verifyFailedError: string;
  verifyIdentity: (payload: TPayload) => Promise<VerifiedProviderIdentity>;
  isProviderAuthError: (error: unknown) => error is Error & { status: 401 | 503 };
}

export async function handleAuthExchangePost<TPayload extends BaseAuthExchangePayload>(
  request: Request,
  opts: HandleAuthExchangeOptions<TPayload>,
) {
  return withOtelRoute(opts.routeName, request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "auth");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    let rawBody: string;
    try {
      rawBody = await readBoundedText(request, AUTH_MAX_BODY_BYTES);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        return jsonWithCors({ ok: false, error: error.message }, 413, request);
      }
      return jsonWithCors({ ok: false, error: "Invalid JSON body" }, 400, request);
    }

    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonWithCors({ ok: false, error: "Invalid JSON body" }, 400, request);
    }

    const parsed = opts.schema.safeParse(body);
    if (!parsed.success) {
      return jsonWithCors(
        {
          ok: false,
          error: opts.invalidPayloadError,
          issues: parsed.error.issues,
        },
        400,
        request,
      );
    }

    if (parsed.data.platform) {
      addAttrs({ "auth.platform": parsed.data.platform });
    }

    let identity: VerifiedProviderIdentity;
    try {
      identity = await opts.verifyIdentity(parsed.data);
    } catch (error) {
      if (opts.isProviderAuthError(error)) {
        return jsonWithCors({ ok: false, error: error.message }, error.status, request);
      }
      return jsonWithCors({ ok: false, error: opts.verifyFailedError }, 401, request);
    }

    try {
      const { client } = getDefaultSyncDb();
      const bearerToken = extractBearerToken(request);
      let existingSession = null;
      if (bearerToken) {
        existingSession = await getAuthSessionByToken(client, bearerToken);
        if (!existingSession) {
          return jsonWithCors({ ok: false, error: "Invalid or expired session token" }, 401, request);
        }
      }

      const result = await bindProviderAccountAndCreateSession(client, identity, {
        currentOwnerId: parsed.data.currentOwnerId,
        authenticatedOwnerId: existingSession?.ownerId,
        deviceId: parsed.data.deviceId,
      });
      const validated = AuthExchangeResponseSchema.parse(result);
      addAttrs({
        "auth.provider": opts.provider,
        "auth.owner_id": validated.user.ownerId,
        "auth.adopted_existing_owner": validated.adoptedExistingOwner,
      });
      return jsonWithCors(validated, 200, request);
    } catch (error) {
      if (error instanceof AuthConflictError) {
        return jsonWithCors({ ok: false, error: error.message }, 409, request);
      }
      if (error instanceof DeletedOwnerError) {
        return jsonWithCors({ ok: false, error: "Account has been deleted" }, 401, request);
      }
      return jsonWithCors({ ok: false, error: "Auth database temporarily unavailable" }, 503, request);
    }
  });
}
