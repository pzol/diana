import {
  AI_CREDIT_LOW_THRESHOLD,
  computeAtwaterWarning,
  roundKcal,
  roundMacro,
  sumMacros,
  type AiConfidence,
  type AiRecognizedFoodItem,
  type FoodItem,
  type FoodPhoto,
  type Macros,
} from "@diana/contracts";
import { stripPhotoId, type StagedMealItem } from "../../store/foodLogEngine";
import type { PreparedStoragePhoto } from "./aiPhotoPrepCore";

export const MAX_AI_BATCH_PHOTOS = 5;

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

export type AiBatchPhoto = {
  id: string;
  imageBase64: string;
  note: string;
  storagePhoto?: PreparedStoragePhoto;
};

export type AiBatchFailureReason = "empty" | "insufficient_credits" | "rate_limited" | "auth" | "error";

export type AiBatchFailedPhoto = {
  photo: AiBatchPhoto;
  index: number;
  reason: AiBatchFailureReason;
  message: string;
};

export type AiPhotoReviewMeta = {
  photoNumber: number;
  mealTitle: string;
  imageBase64: string;
};

export type EditableAiPhotoGroup = {
  batchPhotoId: string;
  photoNumber: number;
  mealTitle: string;
  imageBase64: string;
  items: EditableAiFoodItem[];
};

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
  batchPhotoId?: string;
  selected: boolean;
  name: string;
  gramsText: string;
  baselineGrams?: number;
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

export const AI_PORTION_SCALE_PRESETS = [
  { value: 0.25, label: "¼×" },
  { value: 0.5, label: "½×" },
  { value: 0.75, label: "¾×" },
  { value: 1, label: "1×" },
  { value: 1.5, label: "1.5×" },
  { value: 2, label: "2×" },
] as const;

export const CUSTOM_PORTION_SCALE_MIN = 0.1;
export const CUSTOM_PORTION_SCALE_MAX = 10;
const PORTION_SCALE_EPSILON = 0.001;

export function isSamePortionScale(a: number, b: number): boolean {
  return Math.abs(a - b) <= PORTION_SCALE_EPSILON;
}

export function parseCustomPortionScale(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (!normalized) return null;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < CUSTOM_PORTION_SCALE_MIN || parsed > CUSTOM_PORTION_SCALE_MAX) {
    return null;
  }
  return Math.round(parsed * 100) / 100;
}

export function isCustomPortionScale(scale: number | null): boolean {
  if (scale === null || !Number.isFinite(scale)) return false;
  return !AI_PORTION_SCALE_PRESETS.some((preset) => Math.abs(preset.value - scale) <= PORTION_SCALE_EPSILON);
}

export function formatPortionScaleLabel(scale: number): string {
  const preset = AI_PORTION_SCALE_PRESETS.find((p) => Math.abs(p.value - scale) <= PORTION_SCALE_EPSILON);
  if (preset) return preset.label;
  return `${Number(scale.toFixed(2))}×`;
}

export const HIDDEN_CALORIE_PRESETS = [
  {
    key: "olive_oil",
    shortLabel: "+1 tbsp Olive Oil",
    name: "Olive oil",
    grams: 13.5,
    per100g: { kcal: 884, protein: 0, fat: 100, carbs: 0 },
  },
  {
    key: "butter",
    shortLabel: "+Butter",
    name: "Butter",
    grams: 14.2,
    per100g: { kcal: 717, protein: 0.9, fat: 81.1, carbs: 0.1 },
  },
  {
    key: "sauce",
    shortLabel: "+Sauce",
    name: "Sauce / dressing",
    grams: 30,
    per100g: { kcal: 200, protein: 1.7, fat: 15, carbs: 15 },
  },
] as const;

export type HiddenCaloriePresetKey = (typeof HIDDEN_CALORIE_PRESETS)[number]["key"];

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
      baselineGrams: grams,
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

export function updateEditableItemGramsWithBaseline(
  item: EditableAiFoodItem,
  nextGramsText: string,
  activeScale: number | null,
): EditableAiFoodItem {
  const updated = updateEditableItemGrams(item, nextGramsText);
  const grams = parseEditableGrams(nextGramsText);
  if (grams <= 0) {
    return updated;
  }
  const divisor = activeScale !== null && Number.isFinite(activeScale) && activeScale > 0 ? activeScale : 1;
  return {
    ...updated,
    baselineGrams: Math.round((grams / divisor) * 10) / 10,
  };
}

function clampScaledGrams(base: number, multiplier: number): number {
  return Math.min(5000, Math.max(0.1, Math.round(base * multiplier * 10) / 10));
}

