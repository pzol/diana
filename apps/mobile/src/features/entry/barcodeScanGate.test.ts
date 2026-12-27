import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sanitizeBarcodeDigits, shouldAcceptScannedBarcode } from "./barcodeScanGate";

describe("barcodeScanGate", () => {
  it("strips non-digit characters and rejects codes shorter than 4 digits", () => {
    assert.equal(sanitizeBarcodeDigits(" 5 900820-000042 "), "5900820000042");
    assert.equal(shouldAcceptScannedBarcode("123", { kind: "idle" }), null);
    assert.equal(shouldAcceptScannedBarcode("abc", { kind: "idle" }), null);
    assert.equal(shouldAcceptScannedBarcode("123", { kind: "idle" }, { force: true }), null);
  });

  it("accepts any valid barcode when idle", () => {
    assert.equal(shouldAcceptScannedBarcode("5905108806347", { kind: "idle" }), "5905108806347");
  });

  it("ignores repeated frames of the same failed barcode but immediately accepts a different barcode", () => {
    const failedState = { kind: "not-found" as const, code: "5905108806347" };
    assert.equal(shouldAcceptScannedBarcode("5905108806347", failedState), null);
    assert.equal(shouldAcceptScannedBarcode("5 905108 806347", failedState), null);
    assert.equal(shouldAcceptScannedBarcode("5900820000042", failedState), "5900820000042");
  });

  it("ignores camera scans while loading or reviewing a found product", () => {
    assert.equal(shouldAcceptScannedBarcode("5900820000042", { kind: "loading", code: "5905108806347" }), null);
    assert.equal(shouldAcceptScannedBarcode("5900820000042", { kind: "found", code: "5905108806347" }), null);
  });

  it("allows forced manual lookups in any state including retrying a failed code", () => {
    assert.equal(
      shouldAcceptScannedBarcode("5905108806347", { kind: "not-found", code: "5905108806347" }, { force: true }),
      "5905108806347",
    );
    assert.equal(
      shouldAcceptScannedBarcode("5900820000042", { kind: "loading", code: "5905108806347" }, { force: true }),
      "5900820000042",
    );
    assert.equal(
      shouldAcceptScannedBarcode("5900820000042", { kind: "found", code: "5905108806347" }, { force: true }),
      "5900820000042",
    );
  });
});
