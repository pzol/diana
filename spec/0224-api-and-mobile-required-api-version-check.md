---
id: 0224-api-and-mobile-required-api-version-check
title: Built-in required API version negotiation in standard mobile and API wrappers
status: release
build: 70
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [api, mobile, contracts, versioning, compatibility, ux]
---

# Built-in required API version negotiation in standard mobile and API wrappers

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **New mobile builds frequently ship before `apps/api` is deployed.** When a user installs a fresh Taildrop APK or TestFlight beta against an older server, calling a new endpoint or relying on a new response field fails with raw `404`/`405`/`500` errors, HTML error pages, or cryptic Zod schema mismatch messages.
- **Per-feature version checks are easy to forget and inconsistent.** Without built-in version negotiation in the standard mobile JSON client (`requestJson` / `requestAuthedJson`) and server proxy (`apps/api/src/proxy.ts`), every new feature has to reinvent un-updated-server detection and error copy.
- **Older mobile clients must never be broken.** Version enforcement must be strictly opt-in via a request header so existing installed builds continue working identically with zero changes.

### What

Build forward-safe API version negotiation directly into `@diana/contracts`, `apps/api`, and `apps/mobile`'s standard API wrapper (`authedJsonClient.ts`):

```text
Mobile (requestJson / requestAuthedJson, requiredApiVersion: N)
  ──▶ Sends:  X-Diana-Required-Api-Version: N
  ◀── Server: X-Diana-Api-Version: M  (or missing on older un-updated API)

Outcomes:
  1. Server updated (M >= N)              ──▶ normal response + schema parse
  2. Server enforces version (M < N)      ──▶ HTTP 426 { ok: false, code: "api_version_unsupported", error: "..." }
  3. Older server (no header, 404/405/501
     or 2xx without X-Diana-Api-Version>=N) ──▶ wrapper throws clean "newer server version" error
  4. Older client (no header sent)        ──▶ server ignores check; 100% backwards-compatible
```

- **Shared contract (`packages/contracts`):**
  - Export `DIANA_API_VERSION` (starting at `1`), `DIANA_API_VERSION_HEADER = "X-Diana-Api-Version"`, `DIANA_REQUIRED_API_VERSION_HEADER = "X-Diana-Required-Api-Version"`, `API_VERSION_UNSUPPORTED_CODE = "api_version_unsupported"`, `API_VERSION_UNSUPPORTED_MESSAGE = "This feature requires a newer server version. Please try again after the server is updated."`, plus pure header parsing & version comparison helpers.
- **Server enforcement & advertisement (`apps/api`):**
  - Update `apps/api/src/lib/cors.ts` to allow `X-Diana-Required-Api-Version` in `Access-Control-Allow-Headers`, expose `X-Diana-Api-Version` in `Access-Control-Expose-Headers`, and include `X-Diana-Api-Version` on CORS JSON responses.
  - Extend `apps/api/src/proxy.ts` to match `/api/:path*` (keeping `/diagnostics` internal-access protection unchanged):
    - Skip version checks on `OPTIONS` preflight requests.
    - When `X-Diana-Required-Api-Version` is present and greater than `DIANA_API_VERSION`, immediately return HTTP `426 Upgrade Required` with CORS headers and `{ ok: false, code: "api_version_unsupported", error: API_VERSION_UNSUPPORTED_MESSAGE, apiVersion: DIANA_API_VERSION, requiredApiVersion }`.
    - Attach `X-Diana-Api-Version` to all `/api/*` responses.
    - Requests without `X-Diana-Required-Api-Version` pass through untouched.
- **Standard mobile API wrapper for ALL Diana API calls (`apps/mobile`):**
  - Add `dianaApiFetch` (`apps/mobile/src/lib/dianaApiFetch.ts`) and `ApiVersionUnsupportedError` as the single standard wrapper for **all** calls from mobile to `apps/api`:
    - Always attaches `X-Diana-Required-Api-Version: String(requiredApiVersion)` (defaulting to `1` for existing baseline endpoints; new features requiring API changes pass their bumped `requiredApiVersion`).
    - On HTTP `426` (or JSON `code === "api_version_unsupported"`), throws `ApiVersionUnsupportedError` with `API_VERSION_UNSUPPORTED_MESSAGE`.
    - Whenever `requiredApiVersion > 1` and the server's `X-Diana-Api-Version` response header is missing or `< requiredApiVersion` (whether `404`/`405`/`501`/HTML or even `2xx` from an older un-updated server), immediately throws `ApiVersionUnsupportedError` with `API_VERSION_UNSUPPORTED_MESSAGE` instead of random HTTP or Zod schema errors.
    - Baseline `requiredApiVersion = 1` calls stay 100% compatible with older servers that do not yet emit `X-Diana-Api-Version`.
  - Wire `dianaApiFetch` into `requestJson` / `requestAuthedJson` (`apps/mobile/src/lib/authedJsonClient.ts`) and **all** remaining Diana API clients (`syncClient.ts`, `aiFoodClient.ts`, `foodSearch.ts` Diana API calls, `curatedFoodsCache.ts`, `foodGraphCache.ts`, `mealShare.ts`, `authStore.ts`, `deleteAccountCore.ts`, `leaderboardClient.ts`, `analytics/client.ts`, `telemetry/client.ts`), while keeping third-party calls (e.g. direct Open Food Facts) untouched. On web, baseline v1 calls omit `X-Diana-Required-Api-Version` so simple GETs incur zero extra CORS preflights and stay compatible with older API deployments before the API is updated; v2+ calls always send the header and `proxy.ts` answers their `OPTIONS` preflight cleanly with `optionsCors`.

