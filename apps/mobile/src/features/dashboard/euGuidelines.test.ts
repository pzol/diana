import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateAlcoholAvgEuBadge,
  evaluateAlcoholFreeDaysEuBadge,
  evaluateCarbsEfsaBadge,
  evaluateFiberEfsaBadge,
  pickEuReferenceLabelSide,
} from "./euGuidelines";

describe("evaluateAlcoholAvgEuBadge", () => {
  it("returns null for unlogged windows or non-finite inputs", () => {
    assert.equal(evaluateAlcoholAvgEuBadge(0, 0), null);
    assert.equal(evaluateAlcoholAvgEuBadge(5, -1), null);
    assert.equal(evaluateAlcoholAvgEuBadge(5, Number.NaN), null);
    assert.equal(evaluateAlcoholAvgEuBadge(Number.NaN, 7), null);
    assert.equal(evaluateAlcoholAvgEuBadge(Number.POSITIVE_INFINITY, 7), null);
    assert.equal(evaluateAlcoholAvgEuBadge(Number.NEGATIVE_INFINITY, 7), null);
  });

  it("classifies boundary values 0, 10, 10.1, 20, 20.1 g/d and negative edge case", () => {
    assert.deepEqual(evaluateAlcoholAvgEuBadge(-0.5, 7), { label: "0g · Best", tone: "success" });
    assert.deepEqual(evaluateAlcoholAvgEuBadge(0, 1), { label: "0g · Best", tone: "success" });
    assert.deepEqual(evaluateAlcoholAvgEuBadge(5.2, 30), { label: "≤10g EU", tone: "success" });
    assert.deepEqual(evaluateAlcoholAvgEuBadge(10, 7), { label: "≤10g EU", tone: "success" });
    assert.deepEqual(evaluateAlcoholAvgEuBadge(10.1, 7), { label: "≤20g EU", tone: "warning" });
    assert.deepEqual(evaluateAlcoholAvgEuBadge(14, 7), { label: "≤20g EU", tone: "warning" });
    assert.deepEqual(evaluateAlcoholAvgEuBadge(20, 30), { label: "≤20g EU", tone: "warning" });
    assert.deepEqual(evaluateAlcoholAvgEuBadge(20.1, 90), { label: ">20g EU", tone: "danger" });
  });
});

describe("evaluateAlcoholFreeDaysEuBadge", () => {
  it("returns null for unlogged windows or non-finite inputs", () => {
    assert.equal(evaluateAlcoholFreeDaysEuBadge(0, 0), null);
    assert.equal(evaluateAlcoholFreeDaysEuBadge(2, -3), null);
    assert.equal(evaluateAlcoholFreeDaysEuBadge(2, Number.NaN), null);
    assert.equal(evaluateAlcoholFreeDaysEuBadge(Number.NaN, 7), null);
    assert.equal(evaluateAlcoholFreeDaysEuBadge(Number.POSITIVE_INFINITY, 7), null);
  });

  it("scales >=2 alcohol-free days/week across loggedDays = 1, 7, 30, 90", () => {
    // loggedDays = 1 -> required = ceil(2/7) = 1
    assert.deepEqual(evaluateAlcoholFreeDaysEuBadge(0, 1), { label: "<2d/wk", tone: "warning" });
    assert.deepEqual(evaluateAlcoholFreeDaysEuBadge(1, 1), { label: "≥2d/wk ✓", tone: "success" });

    // loggedDays = 7 -> required = ceil(14/7) = 2
    assert.deepEqual(evaluateAlcoholFreeDaysEuBadge(1, 7), { label: "<2d/wk", tone: "warning" });
    assert.deepEqual(evaluateAlcoholFreeDaysEuBadge(2, 7), { label: "≥2d/wk ✓", tone: "success" });

    // loggedDays = 30 -> required = ceil(60/7) = 9
    assert.deepEqual(evaluateAlcoholFreeDaysEuBadge(8, 30), { label: "<2d/wk", tone: "warning" });
    assert.deepEqual(evaluateAlcoholFreeDaysEuBadge(9, 30), { label: "≥2d/wk ✓", tone: "success" });
    assert.deepEqual(evaluateAlcoholFreeDaysEuBadge(29, 30), { label: "≥2d/wk ✓", tone: "success" });

    // loggedDays = 90 -> required = ceil(180/7) = 26
    assert.deepEqual(evaluateAlcoholFreeDaysEuBadge(25, 90), { label: "<2d/wk", tone: "warning" });
    assert.deepEqual(evaluateAlcoholFreeDaysEuBadge(26, 90), { label: "≥2d/wk ✓", tone: "success" });

    // negative free days edge case
    assert.deepEqual(evaluateAlcoholFreeDaysEuBadge(-1, 7), { label: "<2d/wk", tone: "warning" });
  });
});

