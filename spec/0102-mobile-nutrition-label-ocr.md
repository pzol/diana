---
id: 0102-mobile-nutrition-label-ocr
title: On-device Nutrition Label OCR for Polish & EU food packaging
status: built
created: 2026-12-25
updated: 2026-12-25
owner: pzol
tags: [mobile, contracts, ocr, polish, custom-foods, camera]
---

# On-device Nutrition Label OCR for Polish & EU food packaging

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Private-label Polish products frequently miss Open Food Facts.** Store-brand items from Biedronka, Lidl, Dino, Żabka, and local bakeries often return `404` on barcode scans or have outdated macros.
- **Manual custom-food entry is high-friction.** Typing kcal, protein, fat, carbs, and serving weight by hand while standing in the kitchen discourages accurate logging.
- **On-device OCR keeps Diana fast, private, and offline-first.** Both iOS (Apple Vision) and Android (ML Kit Text Recognition) provide high-accuracy Latin/Polish text recognition locally with zero API cost, zero latency, and full offline support.

### What

- **Camera Nutrition Label scanner:** A live camera capture sheet with a framed guide box for EU/Polish nutrition tables, accessible from:
  1. **Add Food → Custom** ("Scan Nutrition Label" button).
  2. **Barcode Scanner** (mode toggle `Barcode` | `Label`, and automatic 1-tap "Scan Label Instead" action when a scanned EAN barcode is not found in the local SQLite or online Open Food Facts database, preserving the scanned barcode on the resulting custom food).
- **Deterministic Polish + English EU label parser (`@diana/contracts`):** Pure TypeScript parser (`parseNutritionLabelText`) that extracts per-100 g/ml `kcal`, `protein`, `fat`, `carbs`, and optional serving size (`porcja` / `sztuka` / `opakowanie`) from raw OCR lines, handling Polish diacritics, decimal commas (`12,5 g`), `kJ / kcal` pairs, and dual-column (`100 g` vs `porcja`) tables.
- **Confidence & sanity check:** Cross-checks parsed `kcal` against Atwater math (`4×P + 9×F + 4×C`) and highlights missing or suspect fields in amber so the user confirms or tweaks values before saving.
- **Save as Custom Food & immediate log:** Pre-fills the Custom Food form (including optional scanned barcode, product name, brand, per-100 g macros, and detected serving size), saves to `state.customFoods` (synced via existing record-level sync), and logs directly to the selected date/hour or Meal Plate.

### What it costs

- Adds a small local native Expo module (`apps/mobile/modules/diana-ocr`) using built-in Apple Vision on iOS 16+ (0 MB binary overhead) and `com.google.mlkit:text-recognition` on Android (bundled offline model; ~4 MB per ABI, chosen over `play-services-mlkit-text-recognition` so OCR works immediately offline without Play Services or first-run downloads).
- Web/PWA does not bundle an OCR engine and hides the camera OCR trigger (keeping the PWA lightweight).
- OCR accuracy varies on crumpled/curved wrappers or low light; the review-before-save form is mandatory so bad reads never corrupt the food log.

## Requirements

