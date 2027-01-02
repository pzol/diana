# Changelog

## Build 79 — 2027-01-02

- Added **Surprise Meal Medals, Quarterly Seasons, Collector XP & Hidden Leagues**: whole meals now have a ~20% pity-curved chance to award contextual SVG medals (plus a guaranteed Day-1 *First Plate* starter medal and permanent Veteran Founder Seal), with quarterly seasonal albums, Bronze-to-Prismatic upgrades, permanent Vault, visible endless Collector XP across 5 pillars (Medals, Clean Eating Nutri-Score A/B, High-Fiber Days, Steps/Activity tiers, and opt-in Alcohol-Free Streak milestones), 15 hidden named leagues + endless *Ascendant* ranks, a live *"Fastest Ways to Earn XP"* Coach, 1-tap **Share this meal** from the Reveal Card, Fibonacci (`1d/3d/5d/8d/13d`) inactivity comeback nudges, cross-device sync, and a Settings toggle to opt out.
- Added **Remove photo** inside each photo's `•••` menu during multi-photo **AI Food Photo Review**, letting you drop an unwanted photo and its recognized items in one tap with a timed **Undo** bar to restore everything cleanly.
- Fixed Vercel production builds of the API by excluding test files and CLI scripts from the Next.js build TypeScript config (`apps/api/tsconfig.build.json`).
- Tuned **AI Food Photo** portion estimates to assume a typical single restaurant plate holds about `450–750 g` of food (up from `350–550 g`), so full bowls are no longer under-estimated.

## Build 78 — 2027-01-01

- Made **AI Food Photo** portion weights more realistic: the AI now estimates the whole plate's weight first and splits it across the items (keeping garnishes, sauces and dips small), and if a photo's food still adds up to more than `1500 g`, the weights are scaled down proportionally with a warning to check them.

## Build 77 — 2027-01-01

- Extended the Dashboard **Weight & Trend** chart and **Scale Weight** detail chart to **today** with a horizontal dotted **Carried forward** line from your last known `7d Trend (EMA)` weight whenever your latest weigh-in is older than today, keeping stats based solely on actual weigh-ins while aligning recent bowel-log dots up to today.
- Added tap-to-inspect **Macro Contributors** drill-down on the Dashboard **Macro Compliance** card: tap any macro header (**Protein**, **Fat**, **Carbs**, **Fiber**, or **Caloric Split %**) to see the ranked foods that contributed most across your active `7d` / `30d` / `90d` compliance window or for the currently selected day/week bar, with `% of intake`, `% of target`, log frequency, and a shortcut to open that day in the Food Log.
- Upgraded **AI Food Photo Review** for multi-photo meals: added per-photo dish scaling tucked behind a compact `•••` menu on each photo header (with live calorie subtotals, active scale badges, expanded `¼×`–`2×` presets, and custom `×…` multipliers), added swipe-to-delete with an **Undo** bar on individual recognized items, and made every photo thumbnail open the swipeable photo gallery.
- Fixed **AI Food Photo** missing alcohol values on alcoholic drinks (such as sangria, wine, beer, and cocktails) by requiring `alcohol` and `fiber` in the AI recognition schema and adding an automatic English/Polish `% ABV` fallback that populates alcohol grams and eliminates false macro mismatch warnings.

## Build 76 — 2026-12-31

- Added an optional **Body fat (%)** field whenever you log weight manually—both in the Quick Add **Log weight** sheet and in **More & Settings → Weight & Health Connect**—saving manual body fat % readings alongside your weigh-in (with automatic cloud sync and Dashboard trend tracking).

## Build 75 — 2026-12-31

- Upgraded **Food Log** location controls: added an inline **Log place** card and toggle inside the **Add Food** portion view (showing the detected or chosen venue with a quick picker before logging and per-item opt-out), added bulk **Change location** and **Remove location** actions to each hour's `•••` actions sheet, and made venue location pills on the timeline open directly in **Google Maps**.
- Added a **New Permission Available** next-launch onboarding sheet for upgrading users (and an opt-in **Log Food Location** card in Guided Onboarding **Set Once**) whenever a new OS permission is introduced—starting with **Location (When In Use)**, which activates **Log Food Location** immediately on grant and remembers dismissal so it never nags twice.
- Updated the internal `/diagnostics` dashboard (and `/api/diagnostics/summary`) to include not-logged-in users in the `Active Users` (`24h` / `30d` / `90d`) counts with a not-logged-in breakdown, and to display not-logged-in users with their user ID (`install_id` / `owner_id`) and `not logged in` label in `Recent Active Users (Last 10)`.
- Added opt-in **Food Log location tagging** powered by **Google Places**: enable **Log Food Location** in **More & Settings → Privacy & Diagnostics** to automatically tag today's eaten meals with the restaurant, cafe, or shop name on the **Food Log** timeline (hoisted onto the hour header when all items share a place, or shown per row when places differ), with an inline **Location** picker in the **Entry Edit Sheet** to switch nearby venues, search Google Places, pick quick **Home** / **Office** or custom labels, or remove a place (foreground-only, never shared with friends).
- Upgraded the Dashboard **Activity** card to highlight **Today's** steps and active burn in a full-width tappable hero tile (hiding the inline average tiles), and added a bottom drawer on tap showing `7D` / `30D` / `90D` complete-day averages alongside a scrollable daily log.

## Build 74 — 2026-12-31

- Added two new Home Screen widgets on iOS and Android alongside the existing widgets: **Diana Daily Summary** (three donuts side by side for **Activity** steps & active burn, **Calories**, and **Macros**, plus quick AI Snap, Barcode Scan, and Search shortcuts) and **Diana Calories & Steps** (a variation of **Diana Calories** with an inner steps progress ring inside the calorie donut), both refreshing automatically whenever Apple Health or Health Connect syncs.
- Added a frequency-ordered 4-step **Guided Onboarding** experience for new users (Welcome & Returning-User Sign-In restore → **Log Food** with AI Snap & Fast Log → **See Dashboard & Daily Target** with live macro preview → optional **Set Once** Apple Health / Health Connect sync, Smart Reminders, and Health Profiles & Allergens), upgraded **What's New** into a step-by-step guided release tour with **Try it** shortcuts (strictly user-facing mobile features only), and added **Guided Setup** and **What's New Tour** replay entries under **More & Settings**.

## Build 73 — 2026-12-31

- Added a **Top 10 User Session Patterns** section to the internal `/diagnostics` dashboard (and `/api/diagnostics/summary`) showing the most common multi-step user journeys across the selected `24h` / `30d` / `90d` window, with distinct user counts, session counts and shares, median total duration, and per-step median/average time with the slowest step highlighted.

## Build 72 — 2026-12-31

- Fixed the meal photo lightbox on wide screens and mixed portrait/landscape galleries so every photo is centered, landscape photos expand to use the full modal width, and swiping left or right works across the entire image area.
- Cleaned up populated **Food Log** hour headers by hiding the inline `? Check` health pill (keeping full health and allergen details inside **Meal insights**) and collapsing secondary hour actions (**Share**, **Save/Edit meal**, **Copy or move**, **Meal insights**, and **Delete**) into a compact `•••` menu beside the `+` button.
- Added individual food **Nutri-Score** badges (when Nutri-Score is enabled in Settings) both on each **Food Log** entry card beside the food name and in the **Entry Edit Sheet** hero card next to GI/GL pills (updating live as you edit portions or macros, and tappable to open the full Nutri-Score breakdown).
- Added individual meal sharing on the **Food Log** timeline (a Share button on every labeled meal header—such as AI-snapped meals, saved meals, and recipes—plus a Share button in multi-select mode), removed the separate photo thumbnail strip above meal entries, and upgraded tapping a multi-photo meal header to open a swipeable photo gallery with a photo count badge (`1 / N`, dots, and Prev/Next controls).
- Upgraded the Dashboard **This Week's Focus** card for Nutri-Score goals with an interactive Mon–Sun grade stamp strip (color-coded `A`–`E` tiles, highlighted target hits with a star accent, estimated `~` indicator, and wrapping per-meal grade dots underneath each day) plus a tappable inline **Day Spotlight** showing each meal's Nutri-Score chip and a direct **Breakdown ▸** link to Meal Insights.

