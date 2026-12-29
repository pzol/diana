import {
  AI_CREDIT_LOW_THRESHOLD,
  computeAtwaterWarning,
  roundKcal,
  roundMacro,
  sumMacros,
  type AiConfidence,
  type AiRecognizedFoodItem,
  type FoodItem,
  type Macros,
} from "@diana/contracts";
import type { StagedMealItem } from "../../store/foodLogEngine";

export type AiSheetStep = "camera" | "preview" | "analyzing" | "retry" | "out_of_credits" | "review";
export type AiSheetView = "auth_gate" | "out_of_credits" | "analyzing" | "review" | "preview" | "camera" | "retry";

export function resolveAiSheetView(
  step: AiSheetStep,
  isSignedIn: boolean,
  creditsRemaining: number | null,
): AiSheetView {
  if (!isSignedIn) return "auth_gate";
  if (step === "analyzing") return "analyzing";
  if (step === "review") return "review";
  if (creditsRemaining === 0) return "out_of_credits";
  if (step === "out_of_credits") {
    return creditsRemaining !== null && creditsRemaining > 0 ? "camera" : "out_of_credits";
  }
  if (step === "preview") return "preview";
  if (step === "retry") return "retry";
  return "camera";
}

export function formatCreditsRemainingCaption(
  creditsRemaining: number | null,
  opts?: { loading?: boolean },
): { text: string; tone: "muted" | "warning"; showRequestLink: boolean } {
  if (creditsRemaining === null) {
    if (opts?.loading) {
      return { text: "Checking credits…", tone: "muted", showRequestLink: false };
    }
    return { text: "Credits unavailable offline", tone: "muted", showRequestLink: false };
  }
  const safe = Number.isFinite(creditsRemaining) ? Math.max(0, Math.floor(creditsRemaining)) : 0;
  if (safe === 0) {
    return { text: "0 credits remaining", tone: "warning", showRequestLink: true };
  }
  if (safe <= AI_CREDIT_LOW_THRESHOLD) {
    return {
      text: `${safe} ${safe === 1 ? "credit" : "credits"} remaining`,
      tone: "warning",
      showRequestLink: true,
    };
  }
  return { text: `${safe} credits remaining`, tone: "muted", showRequestLink: false };
}

type ParsedPictureSize = {
  raw: string;
  longestEdge: number;
  area: number;
};

/**
 * Selects a bounded camera picture size so uploads stay small and fast:
 * 1. Smallest size whose longest edge is in [800, 1400]
 * 2. Else smallest size with longest edge >= 1024
 * 3. Else largest size with longest edge <= 1600
 * 4. Else undefined
 */
export function pickBoundedPictureSize(sizes: readonly string[]): string | undefined {
  const parsed: ParsedPictureSize[] = [];
  for (const raw of sizes) {
    const match = /^(\d+)\s*[xX]\s*(\d+)$/.exec(raw.trim());
    if (!match) continue;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) continue;
    parsed.push({
      raw,
      longestEdge: Math.max(width, height),
      area: width * height,
    });
  }

  if (parsed.length === 0) return undefined;

  const bySmallest = (a: ParsedPictureSize, b: ParsedPictureSize) => a.longestEdge - b.longestEdge || a.area - b.area;
  const byLargest = (a: ParsedPictureSize, b: ParsedPictureSize) => b.longestEdge - a.longestEdge || b.area - a.area;

  const ideal = parsed.filter((s) => s.longestEdge >= 800 && s.longestEdge <= 1400).sort(bySmallest);
  if (ideal[0]) return ideal[0].raw;

  const atLeast1024 = parsed.filter((s) => s.longestEdge >= 1024).sort(bySmallest);
  if (atLeast1024[0]) return atLeast1024[0].raw;

  const atMost1600 = parsed.filter((s) => s.longestEdge <= 1600).sort(byLargest);
  if (atMost1600[0]) return atMost1600[0].raw;

  return undefined;
}

export type AiPhotoSource = "camera" | "gallery";

function normalizeDirectoryPrefix(dirUri: string): string {
  const trimmed = dirUri.trim();
  if (!trimmed) return "";
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

/**
 * Camera captures always create disposable temp files owned by this flow.
 * Gallery picks via `expo-image-picker` write a temporary copy into the app's
 * cache directory — delete that cache copy when the URI is strictly inside
 * `cacheDirUri`, while never touching user originals outside the app cache.
 */
export function shouldDeleteSourcePhotoUri(source: AiPhotoSource, uri?: string, cacheDirUri?: string): boolean {
  if (source === "camera") return true;
  if (!uri || !cacheDirUri) return false;
  const prefix = normalizeDirectoryPrefix(cacheDirUri);
  if (!prefix) return false;
  if (uri.includes("..")) return false;
  return uri.startsWith(prefix) && uri.length > prefix.length;
}

export function resolvePhotoDimensions(asset: {
  width?: number | null;
  height?: number | null;
}): { width: number; height: number } | undefined {
  const { width, height } = asset;
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return undefined;
  }
  return { width, height };
}

