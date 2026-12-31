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
Related specs: [0106-mobile-health-steps-activity-calibration.md](./0106-mobile-health-steps-activity-calibration.md), [0109-mobile-smart-local-reminders.md](./0109-mobile-smart-local-reminders.md), [0128-mobile-meal-health-profiles-and-allergens.md](./0128-mobile-meal-health-profiles-and-allergens.md), [0156-mobile-honest-sync-states-and-clean-sync-settings.md](./0156-mobile-honest-sync-states-and-clean-sync-settings.md)

## Brief

### Why

- **First-time users land directly on an unconfigured Dashboard with generic default targets.** Until they hunt down `Goal Plan`, daily calorie and macro rings show arbitrary defaults (`2000 kcal`) while weight trend, Dynamic TDEE, and compliance charts sit empty with no guidance on where to start.
- **Returning users on a new device have no upfront sign-in path.** Google and Apple Sign-In live inside `More → Cloud Sync & Account`, so returning users risk logging locally under a fresh anonymous ID before restoring their synced history, while brand-new users never learn that Diana works fully local-first and offline without an account.
- **High-value setup options and core logging workflows are scattered across Settings subscreens.** Apple Health / Health Connect sync, smart reminders, dietary health profiles & allergens, and fast logging entry points (AI photo capture, barcode scan, hourly timeline) go undiscovered on day one.

### What

Add a fast, skippable, 5-step **Guided Onboarding** flow in `apps/mobile` that launches automatically once for genuinely new users, never interrupts existing users, and can be re-opened anytime from **More → Guided Setup**.

```text
STEP 1: WELCOME & SIGN-IN         STEP 2: GOAL & TARGETS (LIVE)     STEP 3: HEALTH & ALLERGENS
┌───────────────────────────┐     ┌───────────────────────────┐     ┌───────────────────────────┐
│ ○ ● ○ ○ ○          [Skip] │     │ ‹ Back   ● ● ○ ○ ○ [Skip] │     │ ‹ Back   ● ● ● ○ ○ [Skip] │
│                           │     │                           │     │                           │
│   Welcome to Diana        │     │   Set your daily target   │     │   Health & Allergens      │
│   Local-first calorie &   │     │   [Lose] [Maintain][Gain] │     │   Optional meal ratings   │
│   macro tracking.         │     │                           │     │   & allergen alerts.      │
│                           │     │   Current: [ 82.0 ] kg    │     │                           │
│   • Offline food DB       │     │   Target:  [ 76.0 ] kg    │     │   [ ] Hashimoto's         │
│   • AI photo & barcode    │     │   Pace: +8w  +12w  +16w   │     │   [ ] Insulin Resistance  │
│   • Adaptive TDEE         │     │   Activity: [Moderate ▾]  │     │   [ ] IBS  [ ] Celiac ... │
│                           │     │   Style: [High Protein ▾] │     │                           │
│  [    Get Started     ]   │     │ ┌───────────────────────┐ │     │   Allergens:              │
│                           │     │ │ 2,120 kcal · -0.5kg/w │ │     │   (Gluten) (Dairy) ...    │
│  Already use Diana?       │     │ │ P 174g · F 59g · C223g│ │     │                           │
│  [Continue with Apple/G]  │     │ └───────────────────────┘ │     │  [      Continue      ]   │
└───────────────────────────┘     │  [   Save & Continue  ]   │     └───────────────────────────┘
                                  └───────────────────────────┘

STEP 4: CONNECT & REMINDERS       STEP 5: READY TO LOG
┌───────────────────────────┐     ┌───────────────────────────┐
│ ‹ Back   ● ● ● ● ○ [Skip] │     │ ‹ Back   ● ● ● ● ●        │
│                           │     │                           │
│   Stay in sync (optional) │     │   You're all set!         │
│                           │     │                           │
│ ┌───────────────────────┐ │     │ ┌───────────────────────┐ │
│ │ Apple Health /        │ │     │ │ Daily Target          │ │
│ │ Health Connect        │ │     │ │ 2,120 kcal · 174g P   │ │
│ │ Auto-import weight &  │ │     │ └───────────────────────┘ │
│ │ steps     [ Connect ] │ │     │                           │
│ └───────────────────────┘ │     │   3 fast ways to log:     │
│ ┌───────────────────────┐ │     │   • Snap a meal (AI)      │
│ │ Smart Reminders       │ │     │   • Scan barcode / search │
│ │ Gentle meal & evening │ │     │   • Tap + on the timeline │
│ │ nudges     [ Enable ] │ │     │                           │
│ └───────────────────────┘ │     │  [  Log My First Meal ]   │
│                           │     │  [   Go to Dashboard  ]   │
│  [      Continue      ]   │     └───────────────────────────┘
└───────────────────────────┘
```

