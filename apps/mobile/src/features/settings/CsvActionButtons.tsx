import type { StyleProp, ViewStyle } from "react-native";
import { Button } from "@/ui";

export function CsvFileImportButton({
  title,
  disabled,
  loading,
  style,
  onPressNative,
}: {
  title: string;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  onPressNative: () => void;
  onWebFileLoaded: (fileName: string, content: string) => void;
  onWebFileError: (message: string) => void;
}) {
  return (
    <Button
      title={title}
      icon="upload"
      variant="secondary"
      size="sm"
      disabled={disabled}
      loading={loading}
      style={style}
      onPress={onPressNative}
    />
  );
}

export function WebCsvDownloadLink(_props: { filename: string; csvContent: string; onDownloaded?: () => void }) {
  return null;
}
