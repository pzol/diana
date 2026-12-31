---
id: 0171-mobile-guided-onboarding
title: Guided Onboarding Experience for New Users
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, onboarding, goals, auth, health-connect, reminders, health-profiles, ux]
---

# Guided Onboarding Experience for New Users

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0106-mobile-health-steps-activity-calibration.md](./0106-mobile-health-steps-activity-calibration.md), [0109-mobile-smart-local-reminders.md](./0109-mobile-smart-local-reminders.md), [0128-mobile-meal-health-profiles-and-allergens.md](./0128-mobile-meal-health-profiles-and-allergens.md), [0156-mobile-honest-sync-states-and-clean-sync-settings.md](./0156-mobile-honest-sync-states-and-clean-sync-settings.md), [0157-mobile-time-aware-habitual-meal-fast-log.md](./0157-mobile-time-aware-habitual-meal-fast-log.md)

## Brief

### Why

- **First-time users land on an empty, unconfigured Dashboard before experiencing how fast logging is.** Diana's core daily loop is logging meals quickly (via AI Snap or Fast Log) and watching the Dashboard track calories, macros, and trends — yet new users are dropped straight into empty charts with generic `2000 kcal` defaults and no guidance.
- **Returning users on a new device have no upfront sign-in path.** Google and Apple Sign-In live inside `More → Cloud Sync & Account`, so returning users risk logging locally under a fresh anonymous ID before restoring their synced history, while brand-new users never learn that Diana works fully local-first and offline without an account.
- **High-frequency logging tools, low-frequency setup controls, and newly shipped features are equally easy to miss.** AI photo capture, 1-tap Fast Log / barcode search, goal target setup, Apple Health / Health Connect sync, smart reminders, and dietary health profiles are scattered across tabs and Settings — and when existing users upgrade to a new build, the current `WhatsNewModal` only shows a plain bulleted text list with no guided walkthrough or way to jump straight into new features.

### What

Add a fast, skippable, 4-step **Guided Onboarding** flow in `apps/mobile` organized by **frequency of use** for new users — introducing **Log Food (AI Snap & Fast Log)** first, then **See Your Dashboard & Daily Target**, and finishing with optional **Set-Once** integrations — paired with a **Guided "What's New" Release Tour** for existing users upgrading to any new release.

```text
ENTRY ROUTING (AFTER HYDRATION)
  ├── Deep link (/friends/invite, /share) ──▶ Bypass directly to destination
  ├── Brand-new user (no local data/auth) ──▶ Track A: 4-Step Guided Onboarding (stamps WhatsNew)
  └── Existing user on newer build        ──▶ Track B: Guided "What's New" Release Tour
```

