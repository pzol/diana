---
id: 0133-mobile-color-themes
title: Selectable color themes (6 curated palettes)
status: release
build: 61
created: 2026-12-28
updated: 2026-12-29
owner: pzol
tags: [mobile, ui, theme, colors, appearance, settings, ux]
---

# Selectable color themes (6 curated palettes)

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Diana currently locks every user into a single emerald-and-slate color palette.** While users can switch between System, Light, and Dark modes in Appearance settings, they cannot personalize the app's visual palette.
- **There is no extensible theme registry for adding curated color palettes.** `paletteFor(scheme)` maps directly to two flat objects (`lightColors` and `darkColors`), so introducing additional palettes without a theme dimension would duplicate wiring or risk breaking WCAG contrast guarantees.

### What

Introduce selectable **Color Themes** in `apps/mobile`, orthogonal to the existing **System / Light / Dark** appearance mode, shipping with six built-in themes (each with dedicated WCAG AA/AAA-compliant **Dark** and **Light** palettes):

1. **Emerald** (`"default"`, active by default) — preserves the current Diana light and dark palettes byte-for-byte.
2. **Indigo & Blaze** (`"indigo-blaze"`) — **Natural Indigo** (`#003740`, scale `#F0FDFF` → `#000F1B`) + **Blaze Orange** (`#FE6700`, scale `#FFFAF3` → `#1D0000`).
3. **Koiai & Ake** (`"koiai-ake"`) — **Koiai** (`#0F2350`, scale `#F5FBFF` → `#00042D`) + **Ake Blood** (`#CF3A24`, scale `#FFF9F4` → `#1D0000`).
4. **Wreath & Wood** (`"wreath-wood"`) — **Immortal Wreath** (`#223F37`, deep evergreen pine) + **Summerwood** (`#D4B28B`, warm sand/oat).
5. **Fir & Bonfire** (`"fir-bonfire"`) — **Deep Fir** (`#193925`, scale `#F4FCF6` → `#001103`) + **Bonfire Glow** (`#DD9922`, scale `#FFFBE8` → `#1D0000`) + **Wild Brown** (`#47241A`).
6. **Obsidian & Koi** (`"obsidian-koi"`) — **Blackout** (`#0E0702`, scale `#FCFAF7` → `#150D06`) + **Golden Koi** (`#EAA34B`, scale `#FFFAEA` → `#1D0000`) + **China Red** (`#AD2B10`, scale `#FFF9F4` → `#1D0000`).

```text
  More ──▶ Appearance
  ┌──────────────────────────────────────────┐
  │ Appearance                               │
  │ [ System ]  [ Light ]  [ Dark ]          │
  │                                          │
  │ Color theme                              │
  │ ┌──────────────────┐ ┌──────────────────┐│
  │ │ ●● Emerald       │ │ ●● Indigo & Blaze││
  │ │ Default          │ │ Teal & Orange    ││
  │ └──────────────────┘ └──────────────────┘│
  │ ┌──────────────────┐ ┌──────────────────┐│
  │ │ ●● Koiai & Ake   │ │ ●● Wreath & Wood ││
  │ │ Navy & Vermilion │ │ Pine & Sand      ││
  │ └──────────────────┘ └──────────────────┘│
  │ ┌──────────────────┐ ┌──────────────────┐│
  │ │ ●● Fir & Bonfire │ │ ●● Obsidian & Koi││
  │ │ Fir & Gold       │ │ Onyx & Gold      ││
  │ └──────────────────┘ └──────────────────┘│
  ├──────────────────────────────────────────┤
  │ Show all 24 timeline hours          [○ ] │
  │ Lock Screen Live Activity           [○ ] │
  └──────────────────────────────────────────┘
```

#### 1. Theme Palette System (`apps/mobile/src/ui/tokens.ts`)

