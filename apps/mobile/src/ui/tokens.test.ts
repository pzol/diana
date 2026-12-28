import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  COLOR_THEMES,
  DEFAULT_COLOR_THEME,
  darkColors,
  getColorTheme,
  isColorThemeId,
  lightColors,
  paletteFor,
  resolveScheme,
  type Palette,
} from "./tokens";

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

function hexToLab(hex: string): [number, number, number] {
  const [r, g, b] = parseHex(hex).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const x = ((r ?? 0) * 0.4124564 + (g ?? 0) * 0.3575761 + (b ?? 0) * 0.1804375) / 0.95047;
  const y = (r ?? 0) * 0.2126729 + (g ?? 0) * 0.7151522 + (b ?? 0) * 0.072175;
  const z = ((r ?? 0) * 0.0193339 + (g ?? 0) * 0.119192 + (b ?? 0) * 0.9503041) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function deltaE(hexA: string, hexB: string): number {
  const [l1, a1, b1] = hexToLab(hexA);
  const [l2, a2, b2] = hexToLab(hexB);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

const MIN_PRIMARY_DISTINCTION_DELTA_E = 25;

function checkPalette(name: string, p: Palette, checkMacroAA: boolean) {
  assert.ok(contrast(p.text, p.page) >= 7, `${name}: text on page contrast too low`);
  assert.ok(contrast(p.text, p.surface) >= 7, `${name}: text on surface contrast too low`);
  assert.ok(contrast(p.textMuted, p.surface) >= 4.5, `${name}: textMuted on surface contrast too low`);
  assert.ok(contrast(p.primaryText, p.surface) >= 4.5, `${name}: primaryText on surface contrast too low`);
  assert.ok(contrast(p.onPrimary, p.primary) >= 4.5, `${name}: onPrimary on primary contrast too low`);
  assert.ok(contrast(p.success, p.successBg) >= 4.5, `${name}: success contrast too low`);
  assert.ok(contrast(p.warning, p.warningBg) >= 4.5, `${name}: warning contrast too low`);
  assert.ok(contrast(p.danger, p.dangerBg) >= 4.5, `${name}: danger contrast too low`);
  assert.ok(contrast(p.alcohol, p.alcoholSoft) >= 4.5, `${name}: alcohol contrast too low`);
  if (checkMacroAA) {
    assert.ok(contrast(p.protein, p.proteinSoft) >= 4.5, `${name}: protein contrast too low`);
    assert.ok(contrast(p.fat, p.fatSoft) >= 4.5, `${name}: fat contrast too low`);
    assert.ok(contrast(p.carbs, p.carbsSoft) >= 4.5, `${name}: carbs contrast too low`);
    assert.ok(contrast(p.fiber, p.fiberSoft) >= 4.5, `${name}: fiber contrast too low`);
  }
  for (const token of ["danger", "warning", "fat"] as const) {
    const dist = deltaE(p.primary, p[token]);
    assert.ok(
      dist >= MIN_PRIMARY_DISTINCTION_DELTA_E,
      `${name}: primary (${p.primary}) too close to ${token} (${p[token]}) (deltaE=${dist.toFixed(1)})`,
    );
  }
}

describe("UI tokens contrast, theme registry & scheme resolution", () => {
  test("all 12 color theme palettes (6 themes x light/dark) pass WCAG contrast checks", () => {
    assert.equal(COLOR_THEMES.length, 6);
    for (const theme of COLOR_THEMES) {
      // lightColors (default.light) is preserved byte-for-byte with legacy macro hues;
      // all other 11 palettes enforce >= 4.5:1 on protein/fat/carbs/fiber badges too.
      checkPalette(`${theme.id}.light`, theme.light, theme.id !== "default");
      checkPalette(`${theme.id}.dark`, theme.dark, true);
    }
  });

  test("default theme preserves exact lightColors and darkColors references", () => {
    assert.equal(paletteFor("light"), lightColors);
    assert.equal(paletteFor("dark"), darkColors);
    assert.equal(paletteFor("light", DEFAULT_COLOR_THEME), lightColors);
    assert.equal(paletteFor("dark", DEFAULT_COLOR_THEME), darkColors);
  });

  test("paletteFor returns stable module-level references for WeakMap style caching", () => {
    for (const theme of COLOR_THEMES) {
      assert.equal(paletteFor("light", theme.id), paletteFor("light", theme.id));
      assert.equal(paletteFor("dark", theme.id), paletteFor("dark", theme.id));
      assert.equal(paletteFor("light", theme.id), getColorTheme(theme.id).light);
      assert.equal(paletteFor("dark", theme.id), getColorTheme(theme.id).dark);
    }
  });

  test("isColorThemeId validates known theme IDs and rejects invalid values", () => {
    for (const theme of COLOR_THEMES) {
      assert.equal(isColorThemeId(theme.id), true);
    }
    assert.equal(isColorThemeId("unknown"), false);
    assert.equal(isColorThemeId(""), false);
    assert.equal(isColorThemeId(null), false);
    assert.equal(isColorThemeId(undefined), false);
    assert.equal(isColorThemeId(42), false);
    assert.equal(isColorThemeId("toString"), false);
    assert.equal(isColorThemeId("__proto__"), false);
  });

  test("resolves scheme preference cleanly", () => {
    assert.equal(resolveScheme("light", "dark"), "light");
    assert.equal(resolveScheme("dark", "light"), "dark");
    assert.equal(resolveScheme("system", "light"), "light");
    assert.equal(resolveScheme("system", "dark"), "dark");
    assert.equal(resolveScheme("system", null), "dark");
  });
});