```text
STEP 1: WELCOME (ENTRY)           STEP 2: LOG FOOD (3-5x / DAY)     STEP 3: DASHBOARD (1x / DAY)
┌───────────────────────────┐     ┌───────────────────────────┐     ┌───────────────────────────┐
│ ● ○ ○ ○            [Skip] │     │ ‹ Back   ● ● ○ ○   [Skip] │     │ ‹ Back   ● ● ● ○   [Skip] │
│                           │     │                           │     │                           │
│   Welcome to Diana        │     │   Log meals in seconds    │     │   See your Dashboard      │
│   Local-first calorie &   │     │   Highest-frequency habit │     │   Live view of today      │
│   macro tracking.         │     │                           │     │                           │
│                           │     │ ┌───────────────────────┐ │     │ ┌───────────────────────┐ │
│   1. Log food fast        │     │ │ 📷 AI Snap            │ │     │ │ Today: 480 / 2,120    │ │
│   2. See your dashboard   │     │ │ Snap a plate -> instant│ │     │ │ ████░░░░░░░░  1,640   │ │
│   3. Set once & forget    │     │ │ macros   [Snap a Meal]│ │     │ │ P 38g · F 16g · C 44g │ │
│                           │     │ └───────────────────────┘ │     │ └───────────────────────┘ │
│  [    Get Started     ]   │     │ ┌───────────────────────┐ │     │   Personalize your target │
│                           │     │ │ ⚡ Fast Log           │ │     │   [Lose] [Maintain][Gain] │
│  Already use Diana?       │     │ │ 1-tap recents, barcode│ │     │   82 -> 76 kg · Moderate  │
│  [Continue with Apple/G]  │     │ │ & search  [Fast Log]  │ │     │   Style: [High Protein]   │
└───────────────────────────┘     │ └───────────────────────┘ │     │                           │
                                  │  [Continue to Dashboard]  │     │  [   Save & Continue  ]   │
                                  └───────────────────────────┘     └───────────────────────────┘

STEP 4: SET ONCE (OPTIONAL)
┌───────────────────────────┐
│ ‹ Back   ● ● ● ●          │
│                           │
│   Set once & forget       │
│   Optional automations    │
│                           │
│ ┌───────────────────────┐ │
│ │ Apple Health / HC     │ │
│ │ Weight & steps [Sync] │ │
│ └───────────────────────┘ │
│ ┌───────────────────────┐ │
│ │ Smart Reminders       │ │
│ │ Meal nudges  [Enable] │ │
│ └───────────────────────┘ │
│ ┌───────────────────────┐ │
│ │ Health & Allergens    │ │
│ │ 5 profiles · 10 tags  │ │
│ │ (off by default) [▾]  │ │
│ └───────────────────────┘ │
│                           │
│  [   Open Dashboard   ]   │
│  [   Go to Food Log   ]   │
└───────────────────────────┘
```

1. **Four-step frequency-ordered flow (completable in ~60–90 seconds, Back & Skip on every optional step):**
   - **Step 1 — Welcome & Returning-User Fast Path:** Introduces Diana's local-first, offline-capable tracking and previews the 3-tier rhythm (Log Food → See Dashboard → Set Once). Embeds the existing `AuthSignInButtons` (Google / Apple) so returning users can sign in upfront; if `pullSyncIfNewer` restores existing entries or a goal plan, onboarding completes immediately and routes straight to the Dashboard.
   - **Step 2 — Log Food (3–5×/day): AI Snap & Fast Log:** Puts Diana's highest-frequency action first with two clear, actionable cards:
     - **AI Snap:** Explains taking a meal photo for instant macro estimation (calling out starter free AI credits) with a **Snap a Meal** button that launches `AddFoodSheet` directly into AI photo capture.
     - **Fast Log:** Explains 1-tap habitual/recent meals, barcode scanning, and offline Polish & EU food search on the hourly timeline, with a **Fast Log a Meal** button that opens `AddFoodSheet` for the current hour.
     - Logging a meal returns seamlessly to Step 2 with a live logged confirmation pill (e.g., `✓ Logged 480 kcal`), ready to advance to Step 3 — or users can tap **Continue without logging** to preview Step 3 right away.
   - **Step 3 — See Your Dashboard & Daily Target (1×/day):** Shows a compact live **Today's Dashboard** card reflecting any meal just logged in Step 2 (or a clear zero-state ready for today's first meal) right above quick **Goal & Target** calibration: goal direction (**Lose**, **Maintain**, **Gain**), current & target weight, timeframe preset, activity level (`ACTIVITY_LEVEL_META`), and macro style (`GOAL_PRIORITY_META`). Adjusting any option updates the Dashboard card's calorie & P/F/C/Fiber bars live via `computeGoalPlan(...)` (safety-clamped to `1200–5000 kcal`). Continuing applies the goal plan (`foodLogActions.applyGoalPlan`) and logs today's starting weight (`foodLogActions.logManualWeight`).
   - **Step 4 — Set Once & Forget (Optional):** Consolidates all low-frequency, optional setup onto one clean screen:
     - **Apple Health / Health Connect** (`requestAndSyncHealthConnect`, iOS/Android only) for automatic weight & step calibration.
     - **Smart Reminders** (`requestNotificationPermission` + `remindersStoreActions`, iOS/Android only) for gentle, adherence-neutral meal and evening close-out nudges.
     - **Health Profiles & Allergens** (expandable section, all off by default, displaying `HEALTH_GUIDANCE_DISCLAIMER` when opened) for the 5 health profiles (`HEALTH_PROFILE_IDS`) and 10 allergens (`ALLERGEN_IDS`), saving via `foodLogActions.setHealthPreferences`.
     - Finishes with **Open Dashboard** (marks onboarding complete and lands on `/(tabs)`) or **Go to Food Log** (lands on `/(tabs)/food-log`).

