---
id: 0206-api-and-mobile-ai-food-photo-recognition
title: AI food photo recognition via server Gemini gateway
status: release
build: 50
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, mobile, contracts, ai, gemini, camera, vision, food-log, credits, billing]
---

# AI food photo recognition via server Gemini gateway

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)
Related specs: [0101-mobile-food-log-timeline-and-calendar.md](./0101-mobile-food-log-timeline-and-calendar.md), [0102-mobile-nutrition-label-ocr.md](./0102-mobile-nutrition-label-ocr.md), [0202-google-auth-and-owner-binding.md](./0202-google-auth-and-owner-binding.md), [0204-api-and-mobile-account-deletion.md](./0204-api-and-mobile-account-deletion.md), [0205-api-and-mobile-analytics-and-diagnostics.md](./0205-api-and-mobile-analytics-and-diagnostics.md)

## Brief

### Why

- **Home-cooked plates and restaurant meals lack barcodes and nutrition labels.** Manually searching, weighing, and adding each component of a mixed plate (protein, starch, vegetables, sauce) takes multiple entry cycles and causes users to skip logging when eating out or pressed for time.
- **Calling third-party AI APIs directly from the mobile app leaks credentials and loses abuse controls.** Embedding a Google API key in the client binary exposes it to extraction, makes per-user rate limiting impossible, and couples model changes to mobile store releases.
- **Visual macro estimates are inherently approximate and must be reviewed before logging.** Hidden cooking oils, sauces, and plate depth affect portion weights; users need an itemized, editable breakdown before anything enters their daily food log or TDEE calculations.
- **AI vision calls have real per-request variable cost and need sustainable paid gating.** Without a server-enforced credit system, unbounded usage can run up API bills; giving each signed-in user 100 free starter credits lets everyone try the feature while preparing a clean path to purchase additional credit packs.

### What

#### End-to-end flow: Snap → Server AI Gateway → Gemini Hydrogen → Review & Log

```text
apps/mobile (AddFoodSheet → "Snap Food Photo")
  ├─ Capture photo via expo-camera (or retake) + optional short note (e.g. "cooked in olive oil")
  ├─ Resize / compress to bounded JPEG (≤ 1024 px longest edge, base64)
  ├─ POST /api/ai/recognize-food (Bearer session token, traceparent)
  │                                  │
  ▼                                  ▼
apps/api (AI Gateway: apps/api/src/lib/aiGateway.ts)
  ├─ Guard: auth session check (ownerId), tight rate limit ("ai" bucket), 4 MB body cap, MIME allowlist, CORS
  ├─ Credits: lazily grant 100 free credits on first use; atomically deduct 1 credit (402 if 0)
  ├─ Call Google Gemini API (default model: gemini-4-hydrogen, overridable via DIANA_GEMINI_MODEL)
  │    with server-only GEMINI_API_KEY and strict JSON schema output (auto-refund 1 credit on upstream error)
  ├─ Normalize & validate via @diana/contracts (per-100g macros, estimatedGrams, Atwater check)
  ├─ Record token usage & estimated USD cost in SQLite (ai_usage_events, no photo/PII)
  ├─ Discard image in memory (never written to disk or SQLite)
  └─ Return { mealTitle, items[], confidence, warnings[], model, creditsRemaining }
                                     │
                                     ▼
apps/api (/diagnostics internal stats page & GET /api/diagnostics/summary)
  └─ AI Cost, Revenue & Profit KPI cards + breakdown (24h | 30d | 90d: USD spend, net profit, unit margin, requests, tokens)
                                     │
                                     ▼
apps/mobile (AI Food Review Sheet)
  ├─ Itemized checklist: [x] Grilled chicken breast — 180 g · 297 kcal (56P / 6F / 0C)
  │                      [x] Cooked jasmine rice    — 150 g · 195 kcal (4P / 0F / 42C)
  │                      [x] Steamed broccoli       — 100 g ·  35 kcal (3P / 0F / 7C)
  ├─ Edit any item's weight (g), name, or macros; uncheck unwanted items; amber badge on Atwater warnings
  └─ "Add to Meal Plate" or "Log Now" → stages/logs items into the selected date & hour
```