export function detectAiLocale(): "pl" | "en" {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (typeof locale === "string" && locale.toLowerCase().startsWith("pl")) {
      return "pl";
    }
  } catch {
    // Non-fatal: fall back to English if Intl locale lookup is unavailable.
  }
  return "en";
}

export function computeDownscaleResize(
  width: number,
  height: number,
  maxEdge = 768,
): { width: number } | { height: number } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(maxEdge)) return null;
  if (width <= 0 || height <= 0 || maxEdge <= 0) return null;
  if (width >= height && width > maxEdge) return { width: maxEdge };
  if (height > width && height > maxEdge) return { height: maxEdge };
  return null;
}

export type EditableAiMacroField = "kcal" | "protein" | "fat" | "carbs" | "fiber" | "alcohol";

export type EditableAiFoodItem = {
  id: string;
  selected: boolean;
  name: string;
  gramsText: string;
  kcalText: string;
  proteinText: string;
  fatText: string;
  carbsText: string;
  fiberText: string;
  alcoholText: string;
  per100g: Macros;
  glycemicIndex?: number;
  confidence: AiConfidence;
  notes?: string;
  atwaterWarning?: string;
};

export function parseEditableGrams(gramsText: string): number {
  const normalized = gramsText.trim().replace(",", ".");
  if (!normalized) return 0;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(5000, Math.round(parsed * 10) / 10);
}

export function parseEditableMacro(text: string): number {
  const normalized = text.trim().replace(",", ".");
  if (!normalized) return 0;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
}

function scalePer100gToPortion(per100g: Macros, grams: number): Macros {
  if (grams <= 0) {
    return {
      kcal: 0,
      protein: 0,
      fat: 0,
      carbs: 0,
      ...(per100g.fiber !== undefined ? { fiber: 0 } : {}),
      ...(per100g.alcohol !== undefined ? { alcohol: 0 } : {}),
    };
  }
  const factor = grams / 100;
  return {
    kcal: roundKcal(per100g.kcal * factor),
    protein: roundMacro(per100g.protein * factor),
    fat: roundMacro(per100g.fat * factor),
    carbs: roundMacro(per100g.carbs * factor),
    ...(per100g.fiber !== undefined ? { fiber: roundMacro(per100g.fiber * factor) } : {}),
    ...(per100g.alcohol !== undefined ? { alcohol: roundMacro(per100g.alcohol * factor) } : {}),
  };
}

export function buildEditableAiItems(items: readonly AiRecognizedFoodItem[]): EditableAiFoodItem[] {
  return items.map((item, idx) => {
    const grams = Math.round(item.estimatedGrams);
    const per100g: Macros = {
      kcal: roundKcal(item.per100g.kcal),
      protein: roundMacro(item.per100g.protein),
      fat: roundMacro(item.per100g.fat),
      carbs: roundMacro(item.per100g.carbs),
      ...(item.per100g.fiber !== undefined ? { fiber: roundMacro(item.per100g.fiber) } : {}),
      ...(item.per100g.alcohol !== undefined ? { alcohol: roundMacro(item.per100g.alcohol) } : {}),
    };
    const portion = scalePer100gToPortion(per100g, grams);
    const atwaterWarning = item.atwaterWarning ?? computeAtwaterWarning(per100g);

    return {
      id: `ai-row-${idx + 1}`,
      selected: true,
      name: item.name,
      gramsText: String(grams),
      kcalText: String(portion.kcal),
      proteinText: String(portion.protein),
      fatText: String(portion.fat),
      carbsText: String(portion.carbs),
      fiberText: portion.fiber !== undefined ? String(portion.fiber) : "",
      alcoholText: portion.alcohol !== undefined ? String(portion.alcohol) : "",
      per100g,
      ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
      confidence: item.confidence,
      ...(item.notes ? { notes: item.notes } : {}),
      ...(atwaterWarning ? { atwaterWarning } : {}),
    };
  });
}

export function updateEditableItemGrams(item: EditableAiFoodItem, nextGramsText: string): EditableAiFoodItem {
  const grams = parseEditableGrams(nextGramsText);
  if (grams <= 0) {
    return {
      ...item,
      gramsText: nextGramsText,
      kcalText: "0",
      proteinText: "0",
      fatText: "0",
      carbsText: "0",
      fiberText: item.per100g.fiber !== undefined ? "0" : "",
      alcoholText: item.per100g.alcohol !== undefined ? "0" : "",
    };
  }
  const portion = scalePer100gToPortion(item.per100g, grams);
  return {
    ...item,
    gramsText: nextGramsText,
    kcalText: String(portion.kcal),
    proteinText: String(portion.protein),
    fatText: String(portion.fat),
    carbsText: String(portion.carbs),
    fiberText: portion.fiber !== undefined ? String(portion.fiber) : "",
    alcoholText: portion.alcohol !== undefined ? String(portion.alcohol) : "",
  };
}

