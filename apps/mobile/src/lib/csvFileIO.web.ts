const MAX_CSV_BYTES = 15 * 1024 * 1024; // 15 MB safety guard

export type CsvExportResult = {
  ok: boolean;
  cancelled?: boolean;
  message: string;
};

export type CsvPickResult =
  { cancelled: true } | { cancelled: false; fileName: string; content: string } | { cancelled: false; error: string };

/**
 * Triggers a browser CSV download using a Blob URL (kept alive 60s for mobile browsers).
 */
export function exportCsvFile(filename: string, csvContent: string): Promise<CsvExportResult> {
  try {
    if (typeof document === "undefined" || typeof URL === "undefined") {
      return Promise.resolve({ ok: false, message: "Browser file download is unavailable." });
    }
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    link.style.position = "fixed";
    link.style.top = "-9999px";
    link.style.left = "-9999px";
    link.style.opacity = "0";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 60_000);
    return Promise.resolve({ ok: true, message: `Downloaded ${filename}` });
  } catch (err) {
    return Promise.resolve({
      ok: false,
      message: err instanceof Error ? err.message : "Could not download CSV file.",
    });
  }
}

/**
 * Shares a CSV file via the Web Share API, falling back to sharing text if file sharing
 * is unsupported or rejected by the browser/OS.
 */
export async function shareCsvFileWeb(filename: string, csvContent: string): Promise<CsvExportResult> {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") {
    return { ok: false, message: "Web Share is not supported in this browser." };
  }

  if (typeof File !== "undefined" && typeof navigator.canShare === "function") {
    const file = new File([csvContent], filename, { type: "text/csv;charset=utf-8" });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ title: filename, files: [file] });
        return { ok: true, message: `Shared ${filename}` };
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return { ok: false, cancelled: true, message: "Share cancelled." };
        }
        // Fall through to text share below.
      }
    }
  }

  try {
    await navigator.share({ title: filename, text: csvContent });
    return { ok: true, message: `Shared ${filename}` };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ok: false, cancelled: true, message: "Share cancelled." };
    }
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Could not share CSV file.",
    };
  }
}

/**
 * Copies CSV text to the system clipboard with an execCommand fallback for HTTP / WebViews.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to textarea copy below.
  }

  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    if (textarea.parentNode) textarea.parentNode.removeChild(textarea);
  }
}

/**
 * Opens the browser file chooser for a CSV file and reads its UTF-8 text content.
 * Includes a window-focus fallback so cancelling on browsers without `cancel` event never hangs.
 */
export function pickCsvFileText(): Promise<CsvPickResult> {
  if (typeof document === "undefined") {
    return Promise.resolve({ cancelled: false, error: "Browser file picker is unavailable." });
  }

  return new Promise<CsvPickResult>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".csv,text/csv,text/comma-separated-values,application/csv,application/vnd.ms-excel,text/plain";
    input.style.position = "fixed";
    input.style.top = "-9999px";
    input.style.left = "-9999px";
    input.style.opacity = "0";
    input.style.width = "1px";
    input.style.height = "1px";

    let settled = false;
    let focusTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (focusTimer) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", handleWindowFocus);
      }
      if (input.parentNode) input.parentNode.removeChild(input);
    };

    const finish = (result: CsvPickResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const handleWindowFocus = () => {
      if (focusTimer) clearTimeout(focusTimer);
      focusTimer = setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) {
          finish({ cancelled: true });
        }
      }, 1500);
    };

    input.addEventListener("change", () => {
      if (focusTimer) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
      const file = input.files?.[0];
      if (!file) {
        finish({ cancelled: true });
        return;
      }
      if (typeof file.size === "number" && file.size > MAX_CSV_BYTES) {
        finish({ cancelled: false, error: "Selected file is too large (max 15 MB)." });
        return;
      }
      file
        .text()
        .then((content) => {
          if (content.length > MAX_CSV_BYTES) {
            finish({ cancelled: false, error: "Selected file is too large (max 15 MB)." });
            return;
          }
          finish({ cancelled: false, fileName: file.name || "import.csv", content });
        })
        .catch((err: unknown) =>
          finish({
            cancelled: false,
            error: err instanceof Error ? err.message : "Could not read selected CSV file.",
          }),
        );
    });

    input.addEventListener("cancel", () => {
      finish({ cancelled: true });
    });

    if (typeof window !== "undefined") {
      window.addEventListener("focus", handleWindowFocus);
    }

    document.body.appendChild(input);
    input.click();
  });
}
