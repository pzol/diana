# @diana/api

Next.js 16 headless BFF for Diana's Polish food database search and barcode lookup.

- Runs locally on port `8000` (`npm run api` from repo root).
- Queries `https://pl.openfoodfacts.org` with an honest User-Agent (`DianaCalorieTracker/1.0`), short timeouts, and an in-memory TTL cache.
- Always merges local curated Polish staples from `@diana/contracts` first so offline or upstream slowness degrades gracefully.
- Unit tests use fetch stubs and never hit the network.
- **Hard Rule — Backwards Compatibility:** Every API release MUST accept older mobile clients. Never break `POST /api/sync/push` for legacy payloads or schema versions, always gate new `SyncEntityType` values behind `syncCaps` in `GET /api/sync/pull`, keep all response/payload changes strictly additive, and make DB migrations idempotent and non-destructive. Audit all `apps/api` and `packages/contracts` diffs against the currently deployed commit before releasing.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
