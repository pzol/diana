---
id: 0137-mobile-voice-dictation-ai-and-food-search
title: Native voice dictation for AI photo context note and Add Food search
status: release
build: 62
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [mobile, voice, dictation, ai, food-log, search, ux]
---

# Native voice dictation for AI photo context note and Add Food search

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0101-mobile-food-log-timeline-and-calendar.md](./0101-mobile-food-log-timeline-and-calendar.md), [0132-mobile-ai-photo-post-snap-context.md](./0132-mobile-ai-photo-post-snap-context.md)

## Brief

### Why

- **Typing meal context or food queries one-handed while holding a plate or cooking is slow.** After snapping a photo in `AiFoodPhotoSheet`, users often want to add a quick clarification (e.g., *"cooked in a tablespoon of olive oil, 180 grams of chicken breast, no sugar"*) before tapping **Ask AI (1 credit)**. Likewise, when opening **Add Food** (`AddFoodSheet`), typing Polish or multi-word food names (e.g., *"twaróg półtłusty"*, *"pierś z kurczaka"*) takes multiple keystrokes.
- **Native speech recognition is instant, free, and private.** Both iOS (`SFSpeechRecognizer`, preferring on-device recognition when supported) and Android (`android.speech.SpeechRecognizer` / API 31+ `createOnDeviceSpeechRecognizer` with `EXTRA_PREFER_OFFLINE`) provide native dictation with live partial transcripts and Polish/English locale support without spending AI credits or storing audio.

### What

Add a tap-to-dictate microphone button powered by on-device native speech recognition to the two highest-frequency text inputs in the logging flow:

1. **AI Food Photo — Optional context note** (`AiFoodPhotoSheet`, post-snap `preview` and recoverable `retry` steps).
2. **Add Food — Food search bar** (`AddFoodSheet`, `search` mode bottom entry bar).

```text
  AI Food Photo (Preview / Retry)
  ┌──────────────────────────────────────────────────────────┐
  │ Optional context note                                    │
  │ [ e.g. cooked in olive oil, no sugar      (×) (🎙) ]     │
  └──────────────────────────────────────────────────────────┘

  Add Food (Search Bar)
  ┌──────────────────────────────────────────────────────────┐
  │ [ 🔍  Enter food: twaróg, kurczak…   (🎙) (✦) (║║) ]    │
  └──────────────────────────────────────────────────────────┘

  While listening:
  - Mic button highlights in active/recording state (stop icon) + subtle haptic
  - Live partial transcript streams directly into the field
  - Tapping again (or silence auto-stop) finalizes the text
```

#### 1. Local On-Device Speech Module (`apps/mobile/modules/diana-speech`)

- Build a lightweight, zero-dependency local Expo native module (`diana-speech`, following the same pattern as `diana-ocr` and `diana-health-connect`) so it stays compatible with Expo SDK 58 and `expo-doctor`:
  - **iOS (`Swift`):** Uses `SFSpeechRecognizer` + `AVAudioEngine` with `AVAudioSession` (`.record`, `.measurement`), requests `SFSpeechRecognizer.requestAuthorization` and microphone permission on first tap, streams partial and final results via Expo module events, and cleanly tears down the audio tap and session on stop/unmount.
  - **Android (`Kotlin`):** Uses `android.speech.SpeechRecognizer` with `RecognizerIntent.ACTION_RECOGNIZE_SPEECH` (`EXTRA_PARTIAL_RESULTS = true`), requests `RECORD_AUDIO` runtime permission on first tap, streams partial and final results on the main looper, and destroys the recognizer on stop/unmount.
  - **Web (`index.web.ts`):** Uses `window.SpeechRecognition` / `window.webkitSpeechRecognition` when available, otherwise reports `isSpeechRecognitionSupported() === false` so the mic button stays hidden gracefully.
- **Locale selection:** Uses the device's current locale (defaulting cleanly when unavailable) so Polish and English speakers get accurate food terms automatically without extra settings.
- **Native config (`app.json`):** Declares `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` on iOS, and `android.permission.RECORD_AUDIO` (plus `<queries>` for `android.speech.RecognitionService`) on Android.

#### 2. Reusable Dictation Hook & Pure Transcript Helpers (`apps/mobile/src/features/shared/`)

- **Pure transcript merging helpers** (unit-tested in Node without RN imports):
  - **Append mode (AI context note):** Preserves any existing text in the context note and appends the dictated phrase separated by a single space (trimmed and capped at `AI_PHOTO_MAX_NOTE_LENGTH`), replacing only the in-flight dictation segment as partial results update.
  - **Replace mode (Add Food search bar):** Replaces the search query with the live dictated transcript (trimmed) so the food search results update immediately as the user speaks.
- **Reusable `useVoiceDictation` hook:** Manages `idle | listening | error` state, permission requests, haptic feedback on start/stop, automatic stop on sheet close/unmount or field switch, and brief non-blocking inline error feedback (e.g., permission denied or no speech detected).

