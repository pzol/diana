---
id: 0174-mobile-new-permission-launch-onboarding
title: Next-Launch Permission Onboarding Prompt & New-Permission Rule
status: spec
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

*To be written in Stage 2 (`build`) after operator approval.*

## Implementation plan

*To be written in Stage 2 (`build`) after operator approval.*

## Shipped

*To be written in Stage 4 (`built`).*
