import type { BristolCategory } from "@diana/contracts";
import type { Palette } from "@/ui";

export function bristolBucketColors(c: Palette, category: BristolCategory): { fg: string; bg: string } {
  switch (category) {
    case "constipated":
      return { fg: c.warning, bg: c.warningBg };
    case "ideal":
      return { fg: c.success, bg: c.successBg };
    case "loose":
      return { fg: c.danger, bg: c.dangerBg };
  }
}

export function bristolCategoryToken(category: BristolCategory): "warning" | "success" | "danger" {
  switch (category) {
    case "constipated":
      return "warning";
    case "ideal":
      return "success";
    case "loose":
      return "danger";
  }
}

export function bristolCategoryLabel(category: BristolCategory): string {
  switch (category) {
    case "constipated":
      return "Constipated";
    case "ideal":
      return "Ideal";
    case "loose":
      return "Loose";
  }
}