## Build 71 — 2026-12-31

- Fixed a nested `<button>` error on Expo Web when scrolling down the **Food Log** timeline with a daily Nutri-Score badge (removing the red React error toast that covered the bottom tab bar) by rendering the summary card's score badges and scroll-to-top tap area as sibling controls while keeping the exact layout and full-height tap target.
- Expanded **Food Log** AI meal group headers with a photo into a full-row tap target (`44pt` tall) with a subtle photo-zoom cue so tapping anywhere on the thumbnail or meal title opens the full-size photo lightbox (while keeping non-photo meal labels static and disabling photo taps during multi-select).
- Upgraded the **AI Photo Review** header and edge states with a tappable `40×40` rounded meal photo thumbnail (`AI` badge) that opens an inline photo preview lightbox without losing edits, disabled whole-meal scale chips with `"Check an item to scale"` copy when zero items are checked, and a muted status pill (`5/5 max` or `0 credits`) when `+ Photo` is unavailable.
- Compacted **AI Photo Review** items into collapsible 1-line summary cards with a 1-tap **Edit** toggle (auto-expanding items with validation errors, macro warnings, or low confidence) so a full plate and the **+ Add Hidden Calories** chips fit cleanly on one screen, and added a meal photo thumbnail to single-photo Review, disabled portion scaling when 0 items are selected, and a muted `5/5 max` badge when the photo batch is full.
- Replaced misleading `"Offline · N queued"` / `"Sync error"` sync badges with honest **Local only · Sign in to back up** and **Session expired · Sign in** states (stopping unauthenticated and expired-session sync retry loops while keeping all local logs safely queued until you sign in), added in-sheet Google/Apple sign-in inside **AI Food Photo** (both at the auth gate and on expired-session preview/review recovery without dropping your Meal Plate or captured photos), and cleaned up **More & Settings → Account & Sync** with a full-width **Sync Now** button, a collapsed **Technical diagnostics** accordion, and a separated **Danger Zone** for deleting your account.
- Upgraded the post-save **Entry Edit Sheet** so you can expand **Edit Name & Macros** on AI and standard food entries to fix misidentified dish names or wrong calories/macros in place while keeping the linked AI photo and meal group, pick a new **Date** or **Hour** directly inline without detouring through **Move**, tap natural portion quick-chips or **Scale whole meal (N)** across all items in a meal group, and see a cleaner single-line hero header with allergen warnings tucked into the **Health & Allergies** tab.
- Upgraded **AI Photo Review** with a whole-meal portion scaler (`¼×`–`1.25×`) for shared plates, 1-tap **+ Add Hidden Calories** chips (`Olive Oil`, `Butter`, `Sauce`, and `+ Search`), inline validation for `0g` or blank item names instead of silently dropping rows, a confirmation dialog before **Retake** wipes photos/edits, a non-destructive **+ Photo** button to append extra photos without losing edits, and a tappable inline AI photo thumbnail on **Food Log** meal group headers.
- Added a daily **Nutri-Score B+** option (e.g. *"Hit Nutri-Score B+ on 5+ days"*) as a 3rd choice in **Weekly Review → Next Week's Focus** whenever Nutri-Score is enabled, with live mid-week progress on the Dashboard's **This Week's Focus** card and automatic Monday grading.
- Fixed the Dashboard **Alcohol** chart so the `EU ≤20g` / `20g (M)` / `10g (F)` reference labels render behind the bars and automatically flip to the unobstructed side of the chart instead of masking recent bars (e.g. a 28g bar appearing clipped below the 20g line).
- Fixed the `/diagnostics` AI Gateway Cost & Profit card to show **Avg Cost / Snap** (`$0.00432`) as the primary figure with total API cost underneath, added an **Images / $1 USD** tile showing how many snaps fit in $1 at the current average cost, and added the per-snap average to the **AI Cost** KPI card subtitle.
- Added automatic checks behind the scenes that stop updates from breaking syncing for older versions of Diana, losing saved data, or drifting from the app's colors and fonts (no visible change in the app).

## Build 70 — 2026-12-30

- Added remote **push notifications** (direct APNs on iOS and FCM HTTP v1 on Android) whenever someone sends you a friend invite, shares their live shopping list, or shares a meal directly in-app, so recipients get notified even when Diana is closed and tapping the notification opens Friends, Prep → Shopping, or the shared meal import screen directly.
- Added a long-press menu on the center **`+`** tab button (with subtle haptic feedback) opening a compact 2-column **Add** bottom sheet with quick access to every addable item across Diana — **Food Log** (Add food, AI photo, Barcode, Quick add, Custom food, Scan nutrition label), **Body & Health** (inline **Log weight** sheet and **Bowel movement** when enabled), and **Prep** (Shopping item, Saved meal, Recipe) — while keeping single-tap **`+`** unchanged.
- Added built-in API version negotiation across all mobile API calls (`dianaApiFetch` + `authedJsonClient`) and the server (`X-Diana-Api-Version` / `X-Diana-Required-Api-Version` with `426` enforcement) so features requiring a newer server show a clean plain-language message instead of random errors while remaining 100% backwards-compatible with older mobile builds and un-updated servers.
- Renamed the **Plan** bottom tab and screen header to **Prep** (keeping **Shopping**, **Library**, and **Recipes** inside).
- Fixed **Health Connect / Apple Health** automatic sync on app open and foreground resume so it runs immediately after local hydration (without waiting on server sync), uses a shorter 10-second foreground cooldown, and always updates the **Last synced** timestamp even when weight readings are unchanged.

## Build 69 — 2026-12-30

- Simplified **Plan → Shopping** to be strictly manual: stopped auto-importing planned Food Log meals into the shopping list, made deleting any shopping item (free-text, food-search, or added-meal ingredient — via swipe-left or `•••`) permanently delete it with faithful **Undo** instead of hiding it under `HIDDEN BY YOU` or `NO LONGER NEEDED`, and fixed **By meal** view so food-search added items appear inside **Extras & added items**.
- Replaced the 14-day vertical list when adding a meal from **Plan → Library** or **Plan → Recipes** with a compact **calendar bottom sheet** featuring **Today** / **Tomorrow** quick-select pills, a full Monday–Sunday month grid with month navigation, logged/planned day dots with calorie hints, and a clear **Add to `<Day>`** confirmation button.
- Updated the **Plan → Shopping** header card to show a tappable shared-status pill on the left (`Shared with <name>`, `Shared with N people`, `Shared · pending <name>`, or `Shared by <owner>` in collaborator view) and aligned the **Share** / **Export text** button to the right.
- Added bidirectional swipe actions to active **Plan → Shopping** items in both **By aisle** and **By meal** views (personal and shared collaborator lists): swipe right to mark **Done** (or **Undo** when already checked) and swipe left to **Delete** (removing standalone/manual items immediately with timed **Undo**, or opening the meal-aware removal breakdown for meal-linked items).
- Grouped **Food Log** entries within each hour by meal label so the meal badge appears once on top of its entries instead of repeating inside every item card.
- Consolidated the **Food Log** top bars into one compact header bar (date heading + inline **Today** jump chip on non-today dates, **Calendar**, and a **`•••` Day actions** sheet housing **What should I eat?**, **Select entries**, **Copy entire day**, **Log bowel movement**, and **Switch food log**) and simplified the read-only friend log view into a single tinted header bar with `< Date >` stepping, **Copy day**, and 1-tap **My log**.
- Surfaced existing Diana friends first in **Plan → Shopping → Share** (`SUGGESTED FRIENDS`) so signed-in users can invite friends to permanent live shopping-list sharing with 1 tap (backed by backwards-compatible friend-ID invites and active-friend deduplication) before falling back to inviting by email.
- Added **in-app notifications** (global top banner across all tabs plus **More** and **Plan** tab badges) whenever someone sends you a friend invite, shares a shopping list with you, or shares a meal with you directly in-app, and added a friends-first **Share meal** sheet to **Food Log** and **Plan → Library** so tapping a shared-meal notification opens the standard meal import/confirm screen.

## Build 68 — 2026-12-30

