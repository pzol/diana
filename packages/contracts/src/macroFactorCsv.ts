import { clampHour, computeTotalGrams, roundKcal, roundMacro, shiftDateKey } from "./nutrition";
import type { DateKey, FoodEntry, Hour } from "./schemas";
import { isValidCalendarDateKey } from "./tdee";

export type CsvExportRange = "7d" | "30d" | "all";

const MAX_CSV_NUMERIC_VALUE = 1_000_000;

export const MACROFACTOR_CSV_HEADERS = [
  "Date",
  "Time",
  "Food Name",
  "Serving Size",
  "Serving Qty",
  "Serving Weight (g)",
  "Calories (kcal)",
  "Fat (g)",
  "Carbs (g)",
  "Protein (g)",
  "Fiber (g)",
  "Alcohol (g)",
] as const;

export type ParsedMacroFactorRow = {
  date: DateKey;
  time: string;
  hour: Hour;
  name: string;
  servingLabel: string;
  amount: number;
  servingGrams: number;
  totalGrams: number;
  kcal: number;
  fat: number;
  carbs: number;
  protein: number;
  fiber?: number;
  alcohol?: number;
};

export type MacroFactorCsvParseResult = {
  rows: ParsedMacroFactorRow[];
  dates: DateKey[];
  minDate: DateKey | null;
  maxDate: DateKey | null;
  skippedRows: number;
  error?: string;
};

function escapeCsvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/**
 * RFC 4180 CSV parser supporting quoted commas, escaped `""`, CRLF/LF, and UTF-8 BOM.
 * Enters quote mode only at the start of an empty cell so unquoted `"` inside food names
 * (e.g. `Apple 3" diameter`) does not swallow subsequent rows.
 */
export function parseCsvRecords(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  const pushRow = () => {
    row.push(cell);
    if (row.some((v) => v.trim().length > 0)) {
      records.push(row);
    }
    row = [];
    cell = "";
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      pushRow();
    } else if (ch === "\n") {
      pushRow();
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    pushRow();
  }

  return records;
}

/**
 * Parses numeric CSV cells across US (`1,250.5`, `1,200`), EU/Polish (`1.250,5`, `1 250,5`, `12,5`),
 * and plain formats, clamping extreme values so `Infinity` can never enter state.
 */
function parseNonNegNumber(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  let cleaned = raw.trim().replace(/[\s\u00A0\u202F]/g, "");
  if (!cleaned) return fallback;

  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");
  if (hasComma && hasDot) {
    // Whichever separator appears last is the decimal mark; strip the other as thousands grouping.
    if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) {
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    // e.g. "1,200" or "1,234,567" -> thousands separator; "12,5" or "0,500" -> decimal comma.
    if (/^[1-9]\d{0,2}(,\d{3})+$/.test(cleaned)) {
      cleaned = cleaned.replace(/,/g, "");
    } else {
      cleaned = cleaned.replace(",", ".");
    }
  } else if (/^\d{1,3}(\.\d{3}){2,}$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, "");
  }

  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(MAX_CSV_NUMERIC_VALUE, n);
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  const n = parseNonNegNumber(raw, 0);
  return n > 0 ? n : fallback;
}

function parseOptionalNonNegNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const n = parseNonNegNumber(raw, -1);
  return n >= 0 ? n : undefined;
}

/**
 * Parses both 24-hour (`"08:15"`, `"20:05"`) and 12-hour AM/PM (`"7:45 PM"`, `"12:15 AM"`) times.
 */
