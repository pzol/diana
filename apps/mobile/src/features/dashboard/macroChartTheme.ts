import type { useColors } from "@/ui";
import type { ComplianceTone, MacroKind } from "./weeklyMacrosMath";

export const MACRO_OPTIONS: readonly { kind: MacroKind; label: string }[] = [
  { kind: "protein", label: "Protein" },
  { kind: "fat", label: "Fat" },
  { kind: "carbs", label: "Carbs" },
  { kind: "fiber", label: "Fiber" },
];

export function macroAccentColor(kind: MacroKind, c: ReturnType<typeof useColors>): string {
  switch (kind) {
    case "protein":
      return c.protein;
    case "fat":
      return c.fat;
    case "carbs":
      return c.carbs;
    case "fiber":
      return c.fiber;
  }
}

export function complianceToneColors(tone: ComplianceTone, c: ReturnType<typeof useColors>) {
  switch (tone) {
    case "success":
      return { bg: c.successBg, border: c.success, text: "success" as const };
    case "warning":
      return { bg: c.warningBg, border: c.warning, text: "warning" as const };
    case "danger":
      return { bg: c.dangerBg, border: c.danger, text: "danger" as const };
    case "neutral":
      return { bg: c.surfaceMuted, border: c.border, text: "textSubtle" as const };
  }
}