### What it costs

No material cost. Adds one small header check in Next.js `proxy.ts` and a thin `dianaApiFetch` wrapper shared across mobile API clients; zero DB migrations, zero extra round trips on native or baseline web v1 calls, and 100% backwards-compatible with all older mobile clients and un-updated servers for baseline v1 calls.

## Requirements

- `@diana/contracts` exports `DIANA_API_VERSION` (`1`), `DIANA_MIN_API_VERSION` (`1`), `DIANA_API_VERSION_HEADER` (`"X-Diana-Api-Version"`), `DIANA_REQUIRED_API_VERSION_HEADER` (`"X-Diana-Required-Api-Version"`), `API_VERSION_UNSUPPORTED_CODE` (`"api_version_unsupported"`), `API_VERSION_UNSUPPORTED_MESSAGE`, `parseApiVersionHeader`, and `isApiVersionUnsupported`.
- `apps/api/src/lib/cors.ts` allows `X-Diana-Required-Api-Version` in `Access-Control-Allow-Headers`, exposes `X-Diana-Api-Version` in `Access-Control-Expose-Headers`, and attaches `X-Diana-Api-Version: String(DIANA_API_VERSION)` to CORS headers.
- `apps/api/src/proxy.ts` matches `/api/:path*` alongside `/diagnostics` and `/diagnostics/:path*`:
  - Fails closed with existing `/diagnostics` internal-access protection for any non-`/api` matched path (including encoded variants).
  - For `/api/*` `OPTIONS` preflight requests: returns `optionsCors(request)` when `Access-Control-Request-Headers` includes `x-diana-required-api-version` (so web v2+ calls to unimplemented routes reach `426`), and passes other `OPTIONS` requests through untouched.
  - Leaves requests without `X-Diana-Required-Api-Version` untouched (100% backwards-compatible with older clients).
  - Returns HTTP `426` with CORS headers, `Cache-Control: no-store`, `X-Diana-Api-Version`, and `{ ok: false, code: "api_version_unsupported", error: API_VERSION_UNSUPPORTED_MESSAGE, apiVersion: DIANA_API_VERSION, requiredApiVersion }` when `X-Diana-Required-Api-Version` is a positive integer greater than `DIANA_API_VERSION`.
  - Attaches `X-Diana-Api-Version` to passing `/api/*` responses.
- `apps/mobile/src/lib/dianaApiFetch.ts` exports `dianaApiFetch` and `ApiVersionUnsupportedError`:
  - Sends `X-Diana-Required-Api-Version` on every native call (defaulting to `DIANA_MIN_API_VERSION = 1`), and on web whenever `requiredApiVersion > DIANA_MIN_API_VERSION` (omitting it on web for baseline v1 calls so simple GETs avoid extra CORS preflights and work against older API deployments).
  - Throws `ApiVersionUnsupportedError` with `API_VERSION_UNSUPPORTED_MESSAGE` (or server-supplied message) if the response status is `426`.
  - When `requiredApiVersion > DIANA_MIN_API_VERSION`, also throws `ApiVersionUnsupportedError` if the server's `X-Diana-Api-Version` header is missing or `< requiredApiVersion` (catching un-updated servers returning `404`/`405`/`501`/HTML or stale `2xx` payloads).
  - Keeps baseline `requiredApiVersion = 1` calls compatible with older servers that omit `X-Diana-Api-Version`.
- `apps/mobile/src/lib/authedJsonClient.ts` (`requestJson` / `requestAuthedJson`) uses `dianaApiFetch`, accepts `requiredApiVersion` in client base options and per-call `init` (per-call overrides client default), and converts `ApiVersionUnsupportedError` into a clean `httpError` (`status: 426`, `detail: API_VERSION_UNSUPPORTED_MESSAGE`) rather than a raw HTTP or Zod schema error.
- All remaining mobile Diana API clients (`syncClient.ts`, `aiFoodClient.ts`, `foodSearch.ts` Diana API calls, `curatedFoodsCache.ts`, `foodGraphCache.ts`, `mealShare.ts`, `authStore.ts`, `deleteAccountCore.ts`, `leaderboardClient.ts`, `analytics/client.ts`, `telemetry/client.ts`) route their `apps/api` requests through `dianaApiFetch` while leaving third-party calls (e.g. direct Open Food Facts) untouched.
- Unit tests cover contracts parsing/comparison, `proxy.ts` + `cors.ts` enforcement and backwards compatibility, `dianaApiFetch` + `authedJsonClient` (including "new app v2+ vs older un-updated server" fallback paths), and existing mobile client suites stay green.