function scaleEditableItemFromBaseline(item: EditableAiFoodItem, multiplier: number): EditableAiFoodItem {
  const base =
    item.baselineGrams !== undefined && Number.isFinite(item.baselineGrams) && item.baselineGrams > 0
      ? item.baselineGrams
      : parseEditableGrams(item.gramsText);
  if (base <= 0) return item;
  const scaled = clampScaledGrams(base, multiplier);
  const updated = updateEditableItemGrams(item, String(scaled));
  return {
    ...updated,
    baselineGrams: base,
  };
}

export function applyWholeMealPortionScale(
  items: readonly EditableAiFoodItem[],
  multiplier: number,
): EditableAiFoodItem[] {
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    return [...items];
  }
  return items.map((item) => (item.selected ? scaleEditableItemFromBaseline(item, multiplier) : item));
}

export function applyGroupPortionScale(
  items: readonly EditableAiFoodItem[],
  batchPhotoId: string,
  multiplier: number,
): EditableAiFoodItem[] {
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    return [...items];
  }
  return items.map((item) =>
    item.selected && (item.batchPhotoId ?? "") === batchPhotoId
      ? scaleEditableItemFromBaseline(item, multiplier)
      : item,
  );
}

export function deriveUniformGroupScale(
  photoIds: readonly string[],
  groupScales: Readonly<Record<string, number | null>>,
): number | null {
  if (photoIds.length === 0) return null;
  let first: number | null = null;
  for (const photoId of photoIds) {
    const scale = photoId in groupScales ? groupScales[photoId]! : 1;
    if (scale === null || !Number.isFinite(scale)) return null;
    if (first === null) {
      first = scale;
    } else if (Math.abs(scale - first) > PORTION_SCALE_EPSILON) {
      return null;
    }
  }
  return first;
}

export function buildUniformGroupScales(
  photoIds: readonly string[],
  scale: number,
): { groupScales: Record<string, number | null>; appliedGroupScales: Record<string, number> } {
  const groupScales: Record<string, number | null> = {};
  const appliedGroupScales: Record<string, number> = {};
  for (const id of photoIds) {
    groupScales[id] = scale;
    appliedGroupScales[id] = scale;
  }
  return { groupScales, appliedGroupScales };
}

export function summarizePhotoGroup(items: readonly EditableAiFoodItem[]): {
  checkedCount: number;
  kcal: number;
} {
  let checkedCount = 0;
  let kcal = 0;

  for (const item of items) {
    if (!item.selected) continue;
    checkedCount += 1;
    const grams = parseEditableGrams(item.gramsText);
    if (grams <= 0 || !item.name.trim()) continue;
    kcal += computeEditableItemMacros(item).kcal;
  }

  return {
    checkedCount,
    kcal: roundKcal(kcal),
  };
}

export type RemovedEditableAiItem = {
  item: EditableAiFoodItem;
  index: number;
};

export function removeEditableAiItemAt(
  items: readonly EditableAiFoodItem[],
  id: string,
): { items: EditableAiFoodItem[]; removed: RemovedEditableAiItem | null } {
  const index = items.findIndex((item) => item.id === id);
  if (index === -1) {
    return { items: [...items], removed: null };
  }
  return {
    items: [...items.slice(0, index), ...items.slice(index + 1)],
    removed: { item: items[index]!, index },
  };
}

export function restoreEditableAiItem(
  items: readonly EditableAiFoodItem[],
  removed: RemovedEditableAiItem,
): EditableAiFoodItem[] {
  if (items.some((item) => item.id === removed.item.id)) {
    return [...items];
  }
  const clampedIndex = Math.min(Math.max(0, Math.floor(removed.index)), items.length);
  return [...items.slice(0, clampedIndex), removed.item, ...items.slice(clampedIndex)];
}

export type RemovedReviewPhoto = {
  batchPhotoId: string;
  photoNumber: number;
  mealTitle: string;
  photo: AiBatchPhoto | null;
  batchPhotoIndex: number;
  photoMeta: AiPhotoReviewMeta | null;
  removedItems: RemovedEditableAiItem[];
  groupScale?: number | null;
  appliedGroupScale?: number;
};

type ReviewPhotoRemovalState = {
  items: readonly EditableAiFoodItem[];
  batchPhotos: readonly AiBatchPhoto[];
  photoMetaById: Readonly<Record<string, AiPhotoReviewMeta>>;
  failedPhotos?: readonly AiBatchFailedPhoto[];
  groupScales: Readonly<Record<string, number | null>>;
  appliedGroupScales: Readonly<Record<string, number>>;
};

