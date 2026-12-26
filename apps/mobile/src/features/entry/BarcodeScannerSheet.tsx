import { useEffect, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import {
  computeEntryNutrition,
  computeTotalGrams,
  formatAmountLabel,
  formatGrams,
  formatKcal,
  resolveServing,
  type FoodItem,
} from "@diana/contracts";
import { lookupBarcodePolish } from "@/lib/foodSearch";
import {
  Badge,
  Button,
  Card,
  Icon,
  Sheet,
  Tappable,
  Text,
  TextField,
  themedStyles,
  useColors,
  radius,
  space,
} from "@/ui";
import { isNutritionOcrSupported } from "../../../modules/diana-ocr";

const useSt = themedStyles((c) => ({
  body: {
    flex: 1,
    padding: space.lg,
    gap: space.md,
  },
  cameraBox: {
    flex: 1,
    minHeight: 160,
    maxHeight: 420,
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
  reticle: {
    width: 240,
    height: 140,
    borderRadius: radius.lg,
    borderWidth: 2,
    borderColor: c.primary,
    backgroundColor: "transparent",
  },
  reticleHint: {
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
  resultCard: {
    gap: space.sm,
  },
  manualRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.sm,
  },
  modeToggle: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
    gap: 4,
  },
  modeBtn: {
    flex: 1,
    minHeight: 34,
    borderRadius: radius.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  modeBtnActive: {
    backgroundColor: c.surface,
  },
}));

type BarcodeDetectorLike = {
  detect: (source: unknown) => Promise<{ rawValue?: string }[]>;
};

type WebBarcodeWindow = {
  BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
};

/**
 * Web camera scanner using getUserMedia + browser BarcodeDetector when available,
 * with clean fallback messaging if unsupported or camera permission is denied.
 */
function WebCameraScanner({
  open,
  scanning,
  onScanned,
}: {
  open: boolean;
  scanning: boolean;
  onScanned: (code: string) => void;
}) {
  const st = useSt();
  const [status, setStatus] = useState<"starting" | "scanning" | "unsupported" | "error">("starting");
  const [errorText, setErrorText] = useState<string | null>(null);
  const videoContainerRef = useRef<ComponentRef<typeof View>>(null);
  const onScannedRef = useRef(onScanned);
  const scanningRef = useRef(scanning);

  useEffect(() => {
    onScannedRef.current = onScanned;
  }, [onScanned]);

  useEffect(() => {
    scanningRef.current = scanning;
  }, [scanning]);

  useEffect(() => {
    if (!open || Platform.OS !== "web") return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let videoEl: HTMLVideoElement | null = null;

    const start = async () => {
      try {
        const nav = globalThis.navigator as Navigator | undefined;
        const DetectorCtor = (globalThis as unknown as WebBarcodeWindow).BarcodeDetector;
        if (!nav?.mediaDevices?.getUserMedia || !DetectorCtor) {
          setStatus("unsupported");
          return;
        }
        stream = await nav.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          stream = null;
          return;
        }
        const doc = (globalThis as { document?: Document }).document;
        const container = videoContainerRef.current as unknown as HTMLElement | null;
        if (!doc || !container) {
          stream.getTracks().forEach((t) => t.stop());
          stream = null;
          return;
        }

        videoEl = doc.createElement("video");
        videoEl.srcObject = stream;
        videoEl.autoplay = true;
        videoEl.playsInline = true;
        videoEl.setAttribute("playsinline", "true");
        videoEl.muted = true;
        videoEl.style.width = "100%";
        videoEl.style.height = "100%";
        videoEl.style.objectFit = "cover";
        container.innerHTML = "";
        container.appendChild(videoEl);
        await videoEl.play();
        if (cancelled) return;

        const detector = new DetectorCtor({
          formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"],
        });
        setStatus("scanning");

        timer = setInterval(() => {
          if (!scanningRef.current || !videoEl || videoEl.readyState < 2) return;
          void detector
            .detect(videoEl)
            .then((hits) => {
              const code = hits[0]?.rawValue?.trim();
              if (code && !cancelled && scanningRef.current) onScannedRef.current(code);
            })
            .catch(() => {
              // Ignore single-frame detection errors.
            });
        }, 350);
      } catch (err) {
        if (stream) {
          stream.getTracks().forEach((t) => t.stop());
          stream = null;
        }
        if (videoEl) {
          videoEl.srcObject = null;
          videoEl.remove();
          videoEl = null;
        }
        if (!cancelled) {
          setErrorText(err instanceof Error ? err.message : "Camera access denied.");
          setStatus("error");
        }
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (videoEl) {
        videoEl.srcObject = null;
        videoEl.remove();
      }
    };
  }, [open]);

  return (
    <View style={st.cameraBox}>
      <View ref={videoContainerRef} style={st.cameraFill} />
      {status === "scanning" ? (
        <>
          <View style={st.reticle} />
          <View style={st.reticleHint}>
            <Text variant="caption" style={{ color: "#FFFFFF" }}>
              Point camera at product barcode (EAN)
            </Text>
          </View>
        </>
      ) : status === "starting" ? (
        <View style={st.permissionBox}>
          <ActivityIndicator />
          <Text variant="small" color="textMuted">
            Starting camera…
          </Text>
        </View>
      ) : (
        <View style={st.permissionBox}>
          <Icon name="barcode" size={36} color="textMuted" />
          <Text variant="bodyStrong" align="center">
            {status === "error" ? "Camera unavailable" : "Browser barcode scanning limited"}
          </Text>
          <Text variant="small" color="textMuted" align="center">
            {errorText ||
              "Use the Expo mobile app (iOS / Android) for full native camera scanning, or type the EAN barcode below."}
          </Text>
        </View>
      )}
    </View>
  );
}

type BarcodeScannerSheetProps = {
  visible: boolean;
  customFoods?: readonly FoodItem[];
  onClose: () => void;
  onFoodFound: (food: FoodItem) => void;
  onScanNutritionLabel?: (barcode?: string) => void;
};

export function BarcodeScannerSheet(props: BarcodeScannerSheetProps) {
  if (!props.visible) return null;
  return <BarcodeScannerSheetContent {...props} />;
}

function BarcodeScannerSheetContent({
  visible,
  customFoods,
  onClose,
  onFoodFound,
  onScanNutritionLabel,
}: BarcodeScannerSheetProps) {
  const st = useSt();
  const c = useColors();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const canScanLabel = Boolean(onScanNutritionLabel && isNutritionOcrSupported());
  const [lookupState, setLookupState] = useState<
    | { kind: "idle" }
    | { kind: "loading"; code: string }
    | { kind: "found"; code: string; food: FoodItem }
    | { kind: "not-found"; code: string; message: string }
  >({ kind: "idle" });

  const lockedRef = useRef(false);
  const lookupSeqRef = useRef(0);
  const autoRequestedPermRef = useRef(false);

  useEffect(() => {
    return () => {
      lookupSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === "web") return;
    if (permission && !permission.granted && permission.canAskAgain && !autoRequestedPermRef.current) {
      autoRequestedPermRef.current = true;
      void requestPermission();
    }
  }, [permission, requestPermission]);

  const performLookup = async (rawCode: string, options?: { force?: boolean }) => {
    const clean = rawCode.replace(/\D/g, "");
    if (clean.length < 4 || (!options?.force && lockedRef.current)) return;
    lockedRef.current = true;
    const seq = ++lookupSeqRef.current;
    setLookupState({ kind: "loading", code: clean });

    const res = await lookupBarcodePolish(clean, { customFoods });
    if (lookupSeqRef.current !== seq) return;
    if (res.item) {
      setLookupState({ kind: "found", code: clean, food: res.item });
    } else {
      setLookupState({
        kind: "not-found",
        code: clean,
        message:
          res.status === "degraded"
            ? "Could not reach Polish food database right now."
            : `No product found for barcode ${clean}.`,
      });
    }
  };

  const resetScan = () => {
    lookupSeqRef.current += 1;
    lockedRef.current = false;
    setLookupState({ kind: "idle" });
  };

  const handleNativeScanned = (result: BarcodeScanningResult) => {
    if (result.data) {
      void performLookup(result.data);
    }
  };

  const scannerActive = visible && lookupState.kind === "idle";

  return (
    <Sheet
      visible={visible}
      variant="full"
      onClose={onClose}
      title="Scan Barcode"
      subtitle="Polish SQLite DB + Open Food Facts Poland"
      headerRight={
        Platform.OS !== "web" && permission?.granted ? (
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
        {canScanLabel ? (
          <View style={st.modeToggle}>
            <View style={[st.modeBtn, st.modeBtnActive]}>
              <Icon name="barcode" size={16} color="primary" />
              <Text variant="smallStrong" color="primary">
                Barcode
              </Text>
            </View>
            <Tappable
              label="Switch to nutrition label scanner"
              onPress={() => {
                const activeCode =
                  lookupState.kind !== "idle"
                    ? lookupState.code
                    : manualCode.replace(/\D/g, "").length >= 4
                      ? manualCode.replace(/\D/g, "")
                      : undefined;
                onScanNutritionLabel?.(activeCode);
              }}
              style={st.modeBtn}
            >
              <Icon name="camera" size={16} color="textMuted" />
              <Text variant="smallStrong" color="textMuted">
                Label
              </Text>
            </Tappable>
          </View>
        ) : null}

        {Platform.OS === "web" ? (
          <WebCameraScanner open={visible} scanning={scannerActive} onScanned={(code) => void performLookup(code)} />
        ) : !permission ? (
          <View style={st.cameraBox}>
            <ActivityIndicator color={c.primary} />
          </View>
        ) : !permission.granted ? (
          <View style={st.cameraBox}>
            <View style={st.permissionBox}>
              <Icon name="barcode" size={40} color="primary" />
              <Text variant="h3" align="center">
                Camera Access Required
              </Text>
              <Text variant="small" color="textMuted" align="center">
                Allow camera access to scan Polish product EAN barcodes directly into your meal.
              </Text>
              <Button title="Allow Camera" icon="check" onPress={() => void requestPermission()} />
            </View>
          </View>
        ) : (
          <View style={st.cameraBox}>
            <CameraView
              style={st.cameraFill}
              facing="back"
              enableTorch={torch}
              barcodeScannerSettings={{
                barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e", "code128"],
              }}
              onBarcodeScanned={scannerActive ? handleNativeScanned : undefined}
            />
            <View style={st.reticle} />
            <View style={st.reticleHint}>
              <Text variant="caption" style={{ color: "#FFFFFF" }}>
                Align EAN barcode inside frame
              </Text>
            </View>
          </View>
        )}

        {lookupState.kind === "loading" ? (
          <Card style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <ActivityIndicator color={c.primary} />
            <Text variant="bodyStrong" tabular>
              Looking up {lookupState.code}…
            </Text>
          </Card>
        ) : lookupState.kind === "found" ? (
          (() => {
            const food = lookupState.food;
            const serving = resolveServing(food, food.defaultServingId);
            const grams = computeTotalGrams(serving.grams, food.defaultAmount);
            const macros = computeEntryNutrition(food.per100g, grams);
            return (
              <Card tone="brand" style={st.resultCard}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="h3">{food.name}</Text>
                    <Text variant="small" color="textMuted" tabular>
                      {food.brand ? `${food.brand} · ` : ""}
                      EAN {lookupState.code}
                    </Text>
                  </View>
                  <Badge label={`${formatKcal(macros.kcal)} kcal`} tone="success" />
                </View>
                <Text variant="caption" color="textMuted" tabular>
                  {formatAmountLabel(food.defaultAmount, serving.label, grams)} · P {formatGrams(macros.protein)}g · F{" "}
                  {formatGrams(macros.fat)}g · C {formatGrams(macros.carbs)}g
                </Text>
                <View style={{ flexDirection: "row", gap: space.sm }}>
                  <Button
                    title="Add & Scan Next"
                    icon="plus"
                    variant="secondary"
                    style={{ flex: 1 }}
                    onPress={() => {
                      onFoodFound(food);
                      resetScan();
                    }}
                  />
                  <Button
                    title="Add & Done"
                    icon="check"
                    style={{ flex: 1 }}
                    onPress={() => {
                      onFoodFound(food);
                      onClose();
                    }}
                  />
                </View>
              </Card>
            );
          })()
        ) : lookupState.kind === "not-found" ? (
          <Card style={st.resultCard}>
            <Text variant="bodyStrong" color="danger">
              {lookupState.message}
            </Text>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              {canScanLabel ? (
                <Button
                  title="Scan Nutrition Label"
                  icon="camera"
                  size="sm"
                  style={{ flex: 1 }}
                  onPress={() => onScanNutritionLabel?.(lookupState.code)}
                />
              ) : null}
              <Button
                title="Scan Again"
                icon="barcode"
                variant="outline"
                size="sm"
                style={canScanLabel ? undefined : { flex: 1 }}
                onPress={resetScan}
              />
            </View>
          </Card>
        ) : null}

        <View style={st.manualRow}>
          <TextField
            label="Or enter EAN manually"
            value={manualCode}
            onChangeText={setManualCode}
            placeholder="e.g. 5900531004506"
            keyboardType="numeric"
            clearable
            style={{ flex: 1 }}
            onSubmitEditing={() => {
              void performLookup(manualCode, { force: true });
            }}
          />
          <Button
            title="Lookup"
            size="md"
            variant="secondary"
            disabled={manualCode.replace(/\D/g, "").length < 4}
            onPress={() => {
              void performLookup(manualCode, { force: true });
            }}
          />
        </View>
      </View>
    </Sheet>
  );
}
