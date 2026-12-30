---
id: 0224-api-and-mobile-required-api-version-check
title: Built-in required API version negotiation in standard mobile and API wrappers
status: spec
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
  - Wire `dianaApiFetch` into `requestJson` / `requestAuthedJson` (`apps/mobile/src/lib/authedJsonClient.ts`) and **all** remaining Diana API clients (`syncClient.ts`, `aiFoodClient.ts`, `foodSearch.ts` Diana API calls, `curatedFoodsCache.ts`, `foodGraphCache.ts`, `mealShare.ts`, `authStore.ts`, `privacyClient.ts`, `leaderboardClient.ts`, `analytics/client.ts`, `telemetry/client.ts`), while keeping third-party calls (e.g. direct Open Food Facts) untouched.

### What it costs

No material cost. Adds one small header check in Next.js `proxy.ts` and a thin `dianaApiFetch` wrapper shared across mobile API clients; zero DB migrations, zero extra round trips, and 100% backwards-compatible with all older mobile clients and un-updated servers for baseline v1 calls.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
