---
id: 0146-mobile-delete-whole-meal
title: Delete whole meal from Food Log hour header
status: release
build: 65
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [mobile, food-log, timeline, ux]
---

# Delete whole meal from Food Log hour header

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Clearing a multi-item meal on the Food Log is tedious today.** Removing an 8-item planned or AI-scanned meal requires either 8 individual swipe-to-delete gestures or entering `Select` mode, checking every row in that hour, and tapping delete.
- **Whole-meal actions are incomplete on the hour header.** Every populated hour already offers one-tap `✓ Eaten`, Share, Save as meal, Copy/Move, and `+` controls, leaving whole-meal deletion as the missing action when a user skips or replaces a meal.
- **Bulk meal deletion must feel both fast and safe.** Wiping an entire meal (which may include meal photos or planned items linked to a weekly plan) needs protection against accidental taps plus a reliable Undo path.

### What

Add two entry points to delete an entire meal from a populated hour on the Food Log timeline — a **trash button** in the hour's action bar and a **swipe-to-delete gesture** on the meal summary bar — both backed by multi-item confirmation and timed Undo recovery.

```text
  13:00  ┌─────────────────────────────────────────────────────────────────────┐
         │ [ 1 035 kcal ] [ D~ ] [ ~GL 46 ] [ ? Check ]  P 35 · F 63 · C 89   │ ◀── swipe left → [ Delete ]
         │ [ ✓ Eaten ]  [ share ] [ bookmark ] [ copy ] [ trash ] [ + ]        │
         └──────────────────────────────────────────────────┬──────────────────┘
                                                            │ (tap trash OR swipe summary bar)
                       ┌────────────────────────────────────┴─────────────────────────┐
                       ▼                                                              ▼
              (1 item in hour)                                              (2+ items in hour)
         Delete immediately with                                    Confirm dialog ("Delete 13:00 meal?"
           timed Undo banner                                        "Remove all 8 items (1 035 kcal)?")
                                                                            │                │
                                                                      [ Cancel ]      [ Delete meal ]
                                                                          │                  ▼
                                                                 (snap bar back)   Deletes all items in hour +
                                                                                   shows timed Undo banner:
                                                                              "Deleted 8 items from 13:00  [ Undo ]"
```

1. **Hour-header trash button:**
   - Render a `trash` mini-icon button in the populated hour's `hourTools` bar (placed next to Copy and before `+`, hidden when `selectionMode` is active, matching the existing hour tools).
   - Use `danger` or muted-to-danger icon styling consistent with the existing `miniIconBtn` height/size, and allow `hourPopulatedHeader` to wrap cleanly on narrow phone widths so the extra icon never crushes the calorie/macro badges.
   - Works for all populated hours regardless of entry status (all planned, all eaten, or mixed).
2. **Swipe-to-delete on the meal summary bar:**
   - Wrap the populated hour's summary bar (`hourPopulatedHeader`) in `SwipeToDeleteRow` (disabled when `selectionMode` is active), matching individual food rows: swiping left reveals the red `Delete` action button and a full swipe triggers deletion.
   - Give the summary bar foreground an opaque background (`c.page`) so the red swipe backdrop stays hidden until dragged.
   - Support a non-dismissing / confirmable swipe mode on `SwipeToDeleteRow` (e.g., when confirmation is required, snap the bar back to rest on Cancel instead of sliding permanently off-screen).
3. **Confirmation for multi-item meals:**
   - When the hour has **2 or more items**, tapping the trash button or completing the summary-bar swipe opens the cross-platform `confirmDestructiveAction` dialog (`Alert.alert` on iOS/Android, `window.confirm` on web):
     - Title: `Delete <mealLabel> (<HH:00>)?` when the hour has a `mealLabel`, otherwise `Delete <HH:00> meal?`.
     - Message: `Remove all <N> items (<kcal> kcal)?`
     - Confirm button: `Delete meal` (destructive style).
   - When the hour has **1 item**, deleting via either the trash button or the summary-bar swipe deletes immediately without a modal dialog (matching item swipe-to-delete).
4. **Atomic delete & full Undo recovery:**
   - Deleting removes all entries in that hour in a single `foodLogActions.deleteEntries(entryIds)` call (which also prunes orphaned meal photos and syncs any linked weekly-plan slots) and records `food_entry_delete` analytics with the item count.
   - Snapshots all deleted entries and any `foodPhotos` that become orphaned by the deletion, then displays the timed **Undo** banner (`Deleted <N> items from <HH:00>` for multi-item meals, or `Deleted <name>` for a single item).
   - Tapping **Undo** calls `foodLogActions.restoreEntries(entries, photos)`, restoring every deleted item, its meal photo(s), and any linked weekly-plan slots.

