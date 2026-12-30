---
id: 0150-mobile-timeline-single-top-bar
title: Consolidate Food Log top bars into a single header and overflow menu
status: release
build: 69
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [mobile, timeline, friends, ux, navigation]
---

# Consolidate Food Log top bars into a single header and overflow menu

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0220-api-and-mobile-friends-and-shared-food-log.md](./0220-api-and-mobile-friends-and-shared-food-log.md), [0134-mobile-bowel-tracking.md](./0134-mobile-bowel-tracking.md)

## Brief

### Why

- **Two stacked top bars eat vertical space above the Food Log timeline.** When a user has viewable friends, the log switcher row sits on top of the date-and-actions header, which sits on top of `DayScrollbar` — and switching to a friend's log stacks a third banner row on top of its own date bar.
- **Up to five right-side header controls crowd the date title on narrow phones.** Showing `+ Bowel`, `Select`, `Copy day`, `Macro-gap`, and `Calendar` side by side next to `< Today >` leaves little horizontal room and gives equal visual weight to infrequent actions.
- **Header `<` and `>` date-step buttons duplicate `DayScrollbar` right underneath.** Users can already tap any adjacent or recent day directly on the horizontal day strip immediately below the header.

### What

Replace the stacked log-switcher bar and multi-button header in `TimelineScreen` (and the multi-row header/banner in `FriendLogView`) with **one compact top bar** and a **`•••` (`dots`) Day actions sheet** (Option A — ultra-clean layout).

```text
Own log — Today:
┌──────────────────────────────────────────────────────────┐
│  Today                                      [📅]   [•••] │
│  2026-12-30                                              │
├──────────────────────────────────────────────────────────┤
│  [DayScrollbar: Mon 28 | Tue 29 | Today 30 | Thu 31 ...] │
└──────────────────────────────────────────────────────────┘

Own log — Another date (e.g., Mon, 28 Dec):
┌──────────────────────────────────────────────────────────┐
│  Mon, 28 Dec   [Today]                      [📅]   [•••] │
│  2026-12-28                                              │
└──────────────────────────────────────────────────────────┘

Own log — Selection mode:
┌──────────────────────────────────────────────────────────┐
│  Today                                            [Done] │
│  2026-12-30                                              │
└──────────────────────────────────────────────────────────┘

Viewing a friend's log (single bar replacing switcher + banner + date row):
┌──────────────────────────────────────────────────────────┐
│  Alex's log ▾ · < Today >                       [My log] │
└──────────────────────────────────────────────────────────┘

"•••" Day actions sheet:
┌──────────────────────────────────────────────────────────┐
│  Day actions                                        [✕]  │
│  ──────────────────────────────────────────────────────  │
│  ✨  What should I eat?       Find foods for macro gaps  │
│  ☑   Select entries           Bulk copy, move, or delete │  (when day has entries)
│  📋  Copy entire day          Copy all items to a date   │  (when day has entries)
│  ➕  Log bowel movement       Add a Bristol scale entry  │  (when bowel tracking is on)
│  👥  Switch food log          View Alex's log / pick log │  (when viewable friends > 0)
└──────────────────────────────────────────────────────────┘
```

- **Single header bar on own log (`TimelineScreen`):**
  - Remove the top `switcherWrap` row (`My log` / `Friend's log` pills) completely.
  - Remove the `<` and `>` date-step buttons from the own-log header (`DayScrollbar` directly below handles day stepping).
  - Left side shows the formatted date title (`Today`, `Yesterday`, `Tomorrow`, or `Mon, 28 Dec`) and `YYYY-MM-DD` caption, plus a compact `Today` pill button whenever `selectedDate !== todayKey` to jump back to today in one tap.
  - Right side shows only two icon buttons in normal mode: **Calendar** (`calendar` → `/calendar`) and **More** (`dots` → opens the Day actions `Sheet`).
  - In `selectionMode`, the right side swaps to a single primary **Done** button (same exit behavior as today).
- **`•••` Day actions sheet:**
  - Uses the shared `Sheet` component with clean tappable rows and existing `Icon` glyphs.
  - Lists **What should I eat?** (always), **Select entries** and **Copy entire day** (only when the selected day has entries), **Log bowel movement** (only when `showBowelTracking` is enabled), and **Switch food log** (only when `viewableFriends.length > 0`).
  - Selecting **Switch food log** switches directly to that friend if there is exactly 1 viewable friend, or opens the existing `Food logs` picker sheet if there are 2+ friends.
  - Every action closes the `•••` sheet before opening its target sheet or mode.
- **Single header bar when viewing a friend's log (`FriendLogView`):**
  - Replace the separate top switcher row, blue viewing banner, and friend date row with a single compact header bar showing the friend's name (tappable to open the `Food logs` picker when 2+ friends exist), compact `< Date >` stepping (since `FriendLogView` has no `DayScrollbar`), and a 1-tap **My log** button to return immediately.

