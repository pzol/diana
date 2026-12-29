import { FOOD_PHOTO_MAX_BASE64_LENGTH, FOOD_PHOTO_MAX_EDGE, FOOD_PHOTO_STORAGE_QUALITY } from "@diana/contracts";

export type PreparedStoragePhoto = {
  imageBase64: string;
  width: number;
  height: number;
  mimeType: "image/jpeg";
};

export type StoragePhotoDownscaleAttempt = {
  maxEdge: number;
  compress: number;
};

export const STORAGE_PHOTO_ATTEMPTS: readonly StoragePhotoDownscaleAttempt[] = [
  { maxEdge: FOOD_PHOTO_MAX_EDGE, compress: FOOD_PHOTO_STORAGE_QUALITY },
  { maxEdge: FOOD_PHOTO_MAX_EDGE, compress: 0.45 },
  { maxEdge: 360, compress: 0.45 },
];

export type StoragePhotoEncodeOutput = { ok: true; imageBase64: string; width: number; height: number } | { ok: false };

/**
 * Estimates the decoded byte length of a standard base64-encoded string.
 */
export function estimateBase64ByteSize(base64: string): number {
  const cleaned = base64.replace(/\s+/g, "");
  if (cleaned.length === 0) return 0;
  let padding = 0;
  if (cleaned.endsWith("==")) padding = 2;
  else if (cleaned.endsWith("=")) padding = 1;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

/**
 * Formats a JPEG base64 payload as a `data:` URI for React Native `<Image />`.
 */
export function toJpegDataUri(base64: string): string {
  return `data:image/jpeg;base64,${base64}`;
}

/**
 * Formats a byte size for compact UI display (e.g. "0 KB", "38 KB", "1.2 MB").
 */
export function formatPhotoStorageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}

/**
 * Runs the bounded downscale ladder (`480 @ 0.65` -> `480 @ 0.45` -> `360 @ 0.45`),
 * returning the first JPEG whose base64 fits within `maxBase64Length`, or `null`
 * if encoding fails or every attempt exceeds the cap.
 */
export async function downscaleForStorageWithRunner(
  encodeAttempt: (attempt: StoragePhotoDownscaleAttempt) => Promise<StoragePhotoEncodeOutput>,
  options?: {
    attempts?: readonly StoragePhotoDownscaleAttempt[];
    maxBase64Length?: number;
  },
): Promise<PreparedStoragePhoto | null> {
  const attempts = options?.attempts ?? STORAGE_PHOTO_ATTEMPTS;
  const maxBase64Length = options?.maxBase64Length ?? FOOD_PHOTO_MAX_BASE64_LENGTH;

  for (const attempt of attempts) {
    const encoded = await encodeAttempt(attempt);
    if (!encoded.ok) {
      return null;
    }
    if (
      encoded.imageBase64.length > 0 &&
      encoded.imageBase64.length <= maxBase64Length &&
      Number.isFinite(encoded.width) &&
      Number.isFinite(encoded.height) &&
      encoded.width > 0 &&
      encoded.height > 0
    ) {
      return {
        imageBase64: encoded.imageBase64,
        width: Math.round(encoded.width),
        height: Math.round(encoded.height),
        mimeType: "image/jpeg",
      };
    }
  }

  return null;
}