- **Server AI Gateway (`apps/api`):**
  - Introduces a reusable server-side AI gateway (`apps/api/src/lib/aiGateway.ts`) that encapsulates Google Gemini API calls (`generateContent`), server-only `GEMINI_API_KEY` authentication, configurable model selection (`DIANA_GEMINI_MODEL`, defaulting to `gemini-4-hydrogen`), upstream timeout handling, and OpenTelemetry span attributes (`withOtelRoute`).
  - Exposes `POST /api/ai/recognize-food` protected by:
    - Required authenticated Diana session (`ownerId` from Bearer session token; unauthenticated callers receive `401`),
    - Dedicated `ai` rate-limit bucket (e.g. 10 requests/minute per client),
    - Hard body size limit (`4 MB` via `readBoundedText`) and image MIME allowlist (`image/jpeg`, `image/png`, `image/webp`),
    - Zero image persistence (photos stay in memory only for the duration of the upstream call and are never logged or stored).
  - Returns normalized, Zod-validated JSON (including `creditsRemaining`) even when upstream responses have minor rounding drift, and maps upstream timeouts, quota limits (`429`), insufficient credits (`402`), missing server API key (`503`), and unrecognizable photos cleanly to user-facing errors.

- **Paid Feature & AI Credits System (`apps/api` + `@diana/contracts` + `apps/mobile`):**
  - **Server-authoritative balance & append-only ledger (`apps/api` SQLite):**
    - `ai_credit_accounts (owner_id PRIMARY KEY, balance, total_granted, total_spent, created_at, updated_at)`
    - `ai_credit_ledger (id PRIMARY KEY, owner_id, delta, reason, ref_id, balance_after, created_at)` with unique `ref_id` idempotency so future IAP/Stripe receipt redemptions can never double-credit.
  - **100 free starter credits:** Every authenticated `ownerId` is automatically granted **100 free AI credits** (`DIANA_AI_INITIAL_FREE_CREDITS`, default `100`, ledger reason `"initial_free_grant"`) on first balance check or first snap.
  - **1 credit per snap (atomic & fair):** `POST /api/ai/recognize-food` atomically deducts `1` credit (`WHERE balance >= 1`) *before* invoking Gemini; if balance is `0`, it returns `402 Payment Required` (`code: "INSUFFICIENT_CREDITS"`, `creditsRemaining: 0`) without calling Gemini. If the upstream Gemini call fails (timeout, `5xx`, or unparseable response), the server automatically refunds the `1` credit (`reason: "refund_upstream_error"`).
  - **Balance API & future purchase readiness:** `GET /api/ai/credits` returns the signed-in user's `{ balance, totalGranted, totalSpent, initialFreeGrant }`. A server-side `grantAiCredits(ownerId, amount, reason, refId)` helper is included so StoreKit / Google Play Billing / Stripe top-ups can plug directly into the same ledger in a follow-up spec. Account deletion (`0204`) removes `ai_credit_accounts` and `ai_credit_ledger` while retaining a keyed one-way hash of `(provider, providerSubject)` in `ai_starter_grant_claims` so re-signing up with the same Google/Apple account does not reset the 100 free starter credits.