### What it costs

No material cost. Reuses existing `SwipeToDeleteRow` (with a small confirm/snap-back option), `foodLogActions.deleteEntries`, `foodLogActions.restoreEntries`, `confirmDestructiveAction`, and the Food Log timed Undo banner; no contract, storage schema, or API changes.

## Requirements

- Every populated hour on the Food Log timeline (all planned, all eaten, or mixed) exposes two delete-meal triggers when not in `Select` mode:
  1. A `trash` icon button in the hour's `hourTools` bar (next to Copy and before `+`), with `hourPopulatedHeader` wrapping cleanly on narrow phone widths.
  2. A left-swipe gesture on the populated hour's summary bar (`hourPopulatedHeader`) via `SwipeToDeleteRow`, with an opaque foreground background so the red `Delete` backdrop stays hidden at rest.
- Both triggers are disabled/hidden while `selectionMode` is active.
- Deleting an hour with **2 or more items** prompts via `confirmDestructiveAction` (`Delete <mealLabel> (<HH:00>)?` or `Delete <HH:00> meal?`, `Remove all <N> items (<kcal> kcal)?`, destructive button `Delete meal`). Cancelling the dialog leaves all entries untouched and springs the swiped summary bar back to rest.
- Deleting an hour with **1 item** deletes immediately without a confirmation dialog.
- Confirmed deletion removes all entries in the hour atomically via `foodLogActions.deleteEntries`, tracks `food_entry_delete` with the deleted count, and displays the timed Undo banner (`Deleted <N> items from <HH:00>` for multi-item meals, `Deleted <name>` for a single item).
- Tapping **Undo** restores all deleted entries, any `foodPhotos` orphaned by the deletion (without duplicating photos still referenced by other entries), and any linked weekly-plan slots via `foodLogActions.restoreEntries`.

## Implementation plan

- [x] **Slice 1 — Pure meal-deletion helpers & unit tests**
  - `Files`: `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/features/timeline/mealDeleteHelpers.ts`, `apps/mobile/src/features/timeline/mealDeleteHelpers.test.ts`
  - `Interfaces`: `findOrphanFoodPhotoIds`, `prepareDeleteSnapshot(allEntries, allPhotos, entryIds)`, `buildDeleteMealConfirmation({ hour, items, totalKcal, mealLabel })`, `formatDeleteUndoLabel(entries, hour?)`
- [x] **Slice 2 — Confirmable `SwipeToDeleteRow` & `TimelineScreen` whole-meal delete UI**
  - `Files`: `apps/mobile/src/features/timeline/SwipeToDeleteRow.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`
  - `Interfaces`: `SwipeToDeleteRow` (`dismissOnDelete?: boolean` prop), `TimelineScreen` (`handleDeleteHour`, `deleteEntriesWithUndo`, hour-header trash button & swipe wrapper, `UndoBanner` hour label)

## Shipped

- Added a **Delete meal** (`trash`) icon button to every populated hour header's `hourTools` bar on the Food Log timeline (with responsive `flexWrap: "wrap"` layout and `c.page` opaque background) and wrapped `hourPopulatedHeader` in a date+hour-keyed `SwipeToDeleteRow` (`disabled={selectionMode}`).
- Added a confirmable `dismissOnDelete?: boolean` option and shared `springTo` helper to `SwipeToDeleteRow` so cancelling a multi-item confirmation springs the summary bar back to rest without dismissing it.
- Exported `findOrphanFoodPhotoIds` from `foodLogEngine` and added pure helpers (`prepareDeleteSnapshot`, `buildDeleteMealConfirmation`, `formatDeleteUndoLabel`) plus 10 unit tests in `mealDeleteHelpers.test.ts` covering live-entry re-entry guards, shared/orphaned meal photos, confirmation copy, and Undo labels.
- Wired multi-item confirmation (`confirmDestructiveAction`) and immediate 1-item deletion into `TimelineScreen`, with atomic `foodLogActions.deleteEntries` removal, analytics tracking, and full timed Undo recovery of entries, orphaned meal photos, and linked weekly-plan slots.
