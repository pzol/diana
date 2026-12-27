import { useEffect, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { File } from "expo-file-system";
import { parseNutritionLabelText, type ParsedNutritionLabel } from "@diana/contracts";
import { track } from "@/features/analytics";
import { formatExtendedNutrientsSummary } from "@/features/shared/mealFormHelpers";
import { Badge, Button, Card, Icon, Sheet, Text, themedStyles, useColors, radius, space } from "@/ui";
import { isNutritionOcrSupported, recognizeTextFromImage } from "../../../modules/diana-ocr";

const useSt = themedStyles((c) => ({
  body: {
    flex: 1,
    padding: space.lg,
    gap: space.md,
  },
  cameraBox: {
    flex: 1,
    minHeight: 240,
    borderRadius: radius.xl,
    overflow: "hidden",
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.borderStrong,
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  cameraFill: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  guideFrame: {
    width: "84%",
    height: "62%",
    borderRadius: radius.lg,
    borderWidth: 2,
    borderColor: c.primary,
    backgroundColor: "transparent",
  },
  guideHint: {
    position: "absolute",
    bottom: space.md,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: c.overlay,
  },
  permissionBox: {
    padding: space.xl,
    alignItems: "center",
    gap: space.md,
  },
  statusCard: {
    gap: space.sm,
  },
  actionsRow: {
    flexDirection: "row",
    gap: space.sm,
  },
}));

type NutritionLabelScannerSheetProps = {
  visible: boolean;
  barcode?: string;
  onClose: () => void;
  onLabelParsed: (result: ParsedNutritionLabel, barcode?: string) => void;
};

export function NutritionLabelScannerSheet(props: NutritionLabelScannerSheetProps) {
  if (!props.visible) return null;
  return <NutritionLabelScannerSheetContent {...props} />;
}

function NutritionLabelScannerSheetContent({
  visible,
  barcode,
  onClose,
  onLabelParsed,
}: NutritionLabelScannerSheetProps) {
  const st = useSt();
  const c = useColors();
  const cameraRef = useRef<ComponentRef<typeof CameraView>>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [scanState, setScanState] = useState<
    { kind: "ready" } | { kind: "processing" } | { kind: "retry"; message: string; parsed?: ParsedNutritionLabel }
  >({ kind: "ready" });

  const autoRequestedPermRef = useRef(false);
  const activeRef = useRef(visible);
  const ocrSupported = isNutritionOcrSupported();

  useEffect(() => {
    activeRef.current = visible;
    return () => {
      activeRef.current = false;
    };
  }, [visible]);

  useEffect(() => {
    if (Platform.OS === "web" || !ocrSupported) return;
    if (permission && !permission.granted && permission.canAskAgain && !autoRequestedPermRef.current) {
      autoRequestedPermRef.current = true;
      void requestPermission();
    }
  }, [permission, requestPermission, ocrSupported]);

  const handleCapture = async () => {
    if (scanState.kind === "processing" || !cameraRef.current) return;
    setScanState({ kind: "processing" });

    let tempUri: string | undefined;
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.85,
        skipProcessing: false,
      });
      if (!photo?.uri) {
        track("nutrition_label_ocr", { result: "error" });
        setScanState({ kind: "retry", message: "Could not capture photo. Please try again." });
        return;
      }
      tempUri = photo.uri;

      const ocr = await recognizeTextFromImage(tempUri);
      if (!activeRef.current) return;
      const parsed = parseNutritionLabelText(ocr.lines);
      const foundAny =
        parsed.per100g.kcal !== undefined ||
        parsed.per100g.protein !== undefined ||
        parsed.per100g.fat !== undefined ||
        parsed.per100g.carbs !== undefined;

      if (!foundAny) {
        if (!activeRef.current) return;
        track("nutrition_label_ocr", { result: "error" });
        setScanState({
          kind: "retry",
          message:
            ocr.lines.length === 0
              ? "No text detected. Move closer to the nutrition table and ensure good lighting."
              : "Could not find per-100 g calories or macros. Align the 'Wartość odżywcza' table and try again.",
          parsed,
        });
        return;
      }

      if (activeRef.current) {
        track("nutrition_label_ocr", { result: "success" });
        onLabelParsed(parsed, barcode);
      }
    } catch (err) {
      if (!activeRef.current) return;
      track("nutrition_label_ocr", { result: "error" });
      setScanState({
        kind: "retry",
        message: err instanceof Error ? err.message : "Could not read nutrition label. Please try again.",
      });
    } finally {
      if (tempUri) {
        try {
          new File(tempUri).delete();
        } catch {
          // Non-fatal temp photo cleanup error.
        }
      }
    }
  };

  const handleEnterManually = () => {
    onLabelParsed(
      {
        per100g: {},
        confidence: "low",
        rawLines: [],
      },
      barcode,
    );
  };

  const retryExtendedSummary =
    scanState.kind === "retry" && scanState.parsed ? formatExtendedNutrientsSummary(scanState.parsed.per100g) : null;

  return (
    <Sheet
      visible={visible}
      variant="full"
      onClose={onClose}
      title="Scan Nutrition Label"
      subtitle={barcode ? `EAN ${barcode} · On-device OCR` : "Polish & EU nutrition table (per 100 g)"}
      headerRight={
        Platform.OS !== "web" && ocrSupported && permission?.granted ? (
          <Button
            title={torch ? "Flash On" : "Flash"}
            variant={torch ? "secondary" : "ghost"}
            size="sm"
            onPress={() => setTorch((v) => !v)}
          />
        ) : undefined
      }
    >
      <View style={st.body}>
        {!ocrSupported ? (
          <View style={st.cameraBox}>
            <View style={st.permissionBox}>
              <Icon name="camera" size={40} color="textMuted" />
              <Text variant="h3" align="center">
                On-device OCR unavailable
              </Text>
              <Text variant="small" color="textMuted" align="center">
                Nutrition label OCR runs on iOS and Android native builds. Enter the label values manually instead.
              </Text>
              <Button title="Enter Manually" icon="pencil" onPress={handleEnterManually} />
            </View>
          </View>
        ) : !permission ? (
          <View style={st.cameraBox}>
            <ActivityIndicator color={c.primary} />
          </View>
        ) : !permission.granted ? (
          <View style={st.cameraBox}>
            <View style={st.permissionBox}>
              <Icon name="camera" size={40} color="primary" />
              <Text variant="h3" align="center">
                Camera Access Required
              </Text>
              <Text variant="small" color="textMuted" align="center">
                Allow camera access to read nutrition labels strictly on-device. Photos are deleted immediately.
              </Text>
              <Button title="Allow Camera" icon="check" onPress={() => void requestPermission()} />
            </View>
          </View>
        ) : (
          <View style={st.cameraBox}>
            <CameraView ref={cameraRef} style={st.cameraFill} facing="back" enableTorch={torch} />
            <View style={st.guideFrame} />
            <View style={st.guideHint}>
              <Text variant="caption" style={{ color: "#FFFFFF" }}>
                Frame &ldquo;Wartość odżywcza&rdquo; table (100 g)
              </Text>
            </View>
          </View>
        )}

        {scanState.kind === "processing" ? (
          <Card style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <ActivityIndicator color={c.primary} />
            <Text variant="bodyStrong">Reading nutrition label on-device…</Text>
          </Card>
        ) : scanState.kind === "retry" ? (
          <Card style={st.statusCard}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
              <Badge label="Try Again" tone="warning" />
              {barcode ? <Badge label={`EAN ${barcode}`} tone="neutral" /> : null}
            </View>
            <Text variant="small" color="textBody">
              {scanState.message}
            </Text>
            {retryExtendedSummary ? (
              <Text variant="caption" color="textMuted" tabular>
                Detected per 100 g: {retryExtendedSummary}
              </Text>
            ) : null}
            <View style={st.actionsRow}>
              <Button
                title="Retake Photo"
                icon="camera"
                style={{ flex: 1 }}
                onPress={() => setScanState({ kind: "ready" })}
              />
              <Button
                title="Enter Manually"
                icon="pencil"
                variant="outline"
                style={{ flex: 1 }}
                onPress={handleEnterManually}
              />
            </View>
          </Card>
        ) : ocrSupported && permission?.granted ? (
          <View style={{ gap: space.sm }}>
            <Button title="Capture Nutrition Label" icon="camera" fullWidth onPress={() => void handleCapture()} />
            <Text variant="caption" color="textMuted" align="center">
              Processed 100% on-device. You can review and edit all macros before saving.
            </Text>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}