- Define `ColorThemeId = "default" | "indigo-blaze" | "koiai-ake" | "wreath-wood" | "fir-bonfire" | "obsidian-koi"` and a `COLOR_THEMES` registry with metadata (`id`, `label`, `subtitle`, preview swatch colors) and both `light` and `dark` `Palette` objects.
- Keep `lightColors` and `darkColors` exported and unchanged as the `"default"` (Emerald) theme so existing callers and default appearance remain identical.
- Provide `paletteFor(scheme: Scheme, theme?: ColorThemeId): Palette`, returning stable module-level `Palette` object references so `themedStyles`'s `WeakMap<Palette, StyleSheet>` cache continues to hit with zero per-render stylesheet recreation.
- Curated theme palette mappings (every palette passes all contrast assertions in `tokens.test.ts`: `≥ 7:1` for primary text on `page`/`surface`, `≥ 4.5:1` for `textMuted`, `primaryText`, `onPrimary`, semantic badges, and alcohol badges):
  - **Indigo & Blaze (`indigo-blaze`)**:
    - *Dark*: Natural Indigo surfaces (`#000F1B` / `#001D29` / `#002934` / `#003641`), ice-indigo text (`#F0FDFF` / `#91CED9`), Blaze Orange accent (`primary: #FE6700`, `primaryText: #FF8D43`, `onPrimary: #000F1B`).
    - *Light*: Ice-indigo canvas (`#F0FDFF` / `#FFFFFF` / `#E2F7FB`), deep Natural Indigo inks (`#001D29` / `#16616E`), high-contrast Blaze accent (`primary: #C83300`, `primaryText: #C83300`, `onPrimary: #FFFFFF`).
  - **Koiai & Ake (`koiai-ake`)**:
    - *Dark*: Deep Koiai navy surfaces (`page: #00042D`, `surface: #051642`, `surfaceElevated: #0F224F`, `surfaceMuted: #1A2F5D`, `border: #2D4474`, `borderStrong: #40598A`), crisp snow-blue text (`text: #F5FBFF`, `textBody: #DAEAFF`, `textMuted: #90ACE2`, `textSubtle: #708BBF`), and Ake Blood accent (`primary: #EA5942`, `primaryText: #FF8A6F`, `onPrimary: #00042D`, `primarySoft: #340000`, `primaryTint: #5F0000`).
    - *Light*: Cool ice-blue canvas (`page: #F5FBFF`, `surface: #FFFFFF`, `surfaceElevated: #FFFFFF`, `surfaceMuted: #EBF5FF`, `border: #DAEAFF`, `borderStrong: #ABC5F7`), deep Koiai inks (`text: #051642`, `textBody: #0F224F`, `textMuted: #2D4474`, `textSubtle: #40598A`), and Ake Blood accent (`primary: #C8331D`, `primaryText: #C8331D`, `onPrimary: #FFFFFF`, `primarySoft: #FFF1E6`, `primaryTint: #FFCEB8`).
  - **Wreath & Wood (`wreath-wood`)**:
    - *Dark*: Deep Immortal Wreath pine surfaces (`#10211C` / `#1A312B` / `#223F37` / `#2B4E44`), warm cream text (`#FAF6F0` / `#B5C7BF`), Summerwood accent (`primary: #D4B28B`, `primaryText: #E2C6A4`, `onPrimary: #10211C`).
    - *Light*: Warm parchment canvas (`#FAF6F0` / `#FFFFFF` / `#F1E8DC`), deep Immortal Wreath inks (`#162B25` / `#3B584F`), rich pine/wood accents (`primary: #223F37`, `primaryText: #223F37`, `onPrimary: #FAF6F0`, with Summerwood soft/tint surfaces `#F3E7D7` / `#E4CFAF`).
  - **Fir & Bonfire (`fir-bonfire`)**:
    - *Dark*: Deep Fir surfaces (`page: #001103`, `surface: #001F0D`, `surfaceElevated: #0B2B19`, `surfaceMuted: #183724`, `border: #2C4C37`, `borderStrong: #40604B`), soft pine-mint text (`text: #F4FCF6`, `textBody: #DAEDDF`, `textMuted: #90B49B`, `textSubtle: #71937B`), and Bonfire Glow accent (`primary: #DD9922`, `primaryText: #F6B95E`, `onPrimary: #001103`, `primarySoft: #3D1B12`, `primaryTint: #613B31`).
    - *Light*: Pale fir-white canvas (`page: #F4FCF6`, `surface: #FFFFFF`, `surfaceElevated: #FFFFFF`, `surfaceMuted: #EBF7EE`, `border: #DAEDDF`, `borderStrong: #ACCCB5`), Deep Fir inks (`text: #001F0D`, `textBody: #183724`, `textMuted: #40604B`, `textSubtle: #54765F`), and Deep Fir primary with Bonfire Glow soft tints (`primary: #193925`, `primaryText: #193925`, `onPrimary: #F4FCF6`, `primarySoft: #FFF3D4`, `primaryTint: #FFD18C`).
  - **Obsidian & Koi (`obsidian-koi`)**:
    - *Dark*: Warm Blackout onyx surfaces (`page: #0E0702`, `surface: #150D06`, `surfaceElevated: #221A11`, `surfaceMuted: #2D241B`, `border: #393027`, `borderStrong: #4D443A`), warm ivory text (`text: #FCFAF7`, `textBody: #EDE8E1`, `textMuted: #B5AA9E`, `textSubtle: #948A7F`), Golden Koi accent (`primary: #EAA34B`, `primaryText: #F7B86E`, `onPrimary: #0E0702`, `primarySoft: #340000`, `primaryTint: #5F0000`), and China Red danger/crimson highlights.
    - *Light*: Warm ivory-silk canvas (`page: #FCFAF7`, `surface: #FFFFFF`, `surfaceElevated: #FFFFFF`, `surfaceMuted: #F7F3EF`, `border: #EDE8E1`, `borderStrong: #CDC3B8`), Blackout inks (`text: #150D06`, `textBody: #2D241B`, `textMuted: #62584E`, `textSubtle: #776C62`), and China Red accent (`primary: #AD2B10`, `primaryText: #A52306`, `onPrimary: #FFFFFF`, `primarySoft: #FFF2D8`, `primaryTint: #FFD197`).