describe("evaluateCarbsEfsaBadge", () => {
  it("returns null for unlogged windows, zero/negative kcal, or non-finite inputs", () => {
    assert.equal(evaluateCarbsEfsaBadge(200, 2000, 0), null);
    assert.equal(evaluateCarbsEfsaBadge(200, 2000, -1), null);
    assert.equal(evaluateCarbsEfsaBadge(200, 0, 7), null);
    assert.equal(evaluateCarbsEfsaBadge(200, -500, 7), null);
    assert.equal(evaluateCarbsEfsaBadge(Number.NaN, 2000, 7), null);
    assert.equal(evaluateCarbsEfsaBadge(200, Number.NaN, 7), null);
    assert.equal(evaluateCarbsEfsaBadge(200, Number.POSITIVE_INFINITY, 7), null);
    assert.equal(evaluateCarbsEfsaBadge(200, 2000, Number.NaN), null);
  });

  it("evaluates 44%, 45%, 60%, 61% E% boundaries, worked example, and negative carbs", () => {
    // 220g * 4 / 2000 = 44%
    assert.deepEqual(evaluateCarbsEfsaBadge(220, 2000, 7), { label: "44% E%", tone: "warning" });
    // 225g * 4 / 2000 = 45%
    assert.deepEqual(evaluateCarbsEfsaBadge(225, 2000, 7), { label: "45% E% ✓", tone: "success" });
    // 300g * 4 / 2000 = 60%
    assert.deepEqual(evaluateCarbsEfsaBadge(300, 2000, 30), { label: "60% E% ✓", tone: "success" });
    // 305g * 4 / 2000 = 61%
    assert.deepEqual(evaluateCarbsEfsaBadge(305, 2000, 90), { label: "61% E%", tone: "warning" });
    // Worked example: 188g * 4 / 1800 = 41.78% -> 42%
    assert.deepEqual(evaluateCarbsEfsaBadge(188, 1800, 30), { label: "42% E%", tone: "warning" });
    // Negative carbs clamps to 0% E%
    assert.deepEqual(evaluateCarbsEfsaBadge(-10, 2000, 7), { label: "0% E%", tone: "warning" });
  });
});

describe("evaluateFiberEfsaBadge", () => {
  it("returns null for unlogged windows or non-finite inputs", () => {
    assert.equal(evaluateFiberEfsaBadge(25, 0), null);
    assert.equal(evaluateFiberEfsaBadge(25, -2), null);
    assert.equal(evaluateFiberEfsaBadge(25, Number.NaN), null);
    assert.equal(evaluateFiberEfsaBadge(Number.NaN, 7), null);
    assert.equal(evaluateFiberEfsaBadge(Number.POSITIVE_INFINITY, 7), null);
  });

  it("evaluates 24.9g, 25g, and negative/above-threshold values", () => {
    assert.deepEqual(evaluateFiberEfsaBadge(-5, 7), { label: "EU ≥25g", tone: "warning" });
    assert.deepEqual(evaluateFiberEfsaBadge(0, 1), { label: "EU ≥25g", tone: "warning" });
    assert.deepEqual(evaluateFiberEfsaBadge(24.9, 7), { label: "EU ≥25g", tone: "warning" });
    assert.deepEqual(evaluateFiberEfsaBadge(25, 30), { label: "EU ≥25g ✓", tone: "success" });
    assert.deepEqual(evaluateFiberEfsaBadge(27, 90), { label: "EU ≥25g ✓", tone: "success" });
  });
});

describe("pickEuReferenceLabelSide", () => {
  it("defaults to right when no bars cross the threshold on the right edge", () => {
    const values = Array.from({ length: 30 }, () => 0);
    values[10] = 155.8;
    assert.equal(pickEuReferenceLabelSide(values, 260, 5.5, 44, 20), "right");
  });

  it("flips to left when a recent bar on the right crosses the threshold (e.g. 28g on day 29 of 30)", () => {
    const values = Array.from({ length: 30 }, () => 0);
    values[8] = 155.8;
    values[28] = 28;
    assert.equal(pickEuReferenceLabelSide(values, 260, 5.5, 44, 20), "left");
  });

  it("stays right when a recent bar is at or below the threshold", () => {
    const values = Array.from({ length: 30 }, () => 0);
    values[28] = 20;
    assert.equal(pickEuReferenceLabelSide(values, 260, 5.5, 44, 20), "right");
  });

  it("chooses the side with fewer colliding bars, preferring left on a tie", () => {
    const tied = Array.from({ length: 30 }, () => 0);
    tied[1] = 28;
    tied[28] = 28;
    assert.equal(pickEuReferenceLabelSide(tied, 260, 5.5, 44, 20), "left");

    const moreLeft = Array.from({ length: 30 }, () => 0);
    moreLeft[0] = 30;
    moreLeft[1] = 35;
    moreLeft[28] = 28;
    assert.equal(pickEuReferenceLabelSide(moreLeft, 260, 5.5, 44, 20), "right");
  });
});
