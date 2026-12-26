import ExpoModulesCore
import Foundation
import ImageIO
import UIKit
import Vision

public class DianaOcrModule: Module {
  private func cgOrientation(from uiOrientation: UIImage.Orientation) -> CGImagePropertyOrientation {
    switch uiOrientation {
    case .up: return .up
    case .down: return .down
    case .left: return .left
    case .right: return .right
    case .upMirrored: return .upMirrored
    case .downMirrored: return .downMirrored
    case .leftMirrored: return .leftMirrored
    case .rightMirrored: return .rightMirrored
    @unknown default: return .up
    }
  }

  private func resolveFilePath(from uri: String) -> String {
    if let url = URL(string: uri), url.isFileURL {
      return url.path
    }
    return uri
  }

  public func definition() -> ModuleDefinition {
    Name("DianaOcr")

    AsyncFunction("recognizeTextFromImage") { (imageUri: String, promise: Promise) in
      let path = self.resolveFilePath(from: imageUri)

      DispatchQueue.global(qos: .userInitiated).async {
        var settled = false
        let settleLock = NSLock()
        let resolveOnce: ([String: Any]) -> Void = { value in
          settleLock.lock()
          defer { settleLock.unlock() }
          guard !settled else { return }
          settled = true
          promise.resolve(value)
        }
        let rejectOnce: (String, String) -> Void = { code, message in
          settleLock.lock()
          defer { settleLock.unlock() }
          guard !settled else { return }
          settled = true
          promise.reject(code, message)
        }

        guard let image = UIImage(contentsOfFile: path), let cgImage = image.cgImage else {
          rejectOnce("OCR_IMAGE_LOAD_FAILED", "Could not load image at \(imageUri)")
          return
        }

        let request = VNRecognizeTextRequest { req, error in
          if let error = error {
            rejectOnce("OCR_RECOGNITION_FAILED", error.localizedDescription)
            return
          }

          let observations = (req.results as? [VNRecognizedTextObservation]) ?? []
          struct ExtractedLine {
            let text: String
            let x: Double
            let y: Double
            let width: Double
            let height: Double
          }

          var extracted: [ExtractedLine] = []
          extracted.reserveCapacity(observations.count)

          for obs in observations {
            guard let candidate = obs.topCandidates(1).first else { continue }
            let text = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { continue }

            // Vision bounding boxes use bottom-left normalized coordinates; convert to top-left [0, 1].
            let rect = obs.boundingBox
            let topY = max(0.0, min(1.0, 1.0 - Double(rect.origin.y + rect.size.height)))
            extracted.append(
              ExtractedLine(
                text: text,
                x: max(0.0, min(1.0, Double(rect.origin.x))),
                y: topY,
                width: max(0.0, min(1.0, Double(rect.size.width))),
                height: max(0.0, min(1.0, Double(rect.size.height)))
              )
            )
          }

          // Strict total order by (y, x); JS row grouping handles near-equal y alignment.
          extracted.sort { a, b in
            if a.y != b.y {
              return a.y < b.y
            }
            return a.x < b.x
          }

          let lines: [[String: Any]] = extracted.map { line in
            [
              "text": line.text,
              "box": [
                "x": line.x,
                "y": line.y,
                "width": line.width,
                "height": line.height,
              ],
            ]
          }

          resolveOnce(["lines": lines])
        }

        request.revision = VNRecognizeTextRequestRevision3
        request.recognitionLevel = .accurate
        let supported = (try? request.supportedRecognitionLanguages()) ?? []
        let preferred = ["pl-PL", "en-US"].filter { supported.contains($0) }
        request.recognitionLanguages = preferred.isEmpty ? ["en-US"] : preferred
        request.usesLanguageCorrection = false

        let handler = VNImageRequestHandler(
          cgImage: cgImage,
          orientation: self.cgOrientation(from: image.imageOrientation),
          options: [:]
        )

        do {
          try handler.perform([request])
        } catch {
          rejectOnce("OCR_HANDLER_FAILED", error.localizedDescription)
        }
      }
    }
  }
}
