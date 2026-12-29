import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Image, Platform, ScrollView, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import {
  AI_DEFAULT_INITIAL_FREE_CREDITS,
  AI_PHOTO_MAX_NOTE_LENGTH,
  alcoholGramsToStandardDrinks,
  classifyFoodGlBand,
  classifyGiBand,
  computeAvailableCarbs,
  computeFoodGlycemicLoad,
  formatGrams,
  formatKcal,
  resolveMealItemGi,
  roundMacro,
  toAnalyticsCountBucket,
  type AiPendingCreditRequest,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { AiCreditsRequestCard } from "@/features/shared/AiCreditsRequestCard";
import { DictationButton, DictationStatusLine } from "@/features/shared/DictationButton";
import { GlycemicPill } from "@/features/shared/GlycemicPill";
import { useVoiceDictation } from "@/features/shared/useVoiceDictation";
import { AiFoodClientError, fetchAndCacheAiCredits, recognizeFoodPhoto } from "@/lib/aiFoodClient";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import type { StagedMealItem } from "@/store/foodLogEngine";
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
  themedStyles,
  useColors,
  radius,
  space,
} from "@/ui";
import {
  aiItemsToStagedMealItems,
  buildEditableAiItems,
  computeEditableItemMacros,
  detectAiLocale,
  formatCreditsRemainingCaption,
  parseEditableGrams,
  pickBoundedPictureSize,
  resolveAiSheetView,
  shouldDeleteSourcePhotoUri,
  summarizeSelectedAiItems,
  updateEditableItemGrams,
  updateEditableItemMacro,
  type AiPhotoSource,
  type EditableAiFoodItem,
} from "./aiFoodHelpers";
import { preparePhotoForAiUpload, preparePhotoForStorage, type PreparedStoragePhoto } from "./aiPhotoPrep";

const PRIVACY_DISCLOSURE_STORED =
  "Photos are sent to AI via Diana's server for analysis; when logged, a downscaled copy is saved with your meal and synced (opt out in Privacy settings).";
const PRIVACY_DISCLOSURE_DISCARDED =
  "Photos are sent to AI for analysis and discarded immediately after (photo storage is turned off in Privacy settings).";

const useSt = themedStyles((c) => ({
  body: {
    flex: 1,
    padding: space.lg,
    gap: space.md,
  },
  scrollContent: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xl,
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
    height: "66%",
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
  capturingOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: c.overlay,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  previewBox: {
    height: 240,
    borderRadius: radius.xl,
    overflow: "hidden",
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.borderStrong,
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  previewImage: {
    width: "100%",
    height: "100%",
  },
  previewBadge: {
    position: "absolute",
    top: space.sm,
    left: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: c.overlay,
  },
  centerCard: {
    flex: 1,
    justifyContent: "center",
  },
  centerBox: {
    padding: space.xl,
    alignItems: "center",
    gap: space.md,
  },
  headerRightRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  warningCard: {
    borderColor: c.warning,
    backgroundColor: c.warningBg,
    gap: space.xs,
  },
  itemCard: {
    gap: space.sm,
  },
  itemCardUnselected: {
    opacity: 0.55,
  },
  itemTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  itemEditRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.sm,
  },
  itemMacroEditRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.xs,
  },
  footerStack: {
    gap: space.sm,
  },
  footerRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  creditsCaptionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: space.xs,
  },
}));

type ViewState =
  | { kind: "camera" }
  | { kind: "preview"; imageBase64: string; storagePhoto?: PreparedStoragePhoto }
  | { kind: "analyzing" }
  | {
      kind: "retry";
      message: string;
      isEmpty?: boolean;
      imageBase64?: string;
      storagePhoto?: PreparedStoragePhoto;
    }
  | { kind: "out_of_credits" }
  | {
      kind: "review";
      mealTitle: string;
      warnings: string[];
      items: EditableAiFoodItem[];
      storagePhoto?: PreparedStoragePhoto;
    };

export type AiFoodPhotoSheetProps = {
  visible: boolean;
  ownerId?: string | null;
  sessionToken: string | null;
  creditsRemaining: number | null;
  pendingRequest?: AiPendingCreditRequest | null;
  hasStagedItems?: boolean;
  showGlycemicIndex?: boolean;
  onCreditsChange: (balance: number) => void;
  onClose: () => void;
  onRequestSignIn: () => void;
  onConfirmItems: (
    items: StagedMealItem[],
    mealTitle: string,
    mode: "stage" | "log",
    storagePhoto?: PreparedStoragePhoto,
  ) => void;
};

export function AiFoodPhotoSheet(props: AiFoodPhotoSheetProps) {
  if (!props.visible) return null;
  return <AiFoodPhotoSheetContent {...props} />;
}