- Dropped the weekly meal planner (**Week**, **My plans**, **Fit to goal**, and plan drafts) and streamlined the **Plan** tab into three direct top-level tabs — **Shopping**, **Library**, and **Recipes** — with standalone shopping list copy, direct Library-to-Food-Log day adding, and full backwards compatibility for existing planned entries and shared shopping lists.
- Added 1-tap **Share friend invite link** in **More & Settings → Friends** (minting a single-use, 7-day invite link via the native OS share sheet with a web redirect page to `diana://friends/invite/<token>` and deep-link acceptance screen for **Accept & share my food log** or **Accept (view only)**), plus clean plain-language error messages when an API endpoint returns an HTML error page.

## Build 67 — 2026-12-30

- Added **Friends** management under **More & Settings → Account & Sync → Friends** (registered-user email invites with confirmation, unregistered OS-share fallback, incoming/outgoing invite actions, per-friend **Can see my food log** switches, and full account-deletion cleanup) plus a read-only **Food Log** friend switcher (`My log` | `<Friend>'s log`) with consumed-only macro totals, planned-item badges, and 1-tap copying of single items (with live gram scaling), whole meals, or full days into your own log with **View** and **Undo**.
- Replaced the top shortcut icon on the **Diana Calories** home-screen widget (Android & iOS) with an **AI Snap** sparkle button that deep-links (`diana://add-food?aiSnap=1`) straight into the AI food photo camera, while keeping the calorie ring and macro summary area linked to **Food Log**.

## Build 66 — 2026-12-30

- Added a visible **Change** pill on unlocked meal cards in **Plan → Week** so editing or swapping a planned meal is immediately discoverable.
- Upgraded **Plan → Shopping** with dual **By aisle** and **By meal** views, normal food-search and barcode item addition (with pack/serving stepping, duplicate/already-bought reopen warnings, keep-open multi-item Undo, and a pinned custom-item fallback), separate **+ Add meal** breakdown for Recipes, Saved Meals, and Frequent Meals (`Batches | Servings` scaling and pre-ticked ingredient checkboxes), fast **Already have it** and meal-aware item removal (with merged planned + added split choice and 1-tap restore), and permanent live shopping-list sharing with registered Diana users (pending invite acceptance, global check-offs with actor attribution, owner-locked date ranges, collaborator view parity, and offline queue sync).

## Build 65 — 2026-12-30

- Expanded the bundled Polish staples catalog with **20 common fresh fruits** (`ananas`, `mango`, `kiwi`, `grejpfrut`, `cytryna`, `limonka`, `granat`, `arbuz`, `melon`, `gruszka`, `brzoskwinia`, `nektarynka`, `śliwka`, `morela`, `czereśnie`, `wiśnie`, `jeżyny`, `porzeczki`, `agrest`, and `jagody`, alongside existing `pomelo`) with full macros, fiber, sugars, GI, Polish household servings, and **13 specialised studio food tiles** wired into food search, timeline thumbnails, and Nutri-Score pairing suggestions.
- Simplified the **Plan** tab around **My plans** and **Week** (alongside **Shopping** and **Library**): brand-new users now land on a 1-tap complete starter week sized to their calorie goal, tapping the week pill opens **My plans** (`This week`, `Upcoming`, `Recently used`, 7-day **Recently deleted** with safe **Restore**, clean **Use again** that never copies one-off restaurant skips, and **+ New plan**), tapping any meal or empty slot opens one **Unified Meal Sheet** with explicit **Save** / **Discard** / **Skip** / portion / search / meal-time controls, first-time commits open a guided **Your week is planned** screen jumping straight to the first meal in **Food Log**, **Remove or delete…** cleanly separates keeping a plan vs. deleting it with its uneaten Food Log entries, **Food Log** marks plan entries with a single `From plan` tag and hides `Mark eaten` on future days, and **Library** uses a single **+ Add** upcoming-day picker without creating surprise plans.
- Redesigned the **Meal Insights** detail sheet (`MealInsightsSheet`) with a pinned compact Nutri-Score / GI / GL hero card, tappable allergen and health signal chips, a two-tab split (**Nutrition & GI** and **Health & Allergies** with an attention counter), context-aware initial tab selection when tapping a meal's Health, Nutri-Score, or GI/GL pill on **Food Log** or **Plan**, and a single contextual settings footer button.
- Added whole-meal deletion on the **Food Log** timeline via a **Delete meal** (`trash`) button in each populated hour header and a left-swipe gesture on the meal summary bar, with confirmation for multi-item meals, immediate deletion for single-item hours, and timed **Undo** recovery restoring all items, orphaned meal photos, and linked weekly-plan slots.
- Added the **Shopping** tab under **Plan** (`Week` | `Shopping` | `Library`) with an automatic aisle-grouped grocery list built from the active weekly plan and manually planned meals, editable date ranges (`Mon → Sun` for future weeks, `Today → Sun` for the current week, and twice-weekly ranges with carry-over), `quantityAcquired` delta tracking (`Need +X g more`, `X g spare`, `No longer needed`, and 0 false spare when eating meals after shopping), raw vs. cooked separation, per-recipe batch rounding (`Round up to N batches`), remembered aisle moves, manual household items, and 1-tap plain-text **Share**.
- Sorted the **Quick Plan Frequent Meals** list on the **Food Log** timeline chronologically by typical meal time (breaking same-hour ties by frequency, saved status, recency, and title).
- Redesigned the **Plan** tab into a 3-segment weekly meal planner (**Week** | **Shopping** | **Library**) with a persistent Mon–Sun plan, **Start** and **Repeat** sheets (`Repeat last plan`, `Copy last week's log`, `Seed from top frequent meals`, or `Build from scratch`, with exclusive M–S day toggles and up to 2 meals per slot), per-day `dayBudgets` calorie ceilings, safe slot-based **Add to Food Log** + **Undo** (protecting eaten meals, past days, and manually planned entries), an explicit **Fit to goal** scaling preview (locked breakfast default, once-solved repeated lunch, dinner daily deltas, `0.8×–1.25×` ceiling-biased cap, and countable-fixed ingredient scaling), and unified **Library** routing.
- Fixed Android voice dictation (microphone) failing on Android 12+ and first-time permission prompts: `DianaSpeechModule` now prefers the standard Android `SpeechRecognizer` without forcing offline-only mode (with automatic fallback between standard, on-device, and default-locale recognition), no longer aborts dictation when the Android runtime permission dialog pauses the app, omits non-standard JS `Intl` locale overrides on Android, and surfaces `ERROR_CLIENT` failures cleanly instead of silently swallowing them.
- Added **Often logged with** and **Boost Nutri-Score** photo-on-left responsive quick-add pairing cards (1-column on phones, 2-column on wide/foldable screens, with 1-tap `+` staging and live Meal Nutri-Score updates) to both the **Add Food** portion screen and the expanded **Meal Plate** drawer, plus studio food thumbnails across the **Food Log** timeline, **Edit Entry**, and **Add Food** search/portion views — powered by a new 3-layer food ontology and pairing graph (canonical culinary concepts + `PAIRS_WITH` / `SUBSTITUTE_FOR` / `IS_A` edges bundled offline and overlaid via libSQL/Turso `GET /api/foods/graph`, on-device personal co-logging history, live Nutri-Score + allergen/trace simulation, and 56 bundled studio WebP food concept tiles).
- Added multi-photo **AI Food Photo** capture and gallery multi-select (up to 5 photos per batch): snap multiple dishes into an in-camera tray or pick several photos from the gallery at once, view each photo stacked one after another with its own **Remove** button, independent **Optional context note**, and per-photo voice dictation, analyze them sequentially with partial-failure retry and inline credit top-up recovery, and log all recognized items together with each dish linked to its own stored photo.
- Added downscaled **AI Food Photo** storage and cross-device sync: logging an AI-snapped meal now saves a compact copy (`≤ 480 px` JPEG) shared across its logged items, displays deduplicated thumbnails on the **Food Log** timeline and an expandable preview with **Remove photo** in **Edit Entry**, preserves photos on delete **Undo** and cleans them up when entries or accounts are deleted, and adds a **Store AI Food Photos** opt-out toggle plus **Delete All** under **More & Settings → Privacy & Diagnostics**.

## Build 64 — 2026-12-29

