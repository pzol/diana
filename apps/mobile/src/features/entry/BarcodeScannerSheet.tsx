import { useEffect, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Platform, ScrollView, View } from "react-native";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { formatAmountLabel, formatGrams, formatKcal, type FoodItem } from "@diana/contracts";
import { track } from "@/features/analytics";
import { formatExtendedNutrientsSummary } from "@/features/shared/extendedNutrientsHelpers";
import { resolveFoodItemGlycemic } from "@/features/shared/glycemicHelpers";
import { GlycemicPill } from "@/features/shared/GlycemicPill";
import { evaluateFoodItemHealth } from "@/features/shared/healthHelpers";
import { HealthInsightsSection } from "@/features/shared/HealthInsightsSection";
import { MealHealthPill } from "@/features/shared/MealHealthPill";
import { formatOnlineFoodSources } from "@/features/shared/mealFormHelpers";
import { lookupBarcodePolish } from "@/lib/foodSearch";
import { useFoodLog } from "@/store/foodLogStore";
import {
  Badge,
  Button,
  Card,
  Icon,
  Sheet,
  Tappable,
  Text,
  TextField,
  fixedColors,
  themedStyles,
  useColors,
  radius,
  space,
} from "@/ui";
import { isNutritionOcrSupported } from "../../../modules/diana-ocr";
import {
  buildScannerServingOptions,
  computeScannerPortionSummary,
  createInitialScannerPortion,
  ensureGramServing,
  formatScannerServingChipLabel,
  getScannerPortionPresets,
  isScannerGramServing,
  stepScannerAmount,
  switchScannerServing,
} from "./barcodePortionHelpers";
import { shouldAcceptScannedBarcode, type BarcodeScanGateState } from "./barcodeScanGate";

