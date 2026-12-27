---
id: 0212-api-and-mobile-settings-ai-credits
title: AI Credits item and 7-day usage subscreen in Settings
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, mobile, contracts, settings, account, ai, credits]
---

# AI Credits item and 7-day usage subscreen in Settings

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0105-mobile-more-subscreens.md](./0105-mobile-more-subscreens.md), [0206-api-and-mobile-ai-food-photo-recognition.md](./0206-api-and-mobile-ai-food-photo-recognition.md)

## Brief

### Why

- **AI credits are invisible in Settings.** Users can only see their remaining AI credit balance inside the `AddFoodSheet` / `AiFoodPhotoSheet` capture flow; there is no dedicated Account entry in `More & Settings` to inspect their balance or recent spend.
- **Users have no visibility into recent daily AI usage.** Without a per-day breakdown over the last 7 days, users cannot tell how quickly they are consuming starter credits or correlate usage spikes with specific days.
- **There is no Settings home for credit top-ups.** A dedicated subscreen with a disabled **Buy Credits** placeholder establishes the permanent Account destination before StoreKit / Google Play Billing / Stripe checkout is wired in a later spec.

### What

#### Settings Hub & Subscreen Layout (`apps/mobile`)

```text
More & Settings                       [v1.0.0 · Build N]

ACCOUNT & SYNC
┌────────────────────────────────────────────────────────┐
│ ☁ Account & Server Sync                             › │
│    Synced · user@example.com                           │
├────────────────────────────────────────────────────────┤
│ ✦ AI Credits                                        › │
│    87 credits remaining                                │
├────────────────────────────────────────────────────────┤
│ ⚖ Weight & Health Connect                            › │
│    85.8 kg · Health Connect on                         │
└────────────────────────────────────────────────────────┘
```

Tapping **AI Credits** navigates to `/settings/ai-credits` (`SettingsSubscreen` with back navigation and `settings_ai_credits` route telemetry):

```text
← AI Credits                                        [↻]

┌────────────────────────────────────────────────────────┐
│ AI Credit Balance                                      │
│ 87 credits remaining                                   │
│ Used: 13   ·   Starter grant: 100                      │
├────────────────────────────────────────────────────────┤
│ Last 7 Days Usage                             9 used   │
│ Mon 21 Dec  ██░░░░░░░░  2                              │
│ Tue 22 Dec  ░░░░░░░░░░  0                              │
│ Wed 23 Dec  ███░░░░░░░  3                              │
│ Thu 24 Dec  █░░░░░░░░░  1                              │
│ Fri 25 Dec  ░░░░░░░░░░  0                              │
│ Sat 26 Dec  ██░░░░░░░░  2                              │
│ Today       █░░░░░░░░░  1                              │
├────────────────────────────────────────────────────────┤
│ [        Buy Credits (disabled / greyed out)        ]  │
│ Credit packs are coming soon.                          │
└────────────────────────────────────────────────────────┘
```

- **Hub row (`MoreHubScreen`):**
  - Adds an **AI Credits** row inside the `ACCOUNT & SYNC` section (using the existing `sparkle` icon) linking to `/settings/ai-credits`.
  - Shows a concise live subtitle: e.g. `87 credits remaining` when signed in and loaded, `Sign in for 100 free credits` when signed out, or `View balance & 7-day usage` before first fetch / offline.
- **AI Credits subscreen (`/settings/ai-credits`):**
  - **Signed in:** Displays remaining balance (`balance`), total spent (`totalSpent`), total granted (`totalGranted`), a manual refresh icon button, the **Last 7 Days Usage** per-day list/bar breakdown (all 7 calendar days including `0`-credit days, oldest to today, plus 7-day total), and a greyed-out, non-interactive **Buy Credits** button (`disabled`) with a short "Coming soon" caption.
  - **Signed out:** Explains that signing in includes 100 free starter AI credits, provides a button to open `/settings/sync` to sign in, and shows the disabled **Buy Credits** button.
  - **Offline / error:** Shows a non-blocking error banner with a **Retry** action.

#### API & Shared Contract (`apps/api` + `packages/contracts`)

- **Extend `GET /api/ai/credits` (backward-compatible):**
  - Continues returning `{ ok: true, balance, totalGranted, totalSpent, initialFreeGrant }` and adds `dailyUsageLast7d`: an ordered 7-element array (`oldest → today`) of `{ date: "YYYY-MM-DD", creditsUsed: number }`.
  - Accepts an optional `tzOffsetMinutes` query parameter (integer in `[-840, 840]`, matching JS `-new Date().getTimezoneOffset()`, defaulting to `0` / UTC) so day boundaries align with the mobile device's local calendar day.
  - Queries `ai_credit_ledger` for the authenticated `ownerId` using the existing `idx_ai_credit_ledger_owner_created` index (no new tables or schema migrations required).
- **Worked arithmetic example:**
  - Suppose today in the caller's timezone (`tzOffsetMinutes = 60`, UTC+1) is `2026-12-27`. The 7-day window covers `2026-12-21` through `2026-12-27`.
  - On `2026-12-26`, the ledger has three `-1` `food_photo_snap` rows and one `+1` `refund_upstream_error` row, plus an earlier `+100` `initial_free_grant` row.
  - Grants (`initial_free_grant`, `purchase_pack`, etc.) are excluded from usage; refunds (`reason LIKE 'refund_%'`) offset deductions: `creditsUsed = max(0, 3 - 1) = 2`.
  - Days with no ledger activity return `creditsUsed: 0`, so `dailyUsageLast7d` always has exactly 7 entries.
- **Shared contract (`@diana/contracts`):**
  - Adds `AiCreditsDailyUsagePointSchema` (`date: YYYY-MM-DD`, `creditsUsed: int >= 0`) and optional `dailyUsageLast7d` on `AiCreditsBalanceResponseSchema` so older clients and servers remain compatible.

### What it costs

- **No new database tables, migrations, or dependencies.** Reuses `ai_credit_ledger` and its existing `(owner_id, created_at)` index on `apps/api`, and existing `@/ui` primitives + Expo Router stack on `apps/mobile`.
- **Negligible query overhead.** One small indexed range scan over the last 7–8 days of a single owner's ledger rows inside `GET /api/ai/credits`.
- **Online-only balance & usage.** Credits are server-authoritative (`0206`), so the subscreen requires network access to refresh; cached balance (if already loaded in-session) can still be shown immediately while refreshing.

## Requirements

- _To be filled in during Stage 2 (`build`)._

## Implementation plan

- _To be filled in during Stage 2 (`build`)._

## Shipped

- _To be filled in during Stage 4 (`built`)._