- Added remaining **AI Credits** directly below the **Ask AI (1 credit)** button on the **AI Food Photo** screen (with low-credit warning and inline **Request more** link), replaced the dead-end "Coming soon" placeholders in the 0-credit screen and **More & Settings → AI Credits** with a 1-tap **Request More Credits** flow (`+50` / `+100` / `+200` + optional note, persisted pending status, and **Refresh Balance**), and added a CSRF-protected 1-click **Pending AI Credit Requests** approval panel to `/diagnostics`.
- Redesigned the **Add Food** portion screen (`AddFoodSheet`) to match the compact logged-entry details sheet (`EntryEditSheet`), with a pinned summary hero card, tappable allergen and health warning chips, a two-tab split (**Portion** and **Health & Allergies** with an attention counter), keyboard- and focus-aware hero collapse across mobile and web, and a pinned **Add to Meal Plate / Log** footer across both tabs.
- Improved offline UX and diagnostics across mobile: added a YouTube-style global offline/online connectivity banner (`No internet connection` / `Back online`), cached **AI Credits** locally with a calm offline warning and automatic refresh on reconnect, gated **Account & Server Sync** and **Update Food Database** on live connectivity with explicit update feedback, added a **System Permissions** audit and re-request card under **More & Settings → Privacy & Diagnostics**, and removed the duplicate **CSV** download/import buttons from **Plan → Recipes** (keeping Recipe CSV under **More & Settings → Import, Export & Data**).

## Build 63 — 2026-12-29

- Moved **Bowel Log CSV** export from **More & Settings → Optional Trackers** into **More & Settings → Import / Export CSV** (and updated settings search to point there).

## Build 62 — 2026-12-29

- Added a **Bowel Log Over Time** detail drawer (opened by tapping **Total / Avg ↗** on the Dashboard **Bowel** card) with `7D / 30D / 90D / ALL` history, tap-to-edit rows, and 1-tap inline delete with **Undo**, plus a past-date stepper and quick-pick pills (`Today`, `Yesterday`, `2d ago`) in **Log bowel movement** and contextual past-day **+ Log** buttons in the Bowel chart inspector and calendar heatmap.
- Added tap-to-dictate voice input (using native iOS/Android speech recognition preferring on-device recognition when available, with Web Speech fallback) to the **AI Food Photo** post-snap **Optional context note** (append mode) and the **Add Food** bottom search bar (replace mode with live search updates, silence auto-stop, and automatic stop on manual edits or navigation).
- Renamed the **Preferences** settings subscreen (housing Alcohol and Bowel tracking) to **Optional Trackers** across **More & Settings**, settings search, and Dashboard card status badges.
- Added a bottom row of brown bowel-log dots along the baseline of the **Scale Weight Over Time** sheet and Dashboard **Weight & Trend** chart when bowel tracking is enabled (standard brown dot for 1 log, halo ring for 2+ logs on the same day, scaled by days per pixel to stay legible across `7D`–`90D` windows, and hidden when no bowel logs fall in the chart range).
- Changed the Dashboard **Bowel** trend card to default to the `30d` window (matching **Alcohol** and **Activity**).
- Removed the duplicate **Export CSV** button from the Dashboard **Bowel** card (bowel CSV export remains available in **More & Settings → Preferences**).
- Added a **Dashboard** settings screen (**More & Settings → Dashboard**) to toggle individual Dashboard cards on or off, drag-to-reorder their vertical layout (with haptic feedback, accessible move-up/down buttons, and a **Reset** action), sync layout preferences across devices, and show a **Customize Dashboard** empty-state shortcut if no cards are shown (while keeping **Weekly Check-In** pinned at the top whenever due).
- Added a pull-down search bar on **More & Settings** to search across all 10 settings subscreens and individual toggles, pickers, and actions (revealed by pulling down at the top of the screen or tapping the header search icon, with **Enter** opening the top-ranked match directly and **Cancel** collapsing back to the hub).
- Patched dependency security alerts: updated `node-forge` to 1.6.0 (used by Expo code signing) and upgraded the API test runner to Vitest 4.1.12, which drops the vulnerable `tinypool` and `@vitest/mocker` versions.
- Fixed developer tooling on Windows: the repository now checks out with LF line endings everywhere (so spec gates, spec indexes and Prettier behave the same as on macOS), and the workspace typecheck/lint runner and `worktree:start` can launch `npm` on Windows; an API database test no longer fails on Windows while cleaning up its locked temp file.

## Build 61 — 2026-12-29

- Added opt-in **Bowel Tracking** (**More & Settings → Preferences → Enable bowel tracking**, off by default) with 1-tap Bristol Stool Scale (`1–7`) quick check-in and auto-expiring **Undo** on the Dashboard, an Alcohol-style `7d / 30d / 90d` daily **Bowel** bar chart with quick delete, a GitHub-style `3M / 6M / 1Y / ALL` **Bowel Calendar** heatmap sheet, discreet inline Timeline pills and a 2-tap log/edit/delete sheet, 24h fiber context, live 2+ day gap scale-weight correlation on **Weight Trend** (without altering TDEE), cross-device sync, and doctor-ready CSV export.
- Moved the **Health & Allergies** section to the bottom of the **Meal Insights** sheet and the **Add Food** portion card so nutrition scores, glycemic breakdown, and serving/quantity controls stay at the top.
- Updated the Diana app icon and web favicon to the new **Macro Ring D** design (a dimensional white stem paired with a three-segment emerald, amber, and coral macro arc on deep charcoal-slate).
- Added six selectable **Color themes** (**Emerald** default, **Indigo & Blaze**, **Koiai & Ake**, **Wreath & Wood**, **Fir & Bonfire**, and **Obsidian & Koi**) under **More & Settings → Appearance**, each with dedicated WCAG-verified Light and Dark palettes, live instant switching, and local persistence alongside System / Light / Dark mode.
- Added a post-snap photo preview and context step to **AI Food Photo** so snapping a photo (**Snap Photo**) or picking from **Gallery** shows the full uncropped photo and an **Optional context note** input before you tap **Ask AI (1 credit)**, with **Retake** / **Gallery** actions and preserved photo context on recoverable retries.
- Redesigned the logged food editor (`EntryEditSheet`) into a compact, zero-scroll default layout with a pinned summary hero card, a wrapping row of tappable allergen and health signal chips, a two-tab split (**Edit Entry** and **Health & Allergies** with an attention counter), and a single compact row for optional Fiber, Alcohol, and GI inputs.

## Build 60 — 2026-12-28

- Added live **Health & Allergies** suitability badges, allergen/celiac warnings (`Contains`, `May contain / Traces`, `Unverified — check label`), per-profile drivers, and instant swap/pairing recommendations to individual food views — the logged food editor (`EntryEditSheet`), food portion picker (`AddFoodSheet`), and barcode scanner preview (`BarcodeScannerSheet`) — updating live as you adjust portions, fiber, alcohol, or GI whenever at least one Health Profile or Allergy is enabled.

## Build 59 — 2026-12-28

