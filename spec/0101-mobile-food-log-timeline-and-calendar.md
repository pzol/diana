---
id: 0101-mobile-food-log-timeline-and-calendar
title: MacroFactor-style hourly food log, recents-first entry, copy/move and calorie calendar
status: built
created: 2026-12-20
updated: 2026-12-20
owner: pzol
tags: [mobile, api, contracts, mvp]
---

# MacroFactor-style hourly food log, recents-first entry, copy/move and calorie calendar

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Shipped

- Delivered `@diana/contracts` with Zod 4 schemas, macro/serving arithmetic, Polish diacritic-insensitive search, and 90+ curated Polish food staples.
- Delivered `@diana/api` Next.js BFF backed by a local SQLite FTS5 mirror (`apps/api/data/openfoodfacts-pl.sqlite`, 37,447 Polish products imported from Open Food Facts bulk data) with exact barcode indexing and HTTP fallback.
- Delivered `@diana/mobile` Expo SDK 58 app with Xenia-style light/dark UI primitives, AsyncStorage persistence, hourly food log timeline, recents-first food entry & Quick Add, copy/move on the day and across days, day-by-day calorie calendar, and targets/settings screen.

## Brief

### Why

- **Logging calories should take seconds, not menus.** Showing recently entered foods first and offering an instant numeric Quick Add removes daily tracking friction.
- **Meals happen on a clock, not in rigid breakfast/lunch/dinner buckets.** An hourly timeline matches MacroFactor's workflow and makes copying or moving meals across hours or days straightforward.
- **Polish everyday eating needs Polish foods.** Branded Polish supermarket items and common Polish staples with local portions (*kromka*, *sztuka*, *opakowanie*) must appear immediately in search.

### What

- **Hourly food timeline (`/`):** Top date header with a 7-day calorie strip, daily calorie + P/F/C target bars, and an hourly rail (`06:00`–`23:00` or full `00:00`–`23:00`). Tapping any hour opens food entry for that hour.
- **Recents-first entry & Quick Add:** Food entry opens with recently logged foods at the top (1-tap `+` to re-log or tap to adjust grams/servings), a 1-screen Quick Add for direct kcal/macro entry, Polish food database search (curated Polish staples + Open Food Facts Poland + EAN barcode lookup), and Custom Food creation.
- **Copy and move on the day and across days:** Multi-select mode or item/hour actions let users copy or move one entry, selected entries, an entire hour, or an entire day to any target date and hour.
- **Day-by-day calorie calendar (`/calendar`):** Monday-first monthly calendar displaying calories logged per day, color-coded against the daily target, with monthly averages, open-day navigation, and copy-day actions.
- **Targets & appearance (`/settings`):** Editable daily calorie and macro targets, visible timeline hours, System/Light/Dark appearance, and food database settings.

### What it costs

- Live supermarket search and barcode lookups depend on Open Food Facts Poland (`pl.openfoodfacts.org`) availability; curated Polish staples, recents, and Quick Add remain available offline.

## Requirements

- Hourly timeline groups entries by integer hour (`0..23`) and displays per-hour and daily totals for kcal, protein, fat, and carbs.
- Food entry lists recently logged foods first sorted by most recent usage timestamp, deduplicated per food, preserving last-used serving/grams for 1-tap re-logging.
- Copy and move operations work on individual entries, multi-selected entries, full hours, and full days, targeting any valid ISO date (`YYYY-MM-DD`) and hour (`0..23`).
- Day-by-day calendar shows total logged calories inside each day cell with adherence coloring against the user's daily calorie target.
- Polish search matches diacritics insensitively (`twarog` matches `Twaróg półtłusty`, `zolty` matches `Ser żółty`).

## Implementation details

- `packages/contracts`: Zod schemas (`FoodItem`, `FoodEntry`, `DailyTargets`, `FoodSearchResponse`), macro math, Polish search matcher, and 100+ curated Polish food staples.
- `apps/api`: Next.js App Router endpoints `/api/foods/search`, `/api/foods/barcode/[code]`, `/api/health`.
- `apps/mobile`: Expo Router 3-tab app (`Log`, `Calendar`, `Settings`) plus food entry sheet, portion sheet, and copy/move sheet built on Xenia's `src/ui/` token & theme architecture.

## Implementation plan

### Task 1: Shared contracts and Polish food catalog
**Files:** `packages/contracts/src/**`
- [x] Deliver Zod schemas, macro/serving arithmetic, Polish diacritic-insensitive search, 100+ curated Polish staples, and unit/property tests.

### Task 2: Polish food database BFF API
**Files:** `apps/api/src/**`
- [x] Deliver `/api/foods/search` and `/api/foods/barcode/[code]` with Open Food Facts Poland adapter, TTL cache, fallback, and Vitest tests.

### Task 3: Mobile UI kit and local-first food log store
**Files:** `apps/mobile/src/ui/**`, `apps/mobile/src/store/**`, `apps/mobile/src/lib/**`
- [x] Deliver Xenia-style design tokens (light/dark WCAG AA), primitives, and AsyncStorage food log store with recents, copy, move, and calendar aggregation tests.

### Task 4: MacroFactor mobile screens
**Files:** `apps/mobile/src/app/**`, `apps/mobile/src/features/**`
- [x] Deliver Hourly Food Log timeline, Recents-first Food Entry + Quick Add + Polish search, Copy/Move sheets, Day-by-Day Calorie Calendar, and Settings.
