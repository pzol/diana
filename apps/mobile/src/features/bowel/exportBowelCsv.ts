import { exportBowelEntriesCsv, toDateKey, type BowelEntry, type DateKey } from "@diana/contracts";
import { exportCsvFile } from "@/lib/csvFileIO";

export type BowelCsvExportOutcome =
  { ok: true; filename: string; count: number; message: string } | { ok: false; cancelled?: boolean; message: string };

/**
 * Generates an RFC 4180 bowel log CSV and exports it via native share sheet (iOS/Android)
 * or browser Blob download (web).
 */
export async function exportBowelLogCsv(
  entries: readonly BowelEntry[],
  todayKey: DateKey = toDateKey(new Date()),
): Promise<BowelCsvExportOutcome> {
  if (entries.length === 0) {
    return { ok: false, message: "No bowel entries logged yet to export." };
  }
  const csv = exportBowelEntriesCsv(entries);
  const filename = `Diana-bowel-${todayKey}.csv`;
  const result = await exportCsvFile(filename, csv);
  if (result.ok) {
    const noun = entries.length === 1 ? "entry" : "entries";
    return {
      ok: true,
      filename,
      count: entries.length,
      message: `Exported ${entries.length} bowel ${noun} to ${filename}.`,
    };
  }
  return {
    ok: false,
    ...(result.cancelled ? { cancelled: true } : {}),
    message: result.message,
  };
}
