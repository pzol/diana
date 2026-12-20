import Constants from "expo-constants";
import { Platform } from "react-native";
import {
  BarcodeLookupResponseSchema,
  FoodSearchResponseSchema,
  POLISH_FOOD_STAPLES,
  roundKcal,
  roundMacro,
  searchFoodsLocally,
  type FoodItem,
  type RemoteSourceStatus,
  type ServingOption,
} from "@diana/contracts";

const OFF_PL_BASE = "https://pl.openfoodfacts.org";
const USER_AGENT = "DianaCalorieTracker/1.0 (Expo Mobile)";

export function resolveApiBaseUrl(): string {
  const configured =
    process.env.EXPO_PUBLIC_API_URL?.trim() ||
    (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl?.trim() ||
    "http://localhost:8000";

  if (Platform.OS === "android" && configured.includes("localhost")) {
    return configured.replace("localhost", "10.0.2.2");
  }
  return configured.replace(/\/+$/, "");
}

type OffProduct = {
  code?: unknown;
  product_name_pl?: unknown;
  product_name?: unknown;
  brands?: unknown;
  serving_size?: unknown;
  serving_quantity?: unknown;
  nutriments?: Record<string, unknown>;
};

function toNum(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.replace(",", "."));
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

function mapOffProduct(product: OffProduct): FoodItem | null {
  const name =
    (typeof product.product_name_pl === "string" && product.product_name_pl.trim()) ||
    (typeof product.product_name === "string" && product.product_name.trim()) ||
    "";
  if (!name) return null;

  const nut = product.nutriments ?? {};
  const kcalDirect = toNum(nut["energy-kcal_100g"]) ?? toNum(nut["energy-kcal"]);
  const kj = toNum(nut["energy_100g"]);
  const kcal = kcalDirect ?? (kj !== null ? kj / 4.184 : null);
  if (kcal === null || kcal > 1000) return null;

  const protein = toNum(nut["proteins_100g"]) ?? 0;
  const fat = toNum(nut["fat_100g"]) ?? 0;
  const carbs = toNum(nut["carbohydrates_100g"]) ?? 0;
  const code = typeof product.code === "string" && product.code.trim() ? product.code.trim() : undefined;
  const brand =
    typeof product.brands === "string" && product.brands.trim()
      ? product.brands.split(",")[0]?.trim() || undefined
      : undefined;

  const servings: ServingOption[] = [{ id: "g", label: "g", grams: 1 }];
  const servingQty = toNum(product.serving_quantity);
  if (servingQty && servingQty >= 5 && servingQty <= 1500) {
    const rounded = Math.round(servingQty);
    servings.push({ id: "porcja", label: `porcja (${rounded} g)`, grams: rounded });
  }

  return {
    id: code ? `off-${code}` : `off-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name,
    ...(brand ? { brand } : {}),
    ...(code ? { barcode: code } : {}),
    source: "openfoodfacts-pl",
    per100g: {
      kcal: roundKcal(kcal),
      protein: roundMacro(protein),
      fat: roundMacro(fat),
      carbs: roundMacro(carbs),
    },
    servings,
    defaultServingId: servings.length > 1 ? "porcja" : "g",
    defaultAmount: servings.length > 1 ? 1 : 100,
  };
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  headers?: Record<string, string>,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchRemotePolishFoods(
  query: string,
  options?: { enabled?: boolean; limit?: number },
): Promise<{ items: FoodItem[]; status: RemoteSourceStatus }> {
  const trimmed = query.trim();
  if (!options?.enabled || trimmed.length < 2) {
    return { items: [], status: "skipped" };
  }
  const limit = options?.limit ?? 20;

  // 1. Try @diana/api BFF first (cached, fast, unified)
  try {
    const apiBase = resolveApiBaseUrl();
    const raw = await fetchJsonWithTimeout(
      `${apiBase}/api/foods/search?q=${encodeURIComponent(trimmed)}&limit=${limit}`,
      2500,
    );
    const parsed = FoodSearchResponseSchema.safeParse(raw);
    if (parsed.success) {
      const remoteOnly = parsed.data.items.filter((i) => i.source === "openfoodfacts-pl");
      return { items: remoteOnly, status: parsed.data.sources.remoteStatus };
    }
  } catch {
    // BFF not running locally; fall back directly to Open Food Facts Poland.
  }

  // 2. Direct Open Food Facts Poland fallback so standalone mobile works out of the box
  try {
    const params = new URLSearchParams({
      search_terms: trimmed,
      search_simple: "1",
      action: "process",
      json: "1",
      page_size: String(limit),
      fields: "code,product_name,product_name_pl,brands,nutriments,serving_size,serving_quantity",
    });
    const payload = (await fetchJsonWithTimeout(`${OFF_PL_BASE}/cgi/search.pl?${params.toString()}`, 4500, {
      "User-Agent": USER_AGENT,
      Accept: "application/json",
    })) as { products?: OffProduct[] };

    const items = (payload.products ?? []).map(mapOffProduct).filter((x): x is FoodItem => x !== null);
    return { items, status: "ok" };
  } catch {
    return { items: [], status: "degraded" };
  }
}

export async function lookupBarcodePolish(
  barcode: string,
): Promise<{ item: FoodItem | null; status: RemoteSourceStatus }> {
  const clean = barcode.replace(/\D/g, "");
  if (clean.length < 4) return { item: null, status: "skipped" };

  try {
    const apiBase = resolveApiBaseUrl();
    const raw = await fetchJsonWithTimeout(`${apiBase}/api/foods/barcode/${encodeURIComponent(clean)}`, 2500);
    const parsed = BarcodeLookupResponseSchema.safeParse(raw);
    if (parsed.success) {
      return { item: parsed.data.item, status: parsed.data.remoteStatus };
    }
  } catch {
    // Direct fallback below.
  }

  try {
    const fields = "code,product_name,product_name_pl,brands,nutriments,serving_size,serving_quantity";
    const payload = (await fetchJsonWithTimeout(
      `${OFF_PL_BASE}/api/v2/product/${encodeURIComponent(clean)}.json?fields=${fields}`,
      4500,
      { "User-Agent": USER_AGENT, Accept: "application/json" },
    )) as { status?: number; product?: OffProduct };
    const item = payload.status === 1 && payload.product ? mapOffProduct(payload.product) : null;
    return { item, status: "ok" };
  } catch {
    return { item: null, status: "degraded" };
  }
}

export function searchLocalPolishCatalog(query: string, customFoods: readonly FoodItem[], limit = 30): FoodItem[] {
  return searchFoodsLocally([...customFoods, ...POLISH_FOOD_STAPLES], query, limit);
}
