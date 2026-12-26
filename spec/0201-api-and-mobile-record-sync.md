---
id: 0201-api-and-mobile-record-sync
title: Idempotent record-level sync backend (Turso / SQLite) and Xenia-style mobile sync queue
status: built
created: 2026-12-25
updated: 2026-12-25
owner: pzol
tags: [api, mobile, contracts, sync, turso, sqlite, tailscale]
---

# Idempotent record-level sync backend (Turso / SQLite) and Xenia-style mobile sync queue

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Shipped

- Delivered `@diana/contracts` `ownerId`-scoped sync schemas (`SyncRecordEnvelope`, `SyncPushRequest/Response`, `SyncPullResponse`, `SyncStatusResponse`) and unit tests.
- Delivered `@diana/api` `@libsql/client` sync backend (`syncDb.ts` supporting local SQLite and Turso, `/api/sync/push`, `/api/sync/pull`, `/api/sync/status`, plus MCP Streamable HTTP server `/api/mcp`) with Vitest tests.
- Delivered `@diana/mobile` Xenia-style sync outbox (`SyncOutboxQueue` with crash-safe chunk swaps, `SyncEngine` with 5 s idle / 60 s max-wait, backoff, 400 batch splitting, and `pullIfNewer()` delta pull-on-activation), embedded `mini2` Tailscale URL (`http://100.93.140.117:8000`), Android cleartext security config, and **Server Sync** card in More & Settings.

## Brief

### Why

- **Local-first stays instant, server becomes the durable source of history.** Diana keeps writing locally to `AsyncStorage` with zero network latency, while replicating every change to a backend server so phone data is backed up, queryable from other machines (and future MCP/web clients), and survives device loss.
- **Record-level idempotency & multi-user isolation.** Every user has a unique `ownerId` (UUIDv4 persisted on device, separate from `deviceId`), and every record package (food entry, weigh-in, body fat %, lean body mass, saved meal, custom food, targets, goal plan, preferences) carries both `ownerId` and its own stable `recordId` + timestamp so retries, offline bursts, or out-of-order deliveries are safely idempotent and strictly isolated per owner.
- **Battery- and radio-friendly batching (Xenia pattern).** Instead of firing an HTTP request on every tap while logging a meal, mutations are held in a durable offline queue, coalesced per record, and flushed once the device is idle (5 s) or within 1 minute (`60 s` max wait), plus immediately on app backgrounding.
- **One SQL driver for local SQLite and Turso.** Using `@libsql/client` lets the server store data in a local SQLite file (`file:data/diana-sync.sqlite`) on `mini2` today and switch to hosted Turso (`libsql://...`) later via a single environment variable with zero schema or code changes.

### What

- **Shared sync contracts (`@diana/contracts`):**
  - Zod 4 schemas for record envelopes (`SyncRecordEnvelope`), batch push requests (`SyncPushRequest`), batch push responses (`SyncPushResponse`), pull/snapshot responses (`SyncPullResponse`), and server sync status (`SyncStatusResponse`).
  - Supported entity types:
    - Collection records (keyed by their own `id`): `food_entry`, `weight_entry`, `body_fat_entry`, `lean_body_mass_entry`, `saved_meal`, `custom_food`.
    - Singleton records (fixed `recordId: "singleton"`): `daily_targets`, `goal_plan`, `preferences` (timeline hours, `showAllHours`, `onlineFoodDbEnabled`, `hiddenMealSignatures`).
