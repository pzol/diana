---
id: 0226-api-and-mobile-enforced-agent-rules
title: Replace enforceable agent-file rules with types, lint rules and tests
status: release
build: 71
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [api, mobile, contracts, tooling, lint, tests, sync, compatibility]
---

# Replace enforceable agent-file rules with types, lint rules and tests

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Prose rules only work when an agent reads and remembers them.** The agent files state hard rules (sync compatibility, the API wrapper, migrations, UI tokens) that nothing fails on when they are broken.
- **Some checks exist but never run.** `scripts/*.test.mjs` is not part of `npm run test`, `npm run check` or CI.

### What

- Every agent-file rule that a type, lint rule or test can enforce gets that check, and the enforced text is deleted from `AGENTS.md`, `apps/api/AGENTS.md` and `apps/mobile/AGENTS.md`.
- Rules that need judgment, describe process, or are only partly enforceable keep their text (for a partly enforced rule, only the enforced clause goes).
- Five deliberate bugs are planted one at a time, the whole check suite is run against each, and the catches and misses are reported as they are. No planted bug stays in the tree.

### What it costs

No runtime cost and no change to behavior or API responses. The test run gains a small `scripts` job. A new sync entity type must also be classified in `SYNC_ENTITY_CAPS`, and a new API route listed in `legacyClients.test.ts`. The mobile client keeps its own list of the capabilities it asks for (`syncEngine.ts`).

## Requirements

- **Sync entity types:** a `SyncEntityType` with no entry in `SYNC_ENTITY_CAPS` fails the typecheck, and one added without a capability fails a test. `GET /api/sync/pull` derives its gating from that map.
- **Older clients:** hand-written fixtures of released push and pull traffic, and of every released route, must keep passing. A new route must be listed under the API version that adds it.
- **Migrations:** tests reject `CREATE` without `IF NOT EXISTS`, drops, renames and `NOT NULL` columns without a default, run every `ensure*Schema` twice on one database, and upgrade a frozen copy of the released schema to every column a new database has. A new table must be added to that copy.
- **Mobile lint:** rejects direct `fetch`, literal hex/rgb colors, literal font families, `Text`/`Button` from `react-native` in screens, `@react-navigation/*`, `Tabs` from `expo-router`, and files in `src/app` without a default export.
- **Tests never use the network:** an unstubbed `fetch` rejects in all three workspaces.
- **Repo consistency:** tests cover one React version, the strict TypeScript flags, unique spec numbers and current spec indexes. `scripts/*.test.mjs` runs in `npm run test`, `npm run check` and CI.
- **CI:** `test`, `typecheck` and `lint` each run as their own check on pull requests and on `main`.
- Text is deleted only where one of these checks, or a check that already existed, covers it.

## Implementation plan

The slices share the lint config, the test runner and the agent files, so one session builds them in order.

- [x] **Sync, route and migration checks.** Files: `packages/contracts/src/sync.ts`, `apps/api/src/app/api/sync/pull/route.ts`, `apps/api/src/lib/legacyClients.test.ts`, `apps/api/src/lib/schemaMigrations.test.ts`. Interfaces: `SYNC_ENTITY_CAPS`.
- [x] **Mobile lint rules.** Files: `apps/mobile/eslint.config.js`, `apps/mobile/src/ui/tokens.ts`, the four files that held literal colors, `apps/mobile/src/lib/foodSearch.ts`. Interfaces: `fixedColors`.
- [x] **Test wiring and repo checks.** Files: `scripts/{check,run-tests,rebuild-spec-logs,no-network}.mjs`, `scripts/repo-rules.test.mjs`, `apps/api/vitest.config.ts`, the mobile and contracts `package.json`. Interfaces: `renderSpecLogs`, `SCRIPTS_TEST_ARGS`.
- [x] **Run typecheck and lint in CI**, in parallel with the tests. Files: `.github/workflows/test.yml`.
- [x] **Delete the enforced text.** Files: `AGENTS.md`, `apps/api/AGENTS.md`, `apps/mobile/AGENTS.md`.
- [x] **Plant five bugs** and run every check their files can affect against each. Result (tree hash identical afterwards):

| Planted bug | Caught by |
|---|---|
| New sync entity type with no capability | typecheck (contracts, api, mobile), lint (mobile) |
| Push record envelope made `.strict()` | `legacyClients.test.ts` |
| `mealShare.ts` calls `fetch` directly | lint (mobile) |
| Unguarded `ALTER TABLE` in a schema init | `schemaMigrations.test.ts` |
| Hard-coded color in a settings card | lint (mobile) |

CI used to run only `npm run test`, which catches the second and fourth. The other three need typecheck and lint, so CI now runs those too.

## Shipped

- Replaced the enforceable rules in the three agent files with checks and deleted their text. Rules that lint covers only partly kept a short line.
- Added `SYNC_ENTITY_CAPS` and derived the `GET /api/sync/pull` gating from it.
- Added `legacyClients.test.ts`, `schemaMigrations.test.ts` with a frozen released schema, and `scripts/repo-rules.test.mjs`.
- Added mobile lint rules for direct `fetch`, hard-coded colors and fonts, restricted imports and route files, and moved ten literal colors into `fixedColors`.
- Made every unstubbed `fetch` in a test fail, and added `scripts/*.test.mjs` to `npm run test` and `npm run check`.
- Ran typecheck and lint in CI next to the tests.
- Planted five bugs; the checks caught all five.