#### 3. UI Integration

- **Icon & `TextField`:** Add a `microphone` / `microphoneOff` (or `stop`) icon to `apps/mobile/src/ui/Icon.tsx` and an optional `trailingAccessory` slot on `TextField` (or right-aligned `IconButton`) so dictation integrates cleanly without duplicating input chrome.
- **`AiFoodPhotoSheet` (`preview` & `retry`):** Places the dictation button inside the `Optional context note` field. Tapping starts/stops listening, appends spoken context into `note` (capped at `AI_PHOTO_MAX_NOTE_LENGTH`), and stops automatically if the user taps **Ask AI**, **Retake**, **Gallery**, or closes the sheet.
- **`AddFoodSheet` (`search` mode):** Places a compact dictation `IconButton` in the bottom search bar alongside Clear / AI Photo / Barcode. Tapping starts/stops listening, streams the spoken food name into `query` (triggering normal local + remote search), and stops automatically if the user switches tabs, opens a modal, selects a food, or closes the sheet.
- **Graceful hiding:** On platforms/devices where speech recognition is unavailable, the mic button is omitted so there is no dead UI.

### What it costs

- **Native rebuild required:** Adds a new local Expo native module (`apps/mobile/modules/diana-speech`) and iOS/Android microphone + speech-recognition permissions in `app.json`, so the next native build will require `expo prebuild` (iOS + Android).
- **Zero external runtime dependencies or server cost:** Uses built-in OS speech APIs only — no new npm packages, no `apps/api` routes, no contract schema changes, no sync changes, and zero AI credits consumed.
- **Privacy:** Speech audio is processed solely by the OS speech recognizer; Diana never records, persists, or uploads audio files.

## Requirements

- **Local on-device speech module (`apps/mobile/modules/diana-speech`):**
  - Exposes `isSpeechRecognitionSupported()`, `requestSpeechPermissions()`, `startSpeechRecognition(options?)`, `stopSpeechRecognition()`, `abortSpeechRecognition()`, and `addSpeechEventListener(listener)` with typed `SpeechEvent` (`start`, `result`, `end`, `error`).
  - **iOS (`DianaSpeechModule.swift`):** Uses `SFSpeechRecognizer` (preferring `requiresOnDeviceRecognition` when supported and resolving `Locale.preferredLanguages` against `SFSpeechRecognizer.supportedLocales()`) + `AVAudioEngine` + `AVAudioSession` (restoring prior session category on teardown), requests both speech recognition and microphone permissions, emits partial and final transcripts, supports graceful `stop` (awaiting final result with timeout) vs immediate `abort`, auto-stops on silence (2 s after speech / 6 s no-speech), and tears down on audio interruptions, engine config changes, or module destruction.
  - **Android (`DianaSpeechModule.kt`):** Uses `android.speech.SpeechRecognizer` (API 31+ `createOnDeviceSpeechRecognizer` when available + `EXTRA_PREFER_OFFLINE`) on the main looper, requests `RECORD_AUDIO` runtime permission via Expo permissions, emits partial and final transcripts, supports graceful `stop` vs immediate `abort`, and destroys the recognizer on stop/error/destruction.
  - **Web (`index.web.ts`):** Wraps `SpeechRecognition` / `webkitSpeechRecognition` when available and returns `isSpeechRecognitionSupported() === false` otherwise.
  - **Native config (`apps/mobile/app.json`):** Declares `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` on iOS, and `android.permission.RECORD_AUDIO` (plus `<queries>` for `android.speech.RecognitionService` in `diana-speech/android/src/main/AndroidManifest.xml`) on Android.
- **Pure transcript helpers & dictation hook (`apps/mobile/src/features/shared/`):**
  - `mergeDictationTranscript(baseText, transcript, mode, maxLength?)` cleanly handles `"append"` (preserves `baseText`, joins with a single space, trims, and caps at `maxLength` while allowing live partial updates to replace only the in-flight segment) and `"replace"` (trims and replaces the field value).
  - `resolveDictationLocale()` picks a valid BCP-47 locale from device/Intl settings with safe fallback, and `formatDictationError(code)` maps native/web error codes to concise user-facing messages (suppressing benign cancel/no-speech noise cleanly).
  - Unit tests in `dictationHelpers.test.ts` cover append, replace, partial-to-final updates, whitespace normalization, max-length capping, locale resolution, and error formatting.
  - `useVoiceDictation` manages `idle | listening` state, inline error text (auto-clearing on next start or edit), permission checks, subtle `expo-haptics` feedback, and guaranteed `stopSpeechRecognition()` cleanup on unmount.
- **UI primitives (`apps/mobile/src/ui/`):**
  - `Icon.tsx` adds `"microphone"` (`microphone-outline`) and `"stop"` (`stop`) glyphs.
  - `TextField.tsx` supports an optional `trailingAccessory` ReactNode and `activeBorderColor` / listening highlight without breaking existing callers.