- Macro (`protein`, `fat`, `carbs`, `fiber`, `alcohol`) and semantic (`success`, `warning`, `danger`) tokens stay clearly distinguishable from each other and from the primary accent in every theme.

#### 2. Local Persistence & Theme Provider (`appearanceStore.ts`, `theme.tsx`)

- Extend `appearanceStore` to persist `colorTheme: ColorThemeId` (default `"default"`) alongside `pref: AppearancePref` in AsyncStorage (`diana.colorTheme.v1`, keeping `diana.appearance.v1` untouched for full backwards compatibility).
- Expose `setColorTheme(theme: ColorThemeId)` and include `colorTheme` in the `useAppearance()` snapshot.
- `ThemeProvider` resolves `paletteFor(scheme, colorTheme)` so switching themes updates every screen, tab bar, sheet, status bar, and `themedStyles` consumer immediately with no app restart.

#### 3. Appearance Settings & More Hub UI (`AppearanceSettingsCard.tsx`, `MoreHubScreen.tsx`)

- Add a **Color theme** 2-column picker grid inside `AppearanceSettingsCard` below the System / Light / Dark segmented control, showing dual color swatches (surface + accent), theme label, short descriptor, and clear selected ring/check state.
- Update the Appearance subtitle on `MoreHubScreen` to include the active color theme label when a non-default theme is selected (e.g., `Dark · Indigo & Blaze · 06:00–23:00`).

### What it costs

- **No material cost.** Purely local mobile UI & AsyncStorage preference in `apps/mobile`; no API, contract schema, sync payload, database, or native dependency changes.

## Requirements

