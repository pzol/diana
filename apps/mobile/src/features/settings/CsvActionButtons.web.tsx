import { useEffect, useState, type ChangeEvent } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { Button, Icon, Text, radius, space, useColors } from "@/ui";

const MAX_CSV_BYTES = 15 * 1024 * 1024; // 15 MB safety guard

/**
 * Web-specific Import button with a real native `<input type="file">` overlaid directly
 * on top of the button so mobile Safari, Android Chrome, and in-app WebViews receive a
 * genuine browser-trusted click instead of a synthetic React Native Web responder event.
 */
export function CsvFileImportButton({
  title,
  disabled,
  loading,
  style,
  onWebFileLoaded,
  onWebFileError,
}: {
  title: string;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  onPressNative: () => void;
  onWebFileLoaded: (fileName: string, content: string) => void;
  onWebFileError: (message: string) => void;
}) {
  const isDisabled = Boolean(disabled || loading);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) {
      input.value = "";
      onWebFileError("Selected file is too large (max 15 MB).");
      return;
    }
    const name = file.name || "import.csv";
    file
      .text()
      .then((content) => {
        input.value = "";
        onWebFileLoaded(name, content);
      })
      .catch((err: unknown) => {
        input.value = "";
        onWebFileError(err instanceof Error ? err.message : "Could not read selected CSV file.");
      });
  };

  return (
    <View style={[{ position: "relative", overflow: "hidden", borderRadius: radius.md }, style]}>
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
        <Button
          title={title}
          icon="upload"
          variant="secondary"
          size="sm"
          disabled={isDisabled}
          loading={loading}
          fullWidth
          onPress={() => {
            // Handled directly by the native overlaid <input type="file"> on web.
          }}
        />
      </View>
      {!isDisabled ? (
        <input
          type="file"
          accept=".csv,text/csv,text/comma-separated-values,application/csv,application/vnd.ms-excel,text/plain"
          aria-label={title}
          onChange={handleChange}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            opacity: 0,
            cursor: "pointer",
            margin: 0,
            padding: 0,
          }}
        />
      ) : null}
    </View>
  );
}

/**
 * Genuine `<a download href={blobUrl}>` anchor button backed by a managed Blob URL
 * (avoids Chromium's 2 MB `data:` URI cap on large "All Time" CSV exports).
 */
export function WebCsvDownloadLink({
  filename,
  csvContent,
  onDownloaded,
}: {
  filename: string;
  csvContent: string;
  onDownloaded?: () => void;
}) {
  const c = useColors();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const raf = requestAnimationFrame(() => setBlobUrl(url));
    return () => {
      cancelAnimationFrame(raf);
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 10_000);
    };
  }, [csvContent]);

  return (
    <a
      href={blobUrl ?? "#"}
      download={filename}
      onClick={(e) => {
        if (!blobUrl) {
          e.preventDefault();
          return;
        }
        if (onDownloaded) {
          setTimeout(onDownloaded, 0);
        }
      }}
      style={{
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: space.sm,
        minHeight: 44,
        paddingLeft: space.lg,
        paddingRight: space.lg,
        borderRadius: radius.md,
        backgroundColor: c.primary,
        border: `1px solid ${c.primary}`,
        textDecoration: "none",
        cursor: blobUrl ? "pointer" : "default",
        opacity: blobUrl ? 1 : 0.6,
      }}
    >
      <Icon name="download" size={18} color="onPrimary" />
      <Text variant="bodyStrong" color="onPrimary">
        Download {filename}
      </Text>
    </a>
  );
}
