import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeEnergySplit, computeMacroRowScale, computeTargetBand } from "./weeklyMacrosMath";

describe("weeklyMacrosMath", () => {
  it("computes calorie-weighted percentages summing to 100", () => {
    const split = computeEnergySplit(174, 44, 216);
    assert.equal(split.proteinKcal, 696);
    assert.equal(split.fatKcal, 396);
    assert.equal(split.carbsKcal, 864);
    assert.equal(split.totalKcal, 1956);
    assert.equal(split.proteinPct + split.fatPct + split.carbsPct, 100);
    assert.equal(split.proteinPct, 36);
    assert.equal(split.fatPct, 20);
    assert.equal(split.carbsPct, 44);
  });

  it("handles zero or negative macro inputs safely", () => {
    const split = computeEnergySplit(0, 0, 0);
    assert.equal(split.totalKcal, 0);
    assert.equal(split.proteinPct, 0);
    assert.equal(split.fatPct, 0);
    assert.equal(split.carbsPct, 0);
  });

  it("computes independent Y-axis scales with headroom above values and target", () => {
    const fatScale = computeMacroRowScale("fat", [35, 40, 44, 56], 40);
    assert.ok(fatScale.maxY >= 60);
    assert.equal(fatScale.maxY % 5, 0);
    assert.equal(fatScale.midY, Math.round(fatScale.maxY / 2));

    const proteinScale = computeMacroRowScale("protein", [150, 174, 185], 170);
    assert.ok(proteinScale.maxY >= 210);
    assert.equal(proteinScale.maxY % 10, 0);
  });

  it("computes clamped target bands matching compliance ratios", () => {
    const fatBand = computeTargetBand("fat", 40, 65);
    assert.equal(fatBand.low, 30);
    assert.equal(fatBand.high, 46);

    const carbsBand = computeTargetBand("carbs", 200, 260);
    assert.equal(carbsBand.low, 170);
    assert.equal(carbsBand.high, 230);

    const proteinBand = computeTargetBand("protein", 170, 220);
    assert.equal(proteinBand.low, 153);
    assert.equal(proteinBand.high, 195.5);
  });
});