type ReviewPhotoRemovalResult = {
  items: EditableAiFoodItem[];
  batchPhotos: AiBatchPhoto[];
  photoMetaById: Record<string, AiPhotoReviewMeta>;
  failedPhotos: AiBatchFailedPhoto[];
  groupScales: Record<string, number | null>;
  appliedGroupScales: Record<string, number>;
  mealTitle: string;
  removed: RemovedReviewPhoto | null;
};

type ReviewPhotoRestoreResult = Omit<ReviewPhotoRemovalResult, "removed">;

function reindexBatchPhotoPositions(
  batchPhotos: readonly AiBatchPhoto[],
  photoMetaById: Readonly<Record<string, AiPhotoReviewMeta>>,
  failedPhotos: readonly AiBatchFailedPhoto[],
): {
  photoMetaById: Record<string, AiPhotoReviewMeta>;
  failedPhotos: AiBatchFailedPhoto[];
} {
  const indexByPhotoId = new Map<string, number>();
  const nextPhotoMetaById: Record<string, AiPhotoReviewMeta> = {};

  for (let i = 0; i < batchPhotos.length; i += 1) {
    const id = batchPhotos[i]!.id;
    indexByPhotoId.set(id, i);
    const meta = photoMetaById[id];
    if (meta) {
      nextPhotoMetaById[id] = { ...meta, photoNumber: i + 1 };
    }
  }

  let extraNumber = batchPhotos.length + 1;
  const extraMetaEntries = Object.entries(photoMetaById)
    .filter(([id]) => !(id in nextPhotoMetaById))
    .sort(([, a], [, b]) => a.photoNumber - b.photoNumber);
  for (const [id, meta] of extraMetaEntries) {
    nextPhotoMetaById[id] = { ...meta, photoNumber: extraNumber };
    extraNumber += 1;
  }

  const nextFailedPhotos = failedPhotos.map((failed) => {
    const nextIndex = indexByPhotoId.get(failed.photo.id);
    return nextIndex !== undefined && nextIndex !== failed.index ? { ...failed, index: nextIndex } : failed;
  });

  return { photoMetaById: nextPhotoMetaById, failedPhotos: nextFailedPhotos };
}

export function removeReviewPhoto(state: ReviewPhotoRemovalState, batchPhotoId: string): ReviewPhotoRemovalResult {
  const failedPhotos = state.failedPhotos ?? [];
  const batchPhotoIndex = state.batchPhotos.findIndex((photo) => photo.id === batchPhotoId);
  const photoMeta = batchPhotoId in state.photoMetaById ? state.photoMetaById[batchPhotoId]! : null;
  const hasMatchingItem = state.items.some((item) => item.batchPhotoId === batchPhotoId);

  if (batchPhotoIndex === -1 && !photoMeta && !hasMatchingItem) {
    return {
      items: [...state.items],
      batchPhotos: [...state.batchPhotos],
      photoMetaById: { ...state.photoMetaById },
      failedPhotos: [...failedPhotos],
      groupScales: { ...state.groupScales },
      appliedGroupScales: { ...state.appliedGroupScales },
      mealTitle: buildSelectedBatchMealTitle(state.items, state.photoMetaById),
      removed: null,
    };
  }

  const nextItems: EditableAiFoodItem[] = [];
  const removedItems: RemovedEditableAiItem[] = [];
  for (let i = 0; i < state.items.length; i += 1) {
    const item = state.items[i]!;
    if (item.batchPhotoId === batchPhotoId) {
      removedItems.push({ item, index: i });
    } else {
      nextItems.push(item);
    }
  }

  const photo = batchPhotoIndex !== -1 ? state.batchPhotos[batchPhotoIndex]! : null;
  const nextBatchPhotos =
    batchPhotoIndex !== -1
      ? [...state.batchPhotos.slice(0, batchPhotoIndex), ...state.batchPhotos.slice(batchPhotoIndex + 1)]
      : [...state.batchPhotos];

  const remainingMeta: Record<string, AiPhotoReviewMeta> = {};
  for (const [id, meta] of Object.entries(state.photoMetaById)) {
    if (id !== batchPhotoId) {
      remainingMeta[id] = meta;
    }
  }
  const { photoMetaById: nextPhotoMetaById, failedPhotos: nextFailedPhotos } = reindexBatchPhotoPositions(
    nextBatchPhotos,
    remainingMeta,
    failedPhotos,
  );

  const nextGroupScales: Record<string, number | null> = { ...state.groupScales };
  const hasGroupScale = batchPhotoId in state.groupScales;
  const groupScale = hasGroupScale ? state.groupScales[batchPhotoId] : undefined;
  delete nextGroupScales[batchPhotoId];

  const nextAppliedGroupScales: Record<string, number> = { ...state.appliedGroupScales };
  const hasAppliedGroupScale = batchPhotoId in state.appliedGroupScales;
  const appliedGroupScale = hasAppliedGroupScale ? state.appliedGroupScales[batchPhotoId] : undefined;
  delete nextAppliedGroupScales[batchPhotoId];

  const removed: RemovedReviewPhoto = {
    batchPhotoId,
    photoNumber: photoMeta ? photoMeta.photoNumber : batchPhotoIndex !== -1 ? batchPhotoIndex + 1 : 1,
    mealTitle: photoMeta?.mealTitle.trim() ? photoMeta.mealTitle.trim() : "AI Food Photo",
    photo,
    batchPhotoIndex,
    photoMeta,
    removedItems,
    ...(hasGroupScale ? { groupScale } : {}),
    ...(appliedGroupScale !== undefined ? { appliedGroupScale } : {}),
  };

  return {
    items: nextItems,
    batchPhotos: nextBatchPhotos,
    photoMetaById: nextPhotoMetaById,
    failedPhotos: nextFailedPhotos,
    groupScales: nextGroupScales,
    appliedGroupScales: nextAppliedGroupScales,
    mealTitle: buildSelectedBatchMealTitle(nextItems, nextPhotoMetaById),
    removed,
  };
}