- **Theme palette registry (`apps/mobile/src/ui/tokens.ts`):**
  - Exports `ColorThemeId = "default" | "indigo-blaze" | "koiai-ake" | "wreath-wood" | "fir-bonfire" | "obsidian-koi"`, `DEFAULT_COLOR_THEME: ColorThemeId = "default"`, `isColorThemeId(value: unknown): value is ColorThemeId`, `ColorThemeDefinition`, `COLOR_THEMES`, `getColorTheme(id: ColorThemeId)`, and `paletteFor(scheme: Scheme, theme?: ColorThemeId): Palette`.
  - Preserves `lightColors` and `darkColors` unchanged as the `"default"` (Emerald) theme palettes.
  - Defines both `light` and `dark` `Palette` objects for all six themes (`default`, `indigo-blaze`, `koiai-ake`, `wreath-wood`, `fir-bonfire`, `obsidian-koi`), using the curated Natural Indigo/Blaze Orange, Koiai/Ake Blood, Immortal Wreath/Summerwood, Deep Fir/Bonfire Glow/Wild Brown, and Blackout/Golden Koi/China Red color ramps.
  - `paletteFor(scheme, theme)` returns stable module-level `Palette` object references (so `themedStyles`'s `WeakMap` cache hits without re-creating `StyleSheet`s on every render) and defaults to `"default"` when `theme` is omitted.
  - Every `(theme, scheme)` palette (all 12 palettes) passes all WCAG contrast checks in `tokens.test.ts` (`text` on `page` ≥ 7:1, `text` on `surface` ≥ 7:1, `textMuted` on `surface` ≥ 4.5:1, `primaryText` on `surface` ≥ 4.5:1, `onPrimary` on `primary` ≥ 4.5:1, `success` on `successBg` ≥ 4.5:1, `warning` on `warningBg` ≥ 4.5:1, `danger` on `dangerBg` ≥ 4.5:1, `alcohol` on `alcoholSoft` ≥ 4.5:1).
- **Local persistence & theme provider (`apps/mobile/src/ui/appearanceStore.ts`, `apps/mobile/src/ui/theme.tsx`):**
  - `AppearanceSnapshot` includes `colorTheme: ColorThemeId` (defaulting to `"default"`).
  - `createAppearanceStore` hydrates both `diana.appearance.v1` and `diana.colorTheme.v1` cleanly, ignores invalid/corrupted stored values (falling back to `"system"` and `"default"`), prevents stale hydration from overwriting an in-flight user mutation (separately or together without clobbering the other preference), and exposes `setColorTheme(theme: ColorThemeId)`.
  - `theme.tsx` exports `setColorTheme` and resolves `paletteFor(scheme, colorTheme)` inside `ThemeProvider`.
  - Unit tests in `apps/mobile/src/ui/appearanceStore.test.ts` cover default snapshot, hydration of both keys, invalid storage fallback, `set` / `setColorTheme` persistence, and mutation-before-hydration race safety.
- **Appearance settings & More hub (`apps/mobile/src/features/settings/AppearanceSettingsCard.tsx`, `apps/mobile/src/features/settings/MoreHubScreen.tsx`):**
  - `AppearanceSettingsCard` renders a **Color theme** 2-column grid of tappable swatch cards below the System / Light / Dark segmented control, each showing dual color swatches (surface + accent for the active scheme), theme name, short descriptor, and selected visual indicator + accessibility state (`selected`).
  - Tapping a theme card immediately updates the active app theme via `setColorTheme`.
  - `MoreHubScreen` displays the active color theme label in the Appearance row subtitle when a non-default theme is selected (e.g., `Dark · Indigo & Blaze · 06:00–23:00`) and preserves the existing concise format when `"default"` is active.

## Implementation plan

- [x] **Slice 1 — Color theme tokens, store persistence, provider wiring, and unit tests.**
  - **Files:** `apps/mobile/src/ui/tokens.ts`, `apps/mobile/src/ui/tokens.test.ts`, `apps/mobile/src/ui/appearanceStore.ts`, `apps/mobile/src/ui/appearanceStore.test.ts`, `apps/mobile/src/ui/theme.tsx`.
  - **Interfaces:** `ColorThemeId`, `DEFAULT_COLOR_THEME`, `ColorThemeDefinition`, `COLOR_THEMES`, `isColorThemeId`, `getColorTheme`, `paletteFor(scheme, theme?)`, `AppearanceSnapshot.colorTheme`, `createAppearanceStore(...).setColorTheme`, `setColorTheme`.
- [x] **Slice 2 — Appearance settings 2-column color theme picker and More hub subtitle.**
  - **Files:** `apps/mobile/src/features/settings/AppearanceSettingsCard.tsx`, `apps/mobile/src/features/settings/MoreHubScreen.tsx`.
  - **Interfaces:** `AppearanceSettingsCard` color theme swatch picker using `COLOR_THEMES`, `useAppearance()`, `useScheme()`, and `setColorTheme`; `MoreHubScreen` subtitle formatting using `getColorTheme(colorTheme)`.

## Shipped

- Added six selectable color themes (**Emerald** default, **Indigo & Blaze**, **Koiai & Ake**, **Wreath & Wood**, **Fir & Bonfire**, and **Obsidian & Koi**) with dedicated Light and Dark palettes (12 palettes total) in `apps/mobile/src/ui/tokens.ts`, preserving `lightColors` and `darkColors` unchanged as `"default"` and enforcing WCAG AA/AAA contrast plus CIELAB `ΔE ≥ 25` distinction between `primary` and `danger` / `warning` / `fat` across all 12 palettes in `apps/mobile/src/ui/tokens.test.ts`.
- Extended `apps/mobile/src/ui/appearanceStore.ts` and `apps/mobile/src/ui/theme.tsx` to persist `diana.colorTheme.v1` independently of `diana.appearance.v1` with race-safe hydration, stable module-level `Palette` references for `themedStyles` `WeakMap` caching, live switching via `setColorTheme`, and unit test coverage in `apps/mobile/src/ui/appearanceStore.test.ts`.
- Added a responsive 2-column color theme swatch picker to `apps/mobile/src/features/settings/AppearanceSettingsCard.tsx` and surfaced the active non-default theme label in the Appearance row subtitle of `apps/mobile/src/features/settings/MoreHubScreen.tsx`.
