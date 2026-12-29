const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;

export function neutralizeCsvFormula(value: string): string {
  return FORMULA_TRIGGER_RE.test(value) ? `'${value}` : value;
}

export function stripCsvFormulaGuard(value: string): string {
  if (value.startsWith("'") && FORMULA_TRIGGER_RE.test(value.slice(1))) {
    return value.slice(1);
  }
  return value;
}

export function escapeCsvCell(value: string, options?: { alwaysQuote?: boolean }): string {
  const safe = neutralizeCsvFormula(value);
  if (options?.alwaysQuote || /[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