export function updateEditableItemMacro(
  item: EditableAiFoodItem,
  field: EditableAiMacroField,
  nextText: string,
): EditableAiFoodItem {
  const textPatch: Partial<
    Pick<EditableAiFoodItem, "kcalText" | "proteinText" | "fatText" | "carbsText" | "fiberText" | "alcoholText">
  > =
    field === "kcal"
      ? { kcalText: nextText }
      : field === "protein"
        ? { proteinText: nextText }
        : field === "fat"
          ? { fatText: nextText }
          : field === "carbs"
            ? { carbsText: nextText }
            : field === "fiber"
              ? { fiberText: nextText }
              : { alcoholText: nextText };

  const grams = parseEditableGrams(item.gramsText);
  if (grams <= 0) {
    return {
      ...item,
      ...textPatch,
    };
  }

  if (field === "fiber" && !nextText.trim()) {
    const { fiber: _removed, ...restPer100g } = item.per100g;
    void _removed;
    return {
      ...item,
      ...textPatch,
      per100g: restPer100g,
    };
  }

  if (field === "alcohol" && !nextText.trim()) {
    const { alcohol: _removed, ...restPer100g } = item.per100g;
    void _removed;
    const atwaterWarning = computeAtwaterWarning(restPer100g);
    const nextItem: EditableAiFoodItem = {
      ...item,
      ...textPatch,
      per100g: restPer100g,
    };
    if (atwaterWarning) {
      nextItem.atwaterWarning = atwaterWarning;
    } else {
      delete nextItem.atwaterWarning;
    }
    return nextItem;
  }

  const portionValue = parseEditableMacro(nextText);
  const per100Value =
    field === "kcal" ? roundKcal((portionValue * 100) / grams) : roundMacro((portionValue * 100) / grams);
  const updatedPer100g: Macros = {
    ...item.per100g,
    [field]: per100Value,
  };
  const atwaterWarning = computeAtwaterWarning(updatedPer100g);

  const nextItem: EditableAiFoodItem = {
    ...item,
    ...textPatch,
    per100g: updatedPer100g,
  };
  if (atwaterWarning) {
    nextItem.atwaterWarning = atwaterWarning;
  } else {
    delete nextItem.atwaterWarning;
  }
  return nextItem;
}

export function computeEditableItemMacros(item: EditableAiFoodItem): Macros {
  const grams = parseEditableGrams(item.gramsText);
  if (grams <= 0) {
    return {
      kcal: 0,
      protein: 0,
      fat: 0,
      carbs: 0,
      ...(item.per100g.fiber !== undefined ? { fiber: 0 } : {}),
      ...(item.per100g.alcohol !== undefined ? { alcohol: 0 } : {}),
    };
  }
  const hasFiber = item.fiberText.trim().length > 0;
  const hasAlcohol = item.alcoholText.trim().length > 0;
  return {
    kcal: roundKcal(parseEditableMacro(item.kcalText)),
    protein: roundMacro(parseEditableMacro(item.proteinText)),
    fat: roundMacro(parseEditableMacro(item.fatText)),
    carbs: roundMacro(parseEditableMacro(item.carbsText)),
    ...(hasFiber ? { fiber: roundMacro(parseEditableMacro(item.fiberText)) } : {}),
    ...(hasAlcohol ? { alcohol: roundMacro(parseEditableMacro(item.alcoholText)) } : {}),
  };
}

export function summarizeSelectedAiItems(items: readonly EditableAiFoodItem[]): {
  selectedCount: number;
  totalGrams: number;
  macros: Macros;
} {
  let selectedCount = 0;
  let totalGrams = 0;
  const macroList: Macros[] = [];

  for (const item of items) {
    if (!item.selected) continue;
    const grams = parseEditableGrams(item.gramsText);
    if (grams <= 0 || !item.name.trim()) continue;
    selectedCount += 1;
    totalGrams += grams;
    macroList.push(computeEditableItemMacros(item));
  }

  return {
    selectedCount,
    totalGrams: Math.round(totalGrams * 10) / 10,
    macros: sumMacros(macroList),
  };
}

let fallbackSeq = 0;
function defaultIdFactory(): string {
  fallbackSeq += 1;
  return `ai-food-${Date.now().toString(36)}-${fallbackSeq.toString(36)}`;
}

export function aiItemsToStagedMealItems(
  items: readonly EditableAiFoodItem[],
  idFactory: () => string = defaultIdFactory,
): StagedMealItem[] {
  const staged: StagedMealItem[] = [];

  for (const item of items) {
    if (!item.selected) continue;
    const name = item.name.trim();
    const grams = parseEditableGrams(item.gramsText);
    if (!name || grams <= 0) continue;

    const foodId = idFactory();
    const food: FoodItem = {
      id: foodId,
      name,
      source: "custom",
      aiRecognized: true,
      per100g: {
        kcal: roundKcal(item.per100g.kcal),
        protein: roundMacro(item.per100g.protein),
        fat: roundMacro(item.per100g.fat),
        carbs: roundMacro(item.per100g.carbs),
        ...(item.per100g.fiber !== undefined ? { fiber: roundMacro(item.per100g.fiber) } : {}),
        ...(item.per100g.alcohol !== undefined ? { alcohol: roundMacro(item.per100g.alcohol) } : {}),
      },
      ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: grams,
    };

    staged.push({
      kind: "food",
      key: idFactory(),
      food,
      servingId: "g",
      amount: grams,
    });
  }

  return staged;
}