export function restoreReviewPhoto(
  state: ReviewPhotoRemovalState,
  removed: RemovedReviewPhoto,
): ReviewPhotoRestoreResult {
  const failedPhotos = state.failedPhotos ?? [];
  let nextBatchPhotos = [...state.batchPhotos];
  if (removed.photo && !nextBatchPhotos.some((photo) => photo.id === removed.photo!.id)) {
    const rawIndex = removed.batchPhotoIndex >= 0 ? Math.floor(removed.batchPhotoIndex) : nextBatchPhotos.length;
    const clampedIndex = Math.min(Math.max(0, rawIndex), nextBatchPhotos.length);
    nextBatchPhotos = [
      ...nextBatchPhotos.slice(0, clampedIndex),
      removed.photo,
      ...nextBatchPhotos.slice(clampedIndex),
    ];
  }

  const combinedMeta: Record<string, AiPhotoReviewMeta> = { ...state.photoMetaById };
  if (removed.photoMeta && !(removed.batchPhotoId in combinedMeta)) {
    combinedMeta[removed.batchPhotoId] = removed.photoMeta;
  }

  const { photoMetaById: nextPhotoMetaById, failedPhotos: nextFailedPhotos } = reindexBatchPhotoPositions(
    nextBatchPhotos,
    combinedMeta,
    failedPhotos,
  );

  const sortedRemovedItems = [...removed.removedItems].sort((a, b) => a.index - b.index);
  let nextItems = [...state.items];
  for (const entry of sortedRemovedItems) {
    nextItems = restoreEditableAiItem(nextItems, entry);
  }

  const nextGroupScales: Record<string, number | null> = { ...state.groupScales };
  if (removed.groupScale !== undefined) {
    nextGroupScales[removed.batchPhotoId] = removed.groupScale;
  }

  const nextAppliedGroupScales: Record<string, number> = { ...state.appliedGroupScales };
  if (removed.appliedGroupScale !== undefined) {
    nextAppliedGroupScales[removed.batchPhotoId] = removed.appliedGroupScale;
  }

  return {
    items: nextItems,
    batchPhotos: nextBatchPhotos,
    photoMetaById: nextPhotoMetaById,
    failedPhotos: nextFailedPhotos,
    groupScales: nextGroupScales,
    appliedGroupScales: nextAppliedGroupScales,
    mealTitle: buildSelectedBatchMealTitle(nextItems, nextPhotoMetaById),
  };
}

export function applyScaleToNewItems(
  items: readonly EditableAiFoodItem[],
  newItemCount: number,
  multiplier: number,
): EditableAiFoodItem[] {
  if (newItemCount <= 0 || !Number.isFinite(multiplier) || multiplier <= 0 || multiplier === 1) {
    return [...items];
  }
  const keepCount = Math.max(0, items.length - newItemCount);
  return [...items.slice(0, keepCount), ...applyWholeMealPortionScale(items.slice(keepCount), multiplier)];
}

