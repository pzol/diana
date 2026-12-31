export interface PhotoDimensions {
  width: number;
  height: number;
}

export interface LightboxFrameSizeInput {
  photos: readonly PhotoDimensions[];
  frameWidth: number;
  viewportHeight: number;
  reservedChromeHeight: number;
  minHeight?: number;
  maxHeight?: number;
}

const DEFAULT_PHOTO_ASPECT_RATIO = 4 / 3;
const DEFAULT_MIN_FRAME_HEIGHT = 200;
const DEFAULT_MAX_FRAME_HEIGHT = 560;
const VIEWPORT_HEIGHT_FRACTION = 0.65;
const ABSOLUTE_MIN_FRAME_HEIGHT = 120;

export function resolveLightboxPhotos<P>(photo: P | null | undefined, photos: readonly P[] | null | undefined): P[] {
  if (photos && photos.length > 0) {
    return [...photos];
  }
  if (photo != null) {
    return [photo];
  }
  return [];
}

export function clampGalleryIndex(index: number, length: number): number {
  if (!Number.isFinite(length) || length <= 0 || !Number.isFinite(index)) {
    return 0;
  }
  const maxIndex = Math.max(0, Math.trunc(length) - 1);
  return Math.min(Math.max(Math.trunc(index), 0), maxIndex);
}

export function galleryIndexFromOffset(offsetX: number, pageWidth: number, length: number): number {
  if (
    !Number.isFinite(length) ||
    length <= 1 ||
    !Number.isFinite(pageWidth) ||
    pageWidth <= 0 ||
    !Number.isFinite(offsetX)
  ) {
    return 0;
  }
  return clampGalleryIndex(Math.round(offsetX / pageWidth), length);
}

export function computeLightboxFrameHeight({
  photos,
  frameWidth,
  viewportHeight,
  reservedChromeHeight,
  minHeight = DEFAULT_MIN_FRAME_HEIGHT,
  maxHeight = DEFAULT_MAX_FRAME_HEIGHT,
}: LightboxFrameSizeInput): number {
  const safeViewportHeight =
    Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : DEFAULT_MAX_FRAME_HEIGHT;
  const safeReservedChrome =
    Number.isFinite(reservedChromeHeight) && reservedChromeHeight > 0 ? reservedChromeHeight : 0;
  const availableHeight = Math.max(ABSOLUTE_MIN_FRAME_HEIGHT, Math.floor(safeViewportHeight - safeReservedChrome));
  const proportionalCap = Math.max(
    ABSOLUTE_MIN_FRAME_HEIGHT,
    Math.round(safeViewportHeight * VIEWPORT_HEIGHT_FRACTION),
  );
  const effectiveMaxHeight = Math.min(maxHeight, availableHeight, proportionalCap);
  const effectiveMinHeight = Math.min(minHeight, effectiveMaxHeight);

  let minAspectRatio = Number.POSITIVE_INFINITY;
  for (const photo of photos) {
    if (Number.isFinite(photo.width) && Number.isFinite(photo.height) && photo.width > 0 && photo.height > 0) {
      const ratio = photo.width / photo.height;
      if (ratio < minAspectRatio) {
        minAspectRatio = ratio;
      }
    }
  }
  const targetAspectRatio = Number.isFinite(minAspectRatio) ? minAspectRatio : DEFAULT_PHOTO_ASPECT_RATIO;

  if (!Number.isFinite(frameWidth) || frameWidth <= 0) {
    return effectiveMinHeight;
  }

  const idealHeight = Math.round(frameWidth / targetAspectRatio);
  return Math.min(Math.max(idealHeight, effectiveMinHeight), effectiveMaxHeight);
}
