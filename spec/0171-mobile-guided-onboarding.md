---
id: 0171-mobile-guided-onboarding
title: Guided Onboarding Experience for New Users
status: release
build: 74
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

1. **Frequency-ordered 4-step Guided Onboarding (`/onboarding`):**
   - **Step 1 — Welcome & Returning-User Restore:** Explains Diana's local-first, offline-capable design and 3-tier rhythm (Log Food → See Dashboard → Set Once), and embeds `AuthSignInButtons` (Google / Apple). If signing in pulls existing entries or a goal plan, onboarding marks itself complete (`outcome: "restored"`), stamps `WHATS_NEW_STORAGE_KEY`, and navigates directly to `/(tabs)`.
   - **Step 2 — Log Food (AI Snap & Fast Log):** Presents two actionable cards: **AI Snap** (opens `AddFoodSheet` with `initialOpenAiPhoto: true`) and **Fast Log** (opens `AddFoodSheet` with `initialMode: "search"` for recents, barcode scan, and offline search). When a meal is logged during onboarding, Step 2 shows a live confirmation summary of today's logged calories and macros. Users can advance with or without logging.
   - **Step 3 — See Dashboard & Daily Target:** Displays a live compact Today's Macros progress card (reflecting any meal logged in Step 2) above inline Goal & Target controls (Lose / Maintain / Gain, current & target weight, timeframe preset, activity level, macro style) computed live via `computeGoalPlan(...)` (clamped to `1200–5000 kcal`). Saving applies the `GoalPlan` (`foodLogActions.applyGoalPlan`) and logs today's weight (`foodLogActions.logManualWeight`).
   - **Step 4 — Set Once & Forget (Optional):** Consolidates optional Apple Health / Health Connect sync (`requestAndSyncHealthConnect`, native only), Smart Reminders (`requestNotificationPermission` + `remindersStoreActions`, native only), and an expandable Health Profiles & Allergens section (off by default, showing `HEALTH_GUIDANCE_DISCLAIMER`, saving via `foodLogActions.setHealthPreferences`). Finishes with **Open Dashboard** (`/(tabs)`) or **Go to Food Log** (`/(tabs)/food-log`).
   - Every optional step supports **Back** and **Skip**; skipping or finishing persists `diana.onboardingCompleted.v1` and stamps the current build in `WHATS_NEW_STORAGE_KEY` on first-run.
2. **Strict new-user eligibility & startup coordination:**
   - Auto-launch runs only after startup local hydration finishes, and only when `diana.onboardingCompleted.v1` is unset, the user has zero food entries, zero weight entries, no `goalPlan`, no signed-in user, and the launch path is not a deep link (`/friends/invite/...`, `/share/...`, `/add-food`).
   - Existing users upgrading to this build are silently stamped (`outcome: "existing-user"`) and never shown onboarding unasked.
   - While onboarding is pending or active, `WhatsNewModal` and the startup Health Connect missing-permissions `Alert` are suppressed.
3. **Guided "What's New" Release Tour for upgrading users:**
   - Replaces the plain bullet list in `WhatsNewModal` with a step-by-step guided tour (icon/badge, headline, concise plain-language body, progress dots, Back / Next / Done, and optional **Try it** shortcut).
   - Tour slides come from a per-build `RELEASE_TOURS` registry, falling back to user-facing `CHANGELOG.md` bullets when a build has no custom tour entry.
   - Pure technical improvements, internal tooling/refactors, and internal `/diagnostics` entries are strictly excluded; if a build has zero user-facing slides, no tour is shown.
4. **Replayable from Settings:**
   - `MoreHubScreen` exposes **Guided Setup** (launches `/onboarding?replay=1` pre-filled with current goal/health preferences) and **What's New Tour** (opens the latest user-facing release tour on demand), both searchable via `settingsSearchIndex.ts`.

## Implementation plan

