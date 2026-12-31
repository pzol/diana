---
id: 0175-mobile-add-food-location-toggle
title: Inline Place Display & Log-Location Toggle in Add Food Portion View
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, add-food, location, places, timeline, ux, privacy]
---

# Inline Place Display & Log-Location Toggle in Add Food Portion View

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0228-api-and-mobile-food-log-location-places.md](./0228-api-and-mobile-food-log-location-places.md), [0174-mobile-new-permission-launch-onboarding.md](./0174-mobile-new-permission-launch-onboarding.md)

## Brief

### Why

- **Place tagging is invisible while logging an item.** In `AddFoodSheet`'s food-detail / portion screen (where the user picks serving unit, quantity, and taps **Log** or **Add to Meal Plate**), there is no indication of which place will be attached or whether location tagging is active for this entry.
- **Users cannot opt out or pick a venue before logging.** Today a user must log the food first, wait for background lookup, then reopen **Entry Edit Sheet** to remove or change the place — extra taps when logging a home snack, a coffee bought earlier, or a venue that needs a quick correction.

### What

Add a compact **Location** card directly inside `AddFoodSheet`'s Portion view (below the quantity preset chips `0.5×`–`3×`, above the sticky **Add to Meal Plate** / **Log** footer) showing the detected/selected place and a per-entry **Log place** toggle:

```text
┌──────────────────────────────────────────────────────────┐
│  SERVING UNIT                                            │
│  [ g (grams) ]  [ porcja (250 g) ]                       │
│                                                          │
│  Quantity (porcja (250 g))                               │
│  [ 1                                    porcja (250 g) ] │
│  [ 0.5× ] [ 1× ] [ 1.5× ] [ 2× ] [ 3× ]                 │
│                                                          │
│  ┌────────────────────────────────────────────────────┐  │
│  │ 📍 Location                           [ ●═════ ]   │  │
│  │    Costa Coffee · Change ▸                         │  │
│  └────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────┘
```

1. **Default toggle state:**
   - Defaults to **ON** when the global **Log Food Location** preference (`logFoodLocation`) is enabled and the target date is today (eaten meal); defaults to **OFF** otherwise (or when logging to a past/future date, where the user can still flip it ON to pick a place manually).
2. **When toggled ON:**
   - Displays the pre-resolved place (reusing a recent meal location from the same hour within 20 min, or fetching the current nearby venue non-blockingly when permission is granted, showing `Finding place…` while loading).
   - Tapping the place row opens the existing `PlacePickerModal` so the user can switch nearby venues, search Google Places, or pick **Home** / **Office** / custom label before logging.
   - If the user flips the toggle ON while foreground location permission is not yet granted, requests foreground location permission (falling back gracefully to manual `PlacePickerModal` selection if denied).
   - Logging attaches the chosen `FoodEntryLocation` directly (or allows background capture to finish if still resolving when the user taps **Log** immediately).
3. **When toggled OFF:**
   - Shows muted copy (`Not logging place for this item`) and explicitly suppresses automatic background location capture for that logged item (including when added to Meal Plate and logged later) without changing the user's global **Log Food Location** setting.

### What it costs

No material cost. Reuses existing `PlacePickerModal`, `foodLocationCapture`, and `FoodEntryLocation` schema with zero API, sync, or native dependency changes.

## Requirements

*To be written in Stage 2 (`build`) after operator approval.*

## Implementation plan

*To be written in Stage 2 (`build`) after operator approval.*

## Shipped

*To be written in Stage 4 (`built`).*
