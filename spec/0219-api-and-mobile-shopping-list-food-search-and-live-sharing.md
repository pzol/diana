---
id: 0219-api-and-mobile-shopping-list-food-search-and-live-sharing
title: Shopping list dual views (aisle/meal), food & meal search add, meal-aware removal, and live sharing
status: spec
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [api, mobile, contracts, plan, shopping-list, food-database, search, sharing, sync, sqlite, turso, ux]
---

# Shopping list dual views (aisle/meal), food & meal search add, meal-aware removal, and live sharing

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)
Related specs: [0144-mobile-weekly-shopping-list.md](./0144-mobile-weekly-shopping-list.md), [0201-api-and-mobile-record-sync.md](./0201-api-and-mobile-record-sync.md), [0202-google-auth-and-owner-binding.md](./0202-google-auth-and-owner-binding.md), [0203-apple-auth-and-owner-binding.md](./0203-apple-auth-and-owner-binding.md), [0204-api-and-mobile-account-deletion.md](./0204-api-and-mobile-account-deletion.md)

## Brief

### Why

- **Adding items to the shopping list ignores Diana's food and meal catalog.** Today `+ Add item` only accepts free-text strings and forces users to manually pick an aisle and type quantities, with no way to search normal foods or add a saved meal / recipe to break down into its ingredients.
- **Users cannot inspect their list by meal or remove meal-linked items safely.** Aisle grouping is great for walking the store, but when prepping or deciding what to skip, users need a **By meal** breakdown and a safe way to mark an ingredient *"Already have it"* or remove it with a clear warning about which meals depend on it.
- **Sharing a shopping list is a dead plain-text snapshot.** Exporting text to WhatsApp or Notes breaks the moment two people shop together or split errands: checking off an item on one phone never crosses it off for the other person, and users have to re-share a fresh snapshot every week.

### What

Upgrade **Plan → Shopping** with five cohesive capabilities: (1) **dual `By aisle` | `By meal` views**, (2) **food-search item addition** reusing Diana's normal food search pipeline, (3) **separate meal/recipe addition** that breaks down into selectable ingredients, (4) **meal-aware item removal & "Already have it"**, and (5) **permanent live sharing with registered Diana users** (with invite acceptance, global check-off sync, and offline resilience).

```text
  [ Plan Tab: Week | Shopping (5) | Library ]
  ┌──────────────────────────────────────────────────────────────────┐
  │ [ ● My list · Shared (1) ]  [ Anna's list ]                      │  ← dropdown at 3+ lists
  ├──────────────────────────────────────────────────────────────────┤
  │  <  📅 Wed 30 – Sun 3 (Today–Sun) ▾  >                           │
  │  [ By aisle ]  [ By meal ]      1 / 6 in cart · 5 to buy         │
  │  [ ↗ Share (1) ]  [ ↻ Reset ]                                    │
  ├──────────────────────────────────────────────────────────────────┤
  │ ⚡ Anna added 2 items · 1 needs more                     [View]  │  ← remote activity banner
  │ ADDED MEALS:  [ Makaron z indykiem (2 batches) ▾ ]               │  ← opens detail/remove sheet
  ├──────────────────────────────────────────────────────────────────┤
  │ PRODUCE                                               2 to buy   │
  │ [ ] Pomidory krojone                                   +400 g ⋯  │  ← reopened item!
  │     Bought 500 g by Anna · Need +400 g more                      │
  │ [ ] Potato gnochi                                     1,200 g ⋯  │
  │     10 meals                                                     │
  │ DAIRY & EGGS                                          1 to buy   │
  │ [ ] Skyr naturalny                                      450 g ⋯  │
  │     Added via search                                             │
  │ HIDDEN BY YOU (1) · Red cabbage                        [Restore] │
  ├──────────────────────────────────────────────────────────────────┤
  │                     [ + Add item ]  [ + Add meal ]               │  ← pinned bottom bar
  └──────────────────────────────────────────────────────────────────┘
```

#### 1. Dual Views: `By aisle` | `By meal`

- A compact **`By aisle` | `By meal`** toggle sits in the Shopping header (persisted per user, defaulting to `By aisle`).
- **`By aisle` (supermarket walking view):**
  - Groups deduplicated items by supermarket aisle (`Produce`, `Dairy & Eggs`, `Meat & Fish`, `Bakery`, `Pantry & Dry`, `Frozen`, `Drinks`, `Other`), always matching each item's resolved aisle and keeping the tab badge equal to `toBuyCount`.
  - Retains all `0144` sections: recipe batch round-up pills, reopened **`Need +X g more`** highlights, **`No longer needed`**, and **`Hidden by you/<Name>`** (kept distinct from `No longer needed`).
