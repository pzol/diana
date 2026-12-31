# diana

A MacroFactor-inspired React Native (Expo) mobile app for calorie and macro tracking with an hourly food timeline, recents-first entry, day-by-day calorie calendar, copy/move workflows, and a Polish food database.

```text
apps/mobile  ── Expo / React Native (SDK 58), one codebase for iOS, Android and web
     │ Local-first persistence (AsyncStorage) + JSON over HTTPS (shapes from packages/contracts)
     ▼
apps/api     ── Next.js 16 BFF (App Router route handlers, Polish food search & barcode proxy)
     │ Curated Polish generic staples + Open Food Facts Poland (pl.openfoodfacts.org)
     ▼
packages/contracts ── Zod 4 schemas, arithmetic, Polish normalization, bundled staples catalog
```

| Path | What | Its own rules |
|---|---|---|
| `apps/api` | Next.js BFF (Polish food search & barcode cache) | `apps/api/AGENTS.md` |
| `apps/mobile` | Expo app, iOS + Android + Web | `apps/mobile/AGENTS.md` |
| `packages/contracts` | Zod schemas, macro math & Polish food staples shared by both | — |
| `spec/` | specs, ADRs and indexes | `spec/SPEC.log`, `spec/ADR.log` |

npm workspaces. Install from the root: `npm install`. Add mobile dependencies with
`npx expo install <pkg>` inside `apps/mobile`, so they match the Expo SDK.

# Hard Rule: API & Sync Backwards Compatibility

**Every API release MUST remain backwards compatible with older mobile clients.** Older builds stay
installed on phones after an API deploy and must continue to sync, authenticate, and query endpoints
without errors or data loss. Breaking older clients is never acceptable.

- **Sync push (`POST /api/sync/push`):**
  - Validation for newly added entity types or fields must be scoped strictly to those new types or
    present fields so legacy client payloads are always accepted.
- **Sync pull (`GET /api/sync/pull`):**
  - Keep payload and response changes strictly additive (optional new fields only; never remove,
    rename, or change the type of existing fields).
- **HTTP API:** Keep existing query parameters, auth flows, and response contracts additive-only.
- **Pre-release gate:** Before deploying `apps/api`, audit all `apps/api` and `packages/contracts`
  diffs since the currently deployed commit against these rules and ensure sync backwards-compat
  tests pass.

# Hard Rule: Forward-Safe API Version Check (New Mobile Features Requiring API Changes)

**Every new mobile addition that depends on an API change MUST declare and send its required API
version, and fail with a clean, user-friendly message if the server has not been updated yet.**
New mobile builds (e.g. Taildrop APKs or TestFlight betas) are frequently installed before `apps/api`
is deployed — users must never see raw 404/405/500 errors, HTML error pages, Zod/JSON parse crashes,
or cryptic network failures.

- All mobile calls to `apps/api` go through `dianaApiFetch`, directly or via `requestJson` /
  `requestAuthedJson`. Lint catches the common ways around it, not all of them.
- Whenever a mobile feature adds or depends on a new endpoint, new request/response field, or new
  server behavior, bump `DIANA_API_VERSION` in `@diana/contracts` and pass `requiredApiVersion` on
  that call.
- **Stage 1–3 gate:** Any spec touching both `apps/mobile` and `apps/api` must include the required
  API version check and tests covering the "new app vs. older un-updated API" fallback path.

# Hard Rule: Next-Launch Permission Onboarding for New OS Permissions

**Whenever a new OS permission is added to `SystemPermissionId`, it MUST be registered in
`PERMISSION_ONBOARDING_REGISTRY`** (`apps/mobile/src/lib/permissionOnboarding.ts`) so upgrading and
new users are asked during next-launch onboarding (and Guided Onboarding Step 4) whether they want
to enable it.

- Configure feature-level permissions as `strategy: "launch_prompt"` with plain-language copy, a
  privacy note, and any post-grant feature activation hook; reserve `strategy: "on_demand"` (with a
  required reason) for permissions requested inline at the point of use or handled by a dedicated
  onboarding flow.
- Enforced by TypeScript exhaustiveness (`Record<SystemPermissionId, PermissionOnboardingConfig>`)
  and `apps/mobile/src/lib/permissionOnboarding.test.ts`.

# Mandatory Five-Stage Factory

Every feature or non-trivial change moves forward through five mandatory stages (`status` in spec
front matter):

```text
spec ──▶ build ──▶ review ──▶ built (WRAPUP) ──▶ release
```

Do not skip a stage or implement a spec directly on `main`. Legacy statuses (`brief`, `plan`,
`reviewed`, `in-progress`, `shipped`, `obsolete`, `deferred`) remain recognized by `spec:gate` for
historical specs, but all new work uses `spec` → `build` → `review` → `built` → `release`.

Each stage has a matching global skill available to all agents: `factory-1-spec`, `factory-2-build`,
`factory-3-review`, `factory-4-built`, and `factory-5-release`.

