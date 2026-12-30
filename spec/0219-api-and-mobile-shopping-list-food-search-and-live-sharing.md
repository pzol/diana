---
id: 0219-api-and-mobile-shopping-list-food-search-and-live-sharing
title: Shopping list food/meal search add, meal-aware removal, and permanent live sharing
status: spec
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [api, mobile, contracts, plan, shopping-list, food-database, search, sharing, sync, sqlite, turso, ux]
---

# Shopping list food/meal search add, meal-aware removal, and permanent live sharing

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)
Related specs: [0144-mobile-weekly-shopping-list.md](./0144-mobile-weekly-shopping-list.md), [0201-api-and-mobile-record-sync.md](./0201-api-and-mobile-record-sync.md), [0202-google-auth-and-owner-binding.md](./0202-google-auth-and-owner-binding.md), [0203-apple-auth-and-owner-binding.md](./0203-apple-auth-and-owner-binding.md), [0204-api-and-mobile-account-deletion.md](./0204-api-and-mobile-account-deletion.md)

## Brief

### Why

- **Adding items to the shopping list ignores Diana's food and meal catalog.** Today `+ Add item` only accepts free-text strings and forces users to manually pick an aisle and type quantities, with no way to search normal foods or add a saved meal / recipe to break down into its ingredients.
- **Planned items cannot be removed from the shopping list.** If a user already has an ingredient at home or wants to skip buying it, the `...` menu only allows moving aisles — there is no way to remove a meal-derived item (with a clear warning that it belongs to planned meals).
- **Sharing a shopping list is a dead plain-text snapshot.** Exporting text to WhatsApp or Notes breaks the moment two people shop together or split errands: checking off an item on one phone never crosses it off for the other person, and users have to re-share a fresh snapshot every week.

### What

Upgrade **Plan → Shopping** with four cohesive capabilities: (1) **food-search item addition** reusing Diana's normal food search pipeline, (2) **separate meal/recipe addition** that breaks down into all ingredients, (3) **meal-aware item removal** for any list item, and (4) **permanent live sharing with registered Diana users** where any member's check-off crosses the item off globally.

```text
  [ Plan Tab: Week | Shopping (6) | Library ]
  ┌──────────────────────────────────────────────────────────────────┐
  │ [ My list (Shared · 1) ]  [ Anna's list ]                        │  ← shown when sharing
  ├──────────────────────────────────────────────────────────────────┤
  │  <  📅 Wed 30 – Sun 3 (Today–Sun) ▾  >                           │
  ├──────────────────────────────────────────────────────────────────┤
  │ 1 / 6 in cart · 17%                                   5 to buy   │
  │ [ + Add item ]  [ + Add meal ]  [ ↗ Share (1) ]                  │
  ├──────────────────────────────────────────────────────────────────┤
  │ ADDED MEALS:  Makaron z indykiem (2×) ✕                          │
  ├──────────────────────────────────────────────────────────────────┤
  │ PRODUCE                                               2 to buy   │
  │ [✓] ~~Pomidory krojone~~                               500 g  ⋯  │
  │     5 meals · Checked off by Anna                                │
  │ [ ] Potato gnochi                                    1,200 g  ⋯  │
  │     10 meals                                                     │
  │ [ ] Skyr naturalny (Added)                             450 g  ⋯  │
  │     Added via search                                             │
  └──────────────────────────────────────────────────────────────────┘
```

#### 1. Add Items Using Normal Food Search (with Free-Text Fallback)

- Tapping **`+ Add item`** opens an upgraded **Add to Shopping List** sheet backed by the same search pipeline as `AddFoodSheet` (recents/logged foods, custom foods, curated Polish staples, local SQLite Open Food Facts, enabled online sources, and barcode scan).
- **Selecting a catalog food:**
  - Opens a compact quantity step (grams or the food's known serving/piece units, e.g., `2 pcs`, `500 g`, `1 bottle`), pre-populated with a sensible default serving.
  - Auto-infers the supermarket aisle from the food's category/metadata and any saved aisle override (still editable before adding).
  - If that `foodId` is already on the current shopping list, displays an inline notice (e.g. `Already on list · 500 g for 5 meals`) so the user knows they are adding extra quantity.
  - Saves `foodId`, `name`, `grams`, optional `quantityLabel`, and `aisle` on the added item so it stays cleanly separated from meal-plan arithmetic while still inheriting aisle overrides and clean formatting.
- **Free-text household fallback:** Typing any non-food item (e.g., `"paper towels"`, `"dish soap"`) always keeps a persistent **`+ Add "<query>" as custom item`** action with optional quantity label and aisle selector.

#### 2. Separately Add Meals & Recipes (Automatic Ingredient Breakdown)

- A separate **`+ Add meal`** button in the Shopping action bar opens a **Meal & Recipe Picker** sheet searching the user's **Saved Meals**, **Recipes** (standard and baker's), and **Frequent Meals** (without adding anything to the `WeekPlan` or Food Log).
- **Servings / multiplier & preview:** Selecting a meal or recipe lets the user adjust the multiplier / servings count (default `1×` for saved/frequent meals, or `1 full batch` / custom servings for recipes) and shows the **live ingredient breakdown** (every raw ingredient, scaled quantity in grams/pieces, and inferred aisle) before tapping **Add ingredients to list**.
- **Breakdown & aggregation:**
  - Snapshots the meal's ingredients onto the shopping list (`addedMeals`) and breaks them down into individual ingredient rows grouped by supermarket aisle (respecting saved aisle overrides).
  - Deduplicates and sums matching ingredients by `foodId` (or normalized Polish name fallback) right alongside `WeekPlan` ingredients — updating the meal count/subtitle (e.g., `5 meals + 1 added meal` or `1 added meal`).
  - Displays a compact **`Added meals`** chip bar so the user can see which extra meals were added and remove an entire added meal in one tap (automatically subtracting its ingredients from the list totals).

