---
id: 0181-mobile-meal-medals
title: Surprise Meal Medals, Quarterly Seasons, Visible Collector XP & Endless Hidden Leagues
status: release
build: 79
created: 2027-01-02
updated: 2027-01-02
owner: pzol
tags: [mobile, api, contracts, gamification, food-log, timeline, nutri-score, fiber, activity, alcohol, reminders, notifications, friends, sync, ux]
---

# Surprise Meal Medals, Quarterly Seasons, Visible Collector XP & Endless Hidden Leagues

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0106-mobile-health-steps-activity-calibration.md](./0106-mobile-health-steps-activity-calibration.md), [0107-mobile-meal-nutri-score.md](./0107-mobile-meal-nutri-score.md), [0109-mobile-smart-local-reminders.md](./0109-mobile-smart-local-reminders.md), [0111-mobile-logging-streak-counter.md](./0111-mobile-logging-streak-counter.md), [0113-mobile-fiber-tracking.md](./0113-mobile-fiber-tracking.md), [0118-mobile-alcohol-tracking.md](./0118-mobile-alcohol-tracking.md), [0123-mobile-weekly-review-rewards-and-leaderboard.md](./0123-mobile-weekly-review-rewards-and-leaderboard.md), [0125-mobile-alcohol-streak-start-date.md](./0125-mobile-alcohol-streak-start-date.md), [0172-mobile-activity-today-hero-and-details-drawer.md](./0172-mobile-activity-today-hero-and-details-drawer.md), [0201-api-and-mobile-record-sync.md](./0201-api-and-mobile-record-sync.md), [0220-api-and-mobile-friends-and-shared-food-log.md](./0220-api-and-mobile-friends-and-shared-food-log.md), [0223-api-and-mobile-in-app-notifications-and-meal-share-to-friend.md](./0223-api-and-mobile-in-app-notifications-and-meal-share-to-friend.md), [0224-api-and-mobile-required-api-version-check.md](./0224-api-and-mobile-required-api-version-check.md)

## Brief

### Why

- **Daily food logging has no immediate, spontaneous emotional payoff between Mondays.** Weekly Review Stamps (`0123`) and Logging Streaks (`0111`) reward macro consistency once a week or once a day, leaving the ~3 individual meals logged every day feeling purely transactional.
- **Purely deterministic or static badge lists lose their pull within months for long-term loggers.** Without variable-ratio surprise, fresh seasonal discovery, and an endless account-level progression ladder, steady users with 1,000+ days of history exhaust collectibles quickly and stop caring.
- **Healthy daily choices beyond logging—high-quality meals, daily fiber, high step/activity days, and lengthening alcohol-free streaks—lack a unified, positive reward loop.** Users want visible progress that celebrates clean habits while staying adherence-neutral so indulgent meals are still logged honestly.

### What

Add an account-synced **Meal Medals & Collector XP** system across `@diana/contracts`, `apps/mobile`, and additive `apps/api` sync:

```text
  [1] Timeline Save Toast         [2] Tactile Reveal Card            [3] Trophy Case & Coach
┌───────────────────────────┐   ┌───────────────────────────┐   ┌───────────────────────────┐
│ 13:00 · Lunch  [🏅 Medal] │   │   SURPRISE MEDAL UPGRADED │   │ Meal Medals   [51,625 XP] │
│ Chicken + Rice   685 kcal │   │         ( ⚓ )            │   │ [🏛 Atelier]  ───●── ???  │
│ P46  F18  C82    Nutri A  │   │      ★ SILVER · ×3        │   │ 2,420 XP to Next League   │
│                           │   │      Protein Anchor       │   ├───────────────────────────┤
│ ┌───────────────────────┐ │   │  46g protein at 13:00     │   │ FASTEST WAYS TO EARN XP   │
│ │ ✦ SURPRISE            │ │   │  +10 Medal · +50 Silver   │   │ 🌿 8g fiber → +10 XP      │
│ │ Lunch medal! [Unwrap] │ │   │  +10 Nutri-Score A (300+) │   │ 👟 2.1k steps → +10 XP    │
│ └───────────────────────┘ │   │  [ 1,420 / 3,000 → ??? ]  │   │ 🫧 3d alc-free → +100 XP  │
└───────────────────────────┘   │     [ Collect Medal ]     │   ├───────────────────────────┤
                                └───────────────────────────┘   │ Q1 '27 · 14/20  [Vault ▾] │
                                                                │ [★×12] [⚓×3] [✦ RARE]    │
                                                                │ [🌿×2] [📷×5] [  ???  ]   │
                                                                └───────────────────────────┘
```

