---
id: 0210-api-and-mobile-ai-nutrition-label-fallback
title: Opt-in free AI fallback for low-confidence nutrition label OCR
status: release
build: 53
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, mobile, contracts, ocr, ai, gemini, camera, nutrition-label, custom-foods]
---

# Opt-in free AI fallback for low-confidence nutrition label OCR

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)
Related specs: [0102-mobile-nutrition-label-ocr.md](./0102-mobile-nutrition-label-ocr.md), [0107-mobile-meal-nutri-score.md](./0107-mobile-meal-nutri-score.md), [0206-api-and-mobile-ai-food-photo-recognition.md](./0206-api-and-mobile-ai-food-photo-recognition.md)

## Brief

### Why

- **Curved, glossy, wrinkled, or low-contrast packaging frequently defeats on-device OCR.** When the on-device text recognizer misses table rows or jumbles columns, users get an empty or partial low-confidence parse and must either retake repeatedly or type every macro by hand.
- **Uploading label photos silently would break Diana's on-device privacy promise.** Nutrition label scanning (`0102`) runs 100% on-device by default; sending a captured label image to the server should happen only when the user explicitly opts in after a low-confidence read.
- **Charging paid AI credits to recover from an OCR miss feels punitive.** Reading a printed nutrition table is a core logging utility rather than open-ended meal estimation (`0206`), so an AI fallback must cost `0` AI credits and remain available even when a user's credit balance is `0`.

### What

#### End-to-end flow: On-device OCR first → Ask user on low confidence → Free AI label read

```text
apps/mobile (NutritionLabelScannerSheet)
  ├─ Capture label photo → run on-device OCR (recognizeTextFromImage + parseNutritionLabelText)
  ├─ If confidence is "high":
  │    └─ Delete temp photo immediately → onLabelParsed(parsed) → Custom Food review (unchanged)
  └─ If confidence is not "high" ("medium" or "low", or OCR error):
       ├─ Hold temp photo briefly in memory/cache (never persisted)
       └─ Show opt-in prompt card asking the user:
            ├─ [Use AI (Free)]  ──▶ Downscale JPEG (≤ 1024 px, base64)
            │                       └─ POST /api/ai/recognize-nutrition-label (Bearer auth, 0 credits)
            │                            ├─ Server Gemini gateway extracts per-100 g core + extended
            │                            │  nutrients & optional serving size, discards image in memory
            │                            ├─ Normalized via @diana/contracts (bounds + Atwater check)
            │                            └─ Delete temp photos → onLabelParsed(aiParsed) → Custom Food review
            ├─ [Retake Photo]   ──▶ Delete temp photo → return to camera viewfinder
            ├─ [Use OCR]        ──▶ (Only if ≥ 1 macro parsed) Delete temp photo → onLabelParsed(parsed)
            └─ [Enter Manually] ──▶ Delete temp photo → empty Custom Food form
```

#### Mobile opt-in prompt (`apps/mobile`)

```text
┌───────────────────────────────────────────────────────────┐
│ [Low Confidence]  [EAN 590...]                            │
│ On-device OCR could only read part of this label (or      │
│ couldn't find per-100 g macros). Use AI to read this      │
│ photo for free?                                           │
│                                                           │
│ Free · 0 AI credits. Photo is sent to AI via Diana's        │
│ server to read the table and discarded immediately.       │
│                                                           │
│ [        Use AI (Free)        ]                           │
│ [ Retake Photo ]  [ Use OCR / Enter Manually ]            │
└───────────────────────────────────────────────────────────┘
```

