import type { OcrResult } from "./index";

export type { OcrResult };

export function isNutritionOcrSupported(): boolean {
  return false;
}

export async function recognizeTextFromImage(_imageUri: string): Promise<OcrResult> {
  return { lines: [] };
}
