import {
  SendMealToFriendResponseSchema,
  SharedMealPayloadSchema,
  pickExtendedNutrients,
  type SendMealToFriendResponse,
  type SharedMealPayload,
} from "@diana/contracts";
import type { FrequentMealBundle } from "../store/foodLogEngine";
import { requestAuthedJson, type AuthedJsonClientBaseOptions } from "./authedJsonClient";

const MEAL_SHARE_TIMEOUT_MS = 10_000;

export class MealShareApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "MealShareApiError";
    this.status = status;
  }
}

export function bundleToSharedMealPayload(bundle: FrequentMealBundle): SharedMealPayload {
  return SharedMealPayloadSchema.parse({
    title: bundle.title,
    typicalHour: bundle.typicalHour,
    items: bundle.items.map((item) => {
      const extended = pickExtendedNutrients(item);
      // Omit alcohol when 0 so older app builds with `.strict()` still open non-alcoholic shares cleanly.
      if (extended.alcohol === 0) {
        delete extended.alcohol;
      }
      return {
        foodId: item.foodId,
        name: item.name,
        ...(item.brand ? { brand: item.brand } : {}),
        source: item.source,
        servingId: item.servingId,
        servingLabel: item.servingLabel,
        servingGrams: item.servingGrams,
        amount: item.amount,
        totalGrams: item.totalGrams,
        kcal: item.kcal,
        protein: item.protein,
        fat: item.fat,
        carbs: item.carbs,
        ...extended,
        ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
      };
    }),
  });
}

const MEAL_SHARE_ERROR_FACTORY = {
  unauthenticated: () => new MealShareApiError(401, "Sign in is required to send a meal to a friend."),
  httpError: ({ status, detail }: { status: number; detail: string | undefined }) =>
    new MealShareApiError(status, detail ?? `Could not send meal (HTTP ${status}).`),
  invalidJson: (status: number) => new MealShareApiError(status, "Invalid response from server."),
  invalidSchema: (status: number) => new MealShareApiError(status, "Unexpected response format from server."),
};

export type SendMealToFriendRequestOptions = AuthedJsonClientBaseOptions & {
  bundle: FrequentMealBundle;
  friendOwnerId: string;
};

export async function sendMealToFriendRequest(
  options: SendMealToFriendRequestOptions,
): Promise<SendMealToFriendResponse> {
  if (!options.bearerToken.trim()) {
    throw MEAL_SHARE_ERROR_FACTORY.unauthenticated();
  }
  const payload = bundleToSharedMealPayload(options.bundle);
  return requestAuthedJson(
    {
      apiUrl: options.apiUrl,
      bearerToken: options.bearerToken,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs ?? MEAL_SHARE_TIMEOUT_MS,
    },
    "/api/shares/send-to-friend",
    {
      method: "POST",
      body: {
        friendOwnerId: options.friendOwnerId.trim(),
        meal: payload,
      },
    },
    SendMealToFriendResponseSchema,
    MEAL_SHARE_ERROR_FACTORY,
  );
}