### What it costs

- **One extra tap for secondary actions:** `Select`, `Copy day`, `What should I eat?`, `Log bowel movement`, and `Switch food log` move from 1 tap to 2 taps (`•••` → action) in exchange for reclaiming vertical timeline space and eliminating header crowding on narrow screens.
- **Mobile UI-only change:** No API, sync, database, or `@diana/contracts` changes.

## Requirements

- **R1 — Single top bar on own Food Log:** `TimelineScreen` renders one compact header row directly above `DayScrollbar` with no separate top log-switcher bar and no `<` / `>` date-step buttons. Left shows the formatted date heading and `YYYY-MM-DD` caption, plus a compact `Today` pill button whenever `selectedDate !== todayKey`. Right shows only the Calendar icon button (`/calendar`) and the `•••` (`dots`) Day actions button in normal mode, or a single primary `Done` button in `selectionMode`.
- **R2 — `•••` Day actions sheet:** Tapping `•••` opens a `Sheet` titled `"Day actions"` containing only the actions currently applicable: **What should I eat?** (always), **Select entries** and **Copy entire day** (only when `hasEntriesToday`), **Log bowel movement** (only when `showBowelTracking` is enabled), and **Switch food log** (only when `viewableFriends.length > 0`). Tapping any action closes the sheet and performs the action; with exactly 1 viewable friend, **Switch food log** switches directly to that friend's log (labeled with their log name), and with 2+ friends it opens the existing `Food logs` picker sheet.
- **R3 — Single top bar on Friend Log:** `FriendLogView` replaces its stacked viewing banner + date row (and the removed parent switcher row) with one compact header bar containing the friend's log label (tappable to open the `Food logs` picker when 2+ viewable friends exist), `< Date >` stepping (tapping the date jumps to `todayDate`), a `Copy day` icon button when `eatenEntries.length > 0`, and a 1-tap `My log` button to return to the user's own log.
- **R4 — Pure helper tests & zero regressions:** Menu item visibility, labels, and friend-switch mode (`direct` vs `picker`) are driven by a pure helper covered by unit tests, and all existing sheets (`MacroGapSheet`, `CopyMoveSheet`, `BowelLogSheet`, `FriendCopySheet`, `Food logs` picker, selection bar, undo bar) continue working without contract or API changes.

## Implementation plan

- [x] **Slice 1 — Add `dayActionsHelpers` + unit tests and consolidate `TimelineScreen` own-log header into a single bar + `•••` Day actions sheet.**
  - *Files:* `apps/mobile/src/features/timeline/dayActionsHelpers.ts`, `apps/mobile/src/features/timeline/dayActionsHelpers.test.ts`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`.
  - *Interfaces:* `DayActionItem` and `buildDayActionItems({ hasEntriesToday, selectedDate, showBowelTracking, viewableFriends })` pure helper; remove `switcherWrap` and own-log `<` / `>` buttons in `TimelineScreen`, add inline `Today` jump chip when `selectedDate !== todayKey`, reduce own-log header actions to `calendar` + `dots` (or `Done` in selection mode), and add the `Day actions` `Sheet`.
- [x] **Slice 2 — Consolidate `FriendLogView` into a single compact header bar and wire friend-picker callback from `TimelineScreen`.**
  - *Files:* `apps/mobile/src/features/timeline/FriendLogView.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`.
  - *Interfaces:* extend `FriendLogViewProps` with optional `onOpenLogPicker?: () => void`; replace `banner` + `dateRow` with a single compact bar containing friend label (with chevron when `onOpenLogPicker` is provided), `< Date >` navigation, `Copy day` icon button when `canCopyDay`, and `My log` button.

## Shipped

- Consolidated the Food Log (`TimelineScreen`) own-log header into a single top bar directly above `DayScrollbar`, removing the stacked friend-switcher bar and redundant `<` / `>` date-step buttons, showing an inline `Today` jump chip when viewing another date, and reducing right-side actions to `Calendar` and `•••` (swapping to `Done` in selection mode).
- Added the `"Day actions"` overflow `Sheet` backed by pure helpers (`buildDayActionItems` and `canSwitchFromFriendLog` in `dayActionsHelpers.ts` + 8 unit tests) housing **What should I eat?**, **Select entries**, **Copy entire day**, **Log bowel movement**, and **Switch food log** (1-tap direct switch for 1 viewable friend, picker sheet for 2+).
- Consolidated `FriendLogView` into a single tinted header bar combining the friend's log label (tappable to open the `Food logs` picker whenever another viewable friend exists), `< Date >` navigation with full 44pt touch targets, a `Copy day` icon button when eaten entries exist, and a 1-tap `My log` return button.