function parseTimeField(raw: string | undefined): { time: string; hour: Hour } {
  const trimmed = (raw ?? "").trim();
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?$/i.exec(trimmed);
  if (!match) return { time: "12:00", hour: 12 };
  let rawHour = Number(match[1]);
  const m = Math.max(0, Math.min(59, Number(match[2])));
  const meridiem = match[3]?.replace(/\./g, "").toLowerCase();
  if (meridiem === "pm" && rawHour >= 1 && rawHour <= 11) {
    rawHour += 12;
  } else if (meridiem === "am" && rawHour === 12) {
    rawHour = 0;
  }
  const h = clampHour(rawHour);
  return {
    time: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`,
    hour: h,
  };
}

function formatEntryTime(entry: FoodEntry): string {
  const d = new Date(entry.loggedAt);
  if (!Number.isNaN(d.getTime())) {
    const localH = d.getHours();
    const localM = d.getMinutes();
    if (localH === entry.hour) {
      return `${String(localH).padStart(2, "0")}:${String(localM).padStart(2, "0")}`;
    }
  }
  return `${String(entry.hour).padStart(2, "0")}:00`;
}

export function filterEntriesForCsvExport(
  entries: readonly FoodEntry[],
  range: CsvExportRange,
  endDateKey: DateKey,
): FoodEntry[] {
  const minDate: DateKey | null =
    range === "7d" ? shiftDateKey(endDateKey, -6) : range === "30d" ? shiftDateKey(endDateKey, -29) : null;

  return entries
    .filter((entry) => {
      if (entry.status === "planned") return false;
      if (minDate && (entry.date < minDate || entry.date > endDateKey)) return false;
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.hour - b.hour || a.loggedAt.localeCompare(b.loggedAt));
}

/**
 * Exports eaten food entries in MacroFactor's CSV format.
 * Preserves 1-decimal macro precision via `roundMacro` so re-importing never inflates totals.
 */
export function exportEntriesToMacroFactorCsv(
  entries: readonly FoodEntry[],
  range: CsvExportRange,
  endDateKey: DateKey,
): { csv: string; rowCount: number; dayCount: number } {
  const filtered = filterEntriesForCsvExport(entries, range, endDateKey);
  const lines: string[] = [MACROFACTOR_CSV_HEADERS.map(escapeCsvCell).join(",")];
  const dates = new Set<DateKey>();

  for (const entry of filtered) {
    dates.add(entry.date);
    const qtyStr = Number.isInteger(entry.amount) ? `${entry.amount}.0` : String(entry.amount);
    const weightStr = Number.isInteger(entry.servingGrams) ? `${entry.servingGrams}.0` : String(entry.servingGrams);
    const row = [
      entry.date,
      formatEntryTime(entry),
      entry.name,
      entry.servingLabel,
      qtyStr,
      weightStr,
      String(roundKcal(entry.kcal)),
      String(roundMacro(entry.fat)),
      String(roundMacro(entry.carbs)),
      String(roundMacro(entry.protein)),
      entry.fiber !== undefined ? String(roundMacro(entry.fiber)) : "",
      entry.alcohol !== undefined ? String(roundMacro(entry.alcohol)) : "",
    ];
    lines.push(row.map(escapeCsvCell).join(","));
  }

  return {
    csv: `${lines.join("\n")}\n`,
    rowCount: filtered.length,
    dayCount: dates.size,
  };
}

/**
 * Parses a MacroFactor or Diana CSV export into structured food rows.
 */
export function parseMacroFactorCsv(csvText: string): MacroFactorCsvParseResult {
  const records = parseCsvRecords(csvText);
  if (records.length < 2) {
    return {
      rows: [],
      dates: [],
      minDate: null,
      maxDate: null,
      skippedRows: 0,
      error: "CSV file has no data rows.",
    };
  }

  const headerRow = records[0]!;
  const colIndex = new Map<string, number>();
  headerRow.forEach((h, idx) => {
    colIndex.set(h.trim().toLowerCase(), idx);
  });

  const idxDate = colIndex.get("date");
  const idxTime = colIndex.get("time");
  const idxName = colIndex.get("food name") ?? colIndex.get("name");
  const idxServing = colIndex.get("serving size");
  const idxQty = colIndex.get("serving qty");
  const idxWeight = colIndex.get("serving weight (g)");
  const idxKcal = colIndex.get("calories (kcal)") ?? colIndex.get("calories");
  const idxFat = colIndex.get("fat (g)") ?? colIndex.get("fat");
  const idxCarbs = colIndex.get("carbs (g)") ?? colIndex.get("carbs");
  const idxProtein = colIndex.get("protein (g)") ?? colIndex.get("protein");
  const idxFiber = colIndex.get("fiber (g)") ?? colIndex.get("fiber");
  const idxAlcohol = colIndex.get("alcohol (g)") ?? colIndex.get("alcohol");

  if (idxDate === undefined || idxName === undefined || idxKcal === undefined) {
    return {
      rows: [],
      dates: [],
      minDate: null,
      maxDate: null,
      skippedRows: 0,
      error: 'Missing required MacroFactor CSV headers ("Date", "Food Name", "Calories (kcal)").',
    };
  }

  const rows: ParsedMacroFactorRow[] = [];
  const dateSet = new Set<DateKey>();
  let skippedRows = 0;

  for (let i = 1; i < records.length; i += 1) {
    const rec = records[i]!;
    const rawDate = (rec[idxDate] ?? "").trim();
    const name = (rec[idxName] ?? "").trim();
    if (!isValidCalendarDateKey(rawDate) || !name) {
      skippedRows += 1;
      continue;
    }

    const { time, hour } = parseTimeField(idxTime !== undefined ? rec[idxTime] : undefined);
    const servingLabel = (idxServing !== undefined ? (rec[idxServing] ?? "").trim() : "") || "g";
    const isUnitGramOrMl = /^(g|gram|grams|ml)$/i.test(servingLabel);
    const amount = parsePositiveNumber(idxQty !== undefined ? rec[idxQty] : undefined, 1);
    const servingGrams = parsePositiveNumber(
      idxWeight !== undefined ? rec[idxWeight] : undefined,
      isUnitGramOrMl ? 1 : 100,
    );
    const totalGrams = Math.min(MAX_CSV_NUMERIC_VALUE, Math.max(0.1, computeTotalGrams(servingGrams, amount)));
    const kcal = roundKcal(parseNonNegNumber(rec[idxKcal], 0));
    const fat = roundMacro(parseNonNegNumber(idxFat !== undefined ? rec[idxFat] : undefined, 0));
    const carbs = roundMacro(parseNonNegNumber(idxCarbs !== undefined ? rec[idxCarbs] : undefined, 0));
    const protein = roundMacro(parseNonNegNumber(idxProtein !== undefined ? rec[idxProtein] : undefined, 0));
    const rawFiber = idxFiber !== undefined ? parseOptionalNonNegNumber(rec[idxFiber]) : undefined;
    const fiber = rawFiber !== undefined ? roundMacro(rawFiber) : undefined;
    const rawAlcohol = idxAlcohol !== undefined ? parseOptionalNonNegNumber(rec[idxAlcohol]) : undefined;
    const alcohol = rawAlcohol !== undefined ? roundMacro(rawAlcohol) : undefined;

    dateSet.add(rawDate);
    rows.push({
      date: rawDate,
      time,
      hour,
      name,
      servingLabel,
      amount,
      servingGrams,
      totalGrams,
      kcal,
      fat,
      carbs,
      protein,
      ...(fiber !== undefined ? { fiber } : {}),
      ...(alcohol !== undefined ? { alcohol } : {}),
    });
  }

  const dates = Array.from(dateSet).sort();
  return {
    rows,
    dates,
    minDate: dates[0] ?? null,
    maxDate: dates[dates.length - 1] ?? null,
    skippedRows,
  };
}
