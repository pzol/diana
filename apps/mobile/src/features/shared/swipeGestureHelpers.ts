export const SWIPE_ACTION_WIDTH = 86;
export const SWIPE_SNAP_THRESHOLD = 48;
export const SWIPE_FULL_COMMIT_THRESHOLD = 150;
export const SWIPE_FLING_VELOCITY = 1.1;
export const SWIPE_FLING_MIN_OFFSET = 80;
export const SWIPE_MAX_DRAG = 240;

export function shouldCaptureHorizontalSwipe(dx: number, dy: number): boolean {
  return Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.4;
}
