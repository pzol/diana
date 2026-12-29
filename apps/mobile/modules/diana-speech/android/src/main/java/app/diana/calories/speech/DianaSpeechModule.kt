package app.diana.calories.speech

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.content.ContextCompat
import expo.modules.interfaces.permissions.Permissions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DianaSpeechModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var speechRecognizer: SpeechRecognizer? = null
  private var isListening = false
  private var isStopping = false
  private var sessionToken = 0L
  private var finalizeRunnable: Runnable? = null

  private fun mapErrorCode(error: Int): String = when (error) {
    SpeechRecognizer.ERROR_AUDIO -> "audio-capture"
    SpeechRecognizer.ERROR_CLIENT -> "aborted"
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed"
    SpeechRecognizer.ERROR_NETWORK,
    SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "network"
    SpeechRecognizer.ERROR_NO_MATCH,
    SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "busy"
    SpeechRecognizer.ERROR_SERVER,
    SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> "service-not-allowed"
    SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
    SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "language-not-supported"
    else -> "unknown"
  }

  private fun cancelFinalizeTimeoutOnMain() {
    finalizeRunnable?.let { mainHandler.removeCallbacks(it) }
    finalizeRunnable = null
  }

  private fun teardownOnMain(emitEnd: Boolean) {
    val wasListening = isListening
    isListening = false
    isStopping = false
    sessionToken += 1L
    cancelFinalizeTimeoutOnMain()

    speechRecognizer?.let { recognizer ->
      try {
        recognizer.cancel()
      } catch (_: Exception) {
        // Ignore cancel errors during teardown.
      }
      try {
        recognizer.destroy()
      } catch (_: Exception) {
        // Ignore destroy errors during teardown.
      }
    }
    speechRecognizer = null

    if (emitEnd && wasListening) {
      sendEvent("onSpeechEvent", mapOf("type" to "end"))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("DianaSpeech")

    Events("onSpeechEvent")

    OnDestroy {
      mainHandler.post {
        teardownOnMain(emitEnd = false)
      }
    }

    Function("isSupported") {
      val context = appContext.reactContext ?: return@Function false
      val onDeviceSupported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
      onDeviceSupported || SpeechRecognizer.isRecognitionAvailable(context)
    }

    AsyncFunction("getPermissions") { promise: Promise ->
      val permissionsManager = appContext.permissions
      if (permissionsManager == null) {
        promise.resolve(mapOf("granted" to false, "canAskAgain" to false))
        return@AsyncFunction
      }
      Permissions.getPermissionsWithPermissionsManager(
        permissionsManager,
        promise,
        Manifest.permission.RECORD_AUDIO,
      )
    }

    AsyncFunction("requestPermissions") { promise: Promise ->
      val permissionsManager = appContext.permissions
      if (permissionsManager == null) {
        promise.resolve(mapOf("granted" to false, "canAskAgain" to false))
        return@AsyncFunction
      }
      Permissions.askForPermissionsWithPermissionsManager(
        permissionsManager,
        promise,
        Manifest.permission.RECORD_AUDIO,
      )
    }

    AsyncFunction("start") { locale: String?, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("service-not-allowed", "React context is unavailable.", null)
        return@AsyncFunction
      }

      val hasPermission = ContextCompat.checkSelfPermission(
        context,
        Manifest.permission.RECORD_AUDIO,
      ) == PackageManager.PERMISSION_GRANTED
      if (!hasPermission) {
        promise.reject("not-allowed", "Microphone permission not granted.", null)
        return@AsyncFunction
      }

      val onDeviceAvailable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
      if (!onDeviceAvailable && !SpeechRecognizer.isRecognitionAvailable(context)) {
        promise.reject("service-not-allowed", "Speech recognition is not available on this device.", null)
        return@AsyncFunction
      }

      mainHandler.post {
        try {
          teardownOnMain(emitEnd = false)
          sessionToken += 1L
          val token = sessionToken

          val recognizer = if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
          ) {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
          } else {
            SpeechRecognizer.createSpeechRecognizer(context)
          }

          recognizer.setRecognitionListener(
            object : RecognitionListener {
              override fun onReadyForSpeech(params: Bundle?) {}
              override fun onBeginningOfSpeech() {}
              override fun onRmsChanged(rmsdB: Float) {}
              override fun onBufferReceived(buffer: ByteArray?) {}
              override fun onEndOfSpeech() {}
              override fun onEvent(eventType: Int, params: Bundle?) {}

              override fun onPartialResults(partialResults: Bundle?) {
                if (sessionToken != token) return
                val text = partialResults
                  ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                  ?.firstOrNull()
                  ?.trim()
                if (!text.isNullOrEmpty()) {
                  sendEvent(
                    "onSpeechEvent",
                    mapOf(
                      "type" to "result",
                      "transcript" to text,
                      "isFinal" to false,
                    ),
                  )
                }
              }

              override fun onResults(results: Bundle?) {
                if (sessionToken != token) return
                val text = results
                  ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                  ?.firstOrNull()
                  ?.trim()
                if (!text.isNullOrEmpty()) {
                  sendEvent(
                    "onSpeechEvent",
                    mapOf(
                      "type" to "result",
                      "transcript" to text,
                      "isFinal" to true,
                    ),
                  )
                }
                teardownOnMain(emitEnd = true)
              }

              override fun onError(error: Int) {
                if (sessionToken != token) return
                sendEvent(
                  "onSpeechEvent",
                  mapOf(
                    "type" to "error",
                    "code" to mapErrorCode(error),
                  ),
                )
                teardownOnMain(emitEnd = true)
              }
            },
          )

          val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            val trimmedLocale = locale?.trim()
            if (!trimmedLocale.isNullOrEmpty()) {
              putExtra(RecognizerIntent.EXTRA_LANGUAGE, trimmedLocale)
              putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, trimmedLocale)
            }
          }

          speechRecognizer = recognizer
          isListening = true
          isStopping = false
          recognizer.startListening(intent)
          sendEvent("onSpeechEvent", mapOf("type" to "start"))
          promise.resolve(null)
        } catch (err: Exception) {
          teardownOnMain(emitEnd = false)
          promise.reject("audio-capture", err.message ?: "Failed to start speech recognition.", err)
        }
      }
    }

    AsyncFunction("stop") { promise: Promise ->
      mainHandler.post {
        if (isListening && !isStopping) {
          isStopping = true
          val token = sessionToken
          try {
            speechRecognizer?.stopListening()
          } catch (_: Exception) {
            teardownOnMain(emitEnd = true)
            promise.resolve(null)
            return@post
          }
          cancelFinalizeTimeoutOnMain()
          val runnable = Runnable {
            if (sessionToken == token && isListening) {
              teardownOnMain(emitEnd = true)
            }
          }
          finalizeRunnable = runnable
          mainHandler.postDelayed(runnable, 1200L)
        }
        promise.resolve(null)
      }
    }

    AsyncFunction("abort") { promise: Promise ->
      mainHandler.post {
        teardownOnMain(emitEnd = true)
        promise.resolve(null)
      }
    }
  }
}
