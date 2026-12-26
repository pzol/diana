package app.diana.calories.ocr

import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlin.math.abs

class DianaOcrModule : Module() {
  private var recognizer: TextRecognizer? = null

  private fun getRecognizer(): TextRecognizer {
    val existing = recognizer
    if (existing != null) return existing
    val created = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    recognizer = created
    return created
  }

  private fun parseUri(raw: String): Uri {
    val trimmed = raw.trim()
    return if (trimmed.startsWith("file://") || trimmed.startsWith("content://")) {
      Uri.parse(trimmed)
    } else {
      Uri.fromFile(File(trimmed))
    }
  }

  private fun clamp01(value: Double): Double = value.coerceIn(0.0, 1.0)

  override fun definition() = ModuleDefinition {
    Name("DianaOcr")

    OnDestroy {
      recognizer?.close()
      recognizer = null
    }

    AsyncFunction("recognizeTextFromImage") { imageUri: String, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("OCR_NO_CONTEXT", "React context is unavailable.", null)
        return@AsyncFunction
      }

      val inputImage = try {
        InputImage.fromFilePath(context, parseUri(imageUri))
      } catch (err: Exception) {
        promise.reject("OCR_IMAGE_LOAD_FAILED", err.message ?: "Could not load image.", err)
        return@AsyncFunction
      }

      val rotated = inputImage.rotationDegrees == 90 || inputImage.rotationDegrees == 270
      val imgWidth = (if (rotated) inputImage.height else inputImage.width).coerceAtLeast(1).toDouble()
      val imgHeight = (if (rotated) inputImage.width else inputImage.height).coerceAtLeast(1).toDouble()

      getRecognizer()
        .process(inputImage)
        .addOnSuccessListener { visionText ->
          data class ExtractedLine(
            val text: String,
            val x: Double,
            val y: Double,
            val width: Double,
            val height: Double,
            val hasBox: Boolean,
          )

          val extracted = mutableListOf<ExtractedLine>()
          for (block in visionText.textBlocks) {
            for (line in block.lines) {
              val trimmed = line.text.trim()
              if (trimmed.isEmpty()) continue
              val rect = line.boundingBox
              if (rect != null) {
                extracted.add(
                  ExtractedLine(
                    text = trimmed,
                    x = clamp01(rect.left / imgWidth),
                    y = clamp01(rect.top / imgHeight),
                    width = clamp01(rect.width() / imgWidth),
                    height = clamp01(rect.height() / imgHeight),
                    hasBox = true,
                  ),
                )
              } else {
                extracted.add(
                  ExtractedLine(
                    text = trimmed,
                    x = 0.0,
                    y = 0.0,
                    width = 0.0,
                    height = 0.0,
                    hasBox = false,
                  ),
                )
              }
            }
          }

          // Strict total order by (y, x); JS row grouping handles near-equal y alignment.
          extracted.sortWith(compareBy<ExtractedLine>({ it.y }, { it.x }))

          val lines = extracted.map { line ->
            if (line.hasBox) {
              mapOf(
                "text" to line.text,
                "box" to mapOf(
                  "x" to line.x,
                  "y" to line.y,
                  "width" to line.width,
                  "height" to line.height,
                ),
              )
            } else {
              mapOf("text" to line.text)
            }
          }

          promise.resolve(mapOf("lines" to lines))
        }
        .addOnFailureListener { err ->
          promise.reject("OCR_RECOGNITION_FAILED", err.message ?: "Text recognition failed.", err)
        }
    }
  }
}
