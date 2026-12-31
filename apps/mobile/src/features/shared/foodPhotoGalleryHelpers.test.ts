import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampGalleryIndex,
  computeLightboxFrameHeight,
  galleryIndexFromOffset,
  resolveLightboxPhotos,
} from "./foodPhotoGalleryHelpers";

interface StubPhoto {
  id: string;
}

describe("resolveLightboxPhotos", () => {
  it("returns an empty array when both photo and photos are missing or empty", () => {
    assert.deepEqual(resolveLightboxPhotos<StubPhoto>(null, null), []);
    assert.deepEqual(resolveLightboxPhotos<StubPhoto>(undefined, undefined), []);
    assert.deepEqual(resolveLightboxPhotos<StubPhoto>(null, []), []);
  });

  it("wraps a single photo when photos is absent or empty", () => {
    const p1: StubPhoto = { id: "p1" };
    assert.deepEqual(resolveLightboxPhotos(p1, undefined), [p1]);
    assert.deepEqual(resolveLightboxPhotos(p1, null), [p1]);
    assert.deepEqual(resolveLightboxPhotos(p1, []), [p1]);
  });

  it("returns a shallow copy of photos when non-empty and prefers photos over photo", () => {
    const p1: StubPhoto = { id: "p1" };
    const p2: StubPhoto = { id: "p2" };
    const p3: StubPhoto = { id: "p3" };
    const source: readonly StubPhoto[] = [p2, p3];

    const resolved = resolveLightboxPhotos(p1, source);
    assert.deepEqual(resolved, [p2, p3]);
    assert.notEqual(resolved, source);
  });
});

describe("clampGalleryIndex", () => {
  it("returns 0 when length is zero, negative, or non-finite", () => {
    assert.equal(clampGalleryIndex(2, 0), 0);
    assert.equal(clampGalleryIndex(1, -3), 0);
    assert.equal(clampGalleryIndex(1, Number.NaN), 0);
    assert.equal(clampGalleryIndex(1, Number.POSITIVE_INFINITY), 0);
  });

  it("returns 0 when index is non-finite or negative", () => {
    assert.equal(clampGalleryIndex(Number.NaN, 3), 0);
    assert.equal(clampGalleryIndex(Number.POSITIVE_INFINITY, 3), 0);
    assert.equal(clampGalleryIndex(Number.NEGATIVE_INFINITY, 3), 0);
    assert.equal(clampGalleryIndex(-1, 3), 0);
    assert.equal(clampGalleryIndex(-50, 3), 0);
  });

  it("clamps overflow indices to length - 1 and truncates decimals", () => {
    assert.equal(clampGalleryIndex(0, 1), 0);
    assert.equal(clampGalleryIndex(5, 1), 0);
    assert.equal(clampGalleryIndex(3, 3), 2);
    assert.equal(clampGalleryIndex(10, 3), 2);
    assert.equal(clampGalleryIndex(1.9, 3), 1);
    assert.equal(clampGalleryIndex(-0.5, 3), 0);
    assert.equal(Object.is(clampGalleryIndex(-0.5, 3), 0), true);
  });
});

describe("galleryIndexFromOffset", () => {
  it("returns 0 for single-item, empty, or invalid inputs", () => {
    assert.equal(galleryIndexFromOffset(300, 300, 0), 0);
    assert.equal(galleryIndexFromOffset(300, 300, 1), 0);
    assert.equal(galleryIndexFromOffset(300, 0, 3), 0);
    assert.equal(galleryIndexFromOffset(300, -100, 3), 0);
    assert.equal(galleryIndexFromOffset(300, Number.NaN, 3), 0);
    assert.equal(galleryIndexFromOffset(Number.NaN, 300, 3), 0);
    assert.equal(galleryIndexFromOffset(Number.POSITIVE_INFINITY, 300, 3), 0);
  });

  it("computes exact page indices and rounds at half-page thresholds", () => {
    assert.equal(galleryIndexFromOffset(0, 320, 4), 0);
    assert.equal(galleryIndexFromOffset(159, 320, 4), 0);
    assert.equal(galleryIndexFromOffset(160, 320, 4), 1);
    assert.equal(galleryIndexFromOffset(320, 320, 4), 1);
    assert.equal(galleryIndexFromOffset(479, 320, 4), 1);
    assert.equal(galleryIndexFromOffset(480, 320, 4), 2);
    assert.equal(galleryIndexFromOffset(960, 320, 4), 3);
  });

  it("clamps negative and overscrolled offsets to valid bounds", () => {
    assert.equal(galleryIndexFromOffset(-80, 320, 3), 0);
    assert.equal(galleryIndexFromOffset(1200, 320, 3), 2);
  });
});

describe("computeLightboxFrameHeight", () => {
  it("uses full width for landscape photos on wide screens without over-clamping", () => {
    const height = computeLightboxFrameHeight({
      photos: [{ width: 480, height: 360 }],
      frameWidth: 636,
      viewportHeight: 784,
      reservedChromeHeight: 148,
    });
    assert.equal(height, 477);
  });

  it("caps portrait-heavy mixed galleries to viewport-safe height while keeping full width", () => {
    const height = computeLightboxFrameHeight({
      photos: [
        { width: 360, height: 480 },
        { width: 480, height: 360 },
      ],
      frameWidth: 636,
      viewportHeight: 784,
      reservedChromeHeight: 196,
    });
    assert.equal(height, 510);
  });

  it("fits cleanly on short landscape phone viewports without overflowing", () => {
    const height = computeLightboxFrameHeight({
      photos: [{ width: 480, height: 360 }],
      frameWidth: 694,
      viewportHeight: 353,
      reservedChromeHeight: 196,
    });
    assert.equal(height, 157);
  });

  it("falls back to 4:3 when photo dimensions are missing or invalid", () => {
    const height = computeLightboxFrameHeight({
      photos: [{ width: 0, height: 0 }],
      frameWidth: 320,
      viewportHeight: 750,
      reservedChromeHeight: 148,
    });
    assert.equal(height, 240);
  });
});
