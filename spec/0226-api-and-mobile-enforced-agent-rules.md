---
id: 0226-api-and-mobile-enforced-agent-rules
title: Replace enforceable agent-file rules with types, lint rules and tests
status: spec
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

No runtime cost and no change to behavior or API responses. The test run gains a small `scripts` job. Adding a sync entity type or an API route now also means classifying it in one place.

## Requirements

_Written in Stage 2._

## Implementation plan

_Written in Stage 2._

## Shipped

_Written in Stage 4._
