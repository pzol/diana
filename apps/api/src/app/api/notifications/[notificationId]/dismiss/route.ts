import { DismissNotificationResponseSchema, NotificationIdSchema } from "@diana/contracts";
import { requireAuthSession } from "@/lib/authedRoute";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { dismissInAppNotification, NotificationNotFoundError } from "@/lib/notificationsDb";
import { withOtelRoute } from "@/lib/otel";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request, context: { params: Promise<{ notificationId: string }> }) {
  return withOtelRoute("POST /api/notifications/[notificationId]/dismiss", request, async () => {
    const auth = await requireAuthSession(request, "notifications", "Notifications service temporarily unavailable");
    if (!auth.ok) {
      return auth.response;
    }

    const { notificationId: rawId } = await context.params;
    const parsedId = NotificationIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return jsonNoStore({ ok: false, error: "Invalid notification ID" }, 400, request);
    }

    try {
      const result = await dismissInAppNotification(auth.client, auth.session.ownerId, parsedId.data);
      const validated = DismissNotificationResponseSchema.parse(result);
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      if (error instanceof NotificationNotFoundError) {
        return jsonNoStore({ ok: false, error: error.message }, 404, request);
      }
      return jsonNoStore({ ok: false, error: "Notifications service temporarily unavailable" }, 503, request);
    }
  });
}
