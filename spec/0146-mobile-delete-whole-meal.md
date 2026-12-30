---
id: 0146-mobile-delete-whole-meal
title: Delete whole meal from Food Log hour header
status: spec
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
   - Give the summary bar foreground an opaque background (`c.bg`) so the red swipe backdrop stays hidden until dragged.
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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled when moving to Stage 4 (`built`)._
