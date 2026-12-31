---
id: 0175-mobile-add-food-location-toggle
title: Food Log Location UX — Add-Food Toggle, Hour Actions & Open in Google Maps
status: release
build: 75
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, add-food, location, places, timeline, maps, ux, privacy]
---

# Food Log Location UX — Add-Food Toggle, Hour Actions & Open in Google Maps

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0228-api-and-mobile-food-log-location-places.md](./0228-api-and-mobile-food-log-location-places.md), [0174-mobile-new-permission-launch-onboarding.md](./0174-mobile-new-permission-launch-onboarding.md)

## Brief

### Why

- **Place tagging is invisible while logging an item.** In `AddFoodSheet`'s food-detail / portion screen (where the user picks serving unit, quantity, and taps **Log** or **Add to Meal Plate**), there is no indication of which place will be attached or whether location tagging is active for this entry.
- **Users cannot opt out or pick a venue before logging.** Today a user must log the food first, wait for background lookup, then reopen **Entry Edit Sheet** to remove or change the place — extra taps when logging a home snack, a coffee bought earlier, or a venue that needs a quick correction.
- **Changing or removing a meal's place from the timeline requires editing items one by one.** The populated hour `•••` actions sheet (`15:00 actions`) offers Share, Save, Copy/Move, Meal insights, and Delete, but has no bulk **Change location** or **Remove location** action for the whole hour.
- **Location pills on the timeline are static text.** Tapping a tagged venue like `📍 Cor Restaurant & Lounge` does nothing instead of opening the place in Google Maps.

### What

#### 1. Inline Location Card & Toggle in `AddFoodSheet` Portion View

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

#### 2. Change Location & Remove Location in Timeline Hour Actions (`15:00 actions`)

Add location actions to the populated hour `•••` actions sheet on `TimelineScreen` (above **Delete meal**):

- **Change location** (or **Add location** when no item in that hour currently has a location): opens `PlacePickerModal` pre-filled with the hour's current shared location (if any) and applies the selected `FoodEntryLocation` to **all** items in that hour in a single batch update.
- **Remove location** (shown whenever at least one item in that hour has a location): clears `location` from **all** items in that hour in a single batch update and closes the sheet.

```text
┌──────────────────────────────────────────────────────────┐
│  15:00 actions                                       ✕   │
│  [ 🔗 Share meal ]                                       │
│  [ 🔖 Save as meal ]                                     │
│  [ ⧉  Copy or move meal ]                                │
│  [ ✨ Meal insights ]                                    │
│  [ 📍 Change location  — Costa Coffee ]                  │
│  [ 🚫 Remove location  — Clear place from 2 items ]      │
│  [ 🗑 Delete meal ]                                      │
└──────────────────────────────────────────────────────────┘
```

#### 3. Tap Location Pill on Timeline Opens Google Maps

Make location pills on `TimelineScreen` (both the hoisted hour-header pill such as `📍 Cor Restaurant & Lounge` and per-entry location pills when items in an hour have different places) tappable to open the venue in **Google Maps** via `Linking.openURL`:

- **URL resolution:**
  - When `placeId` is present: `https://www.google.com/maps/search/?api=1&query=<encoded name>&query_place_id=<encoded placeId>` (deep-links directly to the exact Google Maps place listing on Android, iOS, and Web).
  - Else when `lat` & `lng` are present: `https://www.google.com/maps/search/?api=1&query=<lat>,<lng>`.
  - Else when `address` is present: `https://www.google.com/maps/search/?api=1&query=<encoded name + address>`.
  - Bare custom labels without `placeId`, coordinates, or address (e.g. `Home` / `Office`) remain non-map pills (or open the picker in edit mode) so tapping them does not launch a generic map search for "Home".
- **No accidental row taps or nested buttons:** Tapping a per-entry location pill opens Google Maps without triggering `EntryEditSheet`, and uses sibling pressables (no nested `<button>` on Expo Web).

### What it costs

No material cost. Reuses existing `PlacePickerModal`, `foodLocationCapture`, and `FoodEntryLocation` schema with zero API, sync, or native dependency changes.

## Requirements