- **Pure parser in `@diana/contracts`:**
  - Parses Polish (`Wartość energetyczna`, `Energia`, `Białko`, `Tłuszcz`, `Węglowodany`) and English (`Energy`, `Protein`, `Fat`, `Carbohydrate`/`Carbs`) labels, case- and diacritic-insensitively.
  - Accepts both decimal comma (`12,4`) and decimal dot (`12.4`), optional whitespace before units (`12,4g`, `12,4 g`), and common OCR confusions (`O`→`0`, `l`/`I`→`1` inside numeric tokens).
  - Correctly distinguishes `kJ` from `kcal` (e.g. `1250 kJ / 298 kcal` extracts `298`, not `1250`). When only `kJ` is present, converts via `Math.round(kJ / 4.184)`.
  - Ignores sub-row values (`w tym kwasy tłuszczowe nasycone`, `saturates`, `w tym cukry`, `sugars`, `błonnik`, `sól`, `salt`) so they never overwrite parent `fat` or `carbs`.
  - When a table has both a `100 g` / `100 ml` column and a per-portion column, selects the `100 g` / `100 ml` value (first numeric column by EU Regulation 1169/2011 convention, or by column-header alignment when available).
  - Optionally extracts a serving option when the label states a portion weight (e.g. `w porcji (30 g)`, `1 porcja = 45g`, `w opakowaniu 150 g`).
  - Handles `<0,5 g` (parsed as `0.5` or `0` per EU rounding; default `0`) and `ślady` / `traces` (parsed as `0`).
  - Clamps or rejects impossible per-100 g readings (`kcal > 900`, or `protein + fat + carbs > 105`) by omitting the suspect field and flagging it for manual review.
  - Computes `confidence`: `"high"` when all four macros (`kcal`, `protein`, `fat`, `carbs`) are extracted and pass the Atwater consistency check (`|kcal - (4*P + 9*F + 4*C)| / max(kcal, 1) <= 0.25`); `"medium"` when 2–3 fields are extracted or Atwater warning fires; `"low"` when fewer than 2 fields are extracted.
- **On-device OCR module (`apps/mobile/modules/diana-ocr`):**
  - Exposes `isNutritionOcrSupported(): boolean` and `recognizeTextFromImage(imageUri: string): Promise<OcrResult>` returning ordered text lines with optional bounding boxes for column-aware parsing.
  - iOS (deployment target 16.4+) uses `Vision.VNRecognizeTextRequest` with `VNRecognizeTextRequestRevision3` (required for `pl-PL`), `.accurate` recognition level, and `recognitionLanguages = ["pl-PL", "en-US"]`.
  - Android uses bundled `com.google.mlkit:text-recognition` (`TextRecognizerOptions.DEFAULT_OPTIONS`).
  - Runs strictly on-device; never transmits label photos over the network, and deletes the temporary captured image file immediately after OCR completes.
- **Mobile capture & review UX:**
  - Uses existing `expo-camera` permission (`NSCameraUsageDescription` / `CAMERA`) with torch toggle and viewfinder crop guide.
  - On barcode 404 in `BarcodeScannerSheet`, offers a 1-tap **"Scan Nutrition Label"** button that transitions directly to label capture and binds the scanned EAN barcode to the new `FoodItem` (`barcode` field) so future barcode scans resolve locally in `customFoods`.
  - Local barcode lookup (`lookupBarcodePolish` in `apps/mobile/src/lib/foodSearch.ts`, or a pre-check in `BarcodeScannerSheet`) accepts `customFoods` and matches normalized UPC-A/EAN-13 codes (reusing the existing 12/13-digit normalization) before querying `foods-pl.db` or remote Open Food Facts.
  - Review screen always lets the user edit every field before saving; no blind auto-logging.

### Acceptance fixtures (Polish labels)

- Single-line energy pair: `Wartość energetyczna 1250 kJ / 298 kcal` → `kcal: 298`.
- Split-line row: `Wartość energetyczna` followed on next line by `840 kJ / 201 kcal` → `kcal: 201`.
- Dual-column table (`w 100 g | w porcji 30 g | %RWS`): selects the `100 g` column and extracts `servingGrams: 30`.
- Sub-row filtering: `Tłuszcz 12 g` followed by `w tym kwasy tłuszczowe nasycone 4,5 g` → `fat: 12`; `Węglowodany 54 g` followed by `w tym cukry 18 g` → `carbs: 54`.
- Trace values: `Tłuszcz <0,5 g`, `Białko ślady` → `fat: 0`, `protein: 0`.
- Property-test invariants: `per100g` values are never `NaN` or negative; kJ-only input yields `Math.round(kJ / 4.184)`.

## Non-goals

- Cloud Vision / LLM API calls for label parsing (explicitly out of scope for v1 to keep OCR offline, free, and private).
- Parsing micronutrients (vitamins, minerals, fiber, salt) until `MacrosSchema` is extended beyond `kcal / protein / fat / carbs`.
- Front-of-package product name recognition from stylized brand logos (user types the short product name on the review screen; barcode + brand are pre-filled if known).

## Implementation details