- **AI Usage, Cost & Profit Counter on `/diagnostics` (`apps/api`):**
  - Persists one lightweight metadata row per gateway call in SQLite (`ai_usage_events` via `diagnosticsDb.ts`: `feature`, `model`, `input_tokens`, `output_tokens`, `cached_tokens`, `estimated_cost_usd`, `duration_ms`, `status`, `created_at` — strictly no photos, food names, or user PII, subject to the same retention pruning as analytics).
  - Reads Gemini's `usageMetadata` (`promptTokenCount`, `candidatesTokenCount`, `cachedContentTokenCount`) and computes `estimated_cost_usd` from a server-side per-model pricing table (with defaults for `gemini-4-hydrogen` and optional env var overrides for input/output USD per 1M tokens).
  - **Automatic profit calculation:** Combines recorded purchase revenue from `ai_credit_ledger` (`revenue_usd` on `purchase_pack` rows) with configurable payment fee rate (`DIANA_AI_PAYMENT_FEE_RATE`, default `0.15`) and target per-credit price (`DIANA_AI_CREDIT_PRICE_USD`, default `0.05`) to compute:
    - **Actual Net Profit (`netProfitUsd`):** `netRevenueUsd − estimatedCostUsd` (where `netRevenueUsd = grossRevenueUsd × (1 − feeRate)`), transparently showing trial-phase API cost vs. realized revenue.
    - **Unit Economics per Paid Snap (`unitProfitUsd`, `unitMarginPct`):** `creditPriceUsd × (1 − feeRate) − avgCostPerRequestUsd`, so unit profitability is visible immediately even while users consume their 100 free starter credits.
  - Extends `GET /api/diagnostics/summary?window=24h|30d|90d` with an `aiUsage` summary (`requests`, `successCount`, `errorCount`, `creditsSpent`, `inputTokens`, `outputTokens`, `estimatedCostUsd`, `avgCostPerRequestUsd`, `grossRevenueUsd`, `netRevenueUsd`, `netProfitUsd`, `creditPriceUsd`, `paymentFeeRate`, `unitProfitUsd`, `unitMarginPct`, per-model breakdown).
  - Adds **AI Cost** and **AI Profit** KPI cards plus an **AI Gateway Usage & Unit Economics** section to the internal `/diagnostics` stats page.

- **Shared Contracts (`packages/contracts`):**
  - Defines `AiFoodPhotoRequestSchema`, `AiRecognizedFoodItemSchema`, and `AiFoodPhotoResponseSchema` (strict Zod 4 schemas).
  - Each recognized item includes `name`, `estimatedGrams`, `per100g` (`kcal`, `protein`, `fat`, `carbs`), `confidence` (`"high" | "medium" | "low"`), and optional `notes` (e.g. `"includes ~1 tsp oil"`).
  - Provides pure normalization + Atwater consistency helper (`|kcal - (4*P + 9*F + 4*C)| / max(kcal, 1) > 0.25`) so both server and mobile share identical math and invariants.
  - Keeps `FoodSourceSchema` backward-compatible with older app builds by syncing AI-recognized food entries with `source: "custom"` plus an optional `aiRecognized: true` flag on `FoodItem`, `FoodEntry`, and `SavedMealItem` so AI-recognized entries stay distinguishable in the food log and analytics without older builds rejecting or skipping them.

- **Mobile Capture & Review UX (`apps/mobile`):**
  - Adds a **"Snap Food Photo"** entry point in `AddFoodSheet` alongside Barcode Scan and Nutrition Label OCR, displaying the user's live remaining AI credit badge (e.g. `100 credits`).
  - If the user is not signed in, prompts them to sign in (Google / Apple) to claim their 100 free AI credits.
  - If `creditsRemaining === 0` (or the server returns `402 INSUFFICIENT_CREDITS`), shows an out-of-credits sheet with a **"Buy More Credits"** action (displaying upcoming credit packs / "Coming soon" until StoreKit / Play Billing is wired in a follow-up spec).
  - Opens a camera capture sheet reusing `expo-camera` (with torch toggle, shutter, retake, remaining credit indicator, and optional 1-line context note like `"with 1 tbsp olive oil"` or `"bez cukru"`).
  - Displays a loading state while the server gateway analyzes the photo, then presents an editable itemized review list:
    - Users can toggle individual items on/off, adjust `estimatedGrams` (linearly recalculating `kcal / P / F / C` from `per100g`), or edit macros/name directly.
    - Items failing the Atwater sanity check or marked `"low"` confidence show an amber badge prompting a quick check.
    - Confirming pushes the selected items into the Meal Plate (or logs directly to the active date and hour) using the existing food log store and sync pipeline.

