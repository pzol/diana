---
id: ADR-0001-monorepo-and-local-first-data
title: Monorepo layout and local-first calorie log persistence
status: accepted
scope: apps/mobile, apps/api, packages/contracts
decided: 2026-12-20
---

# ADR-0001: Monorepo layout and local-first calorie log persistence

## Decision

- Use the Xenia npm-workspaces monorepo structure: `apps/mobile` (Expo SDK 58 / React Native 0.88 / Expo Router), `apps/api` (Next.js 16 BFF), and `packages/contracts` (shared Zod 4 schemas and pure domain logic).
- Keep all user food log entries, recent foods, custom foods, and daily targets local-first in `AsyncStorage` on device so logging works instantaneously and offline with zero backend dependency.
- Use `apps/api` as a lightweight BFF for cached Polish food search and barcode resolution, with a graceful client fallback when the BFF is unreachable.

## Why

- Calorie tracking fails if logging waits on network round-trips or an authenticated backend.
- Sharing `@diana/contracts` between mobile and BFF guarantees identical macro calculations, serving conversions, and Polish search normalization across both.
- Copying Xenia's defaults (`noUncheckedIndexedAccess`, type-aware ESLint, Prettier 120, Expo SDK 58, `src/ui/` token discipline) gives immediate consistency and quality gates.

## Consequences

- Mobile can be used standalone via `npm run mobile` without starting `apps/api`.
- Future multi-device cloud sync can layer cleanly on top of the local event/entry IDs.