export function toggleEditableAiItemSelected(item: EditableAiFoodItem, activeScale: number): EditableAiFoodItem {
  const nextSelected = !item.selected;
  if (!nextSelected) {
    return { ...item, selected: false };
  }
  const reselected: EditableAiFoodItem = { ...item, selected: true };
  if (!Number.isFinite(activeScale) || activeScale <= 0) {
    return reselected;
  }
  return scaleEditableItemFromBaseline(reselected, activeScale);
}

export function formatHiddenCalorieChipLabel(preset: (typeof HIDDEN_CALORIE_PRESETS)[number], scale = 1): string {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const grams = clampScaledGrams(preset.grams, safeScale);
  const kcal = roundKcal((preset.per100g.kcal * grams) / 100);
  return `${preset.shortLabel} (${kcal})`;
}

export function pickDefaultBatchPhotoIdForManualItem(
  batchPhotos: readonly AiBatchPhoto[],
  photoMetaById: Readonly<Record<string, AiPhotoReviewMeta>>,
): string | undefined {
  for (const photo of batchPhotos) {
    if (photoMetaById[photo.id]) {
      return photo.id;
    }
  }
  return undefined;
}

export function buildHiddenCalorieEditableItem(
  presetKey: HiddenCaloriePresetKey,
  opts?: { id?: string; batchPhotoId?: string; scale?: number },
): EditableAiFoodItem {
  const preset = HIDDEN_CALORIE_PRESETS.find((entry) => entry.key === presetKey);
  if (!preset) {
    throw new Error(`Unknown hidden calorie preset: ${String(presetKey)}`);
  }
  const scale = opts?.scale !== undefined && Number.isFinite(opts.scale) && opts.scale > 0 ? opts.scale : 1;
  const baselineGrams = preset.grams;
  const grams = clampScaledGrams(baselineGrams, scale);
  const per100g: Macros = {
    kcal: roundKcal(preset.per100g.kcal),
    protein: roundMacro(preset.per100g.protein),
    fat: roundMacro(preset.per100g.fat),
    carbs: roundMacro(preset.per100g.carbs),
  };
  const portion = scalePer100gToPortion(per100g, grams);
  const atwaterWarning = computeAtwaterWarning(per100g);

  return {
    id: opts?.id ?? defaultIdFactory(),
    ...(opts?.batchPhotoId ? { batchPhotoId: opts.batchPhotoId } : {}),
    selected: true,
    name: preset.name,
    gramsText: String(grams),
    baselineGrams,
    kcalText: String(portion.kcal),
    proteinText: String(portion.protein),
    fatText: String(portion.fat),
    carbsText: String(portion.carbs),
    fiberText: "",
    alcoholText: "",
    per100g,
    confidence: "high",
    ...(atwaterWarning ? { atwaterWarning } : {}),
  };
}

export function getEditableAiItemValidationError(item: EditableAiFoodItem): string | null {
  if (!item.selected) return null;
  if (!item.name.trim()) return "Enter a food name or uncheck item to remove";
  if (parseEditableGrams(item.gramsText) <= 0) return "Enter >0g or uncheck item to remove";
  return null;
}

export function countInvalidSelectedAiItems(items: readonly EditableAiFoodItem[]): number {
  let count = 0;
  for (const item of items) {
    if (getEditableAiItemValidationError(item) !== null) {
      count += 1;
    }
  }
  return count;
}

export function shouldAutoExpandEditableAiItem(item: EditableAiFoodItem): boolean {
  return Boolean(getEditableAiItemValidationError(item)) || Boolean(item.atwaterWarning) || item.confidence === "low";
}

export function computeInitialExpandedAiItemIds(items: readonly EditableAiFoodItem[]): Record<string, boolean> {
  const expanded: Record<string, boolean> = {};
  for (const item of items) {
    if (shouldAutoExpandEditableAiItem(item)) {
      expanded[item.id] = true;
    }
  }
  return expanded;
}

export function isEditableAiItemExpanded(
  item: EditableAiFoodItem,
  expandedById: Readonly<Record<string, boolean>>,
): boolean {
  return Boolean(expandedById[item.id]) || Boolean(getEditableAiItemValidationError(item));
}

export function reconcileExpandedAiItemIdsOnSelectToggle(
  nextItem: EditableAiFoodItem,
  expandedById: Readonly<Record<string, boolean>>,
): Record<string, boolean> {
  if (getEditableAiItemValidationError(nextItem) !== null && !expandedById[nextItem.id]) {
    return { ...expandedById, [nextItem.id]: true };
  }
  return expandedById as Record<string, boolean>;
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
      ...(item.batchPhotoId ? { photoId: item.batchPhotoId } : {}),
    });
  }

  return staged;
}

