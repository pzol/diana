---
id: 0217-api-and-mobile-ai-credits-display-and-request
title: AI credit balance below Ask AI and in-app credit top-up requests
status: release
build: 64
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [api, mobile, contracts, diagnostics, ai, credits]
---

# AI credit balance below Ask AI and in-app credit top-up requests

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0206-api-and-mobile-ai-food-photo-recognition.md](./0206-api-and-mobile-ai-food-photo-recognition.md), [0212-api-and-mobile-settings-ai-credits.md](./0212-api-and-mobile-settings-ai-credits.md), [0132-mobile-ai-photo-post-snap-context.md](./0132-mobile-ai-photo-post-snap-context.md)

## Brief

### Why

- **Remaining AI credits are easy to miss or absent on the Ask AI screen.** `AiFoodPhotoSheet` only renders a balance badge in the header when `creditsRemaining !== null`, and never shows the remaining count directly under the **Ask AI (1 credit)** button—so users cannot tell at a glance how many credits they have left before spending one.
- **Hitting 0 credits is a dead end.** Both the `out_of_credits` screen in `AiFoodPhotoSheet` and the Settings → AI Credits subscreen show a disabled "Coming soon" credit pack placeholder with no way to ask for a top-up.
- **Operators have no self-contained workflow to review and grant requested credits.** Although `grantAiCredits()` exists in `aiCreditsDb.ts` and `/diagnostics` already serves internal operator tools over Tailscale/LAN, there is no request queue or 1-click approve/decline control.

### What

#### 1. Mobile: Balance below **Ask AI** + inline **Request more credits**

- **Always refresh when opening `AiFoodPhotoSheet`:** If signed in and the cached balance is missing or stale, trigger a background `fetchAndCacheAiCredits` on sheet open so `creditsRemaining` does not stay `null`.
- **Credits line directly below `Ask AI (1 credit)`** (above the privacy disclosure):
  - `N credits remaining` (or `1 credit remaining`) when `creditsRemaining > 5`.
  - Warning-styled `N credits remaining · Request more` when `1 <= creditsRemaining <= 5`, where tapping **Request more** expands an inline credit request card right inside the sheet without losing the prepared photo.
  - `Checking credits…` while loading or `Credits unavailable offline` if fetch failed with no cached balance.
- **0-credits flow (in-place and `out_of_credits` view):**
  - Replaces the dead-end "Buy More Credits — Coming soon" placeholder with an interactive **Request More Credits** card:
    - Preset amount selector: `+50`, `+100` (default), `+200` credits.
    - Optional short note (`<= 240` chars, e.g. "logging lunches daily").
    - Primary CTA `Request +N Credits` calling `POST /api/ai/credits/request`.
  - Once submitted (or when `GET /api/ai/credits` reports an active `pendingRequest`), the card displays the persisted **Request sent · Pending approval** state with requested amount and timestamp, preventing duplicate requests.
  - If the user hits `402 INSUFFICIENT_CREDITS` from the photo preview screen, they transition cleanly into the 0-credit request state.
- **Settings → AI Credits (`AiCreditsSettingsCard`):**
  - Replaces `BuyCreditsPlaceholderCard` with the same reusable **Request More Credits** card (showing pending status when a request is open, or allowing signed-in users to submit a request from Settings too).

#### 2. API & Shared Contracts (`packages/contracts` + `apps/api`)

- **New table `ai_credit_requests`** in `aiCreditsDb.ts`:
  - Columns: `id` (UUID PK), `owner_id`, `requested_amount` (int: `50 | 100 | 200`), `note` (nullable text), `status` (`pending | approved | declined`), `granted_amount` (nullable int), `resolved_at` (nullable ISO timestamp), `created_at` (ISO timestamp), `updated_at` (ISO timestamp).
  - Partial unique index `idx_ai_credit_requests_one_pending_per_owner` on `(owner_id) WHERE status = 'pending'` so each account can have at most one open pending request at a time.
- **Extend `GET /api/ai/credits` (backward-compatible):**
  - Adds optional `pendingRequest: { id, requestedAmount, note, createdAt } | null` to `AiCreditsBalanceResponseSchema`.