- **`By meal` (prep & planning view):**
  - Groups items into cards per **planned meal / recipe** from `WeekPlan` (e.g., `Breakfast hardboiled eggs · 5 meals`, `Makaron z indykiem · 4 servings`) and per **added meal** (`Makaron z indykiem · 2 batches = 8 servings · Added`), plus an **`Extras & added items`** card for single items added via search or custom text.
  - Each meal card shows its own ingredient quantities and check-off state. Checking off an ingredient in `By meal` contributes its quantity toward the shared `quantityAcquired` total (so if `Pomidory krojone` is `500 g` in Meal A and `400 g` in Meal B, checking it off in Meal B marks Meal B done and shows `Bought 400 g · Need +500 g more` in `By aisle`; checking it off in `By aisle` marks all `900 g` bought across both meal cards).
  - Tapping a meal card header or `⋯` lets users inspect/remove an added meal directly.

#### 2. Add Items Using Normal Food Search (with Free-Text Fallback)

- Tapping **`+ Add item`** (in the pinned bottom action bar, naming the target list when viewing a shared list, e.g., *"Add to Piotr's list"*) opens the **Add to Shopping List** sheet backed by Diana's normal food search pipeline (recents/logged foods, custom foods, curated Polish staples, local SQLite Open Food Facts, enabled online sources, and barcode scan).
- **Selecting a catalog food:**
  - Opens a compact quantity picker that steps by pack/serving unit when known (e.g. `2 cans · 800 g`, `3 tubs · 450 g`) with a tappable number for direct typing, and auto-infers the supermarket aisle (respecting saved overrides, editable inline).
  - **Duplicate & already-bought warnings:** If `foodId` is already on the list, shows an inline notice (`Already on list · 500 g for 5 meals`). If it was already checked off, explicitly warns: *"Anna already bought 500 g — adding 400 g reopens it for +400 g more."*
  - **Fast multi-item flow:** After tapping **Add**, the sheet stays open, clears and refocuses the search bar, and shows an inline **`Added · Undo`** toast so users can add multiple items in one pass.
  - Added items also support **Edit quantity** from their `⋯` menu.
- **Pinned free-text fallback:** A **`+ Add "<query>" as custom item`** row stays pinned above the keyboard whenever text is entered, preserving instant household extras (e.g., `"paper towels"`).

#### 3. Separately Add Meals & Recipes (Automatic Ingredient Breakdown)