- `packages/contracts/src/nutritionLabelOcr.ts`:
  - `OcrTextLine` (`{ text: string; box?: { x: number; y: number; width: number; height: number } }`)
  - `ParsedNutritionLabel` (`{ per100g: Partial<Macros>; servingGrams?: number; servingLabel?: string; atwaterWarning?: string; confidence: "high" | "medium" | "low"; rawLines: string[] }`)
  - `parseNutritionLabelText(lines: readonly (string | OcrTextLine)[]): ParsedNutritionLabel`
- `apps/mobile/modules/diana-ocr/`:
  - `index.ts` / `index.web.ts`
  - `ios/DianaOcr.podspec` + `ios/DianaOcrModule.swift` (Apple Vision `VNRecognizeTextRequest`)
  - `android/build.gradle` + `android/src/main/java/app/diana/calories/ocr/DianaOcrModule.kt` (ML Kit Latin Text Recognition)
- `apps/mobile/src/features/entry/NutritionLabelScannerSheet.tsx`:
  - Reuses `CameraView` from `expo-camera`, captures a still photo (`takePictureAsync`), passes URI to `recognizeTextFromImage`, runs `parseNutritionLabelText`, and returns pre-filled values to `AddFoodSheet` (Custom mode).
- `apps/mobile/src/lib/foodSearch.ts`:
  - Extend barcode lookup to match `customFoods` by normalized EAN/UPC before querying `foods-pl.db` or remote Open Food Facts.

## Implementation plan

### Task 1: Pure Polish/EU nutrition label parser in `@diana/contracts`
**Files:** `packages/contracts/src/nutritionLabelOcr.ts`, `packages/contracts/src/nutritionLabelOcr.test.ts`, `packages/contracts/src/index.ts`
- [x] Implement `parseNutritionLabelText` (Polish/English headers, `kJ`/`kcal` disambiguation, sub-row filtering, dual-column `100 g` selection, optional portion extraction, Atwater sanity check) with unit fixtures and fast-check property tests.

### Task 2: Local Expo native OCR module (`modules/diana-ocr`)
**Files:** `apps/mobile/modules/diana-ocr/**`
- [x] Implement iOS Vision (`VNRecognizeTextRequest` with `pl-PL`/`en-US`), Android ML Kit Text Recognition (`com.google.mlkit:text-recognition`), and web no-op stub.

### Task 3: Scanner sheet, Custom Food prefill & barcode-to-custom binding
**Files:** `apps/mobile/src/features/entry/NutritionLabelScannerSheet.tsx`, `apps/mobile/src/features/entry/BarcodeScannerSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/lib/foodSearch.ts`
- [x] Build `NutritionLabelScannerSheet` (viewfinder guide, torch, capture/retry), wire triggers from Custom Food and Barcode 404 (preserving scanned EAN), and resolve `customFoods` by barcode in `foodSearch.ts`.

## Shipped

- Pure Polish/EU nutrition label parser (`parseNutritionLabelText`) exported from `@diana/contracts` with unit fixtures and fast-check property tests in `packages/contracts/src/nutritionLabelOcr.test.ts`.
- Local on-device Expo OCR module in `apps/mobile/modules/diana-ocr/` using Apple Vision (`VNRecognizeTextRequestRevision3`, `.accurate`, `["pl-PL", "en-US"]`) on iOS, bundled `com.google.mlkit:text-recognition:16.0.1` on Android, and a web no-op stub.
- `NutritionLabelScannerSheet` (`expo-camera` viewfinder guide, torch toggle, immediate temp-photo cleanup via `expo-file-system`, retry/manual fallback) wired into `AddFoodSheet` (Custom mode with confidence/Atwater review banner & optional linked EAN) and `BarcodeScannerSheet` (Barcode/Label mode toggle and 1-tap 404 fallback).
- Normalized UPC-A/EAN-13 `customFoods` barcode pre-check in `lookupBarcodePolish` (`apps/mobile/src/lib/customBarcodeMatch.ts` + unit tests) wired into `BarcodeScannerSheet`, `AddFoodSheet`, and `EditMealSheet`.
