---
id: 0174-mobile-new-permission-launch-onboarding
title: Next-Launch Permission Onboarding Prompt & New-Permission Rule
status: release
build: 75
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, permissions, onboarding, whats-new, settings, privacy, ux, rules]
---

# Next-Launch Permission Onboarding Prompt & New-Permission Rule

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0140-mobile-offline-ux-permissions-and-recipe-cleanup.md](./0140-mobile-offline-ux-permissions-and-recipe-cleanup.md), [0171-mobile-guided-onboarding.md](./0171-mobile-guided-onboarding.md), [0228-api-and-mobile-food-log-location-places.md](./0228-api-and-mobile-food-log-location-places.md)

## Brief

### Why

- **Upgrading users never discover new OS permissions automatically.** When a new build adds a permission-backed feature (such as `Location (When In Use)` for Food Log location tagging in Build 75), existing users stay silently at `Missing` until they happen to open **More & Settings → Privacy & Diagnostics** and tap **Allow** plus enable the feature toggle.
- **Health permissions already prompt on launch, while other system permissions do not.** `_layout.tsx` checks for unprompted missing Apple Health / Health Connect permissions after launch, leaving every other `SystemPermissionId` with no upgrade onboarding path.
- **Nothing prevents future features from repeating this gap.** Without an exhaustive registry and an enforceable agent rule, every new permission added in later specs risks shipping without a next-launch opt-in prompt.

### What

Add a general **New-Permission Launch Onboarding** flow on mobile (iOS and Android) plus a permanent, compiler- and test-enforced rule so every newly added OS permission asks the user on the next launch whether they want to enable it:

1. **Exhaustive Permission Onboarding Registry (`Record<SystemPermissionId, PermissionOnboardingConfig>`):**
   - Every entry in `SystemPermissionId` must declare an explicit onboarding strategy:
     - `launch_prompt` — asks upgrading users on next launch (and new users in Guided Onboarding **Set Once**) if not yet granted and not previously prompted, with plain-language title, benefit copy, privacy note, and an optional post-grant activation hook (for `location`, granting OS permission also turns on **Log Food Location** so tagging works immediately without a second trip to Settings).
     - `on_demand` (with a required reason) — reserved for permissions already requested inline at the moment of use (e.g., Camera, Photo Library, Microphone) or already handled by the dedicated Health / Reminders flows.
   - Because the registry is keyed by `Record<SystemPermissionId, ...>`, adding any new `SystemPermissionId` without configuring its launch-onboarding entry fails `typecheck` and unit tests.
2. **Next-Launch Permission Onboarding Sheet (upgrading & existing users):**
   - On native app launch (after hydration, first-run onboarding gate, and `WhatsNewModal` settle — never interrupting deep links or first-run onboarding), check all `launch_prompt` permissions whose OS status is `missing` (undetermined) and whose ID is not yet recorded in local storage (`diana.permissionOnboardingPrompted.v1`).
   - Show a single clean in-app `@/ui` modal sheet listing the newly introduced permission(s) with plain-language explanation and privacy guarantee:

```text
┌──────────────────────────────────────────────────────────┐
│  New Permission Available                                │
│                                                          │
│  📍 Location (When In Use)                               │
│  Automatically tag today's meals with the restaurant,    │
│  cafe, or shop name. Foreground-only — never shared      │
│  with friends.                                           │
│                                                          │
│  [ Enable Location Tagging ]                             │
│  [ Not Now ]                                             │
└──────────────────────────────────────────────────────────┘
```

   - **Enable:** triggers the OS permission dialog; if granted, runs the paired feature-enable hook (e.g. turns on `foodLocationEnabled` for `location`) and marks the permission as prompted.
   - **Not Now / Dismiss:** marks the permission as prompted so the user is never re-prompted on future launches; they can still enable it anytime in **More & Settings → Privacy & Diagnostics**.
   - If the user already granted the permission manually before the prompt fires, mark it settled without showing the sheet.
   - When multiple new `launch_prompt` permissions are unprompted in the same upgrade, render them together in one sheet with per-item toggles/actions so the user is never hit with stacked modals.
3. **Guided Onboarding Step 4 (`Set Once`) Integration:**
   - Include `launch_prompt` feature permissions (starting with **Log Food Location**) as an optional toggle/action card in Guided Onboarding Step 4 alongside Apple Health / Health Connect and Smart Reminders, and stamp them as prompted when onboarding finishes so new users aren't asked twice.
4. **Hard Rule in `AGENTS.md` and `apps/mobile/AGENTS.md`:**
   - Document the standing rule: **whenever a new OS permission is added, it must be registered for next-launch onboarding so upgrading and new users are asked whether they want to enable it.**

### What it costs

No material cost. Local-only AsyncStorage key (`diana.permissionOnboardingPrompted.v1`), zero API or sync schema changes, and zero new native dependencies.

