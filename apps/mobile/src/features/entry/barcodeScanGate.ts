export type BarcodeScanGateState =
  | { kind: "idle" }
  | { kind: "loading"; code: string }
  | { kind: "found"; code: string }
  | { kind: "not-found"; code: string };

export function sanitizeBarcodeDigits(rawCode: string): string {
  return rawCode.replace(/\D/g, "");
}

/**
 * Decides whether a scanned or manually submitted barcode should trigger a lookup.
 *
 * - Ignores inputs shorter than 4 digits.
 * - Manual lookups (`force: true`) always override the current state.
 * - Camera scans are accepted when idle, and also when the previous lookup failed
 *   (`not-found`) as long as the camera sees a *different* barcode — so users can
 *   immediately aim at the next product without tapping "Scan Again" while avoiding
 *   an infinite retry loop on the same failed barcode.
 * - Camera scans are ignored while a lookup is in flight (`loading`) or while the
 *   user is reviewing/adjusting a matched product (`found`).
 */
export function shouldAcceptScannedBarcode(
  rawCode: string,
  state: BarcodeScanGateState,
  options?: { force?: boolean },
): string | null {
  const clean = sanitizeBarcodeDigits(rawCode);
  if (clean.length < 4) return null;
  if (options?.force) return clean;

  switch (state.kind) {
    case "idle":
      return clean;
    case "not-found":
      return clean !== state.code ? clean : null;
    case "loading":
    case "found":
      return null;
  }
}
