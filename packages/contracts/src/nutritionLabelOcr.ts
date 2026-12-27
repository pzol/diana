import { roundMacro, roundSalt } from "./nutrition";
import type { Macros } from "./schemas";

export type OcrBoundingBox = {
  /** Normalized left coordinate in [0, 1]. */
  x: number;
  /** Normalized top coordinate in [0, 1]. */
  y: number;
  /** Normalized width in [0, 1]. */
  width: number;
  /** Normalized height in [0, 1]. */
  height: number;
};

export type OcrTextLine = {
  text: string;
  box?: OcrBoundingBox;
};

export type NutritionLabelConfidence = "high" | "medium" | "low";

export type ParsedNutritionLabel = {
  per100g: Partial<Macros>;
  servingGrams?: number;
  servingLabel?: string;
  atwaterWarning?: string;
  confidence: NutritionLabelConfidence;
  rawLines: string[];
};

type InternalLine = {
  text: string;
  box?: OcrBoundingBox;
};

type VisualRow = {
  cells: InternalLine[];
  text: string;
};

type NutrientKind = "energy" | "protein" | "fat" | "carbs";
type ExtendedNutrientKind = "fiber" | "sugars" | "saturatedFat" | "salt";

type ColumnContext = {
  per100Index: number;
  per100CenterX?: number;
  portionCenterX?: number;
};

type ValueCandidate = {
  value: number;
  unit?: "kcal" | "kj" | "g";
  centerX?: number;
};

const MAX_KCAL_PER_100G = 900;
const MAX_SINGLE_MACRO_PER_100G = 100;
const MAX_MACRO_SUM_PER_100G = 105;
const ATWATER_TOLERANCE = 0.25;

const SUBROW_PATTERNS: readonly RegExp[] = [
  /\bw\s*tym\b/,
  /\bof\s+which\b/,
  /\bkwasy\s+tluszczowe\b/,
  /\bfatty\s+acids?\b/,
  /\bnasycon[aey]\b/,
  /\bsaturates?\b/,
  /\bsaturated\b/,
  /\bjednonienasycon/,
  /\bwielonienasycon/,
  /\bmonounsaturated\b/,
  /\bpolyunsaturated\b/,
  /\bcukr[yw]?\b/,
  /\bsugars?\b/,
  /\bpoliole\b/,
  /\bpolyols?\b/,
  /\bskrobia\b/,
  /\bstarch\b/,
  /\bblonnik\b/,
  /\bfib(?:er|re)\b/,
  /\bsol\b/,
  /\bsalt\b/,
  /\bsod\b/,
  /\bsodium\b/,
  /\bcholesterol\b/,
  /\bwitamin/,
  /\bvitamin/,
  /\bwapn\b/,
  /\bcalcium\b/,
  /\bzelazo\b/,
  /\biron\b/,
  /\bpotas\b/,
  /\bmagnez\b/,
];

const ENERGY_PATTERNS: readonly RegExp[] = [
  /\bwartosc\s+energetyczna\b/,
  /\benergia\b/,
  /\benergy\b/,
  /\bkalorie\b/,
  /\bcalories\b/,
];

const PROTEIN_PATTERNS: readonly RegExp[] = [/\bbialk[oa]\b/, /\bproteins?\b/];

const FAT_PATTERNS: readonly RegExp[] = [/\btluszcz[eu]?\b/, /\btotal\s+fat\b/, /\bfat\b/];

const CARBS_PATTERNS: readonly RegExp[] = [
  /\bweglowodan[yw]?\b/,
  /\btotal\s+carbohydrates?\b/,
  /\bcarbohydrates?\b/,
  /\bcarbs?\b/,
];

const FIBER_PATTERNS: readonly RegExp[] = [
  /\bblonnik(?:\s+pokarmowy)?\b/,
  /\bdietary\s+fib(?:er|re)\b/,
  /\bfib(?:er|re)\b/,
];

const SUGARS_PATTERNS: readonly RegExp[] = [
  /\bw\s*tym\s+cukr[yw]?\b/,
  /\bof\s+which\s+sugars?\b/,
  /\btotal\s+sugars?\b/,
  /\bcukr[yw]?\b/,
  /\bsugars?\b/,
];

const SATURATED_FAT_PATTERNS: readonly RegExp[] = [
  /\bw\s*tym\s+(?:kwasy\s+tluszczowe\s+)?nasycon[aey]\b/,
  /\bkwasy\s+tluszczowe\s+nasycon[aey]\b/,
  /\bof\s+which\s+saturates?\b/,
  /\bof\s+which\s+saturated(?:\s+fat(?:ty\s+acids?)?)?\b/,
  /\bsaturated\s+fat(?:ty\s+acids?)?\b/,
  /\bsaturates?\b/,
  /\bnasycon[aey]\b/,
];