export function remainingBatchPhotoSlots(currentCount: number, max = MAX_AI_BATCH_PHOTOS): number {
  const safeMax = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : MAX_AI_BATCH_PHOTOS;
  const safeCount = Number.isFinite(currentCount) ? Math.max(0, Math.floor(currentCount)) : 0;
  return Math.max(0, safeMax - safeCount);
}

export function appendBatchPhotos(
  existing: readonly AiBatchPhoto[],
  incoming: readonly AiBatchPhoto[],
  max = MAX_AI_BATCH_PHOTOS,
): AiBatchPhoto[] {
  const slots = remainingBatchPhotoSlots(existing.length, max);
  if (slots <= 0 || incoming.length === 0) {
    return [...existing];
  }
  return [...existing, ...incoming.slice(0, slots)];
}

export function removeBatchPhoto(
  photos: readonly AiBatchPhoto[],
  photoId: string,
  selectedIndex: number,
): { photos: AiBatchPhoto[]; selectedIndex: number } {
  const removedIndex = photos.findIndex((photo) => photo.id === photoId);
  if (removedIndex === -1) {
    const clamped = photos.length === 0 ? 0 : Math.min(Math.max(0, Math.floor(selectedIndex)), photos.length - 1);
    return { photos: [...photos], selectedIndex: clamped };
  }

  const nextPhotos = photos.filter((photo) => photo.id !== photoId);
  if (nextPhotos.length === 0) {
    return { photos: [], selectedIndex: 0 };
  }

  const safeSelected = Number.isFinite(selectedIndex) ? Math.floor(selectedIndex) : 0;
  const adjusted = safeSelected > removedIndex ? safeSelected - 1 : safeSelected;
  const clamped = Math.min(Math.max(0, adjusted), nextPhotos.length - 1);
  return { photos: nextPhotos, selectedIndex: clamped };
}

export function updateBatchPhotoNote(
  photos: readonly AiBatchPhoto[],
  photoId: string,
  note: string,
  maxLength?: number,
): AiBatchPhoto[] {
  const boundedNote =
    maxLength !== undefined && Number.isFinite(maxLength) && maxLength >= 0
      ? note.slice(0, Math.floor(maxLength))
      : note;
  return photos.map((photo) => (photo.id === photoId ? { ...photo, note: boundedNote } : photo));
}

export function hasEnoughCreditsForBatch(creditsRemaining: number | null, photoCount: number): boolean {
  if (photoCount <= 0) return true;
  if (creditsRemaining === null) return true;
  if (!Number.isFinite(creditsRemaining)) return false;
  return Math.floor(creditsRemaining) >= photoCount;
}

export function buildMultiPhotoEditableItems(
  results: readonly { batchPhotoId: string; items: readonly AiRecognizedFoodItem[] }[],
): EditableAiFoodItem[] {
  const combined: EditableAiFoodItem[] = [];
  let seq = 0;

  for (const result of results) {
    const editable = buildEditableAiItems(result.items);
    for (const item of editable) {
      seq += 1;
      combined.push({
        ...item,
        id: `ai-row-${seq}`,
        batchPhotoId: result.batchPhotoId,
      });
    }
  }

  return combined;
}

export function groupEditableItemsByPhoto(
  items: readonly EditableAiFoodItem[],
  photoMetaById: Readonly<Record<string, AiPhotoReviewMeta>>,
): EditableAiPhotoGroup[] {
  const groupMap = new Map<string, EditableAiPhotoGroup>();
  let fallbackOrder = 0;

  for (const item of items) {
    const batchPhotoId = item.batchPhotoId ?? "";
    const existing = groupMap.get(batchPhotoId);
    if (existing) {
      existing.items.push(item);
      continue;
    }

    const meta = batchPhotoId ? photoMetaById[batchPhotoId] : undefined;
    fallbackOrder += 1;
    groupMap.set(batchPhotoId, {
      batchPhotoId,
      photoNumber: meta ? meta.photoNumber : Number.MAX_SAFE_INTEGER - 1000 + fallbackOrder,
      mealTitle: meta?.mealTitle.trim() ? meta.mealTitle.trim() : "AI Food Photo",
      imageBase64: meta?.imageBase64 ?? "",
      items: [item],
    });
  }

  return Array.from(groupMap.values()).sort((a, b) => a.photoNumber - b.photoNumber);
}

export function buildBatchMealTitle(mealTitles: readonly string[]): string {
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const raw of mealTitles) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(trimmed);
  }

  if (unique.length === 0) return "AI Food Photo";
  if (unique.length === 1) return unique[0]!;
  if (unique.length === 2) return `${unique[0]!} + ${unique[1]!}`;
  if (unique.length === 3) return `${unique[0]!}, ${unique[1]!}, ${unique[2]!}`;
  return `${unique[0]!}, ${unique[1]!} + ${unique.length - 2} more`;
}