- **AI Food Photo context note dictation (`AiFoodPhotoSheet.tsx`):**
  - Shows a compact microphone `IconButton` inside the `Optional context note` `TextField` on `preview` and recoverable `retry` steps whenever `isSpeechRecognitionSupported()` is true.
  - Uses `"append"` mode capped at `AI_PHOTO_MAX_NOTE_LENGTH`, highlights the input and switches the button to a red stop state with a `Listening…` indicator while active, and automatically stops dictation on **Ask AI**, **Retake**, **Gallery**, or sheet close.
- **Add Food search bar dictation (`AddFoodSheet.tsx`):**
  - Shows a compact microphone `IconButton` in the `search` mode bottom entry bar alongside Clear / AI Photo / Barcode whenever `isSpeechRecognitionSupported()` is true.
  - Uses `"replace"` mode so spoken food names stream directly into `query` and update search results live, highlights the search bar with a `Listening…` indicator while active, and automatically stops dictation on tab switch, opening AI Photo/Barcode, selecting a food, or closing the sheet.

## Implementation plan

- [x] **Slice 1 — Local Expo speech module (`diana-speech`) and native permissions (`@diana/mobile`).**
  - **Files:** `apps/mobile/modules/diana-speech/expo-module.config.json`, `apps/mobile/modules/diana-speech/index.ts`, `apps/mobile/modules/diana-speech/index.web.ts`, `apps/mobile/modules/diana-speech/ios/DianaSpeech.podspec`, `apps/mobile/modules/diana-speech/ios/DianaSpeechModule.swift`, `apps/mobile/modules/diana-speech/android/build.gradle`, `apps/mobile/modules/diana-speech/android/src/main/AndroidManifest.xml`, `apps/mobile/modules/diana-speech/android/src/main/java/app/diana/calories/speech/DianaSpeechModule.kt`, `apps/mobile/app.json`
  - **Interfaces:** `SpeechEvent`, `SpeechPermissionResult`, `StartSpeechOptions`, `isSpeechRecognitionSupported`, `requestSpeechPermissions`, `startSpeechRecognition`, `stopSpeechRecognition`, `addSpeechEventListener`.

- [x] **Slice 2 — Pure transcript helpers, `useVoiceDictation` hook, and UI primitives (`@diana/mobile`).**
  - **Files:** `apps/mobile/src/features/shared/dictationHelpers.ts`, `apps/mobile/src/features/shared/dictationHelpers.test.ts`, `apps/mobile/src/features/shared/useVoiceDictation.ts`, `apps/mobile/src/ui/Icon.tsx`, `apps/mobile/src/ui/TextField.tsx`
  - **Interfaces:** `DictationMergeMode`, `mergeDictationTranscript`, `formatDictationError`, `resolveDictationLocale`, `useVoiceDictation`, `IconName` (`microphone`, `stop`), `TextField` (`trailingAccessory`, `listening`).

- [x] **Slice 3 — Integrate voice dictation into `AiFoodPhotoSheet` and `AddFoodSheet` (`@diana/mobile`).**
  - **Files:** `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`
  - **Interfaces:** `AiFoodPhotoSheet` context note dictation (append mode, `AI_PHOTO_MAX_NOTE_LENGTH` cap, auto-stop on submit/retake/gallery/close) and `AddFoodSheet` search bar dictation (replace mode, live search, auto-stop on mode switch/modal/select/close).

## Shipped

- Added the local zero-dependency Expo native speech module `apps/mobile/modules/diana-speech` (`DianaSpeechModule.swift` on iOS with `SFSpeechRecognizer` preferring on-device recognition, `Locale.preferredLanguages` resolution, silence auto-stop, interruption/config-change teardown, and audio session restore; `DianaSpeechModule.kt` on Android with API 31+ `createOnDeviceSpeechRecognizer` + `EXTRA_PREFER_OFFLINE` and graceful `stop` vs immediate `abort`; and `index.web.ts` Web Speech API wrapper) plus iOS/Android microphone and speech recognition permissions in `apps/mobile/app.json`.
- Added pure transcript merging, locale resolution, error formatting, and a monotonic-generation `createDictationSessionController` state machine in `apps/mobile/src/features/shared/dictationHelpers.ts` (covered by 23 unit tests in `dictationHelpers.test.ts`), the `useVoiceDictation` hook (with `AppState` background abort and user-edit abort), shared `DictationButton` / `DictationStatusLine`, `microphone` / `stop` icons in `apps/mobile/src/ui/Icon.tsx`, and `trailingAccessory` / `listening` border support in `apps/mobile/src/ui/TextField.tsx`.
- Integrated tap-to-dictate into **AI Food Photo** (`AiFoodPhotoSheet.tsx`, append mode in the post-snap `Optional context note` field) and **Add Food** (`AddFoodSheet.tsx`, replace mode in the bottom search bar with compact layout while a query is entered).
