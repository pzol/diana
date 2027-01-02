---
id: 0181-mobile-meal-medals
title: Surprise Meal Medals, Quarterly Seasons, Visible Collector XP & Endless Hidden Leagues
status: spec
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

_To be written in Stage 2 (build)._

## Implementation plan

_To be written in Stage 2 (build)._

## Shipped

_To be filled in Stage 4 (built)._