function AiFoodPhotoSheetContent({
  visible,
  ownerId = null,
  sessionToken,
  creditsRemaining,
  pendingRequest = null,
  hasStagedItems = false,
  showGlycemicIndex = false,
  onCreditsChange,
  onClose,
  onRequestSignIn,
  onConfirmItems,
}: AiFoodPhotoSheetProps) {
  const st = useSt();
  const c = useColors();
  const { state: foodLogState } = useFoodLog();
  const { showAlcohol, standardDrinkGrams, storeAiFoodPhotos } = foodLogState;
  const privacyDisclosure = storeAiFoodPhotos ? PRIVACY_DISCLOSURE_STORED : PRIVACY_DISCLOSURE_DISCARDED;
  const cameraRef = useRef<ComponentRef<typeof CameraView>>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [pictureSize, setPictureSize] = useState<string | undefined>(undefined);
  const [note, setNote] = useState("");
  const [refreshNonce, setRefreshNonce] = useState(0);
  const creditsFetchKey =
    visible && sessionToken && ownerId && Platform.OS !== "web" ? `${ownerId}:${sessionToken}:${refreshNonce}` : null;
  const [creditsFetchDoneKey, setCreditsFetchDoneKey] = useState<string | null>(null);
  const creditsLoading = Boolean(creditsFetchKey) && creditsFetchDoneKey !== creditsFetchKey;
  const [requestCardOpen, setRequestCardOpen] = useState(false);
  const [viewState, setViewState] = useState<ViewState>(() =>
    creditsRemaining === 0 ? { kind: "out_of_credits" } : { kind: "camera" },
  );

  const autoRequestedPermRef = useRef(false);
  const activeRef = useRef(visible);
  const trackedAuthGateRef = useRef(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    activeRef.current = visible;
    return () => {
      activeRef.current = false;
    };
  }, [visible]);

  useEffect(() => {
    if (!sessionToken && !trackedAuthGateRef.current) {
      trackedAuthGateRef.current = true;
      track("ai_photo_scan", { result: "auth_required" });
    }
  }, [sessionToken]);

  useEffect(() => {
    if (!creditsFetchKey || !sessionToken || !ownerId) {
      return;
    }
    let cancelled = false;
    void fetchAndCacheAiCredits({
      ownerId,
      sessionToken,
      baseUrl: getSyncApiUrl(),
      force: refreshNonce > 0,
    })
      .then(() => {
        if (cancelled) return;
        setCreditsFetchDoneKey(creditsFetchKey);
      })
      .catch(() => {
        if (cancelled) return;
        setCreditsFetchDoneKey(creditsFetchKey);
      });
    return () => {
      cancelled = true;
    };
  }, [creditsFetchKey, sessionToken, ownerId, refreshNonce]);

  useEffect(() => {
    if (Platform.OS === "web" || !sessionToken || creditsRemaining === 0) return;
    if (permission && !permission.granted && permission.canAskAgain && !autoRequestedPermRef.current) {
      autoRequestedPermRef.current = true;
      void requestPermission();
    }
  }, [permission, requestPermission, sessionToken, creditsRemaining]);

  const resolvedView = resolveAiSheetView(viewState.kind, Boolean(sessionToken), creditsRemaining);

  const activePreparedImageBase64: string | null =
    (resolvedView === "preview" || resolvedView === "retry") &&
    (viewState.kind === "preview" || viewState.kind === "retry") &&
    viewState.imageBase64
      ? viewState.imageBase64
      : null;

  const activePreparedStoragePhoto: PreparedStoragePhoto | undefined =
    storeAiFoodPhotos &&
    (resolvedView === "preview" || resolvedView === "retry") &&
    (viewState.kind === "preview" || viewState.kind === "retry")
      ? viewState.storagePhoto
      : undefined;

  const noteDictation = useVoiceDictation({
    mode: "append",
    value: note,
    onChangeText: setNote,
    maxLength: AI_PHOTO_MAX_NOTE_LENGTH,
    disabled: !activePreparedImageBase64 || capturing,
  });

  const handleCameraReady = () => {
    try {
      const getSizes = cameraRef.current?.getAvailablePictureSizesAsync;
      if (typeof getSizes !== "function") return;
      void getSizes
        .call(cameraRef.current)
        .then((sizes) => {
          if (!activeRef.current) return;
          const picked = pickBoundedPictureSize(sizes);
          if (picked) setPictureSize(picked);
        })
        .catch(() => {
          // Non-fatal: fall back to camera default picture size.
        });
    } catch {
      // Non-fatal: fall back to camera default picture size.
    }
  };

  const preparePhotoToPreview = async ({
    uri,
    width,
    height,
    source,
    fallbackImageBase64,
    fallbackStoragePhoto,
  }: {
    uri: string;
    width?: number | null;
    height?: number | null;
    source: AiPhotoSource;
    fallbackImageBase64?: string;
    fallbackStoragePhoto?: PreparedStoragePhoto;
  }) => {
    try {
      let prepared;
      let storagePhoto: PreparedStoragePhoto | null = null;
      try {
        prepared = await preparePhotoForAiUpload({ uri, width, height, maxEdge: 768, compress: 0.7 });
        if (prepared.ok && storeAiFoodPhotos) {
          try {
            storagePhoto = await preparePhotoForStorage({ uri, width, height });
          } catch {
            // Non-fatal: AI recognition still proceeds without a stored copy.
            storagePhoto = null;
          }
        }
      } finally {
        if (shouldDeleteSourcePhotoUri(source, uri, Paths.cache?.uri)) {
          try {
            new File(uri).delete();
          } catch {
            // Non-fatal temp photo cache cleanup error.
          }
        }
      }

      if (!prepared.ok) {
        if (!activeRef.current) return;
        track("ai_photo_scan", { result: "error" });
        setViewState({
          kind: "retry",
          message:
            prepared.reason === "too_large"
              ? "Photo is too large to upload. Try moving slightly back or choosing a smaller photo."
              : "Could not process photo. Please try again.",
          ...(fallbackImageBase64 ? { imageBase64: fallbackImageBase64 } : {}),
          ...(fallbackImageBase64 && fallbackStoragePhoto ? { storagePhoto: fallbackStoragePhoto } : {}),
        });
        return;
      }

      if (!activeRef.current) return;
      setViewState({
        kind: "preview",
        imageBase64: prepared.base64,
        ...(storagePhoto ? { storagePhoto } : {}),
      });
    } catch (err) {
      if (!activeRef.current) return;
      track("ai_photo_scan", { result: "error" });
      setViewState({
        kind: "retry",
        message: err instanceof Error ? err.message : "Could not process photo. Please try again.",
        ...(fallbackImageBase64 ? { imageBase64: fallbackImageBase64 } : {}),
        ...(fallbackImageBase64 && fallbackStoragePhoto ? { storagePhoto: fallbackStoragePhoto } : {}),
      });
    } finally {
      if (activeRef.current) {
        setCapturing(false);
      }
    }
  };

  const submitPreparedPhotoForAi = async (imageBase64: string, storagePhoto?: PreparedStoragePhoto) => {
    noteDictation.abort();
    if (!sessionToken || capturing || submittingRef.current || viewState.kind === "analyzing") return;
    if (creditsRemaining === 0) {
      track("ai_photo_scan", { result: "insufficient_credits" });
      setViewState({ kind: "out_of_credits" });
      return;
    }

    const preservedStoragePhoto = storeAiFoodPhotos ? storagePhoto : undefined;
    submittingRef.current = true;
    setViewState({ kind: "analyzing" });

    try {
      const trimmedNote = note.trim().slice(0, AI_PHOTO_MAX_NOTE_LENGTH);
      const response = await recognizeFoodPhoto({
        sessionToken,
        imageBase64,
        mimeType: "image/jpeg",
        ...(trimmedNote ? { note: trimmedNote } : {}),
        locale: detectAiLocale(),
        baseUrl: getSyncApiUrl(),
      });

      onCreditsChange(response.creditsRemaining);
      if (!activeRef.current) return;

      if (response.items.length === 0) {
        track("ai_photo_scan", { result: "empty", item_count_bucket: "0" });
        setViewState({
          kind: "retry",
          isEmpty: true,
          message: "No recognizable food items were found. Try better lighting or a closer top-down photo.",
          imageBase64,
          ...(preservedStoragePhoto ? { storagePhoto: preservedStoragePhoto } : {}),
        });
        return;
      }

      track("ai_photo_scan", {
        result: "success",
        item_count_bucket: toAnalyticsCountBucket(response.items.length),
      });
      setViewState({
        kind: "review",
        mealTitle: response.mealTitle,
        warnings: response.warnings,
        items: buildEditableAiItems(response.items),
        ...(preservedStoragePhoto ? { storagePhoto: preservedStoragePhoto } : {}),
      });
    } catch (err) {
      if (err instanceof AiFoodClientError && err.code === "INSUFFICIENT_CREDITS") {
        onCreditsChange(err.creditsRemaining ?? 0);
        if (!activeRef.current) return;
        track("ai_photo_scan", { result: "insufficient_credits" });
        setViewState({ kind: "out_of_credits" });
        return;
      }
      if (!activeRef.current) return;
      if (err instanceof AiFoodClientError) {
        if (err.code === "AUTH_REQUIRED") {
          track("ai_photo_scan", { result: "auth_required" });
          setViewState({ kind: "retry", message: err.message });
          return;
        }
        track("ai_photo_scan", { result: "error" });
        setViewState({
          kind: "retry",
          message: err.message,
          ...(err.code !== "PAYLOAD_TOO_LARGE" ? { imageBase64 } : {}),
          ...(err.code !== "PAYLOAD_TOO_LARGE" && preservedStoragePhoto ? { storagePhoto: preservedStoragePhoto } : {}),
        });
        return;
      }
      track("ai_photo_scan", { result: "error" });
      setViewState({
        kind: "retry",
        message: err instanceof Error ? err.message : "Could not analyze food photo. Please try again.",
        imageBase64,
        ...(preservedStoragePhoto ? { storagePhoto: preservedStoragePhoto } : {}),
      });
    } finally {
      submittingRef.current = false;
    }
  };

  const handleCapture = async () => {
    if (!sessionToken || capturing || viewState.kind === "analyzing" || !cameraRef.current) return;
    if (creditsRemaining === 0) {
      track("ai_photo_scan", { result: "insufficient_credits" });
      setViewState({ kind: "out_of_credits" });
      return;
    }

    setCapturing(true);
    let photo: { uri?: string; width?: number; height?: number } | undefined;
    try {
      photo = await cameraRef.current.takePictureAsync({
        quality: 0.75,
        skipProcessing: false,
      });
    } catch (err) {
      if (activeRef.current) {
        setCapturing(false);
        track("ai_photo_scan", { result: "error" });
        setViewState({
          kind: "retry",
          message: err instanceof Error ? err.message : "Could not capture photo. Please try again.",
        });
      }
      return;
    }

    if (!photo?.uri) {
      if (activeRef.current) {
        setCapturing(false);
        track("ai_photo_scan", { result: "error" });
        setViewState({ kind: "retry", message: "Could not capture photo. Please try again." });
      }
      return;
    }

    await preparePhotoToPreview({
      uri: photo.uri,
      width: photo.width,
      height: photo.height,
      source: "camera",
    });
  };

  const handlePickFromGallery = async () => {
    noteDictation.abort();
    if (!sessionToken || capturing || submittingRef.current || viewState.kind === "analyzing") return;
    if (creditsRemaining === 0) {
      track("ai_photo_scan", { result: "insufficient_credits" });
      setViewState({ kind: "out_of_credits" });
      return;
    }

    const fallbackImageBase64 = activePreparedImageBase64 ?? undefined;
    const fallbackStoragePhoto = activePreparedStoragePhoto;
    setCapturing(true);
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.85,
        allowsMultipleSelection: false,
      });
    } catch (err) {
      if (activeRef.current) {
        setCapturing(false);
        track("ai_photo_scan", { result: "error" });
        setViewState({
          kind: "retry",
          message: err instanceof Error ? err.message : "Could not open photo library. Please try again.",
          ...(fallbackImageBase64 ? { imageBase64: fallbackImageBase64 } : {}),
          ...(fallbackImageBase64 && fallbackStoragePhoto ? { storagePhoto: fallbackStoragePhoto } : {}),
        });
      }
      return;
    }

    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset?.uri) {
      if (activeRef.current) {
        setCapturing(false);
      }
      return;
    }

    await preparePhotoToPreview({
      uri: asset.uri,
      width: asset.width,
      height: asset.height,
      source: "gallery",
      ...(fallbackImageBase64 ? { fallbackImageBase64 } : {}),
      ...(fallbackStoragePhoto ? { fallbackStoragePhoto } : {}),
    });
  };

  const reviewSummary = useMemo(
    () => summarizeSelectedAiItems(viewState.kind === "review" ? viewState.items : []),
    [viewState],
  );

  const transformReviewItem = (id: string, updater: (item: EditableAiFoodItem) => EditableAiFoodItem) => {
    setViewState((prev) => {
      if (prev.kind !== "review") return prev;
      return {
        ...prev,
        items: prev.items.map((item) => (item.id === id ? updater(item) : item)),
      };
    });
  };

  const handleRetake = () => {
    noteDictation.abort();
    if (creditsRemaining === 0) {
      track("ai_photo_scan", { result: "insufficient_credits" });
      setViewState({ kind: "out_of_credits" });
      return;
    }
    if (viewState.kind === "review") {
      setNote("");
    }
    setViewState({ kind: "camera" });
  };

  const handleConfirm = (mode: "stage" | "log") => {
    if (viewState.kind !== "review") return;
    const staged = aiItemsToStagedMealItems(viewState.items);
    if (staged.length === 0) return;
    onConfirmItems(staged, viewState.mealTitle, mode, storeAiFoodPhotos ? viewState.storagePhoto : undefined);
  };

  const creditsCaption = formatCreditsRemainingCaption(creditsRemaining, {
    loading: creditsLoading,
  });
  const canRequestCredits = Boolean(ownerId && sessionToken);
  const showInlineCreditRequestAction =
    canRequestCredits && (creditsCaption.showRequestLink || Boolean(pendingRequest));

  const creditsBadgeLabel =
    creditsRemaining !== null ? `${creditsRemaining} ${creditsRemaining === 1 ? "credit" : "credits"}` : null;

  const showTorchButton = Platform.OS !== "web" && resolvedView === "camera" && Boolean(permission?.granted);

  const headerRight =
    creditsBadgeLabel || showTorchButton ? (
      <View style={st.headerRightRow}>
        {creditsBadgeLabel ? (
          <Badge label={creditsBadgeLabel} tone={creditsRemaining === 0 ? "warning" : "primary"} />
        ) : null}
        {showTorchButton ? (
          <Button
            title={torch ? "Flash On" : "Flash"}
            variant={torch ? "secondary" : "ghost"}
            size="sm"
            disabled={capturing}
            onPress={() => setTorch((v) => !v)}
          />
        ) : null}
      </View>
    ) : undefined;

  const reviewFooter =
    Platform.OS !== "web" && resolvedView === "review" && viewState.kind === "review" ? (
      <View style={st.footerStack}>
        {hasStagedItems ? (
          <>
            <View style={st.footerRow}>
              <Button title="Retake" icon="camera" variant="outline" size="sm" onPress={handleRetake} />
              <Button
                title={`Add to Meal Plate (${reviewSummary.selectedCount} · ${formatKcal(reviewSummary.macros.kcal)} kcal)`}
                icon="plus"
                size="sm"
                style={{ flex: 1 }}
                disabled={reviewSummary.selectedCount === 0}
                onPress={() => handleConfirm("stage")}
              />
            </View>
            <Text variant="caption" color="textMuted" align="center">
              Adds to your current Meal Plate
            </Text>
          </>
        ) : (
          <>
            <View style={st.footerRow}>
              <Button title="Retake" icon="camera" variant="outline" size="sm" onPress={handleRetake} />
              <Button
                title="Add to Meal Plate"
                icon="plus"
                variant="secondary"
                size="sm"
                style={{ flex: 1 }}
                disabled={reviewSummary.selectedCount === 0}
                onPress={() => handleConfirm("stage")}
              />
            </View>
            <Button
              title={`Log Now (${reviewSummary.selectedCount} · ${formatKcal(reviewSummary.macros.kcal)} kcal)`}
              icon="check"
              fullWidth
              disabled={reviewSummary.selectedCount === 0}
              onPress={() => handleConfirm("log")}
            />
          </>
        )}
      </View>
    ) : undefined;

  const processingOverlay = capturing ? (
    <View style={st.capturingOverlay}>
      <ActivityIndicator size="large" color={c.onPrimary} />
      <Text variant="smallStrong" color="onPrimary">
        Processing photo...
      </Text>
    </View>
  ) : null;

  return (
    <Sheet
      visible={visible}
      variant="full"
      onClose={onClose}
      title="AI Food Photo"
      subtitle={
        resolvedView === "review"
          ? "Review & adjust portions before logging"
          : activePreparedImageBase64
            ? "Add optional context before asking AI"
            : "Snap your plate, then add optional context"
      }
      headerRight={headerRight}
      footer={reviewFooter}
    >
      {Platform.OS === "web" ? (
        <View style={[st.body, st.centerCard]}>
          <Card style={st.centerBox}>
            <Icon name="camera" size={40} color="textMuted" />
            <Text variant="h3" align="center">
              Camera Capture Unavailable on Web
            </Text>
            <Text variant="small" color="textMuted" align="center">
              AI Food Photo capture uses the native iOS or Android camera. Open Diana on your phone to snap meals.
            </Text>
            <Button title="Close" variant="outline" onPress={onClose} />
          </Card>
        </View>
      ) : resolvedView === "auth_gate" ? (
        <View style={[st.body, st.centerCard]}>
          <Card tone="brand" style={st.centerBox}>
            <Icon name="sparkle" size={42} color="primary" />
            <Badge label={`${AI_DEFAULT_INITIAL_FREE_CREDITS} Free Credits`} tone="primary" />
            <Text variant="h2" align="center">
              Sign In for AI Food Recognition
            </Text>
            <Text variant="body" color="textBody" align="center">
              Every Diana account includes {AI_DEFAULT_INITIAL_FREE_CREDITS} free AI credits to snap plates and estimate
              itemized calories and macros.
            </Text>
            <Button title="Sign In / Account Settings" icon="cloud" fullWidth onPress={onRequestSignIn} />
            <Button title="Not Now" variant="ghost" onPress={onClose} />
          </Card>
        </View>
      ) : resolvedView === "out_of_credits" ? (
        <ScrollView contentContainerStyle={st.scrollContent}>
          <Card style={{ gap: space.md }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Badge label="0 AI credits remaining" tone="warning" />
              <Icon name="sparkle" size={22} color="warning" />
            </View>
            <Text variant="h2">0 AI credits remaining</Text>
            <Text variant="body" color="textBody">
              Each food photo snap uses 1 AI credit. You have used all of your starter credits — manual search, barcode
              scanning, and nutrition label OCR remain unlimited and free.
            </Text>
          </Card>

          {ownerId && sessionToken ? (
            <AiCreditsRequestCard
              ownerId={ownerId}
              sessionToken={sessionToken}
              creditsRemaining={0}
              pendingRequest={pendingRequest}
            />
          ) : null}

          {ownerId && sessionToken ? (
            <Button
              title={creditsLoading ? "Checking balance..." : "Refresh Balance"}
              icon="refresh"
              variant="secondary"
              fullWidth
              disabled={creditsLoading}
              onPress={() => setRefreshNonce((n) => n + 1)}
            />
          ) : null}

          <Button title="Back to Food Search" variant="outline" fullWidth onPress={onClose} />
        </ScrollView>
      ) : resolvedView === "analyzing" ? (
        <View style={[st.body, st.centerCard]}>
          <Card style={st.centerBox}>
            <ActivityIndicator size="large" color={c.primary} />
            <Text variant="h3" align="center">
              Analyzing your plate with AI...
            </Text>
            <Text variant="small" color="textMuted" align="center">
              Estimating foods, portion weights, and macros. {privacyDisclosure}
            </Text>
          </Card>
        </View>
      ) : resolvedView === "review" && viewState.kind === "review" ? (
        <ScrollView contentContainerStyle={st.scrollContent} keyboardShouldPersistTaps="handled">
          <Card tone="brand" style={{ gap: space.sm }}>
            <View
              style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.sm }}
            >
              <Text variant="h2" style={{ flex: 1 }} numberOfLines={2}>
                {viewState.mealTitle}
              </Text>
              <Badge label={`${reviewSummary.selectedCount} selected`} tone="primary" />
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
              <Text variant="display" tabular>
                {formatKcal(reviewSummary.macros.kcal)} kcal
              </Text>
              <Text variant="smallStrong" color="textMuted" tabular>
                {formatGrams(reviewSummary.totalGrams)} g total
              </Text>
            </View>
            <View style={st.macroRow}>
              <Badge label={`Protein ${formatGrams(reviewSummary.macros.protein)}g`} tone="protein" />
              <Badge label={`Fat ${formatGrams(reviewSummary.macros.fat)}g`} tone="fat" />
              <Badge label={`Carbs ${formatGrams(reviewSummary.macros.carbs)}g`} tone="carbs" />
              {(reviewSummary.macros.fiber ?? 0) > 0 ? (
                <Badge label={`Fiber ${formatGrams(reviewSummary.macros.fiber ?? 0)}g`} tone="fiber" />
              ) : null}
              {showAlcohol && (reviewSummary.macros.alcohol ?? 0) > 0 ? (
                <Badge
                  label={`Alcohol ${roundMacro(reviewSummary.macros.alcohol ?? 0)}g · ${alcoholGramsToStandardDrinks(reviewSummary.macros.alcohol ?? 0, standardDrinkGrams)} drinks`}
                  tone="alcohol"
                />
              ) : null}
            </View>
          </Card>

          {viewState.warnings.length > 0 ? (
            <Card style={st.warningCard}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                <Badge label="Review Note" tone="warning" />
              </View>
              {viewState.warnings.map((warning, idx) => (
                <Text key={idx} variant="small" color="warning">
                  {warning}
                </Text>
              ))}
            </Card>
          ) : null}

          {viewState.items.map((item) => {
            const macros = computeEditableItemMacros(item);
            const showWarningBadge = Boolean(item.atwaterWarning) || item.confidence === "low";
            const itemGlycemic = (() => {
              if (!showGlycemicIndex) return null;
              const grams = parseEditableGrams(item.gramsText);
              const availableCarbs = computeAvailableCarbs(macros.carbs, macros.fiber, "custom");
              const resolved = resolveMealItemGi(
                {
                  name: item.name,
                  totalGrams: grams,
                  carbs: macros.carbs,
                  ...(macros.fiber !== undefined ? { fiber: macros.fiber } : {}),
                  ...(item.per100g.sugars !== undefined && grams > 0
                    ? { sugars: (item.per100g.sugars * grams) / 100 }
                    : {}),
                  kcal: macros.kcal,
                  protein: macros.protein,
                  fat: macros.fat,
                  source: "custom",
                  ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
                },
                availableCarbs,
              );
              if (!resolved) return null;
              const gl = computeFoodGlycemicLoad(resolved.gi, availableCarbs);
              return {
                gi: resolved.gi,
                gl,
                giBand: classifyGiBand(resolved.gi),
                glBand: classifyFoodGlBand(gl),
              };
            })();
            return (
              <Card key={item.id} style={[st.itemCard, !item.selected ? st.itemCardUnselected : null]}>
                <View style={st.itemTopRow}>
                  <Tappable
                    label={item.selected ? `Uncheck ${item.name}` : `Check ${item.name}`}
                    onPress={() => transformReviewItem(item.id, (cur) => ({ ...cur, selected: !cur.selected }))}
                  >
                    <Icon
                      name={item.selected ? "checkCircle" : "circleOutline"}
                      size={24}
                      color={item.selected ? "primary" : "textMuted"}
                    />
                  </Tappable>
                  <View style={{ flex: 1 }}>
                    <Text variant="smallStrong" color="primary" tabular>
                      {formatKcal(macros.kcal)} kcal · P {formatGrams(macros.protein)}g · F {formatGrams(macros.fat)}g ·
                      C {formatGrams(macros.carbs)}g
                      {(macros.fiber ?? 0) > 0 ? ` · Fi ${formatGrams(macros.fiber ?? 0)}g` : ""}
                      {showAlcohol && (macros.alcohol ?? 0) > 0 ? ` · Alc ${roundMacro(macros.alcohol ?? 0)}g` : ""}
                    </Text>
                    <Text variant="caption" color="textSubtle" tabular>
                      Per 100g: {formatKcal(item.per100g.kcal)} kcal · P {formatGrams(item.per100g.protein)}g · F{" "}
                      {formatGrams(item.per100g.fat)}g · C {formatGrams(item.per100g.carbs)}g
                      {(item.per100g.fiber ?? 0) > 0 ? ` · Fi ${formatGrams(item.per100g.fiber ?? 0)}g` : ""}
                      {showAlcohol && (item.per100g.alcohol ?? 0) > 0
                        ? ` · Alc ${roundMacro(item.per100g.alcohol ?? 0)}g`
                        : ""}
                    </Text>
                  </View>
                  {showWarningBadge ? (
                    <Badge label={item.atwaterWarning ? "Check macros" : "Low confidence"} tone="warning" />
                  ) : null}
                </View>

                {itemGlycemic ? (
                  <View style={st.macroRow}>
                    <GlycemicPill
                      kind="gi"
                      value={itemGlycemic.gi}
                      band={itemGlycemic.giBand}
                      isEstimated
                      showBandLabel
                      size="sm"
                    />
                    <GlycemicPill
                      kind="gl"
                      value={itemGlycemic.gl}
                      band={itemGlycemic.glBand}
                      isEstimated
                      showBandLabel
                      size="sm"
                    />
                  </View>
                ) : null}

                <View style={st.itemEditRow}>
                  <TextField
                    label="Food item"
                    value={item.name}
                    onChangeText={(next) => transformReviewItem(item.id, (cur) => ({ ...cur, name: next }))}
                    style={{ flex: 2 }}
                  />
                  <TextField
                    label="Weight"
                    value={item.gramsText}
                    onChangeText={(next) => transformReviewItem(item.id, (cur) => updateEditableItemGrams(cur, next))}
                    keyboardType="decimal-pad"
                    suffix="g"
                    style={{ flex: 1 }}
                  />
                </View>

                <View style={st.itemMacroEditRow}>
                  <TextField
                    label="kcal"
                    value={item.kcalText}
                    onChangeText={(next) =>
                      transformReviewItem(item.id, (cur) => updateEditableItemMacro(cur, "kcal", next))
                    }
                    keyboardType="numeric"
                    style={{ flex: 1 }}
                  />
                  <TextField
                    label="Fiber (g)"
                    value={item.fiberText}
                    placeholder="—"
                    onChangeText={(next) =>
                      transformReviewItem(item.id, (cur) => updateEditableItemMacro(cur, "fiber", next))
                    }
                    keyboardType="decimal-pad"
                    style={{ flex: 1 }}
                  />
                  {showAlcohol ? (
                    <TextField
                      label="Alcohol (g)"
                      value={item.alcoholText}
                      placeholder="—"
                      onChangeText={(next) =>
                        transformReviewItem(item.id, (cur) => updateEditableItemMacro(cur, "alcohol", next))
                      }
                      keyboardType="decimal-pad"
                      style={{ flex: 1 }}
                    />
                  ) : null}
                </View>

                <View style={st.itemMacroEditRow}>
                  <TextField
                    label="P (g)"
                    value={item.proteinText}
                    onChangeText={(next) =>
                      transformReviewItem(item.id, (cur) => updateEditableItemMacro(cur, "protein", next))
                    }
                    keyboardType="decimal-pad"
                    style={{ flex: 1 }}
                  />
                  <TextField
                    label="F (g)"
                    value={item.fatText}
                    onChangeText={(next) =>
                      transformReviewItem(item.id, (cur) => updateEditableItemMacro(cur, "fat", next))
                    }
                    keyboardType="decimal-pad"
                    style={{ flex: 1 }}
                  />
                  <TextField
                    label="C (g)"
                    value={item.carbsText}
                    onChangeText={(next) =>
                      transformReviewItem(item.id, (cur) => updateEditableItemMacro(cur, "carbs", next))
                    }
                    keyboardType="decimal-pad"
                    style={{ flex: 1 }}
                  />
                </View>

                {item.notes ? (
                  <Text variant="caption" color="textMuted">
                    Note: {item.notes}
                  </Text>
                ) : null}

                {item.atwaterWarning ? (
                  <Text variant="caption" color="warning">
                    {item.atwaterWarning}
                  </Text>
                ) : null}
              </Card>
            );
          })}
        </ScrollView>
      ) : activePreparedImageBase64 ? (
        <ScrollView contentContainerStyle={st.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={st.previewBox}>
            <Image
              source={{ uri: `data:image/jpeg;base64,${activePreparedImageBase64}` }}
              style={st.previewImage}
              resizeMode="contain"
            />
            {viewState.kind === "preview" ? (
              <View style={st.previewBadge}>
                <Text variant="caption" color="onPrimary">
                  Photo ready
                </Text>
              </View>
            ) : null}
            {processingOverlay}
          </View>

          {viewState.kind === "retry" ? (
            <Card style={{ gap: space.sm }}>
              <Badge label={viewState.isEmpty ? "No Food Detected" : "Try Again"} tone="warning" />
              <Text variant="small" color="textBody">
                {viewState.message}
              </Text>
            </Card>
          ) : null}

          <View style={{ gap: space.xs }}>
            <TextField
              label="Optional context note"
              value={note}
              onChangeText={(next) => {
                noteDictation.handleUserEdit();
                setNote(next.slice(0, AI_PHOTO_MAX_NOTE_LENGTH));
              }}
              placeholder="e.g. cooked in olive oil, no sugar"
              clearable
              returnKeyType="done"
              listening={noteDictation.isListening}
              trailingAccessory={
                noteDictation.supported ? (
                  <DictationButton
                    isListening={noteDictation.isListening}
                    idleLabel="Dictate context note"
                    onPress={noteDictation.toggle}
                    disabled={capturing}
                  />
                ) : undefined
              }
            />
            <DictationStatusLine
              isListening={noteDictation.isListening}
              listeningLabel="Listening… tap stop when done"
              error={noteDictation.error}
            />
          </View>

          <View style={st.footerRow}>
            <Button
              title="Retake"
              icon="camera"
              variant="outline"
              style={{ flex: 1 }}
              disabled={capturing}
              onPress={handleRetake}
            />
            <Button
              title="Gallery"
              icon="image"
              variant="outline"
              style={{ flex: 1 }}
              disabled={capturing || creditsRemaining === 0}
              onPress={() => void handlePickFromGallery()}
            />
          </View>

          <Button
            title="Ask AI (1 credit)"
            icon="sparkle"
            fullWidth
            disabled={capturing || creditsRemaining === 0}
            onPress={() => void submitPreparedPhotoForAi(activePreparedImageBase64, activePreparedStoragePhoto)}
          />

          <View style={st.creditsCaptionRow}>
            <Text variant="caption" color={creditsCaption.tone === "warning" ? "warning" : "textMuted"} tabular>
              {creditsCaption.text}
            </Text>
            {showInlineCreditRequestAction ? (
              <>
                <Text variant="caption" color="textSubtle">
                  ·
                </Text>
                <Tappable
                  label={
                    pendingRequest
                      ? requestCardOpen
                        ? "Hide pending credit request"
                        : "View pending credit request"
                      : requestCardOpen
                        ? "Hide credit request form"
                        : "Request more AI credits"
                  }
                  onPress={() => setRequestCardOpen((open) => !open)}
                >
                  {pendingRequest ? (
                    <Badge label={requestCardOpen ? "Hide pending" : "Request pending"} tone="success" />
                  ) : (
                    <Text variant="caption" color="primary">
                      {requestCardOpen ? "Hide request" : "Request more"}
                    </Text>
                  )}
                </Tappable>
              </>
            ) : null}
          </View>
          {requestCardOpen && ownerId && sessionToken ? (
            <AiCreditsRequestCard
              ownerId={ownerId}
              sessionToken={sessionToken}
              creditsRemaining={creditsRemaining}
              pendingRequest={pendingRequest}
              compact
            />
          ) : null}

          <Text variant="caption" color="textMuted" align="center">
            {privacyDisclosure}
          </Text>
        </ScrollView>
      ) : (
        <View style={st.body}>
          {!permission ? (
            <View style={st.cameraBox}>
              <ActivityIndicator color={c.primary} />
            </View>
          ) : !permission.granted ? (
            <View style={st.cameraBox}>
              <View style={st.centerBox}>
                <Icon name="camera" size={40} color="primary" />
                <Text variant="h3" align="center">
                  Camera Access Required
                </Text>
                <Text variant="small" color="textMuted" align="center">
                  Allow camera access to photograph your plate for AI macro estimation. {privacyDisclosure}
                </Text>
                <Button title="Allow Camera" icon="check" onPress={() => void requestPermission()} />
                <Button
                  title="Pick from Gallery"
                  icon="image"
                  variant="secondary"
                  disabled={capturing || creditsRemaining === 0}
                  onPress={() => void handlePickFromGallery()}
                />
              </View>
              {processingOverlay}
            </View>
          ) : (
            <View style={st.cameraBox}>
              <CameraView
                ref={cameraRef}
                style={st.cameraFill}
                facing="back"
                enableTorch={torch}
                pictureSize={pictureSize}
                onCameraReady={handleCameraReady}
              />
              <View style={st.guideFrame} />
              <View style={st.guideHint}>
                <Text variant="caption" color="onPrimary">
                  Center your plate in good lighting
                </Text>
              </View>
              {processingOverlay}
            </View>
          )}

          {viewState.kind === "retry" ? (
            <Card style={{ gap: space.sm }}>
              <Badge label={viewState.isEmpty ? "No Food Detected" : "Try Again"} tone="warning" />
              <Text variant="small" color="textBody">
                {viewState.message}
              </Text>
              <View style={st.footerRow}>
                <Button
                  title="Gallery"
                  icon="image"
                  variant="outline"
                  disabled={capturing || creditsRemaining === 0}
                  onPress={() => void handlePickFromGallery()}
                />
                <Button
                  title="Retake Photo"
                  icon="camera"
                  style={{ flex: 1 }}
                  disabled={capturing}
                  onPress={handleRetake}
                />
              </View>
            </Card>
          ) : permission?.granted ? (
            <View style={{ gap: space.sm }}>
              <View style={st.footerRow}>
                <Button
                  title="Gallery"
                  icon="image"
                  variant="outline"
                  disabled={capturing || creditsRemaining === 0}
                  onPress={() => void handlePickFromGallery()}
                />
                <Button
                  title={capturing ? "Processing..." : "Snap Photo"}
                  icon="camera"
                  style={{ flex: 1 }}
                  disabled={capturing || creditsRemaining === 0}
                  onPress={() => void handleCapture()}
                />
              </View>
              <Text variant="caption" color="textMuted" align="center">
                Review the photo and add optional context before asking AI.
              </Text>
            </View>
          ) : null}
        </View>
      )}
    </Sheet>
  );
}
