---
id: 0135-mobile-settings-pull-to-search
title: Pull-down search bar on Settings to search all settings
status: spec
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [mobile, settings, search, navigation, ux]
---

# Pull-down search bar on Settings to search all settings

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0105-mobile-more-subscreens.md](./0105-mobile-more-subscreens.md)

## Brief

### Why

- **Settings now span 10 subscreens and 35+ individual toggles, pickers, and actions.** Since [0105](./0105-mobile-more-subscreens.md) split Settings into a hub with dedicated subscreens, features like Color Themes, Alcohol & Bowel Tracking, Health Profiles & Allergies, Smart Reminders, Privacy & Diagnostics, Food Database sources (OFF PL/US, FatSecret, Nutri-Score, GI/GL), and AI Credits have made it harder to remember which subscreen owns a specific setting.
- **Always-visible search chrome would clutter the compact hub.** The `More & Settings` hub is intentionally concise; a pull-down gesture (matching iOS Settings / Spotlight) keeps the default screen clean while making instant search one downward swipe away.

### What

Add a **pull-down-to-search bar** to `More & Settings` (`apps/mobile/src/features/settings/MoreHubScreen.tsx`) backed by a complete, pure **all-settings search index** covering every subscreen and every individual setting inside them:

```text
More & Settings                       [🔍] [v1.0.0 · Build 61]
┌──────────────────────────────────────────┐
│ 🔍  Search settings…            [×]      │  [Cancel]
└──────────────────────────────────────────┘

RESULTS
┌────────────────────────────────────────────────────────┐
│ ☀  Color theme                                      › │
│    Appearance & Display · 6 curated color palettes     │
├────────────────────────────────────────────────────────┤
│ ⚙  Enable bowel tracking                            › │
│    Preferences · Bristol Stool Scale & gut trends      │
└────────────────────────────────────────────────────────┘
```

#### 1. Pull-Down Reveal & Dismiss (`MoreHubScreen.tsx`)

- **Default state:** Search bar is hidden so `More & Settings` remains a clean, single-viewport hub.
- **Pull-down gesture:** Pulling down at the top of the `More & Settings` scroll view reveals and auto-focuses the search input bar:
  - **iOS:** Pulling past the top overscroll threshold (`contentOffset.y <= -36`) reveals and focuses the input smoothly.
  - **Android:** Pulling downward when at scroll top (`scrollY <= 0`, drag delta `>= 36 px`) reveals and focuses the input without triggering a fake refresh spinner.
  - **Web / Accessibility fallback:** A compact search icon button in the header opens and focuses the same search bar for mouse, keyboard, and screen-reader users.
- **Dismiss:** Tapping **Cancel** (or clearing and collapsing) dismisses the keyboard, clears the query, and collapses the search bar back to the default hub.

#### 2. Search Input Bar & Enter Key Behavior

- Styled with `@/ui` tokens (`surface`, `border`, `primary`, `text`, `textMuted`), leading `search` icon, `placeholder="Search settings…"`, clear (`×`) button when non-empty, and `returnKeyType="search"`.
- **Enter key (`onSubmitEditing`):**
  - When the query matches one or more settings, pressing **Enter / Search** navigates directly to the top-ranked matching setting's subscreen.
  - When there are zero matches (or an empty query), pressing **Enter** keeps the current view and dismisses the keyboard without navigating.
- **Live filtering:** Typing updates the matching results list immediately below the search bar, replacing the grouped hub cards while a non-empty query is active (when the bar is open with an empty query, the normal hub cards remain visible beneath it).

#### 3. Deep Search Across All Settings (`settingsSearchIndex.ts`)

- Create a pure, React-Native-free registry (`apps/mobile/src/features/settings/settingsSearchIndex.ts`) indexing **all 10 subscreens and every individual setting/action inside them**:
  1. **Account & Server Sync (`/settings/sync`):** Google Sign-In, Sign in with Apple, Server Sync / Sync Now, Restore from Server, Delete Account.
  2. **AI Credits (`/settings/ai-credits`):** AI Food Credits balance, Last 7 Days Usage.
  3. **Weight & Health Connect (`/settings/weight`):** Health Connect / Apple Health body sync, Auto-sync weigh-ins, Weight trend & manual weigh-in.
  4. **Appearance & Display (`/settings/appearance`):** Theme mode (System / Light / Dark), Color theme (Emerald, Indigo & Blaze, Koiai & Ake, Wreath & Wood, Fir & Bonfire, Obsidian & Koi), Show all 24 timeline hours, Lock Screen Live Activity.
  5. **Preferences (`/settings/preferences`):** Show alcohol, Standard drink size (10 g / 14 g / 8 g), Alcohol streak start date, Enable bowel tracking (Bristol Stool Scale), Export bowel log CSV.
  6. **Health & Allergies (`/settings/health-profiles`):** Health Profiles on logged meals (Heart, Diabetes, Gout, Kidney, etc.), Allergies & Sensitivities (Gluten, Dairy, Nuts, Peanuts, Eggs, Soy, Fish, Shellfish, etc.).
  7. **Reminders & Notifications (`/settings/reminders`):** Notification permission, Exact Timing (Android), All Reminders toggle, Quiet Hours, Weekly Check-In, Weekly Review Recap, Usual-Hour Meal Nudge, Evening Close-Out, Morning Weigh-In, Upcoming Scheduled, Send Test Reminder.
  8. **Privacy & Diagnostics (`/settings/privacy`):** Usage Analytics, Error & Crash Reporting.
  9. **Food Database (`/settings/food-database`):** On-Device Polish SQLite database & Update Food Database, Open Food Facts Poland (online), Open Food Facts US (online), FatSecret (online), Meal Nutri-Score (Satiety / Macro-NRF, Nutri-Score 2023 EU), Show Glycemic Index (GI / GL).
  10. **Import, Export & Data (`/settings/data`):** Export CSV, Import CSV (MacroFactor CSV), Recipes CSV, Local Data / Clear All Logs.
- **Matching & ranking:** Case- and diacritic-insensitive multi-token search across title, section label, description, and curated synonym keywords (e.g. `"dark"`, `"theme"`, `"bristol"`, `"off"`, `"nutriscore"`, `"gi"`, `"backup"`, `"delete"`), ranking exact/prefix title matches above substring and keyword matches.
- **Result rows:** Show the parent section icon, setting title, `Section · short description` subtitle, and chevron; tapping navigates to the setting's route. Shows a concise empty state (`No settings matching "…"`) with a **Clear search** button when nothing matches.

### What it costs

- **No new dependencies, schemas, API changes, or native rebuilds.** Purely local mobile UI in `apps/mobile/src/features/settings/` plus a small unit test suite for `settingsSearchIndex.ts`.
- **Small maintenance surface:** When future specs add new settings to a subscreen, adding an entry to `SETTINGS_SEARCH_ITEMS` keeps global settings search complete.

## Requirements

TBD (Stage 2 — `build`).

## Implementation plan

TBD (Stage 2 — `build`).

## Shipped

TBD (Stage 4 — `built`).
