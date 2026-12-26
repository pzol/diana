import { requireOptionalNativeModule } from "expo";
import type { OcrBoundingBox, OcrTextLine } from "@diana/contracts";

export type OcrResult = {
  lines: OcrTextLine[];
};

type RawOcrLine = {
  text?: unknown;
  box?: {
    x?: unknown;
    y?: unknown;
    width?: unknown;
    height?: unknown;
  };
};

type RawOcrResult = {
  lines?: unknown;
};

type DianaOcrNativeModule = {
  recognizeTextFromImage(imageUri: string): Promise<RawOcrResult>;
};

const nativeModule = requireOptionalNativeModule<DianaOcrNativeModule>("DianaOcr");

export function isNutritionOcrSupported(): boolean {
  return nativeModule !== null;
}

function normalizeBox(raw: RawOcrLine["box"]): OcrBoundingBox | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { x, y, width, height } = raw;
  if (
    typeof x === "number" &&
    Number.isFinite(x) &&
    typeof y === "number" &&
    Number.isFinite(y) &&
    typeof width === "number" &&
    Number.isFinite(width) &&
    typeof height === "number" &&
    Number.isFinite(height)
  ) {
    return { x, y, width, height };
  }
  return undefined;
}

export async function recognizeTextFromImage(imageUri: string): Promise<OcrResult> {
  if (!nativeModule || !imageUri.trim()) {
    return { lines: [] };
  }
  const raw = await nativeModule.recognizeTextFromImage(imageUri);
  const rawLines = Array.isArray(raw?.lines) ? (raw.lines as RawOcrLine[]) : [];
  const lines: OcrTextLine[] = [];
  for (const item of rawLines) {
    if (!item || typeof item.text !== "string") continue;
    const text = item.text.trim();
    if (!text) continue;
    const box = normalizeBox(item.box);
    lines.push(box ? { text, box } : { text });
  }
  return { lines };
}