- [x] **Slice 1 — Onboarding eligibility/state core & What's New guided tour registry/filtering + unit tests.**
  - Files: `apps/mobile/src/lib/onboardingState.ts`, `apps/mobile/src/lib/onboardingState.test.ts`, `apps/mobile/src/lib/whatsNew.ts`, `apps/mobile/src/lib/whatsNew.test.ts`, `apps/mobile/src/features/whatsNew/releaseTours.ts`, `apps/mobile/src/features/whatsNew/releaseTours.test.ts`
  - Interfaces: `ONBOARDING_STORAGE_KEY`, `OnboardingOutcome`, `OnboardingCompletionRecord`, `parseOnboardingRecord`, `serializeOnboardingRecord`, `isDeepLinkBypassPath`, `evaluateFirstRunGate`, `WhatsNewTourAction`, `WhatsNewTourSlide`, `WhatsNewTourPayload`, `isTechOrDiagnosticsChangelogItem`, `filterUserFacingChangelogItems`, `RELEASE_TOURS`, `resolveReleaseTour`
- [x] **Slice 2 — 4-step frequency-ordered Guided Onboarding flow UI & route + helper tests.**
  - Files: `apps/mobile/src/features/onboarding/onboardingHelpers.ts`, `apps/mobile/src/features/onboarding/onboardingHelpers.test.ts`, `apps/mobile/src/features/onboarding/GuidedOnboardingScreen.tsx`, `apps/mobile/src/app/onboarding.tsx`
  - Interfaces: `OnboardingGoalDirection`, `buildOnboardingGoalDraft`, `computeOnboardingTargetPreview`, `GuidedOnboardingScreen`, `/onboarding` route (`replay=1` param)
- [x] **Slice 3 — Guided "What's New" release tour modal & replay trigger store.**
  - Files: `apps/mobile/src/features/whatsNew/whatsNewStore.ts`, `apps/mobile/src/features/whatsNew/WhatsNewModal.tsx`
  - Interfaces: `openWhatsNewTour`, `useWhatsNewReplayRequest`, `WhatsNewModal({ suppressed?: boolean; onSettled?: () => void })`
- [x] **Slice 4 — Root startup coordination & Settings replay entries + search index tests.**
  - Files: `apps/mobile/src/app/_layout.tsx`, `apps/mobile/src/features/settings/MoreHubScreen.tsx`, `apps/mobile/src/features/settings/settingsSearchIndex.ts`, `apps/mobile/src/features/settings/settingsSearchIndex.test.ts`
  - Interfaces: `/onboarding` stack screen & telemetry route normalization, first-run gate effect + `WhatsNewModal` suppression in `RootLayout`, `MoreHubScreen` Help & Setup rows (`Guided Setup`, `What's New Tour`), `SETTINGS_SEARCH_ITEMS` entries

## Shipped

- Added a frequency-ordered 4-step **Guided Onboarding** flow (`/onboarding`, `GuidedOnboardingScreen`) for genuinely new users: **Welcome & Returning-User Restore** (upfront Google/Apple Sign-In with automatic cloud restore and offline/error retry), **Log Food** (direct **AI Snap** and **Fast Log** launchers with live logged-meal confirmation), **See Dashboard & Daily Target** (live Today's Macros preview + inline goal & weight calibration that preserves custom targets, fiber, schedules, and target dates on replay), and **Set Once & Forget** (optional Apple Health / Health Connect sync, Smart Reminders, and collapsed-by-default Health Profiles & Allergens).
- Replaced the plain bullet list in `WhatsNewModal` with a step-by-step **Guided "What's New" Release Tour** (`releaseTours.ts`, `whatsNewStore.ts`, `WhatsNewModal.tsx`) featuring progress dots, Back/Next/Done navigation, optional **Try it** shortcuts (with iOS modal dismissal handoff), and strict filtering that excludes pure tech improvements and internal `/diagnostics` changes (skipping the tour automatically on tech-only builds).
- Wired first-run gating and modal coordination in `apps/mobile/src/app/_layout.tsx` (`onboardingState.ts`) so existing users are silently stamped and never interrupted, deep links (`/friends/invite`, `/share`, `/add-food`) bypass onboarding and What's New, and `WhatsNewModal` / Health Connect alerts never stack over onboarding.
- Added **Guided Setup** (`/onboarding?replay=1`) and **What's New Tour** (`openWhatsNewTour()`) under **More → HELP & SETUP** (`MoreHubScreen.tsx`) and indexed both in `settingsSearchIndex.ts`.