- **Worked arithmetic example:**
  - Suppose Gemini returns `Grilled chicken breast`: `estimatedGrams = 180`, `per100g = { kcal: 165, protein: 31, fat: 3.6, carbs: 0 }`.
  - Displayed portion totals: `165 × 1.8 = 297 kcal`, `31 × 1.8 = 55.8 g P`, `3.6 × 1.8 = 6.5 g F`, `0 g C`.
  - Atwater check: `4×31 + 9×3.6 + 4×0 = 156.4 kcal`; `|165 - 156.4| / 165 = 5.2% ≤ 25%` → no warning.
  - If the user adjusts weight in the review sheet from `180 g` → `220 g`, totals immediately update to `363 kcal`, `68.2 g P`, `7.9 g F`, `0 g C`.
  - **Cost & profit example:** Given `input_tokens = 1,200`, `output_tokens = 350`, and pricing `$P_in / 1M` input tokens + `$P_out / 1M` output tokens, `estimated_cost_usd = (1200 * P_in + 350 * P_out) / 1_000_000`. With `creditPriceUsd = $0.05` and `paymentFeeRate = 15%`, net revenue per paid snap is `$0.0425`, so `unitProfitUsd = 0.0425 - avgCostPerRequestUsd` and `netProfitUsd = grossRevenueUsd * (1 - 0.15) - totalEstimatedCostUsd`.

### What it costs

- **Server API key & per-request cost:** Requires configuring `GEMINI_API_KEY` on `apps/api` and incurs Google Gemini API usage charges per food photo sent to `gemini-4-hydrogen`. Mitigated by mandatory account auth, the 100-credit starter cap (1 credit per snap), tight per-client rate limiting, and client-side image downscaling before upload.
- **Sign-in required & IAP follow-up:** Credit tracking requires a signed-in Diana account (`ownerId`) so balances persist across devices and cannot be bypassed by reinstalling. Actual payment processing (Apple StoreKit / Google Play Billing / Stripe checkout) is intentionally deferred to a follow-up spec; this spec builds the full server-side credit balance, ledger, and paywall surface so purchases plug in cleanly later.
- **Online-only capability:** Unlike local Polish food search and on-device nutrition label OCR (`0102`), AI photo recognition requires network connectivity to `apps/api` and Google's Gemini API. Offline users receive a clear unavailable message without affecting any local-first logging flow.
- **Small mobile dependency / payload consideration:** Reuses existing `expo-camera` and `expo-file-system`. If client-side resizing uses `expo-image-manipulator`, it adds one small Expo SDK 58 native module (requiring a native rebuild on the next release); alternatively, camera capture quality/dimensions can be constrained with zero new native modules (decided during Stage 2 planning).
- **Estimation accuracy tradeoff:** Single-photo weight estimation is an approximation; requiring user confirmation on the review screen adds one tap before logging so inaccurate guesses never silently corrupt daily macros or dynamic TDEE.

## Requirements

- **Shared contracts (`@diana/contracts`):**
  - AI-recognized food entries sync with `source: "custom"` plus optional `aiRecognized: true` on `FoodItemSchema`, `FoodEntrySchema`, and `SavedMealItemSchema` for backward compatibility with older app builds; `FoodEntrySourceSchema` includes `"ai_photo"`; `APP_ANALYTICS_EVENT_SCHEMAS` includes `ai_photo_scan` (no food names, photos, or PII).
  - `AiFoodPhotoRequestSchema` validates `imageBase64` (non-empty bounded base64), `mimeType` (`"image/jpeg" | "image/png" | "image/webp"`), optional `note` (`≤ 240` chars), and optional `locale` (`"pl" | "en"`).
  - `AiRecognizedFoodItemSchema` validates `name`, `estimatedGrams` (`> 0`, `≤ 5000`), `per100g` (`MacrosSchema`), `confidence` (`"high" | "medium" | "low"`), optional `notes`, and optional `atwaterWarning`.
  - Pure `normalizeAiRecognizedItems` clamps/filters impossible items (`kcal > 900` or `P + F + C > 105` per 100 g), normalizes rounding, and attaches an Atwater warning whenever `|kcal - (4*P + 9*F + 4*C)| / max(kcal, 1) > 0.25`.
  - `AiCreditsBalanceResponseSchema` and `AiUsageSummarySchema` (attached to `DiagnosticsSummaryResponseSchema`) strictly type balances, token totals, USD cost, revenue, net profit, and per-snap unit economics.

