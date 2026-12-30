import { z } from "zod";
import {
  DismissNotificationResponseSchema,
  InAppNotificationSchema,
  type DismissNotificationResponse,
  type InAppNotification,
  type ListNotificationsResponse,
} from "@diana/contracts";
import { requestAuthedJson, type AuthedJsonClientBaseOptions } from "./authedJsonClient";

const RawListNotificationsResponseSchema = z.object({
  ok: z.literal(true),
  notifications: z.array(z.unknown()),
});

export class NotificationsApiError extends Error {
  readonly status: number;
  readonly detail: string | undefined;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.name = "NotificationsApiError";
    this.status = status;
    this.detail = detail;
  }
}

export type NotificationsClientBaseOptions = AuthedJsonClientBaseOptions;

export type DismissInAppNotificationOptions = NotificationsClientBaseOptions & {
  notificationId: string;
};

const NOTIFICATIONS_ERROR_FACTORY = {
  unauthenticated: () => new NotificationsApiError(401, "Sign in is required to access notifications."),
  httpError: ({ status, detail }: { status: number; detail: string | undefined }) => {
    const message = detail
      ? `Notifications request failed (${status}): ${detail}`
      : `Notifications request failed (HTTP ${status})`;
    return new NotificationsApiError(status, message, detail);
  },
  invalidJson: (status: number) => new NotificationsApiError(status, "Invalid JSON response from Notifications API."),
  invalidSchema: (status: number) =>
    new NotificationsApiError(status, "Unexpected response format from Notifications API."),
};

async function requestJson<T>(
  options: NotificationsClientBaseOptions,
  path: string,
  init: { method: "GET" | "POST"; body?: unknown },
  schema: z.ZodType<T>,
): Promise<T> {
  return requestAuthedJson(options, path, init, schema, NOTIFICATIONS_ERROR_FACTORY);
}

export async function fetchInAppNotifications(
  options: NotificationsClientBaseOptions,
): Promise<ListNotificationsResponse> {
  const raw = await requestJson(options, "/api/notifications", { method: "GET" }, RawListNotificationsResponseSchema);
  const notifications: InAppNotification[] = [];
  for (const item of raw.notifications) {
    const parsed = InAppNotificationSchema.safeParse(item);
    if (parsed.success) {
      notifications.push(parsed.data);
    }
  }
  return { ok: true, notifications };
}

export async function dismissInAppNotification(
  options: DismissInAppNotificationOptions,
): Promise<DismissNotificationResponse> {
  return requestJson(
    options,
    `/api/notifications/${encodeURIComponent(options.notificationId)}/dismiss`,
    { method: "POST" },
    DismissNotificationResponseSchema,
  );
}