#### 1. Whole-Meal Surprise Drop Engine (~20% Pity Curve + Day-1 Hook + Anti-Farm Guard)
- **Guaranteed Day-1 Starter Medal (*First Plate*):** A user's very first saved eaten entry (even a single manually entered item) guarantees an immediate *First Plate* surprise reveal (`+10 XP` + `+20 XP` first discovery) so every user experiences the tactile loop on Day 1 rather than waiting up to 7 meals.
- **Whole-meal eligibility gate (subsequent meals):** A meal slot (`date + hour`, or `aiMealGroupId`) becomes eligible to roll once it reaches **≥ 200 kcal**, **≥ 2 distinct food items**, or is logged via **AI Food Photo**.
- **Anti-farm rule:** Each meal slot is rolled **at most once** (persisted by `date:hour` / meal slot key). Editing, deleting, or re-logging items in the same hour never re-rolls. Capped at **max 2 surprise medals per calendar day**.
- **Pity curve (~20.0% effective rate, zero long droughts):** Instead of pure `20%` RNG (which produces 29–41 meal droughts over 2 years), use a pseudo-random ramp by meals since last win:
  - `1st meal after win: 0%` → `2nd: 8%` → `3rd: 16%` → `4th: 25%` → `5th: 40%` → `6th: 65%` → `7th: 100%`.
  - Guarantees no back-to-back fatigue and caps the worst-case dry spell at **7 whole meals (~2.3 days)**.

#### 2. 20-Medal Contextual Catalog (4 Themed Sets, Adherence-Neutral)
- **Every whole meal is equally eligible for the 20% roll** (including indulgent Nutri-Score D/E meals) so logging honesty is never penalized. Once a roll hits, the engine selects the best-matching contextual medal (with **3× weight for undiscovered medals** in the current season):
  1. **Macro Mastery — *Scalloped Crest* (5):** *Protein Anchor* (≥ 35g P), *Fiber Rich* (≥ 10g fiber), *Green Plate* (Nutri-Score A/B), *Steady Fuel* (Glycemic Load ≤ 10 & ≥ 200 kcal), *Balanced Trio* (P/F/C each 15–55% of kcal).
  2. **Kitchen Craft — *Hexagon / Enamel Pin* (5):** *Photo Chef* (AI photo **or** ≥ 3 items logged together), *Home Cook* (custom Recipe **or** ≥ 4 raw ingredients), *Color Palette* (≥ 4 distinct items), *Signature Dish* (repeat habitual meal combo), *Seasonal Special* (rotates quarterly: e.g. *Winter Warmth*, *Spring Greens*, *Summer Harvest*, *Autumn Spice*).
  3. **Time & Place — *Classic Coin / Wax Seal* (5):** *Early Bird* (before `08:30`), *Midday Reset* (`11:30–14:30`), *Day Closer* (3rd+ whole meal after `18:00`), *Explorer* (tagged venue/location **or** a food not logged in the past 30 days), *Weekend Table* (Sat/Sun ≥ 500 kcal).
  4. **Wildcards & Rare Finds — *Starburst / Prismatic* (5):** *Golden Fork* (common wildcard fallback), *Chef's Kiss* (common wildcard ≥ 600 kcal), plus **3 Rare Medals** triggered on a **6% rare roll** on any winning meal (*Golden Whisk*, *Midnight Legend*, *Four-Leaf Plate*).
