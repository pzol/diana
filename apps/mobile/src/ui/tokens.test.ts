import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { darkColors, lightColors, resolveScheme, type Palette } from "./tokens";

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function checkPalette(name: string, p: Palette) {
  assert.ok(contrast(p.text, p.page) >= 7, `${name}: text on page contrast too low`);
  assert.ok(contrast(p.text, p.surface) >= 7, `${name}: text on surface contrast too low`);
  assert.ok(contrast(p.textMuted, p.surface) >= 4.5, `${name}: textMuted on surface contrast too low`);
  assert.ok(contrast(p.primaryText, p.surface) >= 4.5, `${name}: primaryText on surface contrast too low`);
  assert.ok(contrast(p.onPrimary, p.primary) >= 4.5, `${name}: onPrimary on primary contrast too low`);
  assert.ok(contrast(p.success, p.successBg) >= 4.5, `${name}: success contrast too low`);
  assert.ok(contrast(p.warning, p.warningBg) >= 4.5, `${name}: warning contrast too low`);
  assert.ok(contrast(p.danger, p.dangerBg) >= 4.5, `${name}: danger contrast too low`);
  assert.ok(contrast(p.alcohol, p.alcoholSoft) >= 4.5, `${name}: alcohol contrast too low`);
}

describe("UI tokens contrast & scheme resolution", () => {
  test("light and dark palettes pass WCAG AA contrast checks", () => {
    checkPalette("light", lightColors);
    checkPalette("dark", darkColors);
  });

  test("resolves scheme preference cleanly", () => {
    assert.equal(resolveScheme("light", "dark"), "light");
    assert.equal(resolveScheme("dark", "light"), "dark");
    assert.equal(resolveScheme("system", "light"), "light");
    assert.equal(resolveScheme("system", "dark"), "dark");
    assert.equal(resolveScheme("system", null), "dark");
  });
});
