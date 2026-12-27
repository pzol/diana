import { Platform, Share } from "react-native";
import {
  CreateShareResponseSchema,
  GetShareResponseSchema,
  ShareIdSchema,
  SharedMealPayloadSchema,
  formatKcal,
  pickExtendedNutrients,
  sumMacros,
  type SharedMealPayload,
} from "@diana/contracts";
import { getAuthSessionSnapshot } from "@/lib/auth/authStore";
import { getSyncApiUrl } from "@/lib/sync/syncClient";
import type { FrequentMealBundle } from "@/store/foodLogEngine";

const SHARE_TIMEOUT_MS = 10_000;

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

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = SHARE_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function createMealShareLink(
  meal: SharedMealPayload,
): Promise<{ shareId: string; url: string; createdAt: string }> {
  const validated = SharedMealPayloadSchema.parse(meal);
  const baseUrl = getSyncApiUrl();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const sessionToken = getAuthSessionSnapshot().sessionToken;
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }

  const res = await fetchWithTimeout(`${baseUrl}/api/shares`, {
    method: "POST",
    headers,
    body: JSON.stringify(validated),
  });

  if (!res.ok) {
    let message = `Share failed (HTTP ${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: unknown };
      if (typeof errBody.error === "string" && errBody.error.trim()) {
        message = errBody.error.trim();
      }
    } catch {
      // Ignore JSON parse error on error response.
    }
    throw new Error(message);
  }

  const json = (await res.json()) as unknown;
  const parsed = CreateShareResponseSchema.parse(json);
  return {
    shareId: parsed.shareId,
    url: parsed.url,
    createdAt: parsed.createdAt,
  };
}

export async function fetchSharedMeal(
  rawShareId: string,
): Promise<{ shareId: string; meal: SharedMealPayload; createdAt: string }> {
  const parsedId = ShareIdSchema.safeParse(rawShareId);
  if (!parsedId.success) {
    throw new Error("This share link is invalid.");
  }

  const baseUrl = getSyncApiUrl();
  const res = await fetchWithTimeout(`${baseUrl}/api/shares/${encodeURIComponent(parsedId.data)}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });

  if (res.status === 404) {
    throw new Error("Shared meal not found.");
  }
  if (!res.ok) {
    throw new Error(`Could not load shared meal (HTTP ${res.status}).`);
  }

  const json = (await res.json()) as unknown;
  const parsed = GetShareResponseSchema.parse(json);
  return {
    shareId: parsed.shareId,
    meal: parsed.meal,
    createdAt: parsed.createdAt,
  };
}

export async function shareMealBundle(bundle: FrequentMealBundle): Promise<{ shareId: string; url: string }> {
  const payload = bundleToSharedMealPayload(bundle);
  const created = await createMealShareLink(payload);
  const totals = sumMacros(payload.items);
  const message = `${payload.title} (${formatKcal(totals.kcal)} kcal)\n${created.url}`;

  if (Platform.OS === "web") {
    const nav = globalThis.navigator as
      | {
          share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
          clipboard?: { writeText?: (text: string) => Promise<void> };
        }
      | undefined;
    if (typeof nav?.share === "function") {
      try {
        await nav.share({ title: payload.title, text: message, url: created.url });
      } catch {
        // User dismissed web share sheet.
      }
    } else if (typeof nav?.clipboard?.writeText === "function") {
      await nav.clipboard.writeText(created.url);
    }
  } else {
    await Share.share({
      title: payload.title,
      message,
      url: created.url,
    });
  }

  return { shareId: created.shareId, url: created.url };
}
