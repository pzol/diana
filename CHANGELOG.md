# Changelog

## Build 14 — 2026-12-20

- Fixed Food Log scroll bounce when scrolling slowly: moved the full daily calories/macros card inside the `ScrollView` so it scrolls smoothly with the timeline (zero viewport height shift), and pinned the slim summary bar as a floating overlay once the full card scrolls out of view (tap to scroll back to top).

## Build 13 — 2026-12-20

- Food Log daily calories/macros summary card now auto-collapses into a slim single-row bar (`kcal / target`, compact `P / F / C`, remaining kcal, and 4px progress bar) when scrolling down the hourly timeline, and expands back at the top or on tap.

## Build 12 — 2026-12-20

- Replaced the per-hour Move button on the Food Log timeline with a Save as Meal bookmark button (opens the editable Save & Edit Meal sheet prefilled with that hour's foods; highlights in emerald if already saved), while keeping the Copy button (which still offers Copy/Move switching).

## Build 11 — 2026-12-20

- Food Log remaining calories now deduct planned kcal (`target - consumed - planned`) on days with planned meals, and macro progress bars show planned fill alongside consumed totals.
- First app launch now starts completely empty without pre-seeding sample food entries or recents.

## Build 10 — 2026-12-20

- Fixed barcode scanner on web/PWA: kept the live camera preview running during lookups instead of tearing down the video stream into a blank box, treated Open Food Facts HTTP 404 responses as "not found" instead of a database connection error, and omitted the forbidden `User-Agent` header on browser `fetch` calls.
- Fixed mobile web / PWA search results scrolling to top reliably: pinned full-screen modal sheets to `window.visualViewport` (plus `interactive-widget=resizes-content`) so the soft keyboard resizes the sheet instead of pushing the header and top results off-screen, disabled CSS `overflow-anchor` on the results list, and reset scroll position on search focus, query change, and async SQLite/OFF result arrival.

## Build 9 — 2026-12-20

- Tapping the keyboard Search button when searching for foods (in Add Food or Edit Meal) now dismisses the keyboard and keeps the results list open to browse instead of auto-selecting the first match.
- Fixed iPhone standalone PWA safe-area overlap on modal sheets (`Add Food to Meal`, `Edit Meal`, `Barcode Scanner`, and bottom sheets) so the top header and `X` close button stay below the iPhone status bar / Dynamic Island and sheet footers clear the home indicator.

## Build 8 — 2026-12-20

- Searching for food in Add Food now resets the results list scroll position to the top whenever the query changes.
- Fixed iPhone standalone PWA full-height layout (removed bottom blank gap by using `100dvh` + `position: fixed; inset: 0` and extending the bottom tab bar surface into `env(safe-area-inset-bottom)`), removed browser focus white box inside search inputs, and cleaned up duplicate gram labels in food rows.

## Build 7 — 2026-12-20

- Fixed iPhone Safari / iOS PWA viewport overflow and horizontal scroll: locked viewport scale & fixed root bounds with iOS safe-area insets, enforced `16px` input font-size on web to prevent Safari auto-zoom, added `minWidth: 0` on flex text inputs, and clipped chart/screen wrappers cleanly.
- Fixed mobile web double-tap issue in Add Food: deferred search-input `onBlur` layout restoration so first-tap clicks on `+` quick-add buttons, food rows, and the inline `Log (N)` button fire immediately without mid-tap layout shifts or button unmounting.

## Build 6 — 2026-12-20

- Added installable Progressive Web App (PWA) support (`manifest.json`, 192px/512px/180px icons, offline app-shell `sw.js`, dark standalone HTML shell), in-browser SQLite-WASM (`sql.js`) serving all 37,447 Polish Open Food Facts products offline (`foods-pl.sqlite.gz`, 2.32 MB), and GitHub Pages auto-deploy workflow (`.github/workflows/deploy-pages.yml` publishing to `https://pzol.github.io/diana/`).

## Build 5 — 2026-12-20

- Added tactile haptic feedback (`expo-haptics`) when swiping food items left to delete (selection tick on reveal, medium impact when crossing full-swipe delete threshold, and warning haptic on delete).

## Build 4 — 2026-12-20

- While entering food in Add Food, hides the bottom mode tabs, top hour rail, and expanded Meal Plate card—showing a compact inline `Log (N)` button on the same row as the search input—so the food results list gets maximum space above the keyboard.

## Build 3 — 2026-12-20

- Redesigned Diana 4x2 Home Screen Widget (deep slate surface, emerald calorie ring with target, color-coded rose/amber/sky macro progress bars, and separated rounded-square action tiles with highlighted emerald middle camera barcode scanner button) + fixed Android nested-modal conflict so tapping the widget barcode button opens the live camera scanner directly.
- Switching between servings and grams (`g`) is now supported when editing already-logged food items and saved frequent meal ingredients.

## Build 2 — 2026-12-20
- Copying items, hours, or full days to a future date or a future hour today automatically marks them as `planned` (1-tap confirm when eaten).
- Weight & Calorie Goal Planner in More → Targets: enter current weight, target weight, target date (with quick horizon presets), macro priority (High Protein, Balanced, Low Carb, High Carb), and activity level to calculate and apply daily calorie & macro goals, with a live Goal Plan card (pace, days remaining, and 7d EMA vs plan) on the Dashboard.
- Multi-word Polish food search including manufacturer and retailer names (e.g. `twaróg Piątnica`, `ciabatta lidl`, diacritic-insensitive) via Open Food Facts Search-a-licious, plus full-bleed dark layout on foldables and Android soft-keyboard avoidance in bottom/full sheets.
- Native 4x2 Home Screen Widget for Android (`AppWidgetProvider` with anti-aliased Canvas calorie ring) and iOS (SwiftUI WidgetKit `.systemMedium` extension) displaying today's eaten calories, Protein/Fat/Carbs progress, and quick-action deep links to Food Log, Barcode Scanner, and Add Food Search.

## Build 1 — 2026-12-20
- Initial MacroFactor-inspired calorie tracker (Diana): Dashboard with last-7d macros chart and daily calories + 7d EMA smoothed trend line, 5-slot bottom navigation (Dashboard, Food Log, center `+` Add Food button, Plan, More), dedicated Plan tab showing frequent & saved editable meals (with autocomplete ingredient search and camera barcode scanning) with use counts and quick Plan Today / Plan Tomorrow / Plan Whole Week buttons, hourly food timeline with horizontal day scrollbar on top and left-swipe delete with undo, empty-day frequent meal bundles with 1-tap plan & 1-tap confirm eaten, ±2h similar-time meal bundle suggestions inside the bottom-anchored food entry bar & live Meal Plate (with 1-tap Save Meal and camera EAN/UPC barcode scanner), recents-first food entry and quick calorie add, day-by-day calorie calendar, copy/move on the day and across days, and Polish food database backed by a local SQLite FTS5 mirror of Open Food Facts Poland (37,447 products).