- Added official EU / WHO Europe and EFSA nutrition reference indicators to the Dashboard: the **Alcohol** card now shows dashed EU low-risk reference line(s) (`≤10 g/d` women / `≤20 g/d` men) on the bar chart, status badges on the **Avg** and **Alcohol-free days** tiles (`≥2 alcohol-free d/wk`), and a WHO/EU no-safe-level footnote, while the **Macro Compliance** chart adds EFSA **Carbs (`45–60% E%`)** and **Fiber (`≥25 g/d`)** comparison pills, a secondary `25 g` EFSA reference line on Fiber when personal targets differ, and EFSA legend notes.
- Added opt-in **Health & Allergies** meal guidance under **More & Settings → Health & Allergies** with toggleable **Health Profiles** (**Hashimoto's**, **Insulin Resistance**, **IBS / Low-FODMAP**, **Hypertension / Heart**, and **Celiac**) and **10 Allergies & Sensitivities** (synced across devices, all off by default), compact roll-up suitability/allergen badges on logged meals (Food Log & Plan), instant offline rule-based drivers and swap/pairing recommendations inside the **Meal Insights** sheet (with a prominent non-medical disclaimer), and Open Food Facts `NOVA` / allergen / trace / ingredient classification alongside curated Polish staple tagging.
- Added an interactive GitHub-style **Alcohol Calendar** heatmap popup when tapping the **Longest streak** tile on the Dashboard **Alcohol** card (`3M · 6M · 1Y · ALL` horizontally scrollable Mon–Sun grid with intensity tiers for drinking days, alcohol-free and unlogged indicators, monthly & yearly alcohol averages, tap-to-inspect day details with **Open Day**, and a shortcut to edit the streak start date).
- Added an always-accessible **This Week's Focus** live progress card (for protein days, average steps, logged days, or fat-cap days) and a compact **Weekly Review · Open** re-entry card on the Dashboard so dismissing or claiming the weekly recap never strands you or hides your locked weekly focus, plus monotonic cross-device sync for weekly review claims, focuses, and dismissals.
- Switched meal badges on the **Food Log** hourly headers and **Plan** meals from Glycemic Index (`GI`) to portion-scaled Glycemic Load (`GL`) when glycemic display is enabled, matching the daily `GL` summary pill while keeping both `GI` and `GL` inside the Meal Insights breakdown sheet.
- Displayed inline alcohol content (`Alc Xg`) directly on food search rows, recipes, frequent meal bundles, and the Meal Plate summary in **Add Food**, expanded alcohol coverage across the bundled offline Polish food database (`foods-pl.db`), Open Food Facts, and FatSecret API results, and extended the server-side nutrient backfill to populate missing alcohol amounts on historical alcoholic drink logs.
- Scoped the Dashboard **Longest alcohol-free streak** to start automatically from the first recorded alcoholic drink (preventing pre-tracking history from inflating the streak), with an optional synced custom **Alcohol streak start date** editable from the streak tile and **More & Settings → Preferences**.
- Added the all-time **Longest alcohol-free streak** tile to the Dashboard **Alcohol** card (in a 2×2 summary grid alongside window total, daily average, and window alcohol-free days).

## Build 58 — 2026-12-28

- Upgraded **Weekly Review** into a full weekly reward & coaching recap with a Hero Payoff card celebrating logging streak milestones and claimable **Weekly Stamps**, target-line + tap-to-inspect 7-day calorie bars, a **"1 Lever for Next Week"** coaching card with top fat drivers, Week-over-Week deltas and **Personal Best / Goal Pace** callouts, a **"Next Week's Focus"** mini-quest loop graded next Monday, a dynamic Monday morning **Weekly Review** local notification deep-linking straight into the recap, and an opt-in **Global Consistency Board** ranked strictly by habits (**Streak**, **Weekly Macro %**, and **7/7 Weeks**) with server-confirmed opt-out and automatic account-deletion cleanup.
- Combined the separate meal/day **Nutri-Score** and **Glycemic Index / Load** popups into one unified **Meal Insights** bottom sheet with plain-language **Why this score** drivers (what helps and what pulls the score down), practical explanations of how Low/Med/High Glycemic Load affects energy and hunger, directional target hints on every score pillar, consolidated data-confidence notes, and a single **Nutrition & GI settings** shortcut.
- Added an interactive **Scale Weight Over Time** popout sheet from the Dashboard **Scale Weight** tile (`7D / 30D / 90D / ALL` trend chart, window **Low / High / Avg / Change** summary, recent weigh-ins table with per-reading deltas and source, and quick access to weight/health sync), and updated **Body Fat % Over Time** to share the same layout.
- Added a compact **Log** button next to **Add to Meal Plate** on the food portion sheet so single items can be logged directly without going through the Meal Plate.
- Added the expected weight for today (e.g. `Expected today 85.6 kg (4%)`) to the Dashboard **Calorie & Weight Goal Plan** progress bar caption alongside the expected progress percentage.
- Added an opt-in **FatSecret (online)** food database toggle (default off, synced across devices) under **More & Settings → Food Database**, backed by server-side FatSecret Platform API OAuth 2.0 `client_credentials` proxying, caching, rate limiting, and per-100g + household serving normalization across food search, meal editing, and barcode lookup.

## Build 57 — 2026-12-27

- Added first-class **My Recipes** (MacroFactor & Fitatu style) with cooked-weight yield adjustment, non-destructive batch & anchor-ingredient scaling, single-entry and explode-ingredients logging, and **Pizza & Bread Baker's Mode** (baker's percentages with live dough ball count, dough ball size, total flour, hydration %, **Poolish / Biga / Sourdough Levain** Stage 1 & Stage 2 splits, lossless **IDY / ADY / Fresh** yeast conversion, per-pizza & whole-batch toppings, 4 starter templates, and 11 curated Polish baking staples), plus lossless **Recipe CSV Import/Export** (supporting Diana CSV, MacroFactor Recipes CSV, and simple spreadsheet CSVs) and backwards-compatible `"recipe"` sync.
- Added first-class **Alcohol** tracking (`g` of pure ethanol at `7 kcal/g`, plus `10 g / 14 g / 8 g` standard drinks) across AI Food Photo recognition (eliminating false macro-math warnings on alcoholic drinks), individual food views, entry editing, custom foods, dynamic Food Log summary strips, Stacked Macro Compliance energy splits, a dedicated **Alcohol** trend graph below Macros on the Dashboard, Weekly Review, MacroFactor CSV export/import, MCP day summaries, 26 curated alcoholic beverage staples, and a backfilled Polish food database (`foods-pl.db`), plus a new **More & Settings → Preferences** screen where alcohol display can be toggled off while preserving stored data and `7 kcal/g` calorie checks.
- Added color-coded **Glycemic Index (GI)** and live portion-scaled **Glycemic Load (GL)** across individual food views (`AddFoodSheet`, `BarcodeScannerSheet`, `AiFoodPhotoSheet`, and `EntryEditSheet`), meal groups on the Food Log timeline, Saved Meals in **Plan**, and the Food Log daily summary bar — backed by curated GI values on all 120 Polish staples, optional custom/overlay/AI values, a deterministic `~GI` fallback estimator for packaged foods, tappable meal & daily **Glycemic Breakdown** sheets, and a synced **Show Glycemic Index (GI / GL)** toggle in **More & Settings → Food Database**.

## Build 56 — 2026-12-27

- Added Android 12+ exact-alarm support (`SCHEDULE_EXACT_ALARM` + **Exact Timing** status and settings shortcut in **Reminders & Notifications**, with automatic re-registration on permission changes) and an **Upcoming Scheduled** card showing the next queued local reminders on iOS and Android.

## Build 55 — 2026-12-27