const useSt = themedStyles((c) => ({
  body: {
    flexGrow: 1,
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
  cameraBoxCompact: {
    flex: 0,
    height: 140,
    minHeight: 140,
    maxHeight: 140,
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
  portionSection: {
    gap: space.xs,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chip: {
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  chipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  amountRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  stepBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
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
  scanning,
  compact,
  onScanned,
}: {
  scanning: boolean;
  compact?: boolean;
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
  }, []);

  return (
    <View style={[st.cameraBox, compact && status === "scanning" ? st.cameraBoxCompact : null]}>
      <View ref={videoContainerRef} style={st.cameraFill} />
      {status === "scanning" ? (
        !compact ? (
          <>
            <View style={st.reticle} />
            <View style={st.reticleHint}>
              <Text variant="caption" style={{ color: fixedColors.onCamera }}>
                Point camera at product barcode (EAN)
              </Text>
            </View>
          </>
        ) : null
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
  onlineFoodDbEnabled?: boolean;
  usOnlineFoodDbEnabled?: boolean;
  fatSecretOnlineFoodDbEnabled?: boolean;
  showGlycemicIndex?: boolean;
  onClose: () => void;
  onFoodFound: (food: FoodItem, servingId?: string, amount?: number) => void;
  onScanNutritionLabel?: (barcode?: string) => void;
  onOpenHealthSettings?: () => void;
};

export function BarcodeScannerSheet(props: BarcodeScannerSheetProps) {
  if (!props.visible) return null;
  return <BarcodeScannerSheetContent {...props} />;
}

function BarcodeScannerSheetContent({
  visible,
  customFoods,
  onlineFoodDbEnabled = true,
  usOnlineFoodDbEnabled = false,
  fatSecretOnlineFoodDbEnabled = false,
  showGlycemicIndex = false,
  onClose,
  onFoodFound,
  onScanNutritionLabel,
  onOpenHealthSettings,
}: BarcodeScannerSheetProps) {
  const st = useSt();
  const c = useColors();
  const { state: foodLogState } = useFoodLog();
  const showAlcohol = foodLogState.showAlcohol;
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const canScanLabel = Boolean(onScanNutritionLabel && isNutritionOcrSupported());
  const [lookupState, setLookupState] = useState<
    | { kind: "idle" }
    | { kind: "loading"; code: string }
    | { kind: "found"; code: string; food: FoodItem; servingId: string; amountText: string }
    | { kind: "not-found"; code: string; message: string }
  >({ kind: "idle" });

  const scanGateRef = useRef<BarcodeScanGateState>({ kind: "idle" });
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
    const clean = shouldAcceptScannedBarcode(rawCode, scanGateRef.current, options);
    if (!clean) return;
    scanGateRef.current = { kind: "loading", code: clean };
    const seq = ++lookupSeqRef.current;
    setLookupState({ kind: "loading", code: clean });

    try {
      const res = await lookupBarcodePolish(clean, {
        customFoods,
        onlineEnabled: onlineFoodDbEnabled,
        usEnabled: usOnlineFoodDbEnabled,
        fatSecretEnabled: fatSecretOnlineFoodDbEnabled,
      });
      if (lookupSeqRef.current !== seq) return;
      if (res.item) {
        track("barcode_scan", { result: "hit" });
        const normalizedFood = ensureGramServing(res.item);
        const initialPortion = createInitialScannerPortion(normalizedFood);
        scanGateRef.current = { kind: "found", code: clean };
        setLookupState({
          kind: "found",
          code: clean,
          food: normalizedFood,
          servingId: initialPortion.servingId,
          amountText: initialPortion.amountText,
        });
      } else {
        track("barcode_scan", { result: res.status === "degraded" ? "error" : "miss" });
        scanGateRef.current = { kind: "not-found", code: clean };
        setLookupState({
          kind: "not-found",
          code: clean,
          message:
            res.status === "degraded"
              ? "Could not reach food database right now."
              : `No product found for barcode ${clean}.`,
        });
      }
    } catch {
      if (lookupSeqRef.current !== seq) return;
      track("barcode_scan", { result: "error" });
      scanGateRef.current = { kind: "not-found", code: clean };
      setLookupState({
        kind: "not-found",
        code: clean,
        message: "Could not reach food database right now.",
      });
    }
  };

  const resetScan = () => {
    lookupSeqRef.current += 1;
    scanGateRef.current = { kind: "idle" };
    setLookupState({ kind: "idle" });
  };

  const handleNativeScanned = (result: BarcodeScanningResult) => {
    if (visible && result.data) {
      void performLookup(result.data);
    }
  };

  const webScannerActive = visible && (lookupState.kind === "idle" || lookupState.kind === "not-found");
  const isCompactCamera = lookupState.kind === "found";
  const onlineSourcesLabel = formatOnlineFoodSources({
    onlineFoodDbEnabled,
    usOnlineFoodDbEnabled,
    fatSecretOnlineFoodDbEnabled,
  });

  return (
    <Sheet
      visible={visible}
      variant="full"
      onClose={onClose}
      title="Scan Barcode"
      subtitle={
        fatSecretOnlineFoodDbEnabled && onlineSourcesLabel
          ? `Polish SQLite DB + ${onlineSourcesLabel}`
          : onlineFoodDbEnabled && usOnlineFoodDbEnabled
            ? "Polish SQLite DB + Open Food Facts PL & US"
            : onlineFoodDbEnabled
              ? "Polish SQLite DB + Open Food Facts Poland"
              : usOnlineFoodDbEnabled
                ? "Polish SQLite DB + Open Food Facts US"
                : "On-Device Polish SQLite DB (Offline)"
      }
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
      <ScrollView contentContainerStyle={st.body} keyboardShouldPersistTaps="handled">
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
          <WebCameraScanner
            scanning={webScannerActive}
            compact={isCompactCamera}
            onScanned={(code) => void performLookup(code)}
          />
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
                Allow camera access to scan product EAN barcodes directly into your meal.
              </Text>
              <Button title="Allow Camera" icon="check" onPress={() => void requestPermission()} />
            </View>
          </View>
        ) : (
          <View style={[st.cameraBox, isCompactCamera ? st.cameraBoxCompact : null]}>
            <CameraView
              style={st.cameraFill}
              facing="back"
              enableTorch={torch}
              barcodeScannerSettings={{
                barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e", "code128"],
              }}
              onBarcodeScanned={handleNativeScanned}
            />
            {!isCompactCamera ? (
              <>
                <View style={st.reticle} />
                <View style={st.reticleHint}>
                  <Text variant="caption" style={{ color: fixedColors.onCamera }}>
                    Align EAN barcode inside frame
                  </Text>
                </View>
              </>
            ) : null}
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
            const { food, servingId, amountText } = lookupState;
            const servingOptions = buildScannerServingOptions(food);
            const summary = computeScannerPortionSummary(food, servingOptions, { servingId, amountText });
            const extendedSummary = summary.isValid
              ? formatExtendedNutrientsSummary(summary.macros, { showAlcohol })
              : null;
            const foodGlycemic =
              showGlycemicIndex && summary.isValid ? resolveFoodItemGlycemic(food, summary.totalGrams) : null;
            const foodHealth = summary.isValid
              ? evaluateFoodItemHealth({
                  food,
                  totalGrams: summary.totalGrams,
                  nutrition: summary.macros,
                  preferences: foodLogState.healthPreferences,
                })
              : null;
            const isGram = isScannerGramServing(summary.serving);
            const presets = getScannerPortionPresets(summary.serving);

            const updatePortion = (nextServingId: string, nextAmountText: string) => {
              setLookupState((prev) =>
                prev.kind === "found" ? { ...prev, servingId: nextServingId, amountText: nextAmountText } : prev,
              );
            };

            return (
              <>
                <Card tone="brand" style={st.resultCard}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text variant="h3">{food.name}</Text>
                      <Text variant="small" color="textMuted" tabular>
                        {food.brand ? `${food.brand} · ` : ""}
                        EAN {lookupState.code}
                      </Text>
                    </View>
                    <Badge
                      label={summary.isValid ? `${formatKcal(summary.macros.kcal)} kcal` : "— kcal"}
                      tone="success"
                    />
                  </View>
                  <Text variant="caption" color="textMuted" tabular>
                    {summary.isValid
                      ? `${formatAmountLabel(summary.amount, summary.serving.label, summary.totalGrams)} · P ${formatGrams(summary.macros.protein)}g · F ${formatGrams(summary.macros.fat)}g · C ${formatGrams(summary.macros.carbs)}g`
                      : `Enter a valid amount (${summary.serving.label})`}
                  </Text>
                  {extendedSummary !== null ? (
                    <Text variant="caption" color="textMuted" tabular>
                      {extendedSummary}
                    </Text>
                  ) : null}
                  {foodGlycemic !== null || foodHealth !== null ? (
                    <View style={st.chipRow}>
                      {foodGlycemic !== null ? (
                        <>
                          <GlycemicPill
                            kind="gi"
                            value={foodGlycemic.gi}
                            band={foodGlycemic.giBand}
                            isEstimated={foodGlycemic.isEstimated}
                            showBandLabel
                            size="sm"
                          />
                          <GlycemicPill
                            kind="gl"
                            value={foodGlycemic.gl}
                            band={foodGlycemic.glBand}
                            isEstimated={foodGlycemic.isEstimated}
                            showBandLabel
                            size="sm"
                          />
                        </>
                      ) : null}
                      {foodHealth !== null ? <MealHealthPill badge={foodHealth.badge} /> : null}
                    </View>
                  ) : null}

                  <View style={st.portionSection}>
                    {servingOptions.length > 1 ? (
                      <View style={st.chipRow}>
                        {servingOptions.map((opt) => {
                          const active = opt.id === summary.serving.id;
                          const chipLabel = formatScannerServingChipLabel(opt);
                          return (
                            <Tappable
                              key={opt.id}
                              label={`Switch unit to ${chipLabel}`}
                              selected={active}
                              onPress={() => {
                                const next = switchScannerServing(
                                  servingOptions,
                                  summary.serving,
                                  summary.amount,
                                  opt.id,
                                );
                                updatePortion(next.servingId, next.amountText);
                              }}
                              style={[st.chip, active ? st.chipActive : null]}
                            >
                              <Text variant="caption" color={active ? "primary" : "textBody"} tabular>
                                {chipLabel}
                              </Text>
                            </Tappable>
                          );
                        })}
                      </View>
                    ) : null}

                    <View style={st.amountRow}>
                      <Tappable
                        label={`Decrease ${summary.serving.label}`}
                        onPress={() =>
                          updatePortion(summary.serving.id, stepScannerAmount(summary.serving, summary.amount, -1))
                        }
                        style={st.stepBtn}
                      >
                        <Icon name="minus" size={18} color="textBody" />
                      </Tappable>
                      <TextField
                        accessibilityLabel={`Amount in ${summary.serving.label}`}
                        value={amountText}
                        onChangeText={(next) => updatePortion(summary.serving.id, next)}
                        placeholder={isGram ? "100" : "1"}
                        keyboardType="decimal-pad"
                        suffix={summary.serving.label}
                        style={{ flex: 1 }}
                      />
                      <Tappable
                        label={`Increase ${summary.serving.label}`}
                        onPress={() =>
                          updatePortion(summary.serving.id, stepScannerAmount(summary.serving, summary.amount, 1))
                        }
                        style={st.stepBtn}
                      >
                        <Icon name="plus" size={18} color="textBody" />
                      </Tappable>
                    </View>

                    <View style={st.chipRow}>
                      {presets.map((val) => {
                        const active = summary.isValid && Math.abs(summary.amount - val) < 0.01;
                        const label = isGram ? `${val} g` : `${val}×`;
                        return (
                          <Tappable
                            key={val}
                            label={`Set portion to ${label}`}
                            selected={active}
                            onPress={() => updatePortion(summary.serving.id, String(val))}
                            style={[st.chip, active ? st.chipActive : null]}
                          >
                            <Text variant="caption" color={active ? "primary" : "textBody"} tabular>
                              {label}
                            </Text>
                          </Tappable>
                        );
                      })}
                    </View>
                  </View>

                  <View style={{ flexDirection: "row", gap: space.sm }}>
                    <Button
                      title="Add & Scan Next"
                      icon="plus"
                      variant="secondary"
                      style={{ flex: 1 }}
                      disabled={!summary.isValid}
                      onPress={() => {
                        onFoodFound(food, summary.serving.id, summary.amount);
                        resetScan();
                      }}
                    />
                    <Button
                      title="Add & Done"
                      icon="check"
                      style={{ flex: 1 }}
                      disabled={!summary.isValid}
                      onPress={() => {
                        onFoodFound(food, summary.serving.id, summary.amount);
                        onClose();
                      }}
                    />
                  </View>
                </Card>

                {foodHealth !== null ? (
                  <HealthInsightsSection
                    summary={foodHealth}
                    {...(onOpenHealthSettings ? { onOpenSettings: onOpenHealthSettings } : {})}
                  />
                ) : null}
              </>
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
      </ScrollView>
    </Sheet>
  );
}
