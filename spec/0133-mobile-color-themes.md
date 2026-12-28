---
id: 0133-mobile-color-themes
title: Selectable color themes (Emerald, Indigo & Blaze, Koiai & Ake, Wreath & Wood)
status: spec
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, ui, theme, colors, appearance, settings, ux]
---

# Selectable color themes (Emerald, Indigo & Blaze, Koiai & Ake, Wreath & Wood)

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Diana currently locks every user into a single emerald-and-slate color palette.** While users can switch between System, Light, and Dark modes in Appearance settings, they cannot personalize the app's visual palette.
- **There is no extensible theme registry for adding curated color palettes.** `paletteFor(scheme)` maps directly to two flat objects (`lightColors` and `darkColors`), so introducing additional palettes without a theme dimension would duplicate wiring or risk breaking WCAG contrast guarantees.

### What

Introduce selectable **Color Themes** in `apps/mobile`, orthogonal to the existing **System / Light / Dark** appearance mode, shipping with four built-in themes (each with dedicated WCAG AA/AAA-compliant **Dark** and **Light** palettes):

1. **Emerald** (`"default"`, active by default) — preserves the current Diana light and dark palettes byte-for-byte.
2. **Indigo & Blaze** (`"indigo-blaze"`) — **Natural Indigo** (`#003740`, scale `#F0FDFF` → `#000F1B`) + **Blaze Orange** (`#FE6700`, scale `#FFFAF3` → `#1D0000`).
3. **Koiai & Ake** (`"koiai-ake"`) — **Koiai** (`#0F2350`, scale `#F5FBFF` → `#00042D`) + **Ake Blood** (`#CF3A24`, scale `#FFF9F4` → `#1D0000`).
4. **Wreath & Wood** (`"wreath-wood"`) — **Immortal Wreath** (`#223F37`, deep evergreen pine) + **Summerwood** (`#D4B28B`, warm sand/oat).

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
  ├──────────────────────────────────────────┤
  │ Show all 24 timeline hours          [○ ] │
  │ Lock Screen Live Activity           [○ ] │
  └──────────────────────────────────────────┘
```

#### 1. Theme Palette System (`apps/mobile/src/ui/tokens.ts`)

- Define `ColorThemeId = "default" | "indigo-blaze" | "koiai-ake" | "wreath-wood"` and a `COLOR_THEMES` registry with metadata (`id`, `label`, `subtitle`, preview swatch colors) and both `light` and `dark` `Palette` objects.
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
- Macro (`protein`, `fat`, `carbs`, `fiber`, `alcohol`) and semantic (`success`, `warning`, `danger`) tokens stay clearly distinguishable from each other and from the primary accent in every theme.

#### 2. Local Persistence & Theme Provider (`appearanceStore.ts`, `theme.tsx`)

- Extend `appearanceStore` to persist `colorTheme: ColorThemeId` (default `"default"`) alongside `pref: AppearancePref` in AsyncStorage (`diana.colorTheme.v1`, keeping `diana.appearance.v1` untouched for full backwards compatibility).
- Expose `setColorTheme(theme: ColorThemeId)` and include `colorTheme` in the `useAppearance()` snapshot.
- `ThemeProvider` resolves `paletteFor(scheme, colorTheme)` so switching themes updates every screen, tab bar, sheet, status bar, and `themedStyles` consumer immediately with no app restart.

#### 3. Appearance Settings & More Hub UI (`AppearanceSettingsCard.tsx`, `MoreHubScreen.tsx`)

- Add a **Color theme** 2×2 picker grid inside `AppearanceSettingsCard` below the System / Light / Dark segmented control, showing dual color swatches (surface + accent), theme label, short descriptor, and clear selected ring/check state.
- Update the Appearance subtitle on `MoreHubScreen` to include the active color theme label when a non-default theme is selected (e.g., `Dark · Indigo & Blaze · 06:00–23:00`).

### What it costs

- **No material cost.** Purely local mobile UI & AsyncStorage preference in `apps/mobile`; no API, contract schema, sync payload, database, or native dependency changes.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