2. **Strict new-user eligibility & clean startup coordination:**
   - Local completion state is persisted in AsyncStorage (`diana.onboardingCompleted.v1`).
   - Auto-launch runs only after startup hydration finishes, and **only** when the completion flag is unset **and** the local store has zero food entries, zero weight entries, no `goalPlan`, and no signed-in user.
   - Existing users upgrading to this build are silently stamped as already onboarded (`outcome: "existing-user"`) and never shown onboarding unasked.
   - Startup `WhatsNewModal` and the Health Connect missing-permissions `Alert` are suppressed while onboarding is active; completing or skipping first-run onboarding also stamps the current build in `WHATS_NEW_STORAGE_KEY` so brand-new users are not immediately interrupted by a changelog sheet.
   - Incoming deep links (`/friends/invite/...`, `/share/...`) bypass auto-launch so invite and meal-share flows are never hijacked.

3. **Guided "What's New" Release Tour for upgrading users (every new release):**
   - Replaces the plain bulleted text list in `WhatsNewModal` with a step-by-step **Guided What's New Tour** shown once whenever an existing user opens a newer build (`currentBuild > lastSeenBuild`).
   - Each tour slide displays a feature icon/badge, concise headline, plain-language explanation, progress dots, **Back / Next** (or **Done**) controls, and an optional **"Try it"** button that dismisses the tour and navigates directly to the feature (e.g., Food Log, AI Snap, Dashboard, or a Settings subscreen).
   - Tour slides are defined per build in a lightweight client registry (`releaseTours.ts`); if a build has no custom tour slides defined, it automatically falls back to turning user-facing `CHANGELOG.md` bullets into clean tour slides.
   - **Strict user-facing content rule:** Never include pure technical improvements, internal refactors/tooling, or internal `/diagnostics` changes in the What's New tour. Every slide must cover a user-visible mobile improvement in plain language; if a build has no user-facing mobile changes, do not show a What's New tour for that build.
   - Brand-new users who finish or skip Guided Onboarding have `WHATS_NEW_STORAGE_KEY` stamped with the current build so they never see the What's New tour immediately after onboarding.
   - As a release rule (documented in `AGENTS.md`), every new mobile release authors user-facing guided What's New tour slides alongside its `CHANGELOG.md` entry (excluding pure tech improvements and diagnostics).

4. **Replayable from Settings:**
   - Add **Guided Setup** and **What's New Tour** entries in `MoreHubScreen` (and `settingsSearchIndex.ts`) so any user can re-run onboarding (pre-filled with current goal and health preferences) or replay the latest release tour anytime.

### What it costs

No material cost. Pure client-side mobile feature in `apps/mobile` reusing existing `@diana/contracts` math and metadata (`computeGoalPlan`, `ACTIVITY_LEVEL_META`, `GOAL_PRIORITY_META`, `HEALTH_PROFILE_META`, `ALLERGEN_META`), `AddFoodSheet`, `AuthSignInButtons`, `requestAndSyncHealthConnect`, `remindersStoreActions`, and `foodLogActions`. Zero API changes, zero contract or sync schema changes, zero new native dependencies, and 100% backwards-compatible with existing local state and older clients.

## Requirements

_To be written in Stage 2 (`build`) after operator approval of the Brief._

## Implementation plan

_To be written in Stage 2 (`build`) after operator approval of the Brief._

## Shipped

_To be filled in Stage 4 (`built`) once implemented and reviewed._