## Stage 1 — `spec`

- Search existing specs and ADRs first: `npm run --silent spec:find -- <terms>`.
- Assign the next unique 4-digit spec number (`spec/NNNN-<short-name>.md`: `01xx-mobile-*` for
  mobile, `02xx-api-*` for API; never reuse a gap).
- Write front matter (`id`, `title`, `status: spec`, `created`, `updated`, `owner`, `tags`) and
  `## Brief` (`### Why`, `### What`, `### What it costs`), leaving `## Requirements`,
  `## Implementation plan`, and `## Shipped` as placeholders for later stages.
- Rebuild indexes (`npm run --silent spec:index`) and verify the gate
  (`npm run --silent spec:gate -- NNNN`).
- **Commit the spec on `main`** (stage `spec/NNNN-*.md` and `spec/SPEC.log` by name; spec-only
  commits skip `CHANGELOG.md`). Stop for operator approval before entering Stage 2.

## Stage 2 — `build`

- **Always work in a separate worktree for the spec.** Never implement a spec directly on `main`.
  From the `main` checkout, run:
  ```sh
  npm run --silent worktree:start -- NNNN <short-name>
  ```
  This verifies `spec/NNNN-*.md` is committed on `main`, creates a dedicated sibling worktree
  (`../diana-NNNN` on branch `spec/NNNN-<short-name>`), links local `.env.local` files if present
  (never `.env.production`), and installs dependencies if needed.
- **Review the spec first, then plan.** Before writing any code in the worktree:
  - Read the spec and every applicable ADR (`npm run --silent spec:find -- --adr <terms>`).
    Resolve all `!!!` operator comments and surface any contradictions before coding.
  - Set `status: build`, bump `updated`, and write concise `## Requirements` (observable
    acceptance) and `## Implementation plan` (one unticked `- [ ]` checkbox per independently
    deliverable slice naming its `Files` and `Interfaces`, ordered so tests stay green after each
    slice). Run `npm run --silent spec:gate -- NNNN`.
- **Use subagents to build in slices.** Delegate independent implementation slices to subagents
  working inside the spec's worktree. Run targeted tests and workspace typecheck per slice, tick
  completed plan boxes as slices land, and keep the spec reconciled if implementation changes a
  decision.

## Stage 3 — `review`

- Once all slices are built and plan boxes are ticked, set `status: review` and run a dedicated,
  read-only review of the full worktree diff by **Claude Opus at medium effort**.
- Nothing merges unreviewed — neither a delegate's diff nor your own.
- Every review must explicitly check for:
  1. **Regressions** (broken existing behavior, edge cases, contract/API/sync/persistence drift,
     missing tests).
  2. **AI slop** (over-engineering, speculative abstractions, redundant comments or wrappers,
     out-of-scope churn).
  3. **Duplication** (copy-pasted helpers or repeated logic across mobile, API, and contracts).
  4. **Security problems** (auth/owner-isolation gaps, injection, secret/token leaks, unsafe input
     handling, rate-limit or body-limit bypasses).
  5. **Obsolete and dead code** (unused exports, orphaned files/components, stale flags, leftover
     shims).
- Fix valid findings in the worktree and re-verify affected checks before entering Stage 4.

## Stage 4 — `built` (`WRAPUP`)

When the user says **WRAPUP** (or **wrapup**), take care of **all open issues** and bring all open
work to a release-ready state on `main`. Handle routine fixes autonomously; ask structured
**multi-select / multiple-choice questions** whenever a non-trivial decision is needed (e.g.
ambiguous conflict intent, destructive cleanup, or product/scope tradeoffs):

- Verify Stage 3 review is complete, every plan box is ticked, `## Shipped` lists what was built in
  past tense, and `status: built` (with `updated` bumped) passes `npm run --silent spec:gate -- NNNN`.
- Update `CHANGELOG.md` with one plain-language entry under `## Build N — unpushed` (matching
  `build.json`).
- Commit all remaining open files (staging files explicitly by name; `WRAPUP` explicitly overrides
  the single-task commit-only-when-asked restriction below).
- Merge the spec branch into `main` if not already merged, resolving any conflicts cleanly while
  preserving unrelated work on `main`.
- Run the release test & quality gates (`npm run typecheck`, `npm run lint`, `npm run format:check`,
  `npm run test`, and `npx expo-doctor` in `apps/mobile`).
- Remove merged-and-clean spec worktrees (`npm run --silent worktree:remove -- ../diana-NNNN` and
  `git branch -d <branch>`), prune prunable worktrees, and close any superseded or merged PRs.
- Leave `main` clean and ready to release (do not push unless asked).

## Stage 5 — `release`

When the user asks to **release** (or **ship**), publish the current `built` work to mobile:

