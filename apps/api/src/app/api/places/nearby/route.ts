import { NearbyPlacesRequestSchema, NearbyPlacesResponseSchema } from "@diana/contracts";
import { readBoundedJsonBody, requireAuthSession } from "@/lib/authedRoute";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { lookupNearbyPlaces } from "@/lib/googlePlaces";
import { withOtelRoute } from "@/lib/otel";

const PLACES_MAX_BODY_BYTES = 8 * 1024;
const UNAVAILABLE_MESSAGE = "Places service temporarily unavailable";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/places/nearby", request, async (_trace, addAttrs) => {
    const auth = await requireAuthSession(request, "places", UNAVAILABLE_MESSAGE);
    if (!auth.ok) {
      return auth.response;
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      PLACES_MAX_BODY_BYTES,
      NearbyPlacesRequestSchema,
      "Invalid nearby places lookup payload",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const result = await lookupNearbyPlaces(bodyResult.data);
    addAttrs({
      "places.status": result.status,
      "places.candidates": result.candidates.length,
    });
    return jsonNoStore(NearbyPlacesResponseSchema.parse(result), 200, request);
  });
}
