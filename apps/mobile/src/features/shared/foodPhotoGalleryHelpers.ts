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
