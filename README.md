# Diana

MacroFactor-inspired React Native (Expo) calorie and macro tracking app with a Polish food database.

## Features

- **Hourly Food Timeline:** Log foods directly onto hour slots (`00:00`–`23:00`) with per-hour calorie summaries, quick hour tap-to-add, and MacroFactor-style daily calorie + Protein / Fat / Carbs bars.
- **Fast Calorie Entry & Recents First:** Opening food entry immediately displays recently logged foods with 1-tap `+` re-logging, alongside a 2-second Quick Add (calories + optional macros) and Custom Food creator.
- **Copy & Move on the Day (and Across Days):** Copy or move single entries, multi-selected entries, entire hours, or whole days to any target date and hour.
- **Day-by-Day Calorie Calendar:** Full monthly grid (Monday-first) displaying calories logged per day with target-adherence indicators, monthly averages, and one-tap day copy/open.
- **Polish Food Database:** Instant offline search across 100+ curated Polish generic staples & dishes (with Polish serving sizes like *kromka*, *sztuka*, *łyżka*, *opakowanie*, *szklanka* and diacritic-insensitive matching) combined with live **Open Food Facts Poland** (`pl.openfoodfacts.org`) product search and EAN barcode lookup via the `@diana/api` BFF (with direct client fallback when the BFF is offline).

## Workspace Layout

- `apps/mobile` (`@diana/mobile`) — Expo SDK 58 / React Native 0.88 / Expo Router app (iOS, Android, Web)
- `apps/api` (`@diana/api`) — Next.js 16 BFF for cached Polish food database search & barcode lookup (port `8000`)
- `packages/contracts` (`@diana/contracts`) — Shared Zod 4 schemas, macro math, Polish normalization, and bundled Polish staples catalog

## Getting Started

```bash
npm install
npm run db:import-off  # downloads Open Food Facts Poland into apps/api/data/openfoodfacts-pl.sqlite
npm run api            # starts Next.js BFF on http://localhost:8000 (queries SQLite FTS5)
npm run mobile         # starts Expo dev server
```

## Quality Checks

```bash
npm run typecheck
npm run lint
npm run format:check
npm run test
```