#### 3. Remove Any Item (with Meal Warning for Planned Items)

- **Meal-linked items (`...` menu):** Expanding the `...` button on any item derived from planned or added meals opens an action sheet offering:
  1. **Move to aisle** (existing remembered aisle override).
  2. **Remove from shopping list** (destructive).
- **Meal-linked warning:** Before removing a meal-linked item, Diana displays a confirmation warning explicitly naming how many meals depend on it:
  - e.g., *"Pomidory krojone is needed for 5 planned meals (Wed 30 – Sun 3). Removing it hides it from this shopping list without changing your Week plan."*
  - Confirming records the item as dismissed for the active shopping range (storing its dismissed required quantity so a later increase in planned/added meals can resurface the delta if needed) and exposes a compact **`Removed (N)`** section/chip with 1-tap **Restore** in case it was removed by mistake.
- **User-added single items:** Can be removed directly without the meal warning (preserving quick cleanup for manual/search-added extras).

#### 4. Permanent Sharing with Registered Contacts & Global Check-Off

- **Permanent contact sharing (`Share` sheet):**
  - The **`Share`** sheet gains a **Live shared list** section above the existing plain-text export buttons (`Share remaining as text` / `Share full list as text`).
  - **Add a contact:** The list owner enters a contact's email address (or picks an email from device contacts when permitted) to permanently share their shopping list with that **registered Diana user**.
  - **Registered-user resolution:** The backend resolves the email against `owner_identities` (case-insensitive, excluding deleted accounts). If no registered Diana account exists for that email, the app explains clearly that the contact must sign in to Diana first.
  - **Permanent across weeks:** Sharing is stored as a durable owner-to-member relationship (`shopping_list_shares`). Both users stay connected week after week without re-sharing each week, until the owner revokes access or the collaborator leaves.
- **Global check-off & collaborative edits:**
  - Any participant (owner or shared contact) can **check off / uncheck** items, **add items** (via food search or free text), and **remove items** (with the same meal-linked warning on planned items).
  - Checking off an item crosses it off **globally** for all participants, annotating who checked it off when it was another member (e.g., `Checked off by Anna`).
  - **Per-item conflict safety:** Check-offs, added items, and dismissals sync per item key with a monotonic server revision (`rev`) and per-item `updatedAt` (last-write-wins per item), so two people shopping in different aisles simultaneously never clobber each other's check-offs.
  - **Live refresh & offline resilience:** Local taps apply optimistically and push immediately (or queue for replay if offline). While the Shopping tab is open on a shared list, the client polls lightly (using `sinceRev` / `304`-style no-change responses) and refreshes on app focus and pull-to-refresh.
- **Shared list switcher:**
  - Users with one or more lists shared *with* them see a compact switcher at the top of **Plan → Shopping** (`My list` | `<Owner>'s list`) so each household member's week plan remains unambiguous while allowing instant check-offs on any shared list.
- **Auth & privacy boundaries:**
  - Live sharing requires a signed-in Diana account (Google or Apple Bearer session). Signed-out users can still use plain-text export.
  - Only the owner and explicitly added members can read or mutate a shared shopping list; revoking access immediately cuts off server reads/writes.
  - Account deletion (`DELETE /api/auth/account`) purges all shared shopping lists owned by the user and removes their memberships from others' lists.

### What it costs

- **Backend schema & endpoints (`apps/api`):** Adds two Turso/SQLite tables (`shopping_list_shares` for permanent owner↔member relationships and `shared_shopping_lists` / item-mutation state keyed by `owner_id + week_key + range_key` with monotonic `rev`) plus authenticated REST routes under `/api/shopping-lists/shared/*` (list/fetch, add/remove member, publish snapshot, apply per-item mutation). Rate-limits email lookup to prevent account enumeration.
- **Client polling & optional contacts permission (`apps/mobile`):** Lightweight foreground polling (e.g. 5–10 s interval with `sinceRev` short-circuit) only while the Shopping tab is visible and a list is actively shared. Optional device contact email picking (`expo-contacts` or manual email entry fallback) requires a runtime Contacts permission prompt only if the user taps "Pick from Contacts"; manual email entry works on all platforms with zero permissions.
- **No external push/WebSocket infrastructure:** Uses the existing Next.js BFF + Turso/SQLite stack with short-circuit `sinceRev` polling rather than introducing a WebSocket server or push-notification pipeline.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