- A separate **`+ Add meal`** button opens the **Meal & Recipe Picker** searching **Saved Meals**, **Recipes** (standard & baker's), and **Frequent Meals** without modifying `WeekPlan` or Food Log.
- **Unambiguous scaling & ingredient selection:**
  - Replaces ambiguous `2×` labels with explicit **`2 batches = 8 servings`** (plus a **Batches | Servings** toggle for recipes; `1 meal`, `2 meals`, … for saved/frequent meals).
  - Lists every scaled raw ingredient with a **pre-ticked checkbox** so users can uncheck pantry staples they already own before adding, plus merge/reopen badges (`Merges with 500 g on list` or `Reopens for +400 g`).
  - Pins **`+ Add N ingredients to shopping list`** to the sheet footer so long recipes never push the CTA off screen.
- **Added meals management:**
  - Snapshots selected ingredients onto `addedMeals` and sums matching ingredients by `foodId` (or normalized Polish name fallback) with `WeekPlan` ingredients.
  - Added meal chips open a detail sheet showing multiplier, ingredients, and **Remove meal** (with Undo toast and clear handling of any already-bought quantities — moving bought-but-no-longer-needed items to `No longer needed` rather than silently deleting them).

#### 4. Remove Any Item, "Already Have It", & Merged-Item Meal Warnings

- **Item `⋯` menu (consistent for owners and collaborators):**
  1. **Already have it** — fast 1-tap action with **no red warning** and an **Undo** toast; marks the item handled/hidden for this trip without friction.
  2. **Edit quantity** (for user-added single items).
  3. **Move to aisle** (remembered per `foodId`).
  4. **Remove from shopping list** (destructive).
- **Meal-linked & merged-item removal warning:**
  - Before removing any item tied to planned or added meals, Diana shows the **exact breakdown**: e.g., *"Pomidory krojone (900 g): 500 g for 5 planned meals + 400 g for Makaron z indykiem."*
  - When an item merges planned + added quantities, offers two explicit actions: **Remove only the added 400 g** or **Remove all 900 g** (alongside **Cancel**).
  - On a collaborator's view, copy explicitly refers to the owner's plan (e.g., *"Piotr's Week plan"*, never *"your"*).
  - Removed planned items move to **`Hidden by you/<Name> (N)`** with 1-tap **Restore** (storing the dismissed required quantity so a later increase resurfaces the delta). Single user-added items not tied to meals remove directly with an Undo toast.

#### 5. Permanent Live Sharing with Registered Contacts & Global Check-Off

- **Safe permanent sharing (`Share` sheet):**
  - **Permanent live sharing** sits at the top (no week date-range subtitle here — dates apply only to the **Export as text** section below).
  - Owner enters a registered Diana user's email (or picks an email from device Contacts when permitted).
  - **Confirmation + recipient acceptance:** Before creating the share, Diana confirms *"Share every week's list with a•••@example.com?"*. The share starts in **`Pending invite`** until the recipient accepts in their app, preventing accidental exposure from a mistyped address.
  - **No-account fallback:** If no registered Diana account exists for that email, keeps the typed email in the field and offers a **Send invite** button (via native OS share sheet) so the contact can install/sign in to Diana.
  - **Revoke & Leave confirmations:** Both **Remove** (owner) and **Leave** (collaborator) require confirmation before cutting access.
- **Global check-off, parity, & supermarket resilience:**
  - **Owner-locked date range:** The shared list tracks the owner's active week & date range so both participants always view the exact same list. Collaborators see the full list layout (`By aisle` | `By meal`, date range badge, `⋯` menu, added meals, `Hidden by …` section, `+ Add item`, `+ Add meal`) minus owner-only controls (e.g. managing share members or changing the week's date range). **Reset checks** is owner-only and explicitly warns that it clears progress for everyone on the shared list.
  - **Anti-jump & remote activity awareness:** Checking off an item crosses it off globally with actor attribution (`Checked off by Anna`). Remotely checked rows dim in place and only sink/reorder once the shopper is idle so rows never jump under their thumb. Remote adds, removals, or quantity increases surface a tappable banner (`Anna added 2 items · 1 needs more`) and tag affected rows.
  - **Reopened-item rule applies to adds too:** Adding quantity (via search or meal) to an already-checked item reopens it using `0144`'s `Bought X g · Need +Y g more` banner and highlight across all participants.
  - **Offline, stale, & revoked states:** Local taps apply optimistically and queue offline. The compact status line shows **`Live`** (green dot) only when freshly synced, switching cleanly to **`Offline · 3 changes waiting`**, **`Last synced 12 min ago`** (no green dot), or **`Access removed`** if revoked.
  - **List switcher scaling:** Shows pills for 2 lists (`My list` | `Piotr's list`) and switches to a compact dropdown selector at 3+ lists, remembering the last viewed list.
- **Auth & account deletion:**
  - Requires a signed-in Diana account (Google or Apple Bearer session); signed-out users retain plain-text export.
  - Account deletion (`DELETE /api/auth/account`) purges all shared lists owned by the user and removes all memberships/invites referencing them.

### What it costs

- **Backend schema & endpoints (`apps/api`):** Adds two Turso/SQLite tables (`shopping_list_shares` with `status: pending | active` for permanent owner↔member invites/memberships, and `shared_shopping_lists` storing owner-published snapshots + per-item LWW mutations with monotonic `rev`) plus authenticated REST routes under `/api/shopping-lists/shared/*` (list/fetch with `sinceRev` short-circuit, invite/accept/decline/revoke, publish owner snapshot, apply per-item mutation). Rate-limits email lookup to prevent account enumeration.
- **Client polling & optional contacts permission (`apps/mobile`):** Lightweight foreground polling (5–10 s with `sinceRev` short-circuit) only while the Shopping tab is open on an active shared list, plus pull-to-refresh and app-focus refresh. Optional device Contacts email picking (`expo-contacts` or manual email fallback) prompts for Contacts permission only when tapped; manual email entry works on all platforms with zero permissions.
- **No external push/WebSocket infrastructure:** Reuses the existing Next.js BFF + Turso/SQLite stack rather than introducing a WebSocket server or push-notification pipeline.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
