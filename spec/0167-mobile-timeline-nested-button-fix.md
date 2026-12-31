---
id: 0167-mobile-timeline-nested-button-fix
title: Fix Nested Button Web Warning on Timeline Summary Card
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, timeline, web, accessibility, ux]
---

# Fix Nested Button Web Warning on Timeline Summary Card

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0160-mobile-ai-photo-review-scaler-hidden-calories.md](./0160-mobile-ai-photo-review-scaler-hidden-calories.md), [0122-mobile-combined-meal-insights-sheet.md](./0122-mobile-combined-meal-insights-sheet.md)

## Brief

### Why

- **Scrolling the Food Log timeline on Expo Web triggers a red React error toast that blocks the bottom tab bar.** Whenever a day has a Nutri-Score grade and the user scrolls down to reveal the floating compact summary card, React DOM logs `<button> cannot contain a nested <button>` (and `<button> cannot be a descendant of <button>`), pinning a red error overlay directly over `Dashboard`, `Food Log`, `+`, and `Prep`.
- **Nested `<button>` elements break HTML validity and degrade keyboard and screen-reader accessibility.** Because `Tappable` renders `<Pressable accessibilityRole="button">` (an HTML `<button>` on Web), wrapping an interactive `NutriScoreBadge` or `GlycemicPill` inside an outer `Tappable` produces invalid DOM nesting and ambiguous focus/activation order across Web, iOS VoiceOver, and Android TalkBack.
- **The same latent nesting hazard exists in expanded mode of `MacroSummaryCard`.** Any caller passing `onPress` alongside `onNutriScorePress` or `onPressDailyGlycemic` triggers the exact same nested-button violation.

### What

Refactor `MacroSummaryCard` so interactive score pills and the summary card's tap action are always rendered as **sibling** interactive elements inside a non-button `<Card>` container, and verify across `TimelineScreen` and its rendered children that zero nested `<button>` trees exist on Expo Web (`390×844`).

#### Audit Summary (`TimelineScreen` & Children)

- **Confirmed nested `<button>` source — `MacroSummaryCard`:**
  - **Compact mode (active bug on Timeline):** `TimelineScreen` renders the floating scrolled-down `<MacroSummaryCard compact onPress={scrollToTop} onNutriScorePress={openDayInsights} />`. Inside `MacroSummaryCard`, `<Tappable label="Expand daily calories and macros summary">` wraps `<Card>`, which contains `<NutriScoreBadge onPress={onNutriScorePress} />` (another `<Tappable>`).
  - **Expanded mode (latent hazard):** When `onPress` is supplied in non-compact mode, `<Tappable label="Collapse daily calories and macros summary">` wraps `<Card>`, which contains interactive `<NutriScoreBadge onPress={onNutriScorePress} />` and `<GlycemicPill onPress={onPressDailyGlycemic} />`.
- **Verified clean (sibling controls only):** `DayScrollbar`, `RepeatDayCard`, `FrequentMealsCard`, `InferredMealCopyPrompt`, `SwipeToDeleteRow`, `hourPopulatedHeader` (`NutriScoreBadge`, `GlycemicPill`, `MealHealthPill`, and `hourTools`), `hourPhotoRow`, `mealGroupHeader`, `entryCard` + `confirmItemBtn`, `bowelPillList`, `dayFlagFooter`, `selectionBar`, `undoBar`, `FriendLogView`, and `DianaTabBar`.

#### Sibling Interactive Structure (Before → After)

```text
BEFORE (invalid nested <button> on Expo Web):
<Tappable onPress={scrollToTop}>                    ──▶ <button>
  <Card>
    <View style={compactRow}>
      <NutriScoreBadge onPress={openDayInsights} /> ──▶ <button>  ✖ nested!
      <Text>2 573 / 2 170  P140 F125 C229 Fi20  +403</Text>
    </View>
    <View style={calorieBar} />
  </Card>
</Tappable>

AFTER (valid sibling <button> controls):
<Card>                                              ──▶ <div>
  <View style={compactRow}>
    <NutriScoreBadge onPress={openDayInsights} />   ──▶ <button>  ✓ sibling 1
    <Tappable onPress={scrollToTop} style={flex1}>  ──▶ <button>  ✓ sibling 2
      <Text>2 573 / 2 170  P140 F125 C229 Fi20  +403</Text>
    </Tappable>
  </View>
  <View style={calorieBar} />
</Card>
```

#### Observable Behavior

- **Pixel-identical visual layout:** Both compact (floating) and expanded `MacroSummaryCard` retain their exact spacing, typography, alignment, and progress bar appearance on iOS, Android, and Web.
- **Preserved tap & accessibility semantics:**
  - Tapping `NutriScoreBadge` (or `GlycemicPill` in expanded mode) opens the Day Insights sheet (`MealInsightsSheet`) with its existing `accessibilityRole="button"` and `accessibilityLabel`.
  - Tapping the calorie/macro readout area on the floating compact bar scrolls the timeline back to top (and when `onPress` is passed in expanded mode, tapping the non-pill summary body invokes `onPress`).
  - No `e.stopPropagation()` workaround is needed to fight an enclosing `<button>` because the controls are siblings.
  - All other timeline gestures (tap entry to edit, long-press entry to multi-select, swipe-to-delete row/hour, tap meal photo thumb for lightbox) remain unchanged.
- **Clean Expo Web verification (`390×844`):**
  - Scrolling the Food Log timeline on Expo Web so the floating compact `MacroSummaryCard` is visible produces **zero** React DOM nested-`<button>` warnings/errors in the console and **no** red error toast covering the bottom tab bar.
  - Regression test asserts that `MacroSummaryCard` (in both `compact` and expanded modes, with `onPress` + `onNutriScorePress` + `onPressDailyGlycemic`) never nests one `accessibilityRole="button"` element inside another.

### What it costs

No material cost. Pure client-side layout refactor in `apps/mobile` (`MacroSummaryCard` and targeted regression tests). Zero API, contract, sync, or native dependency changes.

## Requirements

_Populated in Stage 2 (`build`)._

## Implementation plan

_Populated in Stage 2 (`build`)._

## Shipped

_Populated in Stage 4 (`built`)._
