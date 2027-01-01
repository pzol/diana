---
id: 0231-api-and-mobile-ai-photo-venue-hint
title: AI Food Photo — Restaurant Venue as a Recognition Hint
status: spec
created: 2027-01-01
updated: 2027-01-01
owner: pzol
tags: [api, mobile, contracts, ai-photo, location, google-places, nutrition]
---

# AI Food Photo — Restaurant Venue as a Recognition Hint

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0228-api-and-mobile-food-log-location-places.md](./0228-api-and-mobile-food-log-location-places.md), [0175-mobile-add-food-location-toggle.md](./0175-mobile-add-food-location-toggle.md), [0142-mobile-ai-multi-photo-capture-and-notes.md](./0142-mobile-ai-multi-photo-capture-and-notes.md), [0224-api-and-mobile-required-api-version-check.md](./0224-api-and-mobile-required-api-version-check.md)

## Brief

### Why

- **The AI guesses dishes and portions blind, even when Diana already knows where you are eating.** A photo of an Honest Greens plate comes back as generic "roasted chicken, black rice, hummus", with sizes guessed from the picture alone. Meanwhile, Log Food Location (0228) has already resolved the restaurant from Google Places.
- **Restaurant dishes are far more predictable than generic food.** Chains and well-known restaurants serve fixed menu items with standard recipes and portions. Knowing the venue lets the model name the actual dish and size it to that restaurant's usual serving, instead of inventing components.
- **Typing the restaurant into the photo note by hand is friction people skip.**

### What

When the user takes an AI food photo and Diana knows the current venue, the app sends the venue's name and type with the photo. The AI treats it as a hint, not as a fact.

```text
  AI Food Photo capture (apps/mobile)                 POST /api/ai/recognize-food (apps/api)
  ───────────────────────────────────                 ──────────────────────────────────────
  1. Photo taken / picked for today
  2. Venue known?                                     3. Prompt gains one line:
     • a place already resolved for this meal/hour       "Photo likely taken at Honest Greens
       (same source as 0228 tagging), or                  (restaurant). If the food matches its
     • a fresh /api/places/nearby lookup, if Log          menu, name the dish as the menu does and
       Food Location is on and permission granted         use its typical portion and recipe. Ignore
  ── venue: { name, category } ──────────────────▶        this if the food clearly doesn't fit."
                                                      4. Items come back named after the menu dish
  5. Review screen shows "📍 Honest Greens" chip
     on the photo header; tap ✕ to re-run without it
```

#### Rules

- **Opt-in piggyback:** the venue is sent only when Log Food Location is on and location permission is granted (0228). No new permission and no new setting.
- **Only for venues where people eat out:** send only dining categories (`restaurant`, `cafe`, `bakery`, `bar`, `fast_food`, or similar). Skip `home`, `office`, supermarkets and manual labels like "Home", which would mislead the model.
- **Only when it fits in time:** send a venue only for photos logged for today and taken within the last ~2 hours. Gallery photos from earlier, and backdated logs, get no venue. This avoids tagging yesterday's dinner with today's café.
- **Prompt, not fact:** the venue goes into the prompt as a likely hint, the same way the user's note does. The model is told to ignore it when the food doesn't match (for example a takeaway eaten at the office café).
- **Fails quietly:** if the venue lookup is slow (over ~1.5 s) or fails, recognition runs without it. Photo logging is never blocked or delayed by more than that.
- **Visible and removable:** the review screen shows which venue was used. Removing it re-runs recognition without the hint; it does not change the entry's logged location.
- **Privacy:** only the venue name and category are sent to the recognize-food endpoint. Never coordinates, address or Place ID. The venue is not stored with the AI usage record beyond what the prompt already logs.

#### Contract & compatibility

- `AiFoodPhotoRequestSchema` gains an optional `venue: { name: string (≤ 80), category?: string (≤ 40) }`. Strictly additive.
- Older servers parse the request with a non-strict Zod object, so they drop the unknown `venue` field and recognize the photo as before. The photo call therefore does **not** pass `requiredApiVersion`: that would block photo logging against an un-updated server, for a hint that's optional anyway. `DIANA_API_VERSION` is bumped to `4` so the capability is declared; Stage 2 confirms with a test that an older-shape server ignores the field.

#### Worked example

- Log Food Location resolved `Honest Greens` (`restaurant`) 20 minutes ago for this hour. The user photographs the plate.
- The request carries `venue: { name: "Honest Greens", category: "restaurant" }`.
- Without the hint: 9 generic items, e.g. "Lemon Herb Roasted Chicken Breast 130 g", "Cooked Black Rice 110 g".
- With the hint: the meal title becomes the menu dish (e.g. "Honest Greens — Lemon Chicken plate"), with components sized to that restaurant's standard serving.

### What it costs

- **Google Places:** at most one extra `/api/places/nearby` call per photo, and usually none, because the 0228 spatial cache (~50 m, 15 min) and the already-resolved meal place are reused.
- **Latency:** up to ~1.5 s extra before recognition, only when no place is cached yet. Skipped entirely on timeout.
- **Tokens:** about one extra prompt line (~40 tokens) per photo. Negligible.
- **Out of scope:** fetching the restaurant's website or menu. Considered and deferred: slower, an extra fetch on every photo, and it puts untrusted page content into the prompt.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