- **Backend sync API (`apps/api`, Next.js 16 + `@libsql/client`):**
  - `POST /api/sync/push` — validates `ownerId` consistency across the batch and transactionally applies idempotent record upserts and deletes (tombstones) using last-write-wins on `(owner_id, entity_type, record_id)` guarded by `client_updated_at`.
  - `GET /api/sync/pull` — requires `ownerId` and returns that owner's records updated after an optional `sinceSeq` cursor (optionally filtered by `entityType` / `dateFrom` / `dateTo`), enabling backup inspection, restore, and future MCP/multi-device reads.
  - `GET /api/sync/status` — returns server DB mode (`sqlite` vs `turso`), record counts by entity type, latest `serverSeq`, and last sync timestamp (scoped to `ownerId` when provided).
  - Optional bearer token auth (`DIANA_SYNC_TOKEN` env var; when configured, all `/api/sync/*` endpoints require `Authorization: Bearer <token>`; when unset on private Tailscale dev, allowed without auth).
  - CORS updated to allow `GET, POST, OPTIONS` and `Content-Type, Authorization`.
- **Xenia-style mobile sync queue & engine (`apps/mobile`):**
  - Pure, Node-testable `SyncOutboxQueue` (chunked `AsyncStorage` persistence modeled on Xenia's `AnalyticsQueue`) with per-`(entityType, recordId)` coalescing so rapid edits to the same record collapse into the latest revision while preserving unique `mutationId`s so in-flight ACKs never drop newer edits.
  - Pure, Node-testable `SyncEngine` (modeled on Xenia's `AnalyticsEngine`):
    - **Idle debounce:** `5_000 ms` after the last mutation.
    - **Max wait cap:** `60_000 ms` (1 minute) from the first queued mutation in a burst.
    - **Lifecycle triggers:** flush on `AppState` transition to `background` (and web `visibilitychange` hidden with `keepalive: true`), and flush pending items on `active` / mount.
    - **Batch sizing:** up to `50` records and `128 KB` UTF-8 per `POST /api/sync/push` request (halving dynamically if a batch exceeds the byte cap).
    - **Failure handling:** network / 5xx / 429 keep records queued with exponential backoff (`5s → 15s → 45s → 120s`, capped at 5 min); unrecoverable 4xx drops only the rejected batch and surfaces the error in Settings.
  - Pure `diffFoodLogState(prev, next, nowIso)` hooked into `foodLogStore.commit()` so every food log, weight, body fat, lean mass, meal, custom food, target, and goal plan mutation is automatically enqueued without duplicating sync calls across 25 UI actions.
  - One-time initial backfill (and manual **Full Sync Now** button) to push pre-existing local records to the server.
- **Embedded server URL & Android Tailscale reachability:**
  - `apps/mobile/app.config.ts` embeds `syncApiUrl` (overridable via `EXPO_PUBLIC_SYNC_API_URL`, defaulting to `mini2`'s Tailscale address `http://100.93.140.117:8000` for native APK builds).
  - Android `network_security_config.xml` (plus Expo config plugin) permits cleartext HTTP to Tailscale CGNAT (`100.64.0.0/10` / `100.93.140.117`) and `localhost` / `10.0.2.2` while keeping HTTPS-only for public internet hosts.
  - Compact **Cloud / Server Sync** card in **More & Settings** showing `ownerId` (copyable), server URL, connection status, pending queue count, last sync time, **Sync Now**, and **Full Backfill** button.

### What it costs

- Adds `@libsql/client` to `apps/api` (no new native mobile dependencies required — mobile uses existing `AsyncStorage`, `fetch`, and `AppState`).
- Requires `apps/api` running on `mini2` (port `8000`, bound to `0.0.0.0` or Tailscale IP) when syncing over Tailscale, until optionally pointed at a hosted Turso + Vercel deployment.
- Initial scope is **mobile → server push + server pull API** (read-only pull/inspection endpoint); full bidirectional multi-device conflict resolution on mobile is deferred to a follow-up spec.

## Requirements

1. **Per-user ownership & idempotent record packages:**
   - Each mobile install generates and persists a unique `ownerId` (UUIDv4, stored separately from `deviceId` so another device can later pair with the same `ownerId`).
   - Every syncable record carries `{ mutationId, ownerId, entityType, recordId, op: "upsert" | "delete", updatedAt, dateKey?, payload? }`.
   - Server rejects any batch where a record's `ownerId` differs from the request's `ownerId` (`400 Bad Request`).
   - Re-sending the same `mutationId` or an identical `(ownerId, entityType, recordId, updatedAt, op)` produces no duplicate rows and returns `200 OK` with the acknowledged `mutationId`.
   - A stale package (`updatedAt < existing.client_updated_at`) must not overwrite a newer record on the server and is still acknowledged so the client advances its queue.
2. **Database portability (SQLite & Turso):**
   - `apps/api` uses `@libsql/client` with `DIANA_SYNC_DB_URL` (default `file:data/diana-sync.sqlite`) and optional `DIANA_SYNC_AUTH_TOKEN`.
   - Schema auto-initializes idempotently on first use (`CREATE TABLE IF NOT EXISTS`).
   - All API unit/integration tests run against `:memory:` libSQL with zero network calls.
3. **Xenia-style hold-and-flush scheduling:**
   - Mutations are held for `5 s` of idle time and flushed no later than `60 s` after the first unsent mutation in a burst.
   - Transitioning the app to `background` (or web `visibilitychange` hidden) flushes immediately without waiting for timers.
   - Queue survives app restarts via chunked `AsyncStorage` persistence and never silently drops unsent records due to age.
   - Removing acknowledged mutations matches by `mutationId`, never by index/count, so edits made while a request is in flight are preserved.
4. **Embedded `mini2` Tailscale URL:**
   - APK embeds `http://100.93.140.117:8000` via `app.config.ts` (`extra.syncApiUrl`, overridable by `EXPO_PUBLIC_SYNC_API_URL`).
   - Android permits cleartext HTTP to `100.93.140.117` (Tailscale WireGuard tunnel) without opening cleartext globally to the public internet.
5. **Zero regression to local-first UX:**
   - Logging, editing, deleting, or syncing Health Connect never blocks on network calls or fails if `mini2` is unreachable.

## Implementation details

### Database Schema (`apps/api/src/lib/syncDb.ts`)

```sql
CREATE TABLE IF NOT EXISTS sync_records (
  owner_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
  date_key TEXT,
  payload_json TEXT,
  client_updated_at TEXT NOT NULL,
  server_seq INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, entity_type, record_id)
);

CREATE INDEX IF NOT EXISTS idx_sync_records_owner_seq ON sync_records (owner_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_sync_records_owner_type_date ON sync_records (owner_id, entity_type, date_key);

CREATE TABLE IF NOT EXISTS sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_devices (
  owner_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  app_version TEXT,
  build_number INTEGER,
  last_sync_at TEXT NOT NULL,
  last_server_seq INTEGER NOT NULL,
  PRIMARY KEY (owner_id, device_id)
);
```

- `server_seq` is allocated monotonically inside the push transaction (via `sync_meta` counter `last_server_seq`) so `GET /api/sync/pull?sinceSeq=N` is strictly ordered and works identically in local SQLite and remote Turso.
- Deletes store `op = 'delete'` and `payload_json = NULL` (tombstone) so deleted records are never resurrected by stale retries and pull consumers can observe deletions.

### API Endpoints (`apps/api/src/app/api/sync/`)

- `POST /api/sync/push`
  - Body: `{ schemaVersion: 1, ownerId, deviceId, platform, appVersion?, build?, records: SyncRecordEnvelope[] }` (max 100 records/request; every record's `ownerId` must match the top-level `ownerId`).
  - Returns: `{ ok: true, ownerId, serverSeq, applied, ignoredStale, ackedMutationIds: string[], serverTime }`.
- `GET /api/sync/pull?ownerId=<uuid>&sinceSeq=0&entityType=...&dateFrom=...&dateTo=...&limit=500`
  - Returns: `{ ownerId, serverSeq, hasMore, records: SyncServerRecord[] }`.
- `GET /api/sync/status?ownerId=<uuid>`
  - Returns: `{ ok: true, driver: "sqlite" | "turso", ownerId?, serverSeq, totalRecords, countsByType, lastSyncAt }`.

### Mobile Modules (`apps/mobile/src/lib/sync/`)

- `syncDiff.ts` (pure, Node-testable): `diffFoodLogState(prev, next, nowIso)` + `snapshotAllSyncRecords(state, nowIso)` for initial backfill.
- `syncQueue.ts` (pure, Node-testable): `SyncOutboxQueue` — chunked `AsyncStorage` persistence (`diana.sync.q.*`), coalesces by `(entityType, recordId)`, removes by `mutationId`.
- `syncEngine.ts` (pure, Node-testable): `SyncEngine` — `IDLE_DEBOUNCE_MS = 5_000`, `MAX_WAIT_MS = 60_000`, byte-capped batching (`128 KB`), exponential backoff on transient failures, `AppState` + web visibility flush hooks, debug/status subscription for Settings UI.
- `syncClient.ts` (RN wiring): instantiates singleton `SyncEngine` with `AsyncStorage`, `fetch`, embedded `syncApiUrl`, and `foodLogStore` commit hook + `_layout.tsx` lifecycle wiring.

## Implementation plan

### Task 1: Shared sync contracts
**Files:** `packages/contracts/src/sync.ts`, `packages/contracts/src/sync.test.ts`, `packages/contracts/src/index.ts`
- [x] Deliver Zod 4 schemas and unit tests for `ownerId`-scoped `SyncEntityType`, `SyncRecordEnvelope`, `SyncPushRequest`, `SyncPushResponse`, `SyncPullResponse`, and `SyncStatusResponse`.

### Task 2: Server SQLite / Turso sync backend
**Files:** `apps/api/package.json`, `apps/api/src/lib/syncDb.ts`, `apps/api/src/lib/syncDb.test.ts`, `apps/api/src/lib/cors.ts`, `apps/api/src/app/api/sync/push/route.ts`, `apps/api/src/app/api/sync/pull/route.ts`, `apps/api/src/app/api/sync/status/route.ts`
- [x] Deliver `@libsql/client`-backed `syncDb.ts` (local SQLite default + Turso URL support, optional `DIANA_SYNC_TOKEN` auth), `/api/sync/push`, `/api/sync/pull`, `/api/sync/status` with CORS, and Vitest tests covering owner isolation, idempotency, stale-write rejection, tombstones, and pagination.

### Task 3: Mobile Xenia-style sync queue, diffing, and lifecycle wiring
**Files:** `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncQueue.ts`, `apps/mobile/src/lib/sync/syncEngine.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/sync/syncClient.ts`, `apps/mobile/src/lib/sync/sync.test.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/app/_layout.tsx`
- [x] Deliver persistent per-user `ownerId`, pure `diffFoodLogState` / `snapshotAllSyncRecords` / `applyServerSyncRecords`, crash-safe chunked `SyncOutboxQueue`, `SyncEngine` (`5 s` idle debounce, `60 s` max wait, backoff, `mutationId` ACK removal, activation delta pull), `foodLogStore` + `_layout.tsx` wiring, and Node unit tests.

### Task 4: Embedded `mini2` URL, Android network security config, and Settings UI
**Files:** `apps/mobile/app.config.ts`, `apps/mobile/plugins/withTailscaleCleartext.js`, `apps/mobile/android/app/src/main/res/xml/network_security_config.xml`, `apps/mobile/android/app/src/debug/res/xml/network_security_config.xml`, `apps/mobile/android/app/src/main/AndroidManifest.xml`, `apps/mobile/src/features/settings/SyncStatusCard.tsx`, `apps/mobile/src/features/settings/SettingsScreen.tsx`
- [x] Embed `http://100.93.140.117:8000` as default `extra.syncApiUrl`, configure Android cleartext allowance for `100.93.140.117` / localhost, and add the **Server Sync** card in More & Settings (owner ID, server URL, queue count, last sync, Sync Now, Full Backfill).