- Added an **Other meal** / **Pick** sheet to empty inferred Food Log meal rows so you can copy any eaten meal from the previous day (even when yesterday's schedule shifted or you want a different meal) with 1-tap copy and timed Undo.
- Renamed **Polish Food Database** to **Food Database** in Settings and added an opt-in **Open Food Facts US (online)** toggle (default off, synced across devices) to search US supermarket products (`OFF US`) and UPC barcodes alongside the Polish catalog.
- Added server-side collection of unrecognised barcode lookups (with automatic cleanup when a barcode is recognised or added to Diana's curated food overlay) and an **Unrecognised Barcodes** KPI card and ranked table on the internal `/diagnostics` dashboard.

## Build 54 — 2026-12-27

- Added an inline **Copy from yesterday?** (or previous day) prompt on empty Food Log timeline rows at your inferred usual meal hours, previewing the matched meal and calories with 1-tap copy and timed Undo.
- Added live-scaled extended nutrients (**Fiber**, **Sugars**, **Sat. fat**, and **Salt**) to individual food views — the logged entry editor, the food portion picker (including per-100g values), and the barcode scanner preview — omitting unknown fields and falling back to local food catalogs for older entries.
- Added first-class daily **Fiber** tracking across Goal Plan (auto-default `14 g / 1,000 kcal`, editable), Food Log summary bar & timeline, entry editing, Macro Compliance trends, **What Should I Eat?** (`High Fiber` filter), AI Food Photo Recognition, and MacroFactor CSV export/import, and rebuilt the Polish Open Food Facts catalog (`39,563` products) with `fiber`, `sugars`, `saturated fat`, and `salt` (100% fiber coverage).
- Added an **AI Credits** item under **Account & Sync** in **More & Settings** with a dedicated subscreen showing your remaining credit balance, last-7-days daily usage breakdown, and a coming-soon **Buy Credits** placeholder.

## Build 53 — 2026-12-27

- Added a persistent **Curated Diana Food SQL Overlay** (`curated_foods` table in libSQL/Turso, `GET /api/foods/curated` with `ETag`/`304`, and `npm run db:curated-foods` CLI) synced and cached on-device so Diana-curated foods and barcode fixes rank ahead of bundled staples and Open Food Facts without requiring a new app build.
- Added an opt-in **Use AI (Free)** fallback to **Scan Nutrition Label** whenever on-device OCR confidence is not high (`medium` or `low`), letting signed-in users read tricky Polish & EU nutrition labels via AI for **0 AI credits** (with explicit privacy disclosure, immediate photo disposal, per-account daily rate limiting, and separate per-feature cost tracking on `/diagnostics`).
- Fixed **Active Users** counts on the internal `/diagnostics` dashboard to count distinct signed-in accounts separately from anonymous **installs** (shown as a sub-label on the 24h / 30d / 90d KPI cards), and fixed a mobile analytics cold-start race that could flush events before the persisted `install_id` finished loading.
- Added **Mandarynka (bez skórki)** and **Pomelo (miąższ)** to the bundled Polish food staples catalog so fresh fruit searches find them directly instead of only matching flavored yogurts, juices, or beers.
- Expanded **Usual-Hour Meal Nudge** auto-inference from 2 to up to **3** typical meal hours (e.g. breakfast, lunch, and dinner, `≥ 3h` apart and logged on at least 25% of days) so midday meals are no longer dropped.

## Build 52 — 2026-12-27

- Added a **Gallery** photo picker (`expo-image-picker`) to **Snap Food Photo** (alongside the camera shutter, on the camera-permission fallback card, and on retry) so you can analyze existing meal photos from your photo library through the same 768 px downscaling, credit, and editable macro review flow.

## Build 51 — 2026-12-27

- Added a daily **Nutri-Score (`A`–`E`)** badge to the Food Log day summary bar (both expanded and sticky compact views) that computes the day's overall grade across eaten entries and opens the full pillar breakdown sheet on tap.

## Build 50 — 2026-12-27

- Added **Weekly Check-In** on the Dashboard to review your 7-day intake, weight trend, and Dynamic TDEE shift once a week and accept or keep adaptive calorie and macro target updates (capped at ±150 kcal/week), synced across devices and configurable in **Goal Plan & Macros**.
- Added smart on-device **Reminders & Notifications** (`expo-notifications`, no remote push) with a dedicated **More & Settings → Reminders & Notifications** screen (including a **Send Test Notification** button), quiet hours, and four adherence-neutral reminders (**Weekly Check-In**, **Usual-Hour Meal Nudge** that suggests your last logged meal for that window and suppresses on fasting days, today-only **Evening Close-Out** for half-logged days, and **Morning Weigh-In**).
- Added **Day-of-Week Calorie Shifting** (**Even**, **Higher Weekends**, or **Custom** with protein anchored and an exact 7-day weekly total) across Food Log, What Should I Eat?, Macro Compliance, Dashboard, Calendar, Widgets, Live Activity, and MCP, plus a browsable **Your Week in Review** summary card and sheet on the Dashboard.
- Added a **Recoverable Logging Streak** counter (with **Fasting** and **Partially Logged** days exempt, a today grace rule, and 1-tap gap recovery) on the Dashboard and Calendar headers, plus a new **Diana Logging Streak** Home Screen Widget for iOS and Android.
- Added an idempotent server-side nutrient backfill CLI (`npm run db:backfill-nutrients`, dry-run by default with `--apply`, `--owner`, and `--remote-off`) that populates missing fiber, sugars, saturated fat, and salt on synced food entries, saved meals, and custom foods from curated Polish staples and Open Food Facts, with optimistic concurrency and automatic client resync stamping.
- Added **AI Food Photo Recognition** (**Snap Food Photo** in **Add Food**) powered by a server-side Google Gemini gateway (`gemini-4-hydrogen`), client-side 768 px image downscaling to save input tokens, an editable itemized review sheet (weight, name, kcal/P/F/C with live Atwater checks), server-enforced AI credits (**100 free starter credits** per signed-in account, 1 credit per snap with automatic refund on upstream errors), and automatic **AI Cost**, **AI Net Profit**, and unit-economics counters on the internal `/diagnostics` dashboard.

## Build 49 — 2026-12-27

- Added a **Recent Active Users (Last 10)** table showing signed-in users' emails, auth provider, and last active timestamp on the internal `/diagnostics` dashboard and `GET /api/diagnostics/summary`, while keeping mobile analytics and telemetry ingestion strictly anonymous.

## Build 48 — 2026-12-27

- Added automatic **A–E Meal Nutri-Score** badges on Saved Meals in **Plan** and meal groups on the **Food Log** timeline with a tap-to-view pillar breakdown sheet, a synced scoring system selector in **More & Settings → Polish Food Database** (**Satiety / Macro-NRF** default, **Nutri-Score 2023 (EU)**, or **Off**), and automatic fiber, sugars, saturated fat, and salt population from curated Polish staples, Open Food Facts, Nutrition Label OCR, and optional custom-food fields.
- Fixed missing inner padding in bottom sheets (**What Should I Eat?**, **Daily Burn Over Time**, **Body Fat % Over Time**, and **What's New**) so cards and controls are no longer flush against the sheet edges.
- Fixed the startup **Add Apple Health / Health Connect Permissions** popup getting swallowed on iOS when **What's New** opens on a new build, and only mark missing permissions dismissed after you tap **Not Now** or **Add Permissions**.
- Updated `scripts/release-ios.mjs` (`npm run ios:testflight`) to automatically wait for TestFlight processing, populate **What to Test** notes from `CHANGELOG.md`, attach the build to the external **Beta Testers** group (`https://testflight.apple.com/join/hFrezf6u`), and submit for Beta App Review when required.

## Build 47 — 2026-12-27

- Fixed iOS TestFlight releases dropping `com.apple.developer.healthkit`, Sign in with Apple, and App Groups entitlements during archive/export, and added an automated entitlement check to `scripts/release-ios.mjs` before TestFlight upload.
- Wired native Apple Health and Health Connect permission/sync errors into diagnostics error reporting so they appear under **Recent Errors** in `/diagnostics`.

## Build 46 — 2026-12-27

- Added optional Health Connect (Android) and Apple Health (iOS) daily steps and active calories reading, a new Dashboard **Activity** panel (`7D` / `30D` / `90D`, defaulting to `30D`) with steps bars and an active-calorie line overlay, a one-tap Health calibration chip under **Activity Level** on **Goal Plan & Macros**, per-metric 14-day averages in **Weight & Health Connect** settings, and a one-time startup popup when optional Health permissions are missing.

## Build 45 — 2026-12-27

- Added privacy-safe mobile usage analytics and crash/diagnostics reporting stored on your local Diana server (`POST /api/analytics/events`, `POST /api/diagnostics/telemetry`), an internal-only server usage dashboard (`GET /diagnostics` with 24h/30d/90d active users, most-used and unused features, recent errors, and slow spans), and independent **Usage Analytics** and **Error & Crash Reporting** opt-out toggles under **More & Settings → Privacy & Diagnostics**.
- Added daily step-count hints (`<5k`, `5–8k`, `8–12k`, `12k+` steps/day) to the **Activity Level** selector on **Goal Plan & Macros**.

## Build 44 — 2026-12-27

- Reorganized **More & Settings** into a compact single-viewport hub with five dedicated subscreens (**Account & Server Sync**, **Weight & Health Connect**, **Appearance & Display**, **Polish Food Database**, and **Import, Export & Data**), removed **Seed Sample PL Days**, moved a unified **Goal Plan & Macros** screen (with week presets plus **Presets**, **By %**, and **Custom (g)** macro modes) behind Dashboard **Edit** / **Plan**, and added a live plan progress indicator (status badge, progress bar with expected-by-today marker, pace, and projected finish date) to the Dashboard Goal Plan card.

## Build 43 — 2026-12-27

- Fixed Apple Health on iOS staying stuck disabled with "Weight read permission was not granted" when weight read access is already granted: HealthKit now probes readable samples, remembers completed authorization prompts, and surfaces real HealthKit errors instead of masking them as missing permissions.

## Build 42 — 2026-12-27

- Enabled the Sign in with Apple capability on `app.diana.calories` and rebuilt the iOS TestFlight package with the updated App Store provisioning profile.
- Updated Dashboard **Calories & 7d EMA** to use the same `7D` / `30D` / `90D` range selector as **Macro Compliance** (with 90-day bar sizing and spaced date labels) and defaulted both Dashboard charts to `30D` / `30d`.

## Build 41 — 2026-12-27

- Added in-app **Delete Account** in **More & Settings** with typed `DELETE` confirmation, crash-safe local device wipe, and `DELETE /api/auth/account` to permanently erase your bound account, sessions, MCP OAuth tokens, shared meals, and cloud-synced history (with deleted-owner tombstone protection).
- Updated Dashboard **Macro Compliance** (`7d`, `30d`, `90d`) to calculate per-macro and overall compliance percentages from cumulative grams eaten across logged days rather than counting how many individual days hit the target band, with row pill colors aligned to each macro's target band.
- Added native Sign in with Apple on iOS alongside Google Sign-In, with server-side Apple ID token verification (`POST /api/auth/apple`), multi-provider `ownerId` binding, and in-app account linking between Apple and Google in More & Settings.

## Build 40 — 2026-12-27

- Adopted the mandatory five-stage delivery factory (`spec` → `build` → `review` → `built` / `WRAPUP` → `release`) in `AGENTS.md`, `README.md`, `docs/five-stage-factory.svg`, `scripts/spec-gate.mjs`, and `worktree:start` / `worktree:remove` scripts.
- Fixed barcode scanning getting stuck after a failed lookup: aiming at a different barcode now scans immediately without tapping **Scan Again**, while keeping the native camera analyzer continuously attached on Android to avoid camera rebind stalls.
- Updated Dashboard **Macro Compliance** to show **7d + today** (8 bars) and **30d + today** (31 bars) while excluding today's in-progress intake from compliance percentages, averages, and the 30d EMA.
- Fixed Apple Health on iOS showing as not connected (with **Auto-sync on app open** disabled) when weight access was already granted: each HealthKit read type is now checked independently, authorization prompts run on the main queue, and write-authorized Apple Health is treated as connected.
- Hid the iOS Live Activity from the Dynamic Island (compact, minimal, and expanded views) so it only displays on the Lock Screen.

## Build 39 — 2026-12-26

- Disabled the **Auto-sync on app open** toggle whenever Health Connect on Android or Apple Health on iOS is not connected, and automatically turned off persisted auto-sync when read permission is confirmed missing.
- Added gramage and serving-unit controls (unit chips, `−`/`+` steppers, numeric input, and quick presets with live calorie/macro updates) directly inside the **Scan Barcode** result card before tapping **Add & Scan Next** or **Add & Done**.
- Unified the Dashboard **Last 7d Macros** and **Macro Compliance** cards into a single **Macro Compliance** panel with **7d / 30d / 90d** views (daily bars on 7d, slim bars with a 7-day EMA line on 30d, and weekly average bars on 90d), semantic compliance colors, an overall P/F/C on-target pill (dropping the duplicate Calories compliance row since Calories has its own chart above), and a single date strip.
- Simplified the Dashboard **Calories You Actually Burn** (Dynamic TDEE) card into a plain-English 3-step equation (`Burned − Avg Ate = Deficit/Surplus`) with an actionable pace takeaway, and aligned the **More** sheet's recent estimates into a 4-column table (`Date`, `Burned`, `Avg Ate`, `Balance`).
- Replaced the **Sync** button on the Dashboard **Weight & Trend** card with the relative time of the last Health Connect / Apple Health sync.
- Added tamper-proof meal sharing (`diana://share/<shareId>`) from both **Plan** and **Food Log**: generates an immutable server-backed 128-bit share link, and opening the link lets the recipient pick the day, hour, **Plan for Later** / **Log as Eaten**, and optionally save to **My Meals**.
- Removed the top **Quick Plan Routine** panel and redundant calendar shortcut from the Plan screen, added **Hour & Freq** (default) / **Frequency** sorting, live search & filters (name/ingredient, time of day, calories, macros), a **Select** mode with **All / None**, bulk **Whole Week** planning, and bulk **Delete / Hide** (with 1-tap Undo), and clarified the planned-meal banner button to **View Today** / **View Tomorrow**.

## Build 38 — 2026-12-26

- Added an **All / None** toggle button to the Food Log selection bar to quickly select or clear all entries on the current day.
- Sped up bulk sync & backfill ~10×: raised sync batch limit to 500 records / 1 MB (`@diana/contracts`, mobile, and API), drained queued batches back-to-back without the 5 s inter-batch pause, respected `Retry-After` on HTTP 429, and raised the API `/api/sync/*` rate limit to 600 req/min so large backfills never trip 429.
- Added **Restore** (full pull from server) to Server Sync, automatic full server restore if local entries are empty on launch, O(N) sync merge for large histories, and graceful recovery if Android's legacy AsyncStorage row exceeds CursorWindow limits during SQLite migration.

- Migrated native iOS & Android food log persistence from a single `AsyncStorage` JSON blob to `expo-sqlite` (`diana-foodlog.sqlite`, WAL mode) with incremental row-level writes and automatic one-time migration from existing `AsyncStorage` data, removing Android's 6 MB storage ceiling and eliminating multi-megabyte rewrites on every food log edit.
- Food search in **Add Food to Meal** and **Edit Saved Meal** now searches historic foods from your full food log (including imported history and older items past the 100-item recents list), preserving their last used portion and serving options.
- Added an interactive progress overlay (spinner, progress bar, processed entry count, and sheet dismissal lock) when confirming a CSV import in More & Settings, backed by chunked async row processing so large MacroFactor imports stay responsive.
- Consolidated shared Open Food Facts food mapping, barcode lookup, calendar-date/7-day reference helpers, mobile meal-form/undo/formatter utilities, and native iOS/Android widget plumbing, eliminating duplicated logic and dead code across mobile, API, contracts, and widgets.
- Fixed 46 bugs uncovered by a full-codebase audit (including pre-hydration AsyncStorage data-loss protection, serialized persistence writes, copied meal `mealId` remapping, offline SQLite search visibility on native when online search is off, meal unit cycling, EU 3-decimal CSV parsing, web CSV download Blob revocation, barcode scanner camera cleanup, and safe Python SQLite importer failure handling) and removed low-risk redundant code and comments across mobile, API, contracts, and native widgets.
- Optimized build, lint, typecheck, deploy, and database compute: defaulted local Android APK builds to `arm64-v8a` with Gradle build caching & 4 GB heap (`withFastAndroidBuild`), enabled incremental ESLint/TypeScript/Prettier caches and fixed mobile ESLint ignores (`.expo/**`, `dist/**`), parallelized workspace quality gates (`scripts/run-workspaces.mjs`, `scripts/check.mjs`), added compute guardrails to `AGENTS.md`, enabled Next.js `output: "standalone"` with GitHub Pages path filters, and added DuckDB RAM/thread caps plus SQLite prepared statement caching.
- Purged redundant, framework-only, and schema-only unit tests, trimmed slow duplicate search loops, parallelized `npm run test` across workspaces, and optimized GitHub Actions CI with Expo/Metro caching, path filtering, and a fast PR test workflow.
- Added a test that verifies mobile sync retries both pages after a later page fails, without saving partial results.
- Faster server sync: pushes now batch database reads and writes into a few round-trips instead of two per record.
- Made the server sync status check faster by fetching record counts, sequence and last sync time in one database round-trip instead of three.
- Made the **Estimated Expenditure (Dynamic TDEE)** history chart faster to calculate for long food and weight logs, with identical results.
- Fixed Nutrition Label OCR losing the scanned EAN barcode when switching via the top **Barcode | Label** toggle, and made the **Linked Barcode (EAN)** field always visible in Custom Food.
- Removed the compact **Quick Plan Another Frequent Meal** bar from the Food Log timeline in favor of the **"What Should I Eat?"** sparkle button, and moved **Partially Logged** / **Fasting Day** toggles to the bottom of the timeline.

- Added on-device **Nutrition Label OCR** scanner for Polish & EU food packaging (iOS Apple Vision + Android ML Kit): scan a nutrition table from **Add Food → Custom** or right from a missing barcode scan to pre-fill per-100 g macros, serving size, and linked EAN barcode for review before saving.
- Added **"What Should I Eat?"** macro-gap finder (sparkle button in Food Log and Dashboard) suggesting scaled recent/custom foods, saved meals, and Polish staples that best close your remaining calories and protein/fat/carb gaps with 1-tap logging.
- Added **Partially Logged** and **Fasting Day** day flags on the Food Log timeline so incomplete days are excluded from Dynamic TDEE & averages while confirmed fasts count accurately in Dynamic TDEE & calorie EMA.

## Build 31 — 2026-12-25

- Added 1-tap **Repeat Yesterday** / **Repeat Last [Weekday]** quick-copy cards on empty days in the Food Log timeline with 1-tap Undo.
- Added **Lock Screen Live Activity** for today's calories and P/F/C macros on both iOS (ActivityKit Lock Screen + Dynamic Island) and Android (live Lock Screen / notification shade progress card), configurable in More & Settings.

## Build 29 — 2026-12-25

- Added a **What's New** popup the first time you open a new build so you can see the latest improvements right away.
- Added Google Sign-In (OAuth 2.1) for the Diana MCP server so each user signs in with Google and can only access their own nutrition and body-tracking data.
- Added Apple Health sync on iOS for body weight, body fat %, and lean body mass, plus saving manual weigh-ins back to Apple Health.
- Fixed iOS keyboard overlap on the **Add Food** search bar and **Add to Meal Plate** button.

- Hardened `@diana/api` for public internet exposure via Tailscale Funnel (`https://mini2.tail5a0500.ts.net:10000`): added per-IP rate limiting (`429`), enforced `SYNC_MAX_BATCH_BYTES` (`413`), tightened CORS under `DIANA_REQUIRE_AUTH=true`, and switched mobile default `apiUrl` & `syncApiUrl` to HTTPS Funnel on `:10000`.

- Added Google Sign-In (`expo-auth-session` + `expo-web-browser`) and server-side Google ID token verification (`POST /api/auth/google`, `GET /api/auth/me`, `POST /api/auth/logout`) that binds `ownerId` to your Google account, enforces per-owner authorization on `/api/sync/*` and `/api/mcp`, and lets additional devices adopt the same canonical `ownerId`.
- Added OpenTelemetry NDJSON stdout logging & request span tracing in `apps/api`.
- Added full record-level sync backend (`apps/api` with `@libsql/client` supporting local SQLite and Turso), MCP Streamable HTTP server (`POST /api/mcp`), and Xenia-style mobile sync queue (5 s idle / 60 s max-wait outbox, embedded `mini2` Tailscale URL, delta pull-on-activation, and **Server Sync** card in More & Settings).
- Added a **More** popup sheet on the Dashboard **Estimated Expenditure (Dynamic TDEE)** card showing daily expenditure data points, a 7-day EMA trend chart (`30D` / `90D` / `ALL`) with optional formula baseline, and recent data point breakdowns.
- Added Android Health Connect sync for **Body Fat %** (`BodyFatRecord`) and **Muscle / Lean Body Mass** (`LeanBodyMassRecord`), added a tappable 4th **Body Fat %** box (current % + 7-day trend indicator) to the Dashboard **Weight & Trend** card, and added a dedicated **Body Fat % Over Time** graph sheet on tap.
- Redesigned the Dashboard **Last 7d Macros** card to match the new **Rows** (independent Y-axis per macro with shaded green target bands, compliance pills, and out-of-band indicators) and **Stacked (%)** (100% calorie-weighted split with inside-bar percentages and daily kcal labels) views, plus an interactive selected-day summary and weekday strips.

## Build 21 — 2026-12-23

- Automatically reset Dashboard and Food Log dates to today whenever the app becomes active.
- Updated the Food Log top summary bar to show `eaten +planned / limit kcal` inline (with `+planned` in yellow) and kept `REMAINING` / `OVER TARGET` on the right without the separate planned pill.
- Redesigned the second Home Screen Widget (**Diana Weight Trend**) to focus purely on weight progress (without calories): full-width 30-day smoothed weight trend chart with Y-axis range labels, scale weigh-in dots, optional dashed target line, 7-day delta, and latest scale & goal weights.
- Fixed Android second widget layout inflation (`@RemoteView`-compatible XML without plain `<View>` tags).

## Build 18 — 2026-12-20

- Fixed Android startup freeze and crash on the splash screen caused by a self-referencing promise cycle in the offline SQLite food database preloader.

## Build 17 — 2026-12-20

- Added a second Home Screen Widget (**Diana Calories & Weight**) for Android and iOS displaying today's logged calories (with adherence-neutral progress bar and 7-day avg / Dynamic TDEE) alongside your 7-day EMA weight trend and sparkline.
- Hardened persistence, math, Health Connect, SQLite, CSV, and UI reliability from our 4-domain code review: defensive per-item storage hydration (never wipes logs on schema mismatch), clamped target/goal sync, feedback-loop-free Dynamic TDEE target trajectory, dedicated Health Connect privacy rationale activity, serialized offline SQLite reload with `ESCAPE` search & UPC-A/EAN-13 barcode matching, AM/PM & thousands-separator CSV parsing with Blob downloads, WCAG AA contrast fixes, and safe unit switching in Entry Edit.
- Auto-suggested frequent meals in Plan & meal suggestions now only include meals logged more than once (`2×` or more), keeping explicitly saved meals always visible.
- Made the daily calorie progress bar adherence-neutral: slight overages within +5% of your daily target (or still below your Dynamic TDEE target on the Dashboard) now show in calm amber (`NEAR TARGET` / `UNDER DYN. TARGET`) instead of turning red immediately at +1 kcal.
- Hid overnight hours `00:00`–`05:00` from hour pickers across Save & Edit Meal, Edit Entry, Copy/Move, and Add Food (starts at `06:00`, keeping an existing overnight hour visible if active), and auto-scrolled the hour strip to the currently selected hour on edit.
- Added **Estimated Expenditure (Dynamic TDEE)** on the Dashboard: estimates your real daily calorie burn from logged intake and weight trend change, compares it against your static formula baseline, and suggests a real-world calorie target to hold your goal pace.
- Added Android **Health Connect weight sync**: connects to Health Connect to read and write body weight, auto-syncs on app open, displays a **Weight & Trend** card with a 30-day trend chart on the Dashboard, and lets you log manual weight or recalculate your Goal Plan from your trend weight in More & Settings.
- Added MacroFactor-compatible **CSV Import & Export** in More & Settings: export `7d`, `30d`, or `All Time` food logs as CSV, and import MacroFactor/Diana CSV files (via file picker or paste) with an interactive confirmation sheet asking whether to clear overlapping days, merge alongside existing entries, or clear all existing logs first.
- Bundled the 37,447-product Polish Open Food Facts SQLite database natively inside the Android/iOS APK via `expo-sqlite` (`foods-pl.db`, offline ~5 ms search & barcode lookup with global online fallback), and dropped SQLite-WASM from the Web PWA so the PWA stays lightweight and online-only.
- Added a **Macro Compliance (7d / 30d)** card on the Dashboard (with high-contrast `↓` Under / `↑` Over bordered pills & height-coded 30d ticks), unified `state.targets` as the single source of truth across Consumed, Goal Plan, and Compliance cards, and removed the redundant bottom Calorie Calendar card.
- Added left-swipe to delete saved meals (or hide auto-detected frequent meals without deleting log history) with haptic feedback and 1-tap Undo on the Plan screen.
- Rounded all displayed macros (Protein, Fat, Carbs) up to whole integers (`Math.ceil`, no decimals) across every screen and the Home Screen Widget.
- Planned-only days in the Food Log top calendar strip now show remaining calories (`target - planned`) in yellow with a yellow indicator bar instead of `—`.
- Added version & build badge (`v1.0.0 · Build N`) at the top of More & Settings, removed the duplicate Calorie Calendar link in More, and added live Polish Food Database count, last-updated timestamp, and Update Food Database refresh button.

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