## Requirements

- Every `SystemPermissionId` must have an explicit entry in `PERMISSION_ONBOARDING_REGISTRY` (`Record<SystemPermissionId, PermissionOnboardingConfig>`) declaring either `strategy: "launch_prompt"` (with `title`, `description`, `privacyNote`, `enableLabel`, `icon`) or `strategy: "on_demand"` (with a non-empty `reason`). Adding a new `SystemPermissionId` without configuring it must fail TypeScript compilation and unit tests.
- `location` must be configured as `strategy: "launch_prompt"` with plain-language Food Log location tagging copy and a post-grant activation hook that sets `logFoodLocation(true)`.
- On native iOS/Android launch (after hydration, first-run onboarding gate, and `WhatsNewModal` settle — never interrupting deep links, `/onboarding`, or an open Add Food modal), the app probes all `launch_prompt` permissions; any whose status is `missing` and not yet recorded in `diana.permissionOnboardingPrompted.v1` are shown together in a single `@/ui` **New Permission Available** `Sheet`.
- Tapping **Enable** requests the OS permission via `requestSystemPermission`, runs the paired activation hook when granted (e.g. `foodLogActions.setLogFoodLocation(true)` for `location`), and marks that permission ID prompted.
- Tapping **Not Now** or dismissing the sheet marks all shown permission IDs prompted so they are not shown again on subsequent launches.
- Permissions already `granted` (or `unavailable` / `denied`) at probe time are stamped as settled without showing the sheet.
- Guided Onboarding Step 4 (**Set Once**) renders opt-in cards for `launch_prompt` permissions (starting with **Location (When In Use)** / **Log Food Location**) alongside Apple Health / Health Connect and Smart Reminders, and stamps `launch_prompt` permission IDs as prompted when onboarding completes or is skipped so new users are not asked twice.
- `AGENTS.md` and `apps/mobile/AGENTS.md` document the permanent rule requiring every new OS permission to be registered for next-launch onboarding.

## Implementation plan

- [x] **Slice 1 — Exhaustive permission onboarding registry, state helpers & agent rules**
  - Files: `apps/mobile/src/lib/permissionOnboarding.ts`, `apps/mobile/src/lib/permissionOnboarding.test.ts`, `AGENTS.md`, `apps/mobile/AGENTS.md`
  - Interfaces: `PERMISSION_ONBOARDING_STORAGE_KEY`, `PermissionOnboardingConfig`, `PERMISSION_ONBOARDING_REGISTRY` (`Record<SystemPermissionId, PermissionOnboardingConfig>`), `getLaunchPromptPermissionIds()`, `parsePromptedPermissionIds()`, `mergePromptedPermissionIds()`, `selectPendingPermissionPrompts()`
- [x] **Slice 2 — Next-launch `NewPermissionOnboardingSheet`, `_layout.tsx` launch hook & Guided Onboarding Step 4 card**
  - Files: `apps/mobile/src/features/onboarding/NewPermissionOnboardingSheet.tsx`, `apps/mobile/src/app/_layout.tsx`, `apps/mobile/src/features/onboarding/GuidedOnboardingScreen.tsx`
  - Interfaces: `NewPermissionOnboardingSheet` props (`visible`, `items`, `onEnable`, `onDismiss`), post-`whatsNewSettled` launch probe effect in `AppStack`, opt-in Location card and prompt-stamping in `GuidedOnboardingScreen`

## Shipped

- Added an exhaustive `PERMISSION_ONBOARDING_REGISTRY` (`Record<SystemPermissionId, PermissionOnboardingConfig>`), exhaustive `activateGrantedPermission`, `recordPromptedPermissionIds`, and pure launch/outcome gate helpers in `apps/mobile/src/lib/permissionOnboarding.ts` with full unit tests in `apps/mobile/src/lib/permissionOnboarding.test.ts`.
- Added the next-launch `@/ui` `NewPermissionOnboardingSheet` (`apps/mobile/src/features/onboarding/NewPermissionOnboardingSheet.tsx`) wired into `apps/mobile/src/app/_layout.tsx` (yielding to deep links and Add Food, with 350ms iOS modal hand-off delays, auto-settling already-granted permissions, and sequencing cleanly ahead of the Health permissions prompt).
- Updated `apps/mobile/src/features/onboarding/GuidedOnboardingScreen.tsx` Step 4 (**Set Once**) to render `launch_prompt` permissions from the registry with live OS permission probing, enabling `logFoodLocation` on grant and stamping rendered IDs on `completed` / `skipped` (skipping stamp on cloud `restored` so returning users on a new device are still prompted).
- Exported `probeSystemPermissions` and `requestSystemPermission` in `apps/mobile/src/features/settings/systemPermissions.ts` and documented the standing new-permission onboarding rule in `AGENTS.md` and `apps/mobile/AGENTS.md`.