export function collectSelectedBatchStoragePhotos(
  items: readonly EditableAiFoodItem[],
  photos: readonly AiBatchPhoto[],
): Record<string, PreparedStoragePhoto> {
  const selectedPhotoIds = new Set<string>();

  for (const item of items) {
    if (!item.selected || !item.batchPhotoId) continue;
    if (!item.name.trim() || parseEditableGrams(item.gramsText) <= 0) continue;
    selectedPhotoIds.add(item.batchPhotoId);
  }

  const result: Record<string, PreparedStoragePhoto> = {};
  for (const photo of photos) {
    if (photo.storagePhoto && selectedPhotoIds.has(photo.id)) {
      result[photo.id] = photo.storagePhoto;
    }
  }
  return result;
}

export function buildSelectedBatchMealTitle(
  items: readonly EditableAiFoodItem[],
  photoMetaById: Readonly<Record<string, AiPhotoReviewMeta>>,
): string {
  const selectedMetas = new Map<string, AiPhotoReviewMeta>();

  for (const item of items) {
    if (!item.selected || !item.batchPhotoId) continue;
    if (!item.name.trim() || parseEditableGrams(item.gramsText) <= 0) continue;
    if (selectedMetas.has(item.batchPhotoId)) continue;
    const meta = photoMetaById[item.batchPhotoId];
    if (meta) {
      selectedMetas.set(item.batchPhotoId, meta);
    }
  }

  const orderedTitles = Array.from(selectedMetas.values())
    .sort((a, b) => a.photoNumber - b.photoNumber)
    .map((meta) => meta.mealTitle);

  return buildBatchMealTitle(orderedTitles);
}

export type AiBatchPhotoRecognitionResult = {
  batchPhotoId: string;
  photoNumber: number;
  mealTitle: string;
  imageBase64: string;
  items: readonly AiRecognizedFoodItem[];
  warnings: readonly string[];
};

export type ExistingBatchReviewState = {
  items: readonly EditableAiFoodItem[];
  warnings: readonly string[];
  photoMetaById: Readonly<Record<string, AiPhotoReviewMeta>>;
  batchPhotos: readonly AiBatchPhoto[];
};

export type MergedBatchReviewState = {
  mealTitle: string;
  warnings: string[];
  items: EditableAiFoodItem[];
  photoMetaById: Record<string, AiPhotoReviewMeta>;
  failedPhotos: AiBatchFailedPhoto[];
  batchPhotos: AiBatchPhoto[];
  newItemCount: number;
};

export function mergeBatchRecognitionResults({
  batchPhotos,
  newlyRecognized,
  failedPhotos,
  existing,
}: {
  batchPhotos: readonly AiBatchPhoto[];
  newlyRecognized: readonly AiBatchPhotoRecognitionResult[];
  failedPhotos: readonly AiBatchFailedPhoto[];
  existing?: ExistingBatchReviewState;
}): MergedBatchReviewState {
  const existingItems = existing ? [...existing.items] : [];
  const allBatchPhotos = existing ? [...existing.batchPhotos] : [...batchPhotos];
  const photoMetaById: Record<string, AiPhotoReviewMeta> = existing ? { ...existing.photoMetaById } : {};
  const warnings: string[] = existing ? [...existing.warnings] : [];
  const seenWarnings = new Set<string>(warnings);

  for (const result of newlyRecognized) {
    photoMetaById[result.batchPhotoId] = {
      photoNumber: result.photoNumber,
      mealTitle: result.mealTitle,
      imageBase64: result.imageBase64,
    };
    for (const warning of result.warnings) {
      if (!seenWarnings.has(warning)) {
        seenWarnings.add(warning);
        warnings.push(warning);
      }
    }
  }

  const usedIds = new Set<string>(existingItems.map((item) => item.id));
  let seq = existingItems.length;
  const newEditableItems = buildMultiPhotoEditableItems(newlyRecognized).map((item) => {
    do {
      seq += 1;
    } while (usedIds.has(`ai-row-${seq}`));
    const id = `ai-row-${seq}`;
    usedIds.add(id);
    return { ...item, id };
  });

  const mergedItems = [...existingItems, ...newEditableItems];
  const orderedTitles = allBatchPhotos
    .map((photo) => photoMetaById[photo.id]?.mealTitle)
    .filter((title): title is string => Boolean(title));
  const mealTitle = buildBatchMealTitle(orderedTitles);

  return {
    mealTitle,
    warnings,
    items: mergedItems,
    photoMetaById,
    failedPhotos: [...failedPhotos],
    batchPhotos: allBatchPhotos,
    newItemCount: newEditableItems.length,
  };
}