- **New user endpoint `POST /api/ai/credits/request`:**
  - Bearer-authenticated (`getAuthSessionByToken`), rate-limited (`ai-credits-request`), validates `{ requestedAmount: 50 | 100 | 200, note?: string }`.
  - Idempotent/safe against duplicates: if the user already has a `pending` request, returns `200` with `{ ok: true, alreadyPending: true, request }` (or `201` on creation).
  - Optionally fires a best-effort webhook notification if `DIANA_CREDIT_REQUEST_WEBHOOK_URL` is configured (non-blocking, short timeout, never leaks secrets or fails the user's request).
- **New internal operator endpoint `POST /api/diagnostics/ai-credit-requests`:**
  - Protected by `isInternalRequest(request)` (same Tailscale/LAN/loopback + token gate as `/diagnostics`).
  - Actions:
    - `approve`: atomically verifies request is `pending`, grants `grantAmount` (defaults to `requested_amount`, validated positive integer `<= 10000`) via `grantAiCredits(client, ownerId, grantAmount, "manual_request_grant", { refId: "credit_req:<id>" })`, and marks the request `approved` with `granted_amount` and `resolved_at`.
    - `decline`: marks the `pending` request `declined` with `resolved_at`.

#### 3. Internal `/diagnostics` Approval Panel (`apps/api`)

- Adds a **Pending AI Credit Requests** section on `/diagnostics` showing each pending request (user email/display name when available from `auth_users`, `ownerId`, current balance, total spent, requested amount, optional note, and relative timestamp) plus recent resolved requests.
- Provides 1-click **Approve (+requested)**, **Approve +50**, and **Decline** controls backed by a small client component calling `POST /api/diagnostics/ai-credit-requests` and refreshing the row state inline.

### What it costs

- **One small SQLite/libSQL table (`ai_credit_requests`)** with a partial unique index for one pending request per owner; zero new npm dependencies.
- **Negligible runtime overhead:** one indexed lookup on `GET /api/ai/credits` and a dedicated rate-limited write endpoint.
- **Optional webhook:** completely opt-in via `DIANA_CREDIT_REQUEST_WEBHOOK_URL`; when unset, requests are reviewed directly on `/diagnostics`.

## Requirements

- **Shared contracts (`@diana/contracts`):**
  - Export `AI_CREDIT_REQUEST_PRESET_AMOUNTS` (`[50, 100, 200]`), `AI_CREDIT_REQUEST_MAX_NOTE_LENGTH` (`240`), `AI_CREDIT_LOW_THRESHOLD` (`5`), `AiCreditRequestAmountSchema`, `AiCreditRequestStatusSchema` (`pending | approved | declined`), `AiPendingCreditRequestSchema`, `AiCreditRequestCreateBodySchema`, `AiCreditRequestCreateResponseSchema`, and `DiagnosticsAiCreditRequestActionSchema`.
  - Extend `AiCreditsBalanceResponseSchema` with optional `pendingRequest: AiPendingCreditRequestSchema.nullable().optional()`.
- **Credits DB (`apps/api`):**
  - `ensureAiCreditsSchema` creates `ai_credit_requests` with a partial unique index guaranteeing at most one `pending` row per `owner_id`.
  - `createAiCreditRequest` creates a pending request or returns `{ alreadyPending: true, request }` when one is already open (handling concurrent inserts cleanly).
  - `getPendingAiCreditRequest` returns the open pending request for an `ownerId` (or `null`).
  - `listAiCreditRequests` returns pending and recent resolved requests joined with `owner_identities` (`email`, `display_name`) and `ai_credit_accounts` (`balance`, `total_spent`).
  - `resolveAiCreditRequest` atomically transitions a `pending` request to `approved` (calling `grantAiCredits` inside the same transaction with idempotent `refId = "credit_req:<id>"`) or `declined`; resolving a non-pending request is a safe no-op returning `{ ok: false, reason: "not_pending" }`.
- **API routes & `/diagnostics` (`apps/api`):**
  - `GET /api/ai/credits` includes `pendingRequest` in the validated response.
  - `POST /api/ai/credits/request` requires a valid bearer session, enforces rate limit bucket `ai-credits-request`, validates body with `AiCreditRequestCreateBodySchema`, persists via `createAiCreditRequest`, returns `201` (new) or `200` (`alreadyPending: true`), and fires an optional best-effort webhook when `DIANA_CREDIT_REQUEST_WEBHOOK_URL` is set.
  - `POST /api/diagnostics/ai-credit-requests` enforces `isInternalOrAuthorizedRequest(request)`, same-origin CSRF checks (`application/json` `Content-Type`, `Sec-Fetch-Site`, `Origin`), and `diagnostics` rate limit, validates body with `DiagnosticsAiCreditRequestActionSchema`, and calls `resolveAiCreditRequest`.
  - `/diagnostics` renders a **Pending AI Credit Requests** section with 1-click **Approve (+requested)**, **Approve +50**, and **Decline** actions via a small client component, plus recent resolved requests.
- **Mobile (`apps/mobile`):**
  - `requestAiCredits` in `aiFoodClient.ts` calls `POST /api/ai/credits/request` and updates the cached `AiCreditsBalanceResponse` snapshot with `pendingRequest`.
  - `AiFoodPhotoSheet` triggers a background credits refresh on open when signed in and cache is missing/stale.
  - Below **Ask AI (1 credit)** on the photo preview screen, render the remaining credits line (`N credits remaining`, warning `N credits remaining · Request more` when `1 <= N <= 5`, or loading/offline fallback) above the privacy caption.
  - Tapping **Request more** on the preview screen expands an inline `AiCreditsRequestCard` without discarding the prepared photo.
  - The `out_of_credits` screen and `AiCreditsSettingsCard` both replace the disabled "Coming soon" credit packs placeholder with `AiCreditsRequestCard`, showing persisted pending state once submitted.

## Implementation plan

- [x] **Slice 1 — Shared contracts & `ai_credit_requests` DB layer**
  - Files: `packages/contracts/src/aiFoodRecognition.ts`, `packages/contracts/src/aiFoodRecognition.test.ts`, `apps/api/src/lib/aiCreditsDb.ts`, `apps/api/src/lib/authDb.ts`, `apps/api/src/lib/aiCreditsDb.test.ts`
  - Interfaces: `AiPendingCreditRequestSchema`, `AiCreditRequestCreateBodySchema`, `AiCreditRequestCreateResponseSchema`, `DiagnosticsAiCreditRequestActionSchema`, `AiCreditsBalanceResponseSchema.pendingRequest`, `createAiCreditRequest`, `getPendingAiCreditRequest`, `listAiCreditRequests`, `resolveAiCreditRequest`.
- [x] **Slice 2 — API routes & `/diagnostics` approval panel**
  - Files: `apps/api/src/lib/rateLimit.ts`, `apps/api/src/app/api/ai/credits/route.ts`, `apps/api/src/app/api/ai/credits/route.test.ts`, `apps/api/src/app/api/ai/credits/request/route.ts`, `apps/api/src/app/api/ai/credits/request/route.test.ts`, `apps/api/src/app/api/diagnostics/ai-credit-requests/route.ts`, `apps/api/src/app/api/diagnostics/ai-credit-requests/route.test.ts`, `apps/api/src/app/diagnostics/AiCreditRequestsPanel.tsx`, `apps/api/src/app/diagnostics/page.tsx`
  - Interfaces: `POST /api/ai/credits/request`, `POST /api/diagnostics/ai-credit-requests`, `GET /api/ai/credits` (`pendingRequest`), `AiCreditRequestsPanel`.
- [x] **Slice 3 — Mobile API client, `AiCreditsRequestCard`, and Settings integration**
  - Files: `apps/mobile/src/lib/aiFoodClient.ts`, `apps/mobile/src/lib/aiFoodClient.test.ts`, `apps/mobile/src/features/shared/AiCreditsRequestCard.tsx`, `apps/mobile/src/features/settings/AiCreditsSettingsCard.tsx`
  - Interfaces: `requestAiCredits`, `setCachedAiCreditsPendingRequest`, `AiCreditsRequestCard`.
- [x] **Slice 4 — Mobile `AiFoodPhotoSheet` credits line & 0-credit / low-credit request flow**
  - Files: `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`, `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`
  - Interfaces: `formatCreditsRemainingCaption`, `AiFoodPhotoSheet` (`ownerId`, `pendingRequest`, `onPendingRequestChange`).

## Shipped

- Added shared credit-request constants and Zod schemas (`AI_CREDIT_REQUEST_PRESET_AMOUNTS`, `AI_CREDIT_REQUEST_MAX_NOTE_LENGTH`, `AI_CREDIT_LOW_THRESHOLD`, `AI_CREDIT_MAX_GRANT_AMOUNT`, `AiPendingCreditRequestSchema`, `AiCreditRequestCreateBodySchema`, `AiCreditRequestCreateResponseSchema`, `DiagnosticsAiCreditRequestActionSchema`, and optional `pendingRequest` on `AiCreditsBalanceResponseSchema`) in `packages/contracts/src/aiFoodRecognition.ts`.
- Added the `ai_credit_requests` SQLite/libSQL table (with a partial unique index limiting each owner to one `pending` request), account-deletion cleanup in `authDb.ts`, and transactional helpers (`getPendingAiCreditRequest`, `createAiCreditRequest`, `listAiCreditRequests`, `resolveAiCreditRequest`, and shared `grantAiCreditsInTx`) in `apps/api/src/lib/aiCreditsDb.ts`.
- Extended `GET /api/ai/credits` to return `pendingRequest`, added bearer-authenticated and rate-limited `POST /api/ai/credits/request` (with optional non-blocking webhook `DIANA_CREDIT_REQUEST_WEBHOOK_URL` using `redirect: "error"`), and added internal-only CSRF-protected `POST /api/diagnostics/ai-credit-requests` plus the interactive `AiCreditRequestsPanel` on `/diagnostics`.
- Added `requestAiCredits`, nullable cached `balance`, and stale-GET pending-request race protection in `apps/mobile/src/lib/aiFoodClient.ts`, built the reusable `AiCreditsRequestCard` component, wired it into `AiCreditsSettingsCard` and `AiFoodPhotoSheet`, and added the remaining credits line below **Ask AI (1 credit)** with inline low-credit request expansion and **Refresh Balance** recovery from `out_of_credits`.