- In `AddFoodSheet`'s Portion view (below the quantity preset chips, above the sticky footer), render a compact **Log place** card with a `Switch` toggle.
- Default the toggle ON when `logFoodLocation` is enabled and the target date is today; default OFF otherwise.
- When toggled ON, display the pre-resolved or reused place (reusing a recent meal location from the same date/hour within 20 minutes, or resolving the current nearby venue non-blockingly when permission is granted, showing `Finding place…` while loading, or `Choose place` if none found). Tapping the place row opens `PlacePickerModal` so the user can change/search/pick **Home** or **Office** before logging.
- Flipping the toggle ON when foreground location permission is not yet granted requests foreground location permission and falls back gracefully to manual `PlacePickerModal` selection if denied.
- When toggled OFF, show muted copy (`Not logging place for this item`) and explicitly suppress automatic background location capture for that entry (both direct **Log** and via **Add to Meal Plate** → log) without mutating the global `logFoodLocation` setting.
- In `TimelineScreen`'s populated hour `•••` actions sheet (`HH:00 actions`), include **Change location** (or **Add location** when no item in that hour has a location) and, whenever at least one item in that hour has a location, **Remove location** above **Delete meal**. Selecting a place applies it to all items in that hour in one batch; tapping **Remove location** clears `location` from all items in that hour in one batch.
- On `TimelineScreen`, tapping a venue location pill (both hoisted hour-header pill and per-entry pill) opens Google Maps via `Linking.openURL` using a pure URL builder (`query_place_id` when `placeId` is present, else `lat,lng`, else `name + address`; bare custom labels without `placeId`, coordinates, or address return `null` and do not launch a generic map search). Per-entry pills use sibling pressables (no nested `<button>` on Web) and do not open `EntryEditSheet`.

## Implementation plan

- [x] **Slice 1 — Pure Google Maps URL helper, batch hour-location store action & per-entry location opt-out support**
  - Files: `apps/mobile/src/features/timeline/locationDisplayHelpers.ts`, `apps/mobile/src/features/timeline/locationDisplayHelpers.test.ts`, `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogStore.test.ts`
  - Interfaces: `buildGoogleMapsLocationUrl(location)`, `foodLogActions.setEntriesLocation(entryIds, location)` (batch update/clear), `location` / `skipLocationCapture` / `forceLocationCapture` on `logFoodItem` and `StagedMealItem` (`logMealBatch`)
- [x] **Slice 2 — `AddFoodSheet` inline Location card, toggle & `PlacePickerModal` integration**
  - Files: `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/entry/addFoodLocationHelpers.ts`, `apps/mobile/src/features/entry/addFoodLocationHelpers.test.ts`, `apps/mobile/src/lib/foodLocationCapture.ts`
  - Interfaces: `resolveInitialAddFoodLocationToggle()`, `formatAddFoodLocationSubtitle()`, `shouldRunAddFoodLocationLookup()`, inline **Log place** card with `Switch`, non-blocking venue preview, `PlacePickerModal` trigger, pairing-stack location state preservation, and `location` / `skipLocationCapture` / `forceLocationCapture` carry-through on **Log** and **Add to Meal Plate**
- [x] **Slice 3 — `TimelineScreen` Hour Actions (`Change location` / `Remove location`) & tappable Google Maps location pills**
  - Files: `apps/mobile/src/features/timeline/hourActionsHelpers.ts`, `apps/mobile/src/features/timeline/hourActionsHelpers.test.ts`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/ui/Icon.tsx`
  - Interfaces: `change-location` and `remove-location` hour actions wired to `PlacePickerModal` + `foodLogActions.setEntriesLocation`, shared `LocationPill` for hour-header and per-entry Google Maps pills (sibling `Tappable` for map pills, inline for selection mode & non-map labels, zero nested buttons)

## Shipped

- Added `buildGoogleMapsLocationUrl` in `apps/mobile/src/features/timeline/locationDisplayHelpers.ts` (with unit tests) supporting `placeId`, finite coordinates, and address fallbacks while keeping bare custom labels non-map.
- Added `location`, `skipLocationCapture`, and `forceLocationCapture` support on `logFoodItem` and `StagedMealItem` (`logMealBatch`) in `apps/mobile/src/store/foodLogEngine.ts` and `apps/mobile/src/store/foodLogStore.ts` (with unit tests) and deduplicated GPS-to-Places resolution in `apps/mobile/src/lib/foodLocationCapture.ts`.
- Added the inline **Log place** card and toggle in `apps/mobile/src/features/entry/AddFoodSheet.tsx` with `apps/mobile/src/features/entry/addFoodLocationHelpers.ts`, non-blocking venue preview, `PlacePickerModal` selection, foreground permission opt-in, and pairing-stack location state preservation.
- Added bulk **Change location** / **Add location** and **Remove location** actions to Timeline Hour Actions (`apps/mobile/src/features/timeline/hourActionsHelpers.ts`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`) and made hoisted hour-header and per-entry venue pills open Google Maps via a shared `LocationPill` component without nested buttons.
