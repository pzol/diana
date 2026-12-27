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
`npx expo install <pkg>` inside `apps/mobile`, so they match the Expo SDK. Keep `react` and
`react-dom` at the same version in both apps. Expo native modules break on duplicates;
`npx expo-doctor` checks this.

# Commit only when asked

Never run `git commit` unless the current user message asks for it. Permission is per commit and
does not carry forward from an earlier message, a finished task or a green suite.

Several agents may share the checkout. Preserve unrelated changes; never stash, amend, reset or
rebase another session's work. Stage only files edited for the task, by name. Never use
`git add -A`, `git add .` or `git commit -a`.

# Wrapup

When the user says **wrapup**, bring all open work to a release-ready state on `main`:

- Run the release quality gates (`npm run typecheck`, `npm run lint`, `npm run format:check`,
  `npm run test`, and `npx expo-doctor` in `apps/mobile`) and ensure the diff is reviewed by Claude
  Opus at medium effort before landing.
- Commit all remaining open changes (staging files explicitly by name; wrapup explicitly overrides
  the single-task staging restriction above), merge the current branch into `main` if on a
  feature/worktree branch, prune prunable worktrees and remove only merged-and-clean worktrees, and
  close any superseded or merged PRs.
- Leave `main` clean and ready to release.

# Subagents

Delegate to Antigravity `gemini-4-neon` with `thought_level: medium` and runtime mode
`full-access` by default, or the parent session's own mode when that is narrower. If the model is
not available, use Claude Opus at medium effort. Use another model or effort only when the operator
asks for it.

Nothing merges unreviewed: Claude Opus at medium effort reviews every diff before its merge, a
delegate's and your own, read-only, for bugs, regressions, breaks of these rules and missing
tests.

# Tests & Quality Gates

Match the test scope to the stage:

- **Building:** run only the tests of the files you changed, and typecheck only the workspace you
  touched. Before committing, run `npm run format` and `npm run lint --workspace @diana/<api|mobile|contracts>`.
- **Quality gates:** `noUncheckedIndexedAccess`, `noFallthroughCasesInSwitch`, and
  `noImplicitOverride` are on everywhere. ESLint's type-aware rules (`switch-exhaustiveness-check`,
  `no-floating-promises`, `no-misused-promises`, `no-explicit-any`, `ban-ts-comment`) fail on new
  code. Prettier owns formatting (`printWidth: 120`, `quoteProps: "preserve"`). Property tests
  (`*.property.test.ts`, fast-check) state invariants over generated data and never use the network.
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
- Rebuild `spec/SPEC.log` and `spec/ADR.log` with `npm run --silent spec:index` after adding or
  renaming a spec or ADR. Check gates with `npm run --silent spec:gate -- NNNN`.

**Build number and changelog.** `build.json` holds the build number; `apps/mobile/app.config.ts`
carries it as `ios.buildNumber` and `android.versionCode`. Every change adds one plain-language
entry under `## Build N — unpushed` in `CHANGELOG.md`.