- **Strict opt-in with privacy disclosure:** The app never uploads a nutrition label photo automatically. When `parsed.confidence !== "high"` (covering `"low"` and `"medium"` parses, such as missing core macros or an Atwater mismatch), `NutritionLabelScannerSheet` pauses and asks the user before calling AI, explicitly noting that it is **free (0 AI credits)** and that the photo is discarded immediately after analysis.
- **Signed-out handling:** If the user is not signed in (no Bearer session token), the prompt disables or replaces the AI button with a short note ("Sign in to use free AI label reading") while keeping **Retake Photo**, **Use OCR** (if partial), and **Enter Manually** working offline.
- **Strict temp-photo cleanup:** The captured temp photo (and any downscaled copy from `expo-image-manipulator`) is always deleted on AI completion, retake, manual entry, sheet close, or unmount — never saved to the photo library or persisted across sessions.
- **Seamless Custom Food handoff:** A successful AI read produces a standard `ParsedNutritionLabel` (including `kcal`, `protein`, `fat`, `carbs`, optional extended nutrients `fiber`, `sugars`, `saturatedFat`, `salt`, optional `servingGrams`/`servingLabel`, and any `atwaterWarning`) and hands it directly to `AddFoodSheet`'s existing `onLabelParsed` flow for user review and editing.

#### Free Server AI Label Endpoint (`apps/api` + `@diana/contracts`)

- **New endpoint `POST /api/ai/recognize-nutrition-label`:**
  - Reuses the server-side Gemini gateway (`apps/api/src/lib/aiGateway.ts`, server-only `GEMINI_API_KEY`, `DIANA_GEMINI_MODEL`, strict JSON `responseSchema`, `4 MB` body limit via `readBoundedText`, MIME allowlist `image/jpeg | image/png | image/webp`, and zero image persistence).
  - **Free (0 AI credits):** Does not deduct from `ai_credit_accounts` and never returns `402 INSUFFICIENT_CREDITS`; signed-in users with `0` credits can still use it.
  - **Auth & abuse protection:** Requires a valid Diana Bearer session (`401` if unauthenticated) and enforces both a dedicated per-IP `"ai-label"` rate limit and a per-owner daily cap (`DIANA_AI_LABEL_DAILY_LIMIT`, default `30`/24h) so free usage cannot be abused anonymously or scripted at high volume.
  - **Polish & EU nutrition-label prompt + contract normalization:**
    - Instructs Gemini to read the **per 100 g / 100 ml** column (preferring it over per-portion and ignoring `% RWS` / `% RI`), convert `kJ`-only values (`kJ / 4.184`), treat `<0.5 g` / traces as `0`, and return core macros (`kcal`, `protein`, `fat`, `carbs`), optional extended nutrients (`fiber`, `sugars`, `saturatedFat`, `salt`), and optional serving weight/label (`servingGrams`, `servingLabel`).
    - Normalizes and validates the response via `@diana/contracts` using the same physiological bounds (`kcal ≤ 900`, single macro `≤ 100`, `P + F + C ≤ 105`) and Atwater check (`|kcal - (4P + 9F + 4C)| > 15` and `> 25%`) as `parseNutritionLabelText`.
- **Diagnostics cost visibility:** Records each call in `ai_usage_events` under `feature: "nutrition_label"` (token counts, estimated USD cost, duration, status — strictly no photos, food names, or PII) so free fallback spend appears transparently in `byFeature` on `/diagnostics` without distorting paid `food_photo` unit economics.

### What it costs

- **Small server AI spend per fallback:** Each user-approved fallback call incurs Gemini Vision token cost (~$0.0005–$0.0015 on `gemini-4-hydrogen`), naturally bounded because high- and medium-confidence scans stay 100% on-device and the endpoint requires authentication and rate limiting.
- **No new dependencies or database migrations:** Reuses existing `expo-image-manipulator`, `aiGateway.ts`, `ai_usage_events`, and `ParsedNutritionLabel` contracts.

## Requirements