1. **Five-step guided flow (completable in under 90 seconds, Back & Skip on every optional step):**
   - **Step 1 — Welcome & Returning-User Fast Path:** Introduces Diana's local-first, offline-capable tracking and gives returning users an immediate **Sign in to restore** section powered by the existing `AuthSignInButtons` (Google / Apple). If signing in pulls existing cloud data (entries or a goal plan), onboarding completes automatically with a restored confirmation and routes straight to the Dashboard; if the signed-in account is brand new, onboarding continues to Step 2.
   - **Step 2 — Goal & Starting Targets:** Lets users pick a goal direction (**Lose**, **Maintain**, **Gain**), enter current weight (and target weight + timeframe preset when losing/gaining), choose an activity level (`ACTIVITY_LEVEL_META`), and select a macro style (`GOAL_PRIORITY_META`). Displays a live target preview computed via `computeGoalPlan(...)` (kcal, P/F/C, fiber, weekly pace, safety-clamped to `1200–5000 kcal`). Continuing applies the goal plan (`foodLogActions.applyGoalPlan`) and logs today's starting weight (`foodLogActions.logManualWeight`).
   - **Step 3 — Health Profiles & Allergens (Optional):** Offers quick opt-in toggles for Diana's 5 health profiles (`HEALTH_PROFILE_IDS`) and 10 allergen chips (`ALLERGEN_IDS`), accompanied by the standard `HEALTH_GUIDANCE_DISCLAIMER`. All remain off by default; any selection saves via `foodLogActions.setHealthPreferences`.
   - **Step 4 — Health Sync & Smart Reminders (Optional, platform-aware):** On iOS/Android, offers two one-tap opt-in cards: connecting **Apple Health / Health Connect** (`requestAndSyncHealthConnect`) for weight & steps, and enabling **Smart Reminders** (`requestNotificationPermission` + `remindersStoreActions`). Both show inline granted/skipped state and never block progression. On web, this step is skipped automatically so web users go cleanly from Step 3 to Step 5.
   - **Step 5 — Summary & First-Meal Launch:** Summarizes the configured daily target and enabled integrations, highlights Diana's 3 fastest logging methods (AI Photo, Barcode/Search, Hourly Timeline), and ends with **Log My First Meal** (marks onboarding complete, navigates to Food Log, and opens `AddFoodSheet` for the current hour) or **Go to Dashboard** (marks onboarding complete and opens Dashboard).

2. **Strict new-user eligibility & clean startup coordination:**
   - Local completion state is persisted in AsyncStorage (`diana.onboardingCompleted.v1`).
   - Auto-launch runs only after startup hydration finishes, and **only** when the completion flag is unset **and** the local store has zero food entries, zero weight entries, no `goalPlan`, and no signed-in user.
   - Existing users upgrading to this build are silently stamped as already onboarded (`outcome: "existing-user"`) and never shown onboarding unasked.
   - Startup `WhatsNewModal` and the Health Connect missing-permissions `Alert` are suppressed while onboarding is active; completing or skipping first-run onboarding also stamps the current build in `WHATS_NEW_STORAGE_KEY` so brand-new users are not immediately interrupted by a changelog sheet.
   - Incoming deep links (`/friends/invite/...`, `/share/...`) bypass auto-launch so invite and meal-share flows are never hijacked.

3. **Replayable from Settings:**
   - Add a **Guided Setup** entry in `MoreHubScreen` (and `settingsSearchIndex.ts`) so any user can re-run onboarding to recalibrate their goal, health preferences, or integrations; replay mode pre-fills current values and returns cleanly when dismissed or finished.

### What it costs

No material cost. Pure client-side mobile feature in `apps/mobile` reusing existing `@diana/contracts` math and metadata (`computeGoalPlan`, `ACTIVITY_LEVEL_META`, `GOAL_PRIORITY_META`, `HEALTH_PROFILE_META`, `ALLERGEN_META`), `AuthSignInButtons`, `requestAndSyncHealthConnect`, `remindersStoreActions`, and `foodLogActions`. Zero API changes, zero contract or sync schema changes, zero new native dependencies, and 100% backwards-compatible with existing local state and older clients.

## Requirements

_To be written in Stage 2 (`build`) after operator approval of the Brief._

## Implementation plan

_To be written in Stage 2 (`build`) after operator approval of the Brief._

## Shipped

_To be filled in Stage 4 (`built`) once implemented and reviewed._
