import {
  PUSH_TOKENS_REQUIRED_API_VERSION,
  RegisterPushTokenResponseSchema,
  UnregisterPushTokenResponseSchema,
  type RegisterPushTokenRequest,
  type RegisterPushTokenResponse,
  type UnregisterPushTokenRequest,
  type UnregisterPushTokenResponse,
} from "@diana/contracts";
import { requestAuthedJson, type AuthedJsonClientBaseOptions } from "./authedJsonClient";

export class PushNotificationsClientError extends Error {
  readonly status: number;
  readonly detail: string | undefined;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.name = "PushNotificationsClientError";
    this.status = status;
    this.detail = detail;
  }
}

export type PushNotificationsClientBaseOptions = AuthedJsonClientBaseOptions;

const PUSH_NOTIFICATIONS_ERROR_FACTORY = {
  unauthenticated: () => new PushNotificationsClientError(401, "Sign in is required to manage push notifications."),
  httpError: ({ status, detail }: { status: number; detail: string | undefined }) => {
    const message = detail
      ? `Push notifications request failed (${status}): ${detail}`
      : `Push notifications request failed (HTTP ${status})`;
    return new PushNotificationsClientError(status, message, detail);
  },
  invalidJson: (status: number) =>
    new PushNotificationsClientError(status, "Invalid JSON response from Push Notifications API."),
  invalidSchema: (status: number) =>
    new PushNotificationsClientError(status, "Unexpected response format from Push Notifications API."),
};

export async function registerPushToken(
  options: PushNotificationsClientBaseOptions,
  payload: RegisterPushTokenRequest,
): Promise<RegisterPushTokenResponse> {
  return requestAuthedJson(
    options,
    "/api/push/tokens",
    {
      method: "POST",
      body: payload,
      requiredApiVersion: PUSH_TOKENS_REQUIRED_API_VERSION,
    },
    RegisterPushTokenResponseSchema,
    PUSH_NOTIFICATIONS_ERROR_FACTORY,
  );
}

export async function unregisterPushToken(
  options: PushNotificationsClientBaseOptions,
  payload: UnregisterPushTokenRequest,
): Promise<UnregisterPushTokenResponse> {
  return requestAuthedJson(
    options,
    "/api/push/tokens",
    {
      method: "DELETE",
      body: payload,
      requiredApiVersion: PUSH_TOKENS_REQUIRED_API_VERSION,
    },
    UnregisterPushTokenResponseSchema,
    PUSH_NOTIFICATIONS_ERROR_FACTORY,
  );
}