- **Shared contracts & normalization (`@diana/contracts`):**
  - Define `AiNutritionLabelRequestSchema` (base64 JPEG/PNG/WebP image + optional `locale: "pl" | "en"`) and `AiNutritionLabelResponseSchema` (`ok: true`, `per100g` with optional `kcal`, `protein`, `fat`, `carbs`, `fiber`, `sugars`, `saturatedFat`, `salt`, optional `servingGrams`, `servingLabel`, `atwaterWarning`, `confidence`, `warnings`, `model`).
  - Provide pure `normalizeAiNutritionLabel` enforcing the same physiological bounds (`kcal ≤ 900`, single nutrient `≤ 100`, `P + F + C ≤ 105` clearing P/F/C with a warning), rounding (`roundKcal`, `roundMacro`, `roundSalt`), serving weight bounds (`1–2000 g`), and Atwater check (`|kcal - (4P + 9F + 4C)| > 15` and `> 25%`) as `parseNutritionLabelText`.
  - Extend `APP_ANALYTICS_EVENT_SCHEMAS.nutrition_label_ocr.result` with `"ai_fallback_offered"`, `"ai_fallback_success"`, and `"ai_fallback_error"` while keeping `"success"` and `"error"`.
- **Free server AI endpoint (`@diana/api`):**
  - Add `recognizeNutritionLabelWithGemini` in `apps/api/src/lib/aiGateway.ts` reusing the server Gemini gateway (`GEMINI_API_KEY`, `DIANA_GEMINI_MODEL`, timeout, token/cost calculation) with a Polish/EU nutrition-label prompt and strict JSON `responseSchema`.
  - Expose `POST /api/ai/recognize-nutrition-label` (with `OPTIONS` CORS) guarded by Bearer session auth (`401` if unauthenticated), `"ai"` rate limiting (`429`), `AI_PHOTO_MAX_BODY_BYTES` body limit (`413`), and Zod schema validation (`400`).
  - **Zero credit cost:** never deduct AI credits and succeed even when the signed-in owner has `0` AI credits.
  - Record token usage and estimated USD cost in `ai_usage_events` with `feature: "nutrition_label"` (never storing images or PII).
- **Mobile opt-in low-confidence fallback (`@diana/mobile`):**
  - Add `recognizeNutritionLabel` to `apps/mobile/src/lib/aiFoodClient.ts`.
  - High-confidence on-device OCR scans continue to delete the temp photo immediately and invoke `onLabelParsed` without network calls.
  - When on-device OCR returns non-high confidence (`confidence !== "high"`, i.e. `"medium"` or `"low"`) or fails after photo capture, `NutritionLabelScannerSheet` retains the temp photo in memory/cache and prompts the user with **"Use AI (Free)"** (0 AI credits + explicit privacy disclosure), **"Retake Photo"**, and **"Use OCR"** (when ≥ 1 macro parsed) or **"Enter Manually"**.
  - When the user is signed out, display a clear sign-in note instead of an active AI button while keeping Retake, Use OCR, and Enter Manually working offline.
  - On **"Use AI (Free)"**, downscale the captured photo via `expo-image-manipulator` (`≤ 1024 px` longest edge, JPEG, base64), call `recognizeNutritionLabel`, map the result to `ParsedNutritionLabel`, and pass it to `AddFoodSheet`'s `onLabelParsed`.
  - Delete all temporary photo files on AI completion, retake, manual entry, OCR acceptance, sheet close, or unmount.

## Implementation plan

### Slice 1: Nutrition label AI contracts & normalization (`@diana/contracts`)
**Files:** `packages/contracts/src/aiFoodRecognition.ts`, `packages/contracts/src/aiFoodRecognition.test.ts`, `packages/contracts/src/telemetry.ts`
**Interfaces:** `AiNutritionLabelRequestSchema`, `AiNutritionLabelResponseSchema`, `AiNutritionLabelPer100gSchema`, `normalizeAiNutritionLabel`, `APP_ANALYTICS_EVENT_SCHEMAS.nutrition_label_ocr`
- [x] Add Zod request/response schemas and `normalizeAiNutritionLabel` (bounds, rounding, Atwater warning, confidence) in `@diana/contracts`, extend `nutrition_label_ocr` analytics enum, and add unit tests.