- **Alternate triggers guarantee 100% reachability:** Users who do not enable optional features (Location tagging, Recipes, Baker's Mode) can still complete `20/20` every quarter.

#### 3. Quarterly Seasons, Material Tier Upgrades & Permanent Vault
- **90-day Quarterly Seasons (`YYYY-Q1` … `YYYY-Q4`):** Each calendar quarter starts a fresh 20-medal Season Album with its own quarterly mint patina (*Q1 Frost*, *Q2 Verdant*, *Q3 Solar*, *Q4 Ember*) and `'YY` stamp.
- **Permanent Vault (never wiped):** Closed quarters archive permanently in the account Vault with their completion badge (`18/20 Gold Seal`, `20/20 ★ Perfect Sweep`).
- **Duplicate Material Upgrades (per season):** Re-winning an owned medal levels up its physical finish: `1×` **Bronze** → `3×` **Silver** → `7×` **Gold** → `12×` **Prismatic Foil**.
- **Lifetime Prestige Stars:** Lifetime counts across all quarters persist forever and award a **Prestige Star (`★1`, `★2`, `★3`…)** every `+25` lifetime wins of that medal.

#### 4. Visible Endless Collector XP & 5-Pillar Habit Bonuses
Collector XP is **always visible** (on every Reveal Card and in the Trophy Case header) and **never resets**:
- **Medals & Season:** `+10 XP` common medal, `+30 XP` rare medal, `+20 XP` new seasonal discovery, `+50 XP` seasonal tier-up, `+80 XP` lifetime `25×` prestige star, `+100 XP` Season Gold Seal (`18/20`), `+150 XP` Perfect Sweep (`20/20`).
- **Clean Eating Bonus (pure upside on winning meals):** When a medal-winning meal is **≥ 300 kcal** and scores **Nutri-Score A (`+10 XP`)** or **Nutri-Score B (`+5 XP`)**, stack the quality bonus directly on the Reveal Card.
- **High-Fiber Day Bonus (max 1×/day):** Crossing the daily fiber target (`max(25g, fiberGoalGrams)` or EFSA `25 g/day` default) awards **`+10 XP`** once per calendar day (idempotent per `date`).
- **Tiered High-Activity / Step Count Bonus (max 1×/day, delta-upgrading):** When HealthKit / Health Connect activity data is available, crossing higher daily thresholds awards the XP delta:
  - **Active Day (`+10 XP`):** `≥ 8,000 steps` or `≥ 400 active kcal`
  - **High-Activity Day (`+20 XP` total / `+10 XP` delta):** `≥ 12,000 steps` or `≥ 650 active kcal`
  - **Epic Day (`+35 XP` total / `+15 XP` delta):** `≥ 18,000 steps` or `≥ 1,000 active kcal`
- **Alcohol-Free Streak Milestones (opt-in, only when alcohol tracking `0118` is enabled):** Escalating XP at `3d (+15)`, `7d (+30)`, `14d (+50)`, `30d (+100)` (each max once per quarter to prevent reset farming), `60d (+150)`, `90d (+200)`, `180d (+350)`, `365d (+600)`, every `+90d` past 365d (`+250`), plus `+50 XP` awarded **strictly once per streak run** the first day the current streak exceeds the user's previous longest streak (min ≥ 7d; never paid repeatedly on subsequent days of the same record run).

#### 5. 15 Hidden Named Leagues (3 Full Years — 1 New Named Level/Quarter) + Endless Prestige
Calibrated via 1,300-day Monte Carlo (`~3,550 XP/quarter` for a balanced steady logger) so a consistent logger earns **a brand-new named league every single quarter for 3 full years**, with fog-of-war mystery (only the current league and a locked `???` next crest are shown until reached):
1. **Taster** (`0`) · 2. **Home Regular** (`500`) · 3. **Line Cook** (`1,500`) · 4. **Sous Chef** (`3,000`, Q1) · 5. **Chef de Partie** (`6,500`, Q2) · 6. **Head Chef** (`10,000`, Q3) · 7. **Executive Chef** (`13,500`, Year 1) · 8. **Maître** (`17,000`, Q5) · 9. **Artisan** (`20,500`, Q6) · 10. **Atelier** (`24,000`, Q7) · 11. **Sommelier** (`27,500`, Year 2) · 12. **Culinary Master** (`31,000`, Q9) · 13. **Grandmaster** (`34,500`, Q10) · 14. **Alchemist** (`38,250`, Q11) · 15. **Celestial** (`42,000`, Year 3) · 16+. **Ascendant I, II, III…** (`+3,800 XP` each, endless forever).
- **Existing Veterans (e.g. 1,300+ days):** Do not backfill historical meals into the active Quarter Album (preserving the Day-1 discovery rush). Instead, award a permanent **Legacy Founder Seal** in the Vault recognizing historical logged days.

#### 6. Tactile Non-Blocking UX, "Next Bonus" Coach, Friend Meal Share & Fibonacci Comeback Nudges
- **Non-blocking Save Toast:** Winning a meal medal plays a subtle haptic and slides in a shimmering toast (*"✨ Surprise · Lunch medal! [Unwrap]"*); ignoring it silently saves the medal and XP so fast logging is never interrupted.
- **Reveal Card & 1-Tap Meal Share:** Tapping *Unwrap* (or the tiny medal pin on the Timeline meal header) opens a spring-animated physical SVG medallion with metallic gradient sheen, XP pill breakdown, material tier progress bar, live progress toward the next hidden league, and a secondary **Share this meal** button reusing Diana's existing friend-share flow (`0220`/`0223`) so a friend who ate the same meal can import and log it in seconds (sharing only the selected meal; medals, XP, and health stats stay private).
- **Trophy Case & Live "Fastest Ways to Earn XP" Coach:** Accessible from Dashboard / Weekly Review / Timeline medal pin. Shows the current League Crest, Lifetime XP, live actionable boosts computed from today's state (remaining fiber grams, remaining steps/active kcal to next tier, days to next alcohol-free milestone, undiscovered season silhouettes), the 20-slot Season Grid with `???` silhouettes, and the Quarter Vault switcher.
- **Fibonacci Inactivity Comeback Nudges (`1d, 3d, 5d, 8d, 13d`) & Weekly Review Tie-In:**
  - Extends `planLocalReminders` (`0109`) with an `inactivity-comeback` reminder kind (independent toggle in **Reminders & Notifications**, default on when reminders are enabled, respecting Quiet Hours and Fasting days).
  - On every food log (or app foreground), schedules all 5 escalating local triggers at **`+26h (1d)`, `+3d`, `+5d`, `+8d`, and `+13d`** after `lastFoodLogAt` (each shifted to the first non-quiet minute if landing in Quiet Hours) with zero-guilt, curiosity-driven copy (e.g., *1d:* *"✨ Your next meal is primed for a surprise medal — log a quick meal or mark Fasting"*; *5d:* *"320 XP to your next hidden league — snap a meal photo to jump back in"*), tapping directly into `/food-log`.
  - Logging any food entry (or marking Fasting) immediately cancels and resets all pending comeback triggers; after `13d`, nudges auto-pause until the user returns so churned users are never spammed.
  - Weekly Review (`0123`) adds a compact *"Medals & XP this week"* summary strip and may reference unseen seasonal medals/league milestones in its Monday notification.
- **Settings Opt-Out:** Provide a **Settings toggle** (*"Meal Medals & Celebrations"*, default on) for minimalist users.

#### 7. Account Sync & Compatibility
- All medal rolls, XP calculations, and daily bonuses run **100% offline-first locally** with zero latency.
- Persist medal & XP records via a new additive, capability-gated `SyncEntityType` (`meal_medal` with `syncCaps: "meal_medal"`) so the collection syncs across devices and survives reinstalls.
- **Backwards & forward compatibility:** Older mobile clients never receive `meal_medal` records (gated by `syncCaps`), and `POST /api/sync/push` scopes validation strictly to `meal_medal`. Bump `DIANA_API_VERSION` in `@diana/contracts` (`0224`) and guard `meal_medal` sync with `requiredApiVersion` so a newer mobile build against an older un-updated API continues syncing food logs cleanly and defers medal sync with no raw errors.

#### Worked Example

- Steady logger saves a `685 kcal` Lunch at `13:00` with `46g protein`, `11g fiber`, Nutri-Score `A`, pushing today's total fiber from `18g` → `29g` (crossing the `25g` target).
- Meal is the 4th whole meal since last win (`25%` pity probability) and rolls a **win** (not rare). Contextual match selects **Protein Anchor** (3rd time this quarter → upgrades **Bronze → Silver**).
- Collector XP awarded on the Reveal Card:
  - `+10 XP` (Meal Medal) + `+50 XP` (Silver Tier-Up) + `+10 XP` (Nutri-Score A on 300+ kcal meal) + `+10 XP` (High-Fiber Day, once/day) = **`+80 XP`**.
- Later that evening, Health Connect syncs `12,400 steps` (up from `8,600` at noon, which already awarded `+10 XP` Active Day): the day upgrades to **High-Activity Day** and credits the **`+10 XP` delta** (`+20 XP` total for the day).
- Lifetime XP ticks from `13,440` → `13,530 XP`, crossing **`13,500 XP`** and triggering the hidden **Executive Chef** league promotion!

### What it costs

- **Additive sync entity & API version bump (`packages/contracts`, `apps/api`, `apps/mobile`):** Adds `meal_medal` to `SyncEntityTypeSchema` / `SYNC_ENTITY_CAPS`, bumps `DIANA_API_VERSION`, and adds backwards-compat + forward-safe fallback tests. No new database tables are required if stored through the existing record-level sync store (`0201`).
- **Custom vector graphics (zero native dependencies):** All medallion shapes, metallic gradients, and league crests are built with existing `react-native-svg` + `expo-haptics` primitives—no native rebuild, no heavy raster asset bundles, and full compatibility with Diana's 6 color themes (`0133`).
- **Privacy & account deletion:** `meal_medal` records live under the user's `ownerId` and are automatically purged on `0204` account deletion.

## Requirements

1. **Guaranteed Day-1 Starter Medal & Whole-Meal Pity Curve**
   - Saving a user's first-ever eaten food entry (even a single manually entered item) guarantees the *First Plate* starter medal (`+10 XP` + `+20 XP` discovery) once per account.
   - Subsequent rolls trigger only when a meal slot (`date:hour` or `aiMealGroupId`) reaches `>= 200 kcal`, `>= 2` distinct items, or is logged via AI Food Photo.
   - Each meal slot rolls at most once (persisted anti-farm key); editing, deleting, or re-logging in that slot never re-rolls. Daily surprise drops are capped at `2` per calendar date.
   - Pity curve probabilities by eligible meals since last win: `[0%, 8%, 16%, 25%, 40%, 65%, 100%]` (hard-capping dry spells at 7 eligible meals).

2. **20-Medal Contextual Catalog, Quarterly Seasons, Tiers & Vault**
   - All 20 seasonal medals across 4 themed sets (*Macro Mastery*, *Kitchen Craft*, *Time & Place*, *Wildcards & Rare Finds*) are reachable without enabling optional features (alternate everyday triggers for Location, Recipes, and AI Photo).
   - Every winning roll performs a `6%` rare check (*Golden Whisk*, *Midnight Legend*, *Four-Leaf Plate*); non-rare wins weight undiscovered seasonal medals `3x` higher than owned ones and fall back to adherence-neutral Wildcards.
   - Seasons partition by calendar quarter (`YYYY-Q1`…`YYYY-Q4`) with distinct seasonal mint patinas and rotating seasonal specials; closed quarters archive permanently in the Vault (`18/20` Gold Seal, `20/20` Perfect Sweep).
   - Per-season duplicate counts upgrade material tiers (`1x` Bronze, `3x` Silver, `7x` Gold, `12x` Prismatic Foil); lifetime counts persist across quarters and award a Prestige Star (`★`) every `+25` wins.
   - Existing veterans receive a permanent **Legacy Founder Seal** in the Vault based on historical logged days without backfilling the active quarter album.

3. **Visible Endless Collector XP, 5-Pillar Bonuses & 15 Hidden Named Leagues**
   - Collector XP is always visible and never resets: `+10` common medal, `+30` rare medal, `+20` new seasonal discovery, `+50` seasonal tier-up, `+80` lifetime `25x` prestige star, `+100` Gold Seal (`18/20`), `+150` Perfect Sweep (`20/20`).
   - Clean Eating bonus on winning `>= 300 kcal` meals: `+10 XP` (Nutri-Score A) or `+5 XP` (Nutri-Score B).
   - High-Fiber Day bonus: `+10 XP` once per calendar date when daily fiber reaches `max(25g, fiberGoalGrams)` (idempotent per date).
   - Tiered Daily Activity bonus: delta-upgrading per date when HealthKit/Health Connect data reaches Active (`8,000` steps or `400` active kcal → `+10 XP`), High-Activity (`12,000` steps or `650` active kcal → `+20 XP` total), or Epic (`18,000` steps or `1,000` active kcal → `+35 XP` total).
   - Alcohol-Free Streak milestones (only when `showAlcohol` is enabled): `3d (+15)`, `7d (+30)`, `14d (+50)`, `30d (+100)` each max once per quarter; `60d (+150)`, `90d (+200)`, `180d (+350)`, `365d (+600)`, every `+90d` past `365d` (`+250`) once per streak run; plus `+50 XP` Personal Best strictly once per streak run when exceeding previous longest streak (`>= 7d`).
   - 15 named leagues (`Taster` at `0` through `Celestial` at `42,000`) plus endless `Ascendant I, II, III…` every `+3,800 XP`; fog-of-war UI reveals only the current league and a locked `???` next crest.

4. **Tactile UX, 1-Tap Meal Share, Fibonacci Comeback Nudges & Settings**
   - Non-blocking Timeline save toast with haptic and `[Unwrap]` CTA; dismissing/ignoring still persists the medal and XP.
   - Reveal Card displays physical SVG medallion, XP breakdown, tier progress, next hidden league bar, and a secondary **Share this meal** button reusing `0220`/`0223` (meal items only; medals/XP/health stay private).
   - Trophy Case shows current League Crest, Lifetime XP, live *"Fastest Ways to Earn XP"* coach items, 20-slot Season Grid with `???` silhouettes, and Quarter Vault + Legacy Founder Seal switcher.
   - `planLocalReminders` adds `inactivity-comeback` Fibonacci triggers at `+26h`, `+3d`, `+5d`, `+8d`, `+13d` after `lastFoodLogAt` (shifted past Quiet Hours, suppressed on Fasting days, reset on any eaten log, auto-paused after `13d`), with an independent toggle in Reminders Settings.
   - Weekly Review (`0123`) displays a *"Medals & XP this week"* strip and can mention unseen seasonal medals/league milestones in its Monday notification.
   - Settings provides a *"Meal Medals & Celebrations"* opt-out toggle (default on).

5. **Offline-First Persistence, Backwards-Compatible Sync & Forward-Safe API Version Check**
   - All medal rolls, XP calculations, and bonuses run 100% locally offline.
   - `meal_medal` is added to `SyncEntityTypeSchema` with `SYNC_ENTITY_CAPS.meal_medal = "meal_medal"`; `POST /api/sync/push` scopes validation strictly to `meal_medal` upserts so legacy clients remain unaffected.
   - `DIANA_API_VERSION` is bumped to `4` (`MEAL_MEDALS_REQUIRED_API_VERSION = 4`); mobile guards `meal_medal` sync with `requiredApiVersion` so newer builds against older un-updated APIs continue syncing food logs cleanly and defer medal sync with no raw errors.

## Implementation plan

- [x] **Slice 1 — Contracts: Meal Medal Catalog, Drop Engine, Collector XP, Leagues, Reminders & Sync Schemas**
  - `Files`: `packages/contracts/src/mealMedals.ts`, `packages/contracts/src/mealMedals.test.ts`, `packages/contracts/src/apiVersion.ts`, `packages/contracts/src/apiVersion.test.ts`, `packages/contracts/src/sync.ts`, `packages/contracts/src/sync.test.ts`, `packages/contracts/src/reminders.ts`, `packages/contracts/src/reminders.test.ts`, `packages/contracts/src/index.ts`.
  - `Interfaces`: `MEAL_MEDAL_CATALOG`, `MEDAL_LEAGUES`, `MEDAL_PITY_CURVE`, `MealMedalStateSchema`, `MealMedalAwardSchema`, `MealMedalSyncPayloadSchema`, `evaluateMealMedalRoll`, `evaluateDailyFiberXp`, `evaluateDailyActivityXp`, `evaluateAlcoholStreakXp`, `computeLegacyFounderSeal`, `computeNextBonusCoachItems`, `computeWeeklyMedalSummary`, `DIANA_API_VERSION = 4`, `MEAL_MEDALS_REQUIRED_API_VERSION = 4`, `SyncEntityTypeSchema` (`"meal_medal"`), `SYNC_ENTITY_CAPS.meal_medal`, `ReminderKindSchema` (`"inactivity-comeback"`), `planLocalReminders` Fibonacci scheduling.

- [x] **Slice 2 — API: Additive `meal_medal` Sync Validation & Backwards-Compat Tests**
  - `Files`: `apps/api/src/app/api/sync/push/route.ts`, `apps/api/src/app/api/sync/push/route.test.ts`, `apps/api/src/app/api/sync/pull/route.test.ts`.
  - `Interfaces`: Scoped `validateMealMedalUpserts` in `POST /api/sync/push`, `syncCaps` filtering for `meal_medal` in `GET /api/sync/pull`, and `X-Diana-Api-Version: 4` response verification.

- [x] **Slice 3 — Mobile Store, Offline Medal Engine & Forward-Safe Sync**
  - `Files`: `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/mealMedalsUiStore.ts`, `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/sync/syncEngine.ts`, `apps/mobile/src/lib/sync/sync.test.ts`, `apps/mobile/src/store/foodLogEngine.test.ts`.
  - `Interfaces`: `showMealMedals` preference & `mealMedals` state in `FoodLogState`, automatic roll & XP evaluation on eaten food saves and activity syncs, `mealMedalsUiStore` for non-blocking toast / reveal / trophy-case UI state, `meal_medal` diff/pull merge, and forward-safe `MEAL_MEDALS_REQUIRED_API_VERSION` deferral in `SyncEngine`.

- [x] **Slice 4 — Mobile Reminders, Weekly Review Tie-In & Settings**
  - `Files`: `apps/mobile/src/lib/reminderReconciler.ts`, `apps/mobile/src/lib/reminderReconcilerCore.ts`, `apps/mobile/src/features/settings/RemindersSettingsCard.tsx`, `apps/mobile/src/features/settings/PreferencesSettingsCard.tsx`, `apps/mobile/src/features/settings/settingsSearchIndex.ts`, `apps/mobile/src/features/dashboard/WeeklyReviewSheet.tsx`.
  - `Interfaces`: Wire `inactivityComeback` toggle and `lastFoodLogAt` / medal context into `reminderReconciler`, add *"Meal Medals & Celebrations"* toggle in `PreferencesSettingsCard` + search index, and render the *"Medals & XP this week"* strip in `WeeklyReviewSheet`.

- [x] **Slice 5 — Mobile UI: SVG Medallions, Save Toast, Tactile Reveal Card, 1-Tap Meal Share, Trophy Case & Coach**
  - `Files`: `apps/mobile/src/features/medals/MedalArtwork.tsx`, `apps/mobile/src/features/medals/MedalRevealSheet.tsx`, `apps/mobile/src/features/medals/MedalToastBanner.tsx`, `apps/mobile/src/features/medals/TrophyCaseSheet.tsx`, `apps/mobile/src/features/medals/medalDisplayHelpers.ts`, `apps/mobile/src/features/medals/medalDisplayHelpers.test.ts`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/features/dashboard/DashboardScreen.tsx`.
  - `Interfaces`: `MedalArtwork` (vector shapes, finishes, seasonal patinas, league crests), `MedalToastBanner`, `MedalRevealSheet` (with 1-tap `Share this meal` reusing `ShareMealSheet`/`shareMealBundle`), `TrophyCaseSheet` (League header, Lifetime XP, Coach card, 20-slot Season Grid, Quarter Vault & Founder Seal), plus Timeline meal pin and Dashboard entry point.

## Shipped

- Implemented the **Meal Medals & Collector XP** domain engine in `@diana/contracts` (`packages/contracts/src/mealMedals.ts`, `streak.ts`, `reminders.ts`, `sync.ts`, `apiVersion.ts`), including the guaranteed Day-1 *First Plate* starter medal, 20-medal contextual catalog with alternate everyday triggers, 7-step pity curve (`0% → 100%`) with anti-farm slot keys and 2/day cap, 6% rare rolls, quarterly seasons/patinas/tiers & lifetime `25×` prestige stars, Legacy Founder Seal, 5-pillar Collector XP (medals, Nutri-Score A/B on 300+ kcal wins, High-Fiber Day, delta-upgrading Steps/Activity, opt-in Alcohol-Free Streak milestones anchored to `currentStreakStart`), 15 hidden named leagues (`Taster` → `Celestial`) + endless `Ascendant I, II, III…`, live Coach & Weekly Medal summaries, deterministic CRDT `mergeMealMedalStates`, defensive state parsing, Fibonacci (`1d/3d/5d/8d/13d`) `inactivity-comeback` reminders, `meal_medal` sync capability, and `DIANA_API_VERSION = 4`.
- Added strictly scoped `meal_medal` upsert validation, server-side CRDT `meal_medal` merge, `showMealMedals` legacy preference preservation, and `syncCaps=meal_medal` pull gating in `apps/api` (`apps/api/src/app/api/sync/push/route.ts`, `apps/api/src/lib/syncDb.ts`).
- Wired offline-first medal & habit XP evaluation, veteran Founder Seal & pre-activation activity gating, `didHydrateCleanly()` storage guards, post-delete reset, and forward-safe API v3 deferral in `apps/mobile` (`apps/mobile/src/store/`, `apps/mobile/src/lib/sync/`).
- Built the custom SVG **MedalArtwork**, non-blocking **MedalToastBanner** (with promotion-only toast support), spring-animated **MedalRevealSheet** with 1-tap **Share this meal** (`0220`/`0223`), **TrophyCaseSheet** with live *"Fastest Ways to Earn XP"* Coach & Vault switcher, Timeline medal pins, Dashboard Trophy Case pill, Weekly Review *"Medals & XP this week"* strip, Fibonacci Comeback Nudges toggle, and **Meal Medals & Celebrations** Settings opt-out.