const SALT_PATTERNS: readonly RegExp[] = [/\bsol\b/, /\bsalt\b/];

const INGREDIENT_LIST_PATTERN = /\b(?:skladniki|ingredients|zutaten)\b/;
const SERVING_OR_NET_WEIGHT_PATTERN =
  /\b(?:porcj[ai]|portion|serving|masa\s+netto|net\s+weight|opakowani[eu]|pack(?:age)?)\b/;

function stripDiacriticsLower(input: string): string {
  const polishMap: Readonly<Record<string, string>> = {
    "ą": "a",
    "ć": "c",
    "ę": "e",
    "ł": "l",
    "ń": "n",
    "ó": "o",
    "ś": "s",
    "ź": "z",
    "ż": "z",
    "Ą": "a",
    "Ć": "c",
    "Ę": "e",
    "Ł": "l",
    "Ń": "n",
    "Ó": "o",
    "Ś": "s",
    "Ź": "z",
    "Ż": "z",
  };
  let mapped = "";
  for (const ch of input) {
    mapped += polishMap[ch] ?? ch;
  }
  return mapped
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Fixes common OCR digit confusions (O -> 0, l/I/| -> 1) only inside tokens that
 * represent numbers (must contain a digit or be directly followed by a nutrition unit).
 */
function fixNumericOcrConfusions(text: string): string {
  return text.replace(
    /(^|[\s(/|:;~-])([<>≤]?\s*[0-9OoIl|]+(?:[.,][0-9OoIl|]+)?)(\s*(?:kcal|kj|g|mg|ml|%)?(?=$|[\s)/|:;,\-]))/gi,
    (full, prefix: string, rawNum: string, suffix: string) => {
      const compact = rawNum.replace(/\s+/g, "");
      const hasDigit = /\d/.test(compact);
      const hasUnit = /^\s*(?:kcal|kj|g|mg|ml|%)/i.test(suffix);
      // Avoid rewriting standalone words like "I" or "O" unless paired with a digit or unit.
      if (!hasDigit && !hasUnit) {
        return full;
      }
      // Avoid rewriting single-letter "l" (liters) or "I" unless followed by a mass/energy unit.
      if (!hasDigit && /^[Il|]+$/i.test(compact) && !/^\s*(?:kcal|kj|g|mg)/i.test(suffix)) {
        return full;
      }
      const fixed = compact.replace(/[Oo]/g, "0").replace(/[Il|]/g, "1");
      return `${prefix}${fixed}${suffix}`;
    },
  );
}

function parseDecimal(raw: string): number | null {
  const normalized = raw.replace(",", ".").trim();
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function groupIntoVisualRows(lines: readonly InternalLine[]): VisualRow[] {
  const withBoxes = lines.filter((l) => l.box !== undefined);
  // If boxes are not present on the majority of lines, keep sequential line order.
  if (withBoxes.length < Math.max(2, Math.ceil(lines.length * 0.5))) {
    return lines.map((l) => ({ cells: [l], text: l.text }));
  }

  const rows: { centerY: number; height: number; cells: InternalLine[] }[] = [];
  for (const line of lines) {
    if (!line.box) {
      rows.push({ centerY: Number.POSITIVE_INFINITY, height: 0, cells: [line] });
      continue;
    }
    const lineCenterY = line.box.y + line.box.height / 2;
    let matchedRow: (typeof rows)[number] | undefined;
    for (const row of rows) {
      if (!Number.isFinite(row.centerY)) continue;
      const tolerance = Math.max(row.height, line.box.height) * 0.6;
      if (Math.abs(lineCenterY - row.centerY) <= tolerance) {
        matchedRow = row;
        break;
      }
    }
    if (matchedRow) {
      matchedRow.cells.push(line);
      matchedRow.height = Math.max(matchedRow.height, line.box.height);
    } else {
      rows.push({ centerY: lineCenterY, height: line.box.height, cells: [line] });
    }
  }

  rows.sort((a, b) => a.centerY - b.centerY);

  return rows.map((row) => {
    const sorted = [...row.cells].sort((a, b) => (a.box?.x ?? 0) - (b.box?.x ?? 0));
    return {
      cells: sorted,
      text: sorted.map((c) => c.text).join(" "),
    };
  });
}

function detectColumnContext(rows: readonly VisualRow[]): ColumnContext {
  let per100Index = 0;
  let foundOrderHeader = false;
  let per100CenterX: number | undefined;
  let portionCenterX: number | undefined;

  for (const row of rows) {
    const norm = stripDiacriticsLower(fixNumericOcrConfusions(row.text));
    const idx100 = norm.search(/\b100\s*(?:g|ml)\b/);
    const idxPortion = norm.search(/\b(?:porcj[ai]|portion|serving|sztuk[ai]|szt\.?|opakowani[eu])\b/);

    if (!foundOrderHeader && idx100 >= 0 && idxPortion >= 0) {
      per100Index = idxPortion < idx100 ? 1 : 0;
      foundOrderHeader = true;
    }

    for (const cell of row.cells) {
      if (!cell.box) continue;
      const cellNorm = stripDiacriticsLower(fixNumericOcrConfusions(cell.text));
      const cx = cell.box.x + cell.box.width / 2;
      if (per100CenterX === undefined && /\b100\s*(?:g|ml)\b/.test(cellNorm)) {
        per100CenterX = cx;
      }
      if (
        portionCenterX === undefined &&
        /\b(?:porcj[ai]|portion|serving|sztuk[ai]|szt\.?|opakowani[eu])\b/.test(cellNorm) &&
        !/\b100\s*(?:g|ml)\b/.test(cellNorm)
      ) {
        portionCenterX = cx;
      }
    }
  }

  return {
    per100Index,
    ...(per100CenterX !== undefined ? { per100CenterX } : {}),
    ...(portionCenterX !== undefined ? { portionCenterX } : {}),
  };
}

function extractServingOption(rows: readonly VisualRow[]): { servingGrams: number; servingLabel: string } | null {
  const patterns: readonly { regex: RegExp; defaultLabel: string }[] = [
    {
      regex: /\b(?:1\s*)?(porcj[ai]|porcja)\s*(?:\([^)]*?)?(?:=|:|\(|w\s+porcji|\s)+(\d+(?:[.,]\d+)?)\s*(g|ml)\b/i,
      defaultLabel: "porcja",
    },
    {
      regex: /\bw\s+porcji\s*\(?\s*(\d+(?:[.,]\d+)?)\s*(g|ml)\s*\)?/i,
      defaultLabel: "porcja",
    },
    {
      regex: /\b(?:1\s*)?(sztuk[ai]|szt\.?)\s*(?:=|:|\(|\s)+(\d+(?:[.,]\d+)?)\s*(g|ml)\b/i,
      defaultLabel: "sztuka",
    },
    {
      regex: /\b(?:w\s+)?(opakowani[eu])\s*(?:=|:|\(|\s)+(\d+(?:[.,]\d+)?)\s*(g|ml)\b/i,
      defaultLabel: "opakowanie",
    },
    {
      regex: /\b(?:per\s+|1\s*)?(serving|portion)\s*(?:size\s*)?(?:=|:|\(|\s)+(\d+(?:[.,]\d+)?)\s*(g|ml)\b/i,
      defaultLabel: "porcja",
    },
    {
      regex: /\b(?:per\s+|1\s*)?(pack|package)\s*(?:=|:|\(|\s)+(\d+(?:[.,]\d+)?)\s*(g|ml)\b/i,
      defaultLabel: "opakowanie",
    },
  ];

  for (const row of rows) {
    const cleaned = stripDiacriticsLower(fixNumericOcrConfusions(row.text));
    for (const { regex, defaultLabel } of patterns) {
      const match = cleaned.match(regex);
      if (!match) continue;
      // Find the numeric capture group (either group 1 or group 2 depending on regex).
      const numRaw = /^\d/.test(match[1] ?? "") ? match[1] : match[2];
      const unitRaw = /^\d/.test(match[1] ?? "") ? match[2] : match[3];
      if (!numRaw) continue;
      const grams = parseDecimal(numRaw);
      if (grams === null || grams < 1 || grams > 2000) continue;
      const rounded = Math.round(grams);
      const unit = unitRaw === "ml" ? "ml" : "g";
      return {
        servingGrams: rounded,
        servingLabel: `${defaultLabel} (${rounded} ${unit})`,
      };
    }
  }

  return null;
}

function findFirstMatchIndex(text: string, patterns: readonly RegExp[]): number {
  let best = -1;
  for (const pat of patterns) {
    const idx = text.search(pat);
    if (idx >= 0 && (best === -1 || idx < best)) {
      best = idx;
    }
  }
  return best;
}

function classifyRow(normText: string): { kind: NutrientKind | null; isSubRow: boolean; sliceBeforeSubRow: string } {
  const subIdx = findFirstMatchIndex(normText, SUBROW_PATTERNS);
  const energyIdx = findFirstMatchIndex(normText, ENERGY_PATTERNS);
  const proteinIdx = findFirstMatchIndex(normText, PROTEIN_PATTERNS);
  const fatIdx = findFirstMatchIndex(normText, FAT_PATTERNS);
  const carbsIdx = findFirstMatchIndex(normText, CARBS_PATTERNS);

  const candidates: { kind: NutrientKind; idx: number }[] = [];
  if (energyIdx >= 0) candidates.push({ kind: "energy", idx: energyIdx });
  if (proteinIdx >= 0) candidates.push({ kind: "protein", idx: proteinIdx });
  if (fatIdx >= 0) candidates.push({ kind: "fat", idx: fatIdx });
  if (carbsIdx >= 0) candidates.push({ kind: "carbs", idx: carbsIdx });

  candidates.sort((a, b) => a.idx - b.idx);
  const earliest = candidates[0];

  if (subIdx >= 0 && (!earliest || subIdx <= earliest.idx)) {
    return { kind: null, isSubRow: true, sliceBeforeSubRow: "" };
  }

  if (!earliest) {
    return { kind: null, isSubRow: false, sliceBeforeSubRow: normText };
  }

  const sliceBeforeSubRow = subIdx > earliest.idx ? normText.slice(0, subIdx) : normText;
  return { kind: earliest.kind, isSubRow: false, sliceBeforeSubRow };
}

function getExtendedPatterns(kind: ExtendedNutrientKind): readonly RegExp[] {
  switch (kind) {
    case "fiber":
      return FIBER_PATTERNS;
    case "sugars":
      return SUGARS_PATTERNS;
    case "saturatedFat":
      return SATURATED_FAT_PATTERNS;
    case "salt":
      return SALT_PATTERNS;
  }
}

function isExtendedLabelNearCellStart(cellNorm: string, matchIdx: number): boolean {
  if (matchIdx < 0) return false;
  const prefix = cellNorm.slice(0, matchIdx);
  // Reject prose where the nutrient word is buried after a comma/semicolon/colon or numeric quantities.
  if (/[,;:\d]/.test(prefix)) return false;
  const trimmedPrefix = prefix.replace(/^[\s•\-–—*|/()]+/, "").trim();
  return trimmedPrefix.length <= 16;
}

function classifyExtendedCell(cellNorm: string): ExtendedNutrientKind | null {
  if (INGREDIENT_LIST_PATTERN.test(cellNorm)) return null;
  const candidates: { kind: ExtendedNutrientKind; idx: number }[] = [];
  const fiberIdx = findFirstMatchIndex(cellNorm, FIBER_PATTERNS);
  const sugarsIdx = findFirstMatchIndex(cellNorm, SUGARS_PATTERNS);
  const satIdx = findFirstMatchIndex(cellNorm, SATURATED_FAT_PATTERNS);
  const saltIdx = findFirstMatchIndex(cellNorm, SALT_PATTERNS);

  if (isExtendedLabelNearCellStart(cellNorm, fiberIdx)) candidates.push({ kind: "fiber", idx: fiberIdx });
  if (isExtendedLabelNearCellStart(cellNorm, sugarsIdx)) candidates.push({ kind: "sugars", idx: sugarsIdx });
  if (isExtendedLabelNearCellStart(cellNorm, satIdx)) candidates.push({ kind: "saturatedFat", idx: satIdx });
  if (isExtendedLabelNearCellStart(cellNorm, saltIdx)) candidates.push({ kind: "salt", idx: saltIdx });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.idx - b.idx);
  return candidates[0]?.kind ?? null;
}

function classifyExtendedRow(row: VisualRow): ExtendedNutrientKind | null {
  const fullNorm = stripDiacriticsLower(fixNumericOcrConfusions(row.text));
  if (INGREDIENT_LIST_PATTERN.test(fullNorm)) return null;
  for (const cell of row.cells) {
    const cellNorm = stripDiacriticsLower(fixNumericOcrConfusions(cell.text));
    const kind = classifyExtendedCell(cellNorm);
    if (kind) return kind;
  }
  return null;
}

function selectByColumn(candidates: readonly ValueCandidate[], ctx: ColumnContext): ValueCandidate | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0] ?? null;

  if (ctx.per100CenterX !== undefined && candidates.every((c) => c.centerX !== undefined)) {
    const xs = candidates.map((c) => c.centerX ?? 0);
    const spread = Math.max(...xs) - Math.min(...xs);
    // Only use horizontal box proximity when candidates come from distinct horizontal cells;
    // when Vision/ML Kit returns an entire multi-column row in one box, fall back to header column order.
    if (spread > 0.02) {
      let best = candidates[0]!;
      let bestDist = Math.abs((best.centerX ?? 0) - ctx.per100CenterX);
      for (let i = 1; i < candidates.length; i += 1) {
        const cand = candidates[i]!;
        const dist = Math.abs((cand.centerX ?? 0) - ctx.per100CenterX);
        if (dist < bestDist) {
          best = cand;
          bestDist = dist;
        }
      }
      return best;
    }
  }

  const idx = Math.min(ctx.per100Index, candidates.length - 1);
  return candidates[idx] ?? candidates[0] ?? null;
}

function extractEnergyFromRow(row: VisualRow, ctx: ColumnContext, labelHintText?: string): number | null {
  const kcalCandidates: ValueCandidate[] = [];
  const kjCandidates: ValueCandidate[] = [];
  const barePairs: { first: number; second: number; centerX?: number }[] = [];
  const bareNumbers: ValueCandidate[] = [];

  for (const cell of row.cells) {
    const cleaned = stripDiacriticsLower(fixNumericOcrConfusions(cell.text));
    const centerX = cell.box ? cell.box.x + cell.box.width / 2 : undefined;

    // Strip any leading header noise like "100 g" or "100 ml" so 100 isn't mistaken for energy.
    const withoutHeader100 = cleaned.replace(/\b(?:w\s+)?100\s*(?:g|ml)\b/g, " ");

    // Prefer standard EU number-before-unit ("1046 kJ / 250 kcal"); fall back to unit-before-number ("kJ 1046 kcal 250")
    // only when standard suffix units don't match (so "401 kcal 504 kJ" never pairs "kcal" with "504").
    const cellKcal: ValueCandidate[] = [];
    const cellKj: ValueCandidate[] = [];

    const prefixPair = withoutHeader100.match(
      /\bkj\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(?:\/|\||\s)\s*kcal\s*[:=]?\s*(\d+(?:[.,]\d+)?)\b/i,
    );
    if (prefixPair) {
      const kjVal = parseDecimal(prefixPair[1] ?? "");
      const kcalVal = parseDecimal(prefixPair[2] ?? "");
      if (kjVal !== null) cellKj.push({ value: kjVal, unit: "kj", ...(centerX !== undefined ? { centerX } : {}) });
      if (kcalVal !== null)
        cellKcal.push({ value: kcalVal, unit: "kcal", ...(centerX !== undefined ? { centerX } : {}) });
    } else {
      const kcalMatches = withoutHeader100.matchAll(/(\d+(?:[.,]\d+)?)\s*kcal\b/gi);
      for (const m of kcalMatches) {
        const val = parseDecimal(m[1] ?? "");
        if (val !== null) {
          cellKcal.push({ value: val, unit: "kcal", ...(centerX !== undefined ? { centerX } : {}) });
        }
      }

      const kjMatches = withoutHeader100.matchAll(/(\d+(?:[.,]\d+)?)\s*kj\b/gi);
      for (const m of kjMatches) {
        const val = parseDecimal(m[1] ?? "");
        if (val !== null) {
          cellKj.push({ value: val, unit: "kj", ...(centerX !== undefined ? { centerX } : {}) });
        }
      }

      if (cellKcal.length === 0 && cellKj.length === 0) {
        for (const m of withoutHeader100.matchAll(/\bkcal\s*[:=]?\s*(\d+(?:[.,]\d+)?)\b/gi)) {
          const val = parseDecimal(m[1] ?? "");
          if (val !== null) {
            cellKcal.push({ value: val, unit: "kcal", ...(centerX !== undefined ? { centerX } : {}) });
          }
        }
        for (const m of withoutHeader100.matchAll(/\bkj\s*[:=]?\s*(\d+(?:[.,]\d+)?)\b/gi)) {
          const val = parseDecimal(m[1] ?? "");
          if (val !== null) {
            cellKj.push({ value: val, unit: "kj", ...(centerX !== undefined ? { centerX } : {}) });
          }
        }
      }
    }

    kcalCandidates.push(...cellKcal);
    kjCandidates.push(...cellKj);

    const pairMatches = withoutHeader100.matchAll(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/g);
    for (const m of pairMatches) {
      const a = parseDecimal(m[1] ?? "");
      const b = parseDecimal(m[2] ?? "");
      if (a !== null && b !== null) {
        barePairs.push({ first: a, second: b, ...(centerX !== undefined ? { centerX } : {}) });
      }
    }

    // Bare numbers (excluding percentages) for cases where unit is in the label line e.g. "Energia (kcal)".
    const noPercent = withoutHeader100.replace(/\d+(?:[.,]\d+)?\s*%/g, " ");
    const bareMatches = noPercent.matchAll(/(?:^|[\s:(\-/|])(\d+(?:[.,]\d+)?)(?=$|[\s)/|,;])/g);
    for (const m of bareMatches) {
      const val = parseDecimal(m[1] ?? "");
      if (val !== null) {
        bareNumbers.push({ value: val, ...(centerX !== undefined ? { centerX } : {}) });
      }
    }
  }

  if (kcalCandidates.length > 0) {
    const chosen = selectByColumn(kcalCandidates, ctx);
    return chosen ? Math.round(chosen.value) : null;
  }

  if (kjCandidates.length > 0) {
    const chosen = selectByColumn(kjCandidates, ctx);
    return chosen ? Math.round(chosen.value / 4.184) : null;
  }

  if (barePairs.length > 0) {
    const chosen = selectByColumn(
      barePairs.map((p) => {
        // In a kJ / kcal pair, the larger number is kJ (~4.184x larger) and the smaller is kcal.
        const small = Math.min(p.first, p.second);
        const large = Math.max(p.first, p.second);
        const val = large >= small * 3 && large <= small * 5.5 ? small : p.second;
        return { value: val, ...(p.centerX !== undefined ? { centerX: p.centerX } : {}) };
      }),
      ctx,
    );
    return chosen ? Math.round(chosen.value) : null;
  }

  if (bareNumbers.length > 0) {
    const combinedHint = stripDiacriticsLower(`${labelHintText ?? ""} ${row.text}`);
    const hasKjHint = /\bkj\b/.test(combinedHint);
    const hasKcalHint = /\bkcal\b/.test(combinedHint);
    const chosen = selectByColumn(bareNumbers, ctx);
    if (!chosen) return null;
    if (hasKjHint && !hasKcalHint) {
      return Math.round(chosen.value / 4.184);
    }
    return Math.round(chosen.value);
  }

  return null;
}

function stripLeadingNutrientLabel(normText: string, kind: NutrientKind): string {
  const patterns =
    kind === "protein" ? PROTEIN_PATTERNS : kind === "fat" ? FAT_PATTERNS : kind === "carbs" ? CARBS_PATTERNS : [];
  for (const pat of patterns) {
    const match = pat.exec(normText);
    if (match) {
      return normText.slice(match.index + match[0].length);
    }
  }
  return normText;
}

function extractGramCandidatesFromText(
  text: string,
  centerX: number | undefined,
  roundFn: (value: number) => number,
): ValueCandidate[] {
  // Remove header references like "100 g" and percentages like "15%".
  let cleaned = text.replace(/\b(?:w\s+)?100\s*(?:g|ml)\b/g, " ");
  cleaned = cleaned.replace(/\d+(?:[.,]\d+)?\s*%/g, " ");
  // Remove kJ / kcal values if accidentally merged on the same row.
  cleaned = cleaned.replace(/\d+(?:[.,]\d+)?\s*(?:kcal|kj)\b/g, " ");

  const candidates: ValueCandidate[] = [];
  // Match explicit trace words, `<0,5 g`, or numeric gram values in left-to-right order.
  const tokenRegex =
    /\b(?:slady|traces?)\b|([<≤]\s*\d+(?:[.,]\d+)?)\s*g?\b|(\d+(?:[.,]\d+)?)\s*g\b|(?<![a-z0-9])(\d+(?:[.,]\d+)?)(?=$|[\s)/|,;])/gi;

  for (const match of cleaned.matchAll(tokenRegex)) {
    const full = match[0];
    if (/^(?:slady|traces?)$/i.test(full)) {
      candidates.push({ value: 0, unit: "g", ...(centerX !== undefined ? { centerX } : {}) });
      continue;
    }
    if (match[1]) {
      const num = parseDecimal(match[1].replace(/[<≤\s]/g, ""));
      if (num !== null) {
        // EU rounding: `<0,5 g` defaults to 0.
        candidates.push({
          value: num <= 0.5 ? 0 : roundFn(num),
          unit: "g",
          ...(centerX !== undefined ? { centerX } : {}),
        });
      }
      continue;
    }
    const rawNum = match[2] ?? match[3];
    if (rawNum) {
      const num = parseDecimal(rawNum);
      if (num !== null) {
        candidates.push({
          value: roundFn(num),
          ...(match[2] ? { unit: "g" as const } : {}),
          ...(centerX !== undefined ? { centerX } : {}),
        });
      }
    }
  }
  return candidates;
}

function extractMacroFromRow(row: VisualRow, kind: NutrientKind, ctx: ColumnContext): number | null {
  const candidates: ValueCandidate[] = [];

  for (const cell of row.cells) {
    let cleaned = stripDiacriticsLower(fixNumericOcrConfusions(cell.text));
    const subIdx = findFirstMatchIndex(cleaned, SUBROW_PATTERNS);
    if (subIdx >= 0) {
      const labelIdx = findFirstMatchIndex(
        cleaned,
        kind === "protein" ? PROTEIN_PATTERNS : kind === "fat" ? FAT_PATTERNS : CARBS_PATTERNS,
      );
      if (labelIdx >= 0 && labelIdx < subIdx) {
        cleaned = cleaned.slice(0, subIdx);
      } else {
        continue;
      }
    }

    cleaned = stripLeadingNutrientLabel(cleaned, kind);
    const centerX = cell.box ? cell.box.x + cell.box.width / 2 : undefined;
    candidates.push(...extractGramCandidatesFromText(cleaned, centerX, roundMacro));
  }

  const chosen = selectByColumn(candidates, ctx);
  return chosen ? chosen.value : null;
}

function stripLeadingExtendedLabel(normText: string, kind: ExtendedNutrientKind): string {
  const patterns = getExtendedPatterns(kind);
  for (const pat of patterns) {
    const match = pat.exec(normText);
    if (match) {
      return normText.slice(match.index + match[0].length);
    }
  }
  return normText;
}

function extractExtendedMacroFromRow(row: VisualRow, kind: ExtendedNutrientKind, ctx: ColumnContext): number | null {
  const candidates: ValueCandidate[] = [];
  const patterns = getExtendedPatterns(kind);
  const roundFn = kind === "salt" ? roundSalt : roundMacro;

  // If the extended label appears in a specific cell, ignore any cells before it (e.g. merged primary+subrow).
  let labelCellIdx = -1;
  for (let idx = 0; idx < row.cells.length; idx += 1) {
    const cellNorm = stripDiacriticsLower(fixNumericOcrConfusions(row.cells[idx]!.text));
    const matchIdx = findFirstMatchIndex(cellNorm, patterns);
    if (isExtendedLabelNearCellStart(cellNorm, matchIdx)) {
      labelCellIdx = idx;
      break;
    }
  }
  const startCellIdx = labelCellIdx >= 0 ? labelCellIdx : 0;

  for (let idx = startCellIdx; idx < row.cells.length; idx += 1) {
    const cell = row.cells[idx]!;
    let cleaned = stripDiacriticsLower(fixNumericOcrConfusions(cell.text));
    if (idx === labelCellIdx) {
      cleaned = stripLeadingExtendedLabel(cleaned, kind);
    }

    const centerX = cell.box ? cell.box.x + cell.box.width / 2 : undefined;
    candidates.push(...extractGramCandidatesFromText(cleaned, centerX, roundFn));
  }

  const chosen = selectByColumn(candidates, ctx);
  return chosen ? chosen.value : null;
}

/**
 * Pure deterministic Polish + English EU nutrition label parser.
 * Extracts per-100 g/ml macros, optional portion weight, Atwater sanity warnings,
 * and an overall confidence rating from raw OCR text lines.
 */
export function parseNutritionLabelText(lines: readonly (string | OcrTextLine)[]): ParsedNutritionLabel {
  const internalLines: InternalLine[] = [];
  for (const item of lines) {
    if (typeof item === "string") {
      const text = item.trim();
      if (text) internalLines.push({ text });
    } else if (item && typeof item.text === "string") {
      const text = item.text.trim();
      if (text) {
        internalLines.push(item.box ? { text, box: item.box } : { text });
      }
    }
  }

  const rawLines = internalLines.map((l) => l.text);
  if (internalLines.length === 0) {
    return {
      per100g: {},
      confidence: "low",
      rawLines,
    };
  }

  const rows = groupIntoVisualRows(internalLines);
  const colCtx = detectColumnContext(rows);
  const serving = extractServingOption(rows);

  const per100g: Partial<Macros> = {};
  const warnings: string[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const norm = stripDiacriticsLower(fixNumericOcrConfusions(row.text));
    if (INGREDIENT_LIST_PATTERN.test(norm)) {
      continue;
    }
    const classified = classifyRow(norm);
    const extendedKind = classifyExtendedRow(row);

    if (extendedKind && per100g[extendedKind] === undefined) {
      let extVal = extractExtendedMacroFromRow(row, extendedKind, colCtx);
      if (extVal === null && i + 1 < rows.length) {
        const nextRow = rows[i + 1]!;
        const nextNorm = stripDiacriticsLower(fixNumericOcrConfusions(nextRow.text));
        const nextClass = classifyRow(nextNorm);
        const nextExt = classifyExtendedRow(nextRow);
        if (
          !INGREDIENT_LIST_PATTERN.test(nextNorm) &&
          !SERVING_OR_NET_WEIGHT_PATTERN.test(nextNorm) &&
          !nextClass.isSubRow &&
          nextClass.kind === null &&
          nextExt === null
        ) {
          extVal = extractExtendedMacroFromRow(nextRow, extendedKind, colCtx);
        }
      }
      if (extVal !== null && extVal >= 0 && extVal <= MAX_SINGLE_MACRO_PER_100G) {
        per100g[extendedKind] = extVal;
      }
    }

    if (classified.isSubRow || !classified.kind) {
      continue;
    }

    const kind = classified.kind;

    if (kind === "energy" && per100g.kcal === undefined) {
      let kcal = extractEnergyFromRow(row, colCtx);
      if (kcal === null && i + 1 < rows.length) {
        const nextRow = rows[i + 1]!;
        const nextNorm = stripDiacriticsLower(fixNumericOcrConfusions(nextRow.text));
        const nextClass = classifyRow(nextNorm);
        if (!nextClass.isSubRow && nextClass.kind === null) {
          kcal = extractEnergyFromRow(nextRow, colCtx, row.text);
        }
      }
      if (kcal !== null) {
        if (kcal >= 0 && kcal <= MAX_KCAL_PER_100G) {
          per100g.kcal = kcal;
        } else {
          warnings.push(`Ignored out-of-range energy reading (${kcal} kcal/100g). Please enter manually.`);
        }
      }
      continue;
    }

    if (kind !== "energy" && per100g[kind] === undefined) {
      let val = extractMacroFromRow(row, kind, colCtx);
      if (val === null && i + 1 < rows.length) {
        const nextRow = rows[i + 1]!;
        const nextNorm = stripDiacriticsLower(fixNumericOcrConfusions(nextRow.text));
        const nextClass = classifyRow(nextNorm);
        if (!nextClass.isSubRow && nextClass.kind === null) {
          val = extractMacroFromRow(nextRow, kind, colCtx);
        }
      }
      if (val !== null) {
        if (val >= 0 && val <= MAX_SINGLE_MACRO_PER_100G) {
          per100g[kind] = val;
        } else {
          warnings.push(`Ignored out-of-range ${kind} reading (${val} g/100g). Please enter manually.`);
        }
      }
    }
  }

  // Fallback: if no explicit energy label was found, scan for a standalone "kJ / kcal" line.
  if (per100g.kcal === undefined) {
    for (const row of rows) {
      const norm = stripDiacriticsLower(fixNumericOcrConfusions(row.text));
      const classified = classifyRow(norm);
      if (classified.isSubRow || classified.kind !== null) continue;
      if (/\bkcal\b/.test(norm) || /\bkj\b/.test(norm)) {
        const kcal = extractEnergyFromRow(row, colCtx);
        if (kcal !== null && kcal >= 0 && kcal <= MAX_KCAL_PER_100G) {
          per100g.kcal = kcal;
          break;
        }
      }
    }
  }

  // Validate total macro sum per 100g (P + F + C <= 105 g).
  const macroSum = (per100g.protein ?? 0) + (per100g.fat ?? 0) + (per100g.carbs ?? 0);
  if (macroSum > MAX_MACRO_SUM_PER_100G) {
    delete per100g.protein;
    delete per100g.fat;
    delete per100g.carbs;
    warnings.push(
      `Parsed macros summed to ${roundMacro(macroSum)} g per 100 g (>105 g). Cleared macros for manual review.`,
    );
  }

  // Compute Atwater consistency check & confidence rating.
  const fieldCount =
    (per100g.kcal !== undefined ? 1 : 0) +
    (per100g.protein !== undefined ? 1 : 0) +
    (per100g.fat !== undefined ? 1 : 0) +
    (per100g.carbs !== undefined ? 1 : 0);

  let atwaterFailed = false;
  if (
    per100g.kcal !== undefined &&
    per100g.protein !== undefined &&
    per100g.fat !== undefined &&
    per100g.carbs !== undefined
  ) {
    const expectedKcal = Math.round(4 * per100g.protein + 9 * per100g.fat + 4 * per100g.carbs);
    const absDiff = Math.abs(per100g.kcal - expectedKcal);
    const diffRatio = absDiff / Math.max(per100g.kcal, 1);
    if (absDiff > 15 && diffRatio > ATWATER_TOLERANCE) {
      atwaterFailed = true;
      warnings.push(
        `Calories (${per100g.kcal} kcal) differ from macro math (~${expectedKcal} kcal). Please verify before saving.`,
      );
    }
  }

  let confidence: NutritionLabelConfidence;
  if (fieldCount === 4 && !atwaterFailed) {
    confidence = "high";
  } else if (fieldCount >= 2) {
    confidence = "medium";
  } else {
    confidence = "low";
  }

  const atwaterWarning = warnings.length > 0 ? warnings.join(" ") : undefined;

  return {
    per100g,
    ...(serving ? { servingGrams: serving.servingGrams, servingLabel: serving.servingLabel } : {}),
    ...(atwaterWarning ? { atwaterWarning } : {}),
    confidence,
    rawLines,
  };
}