- **Server AI Credits & Gateway (`@diana/api`):**
  - `aiCreditsDb.ts` creates `ai_credit_accounts` and `ai_credit_ledger` (with `revenue_usd REAL NOT NULL DEFAULT 0` and unique non-null `ref_id`), lazily grants `DIANA_AI_INITIAL_FREE_CREDITS` (default `100`) to each authenticated `ownerId`, atomically deducts `1` credit (`WHERE balance >= 1`), refunds `1` credit on upstream error, supports idempotent `grantAiCredits(..., refId, revenueUsd)`, and cleans up `ai_credit_accounts` and `ai_credit_ledger` in `deleteOwnerAccount` (`authDb.ts`) while retaining a keyed one-way hash of `(provider, providerSubject)` in `ai_starter_grant_claims` so re-signing up with the same Google/Apple account does not reset the 100 free starter credits.
  - `aiGateway.ts` calls Google Gemini `generateContent` (`DIANA_GEMINI_MODEL`, default `gemini-4-hydrogen`, server-only `GEMINI_API_KEY`) with structured JSON output, enforces an upstream timeout, extracts `usageMetadata`, and computes `estimatedCostUsd` using configurable per-model token pricing.
  - `GET /api/ai/credits` requires a valid Diana session bearer token (`401` otherwise) and returns `{ ok: true, balance, totalGranted, totalSpent, initialFreeGrant }`.
  - `POST /api/ai/recognize-food` requires a valid Diana session bearer token (`401`), enforces the `ai` rate-limit bucket (`10 req/min`, `429`), enforces `4 MB` body limit (`413`), rejects non-allowlisted MIME types (`400`), returns `402` (`code: "INSUFFICIENT_CREDITS"`) when balance is `0` without calling Gemini, refunds the credit if Gemini fails, never writes images to disk or DB, records `ai_usage_events`, and returns `{ ok: true, mealTitle, items, confidence, warnings, model, creditsRemaining }`.
  - `diagnosticsDb.ts` and `/diagnostics` expose `aiUsage` (requests, success/error counts, credits spent, input/output tokens, `estimatedCostUsd`, `avgCostPerRequestUsd`, `grossRevenueUsd`, `netRevenueUsd`, `netProfitUsd`, `unitProfitUsd`, `unitMarginPct`, per-model breakdown) and render **AI Cost** and **AI Profit** KPI cards plus an **AI Gateway Usage & Profit** section.

- **Mobile capture, review & credits UX (`@diana/mobile`):**
  - `AddFoodSheet` offers a **"Snap Food Photo"** action displaying the user's remaining credit count badge when signed in.
  - Unauthenticated users are prompted to sign in to claim their 100 free AI credits; users at `0` credits (or on `402`) see an out-of-credits view with a **"Buy More Credits (Coming Soon)"** callout.
  - `AiFoodPhotoSheet` captures a compressed JPEG via `expo-camera` (`quality: 0.65`, `base64: true`), deletes the temp file after reading, lets the user add an optional short note, sends to `POST /api/ai/recognize-food` with bearer auth + `traceparent`, and presents an editable itemized review list (toggle items, edit gram weight with live macro recalculation, edit name/macros, amber Atwater/low-confidence badges).
  - Confirming stages selected items to the Meal Plate or logs them directly to the selected date & hour with `source: "custom"` and `aiRecognized: true`, and updates the displayed remaining credit balance immediately.

## Implementation plan

### Slice 1: Shared AI recognition, credits & diagnostics contracts (`@diana/contracts`)
**Files:** `packages/contracts/src/aiFoodRecognition.ts`, `packages/contracts/src/aiFoodRecognition.test.ts`, `packages/contracts/src/schemas.ts`, `packages/contracts/src/telemetry.ts`, `packages/contracts/src/index.ts`
**Interfaces:** `AiFoodPhotoRequestSchema`, `AiRecognizedFoodItemSchema`, `AiFoodPhotoResponseSchema`, `AiCreditsBalanceResponseSchema`, `AiUsageSummarySchema`, `normalizeAiConfidence`, `computeAtwaterWarning`, `normalizeAiRecognizedItems`, `computeAiProfitSummary`
- [x] Add optional `aiRecognized` flag on food/entry/saved-meal schemas (syncing with `source: "custom"` for backward compatibility), `"ai_photo"` analytics source, `ai_photo_scan` event, AI photo/credits/usage Zod schemas, normalization + Atwater + profit math helpers, and unit/property tests.

