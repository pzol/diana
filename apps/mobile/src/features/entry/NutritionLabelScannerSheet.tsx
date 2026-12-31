import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { File } from "expo-file-system";
import {
  formatGrams,
  formatKcal,
  parseNutritionLabelText,
  type Macros,
  type ParsedNutritionLabel,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { formatExtendedNutrientsSummary } from "@/features/shared/extendedNutrientsHelpers";
import { recognizeNutritionLabel } from "@/lib/aiFoodClient";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import { Badge, Button, Card, Icon, Sheet, Text, fixedColors, themedStyles, useColors, radius, space } from "@/ui";
import { detectAiLocale } from "./aiFoodHelpers";
import { preparePhotoForAiUpload } from "./aiPhotoPrep";
import {
  aiNutritionLabelToParsedLabel,
  hasAnyCoreMacro,
  shouldOfferAiLabelFallback,
} from "./nutritionLabelFallbackHelpers";
import { isNutritionOcrSupported, recognizeTextFromImage } from "../../../modules/diana-ocr";

const AI_LABEL_PRIVACY_CAPTION =
  "Free · 0 AI credits. Photo is sent to AI via Diana's server to read the table and discarded immediately.";

function formatPartialNutrientsSummary(per100g: Partial<Macros>): string | null {
  const parts: string[] = [];
  if (per100g.kcal !== undefined) parts.push(`${formatKcal(per100g.kcal)} kcal`);
  if (per100g.protein !== undefined) parts.push(`P ${formatGrams(per100g.protein)}g`);
  if (per100g.fat !== undefined) parts.push(`F ${formatGrams(per100g.fat)}g`);
  if (per100g.carbs !== undefined) parts.push(`C ${formatGrams(per100g.carbs)}g`);
  const extended = formatExtendedNutrientsSummary(per100g);
  if (extended) parts.push(extended);
  return parts.length > 0 ? parts.join(" · ") : null;
}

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

type ScanState =
  | { kind: "ready" }
  | { kind: "processing" }
  | { kind: "ai_processing" }
  | {
      kind: "low_confidence";
      message: string;
      parsed?: ParsedNutritionLabel;
      hasPhoto: boolean;
      aiError?: string;
    };

type NutritionLabelScannerSheetProps = {
  visible: boolean;
  barcode?: string;
  sessionToken?: string | null;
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
  sessionToken,
  onClose,
  onLabelParsed,
}: NutritionLabelScannerSheetProps) {
  const st = useSt();
  const c = useColors();
  const cameraRef = useRef<ComponentRef<typeof CameraView>>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [scanState, setScanState] = useState<ScanState>({ kind: "ready" });

  const autoRequestedPermRef = useRef(false);
  const activeRef = useRef(visible);
  const pendingPhotoRef = useRef<{ uri: string; width?: number; height?: number } | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const ocrSupported = isNutritionOcrSupported();

  const abortPendingAiRequest = useCallback(() => {
    const controller = aiAbortRef.current;
    aiAbortRef.current = null;
    controller?.abort();
  }, []);

  const cleanupPendingPhoto = useCallback(() => {
    const pending = pendingPhotoRef.current;
    pendingPhotoRef.current = null;
    if (!pending?.uri) return;
    try {
      new File(pending.uri).delete();
    } catch {
      // Non-fatal temp photo cleanup error.
    }
  }, []);

  useEffect(() => {
    activeRef.current = visible;
    return () => {
      activeRef.current = false;
      abortPendingAiRequest();
      cleanupPendingPhoto();
    };
  }, [visible, abortPendingAiRequest, cleanupPendingPhoto]);

  useEffect(() => {
    if (Platform.OS === "web" || !ocrSupported) return;
    if (permission && !permission.granted && permission.canAskAgain && !autoRequestedPermRef.current) {
      autoRequestedPermRef.current = true;
      void requestPermission();
    }
  }, [permission, requestPermission, ocrSupported]);

  const handleClose = () => {
    abortPendingAiRequest();
    cleanupPendingPhoto();
    onClose();
  };

  const handleCapture = async () => {
    if (scanState.kind === "processing" || scanState.kind === "ai_processing" || !cameraRef.current) return;
    cleanupPendingPhoto();
    setScanState({ kind: "processing" });

    let capturedPhoto: { uri: string; width?: number; height?: number } | null = null;
    let retainedForFallback = false;

    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.85,
        skipProcessing: false,
      });
      if (!photo?.uri) {
        if (!activeRef.current) return;
        track("nutrition_label_ocr", { result: "error" });
        setScanState({
          kind: "low_confidence",
          message: "Could not capture photo. Please try again.",
          hasPhoto: false,
        });
        return;
      }

      capturedPhoto = { uri: photo.uri, width: photo.width, height: photo.height };
      if (!activeRef.current) return;

      const ocr = await recognizeTextFromImage(capturedPhoto.uri);
      if (!activeRef.current) return;

      const parsed = parseNutritionLabelText(ocr.lines);

      if (!shouldOfferAiLabelFallback(parsed)) {
        try {
          new File(capturedPhoto.uri).delete();
        } catch {
          // Non-fatal temp photo cleanup error.
        }
        capturedPhoto = null;
        track("nutrition_label_ocr", { result: "success" });
        onLabelParsed(parsed, barcode);
        return;
      }

      pendingPhotoRef.current = capturedPhoto;
      retainedForFallback = true;
      if (sessionToken?.trim()) {
        track("nutrition_label_ocr", { result: "ai_fallback_offered" });
      }

      const message = parsed.atwaterWarning
        ? "On-device calories and macros didn't match. Use AI to re-read this label for free?"
        : hasAnyCoreMacro(parsed.per100g)
          ? "On-device OCR could only read part of this label. Use AI to read this photo for free?"
          : ocr.lines.length === 0
            ? "No text detected on-device. Use AI to read this photo for free, or move closer and retake."
            : "On-device OCR couldn't find per-100 g macros. Use AI to read this photo for free?";

      setScanState({
        kind: "low_confidence",
        message,
        parsed,
        hasPhoto: true,
      });
    } catch (err) {
      if (!activeRef.current) return;
      track("nutrition_label_ocr", { result: "error" });
      if (capturedPhoto) {
        pendingPhotoRef.current = capturedPhoto;
        retainedForFallback = true;
        if (sessionToken?.trim()) {
          track("nutrition_label_ocr", { result: "ai_fallback_offered" });
        }
        setScanState({
          kind: "low_confidence",
          message:
            err instanceof Error
              ? err.message
              : "On-device OCR could not read this label. Use AI to read this photo for free?",
          hasPhoto: true,
        });
        return;
      }

      setScanState({
        kind: "low_confidence",
        message: err instanceof Error ? err.message : "Could not capture nutrition label. Please try again.",
        hasPhoto: false,
      });
    } finally {
      if (capturedPhoto && !retainedForFallback) {
        try {
          new File(capturedPhoto.uri).delete();
        } catch {
          // Non-fatal temp photo cleanup error.
        }
      }
    }
  };

  const handleUseAi = async () => {
    const pending = pendingPhotoRef.current;
    const token = sessionToken?.trim();
    if (!pending || !token || scanState.kind !== "low_confidence") return;

    const previousMessage = scanState.message;
    const previousParsed = scanState.parsed;
    setScanState({ kind: "ai_processing" });

    let imageBase64: string;
    try {
      const prepared = await preparePhotoForAiUpload({
        uri: pending.uri,
        width: pending.width,
        height: pending.height,
        maxEdge: 1024,
        compress: 0.75,
      });

      if (!prepared.ok) {
        if (!activeRef.current) return;
        track("nutrition_label_ocr", { result: "ai_fallback_error" });
        setScanState({
          kind: "low_confidence",
          message: previousMessage,
          parsed: previousParsed,
          hasPhoto: Boolean(pendingPhotoRef.current),
          aiError:
            prepared.reason === "too_large"
              ? "Photo is too large to send. Please retake the photo."
              : "Could not prepare photo for AI. Please try again.",
        });
        return;
      }

      imageBase64 = prepared.base64;
    } catch (err) {
      if (!activeRef.current) return;
      track("nutrition_label_ocr", { result: "ai_fallback_error" });
      setScanState({
        kind: "low_confidence",
        message: previousMessage,
        parsed: previousParsed,
        hasPhoto: Boolean(pendingPhotoRef.current),
        aiError: err instanceof Error ? err.message : "Could not prepare photo for AI. Please try again.",
      });
      return;
    }

    if (!activeRef.current) return;

    abortPendingAiRequest();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    try {
      const res = await recognizeNutritionLabel({
        sessionToken: token,
        imageBase64,
        mimeType: "image/jpeg",
        locale: detectAiLocale(),
        baseUrl: getSyncApiUrl(),
        signal: controller.signal,
      });
      if (!activeRef.current || controller.signal.aborted) return;

      if (!hasAnyCoreMacro(res.per100g)) {
        track("nutrition_label_ocr", { result: "ai_fallback_error" });
        setScanState({
          kind: "low_confidence",
          message: previousMessage,
          parsed: previousParsed,
          hasPhoto: Boolean(pendingPhotoRef.current),
          aiError:
            res.warnings[0] ?? "AI couldn't find a nutrition table in this photo. Try retaking closer to the label.",
        });
        return;
      }

      cleanupPendingPhoto();
      track("nutrition_label_ocr", { result: "ai_fallback_success" });
      onLabelParsed(aiNutritionLabelToParsedLabel(res), barcode);
    } catch (err) {
      if (!activeRef.current || controller.signal.aborted) return;
      track("nutrition_label_ocr", { result: "ai_fallback_error" });
      setScanState({
        kind: "low_confidence",
        message: previousMessage,
        parsed: previousParsed,
        hasPhoto: Boolean(pendingPhotoRef.current),
        aiError: err instanceof Error ? err.message : "Could not read nutrition label with AI. Please try again.",
      });
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
      }
    }
  };

  const handleRetake = () => {
    cleanupPendingPhoto();
    setScanState({ kind: "ready" });
  };

  const handleUseOcr = () => {
    if (scanState.kind !== "low_confidence" || !scanState.parsed) return;
    const parsed = scanState.parsed;
    cleanupPendingPhoto();
    onLabelParsed(parsed, barcode);
  };

  const handleEnterManually = () => {
    cleanupPendingPhoto();
    onLabelParsed(
      {
        per100g: {},
        confidence: "low",
        rawLines: [],
      },
      barcode,
    );
  };

  const isSignedIn = Boolean(sessionToken?.trim());
  const partialSummary =
    scanState.kind === "low_confidence" && scanState.parsed
      ? formatPartialNutrientsSummary(scanState.parsed.per100g)
      : null;
  const canUseOcr =
    scanState.kind === "low_confidence" && Boolean(scanState.parsed && hasAnyCoreMacro(scanState.parsed.per100g));

  return (
    <Sheet
      visible={visible}
      variant="full"
      onClose={handleClose}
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
                Allow camera access to read nutrition labels. Photos stay on-device unless you choose free AI help, and
                are deleted immediately.
              </Text>
              <Button title="Allow Camera" icon="check" onPress={() => void requestPermission()} />
            </View>
          </View>
        ) : (
          <View style={st.cameraBox}>
            <CameraView ref={cameraRef} style={st.cameraFill} facing="back" enableTorch={torch} />
            <View style={st.guideFrame} />
            <View style={st.guideHint}>
              <Text variant="caption" style={{ color: fixedColors.onCamera }}>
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
        ) : scanState.kind === "ai_processing" ? (
          <Card style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <ActivityIndicator color={c.primary} />
            <Text variant="bodyStrong">Reading nutrition label with AI…</Text>
          </Card>
        ) : scanState.kind === "low_confidence" ? (
          <Card style={st.statusCard}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
              <Badge
                label={scanState.parsed?.confidence === "medium" ? "Medium Confidence" : "Low Confidence"}
                tone="warning"
              />
              {barcode ? <Badge label={`EAN ${barcode}`} tone="neutral" /> : null}
            </View>
            <Text variant="small" color="textBody">
              {scanState.message}
            </Text>
            {scanState.aiError ? (
              <Text variant="small" color="danger">
                {scanState.aiError}
              </Text>
            ) : null}
            {partialSummary ? (
              <Text variant="caption" color="textMuted" tabular>
                Detected per 100 g: {partialSummary}
              </Text>
            ) : null}
            {scanState.hasPhoto ? (
              <>
                <Text variant="caption" color="textMuted">
                  {AI_LABEL_PRIVACY_CAPTION}
                </Text>
                {isSignedIn ? (
                  <Button
                    title={scanState.aiError ? "Retry AI (Free)" : "Use AI (Free)"}
                    icon="sparkle"
                    fullWidth
                    onPress={() => void handleUseAi()}
                  />
                ) : (
                  <Text variant="caption" color="textMuted">
                    Sign in to use free AI label reading.
                  </Text>
                )}
              </>
            ) : null}
            <View style={st.actionsRow}>
              <Button title="Retake Photo" icon="camera" variant="outline" style={{ flex: 1 }} onPress={handleRetake} />
              {canUseOcr ? (
                <Button title="Use OCR" icon="check" variant="secondary" style={{ flex: 1 }} onPress={handleUseOcr} />
              ) : (
                <Button
                  title="Enter Manually"
                  icon="pencil"
                  variant="outline"
                  style={{ flex: 1 }}
                  onPress={handleEnterManually}
                />
              )}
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
