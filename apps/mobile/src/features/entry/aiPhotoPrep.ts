import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat, type ImageManipulatorContext, type ImageRef } from "expo-image-manipulator";
import { AI_PHOTO_MAX_BASE64_LENGTH } from "@diana/contracts";
import { computeDownscaleResize, resolvePhotoDimensions } from "./aiFoodHelpers";

export type PreparedAiPhotoResult = { ok: true; base64: string } | { ok: false; reason: "encode_failed" | "too_large" };

export type PreparePhotoForAiOptions = {
  uri: string;
  width?: number | null;
  height?: number | null;
  maxEdge: number;
  compress: number;
};

/**
 * Downscales a local photo URI to a bounded JPEG base64 string for AI upload,
 * releasing native manipulator handles and deleting any intermediate temp file
 * created by `expo-image-manipulator`. Never deletes the caller's source `uri`.
 */
export async function preparePhotoForAiUpload(options: PreparePhotoForAiOptions): Promise<PreparedAiPhotoResult> {
  const { uri, width, height, maxEdge, compress } = options;
  let manipulatedUri: string | undefined;
  let context: ImageManipulatorContext | undefined;
  let rendered: ImageRef | undefined;

  try {
    const initialDims = resolvePhotoDimensions({ width, height });
    const resize = initialDims ? computeDownscaleResize(initialDims.width, initialDims.height, maxEdge) : null;
    context = ImageManipulator.manipulate(uri);
    if (resize) {
      context.resize(resize);
    }
    rendered = await context.renderAsync();

    if (!initialDims) {
      const fallbackResize = computeDownscaleResize(rendered.width, rendered.height, maxEdge);
      if (fallbackResize) {
        rendered.release();
        rendered = undefined;
        context.release();
        context = ImageManipulator.manipulate(uri);
        context.resize(fallbackResize);
        rendered = await context.renderAsync();
      }
    }

    const saved = await rendered.saveAsync({
      compress,
      format: SaveFormat.JPEG,
      base64: true,
    });
    manipulatedUri = saved.uri;

    if (!saved.base64) {
      return { ok: false, reason: "encode_failed" };
    }
    if (saved.base64.length > AI_PHOTO_MAX_BASE64_LENGTH) {
      return { ok: false, reason: "too_large" };
    }

    return { ok: true, base64: saved.base64 };
  } finally {
    try {
      rendered?.release();
    } catch {
      // Non-fatal native image release error.
    }
    try {
      context?.release();
    } catch {
      // Non-fatal manipulator context release error.
    }
    if (manipulatedUri && manipulatedUri !== uri) {
      try {
        new File(manipulatedUri).delete();
      } catch {
        // Non-fatal manipulated temp photo cleanup error.
      }
    }
  }
}