- Verify `main` is clean and release quality gates pass.
- Finalize the release metadata: confirm/bump `build.json`, close `## Build N — unpushed` in
  `CHANGELOG.md` to `## Build N — YYYY-MM-DD`, add/update the guided **What's New** tour slides for
  build `N` (every new mobile release with user-facing changes must include a guided What's New tour
  for upgrading users — **never** include pure technical improvements, internal refactors, or
  internal diagnostics changes), set any released specs to `status: release` with `build: N` (and
  `updated` bumped, passing `npm run --silent spec:gate -- NNNN`), commit by name, and push `main`
  to `origin`.
- Run native release builds **sequentially** (never run Android Gradle and iOS `pod install` /
  `xcodebuild` concurrently on the same host):
  1. **Android APK + Taildrop to mobile:** run `npm run android:apk -- --send pzf8:` (or the
     operator's current Tailscale mobile peer) to build the `arm64-v8a` release APK and Taildrop
     it to the user's phone.
  2. **iOS TestFlight beta:** run `npm run ios:testflight` to archive, sign, export, and submit
     the new beta build to TestFlight (refresh iOS prebuild first if `build.json` or native config
     changed).
- Report the released build number, APK + Taildrop delivery status, TestFlight submission status,
  and pushed commit SHA.

# Commit only when asked

Never run `git commit` unless the current user message asks for it. Permission is per commit and
does not carry forward from an earlier message, a finished task or a green suite. Stage 1 (`spec`
commit on `main`), Stage 4 (`WRAPUP`), and Stage 5 (`release`, including push) explicitly authorize
their own commits.

Several agents may share the checkout. Preserve unrelated changes; never stash, amend, reset or
rebase another session's work. Stage only files edited for the task, by name. Never use
`git add -A`, `git add .` or `git commit -a`.

# Subagents

Delegate Stage 2 build slices to Antigravity `gemini-4-neon` with `thought_level: medium` and
runtime mode `full-access` by default, or the parent session's own mode when that is narrower. If
the model is not available, use Claude Opus at medium effort. Use another model or effort only when
the operator asks for it.

Stage 3 reviews always use Claude Opus at medium effort, read-only.

# Tests & Quality Gates

Match the test scope to the stage:

- **Building:** run only the tests of the files you changed, and typecheck only the workspace you
  touched. Before committing, run `npm run format` and `npm run lint --workspace @diana/<api|mobile|contracts>`.
- **Property tests** (`*.property.test.ts`, fast-check) state invariants over generated data.
- **Release:** run `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run test`, and
  `npx expo-doctor` in `apps/mobile`.

Report the verdict rather than pasting logs.

# Compute & Build Hygiene

Agent sessions are frequently bottlenecked by local CPU/RAM contention during native builds and
repeated full-monorepo checks. Follow these guardrails:

- **Never run Android Gradle and iOS `pod install` / `xcodebuild` concurrently on the same host.**
  Run native builds sequentially so CocoaPods / Expo module scanning does not time out under CPU
  contention and Gradle/Xcode do not thrash RAM.
- **Target a single ABI (`arm64-v8a`) for local/Taildrop Android APKs.** Pass
  `-PreactNativeArchitectures=arm64-v8a --build-cache` (or `npm run build:android:apk --workspace @diana/mobile`)
  instead of compiling all four ABIs (`armeabi-v7a,arm64-v8a,x86,x86_64`). Use multi-ABI only for
  Play Store AAB releases.
- **Skip `expo prebuild` on JS/TS-only edits.** Only run `expo prebuild` when native dependencies,
  config plugins, or native `app.json` fields change; unnecessary prebuilds invalidate native caches.
- **Keep checks and reviews proportional.** During iteration, run single-file tests and
  `--workspace @diana/<pkg>` checks instead of the full monorepo suite. Avoid fanning out 4+ parallel
  `xhigh` subagents when one focused review pass suffices.
- **Keep build artifacts out of the repo root.** Write temporary APKs/IPAs to `/tmp` rather than
  the repository root so large binaries do not bloat file watchers, git status, or search indexes.

# Specs and ADRs

- **Delivery briefs** live in `spec/NNNN-*.md` (`01xx-mobile-*` for mobile, `02xx-api-*` for API).
- **ADRs** live in `spec/ADR-NNNN-*.md`. Only the operator may approve a change to an existing ADR.
- Search indexes before opening documents: `npm run --silent spec:find -- <terms>`.

**Build number, changelog, and release tour.** `build.json` holds the build number;
`apps/mobile/app.config.ts` carries it as `ios.buildNumber` and `android.versionCode`. Every change
adds one plain-language entry under `## Build N — unpushed` in `CHANGELOG.md`, and **every new
mobile release with user-facing changes must include a guided "What's New" tour** (step-by-step
highlight slides with optional "Try it" shortcuts for upgrading users) alongside the changelog.
**Never** include pure technical improvements, internal tooling/refactors, or internal diagnostics
changes in What's New tour slides (skip the tour if a build has no user-facing mobile changes).