### Slice 2: Gemini label gateway & free API endpoint (`@diana/api`)
**Files:** `apps/api/src/lib/aiGateway.ts`, `apps/api/src/lib/aiGateway.test.ts`, `apps/api/src/app/api/ai/recognize-nutrition-label/route.ts`, `apps/api/src/app/api/ai/recognize-nutrition-label/route.test.ts`
**Interfaces:** `recognizeNutritionLabelWithGemini`, `setAiLabelGatewayForTests`, `POST /api/ai/recognize-nutrition-label`, `OPTIONS /api/ai/recognize-nutrition-label`
- [x] Add `recognizeNutritionLabelWithGemini` to `aiGateway.ts` (sharing Gemini fetch/usage plumbing), implement `POST /api/ai/recognize-nutrition-label` with auth + rate limit + 0 credit deduction + `nutrition_label` telemetry, and add gateway and route tests.

### Slice 3: Mobile AI label client & opt-in low-confidence flow (`@diana/mobile`)
**Files:** `apps/mobile/src/lib/aiFoodClient.ts`, `apps/mobile/src/lib/aiFoodClient.test.ts`, `apps/mobile/src/features/entry/nutritionLabelFallbackHelpers.ts`, `apps/mobile/src/features/entry/nutritionLabelFallbackHelpers.test.ts`, `apps/mobile/src/features/entry/NutritionLabelScannerSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`
**Interfaces:** `recognizeNutritionLabel`, `shouldOfferAiLabelFallback`, `hasAnyCoreMacro`, `aiNutritionLabelToParsedLabel`, `NutritionLabelScannerSheet`
- [x] Add `recognizeNutritionLabel` client method, pure fallback helpers with unit tests, and the opt-in "Use AI (Free)" prompt with downscaling and guaranteed temp-file cleanup in `NutritionLabelScannerSheet` (wired with `sessionToken` from `AddFoodSheet`).

## Shipped

- Added `AiNutritionLabelRequestSchema`, `AiNutritionLabelPer100gSchema`, `AiNutritionLabelResponseSchema`, `AiUsageFeatureBreakdownSchema`, and `normalizeAiNutritionLabel` (bounds, rounding, `>105 g` macro-sum guard, Atwater warning, confidence capping) in `packages/contracts/src/aiFoodRecognition.ts`, and extended `nutrition_label_ocr` analytics events in `packages/contracts/src/telemetry.ts`.
- Extracted shared Gemini structured-JSON plumbing and added `recognizeNutritionLabelWithGemini` in `apps/api/src/lib/aiGateway.ts`, plus the free `POST /api/ai/recognize-nutrition-label` endpoint (0 AI credits deducted, Bearer auth, per-IP `"ai-label"` rate limit, per-owner daily cap `DIANA_AI_LABEL_DAILY_LIMIT`, and `nutrition_label` cost telemetry).
- Updated `apps/api/src/lib/diagnosticsDb.ts` and `apps/api/src/app/diagnostics/page.tsx` with a per-feature `byFeature` AI usage breakdown and isolated paid `food_photo` unit economics from free `nutrition_label` fallback calls while keeping total AI cost and net profit accurate across all features.
- Added `recognizeNutritionLabel` in `apps/mobile/src/lib/aiFoodClient.ts`, extracted shared photo downscaling/cleanup (`aiPhotoPrep.ts`) and `detectAiLocale` (`aiFoodHelpers.ts`), added fallback helpers (`nutritionLabelFallbackHelpers.ts`), and updated `NutritionLabelScannerSheet` and `AddFoodSheet` to keep high-confidence OCR 100% on-device while offering an opt-in **"Use AI (Free)"** prompt on non-high-confidence (`medium` / `low`) scans with privacy disclosure, request abort on close/unmount, and guaranteed temp-file cleanup.
