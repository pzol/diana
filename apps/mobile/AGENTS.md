This is an Expo/React Native (SDK 58) mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Commands

```bash
npx expo install <package>  # ALWAYS use instead of npm add — resolves SDK-compatible versions
npx expo start              # start the dev server
npm run lint                # lint
npm run typecheck           # typecheck
npm run test                # node/tsx unit and property tests
npx expo-doctor             # diagnose dependency and config issues
```

## Navigation & Routing

- Routes live in `src/app/` — keep non-route code in `src/features/`, `src/store/`, `src/lib/`, and `src/ui/`.

## UI System (`src/ui/`)

- Use `@/ui` primitives (`Text`, `Heading`, `Button`, `Card`, `Icon`, `TextField`, `Sheet`, `Screen`, `Badge`, `Tappable`) and `themedStyles((c) => ...)` — no raw font families in screens.

## OS Permissions

- Whenever a new OS permission is added to `SystemPermissionId` (`src/features/settings/systemPermissionsCore.ts`), it MUST be registered in `PERMISSION_ONBOARDING_REGISTRY` (`src/lib/permissionOnboarding.ts`) — enforced by TypeScript exhaustiveness and `src/lib/permissionOnboarding.test.ts` — so upgrading and new users are asked during next-launch onboarding whether they want to enable it.
