---
id: 0210-api-and-mobile-ai-nutrition-label-fallback
title: Opt-in free AI fallback for low-confidence nutrition label OCR
status: spec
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
  ├─ If confidence is "high" or "medium":
  │    └─ Delete temp photo immediately → onLabelParsed(parsed) → Custom Food review (unchanged)
  └─ If confidence is "low" (0–1 core macros parsed, or OCR error):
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
│ Free · 0 AI credits. Photo is sent to Diana's AI server   │
│ to read the table and discarded immediately.              │
│                                                           │
│ [        Use AI (Free)        ]                           │
│ [ Retake Photo ]  [ Use OCR / Enter Manually ]            │
└───────────────────────────────────────────────────────────┘
```

- **Strict opt-in with privacy disclosure:** The app never uploads a nutrition label photo automatically. When `parsed.confidence === "low"` (covering both 0-field failures and 1-field partial parses), `NutritionLabelScannerSheet` pauses and asks the user before calling AI, explicitly noting that it is **free (0 AI credits)** and that the photo is discarded immediately after analysis.
- **Signed-out handling:** If the user is not signed in (no Bearer session token), the prompt disables or replaces the AI button with a short note ("Sign in to use free AI label reading") while keeping **Retake Photo**, **Use OCR** (if partial), and **Enter Manually** working offline.
- **Strict temp-photo cleanup:** The captured temp photo (and any downscaled copy from `expo-image-manipulator`) is always deleted on AI completion, retake, manual entry, sheet close, or unmount — never saved to the photo library or persisted across sessions.
- **Seamless Custom Food handoff:** A successful AI read produces a standard `ParsedNutritionLabel` (including `kcal`, `protein`, `fat`, `carbs`, optional extended nutrients `fiber`, `sugars`, `saturatedFat`, `salt`, optional `servingGrams`/`servingLabel`, and any `atwaterWarning`) and hands it directly to `AddFoodSheet`'s existing `onLabelParsed` flow for user review and editing.

#### Free Server AI Label Endpoint (`apps/api` + `@diana/contracts`)

- **New endpoint `POST /api/ai/recognize-nutrition-label`:**
  - Reuses the server-side Gemini gateway (`apps/api/src/lib/aiGateway.ts`, server-only `GEMINI_API_KEY`, `DIANA_GEMINI_MODEL`, strict JSON `responseSchema`, `4 MB` body limit via `readBoundedText`, MIME allowlist `image/jpeg | image/png | image/webp`, and zero image persistence).
  - **Free (0 AI credits):** Does not deduct from `ai_credit_accounts` and never returns `402 INSUFFICIENT_CREDITS`; signed-in users with `0` credits can still use it.
  - **Auth & abuse protection:** Requires a valid Diana Bearer session (`401` if unauthenticated) and enforces rate limiting (existing `ai` bucket or dedicated label bucket) so free usage cannot be abused anonymously or scripted at high volume.
  - **Polish & EU nutrition-label prompt + contract normalization:**
    - Instructs Gemini to read the **per 100 g / 100 ml** column (preferring it over per-portion and ignoring `% RWS` / `% RI`), convert `kJ`-only values (`kJ / 4.184`), treat `<0.5 g` / traces as `0`, and return core macros (`kcal`, `protein`, `fat`, `carbs`), optional extended nutrients (`fiber`, `sugars`, `saturatedFat`, `salt`), and optional serving weight/label (`servingGrams`, `servingLabel`).
    - Normalizes and validates the response via `@diana/contracts` using the same physiological bounds (`kcal ≤ 900`, single macro `≤ 100`, `P + F + C ≤ 105`) and Atwater check (`|kcal - (4P + 9F + 4C)| > 15` and `> 25%`) as `parseNutritionLabelText`.
- **Diagnostics cost visibility:** Records each call in `ai_usage_events` under `feature: "nutrition_label"` (token counts, estimated USD cost, duration, status — strictly no photos, food names, or PII) so free fallback spend appears transparently on `/diagnostics`.

### What it costs

- **Small server AI spend per fallback:** Each user-approved fallback call incurs Gemini Vision token cost (~$0.0005–$0.0015 on `gemini-4-hydrogen`), naturally bounded because high- and medium-confidence scans stay 100% on-device and the endpoint requires authentication and rate limiting.
- **No new dependencies or database migrations:** Reuses existing `expo-image-manipulator`, `aiGateway.ts`, `ai_usage_events`, and `ParsedNutritionLabel` contracts.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
