---
id: 0137-mobile-voice-dictation-ai-and-food-search
title: On-device voice dictation for AI photo context note and Add Food search
status: spec
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [mobile, voice, dictation, ai, food-log, search, ux]
---

# On-device voice dictation for AI photo context note and Add Food search

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0101-mobile-food-log-timeline-and-calendar.md](./0101-mobile-food-log-timeline-and-calendar.md), [0132-mobile-ai-photo-post-snap-context.md](./0132-mobile-ai-photo-post-snap-context.md)

## Brief

### Why

- **Typing meal context or food queries one-handed while holding a plate or cooking is slow.** After snapping a photo in `AiFoodPhotoSheet`, users often want to add a quick clarification (e.g., *"cooked in a tablespoon of olive oil, 180 grams of chicken breast, no sugar"*) before tapping **Ask AI (1 credit)**. Likewise, when opening **Add Food** (`AddFoodSheet`), typing Polish or multi-word food names (e.g., *"twaróg półtłusty"*, *"pierś z kurczaka"*) takes multiple keystrokes.
- **On-device speech recognition is instant, free, and private.** Both iOS (`SFSpeechRecognizer`) and Android (`android.speech.SpeechRecognizer`) provide native dictation with live partial transcripts and Polish/English locale support without spending AI credits, requiring a server round-trip, or storing audio.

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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
