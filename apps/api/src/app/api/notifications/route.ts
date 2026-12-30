import { ListNotificationsResponseSchema } from "@diana/contracts";
import { requireAuthSession } from "@/lib/authedRoute";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { listInAppNotifications } from "@/lib/notificationsDb";
import { withOtelRoute } from "@/lib/otel";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request) {
  return withOtelRoute("GET /api/notifications", request, async (_trace, addAttrs) => {
    const auth = await requireAuthSession(request, "notifications", "Notifications service temporarily unavailable");
    if (!auth.ok) {
      return auth.response;
    }

    try {
      const result = await listInAppNotifications(auth.client, auth.session.ownerId);
      const validated = ListNotificationsResponseSchema.parse(result);
      addAttrs({ "notifications.count": validated.notifications.length });
      return jsonNoStore(validated, 200, request);
    } catch {
      return jsonNoStore({ ok: false, error: "Notifications service temporarily unavailable" }, 503, request);
    }
  });
}
