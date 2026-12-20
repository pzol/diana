import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

const MAX_CSV_BYTES = 15 * 1024 * 1024; // 15 MB safety guard

export type CsvExportResult = {
  ok: boolean;
  cancelled?: boolean;
  message: string;
};

export type CsvPickResult =
  { cancelled: true } | { cancelled: false; fileName: string; content: string } | { cancelled: false; error: string };

/**
 * Writes a CSV export into the app cache directory and opens the native share sheet.
 */
export async function exportCsvFile(filename: string, csvContent: string): Promise<CsvExportResult> {
  try {
    const file = new File(Paths.cache, filename);
    file.create({ overwrite: true });
    await file.write(csvContent);

    const canShare = await Sharing.isAvailableAsync();
    if (!canShare) {
      return { ok: false, message: "Sharing is not available on this device." };
    }

    await Sharing.shareAsync(file.uri, {
      mimeType: "text/csv",
      UTI: "public.comma-separated-values-text",
      dialogTitle: filename,
    });

    return { ok: true, message: `Shared ${filename}` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Could not export CSV file.",
    };
  }
}

export function shareCsvFileWeb(_filename: string, _csvContent: string): Promise<CsvExportResult> {
  return Promise.resolve({ ok: false, message: "Web share is only available on web." });
}

export function copyTextToClipboard(_text: string): Promise<boolean> {
  return Promise.resolve(false);
}

/**
 * Opens the native document picker for a CSV file and reads its UTF-8 text content.
 * Guards against oversized files and deletes the temporary DocumentPicker cache copy after reading.
 */
export async function pickCsvFileText(): Promise<CsvPickResult> {
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: ["text/csv", "text/comma-separated-values", "application/csv", "text/plain", "*/*"],
      copyToCacheDirectory: true,
      multiple: false,
    });

    if (result.canceled || !result.assets || result.assets.length === 0) {
      return { cancelled: true };
    }

    const asset = result.assets[0];
    if (!asset?.uri) {
      return { cancelled: false, error: "Could not read selected file." };
    }

    if (typeof asset.size === "number" && asset.size > MAX_CSV_BYTES) {
      return { cancelled: false, error: "Selected file is too large (max 15 MB)." };
    }

    const file = new File(asset.uri);
    try {
      const content = await file.text();
      if (content.length > MAX_CSV_BYTES) {
        return { cancelled: false, error: "Selected file is too large (max 15 MB)." };
      }
      return {
        cancelled: false,
        fileName: asset.name || "import.csv",
        content,
      };
    } finally {
      try {
        file.delete();
      } catch {
        // Non-fatal cache cleanup error.
      }
    }
  } catch (err) {
    return {
      cancelled: false,
      error: err instanceof Error ? err.message : "Could not open CSV file.",
    };
  }
}