## Implementation plan

- [x] **Slice 1 — Shared API version contract & tests (`packages/contracts`)**
  - **Files:** `packages/contracts/src/apiVersion.ts`, `packages/contracts/src/apiVersion.test.ts`, `packages/contracts/src/index.ts`
  - **Interfaces:** `DIANA_API_VERSION`, `DIANA_MIN_API_VERSION`, `DIANA_API_VERSION_HEADER`, `DIANA_REQUIRED_API_VERSION_HEADER`, `API_VERSION_UNSUPPORTED_CODE`, `API_VERSION_UNSUPPORTED_MESSAGE`, `parseApiVersionHeader`, `isApiVersionUnsupported`.
- [x] **Slice 2 — Server CORS & global proxy enforcement (`apps/api`)**
  - **Files:** `apps/api/src/lib/cors.ts`, `apps/api/src/lib/cors.test.ts`, `apps/api/src/proxy.ts`, `apps/api/src/proxy.test.ts`
  - **Interfaces:** Update CORS allow/expose/version headers and Next.js `proxy` for `/api/:path*` with `426` enforcement and backwards-compatible pass-through.
- [x] **Slice 3 — Standard mobile API wrapper `dianaApiFetch` & `authedJsonClient` (`apps/mobile`)**
  - **Files:** `apps/mobile/src/lib/dianaApiFetch.ts`, `apps/mobile/src/lib/dianaApiFetch.test.ts`, `apps/mobile/src/lib/authedJsonClient.ts`, `apps/mobile/src/lib/authedJsonClient.test.ts`
  - **Interfaces:** `dianaApiFetch`, `ApiVersionUnsupportedError`, `isApiVersionUnsupportedError`; integrate `requiredApiVersion` into `requestJson` / `requestAuthedJson`.
- [x] **Slice 4 — Wire all remaining mobile Diana API clients (`apps/mobile`)**
  - **Files:** `apps/mobile/src/lib/sync/syncClient.ts`, `apps/mobile/src/lib/aiFoodClient.ts`, `apps/mobile/src/lib/foodSearch.ts`, `apps/mobile/src/lib/curatedFoodsCache.ts`, `apps/mobile/src/lib/foodGraphCache.ts`, `apps/mobile/src/lib/mealShare.ts`, `apps/mobile/src/lib/auth/authStore.ts`, `apps/mobile/src/lib/auth/deleteAccountCore.ts`, `apps/mobile/src/lib/leaderboardClient.ts`, `apps/mobile/src/features/analytics/client.ts`, `apps/mobile/src/features/telemetry/client.ts` (plus targeted test updates)
  - **Interfaces:** Route all `apps/api` requests through `dianaApiFetch` (passing custom `fetchImpl` through so test stubs continue working).

## Shipped

- Added shared API version constants (`DIANA_API_VERSION = 1`, `DIANA_MIN_API_VERSION = 1`, `DIANA_API_VERSION_HEADER`, `DIANA_REQUIRED_API_VERSION_HEADER`, `API_VERSION_UNSUPPORTED_CODE`, `API_VERSION_UNSUPPORTED_MESSAGE`) and pure parsing/comparison helpers (`parseApiVersionHeader`, `isApiVersionUnsupported`) in `packages/contracts/src/apiVersion.ts` with unit tests in `packages/contracts/src/apiVersion.test.ts`.
- Updated `apps/api/src/lib/cors.ts` and `apps/api/src/proxy.ts` (with Vitest tests in `cors.test.ts` and `proxy.test.ts`) to allow/expose the version headers, advertise `X-Diana-Api-Version` on all `/api/*` responses, answer `OPTIONS` preflights requesting `x-diana-required-api-version` with `optionsCors`, return structured `426 Upgrade Required` JSON when `X-Diana-Required-Api-Version > DIANA_API_VERSION`, fail closed for non-`/api` matched paths, and remain 100% backwards-compatible with older clients.
- Added `dianaApiFetch` and `ApiVersionUnsupportedError` (`apps/mobile/src/lib/dianaApiFetch.ts` + `dianaApiFetch.test.ts`) that sends `X-Diana-Required-Api-Version` on every native call and on web v2+ calls (omitting it on web baseline v1 calls to preserve CORS compatibility and avoid extra preflights), checks `426` and `X-Diana-Api-Version`, and surfaces the clean plain-language message instead of raw HTTP or Zod schema errors.
- Wired `dianaApiFetch` into `authedJsonClient.ts` (`requestJson` / `requestAuthedJson` with client-level and per-call `requiredApiVersion` support) and all remaining Diana API clients (`syncClient.ts`, `aiFoodClient.ts`, `foodSearch.ts` Diana BFF calls, `curatedFoodsCache.ts`, `foodGraphCache.ts`, `mealShare.ts`, `authStore.ts`, `deleteAccountCore.ts`, `leaderboardClient.ts`, `analytics/client.ts`, `telemetry/client.ts`) with full unit test coverage.