### Slice 2: Server AI credits ledger, Gemini gateway, endpoints & `/diagnostics` cost/profit stats (`@diana/api`)
**Files:** `apps/api/src/lib/aiCreditsDb.ts`, `apps/api/src/lib/aiCreditsDb.test.ts`, `apps/api/src/lib/aiGateway.ts`, `apps/api/src/lib/aiGateway.test.ts`, `apps/api/src/lib/rateLimit.ts`, `apps/api/src/lib/authDb.ts`, `apps/api/src/app/api/ai/credits/route.ts`, `apps/api/src/app/api/ai/recognize-food/route.ts`, `apps/api/src/app/api/ai/recognize-food/route.test.ts`, `apps/api/src/lib/diagnosticsDb.ts`, `apps/api/src/lib/diagnosticsDb.test.ts`, `apps/api/src/app/diagnostics/page.tsx`
**Interfaces:** `getOrCreateAiCredits`, `deductAiCredit`, `refundAiCredit`, `grantAiCredits`, `recognizeFoodWithGemini`, `recordAiUsageEvent`, `GET /api/ai/credits`, `POST /api/ai/recognize-food`, `DiagnosticsSummaryResponse.aiUsage`
- [x] Implement server-authoritative AI credits DB (100 free starter credits, atomic deduct/refund, idempotent grants, account deletion cleanup), Gemini `gemini-4-hydrogen` gateway with fetch-stubbed tests, authenticated rate-limited API routes, and `/diagnostics` AI Cost & Profit counter.

### Slice 3: Mobile AI food photo capture, editable review & credits UX (`@diana/mobile`)
**Files:** `apps/mobile/src/lib/aiFoodClient.ts`, `apps/mobile/src/lib/aiFoodClient.test.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`, `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/shared/mealFormHelpers.ts`
**Interfaces:** `fetchAiCredits`, `recognizeFoodPhoto`, `buildEditableAiItems`, `aiItemsToStagedMealItems`, `AiFoodPhotoSheet`
- [x] Implement authenticated AI client, pure review/scaling helpers with unit tests, `AiFoodPhotoSheet` (camera capture, credit gating, editable itemized breakdown), and `AddFoodSheet` / badge integration.

## Shipped

- Added shared AI food recognition, credits, and diagnostics usage/profit contracts in `@diana/contracts` (`packages/contracts/src/aiFoodRecognition.ts`), backward-compatible optional `aiRecognized` marker on `FoodItemSchema`/`FoodEntrySchema`/`SavedMealItemSchema`, `ai_photo` entry source + `ai_photo_scan` analytics event, and unit + property tests.
- Added server-authoritative AI credits (`apps/api/src/lib/aiCreditsDb.ts`) with 100 free starter credits, atomic 1-credit deduction, idempotent per-request refunds, idempotent `grantAiCredits` for future purchases, and atomic `ai_starter_grant_claims` keyed HMAC-SHA256 markers preserved across account deletion (`apps/api/src/lib/authDb.ts`).
- Added reusable server-side Google Gemini API gateway (`apps/api/src/lib/aiGateway.ts`) calling `gemini-4-hydrogen` (configurable via `DIANA_GEMINI_MODEL`) with header-only `GEMINI_API_KEY`, thinking-token billing, and authenticated rate-limited `GET /api/ai/credits` and `POST /api/ai/recognize-food` routes.
- Added `ai_usage_events` tracking and automatic **AI Cost**, **AI Net Profit**, and **Unit Economics** counters to `GET /api/diagnostics/summary` and the internal `/diagnostics` stats page (`apps/api/src/lib/diagnosticsDb.ts`, `apps/api/src/app/diagnostics/page.tsx`).
- Added mobile **Snap Food Photo** capture with `expo-image-manipulator` client-side downscaling (`≤ 768 px` longest edge, JPEG `0.7`) to save input tokens, live credit badge, sign-in & out-of-credits gating, editable itemized review (name, gram weight, kcal/P/F/C with live Atwater warnings), Meal Plate preservation, and SQLite + copy-path persistence of `aiRecognized` (`apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`, `AddFoodSheet.tsx`, `aiFoodHelpers.ts`, `aiFoodClient.ts`, `foodLogSqliteCore.ts`).