export function mapStagedItemsToCanonicalPhotos(
  stagedItems: readonly StagedMealItem[],
  storagePhotosById: Readonly<Record<string, PreparedStoragePhoto>> | undefined,
  generatePhotoId: () => string,
): {
  items: StagedMealItem[];
  photos: { id: string; storagePhoto: PreparedStoragePhoto }[];
} {
  const batchToCanonical = new Map<string, string>();
  const photos: { id: string; storagePhoto: PreparedStoragePhoto }[] = [];

  if (storagePhotosById) {
    for (const item of stagedItems) {
      if (item.photoId && storagePhotosById[item.photoId] && !batchToCanonical.has(item.photoId)) {
        const canonicalId = generatePhotoId();
        batchToCanonical.set(item.photoId, canonicalId);
        photos.push({ id: canonicalId, storagePhoto: storagePhotosById[item.photoId]! });
      }
    }
  }

  const items = stagedItems.map((item) => {
    const canonicalId = item.photoId ? batchToCanonical.get(item.photoId) : undefined;
    if (canonicalId) {
      return { ...item, photoId: canonicalId };
    }
    return stripPhotoId(item);
  });

  return { items, photos };
}

export type PrimaryReviewPhoto = {
  id: string;
  imageBase64: string;
};

export function pickPrimaryReviewPhoto(
  batchPhotos: readonly AiBatchPhoto[],
  photoMetaById: Readonly<Record<string, AiPhotoReviewMeta>>,
): PrimaryReviewPhoto | null {
  for (const photo of batchPhotos) {
    const meta = photoMetaById[photo.id];
    if (!meta || !meta.imageBase64.trim()) continue;
    return {
      id: photo.id,
      imageBase64: meta.imageBase64,
    };
  }
  return null;
}

export type ReviewAppendPhotoStatus =
  { canAppend: true; unavailableLabel: null } | { canAppend: false; unavailableLabel: string };

export function getReviewAppendPhotoStatus(
  batchPhotoCount: number,
  creditsRemaining: number | null,
): ReviewAppendPhotoStatus {
  if (remainingBatchPhotoSlots(batchPhotoCount, MAX_AI_BATCH_PHOTOS) <= 0) {
    return { canAppend: false, unavailableLabel: `${MAX_AI_BATCH_PHOTOS}/${MAX_AI_BATCH_PHOTOS} max` };
  }
  if (creditsRemaining !== null && (!Number.isFinite(creditsRemaining) || Math.floor(creditsRemaining) <= 0)) {
    return { canAppend: false, unavailableLabel: "0 credits" };
  }
  return { canAppend: true, unavailableLabel: null };
}

export function buildReviewGalleryPhotos(
  batchPhotos: readonly AiBatchPhoto[],
  photoMetaById: Readonly<Record<string, AiPhotoReviewMeta>>,
): FoodPhoto[] {
  const entries: { photoNumber: number; fallbackIndex: number; photo: FoodPhoto }[] = [];

  for (let i = 0; i < batchPhotos.length; i += 1) {
    const batchPhoto = batchPhotos[i]!;
    const meta = photoMetaById[batchPhoto.id];
    const imageBase64 = (meta?.imageBase64 || batchPhoto.imageBase64).trim();
    if (!imageBase64) continue;
    entries.push({
      photoNumber: meta ? meta.photoNumber : i + 1,
      fallbackIndex: i,
      photo: {
        id: batchPhoto.id,
        date: "",
        mimeType: batchPhoto.storagePhoto?.mimeType ?? "image/jpeg",
        imageBase64,
        width: batchPhoto.storagePhoto?.width ?? 0,
        height: batchPhoto.storagePhoto?.height ?? 0,
        createdAt: "",
      },
    });
  }

  entries.sort((a, b) => a.photoNumber - b.photoNumber || a.fallbackIndex - b.fallbackIndex);
  return entries.map((entry) => entry.photo);
}

export function formatWholeMealScaleHelper(checkedItemCount: number, isMixed = false): string {
  const count = Number.isFinite(checkedItemCount) ? Math.max(0, Math.floor(checkedItemCount)) : 0;
  if (count <= 0) return "Check an item to scale";
  if (isMixed) return `Mixed · ${count} ${count === 1 ? "item" : "items"}`;
  return `Scales all ${count}`;
}
