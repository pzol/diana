import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FOOD_PHOTO_MAX_BASE64_LENGTH, FOOD_PHOTO_MAX_EDGE, FOOD_PHOTO_STORAGE_QUALITY } from "@diana/contracts";
import {
  downscaleForStorageWithRunner,
  estimateBase64ByteSize,
  formatPhotoStorageSize,
  STORAGE_PHOTO_ATTEMPTS,
  type StoragePhotoDownscaleAttempt,
} from "./aiPhotoPrepCore";

describe("aiPhotoPrepCore", () => {
  describe("estimateBase64ByteSize", () => {
    it("returns 0 for empty or whitespace-only input", () => {
      assert.equal(estimateBase64ByteSize(""), 0);
      assert.equal(estimateBase64ByteSize("   \n\t "), 0);
    });

    it("computes exact decoded byte sizes with and without padding", () => {
      // "Man" -> "TWFu" (3 bytes, no padding)
      assert.equal(estimateBase64ByteSize("TWFu"), 3);
      // "Ma" -> "TWE=" (2 bytes, 1 pad)
      assert.equal(estimateBase64ByteSize("TWE="), 2);
      // "M" -> "TQ==" (1 byte, 2 pads)
      assert.equal(estimateBase64ByteSize("TQ=="), 1);
      // 40_000 base64 chars with no padding -> 30_000 bytes
      assert.equal(estimateBase64ByteSize("A".repeat(40_000)), 30_000);
    });
  });

  describe("formatPhotoStorageSize", () => {
    it("formats zero and non-positive values as 0 KB", () => {
      assert.equal(formatPhotoStorageSize(0), "0 KB");
      assert.equal(formatPhotoStorageSize(-100), "0 KB");
      assert.equal(formatPhotoStorageSize(Number.NaN), "0 KB");
    });

    it("formats kilobytes and megabytes cleanly", () => {
      assert.equal(formatPhotoStorageSize(500), "1 KB");
      assert.equal(formatPhotoStorageSize(38 * 1024), "38 KB");
      assert.equal(formatPhotoStorageSize(460 * 1024), "460 KB");
      assert.equal(formatPhotoStorageSize(1024 * 1024), "1.0 MB");
      assert.equal(formatPhotoStorageSize(Math.round(1.2 * 1024 * 1024)), "1.2 MB");
    });
  });

  describe("downscaleForStorageWithRunner", () => {
    it("uses 480 px at quality 0.65 on the first attempt and succeeds immediately when within cap", async () => {
      const seen: StoragePhotoDownscaleAttempt[] = [];
      const jpeg40k = `/9j/${"A".repeat(39_996)}`;
      const result = await downscaleForStorageWithRunner(async (attempt) => {
        seen.push(attempt);
        return { ok: true, imageBase64: jpeg40k, width: 480, height: 360 };
      });

      assert.deepEqual(seen, [{ maxEdge: FOOD_PHOTO_MAX_EDGE, compress: FOOD_PHOTO_STORAGE_QUALITY }]);
      assert.deepEqual(result, {
        imageBase64: jpeg40k,
        width: 480,
        height: 360,
        mimeType: "image/jpeg",
      });
    });

    it("falls back to lower quality (0.45) when the first attempt exceeds FOOD_PHOTO_MAX_BASE64_LENGTH", async () => {
      const seen: StoragePhotoDownscaleAttempt[] = [];
      const result = await downscaleForStorageWithRunner(async (attempt) => {
        seen.push(attempt);
        if (attempt.compress === FOOD_PHOTO_STORAGE_QUALITY) {
          return {
            ok: true,
            imageBase64: `/9j/${"A".repeat(FOOD_PHOTO_MAX_BASE64_LENGTH + 96)}`,
            width: 480,
            height: 360,
          };
        }
        return { ok: true, imageBase64: `/9j/${"B".repeat(79_996)}`, width: 480, height: 360 };
      });

      assert.deepEqual(seen, [STORAGE_PHOTO_ATTEMPTS[0], STORAGE_PHOTO_ATTEMPTS[1]]);
      assert.equal(result?.imageBase64.length, 80_000);
      assert.equal(result?.width, 480);
      assert.equal(result?.height, 360);
    });

    it("falls back to 360 px at quality 0.45 when both 480 px attempts are too large", async () => {
      const seen: StoragePhotoDownscaleAttempt[] = [];
      const jpeg60k = `/9j/${"C".repeat(59_996)}`;
      const result = await downscaleForStorageWithRunner(async (attempt) => {
        seen.push(attempt);
        if (attempt.maxEdge === 360) {
          return { ok: true, imageBase64: jpeg60k, width: 360, height: 270 };
        }
        return { ok: true, imageBase64: `/9j/${"A".repeat(FOOD_PHOTO_MAX_BASE64_LENGTH)}`, width: 480, height: 360 };
      });

      assert.deepEqual(seen, [...STORAGE_PHOTO_ATTEMPTS]);
      assert.deepEqual(result, {
        imageBase64: jpeg60k,
        width: 360,
        height: 270,
        mimeType: "image/jpeg",
      });
    });

    it("returns null if all attempts still exceed FOOD_PHOTO_MAX_BASE64_LENGTH", async () => {
      let calls = 0;
      const result = await downscaleForStorageWithRunner(async () => {
        calls += 1;
        return { ok: true, imageBase64: `/9j/${"A".repeat(FOOD_PHOTO_MAX_BASE64_LENGTH)}`, width: 360, height: 270 };
      });

      assert.equal(calls, STORAGE_PHOTO_ATTEMPTS.length);
      assert.equal(result, null);
    });

    it("bails out immediately and returns null when encoding fails", async () => {
      let calls = 0;
      const result = await downscaleForStorageWithRunner(async () => {
        calls += 1;
        return { ok: false };
      });

      assert.equal(calls, 1);
      assert.equal(result, null);
    });
  });
});
