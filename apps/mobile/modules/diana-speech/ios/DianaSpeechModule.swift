import AVFoundation
import ExpoModulesCore
import Foundation
import Speech

public class DianaSpeechModule: Module {
  private let queue = DispatchQueue(label: "app.diana.calories.speech")
  private var speechRecognizer: SFSpeechRecognizer?
  private var audioEngine: AVAudioEngine?
  private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
  private var recognitionTask: SFSpeechRecognitionTask?
  private var isListening = false
  private var isStopping = false
  private var hasReceivedTranscript = false
  private var sessionToken: UInt64 = 0

  private var silenceTimer: DispatchSourceTimer?
  private var finalizeTimer: DispatchSourceTimer?

  private var interruptionObserver: NSObjectProtocol?
  private var engineConfigObserver: NSObjectProtocol?

  private var audioSessionActivated = false
  private var previousAudioCategory: AVAudioSession.Category?
  private var previousAudioMode: AVAudioSession.Mode?
  private var previousAudioOptions: AVAudioSession.CategoryOptions?

  private func hasRecordPermission() -> Bool {
    if #available(iOS 17.0, *) {
      return AVAudioApplication.shared.recordPermission == .granted
    }
    return AVAudioSession.sharedInstance().recordPermission == .granted
  }

  private func isRecordPermissionUndetermined() -> Bool {
    if #available(iOS 17.0, *) {
      return AVAudioApplication.shared.recordPermission == .undetermined
    }
    return AVAudioSession.sharedInstance().recordPermission == .undetermined
  }

  private func requestRecordPermission(completion: @escaping (Bool) -> Void) {
    if #available(iOS 17.0, *) {
      AVAudioApplication.requestRecordPermission { granted in
        completion(granted)
      }
    } else {
      AVAudioSession.sharedInstance().requestRecordPermission { granted in
        completion(granted)
      }
    }
  }

  private func normalizeLocaleIdentifier(_ identifier: String) -> String {
    return identifier
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .replacingOccurrences(of: "_", with: "-")
      .lowercased()
  }

  private func languageCode(for locale: Locale, normalizedIdentifier: String) -> String? {
    if let code = locale.language.languageCode?.identifier.lowercased(), !code.isEmpty {
      return code
    }
    return normalizedIdentifier.split(separator: "-").first.map(String.init)
  }

  private func resolveRecognizer(requestedLocale: String?) -> SFSpeechRecognizer? {
    let trimmed = requestedLocale?.trimmingCharacters(in: .whitespacesAndNewlines)
    if let id = trimmed, !id.isEmpty, let matched = SFSpeechRecognizer(locale: Locale(identifier: id)) {
      return matched
    }

    let supportedLocales = Array(SFSpeechRecognizer.supportedLocales())
    let supportedByNormalizedId: [String: Locale] = Dictionary(
      supportedLocales.map { (self.normalizeLocaleIdentifier($0.identifier), $0) },
      uniquingKeysWith: { first, _ in first }
    )

    for preferred in Locale.preferredLanguages {
      let normalizedPreferred = self.normalizeLocaleIdentifier(preferred)
      if let exact = supportedByNormalizedId[normalizedPreferred],
         let recognizer = SFSpeechRecognizer(locale: exact) {
        return recognizer
      }

      let preferredLocale = Locale(identifier: preferred)
      if let langCode = self.languageCode(for: preferredLocale, normalizedIdentifier: normalizedPreferred) {
        if let langMatch = supportedLocales.first(where: { candidate in
          let normalizedCandidate = self.normalizeLocaleIdentifier(candidate.identifier)
          return self.languageCode(for: candidate, normalizedIdentifier: normalizedCandidate) == langCode
        }), let recognizer = SFSpeechRecognizer(locale: langMatch) {
          return recognizer
        }
      }
    }

    if let currentRecognizer = SFSpeechRecognizer(locale: Locale.current) {
      return currentRecognizer
    }
    return SFSpeechRecognizer(locale: Locale(identifier: "en-US")) ?? SFSpeechRecognizer()
  }

  private func mapSpeechErrorCode(_ error: Error) -> String {
    let nsError = error as NSError
    if nsError.domain == "kAFAssistantErrorDomain" {
      switch nsError.code {
      case 1110:
        return "no-speech"
      case 203, 216:
        return "aborted"
      case 1101, 1107:
        return "service-not-allowed"
      default:
        break
      }
    }
    if nsError.domain == NSURLErrorDomain {
      return "network"
    }
    return "recognition-error"
  }

  private func cancelTimersLocked() {
    self.silenceTimer?.setEventHandler {}
    self.silenceTimer?.cancel()
    self.silenceTimer = nil

    self.finalizeTimer?.setEventHandler {}
    self.finalizeTimer?.cancel()
    self.finalizeTimer = nil
  }

  private func scheduleSilenceTimerLocked(seconds: Double, token: UInt64) {
    self.silenceTimer?.setEventHandler {}
    self.silenceTimer?.cancel()

    let timer = DispatchSource.makeTimerSource(queue: self.queue)
    timer.schedule(deadline: .now() + seconds)
    timer.setEventHandler { [weak self] in
      guard let self = self else { return }
      guard self.sessionToken == token, self.isListening, !self.isStopping else { return }
      self.silenceTimer?.setEventHandler {}
      self.silenceTimer?.cancel()
      self.silenceTimer = nil

      if !self.hasReceivedTranscript {
        self.sendEvent("onSpeechEvent", [
          "type": "error",
          "code": "no-speech",
          "message": "No speech detected.",
        ])
        self.teardownLocked(emitEnd: true)
      } else {
        self.beginGracefulStopLocked()
      }
    }
    self.silenceTimer = timer
    timer.resume()
  }

  private func registerAudioObserversLocked(engine: AVAudioEngine, token: UInt64) {
    self.removeAudioObserversLocked()
    let center = NotificationCenter.default

    self.interruptionObserver = center.addObserver(
      forName: AVAudioSession.interruptionNotification,
      object: AVAudioSession.sharedInstance(),
      queue: nil
    ) { [weak self] notification in
      guard let self = self else { return }
      guard let rawType = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            let type = AVAudioSession.InterruptionType(rawValue: rawType),
            type == .began else {
        return
      }
      self.queue.async {
        guard self.sessionToken == token, self.isListening else { return }
        self.teardownLocked(emitEnd: true)
      }
    }

    self.engineConfigObserver = center.addObserver(
      forName: .AVAudioEngineConfigurationChange,
      object: engine,
      queue: nil
    ) { [weak self] _ in
      guard let self = self else { return }
      self.queue.async {
        guard self.sessionToken == token, self.isListening else { return }
        self.teardownLocked(emitEnd: true)
      }
    }
  }

  private func removeAudioObserversLocked() {
    let center = NotificationCenter.default
    if let observer = self.interruptionObserver {
      center.removeObserver(observer)
      self.interruptionObserver = nil
    }
    if let observer = self.engineConfigObserver {
      center.removeObserver(observer)
      self.engineConfigObserver = nil
    }
  }

  private func stopAudioCaptureLocked() {
    if let engine = self.audioEngine {
      if engine.isRunning {
        engine.stop()
      }
      engine.inputNode.removeTap(onBus: 0)
      self.audioEngine = nil
    }
    self.recognitionRequest?.endAudio()
  }

  private func beginGracefulStopLocked() {
    guard self.isListening, !self.isStopping else { return }
    self.isStopping = true

    self.silenceTimer?.setEventHandler {}
    self.silenceTimer?.cancel()
    self.silenceTimer = nil

    self.stopAudioCaptureLocked()

    let token = self.sessionToken
    self.finalizeTimer?.setEventHandler {}
    self.finalizeTimer?.cancel()

    let timer = DispatchSource.makeTimerSource(queue: self.queue)
    timer.schedule(deadline: .now() + 1.2)
    timer.setEventHandler { [weak self] in
      guard let self = self else { return }
      guard self.sessionToken == token, self.isListening else { return }
      self.teardownLocked(emitEnd: true)
    }
    self.finalizeTimer = timer
    timer.resume()
  }

  private func teardownLocked(emitEnd: Bool) {
    let wasListening = self.isListening
    self.isListening = false
    self.isStopping = false
    self.hasReceivedTranscript = false
    self.sessionToken &+= 1

    self.cancelTimersLocked()
    self.removeAudioObserversLocked()

    self.stopAudioCaptureLocked()
    self.recognitionRequest = nil

    self.recognitionTask?.cancel()
    self.recognitionTask = nil

    self.speechRecognizer = nil

    if self.audioSessionActivated {
      self.audioSessionActivated = false
      let audioSession = AVAudioSession.sharedInstance()
      try? audioSession.setActive(false, options: .notifyOthersOnDeactivation)
      if let category = self.previousAudioCategory,
         let mode = self.previousAudioMode,
         let options = self.previousAudioOptions {
        try? audioSession.setCategory(category, mode: mode, options: options)
      }
    }
    self.previousAudioCategory = nil
    self.previousAudioMode = nil
    self.previousAudioOptions = nil

    if emitEnd && wasListening {
      self.sendEvent("onSpeechEvent", ["type": "end"])
    }
  }

  public func definition() -> ModuleDefinition {
    Name("DianaSpeech")

    Events("onSpeechEvent")

    OnDestroy {
      self.queue.async {
        self.teardownLocked(emitEnd: false)
      }
    }

    Function("isSupported") { () -> Bool in
      return self.resolveRecognizer(requestedLocale: nil)?.isAvailable ?? false
    }

    AsyncFunction("getPermissions") { (promise: Promise) in
      let speechStatus = SFSpeechRecognizer.authorizationStatus()
      let granted = speechStatus == .authorized && self.hasRecordPermission()
      let canAskAgain = speechStatus == .notDetermined || self.isRecordPermissionUndetermined()
      promise.resolve([
        "granted": granted,
        "canAskAgain": canAskAgain,
      ])
    }

    AsyncFunction("requestPermissions") { (promise: Promise) in
      SFSpeechRecognizer.requestAuthorization { speechStatus in
        self.requestRecordPermission { micGranted in
          let granted = speechStatus == .authorized && micGranted
          let canAskAgain = granted
          promise.resolve([
            "granted": granted,
            "canAskAgain": canAskAgain,
          ])
        }
      }
    }

    AsyncFunction("start") { (locale: String?, promise: Promise) in
      self.queue.async {
        self.teardownLocked(emitEnd: false)

        guard SFSpeechRecognizer.authorizationStatus() == .authorized, self.hasRecordPermission() else {
          promise.reject("not-allowed", "Microphone or speech recognition permission not granted.")
          return
        }

        guard let recognizer = self.resolveRecognizer(requestedLocale: locale), recognizer.isAvailable else {
          promise.reject("service-not-allowed", "Speech recognition is currently unavailable.")
          return
        }

        do {
          let audioSession = AVAudioSession.sharedInstance()
          self.previousAudioCategory = audioSession.category
          self.previousAudioMode = audioSession.mode
          self.previousAudioOptions = audioSession.categoryOptions
          try audioSession.setCategory(.record, mode: .measurement, options: .duckOthers)
          try audioSession.setActive(true, options: .notifyOthersOnDeactivation)
          self.audioSessionActivated = true

          let request = SFSpeechAudioBufferRecognitionRequest()
          request.shouldReportPartialResults = true
          if recognizer.supportsOnDeviceRecognition {
            request.requiresOnDeviceRecognition = true
          }

          let engine = AVAudioEngine()
          let inputNode = engine.inputNode
          let recordingFormat = inputNode.outputFormat(forBus: 0)
          guard recordingFormat.sampleRate > 0, recordingFormat.channelCount > 0 else {
            throw NSError(
              domain: "DianaSpeech",
              code: -1,
              userInfo: [NSLocalizedDescriptionKey: "Audio input format is unavailable."]
            )
          }

          inputNode.removeTap(onBus: 0)
          inputNode.installTap(onBus: 0, bufferSize: 1024, format: recordingFormat) { [weak request] buffer, _ in
            request?.append(buffer)
          }

          engine.prepare()
          try engine.start()

          self.speechRecognizer = recognizer
          self.audioEngine = engine
          self.recognitionRequest = request
          self.isListening = true
          self.isStopping = false
          self.hasReceivedTranscript = false
          self.sessionToken &+= 1
          let token = self.sessionToken

          self.registerAudioObserversLocked(engine: engine, token: token)
          self.scheduleSilenceTimerLocked(seconds: 6.0, token: token)

          self.recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
            guard let self = self else { return }
            self.queue.async {
              guard self.sessionToken == token else { return }

              if let result = result {
                let transcript = result.bestTranscription.formattedString
                let isFinal = result.isFinal
                if !transcript.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                  self.hasReceivedTranscript = true
                }
                self.sendEvent("onSpeechEvent", [
                  "type": "result",
                  "transcript": transcript,
                  "isFinal": isFinal,
                ])
                if isFinal {
                  self.teardownLocked(emitEnd: true)
                  return
                }
                if !self.isStopping {
                  self.scheduleSilenceTimerLocked(seconds: 2.0, token: token)
                }
              }

              if let error = error {
                let code = self.mapSpeechErrorCode(error)
                self.sendEvent("onSpeechEvent", [
                  "type": "error",
                  "code": code,
                  "message": error.localizedDescription,
                ])
                self.teardownLocked(emitEnd: true)
              }
            }
          }

          self.sendEvent("onSpeechEvent", ["type": "start"])
          promise.resolve(nil)
        } catch {
          self.teardownLocked(emitEnd: false)
          promise.reject("audio-capture", error.localizedDescription)
        }
      }
    }

    AsyncFunction("stop") { (promise: Promise) in
      self.queue.async {
        if self.isListening {
          self.beginGracefulStopLocked()
        }
        promise.resolve(nil)
      }
    }

    AsyncFunction("abort") { (promise: Promise) in
      self.queue.async {
        self.teardownLocked(emitEnd: true)
        promise.resolve(nil)
      }
    }
  }
}
