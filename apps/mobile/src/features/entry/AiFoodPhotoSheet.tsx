import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Image, Keyboard, Platform, ScrollView, View } from "react-native";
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
import { AuthSignInButtons } from "@/features/shared/AuthSignInButtons";
import { confirmDestructiveAction } from "@/features/shared/confirmDestructiveAction";
import { DictationButton, DictationStatusLine } from "@/features/shared/DictationButton";
import { FoodPhotoLightbox } from "@/features/shared/FoodPhotoLightbox";
import { GlycemicPill } from "@/features/shared/GlycemicPill";
import { useTimedUndo } from "@/features/shared/useTimedUndo";
import { useVoiceDictation } from "@/features/shared/useVoiceDictation";
import { SwipeToDeleteRow } from "@/features/timeline/SwipeToDeleteRow";
import { AiFoodClientError, fetchAndCacheAiCredits, recognizeFoodPhoto } from "@/lib/aiFoodClient";
import { useNetworkState } from "@/lib/networkState";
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
  AI_PORTION_SCALE_PRESETS,
  HIDDEN_CALORIE_PRESETS,
  MAX_AI_BATCH_PHOTOS,
  aiItemsToStagedMealItems,
  appendBatchPhotos,
  applyGroupPortionScale,
  applyScaleToNewItems,
  applyWholeMealPortionScale,
  buildHiddenCalorieEditableItem,
  buildReviewGalleryPhotos,
  buildSelectedBatchMealTitle,
  buildUniformGroupScales,
  collectSelectedBatchStoragePhotos,
  computeEditableItemMacros,
  computeInitialExpandedAiItemIds,
  countInvalidSelectedAiItems,
  deriveUniformGroupScale,
  detectAiLocale,
  formatCreditsRemainingCaption,
  formatHiddenCalorieChipLabel,
  formatPortionScaleLabel,
  formatWholeMealScaleHelper,
  getEditableAiItemValidationError,
  getReviewAppendPhotoStatus,
  groupEditableItemsByPhoto,
  hasEnoughCreditsForBatch,
  isCustomPortionScale,
  isEditableAiItemExpanded,
  isSamePortionScale,
  mergeBatchRecognitionResults,
  parseCustomPortionScale,
  parseEditableGrams,
  pickBoundedPictureSize,
  pickDefaultBatchPhotoIdForManualItem,
  pickPrimaryReviewPhoto,
  reconcileExpandedAiItemIdsOnSelectToggle,
  remainingBatchPhotoSlots,
  removeBatchPhoto,
  removeEditableAiItemAt,
  removeReviewPhoto,
  resolveAiSheetView,
  restoreEditableAiItem,
  restoreReviewPhoto,
  shouldDeleteSourcePhotoUri,
  summarizePhotoGroup,
  summarizeSelectedAiItems,
  toggleEditableAiItemSelected,
  updateBatchPhotoNote,
  updateEditableItemGramsWithBaseline,
  updateEditableItemMacro,
  type AiBatchFailedPhoto,
  type AiBatchFailureReason,
  type AiBatchPhoto,
  type AiBatchPhotoRecognitionResult,
  type AiPhotoReviewMeta,
  type AiPhotoSource,
  type EditableAiFoodItem,
  type HiddenCaloriePresetKey,
  type RemovedEditableAiItem,
  type RemovedReviewPhoto,
} from "./aiFoodHelpers";
import { preparePhotoForAiUpload, preparePhotoForStorage, type PreparedStoragePhoto } from "./aiPhotoPrep";
import { toJpegDataUri } from "./aiPhotoPrepCore";

const PRIVACY_DISCLOSURE_STORED =
  "Photos are sent to AI via Diana's server for analysis; when logged, a downscaled copy is saved with your meal and synced (opt out in Privacy settings).";
const PRIVACY_DISCLOSURE_DISCARDED =
  "Photos are sent to AI for analysis and discarded immediately after (photo storage is turned off in Privacy settings).";

function markRemainingPhotosFailed(
  failedPhotos: AiBatchFailedPhoto[],
  targets: readonly { photo: AiBatchPhoto; index: number }[],
  startIndex: number,
  reason: AiBatchFailureReason,
  currentMessage: string,
  skippedMessage = currentMessage,
): void {
  for (let j = startIndex; j < targets.length; j += 1) {
    const entry = targets[j]!;
    failedPhotos.push({
      photo: entry.photo,
      index: entry.index,
      reason,
      message: j === startIndex ? currentMessage : skippedMessage,
    });
  }
}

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
  reviewScrollContent: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.sm,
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
  previewCard: {
    gap: space.sm,
  },
  previewCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  previewBoxSingle: {
    height: 210,
    borderRadius: radius.lg,
    overflow: "hidden",
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  previewBoxMulti: {
    height: 180,
    borderRadius: radius.lg,
    overflow: "hidden",
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  previewImage: {
    width: "100%",
    height: "100%",
  },
  cameraCountBadge: {
    position: "absolute",
    top: space.sm,
    right: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: c.overlay,
  },
  cameraTray: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.xs,
  },
  cameraTrayScroll: {
    flex: 1,
  },
  cameraTrayRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingVertical: 4,
    paddingRight: space.xs,
  },
  cameraThumbWrap: {
    position: "relative",
    width: 44,
    height: 44,
  },
  cameraThumb: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
  },
  thumbRemoveBtn: {
    position: "absolute",
    top: -4,
    right: -4,
    width: 20,
    height: 20,
    borderRadius: radius.pill,
    backgroundColor: c.overlay,
    alignItems: "center",
    justifyContent: "center",
  },
  photoGroupHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingTop: space.xs,
  },
  photoGroupThumb: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
  },
  photoGroupScalePill: {
    paddingHorizontal: space.xs + 2,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
  },
  photoGroupMoreBtn: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  photoGroupMoreBtnOpen: {
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  groupScaleTray: {
    padding: space.sm,
    gap: space.xs,
    borderColor: c.primaryTint,
    backgroundColor: c.surfaceElevated,
  },
  groupScaleTrayDivider: {
    height: 1,
    backgroundColor: c.border,
    marginTop: space.xs,
  },
  groupScaleTrayRemoveBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingVertical: space.xs,
  },
  customScaleRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.xs,
    paddingTop: space.xs,
  },
  undoBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.xs + 2,
    borderRadius: radius.md,
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.borderStrong,
  },
  undoBtn: {
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
  },
  reviewSummaryThumbWrap: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
    position: "relative",
  },
  reviewSummaryThumbImage: {
    width: "100%",
    height: "100%",
  },
  reviewSummaryThumbAiBadge: {
    position: "absolute",
    right: 2,
    bottom: 2,
    backgroundColor: c.primary,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  reviewSummaryThumbAiText: {
    fontSize: 9,
    lineHeight: 11,
    fontWeight: "800",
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
  reviewSummaryCard: {
    padding: space.md,
    gap: space.xs,
  },
  reviewSummaryHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  itemCard: {
    paddingVertical: space.xs + 2,
    paddingHorizontal: space.md,
    gap: space.xs,
  },
  itemCardUnselected: {
    opacity: 0.55,
  },
  itemCardWarning: {
    borderColor: c.warning,
  },
  itemSummaryCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  itemTitleRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: space.xs,
  },
  itemBadgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
    marginTop: 2,
  },
  itemEditToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: space.sm,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
  },
  itemEditToggleExpanded: {
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  itemDrawer: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: space.sm,
    gap: space.sm,
  },
  compactCard: {
    padding: space.md,
    gap: space.xs,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  sectionHeaderLabel: {
    letterSpacing: 0.4,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  scaleChip: {
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  scaleChipActive: {
    backgroundColor: c.primary,
    borderColor: c.primary,
  },
  hiddenCalorieChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
  },
  hiddenCalorieSearchChip: {
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  chipDisabled: {
    opacity: 0.45,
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
  authErrorBox: {
    width: "100%",
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.dangerBg,
    borderWidth: 1,
    borderColor: c.danger,
  },
}));

type ViewState =
  | { kind: "camera" }
  | { kind: "preview" }
  | { kind: "analyzing"; current: number; total: number }
  | { kind: "retry"; message: string; isEmpty?: boolean }
  | { kind: "out_of_credits" }
  | {
      kind: "review";
      mealTitle: string;
      warnings: string[];
      items: EditableAiFoodItem[];
      photoMetaById: Record<string, AiPhotoReviewMeta>;
      failedPhotos: AiBatchFailedPhoto[];
      batchPhotos: AiBatchPhoto[];
    };

type ReviewSnapshot = Extract<ViewState, { kind: "review" }>;

type ReviewUndoTarget =
  { kind: "item"; removed: RemovedEditableAiItem } | { kind: "photo"; removed: RemovedReviewPhoto };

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
  onConfirmItems: (
    items: StagedMealItem[],
    mealTitle: string,
    mode: "stage" | "log",
    storagePhotosById?: Readonly<Record<string, PreparedStoragePhoto>>,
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
  onConfirmItems,
}: AiFoodPhotoSheetProps) {
  const st = useSt();
  const c = useColors();
  const { isOnline } = useNetworkState();
  const { state: foodLogState } = useFoodLog();
  const { showAlcohol, standardDrinkGrams, storeAiFoodPhotos } = foodLogState;
  const privacyDisclosure = storeAiFoodPhotos ? PRIVACY_DISCLOSURE_STORED : PRIVACY_DISCLOSURE_DISCARDED;
  const cameraRef = useRef<ComponentRef<typeof CameraView>>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [pictureSize, setPictureSize] = useState<string | undefined>(undefined);
  const [batchPhotos, setBatchPhotos] = useState<AiBatchPhoto[]>([]);
  const [dictationPhotoId, setDictationPhotoId] = useState<string | null>(null);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const creditsFetchKey =
    visible && sessionToken && ownerId && Platform.OS !== "web" ? `${ownerId}:${sessionToken}:${refreshNonce}` : null;
  const [creditsFetchDoneKey, setCreditsFetchDoneKey] = useState<string | null>(null);
  const creditsLoading = Boolean(creditsFetchKey) && creditsFetchDoneKey !== creditsFetchKey;
  const [requestCardOpen, setRequestCardOpen] = useState(false);
  const [sessionExpiredInSheet, setSessionExpiredInSheet] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [previewSignInOpen, setPreviewSignInOpen] = useState(false);
  const [groupScales, setGroupScales] = useState<Record<string, number | null>>({});
  const [appliedGroupScales, setAppliedGroupScales] = useState<Record<string, number>>({});
  const [openScaleMenuPhotoId, setOpenScaleMenuPhotoId] = useState<string | null>(null);
  const [customScaleTarget, setCustomScaleTarget] = useState<string | null>(null);
  const [customScaleText, setCustomScaleText] = useState("");
  const [expandedItemIds, setExpandedItemIds] = useState<Record<string, boolean>>({});
  const [reviewLightboxIndex, setReviewLightboxIndex] = useState<number | null>(null);
  const [appendReviewSnapshot, setAppendReviewSnapshot] = useState<ReviewSnapshot | null>(null);
  const { undoItem, scheduleUndo, clearUndo } = useTimedUndo<ReviewUndoTarget>();
  const [viewState, setViewState] = useState<ViewState>(() =>
    creditsRemaining === 0 ? { kind: "out_of_credits" } : { kind: "camera" },
  );

  const autoRequestedPermRef = useRef(false);
  const activeRef = useRef(visible);
  const trackedAuthGateRef = useRef(false);
  const submittingRef = useRef(false);
  const batchSeqRef = useRef(0);
  const batchPhotosRef = useRef<AiBatchPhoto[]>(batchPhotos);
  const groupScalesRef = useRef<Record<string, number | null>>(groupScales);
  const appendReviewSnapshotRef = useRef<ReviewSnapshot | null>(appendReviewSnapshot);
  const dictationPhotoIdRef = useRef<string | null>(null);
  const pendingDictationStartRef = useRef<string | null>(null);

  useEffect(() => {
    batchPhotosRef.current = batchPhotos;
  }, [batchPhotos]);

  useEffect(() => {
    groupScalesRef.current = groupScales;
  }, [groupScales]);

  useEffect(() => {
    appendReviewSnapshotRef.current = appendReviewSnapshot;
  }, [appendReviewSnapshot]);

  const nextBatchPhotoId = () => {
    batchSeqRef.current += 1;
    return `batch-${Date.now()}-${batchSeqRef.current}`;
  };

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

  const showPreviewView = (resolvedView === "preview" || resolvedView === "retry") && batchPhotos.length > 0;
  const dictationPhoto = dictationPhotoId ? (batchPhotos.find((photo) => photo.id === dictationPhotoId) ?? null) : null;

  const noteDictation = useVoiceDictation({
    mode: "append",
    value: dictationPhoto?.note ?? "",
    onChangeText: (nextNote) => {
      const targetId = dictationPhotoIdRef.current;
      if (!targetId) return;
      setBatchPhotos((prev) => updateBatchPhotoNote(prev, targetId, nextNote, AI_PHOTO_MAX_NOTE_LENGTH));
    },
    maxLength: AI_PHOTO_MAX_NOTE_LENGTH,
    disabled: !showPreviewView || capturing,
  });

  const { toggle: toggleNoteDictation } = noteDictation;

  useEffect(() => {
    if (!pendingDictationStartRef.current) return;
    if (pendingDictationStartRef.current !== dictationPhotoId) return;
    pendingDictationStartRef.current = null;
    toggleNoteDictation();
  }, [dictationPhotoId, toggleNoteDictation]);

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

  const prepareSingleBatchPhoto = async ({
    uri,
    width,
    height,
    source,
  }: {
    uri: string;
    width?: number | null;
    height?: number | null;
    source: AiPhotoSource;
  }): Promise<{ ok: true; photo: AiBatchPhoto } | { ok: false; message: string }> => {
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
        return {
          ok: false,
          message:
            prepared.reason === "too_large"
              ? "Photo is too large to upload. Try moving slightly back or choosing a smaller photo."
              : "Could not process photo. Please try again.",
        };
      }

      return {
        ok: true,
        photo: {
          id: nextBatchPhotoId(),
          imageBase64: prepared.base64,
          note: "",
          ...(storagePhoto ? { storagePhoto } : {}),
        },
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Could not process photo. Please try again.",
      };
    }
  };

  const stopDictation = () => {
    pendingDictationStartRef.current = null;
    noteDictation.abort();
  };

  const reportBatchCaptureError = (message: string) => {
    track("ai_photo_scan", { result: "error" });
    if (batchPhotosRef.current.length > 0) {
      setBatchNotice(message);
    } else {
      setViewState({ kind: "retry", message });
    }
  };

  const handleTogglePhotoDictation = (photoId: string) => {
    if (dictationPhotoId === photoId) {
      pendingDictationStartRef.current = null;
      noteDictation.toggle();
      return;
    }
    noteDictation.abort();
    noteDictation.clearError();
    dictationPhotoIdRef.current = photoId;
    pendingDictationStartRef.current = photoId;
    setDictationPhotoId(photoId);
  };

  const handleRemoveBatchPhoto = (photoId: string) => {
    if (dictationPhotoIdRef.current === photoId) {
      stopDictation();
      dictationPhotoIdRef.current = null;
      setDictationPhotoId(null);
    }
    noteDictation.clearError();
    setBatchNotice(null);
    const result = removeBatchPhoto(batchPhotosRef.current, photoId, 0);
    setBatchPhotos(result.photos);
    if (result.photos.length === 0 && (viewState.kind === "preview" || viewState.kind === "retry")) {
      setViewState({ kind: "camera" });
    }
  };

  const runBatchAnalysis = async (
    photosToAnalyze: readonly { photo: AiBatchPhoto; index: number }[],
    existingReview?: {
      items: EditableAiFoodItem[];
      warnings: string[];
      photoMetaById: Record<string, AiPhotoReviewMeta>;
      priorFailedPhotos?: AiBatchFailedPhoto[];
      batchPhotos: AiBatchPhoto[];
    },
  ) => {
    stopDictation();
    if (!sessionToken || capturing || submittingRef.current || viewState.kind === "analyzing") return;
    if (photosToAnalyze.length === 0) return;
    if (creditsRemaining === 0) {
      track("ai_photo_scan", { result: "insufficient_credits" });
      if (!existingReview) {
        setViewState({ kind: "out_of_credits" });
      }
      return;
    }
    if (!hasEnoughCreditsForBatch(creditsRemaining, photosToAnalyze.length)) return;

    submittingRef.current = true;
    setBatchNotice(null);
    setReviewLightboxIndex(null);
    clearUndo();

    const allBatchPhotos = existingReview ? existingReview.batchPhotos : batchPhotosRef.current;
    const total = photosToAnalyze.length;
    const newlyRecognized: AiBatchPhotoRecognitionResult[] = [];
    const failedPhotos: AiBatchFailedPhoto[] = [];
    let hitOutOfCredits = false;
    let authErrorMessage: string | null = null;

    try {
      for (let i = 0; i < photosToAnalyze.length; i += 1) {
        const target = photosToAnalyze[i]!;
        if (!activeRef.current) return;
        setViewState({ kind: "analyzing", current: i + 1, total });

        try {
          const trimmedNote = target.photo.note.trim().slice(0, AI_PHOTO_MAX_NOTE_LENGTH);
          const response = await recognizeFoodPhoto({
            sessionToken,
            imageBase64: target.photo.imageBase64,
            mimeType: "image/jpeg",
            ...(trimmedNote ? { note: trimmedNote } : {}),
            locale: detectAiLocale(),
            baseUrl: getSyncApiUrl(),
          });

          onCreditsChange(response.creditsRemaining);
          if (!activeRef.current) return;

          if (response.items.length === 0) {
            failedPhotos.push({
              photo: target.photo,
              index: target.index,
              reason: "empty",
              message: "No recognizable food items were found.",
            });
            continue;
          }

          newlyRecognized.push({
            batchPhotoId: target.photo.id,
            photoNumber: target.index + 1,
            mealTitle: response.mealTitle,
            imageBase64: target.photo.imageBase64,
            items: response.items,
            warnings: response.warnings,
          });
        } catch (err) {
          if (err instanceof AiFoodClientError && err.code === "INSUFFICIENT_CREDITS") {
            onCreditsChange(err.creditsRemaining ?? 0);
            hitOutOfCredits = true;
            markRemainingPhotosFailed(
              failedPhotos,
              photosToAnalyze,
              i,
              "insufficient_credits",
              "Not enough AI credits remaining.",
              "Skipped — not enough AI credits remaining.",
            );
            break;
          }
          if (err instanceof AiFoodClientError && err.code === "RATE_LIMITED") {
            markRemainingPhotosFailed(
              failedPhotos,
              photosToAnalyze,
              i,
              "rate_limited",
              err.message,
              "Skipped — rate limit reached. Please wait a moment and retry.",
            );
            break;
          }
          if (err instanceof AiFoodClientError && err.code === "AUTH_REQUIRED") {
            authErrorMessage = err.message;
            markRemainingPhotosFailed(failedPhotos, photosToAnalyze, i, "auth", err.message);
            break;
          }
          const message = err instanceof Error ? err.message : "Could not analyze food photo. Please try again.";
          failedPhotos.push({
            photo: target.photo,
            index: target.index,
            reason: "error",
            message,
          });
        }
      }

      if (!activeRef.current) return;

      const combinedFailedPhotos = [...(existingReview?.priorFailedPhotos ?? []), ...failedPhotos];
      const merged = mergeBatchRecognitionResults({
        batchPhotos: allBatchPhotos,
        newlyRecognized,
        failedPhotos: combinedFailedPhotos,
        ...(existingReview ? { existing: existingReview } : {}),
      });

      const allEmpty = failedPhotos.length > 0 && failedPhotos.every((f) => f.reason === "empty");

      if (merged.items.length > 0) {
        if (merged.newItemCount > 0) {
          track("ai_photo_scan", {
            result: "success",
            item_count_bucket: toAnalyticsCountBucket(merged.newItemCount),
          });
        } else if (hitOutOfCredits) {
          track("ai_photo_scan", { result: "insufficient_credits" });
        } else if (authErrorMessage) {
          track("ai_photo_scan", { result: "auth_required" });
        } else if (allEmpty) {
          track("ai_photo_scan", { result: "empty", item_count_bucket: "0" });
        } else {
          track("ai_photo_scan", { result: "error" });
        }
        if (authErrorMessage) {
          setSessionExpiredInSheet(true);
          setSignInError(null);
          setPreviewSignInOpen(false);
        }
        let newPhotoScale = 1;
        if (existingReview) {
          const existingPhotoIds = groupEditableItemsByPhoto(existingReview.items, existingReview.photoMetaById).map(
            (g) => g.batchPhotoId,
          );
          newPhotoScale = deriveUniformGroupScale(existingPhotoIds, groupScalesRef.current) ?? 1;
        }
        const finalItems = existingReview
          ? applyScaleToNewItems(merged.items, merged.newItemCount, newPhotoScale)
          : merged.items;
        if (!existingReview) {
          setGroupScales({});
          setAppliedGroupScales({});
          setOpenScaleMenuPhotoId(null);
          setCustomScaleTarget(null);
          setCustomScaleText("");
          setExpandedItemIds(computeInitialExpandedAiItemIds(finalItems));
        } else {
          if (newlyRecognized.length > 0) {
            setGroupScales((prev) => {
              const next = { ...prev };
              for (const rec of newlyRecognized) {
                next[rec.batchPhotoId] = newPhotoScale;
              }
              return next;
            });
            setAppliedGroupScales((prev) => {
              const next = { ...prev };
              for (const rec of newlyRecognized) {
                next[rec.batchPhotoId] = newPhotoScale;
              }
              return next;
            });
          }
          if (merged.newItemCount > 0) {
            const newlyAddedItems = finalItems.slice(Math.max(0, finalItems.length - merged.newItemCount));
            const newlyExpanded = computeInitialExpandedAiItemIds(newlyAddedItems);
            if (Object.keys(newlyExpanded).length > 0) {
              setExpandedItemIds((prev) => ({ ...prev, ...newlyExpanded }));
            }
          }
        }
        setAppendReviewSnapshot(null);
        setBatchPhotos(merged.batchPhotos);
        setViewState({
          kind: "review",
          mealTitle: merged.mealTitle,
          warnings: merged.warnings,
          items: finalItems,
          photoMetaById: merged.photoMetaById,
          failedPhotos: merged.failedPhotos,
          batchPhotos: merged.batchPhotos,
        });
        return;
      }

      if (hitOutOfCredits) {
        track("ai_photo_scan", { result: "insufficient_credits" });
        setViewState({ kind: "out_of_credits" });
        return;
      }
      if (authErrorMessage) {
        track("ai_photo_scan", { result: "auth_required" });
        setSessionExpiredInSheet(true);
        setSignInError(null);
        setPreviewSignInOpen(false);
        setViewState({ kind: "preview" });
        return;
      }

      if (allEmpty) {
        track("ai_photo_scan", { result: "empty", item_count_bucket: "0" });
        setViewState({
          kind: "retry",
          isEmpty: true,
          message: "No recognizable food items were found. Try better lighting, adding a note, or retaking the photo.",
        });
        return;
      }

      track("ai_photo_scan", { result: "error" });
      setViewState({
        kind: "retry",
        message: failedPhotos[0]?.message ?? "Could not analyze food photo. Please try again.",
      });
    } finally {
      submittingRef.current = false;
    }
  };

  const handleCapture = async () => {
    if (!sessionToken || capturing || submittingRef.current || viewState.kind === "analyzing" || !cameraRef.current) {
      return;
    }
    if (creditsRemaining === 0) {
      track("ai_photo_scan", { result: "insufficient_credits" });
      setViewState({ kind: "out_of_credits" });
      return;
    }
    const existingCount = appendReviewSnapshotRef.current?.batchPhotos.length ?? 0;
    if (remainingBatchPhotoSlots(existingCount + batchPhotosRef.current.length) <= 0) return;

    setCapturing(true);
    setBatchNotice(null);
    try {
      let photo: { uri?: string; width?: number; height?: number } | undefined;
      try {
        photo = await cameraRef.current.takePictureAsync({
          quality: 0.75,
          skipProcessing: false,
        });
      } catch (err) {
        if (activeRef.current) {
          reportBatchCaptureError(err instanceof Error ? err.message : "Could not capture photo. Please try again.");
        }
        return;
      }

      if (!photo?.uri) {
        if (activeRef.current) {
          reportBatchCaptureError("Could not capture photo. Please try again.");
        }
        return;
      }

      const prep = await prepareSingleBatchPhoto({
        uri: photo.uri,
        width: photo.width,
        height: photo.height,
        source: "camera",
      });
      if (!activeRef.current) return;

      if (!prep.ok) {
        reportBatchCaptureError(prep.message);
        return;
      }

      const maxForNewBatch = remainingBatchPhotoSlots(appendReviewSnapshotRef.current?.batchPhotos.length ?? 0);
      setBatchPhotos((prev) => appendBatchPhotos(prev, [prep.photo], maxForNewBatch));
      if (viewState.kind !== "camera") {
        setViewState({ kind: "camera" });
      }
    } finally {
      if (activeRef.current) {
        setCapturing(false);
      }
    }
  };

  const handlePickFromGallery = async () => {
    stopDictation();
    if (!sessionToken || capturing || submittingRef.current || viewState.kind === "analyzing") return;
    if (creditsRemaining === 0) {
      track("ai_photo_scan", { result: "insufficient_credits" });
      setViewState({ kind: "out_of_credits" });
      return;
    }

    const existingCount = appendReviewSnapshotRef.current?.batchPhotos.length ?? 0;
    const slots = remainingBatchPhotoSlots(existingCount + batchPhotosRef.current.length);
    if (slots <= 0) return;

    setCapturing(true);
    setBatchNotice(null);
    try {
      let result: ImagePicker.ImagePickerResult;
      try {
        result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          quality: 0.85,
          allowsMultipleSelection: true,
          selectionLimit: slots,
        });
      } catch (err) {
        if (activeRef.current) {
          reportBatchCaptureError(
            err instanceof Error ? err.message : "Could not open photo library. Please try again.",
          );
        }
        return;
      }

      const assets = result.canceled ? [] : result.assets;
      if (assets.length === 0) return;

      const assetsToPrepare = assets.slice(0, slots);
      const extraAssets = assets.slice(slots);
      const preparedPhotos: AiBatchPhoto[] = [];
      let skippedCount = 0;

      for (const asset of assetsToPrepare) {
        if (!asset.uri) {
          skippedCount += 1;
          continue;
        }
        const prep = await prepareSingleBatchPhoto({
          uri: asset.uri,
          width: asset.width,
          height: asset.height,
          source: "gallery",
        });
        if (prep.ok) {
          preparedPhotos.push(prep.photo);
        } else {
          skippedCount += 1;
        }
      }

      for (const extra of extraAssets) {
        if (extra.uri && shouldDeleteSourcePhotoUri("gallery", extra.uri, Paths.cache?.uri)) {
          try {
            new File(extra.uri).delete();
          } catch {
            // Non-fatal temp photo cache cleanup error.
          }
        }
      }

      if (!activeRef.current) return;

      const skippedNotice =
        skippedCount > 0
          ? `${skippedCount} ${skippedCount === 1 ? "photo" : "photos"} skipped (too large or unreadable)`
          : null;

      if (preparedPhotos.length === 0) {
        reportBatchCaptureError(skippedNotice ?? "Could not process selected photo. Please try again.");
        return;
      }

      const maxForNewBatch = remainingBatchPhotoSlots(appendReviewSnapshotRef.current?.batchPhotos.length ?? 0);
      setBatchPhotos((prev) => appendBatchPhotos(prev, preparedPhotos, maxForNewBatch));
      if (skippedNotice) {
        setBatchNotice(skippedNotice);
      }
      setViewState({ kind: "preview" });
    } finally {
      if (activeRef.current) {
        setCapturing(false);
      }
    }
  };

  const reviewSummary = useMemo(
    () => summarizeSelectedAiItems(viewState.kind === "review" ? viewState.items : []),
    [viewState],
  );

  const invalidSelectedCount = useMemo(
    () => countInvalidSelectedAiItems(viewState.kind === "review" ? viewState.items : []),
    [viewState],
  );

  const checkedItemCount = useMemo(
    () => (viewState.kind === "review" ? viewState.items.filter((item) => item.selected).length : 0),
    [viewState],
  );
  const scalerDisabled = checkedItemCount === 0;

  const canSubmitReview = reviewSummary.selectedCount > 0 && invalidSelectedCount === 0;

  const primaryReviewPhoto = useMemo(
    () => (viewState.kind === "review" ? pickPrimaryReviewPhoto(viewState.batchPhotos, viewState.photoMetaById) : null),
    [viewState],
  );

  const reviewPhotoGroups = useMemo(
    () => (viewState.kind === "review" ? groupEditableItemsByPhoto(viewState.items, viewState.photoMetaById) : []),
    [viewState],
  );

  const reviewGalleryPhotos = useMemo(
    () => (viewState.kind === "review" ? buildReviewGalleryPhotos(viewState.batchPhotos, viewState.photoMetaById) : []),
    [viewState],
  );

  const reviewPhotoIds = useMemo(() => reviewPhotoGroups.map((g) => g.batchPhotoId), [reviewPhotoGroups]);
  const allScalePhotoIds = useMemo(() => {
    if (viewState.kind !== "review") return [];
    const seen = new Set<string>(Object.keys(viewState.photoMetaById));
    for (const id of reviewPhotoIds) {
      seen.add(id);
    }
    return Array.from(seen);
  }, [viewState, reviewPhotoIds]);
  const uniformScale = useMemo(
    () => deriveUniformGroupScale(reviewPhotoIds, groupScales),
    [reviewPhotoIds, groupScales],
  );
  const isWholeMealMixed = reviewPhotoGroups.length > 1 && uniformScale === null;

  const defaultManualBatchPhotoId = useMemo(
    () =>
      viewState.kind === "review"
        ? pickDefaultBatchPhotoIdForManualItem(viewState.batchPhotos, viewState.photoMetaById)
        : undefined,
    [viewState],
  );
  const hiddenCalorieTargetScale =
    (defaultManualBatchPhotoId !== undefined ? appliedGroupScales[defaultManualBatchPhotoId] : undefined) ??
    uniformScale ??
    1;

  const transformReviewItem = (id: string, updater: (item: EditableAiFoodItem) => EditableAiFoodItem) => {
    setViewState((prev) => {
      if (prev.kind !== "review") return prev;
      return {
        ...prev,
        items: prev.items.map((item) => (item.id === id ? updater(item) : item)),
      };
    });
  };

  const resetInteractionState = () => {
    stopDictation();
    dictationPhotoIdRef.current = null;
    setDictationPhotoId(null);
    setBatchNotice(null);
    setReviewLightboxIndex(null);
    setOpenScaleMenuPhotoId(null);
    setCustomScaleTarget(null);
    setCustomScaleText("");
    clearUndo();
  };

  const openReviewLightboxForPhoto = (photoId: string) => {
    if (reviewGalleryPhotos.length === 0) return;
    Keyboard.dismiss();
    const index = reviewGalleryPhotos.findIndex((p) => p.id === photoId);
    setReviewLightboxIndex(index >= 0 ? index : 0);
  };

  const handleToggleItemExpanded = (itemId: string, currentlyExpanded: boolean) => {
    setExpandedItemIds((prev) => ({
      ...prev,
      [itemId]: !currentlyExpanded,
    }));
  };

  const handleApplyWholeMealScale = (scale: number) => {
    if (checkedItemCount === 0) return;
    clearUndo();
    const { groupScales: nextGroupScales, appliedGroupScales: nextApplied } = buildUniformGroupScales(
      allScalePhotoIds,
      scale,
    );
    setGroupScales(nextGroupScales);
    setAppliedGroupScales(nextApplied);
    if (customScaleTarget === "whole") {
      setCustomScaleTarget(null);
      setCustomScaleText("");
    }
    setViewState((prev) => {
      if (prev.kind !== "review") return prev;
      return {
        ...prev,
        items: applyWholeMealPortionScale(prev.items, scale),
      };
    });
  };

  const handleApplyGroupScale = (batchPhotoId: string, scale: number) => {
    const group = reviewPhotoGroups.find((g) => g.batchPhotoId === batchPhotoId);
    if (!group || summarizePhotoGroup(group.items).checkedCount === 0) return;
    clearUndo();
    setGroupScales((prev) => ({ ...prev, [batchPhotoId]: scale }));
    setAppliedGroupScales((prev) => ({ ...prev, [batchPhotoId]: scale }));
    if (customScaleTarget === batchPhotoId) {
      setCustomScaleTarget(null);
      setCustomScaleText("");
    }
    setViewState((prev) => {
      if (prev.kind !== "review") return prev;
      return {
        ...prev,
        items: applyGroupPortionScale(prev.items, batchPhotoId, scale),
      };
    });
  };

  const handleToggleCustomScaleTarget = (target: string, currentScale: number | null) => {
    if (customScaleTarget === target) {
      setCustomScaleTarget(null);
      setCustomScaleText("");
      return;
    }
    setCustomScaleTarget(target);
    setCustomScaleText(isCustomPortionScale(currentScale) && currentScale !== null ? String(currentScale) : "");
  };

  const handleSubmitCustomScale = (target: string) => {
    const parsed = parseCustomPortionScale(customScaleText);
    if (parsed === null) return;
    Keyboard.dismiss();
    if (target === "whole") {
      handleApplyWholeMealScale(parsed);
    } else {
      handleApplyGroupScale(target, parsed);
    }
  };

  const handleToggleGroupScaleMenu = (batchPhotoId: string) => {
    const next = openScaleMenuPhotoId === batchPhotoId ? null : batchPhotoId;
    setOpenScaleMenuPhotoId(next);
    if (next !== batchPhotoId && customScaleTarget === batchPhotoId) {
      setCustomScaleTarget(null);
      setCustomScaleText("");
    }
  };

  const handleDeleteReviewItem = (id: string) => {
    if (viewState.kind !== "review") return;
    const { removed } = removeEditableAiItemAt(viewState.items, id);
    if (!removed) return;
    setViewState((prev) => {
      if (prev.kind !== "review") return prev;
      return {
        ...prev,
        items: removeEditableAiItemAt(prev.items, id).items,
      };
    });
    setExpandedItemIds((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    scheduleUndo({ kind: "item", removed });
  };

  const handleRemoveReviewPhoto = (batchPhotoId: string) => {
    if (viewState.kind !== "review" || reviewPhotoGroups.length <= 1) return;
    const result = removeReviewPhoto(
      {
        items: viewState.items,
        batchPhotos: viewState.batchPhotos,
        photoMetaById: viewState.photoMetaById,
        failedPhotos: viewState.failedPhotos,
        groupScales,
        appliedGroupScales,
      },
      batchPhotoId,
    );
    if (!result.removed) return;

    setViewState((prev) => {
      if (prev.kind !== "review") return prev;
      return {
        ...prev,
        items: result.items,
        batchPhotos: result.batchPhotos,
        photoMetaById: result.photoMetaById,
        failedPhotos: result.failedPhotos,
        mealTitle: result.mealTitle,
      };
    });
    setBatchPhotos(result.batchPhotos);
    setGroupScales(result.groupScales);
    setAppliedGroupScales(result.appliedGroupScales);
    setOpenScaleMenuPhotoId((prev) => (prev === batchPhotoId ? null : prev));
    if (customScaleTarget === batchPhotoId) {
      setCustomScaleTarget(null);
      setCustomScaleText("");
    }
    setReviewLightboxIndex(null);
    if (result.removed.removedItems.length > 0) {
      const removedIds = new Set(result.removed.removedItems.map((entry) => entry.item.id));
      setExpandedItemIds((prev) => {
        let changed = false;
        const next: Record<string, boolean> = {};
        for (const [key, val] of Object.entries(prev)) {
          if (removedIds.has(key)) {
            changed = true;
          } else {
            next[key] = val;
          }
        }
        return changed ? next : prev;
      });
    }
    scheduleUndo({ kind: "photo", removed: result.removed });
  };

  const handleUndoReviewRemoval = () => {
    if (!undoItem) return;
    const target = undoItem;
    clearUndo();
    if (target.kind === "item") {
      setViewState((prev) => {
        if (prev.kind !== "review") return prev;
        return {
          ...prev,
          items: restoreEditableAiItem(prev.items, target.removed),
        };
      });
      return;
    }
    if (viewState.kind !== "review") return;
    const restored = restoreReviewPhoto(
      {
        items: viewState.items,
        batchPhotos: viewState.batchPhotos,
        photoMetaById: viewState.photoMetaById,
        failedPhotos: viewState.failedPhotos,
        groupScales,
        appliedGroupScales,
      },
      target.removed,
    );
    setViewState((prev) => {
      if (prev.kind !== "review") return prev;
      return {
        ...prev,
        items: restored.items,
        batchPhotos: restored.batchPhotos,
        photoMetaById: restored.photoMetaById,
        failedPhotos: restored.failedPhotos,
        mealTitle: restored.mealTitle,
      };
    });
    setBatchPhotos(restored.batchPhotos);
    setGroupScales(restored.groupScales);
    setAppliedGroupScales(restored.appliedGroupScales);
  };

  const handleAddHiddenCalorie = (presetKey: HiddenCaloriePresetKey) => {
    setViewState((prev) => {
      if (prev.kind !== "review") return prev;
      const newItem = buildHiddenCalorieEditableItem(presetKey, {
        ...(defaultManualBatchPhotoId ? { batchPhotoId: defaultManualBatchPhotoId } : {}),
        scale: hiddenCalorieTargetScale,
      });
      return {
        ...prev,
        items: [...prev.items, newItem],
      };
    });
  };

  const handleRetake = () => {
    resetInteractionState();
    if (creditsRemaining === 0) {
      track("ai_photo_scan", { result: "insufficient_credits" });
      setViewState({ kind: "out_of_credits" });
      return;
    }
    setViewState({ kind: "camera" });
  };

  const handleReviewRetake = () => {
    if (creditsRemaining === 0) return;
    confirmDestructiveAction({
      title: "Discard photos and edits?",
      message: "Retaking will clear all captured photos and your portion edits.",
      confirmLabel: "Retake",
      onConfirm: () => {
        resetInteractionState();
        setAppendReviewSnapshot(null);
        setGroupScales({});
        setAppliedGroupScales({});
        setExpandedItemIds({});
        setBatchPhotos([]);
        setViewState({ kind: "camera" });
      },
    });
  };

  const handleStartAppendPhoto = () => {
    if (viewState.kind !== "review") return;
    if (remainingBatchPhotoSlots(viewState.batchPhotos.length) <= 0) return;
    if (creditsRemaining === 0) return;
    resetInteractionState();
    setAppendReviewSnapshot(viewState);
    setBatchPhotos([]);
    setViewState({ kind: "camera" });
  };

  const handleCancelAppendPhoto = () => {
    const snapshot = appendReviewSnapshotRef.current;
    if (!snapshot) return;
    resetInteractionState();
    setAppendReviewSnapshot(null);
    setBatchPhotos(snapshot.batchPhotos);
    setViewState(snapshot);
  };

  const handleInSheetSignInSuccess = () => {
    setSessionExpiredInSheet(false);
    setSignInError(null);
    setPreviewSignInOpen(false);
    setRefreshNonce((n) => n + 1);
  };

  const handleInSheetSignInError = (message: string) => {
    setSignInError(message || null);
  };

  const renderInSheetSignIn = (size: "sm" | "md" = "md") => (
    <>
      <AuthSignInButtons
        size={size}
        disabled={!isOnline}
        onSuccess={handleInSheetSignInSuccess}
        onError={handleInSheetSignInError}
      />
      {!isOnline ? (
        <Text variant="caption" color="warning" align="center">
          Connect to the internet to sign in.
        </Text>
      ) : null}
      {signInError ? (
        <View style={st.authErrorBox}>
          <Text variant="caption" color="danger" align="center">
            {signInError}
          </Text>
        </View>
      ) : null}
    </>
  );

  const handleAskAi = () => {
    const snapshot = appendReviewSnapshotRef.current;
    if (snapshot) {
      const existingCount = snapshot.batchPhotos.length;
      const combinedBatchPhotos = [...snapshot.batchPhotos, ...batchPhotos];
      void runBatchAnalysis(
        batchPhotos.map((photo, offset) => ({ photo, index: existingCount + offset })),
        {
          items: snapshot.items,
          warnings: snapshot.warnings,
          photoMetaById: snapshot.photoMetaById,
          priorFailedPhotos: snapshot.failedPhotos,
          batchPhotos: combinedBatchPhotos,
        },
      );
      return;
    }
    void runBatchAnalysis(batchPhotos.map((photo, index) => ({ photo, index })));
  };

  const handleConfirm = (mode: "stage" | "log") => {
    if (viewState.kind !== "review") return;
    if (countInvalidSelectedAiItems(viewState.items) > 0) return;
    const staged = aiItemsToStagedMealItems(viewState.items);
    if (staged.length === 0) return;
    const confirmMealTitle = buildSelectedBatchMealTitle(viewState.items, viewState.photoMetaById);
    const storagePhotosById = storeAiFoodPhotos
      ? collectSelectedBatchStoragePhotos(viewState.items, viewState.batchPhotos)
      : undefined;
    onConfirmItems(
      staged,
      confirmMealTitle,
      mode,
      storagePhotosById && Object.keys(storagePhotosById).length > 0 ? storagePhotosById : undefined,
    );
  };

  const existingPhotoCount = appendReviewSnapshot?.batchPhotos.length ?? 0;
  const totalPhotoCount = existingPhotoCount + batchPhotos.length;
  const batchFull = totalPhotoCount >= MAX_AI_BATCH_PHOTOS;
  const reviewAppendPhotoStatus =
    viewState.kind === "review" ? getReviewAppendPhotoStatus(viewState.batchPhotos.length, creditsRemaining) : null;
  const showReviewPhotoLightbox =
    resolvedView === "review" && reviewLightboxIndex !== null && reviewGalleryPhotos.length > 0;

  const creditsCaption = formatCreditsRemainingCaption(creditsRemaining, {
    loading: creditsLoading,
  });
  const previewPhotoCount = batchPhotos.length;
  const enoughCreditsForBatch = hasEnoughCreditsForBatch(creditsRemaining, previewPhotoCount);
  const canRequestCredits = Boolean(ownerId && sessionToken);
  const showInlineCreditRequestAction =
    canRequestCredits && (creditsCaption.showRequestLink || Boolean(pendingRequest) || !enoughCreditsForBatch);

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
        {undoItem ? (
          <View style={st.undoBar}>
            <Text variant="small" color="text" numberOfLines={1} style={{ flex: 1 }}>
              Removed &ldquo;
              {undoItem.kind === "item"
                ? undoItem.removed.item.name.trim() || "item"
                : `Photo ${undoItem.removed.photoNumber} · ${undoItem.removed.mealTitle}`}
              &rdquo;
            </Text>
            <Tappable
              label={
                undoItem.kind === "item"
                  ? `Undo removing ${undoItem.removed.item.name.trim() || "item"}`
                  : `Undo removing photo ${undoItem.removed.photoNumber}`
              }
              hitSlop={6}
              onPress={handleUndoReviewRemoval}
              style={st.undoBtn}
            >
              <Text variant="smallStrong" color="primary">
                Undo
              </Text>
            </Tappable>
          </View>
        ) : null}
        {invalidSelectedCount > 0 ? (
          <Text variant="caption" color="warning" align="center">
            Fix or uncheck {invalidSelectedCount} invalid {invalidSelectedCount === 1 ? "item" : "items"} before logging
          </Text>
        ) : null}
        {hasStagedItems ? (
          <>
            <View style={st.footerRow}>
              <Button
                title="Retake"
                icon="camera"
                variant="outline"
                size="sm"
                disabled={creditsRemaining === 0}
                onPress={handleReviewRetake}
              />
              <Button
                title={`Add to Meal Plate (${reviewSummary.selectedCount} · ${formatKcal(reviewSummary.macros.kcal)} kcal)`}
                icon="plus"
                size="sm"
                style={{ flex: 1 }}
                disabled={!canSubmitReview}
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
              <Button
                title="Retake"
                icon="camera"
                variant="outline"
                size="sm"
                disabled={creditsRemaining === 0}
                onPress={handleReviewRetake}
              />
              <Button
                title="Add to Meal Plate"
                icon="plus"
                variant="secondary"
                size="sm"
                style={{ flex: 1 }}
                disabled={!canSubmitReview}
                onPress={() => handleConfirm("stage")}
              />
            </View>
            <Button
              title={`Log Now (${reviewSummary.selectedCount} · ${formatKcal(reviewSummary.macros.kcal)} kcal)`}
              icon="check"
              fullWidth
              disabled={!canSubmitReview}
              onPress={() => handleConfirm("log")}
            />
          </>
        )}
      </View>
    ) : undefined;

  const renderScaleChips = ({
    target,
    activeScale,
    disabled,
    scopeLabel,
    onSelectScale,
  }: {
    target: "whole" | string;
    activeScale: number | null;
    disabled: boolean;
    scopeLabel: string;
    onSelectScale: (scale: number) => void;
  }) => {
    const customActive = !disabled && isCustomPortionScale(activeScale);
    const customOpen = customScaleTarget === target;
    const parsedCustom = parseCustomPortionScale(customScaleText);
    const customInvalid = customScaleText.trim().length > 0 && parsedCustom === null;

    return (
      <>
        <View style={st.chipRow}>
          {AI_PORTION_SCALE_PRESETS.map((preset) => {
            const active = !disabled && activeScale !== null && isSamePortionScale(activeScale, preset.value);
            return (
              <Tappable
                key={preset.label}
                label={`Scale ${scopeLabel} to ${preset.label}`}
                selected={active}
                disabled={disabled}
                onPress={() => onSelectScale(preset.value)}
                style={[st.scaleChip, active ? st.scaleChipActive : null, disabled ? st.chipDisabled : null]}
              >
                <Text variant="smallStrong" color={active ? "onPrimary" : disabled ? "textMuted" : "text"} tabular>
                  {preset.label}
                </Text>
              </Tappable>
            );
          })}
          <Tappable
            label={`Custom scale multiplier for ${scopeLabel}`}
            selected={customActive || customOpen}
            disabled={disabled}
            onPress={() => handleToggleCustomScaleTarget(target, activeScale)}
            style={[
              st.scaleChip,
              customActive || customOpen ? st.scaleChipActive : null,
              disabled ? st.chipDisabled : null,
            ]}
          >
            <Text
              variant="smallStrong"
              color={customActive || customOpen ? "onPrimary" : disabled ? "textMuted" : "text"}
              tabular
            >
              {customActive && activeScale !== null ? formatPortionScaleLabel(activeScale) : "×…"}
            </Text>
          </Tappable>
        </View>
        {customOpen && !disabled ? (
          <View style={{ gap: space.xs }}>
            <View style={st.customScaleRow}>
              <TextField
                label="Custom multiplier (0.1–10)"
                value={customScaleText}
                onChangeText={setCustomScaleText}
                placeholder="e.g. 0.33 or 3"
                keyboardType="decimal-pad"
                suffix="×"
                returnKeyType="done"
                onSubmitEditing={() => handleSubmitCustomScale(target)}
                style={{ flex: 1 }}
              />
              <Button
                title="Apply"
                size="sm"
                disabled={parsedCustom === null}
                onPress={() => handleSubmitCustomScale(target)}
              />
              <Button
                title="Cancel"
                variant="ghost"
                size="sm"
                onPress={() => {
                  setCustomScaleTarget(null);
                  setCustomScaleText("");
                }}
              />
            </View>
            {customInvalid ? (
              <Text variant="caption" color="warning">
                Enter a multiplier between 0.1 and 10
              </Text>
            ) : null}
          </View>
        ) : null}
      </>
    );
  };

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
      onClose={
        showReviewPhotoLightbox
          ? () => setReviewLightboxIndex(null)
          : appendReviewSnapshot
            ? handleCancelAppendPhoto
            : () => {
                clearUndo();
                onClose();
              }
      }
      title="AI Food Photo"
      subtitle={
        resolvedView === "review"
          ? "Adjust portions or add hidden oils/sauces"
          : appendReviewSnapshot
            ? "Add another photo to your current review"
            : showPreviewView
              ? "Add optional context for each photo before asking AI"
              : `Snap up to ${MAX_AI_BATCH_PHOTOS} plates or pick from gallery`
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
            {renderInSheetSignIn("md")}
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

          {appendReviewSnapshot ? (
            <Button title="Back to Review" icon="chevronLeft" fullWidth onPress={handleCancelAppendPhoto} />
          ) : null}

          <Button title="Back to Food Search" variant="outline" fullWidth onPress={onClose} />
        </ScrollView>
      ) : resolvedView === "analyzing" ? (
        <View style={[st.body, st.centerCard]}>
          <Card style={st.centerBox}>
            <ActivityIndicator size="large" color={c.primary} />
            <Text variant="h3" align="center">
              {viewState.kind === "analyzing" && viewState.total > 1
                ? `Analyzing photo ${viewState.current} of ${viewState.total}...`
                : "Analyzing your plate with AI..."}
            </Text>
            <Text variant="small" color="textMuted" align="center">
              Estimating foods, portion weights, and macros. {privacyDisclosure}
            </Text>
          </Card>
        </View>
      ) : resolvedView === "review" && viewState.kind === "review" ? (
        <ScrollView contentContainerStyle={st.reviewScrollContent} keyboardShouldPersistTaps="handled">
          <Card tone="brand" style={st.reviewSummaryCard}>
            <View style={st.reviewSummaryHeader}>
              {primaryReviewPhoto ? (
                <Tappable
                  label="Open meal photo gallery"
                  hitSlop={4}
                  onPress={() => openReviewLightboxForPhoto(primaryReviewPhoto.id)}
                  style={st.reviewSummaryThumbWrap}
                >
                  <Image
                    source={{ uri: toJpegDataUri(primaryReviewPhoto.imageBase64) }}
                    style={st.reviewSummaryThumbImage}
                    resizeMode="cover"
                  />
                  <View style={st.reviewSummaryThumbAiBadge}>
                    <Text variant="caption" color="onPrimary" style={st.reviewSummaryThumbAiText}>
                      AI
                    </Text>
                  </View>
                </Tappable>
              ) : null}
              <Text variant="h2" style={{ flex: 1 }} numberOfLines={2}>
                {viewState.mealTitle}
              </Text>
              {reviewAppendPhotoStatus?.canAppend ? (
                <Button title="+ Photo" icon="camera" variant="secondary" size="sm" onPress={handleStartAppendPhoto} />
              ) : reviewAppendPhotoStatus ? (
                <Badge label={reviewAppendPhotoStatus.unavailableLabel} tone="neutral" />
              ) : null}
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
              <Text variant="display" tabular>
                {formatKcal(reviewSummary.macros.kcal)} kcal
              </Text>
              <Text variant="smallStrong" color="textMuted" tabular>
                {formatGrams(reviewSummary.totalGrams)} g · {reviewSummary.selectedCount}{" "}
                {reviewSummary.selectedCount === 1 ? "item" : "items"}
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

          <Card style={st.compactCard}>
            <View style={st.sectionHeaderRow}>
              <Text variant="caption" color="textMuted" style={st.sectionHeaderLabel}>
                SHARED PLATE / WHOLE MEAL SCALE
              </Text>
              <Text variant="caption" color={scalerDisabled ? "textMuted" : "textSubtle"} tabular>
                {formatWholeMealScaleHelper(checkedItemCount, isWholeMealMixed)}
              </Text>
            </View>
            {renderScaleChips({
              target: "whole",
              activeScale: uniformScale,
              disabled: scalerDisabled,
              scopeLabel: "meal",
              onSelectScale: handleApplyWholeMealScale,
            })}
          </Card>

          {viewState.failedPhotos.length > 0 ? (
            <Card style={st.warningCard}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                <Badge
                  label={
                    viewState.failedPhotos.length === 1
                      ? "1 photo couldn't be analyzed"
                      : `${viewState.failedPhotos.length} photos couldn't be analyzed`
                  }
                  tone="warning"
                />
              </View>
              {viewState.failedPhotos.map((failed) => (
                <Text key={failed.photo.id} variant="small" color="warning">
                  Photo {failed.index + 1} couldn&apos;t be analyzed: {failed.message}
                </Text>
              ))}
              {!hasEnoughCreditsForBatch(creditsRemaining, viewState.failedPhotos.length) &&
              creditsRemaining !== null ? (
                <>
                  <Text variant="small" color="warning">
                    Need {viewState.failedPhotos.length} {viewState.failedPhotos.length === 1 ? "credit" : "credits"} (
                    {creditsRemaining} remaining) to retry failed{" "}
                    {viewState.failedPhotos.length === 1 ? "photo" : "photos"}.
                  </Text>
                  {canRequestCredits ? (
                    <View style={st.footerRow}>
                      <Button
                        title={
                          pendingRequest
                            ? requestCardOpen
                              ? "Hide pending"
                              : "Request pending"
                            : requestCardOpen
                              ? "Hide request"
                              : "Request more"
                        }
                        variant="outline"
                        size="sm"
                        style={{ flex: 1 }}
                        onPress={() => setRequestCardOpen((open) => !open)}
                      />
                      <Button
                        title={creditsLoading ? "Checking..." : "Refresh"}
                        icon="refresh"
                        variant="ghost"
                        size="sm"
                        disabled={creditsLoading}
                        onPress={() => setRefreshNonce((n) => n + 1)}
                      />
                    </View>
                  ) : null}
                  {requestCardOpen && ownerId && sessionToken ? (
                    <AiCreditsRequestCard
                      ownerId={ownerId}
                      sessionToken={sessionToken}
                      creditsRemaining={creditsRemaining}
                      pendingRequest={pendingRequest}
                      compact
                    />
                  ) : null}
                </>
              ) : null}
              {sessionExpiredInSheet || viewState.failedPhotos.some((f) => f.reason === "auth") ? (
                previewSignInOpen ? (
                  <View style={{ gap: space.sm }}>{renderInSheetSignIn("sm")}</View>
                ) : (
                  <Button
                    title="Sign in to retry failed"
                    icon="cloud"
                    size="sm"
                    disabled={!isOnline}
                    onPress={() => {
                      setSignInError(null);
                      setPreviewSignInOpen(true);
                    }}
                  />
                )
              ) : (
                <Button
                  title={`Retry failed (${viewState.failedPhotos.length} ${viewState.failedPhotos.length === 1 ? "credit" : "credits"})`}
                  icon="refresh"
                  variant="secondary"
                  size="sm"
                  disabled={
                    creditsRemaining === 0 || !hasEnoughCreditsForBatch(creditsRemaining, viewState.failedPhotos.length)
                  }
                  onPress={() =>
                    void runBatchAnalysis(
                      viewState.failedPhotos.map((f) => ({ photo: f.photo, index: f.index })),
                      {
                        items: viewState.items,
                        warnings: viewState.warnings,
                        photoMetaById: viewState.photoMetaById,
                        batchPhotos: viewState.batchPhotos,
                      },
                    )
                  }
                />
              )}
            </Card>
          ) : null}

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

          {reviewPhotoGroups.map((group) => {
            const isMultiPhoto = reviewPhotoGroups.length > 1;
            const showGroupHeader = isMultiPhoto || viewState.failedPhotos.length > 0;
            const groupSummary = summarizePhotoGroup(group.items);
            const groupScale = group.batchPhotoId in groupScales ? groupScales[group.batchPhotoId]! : 1;
            const groupAppliedScale = appliedGroupScales[group.batchPhotoId] ?? 1;
            const showScalePill = isMultiPhoto && groupScale !== null && !isSamePortionScale(groupScale, 1);
            const isScaleTrayOpen = isMultiPhoto && openScaleMenuPhotoId === group.batchPhotoId;
            const groupScalerDisabled = groupSummary.checkedCount === 0;

            return (
              <View key={group.batchPhotoId || `group-${group.photoNumber}`} style={{ gap: space.xs }}>
                {showGroupHeader ? (
                  <View style={st.photoGroupHeader}>
                    {group.imageBase64 ? (
                      <Tappable
                        label={`View photo ${group.photoNumber} in gallery`}
                        hitSlop={4}
                        onPress={() => openReviewLightboxForPhoto(group.batchPhotoId)}
                      >
                        <Image
                          source={{ uri: toJpegDataUri(group.imageBase64) }}
                          style={st.photoGroupThumb}
                          resizeMode="cover"
                        />
                      </Tappable>
                    ) : null}
                    <Text variant="smallStrong" color="textMuted" numberOfLines={1} style={{ flex: 1 }}>
                      Photo {group.photoNumber} · {group.mealTitle}
                    </Text>
                    {showScalePill ? (
                      <Tappable
                        label={`Adjust scale for photo ${group.photoNumber} (${formatPortionScaleLabel(groupScale)})`}
                        hitSlop={4}
                        onPress={() => handleToggleGroupScaleMenu(group.batchPhotoId)}
                        style={st.photoGroupScalePill}
                      >
                        <Text variant="caption" color="primary" tabular>
                          {formatPortionScaleLabel(groupScale)}
                        </Text>
                      </Tappable>
                    ) : null}
                    {isMultiPhoto ? (
                      <Text variant="caption" color="textMuted" tabular>
                        {formatKcal(groupSummary.kcal)} kcal
                      </Text>
                    ) : null}
                    {isMultiPhoto ? (
                      <Tappable
                        label={
                          isScaleTrayOpen
                            ? `Close options for photo ${group.photoNumber}`
                            : `Options for photo ${group.photoNumber}`
                        }
                        expanded={isScaleTrayOpen}
                        hitSlop={6}
                        onPress={() => handleToggleGroupScaleMenu(group.batchPhotoId)}
                        style={[st.photoGroupMoreBtn, isScaleTrayOpen ? st.photoGroupMoreBtnOpen : null]}
                      >
                        <Icon name="dots" size={16} color={isScaleTrayOpen ? "primary" : "textMuted"} />
                      </Tappable>
                    ) : null}
                  </View>
                ) : null}

                {isScaleTrayOpen ? (
                  <Card style={st.groupScaleTray}>
                    <View style={st.sectionHeaderRow}>
                      <Text variant="caption" color="textMuted" style={st.sectionHeaderLabel} tabular>
                        SCALE PHOTO {group.photoNumber} · {groupSummary.checkedCount}{" "}
                        {groupSummary.checkedCount === 1 ? "ITEM" : "ITEMS"}
                      </Text>
                      <Tappable
                        label={`Done scaling photo ${group.photoNumber}`}
                        hitSlop={6}
                        onPress={() => handleToggleGroupScaleMenu(group.batchPhotoId)}
                      >
                        <Text variant="caption" color="primary">
                          Done
                        </Text>
                      </Tappable>
                    </View>
                    {renderScaleChips({
                      target: group.batchPhotoId,
                      activeScale: groupScale,
                      disabled: groupScalerDisabled,
                      scopeLabel: `photo ${group.photoNumber}`,
                      onSelectScale: (scale) => handleApplyGroupScale(group.batchPhotoId, scale),
                    })}
                    <View style={st.groupScaleTrayDivider} />
                    <Tappable
                      label={`Remove photo ${group.photoNumber}`}
                      hitSlop={6}
                      onPress={() => handleRemoveReviewPhoto(group.batchPhotoId)}
                      style={st.groupScaleTrayRemoveBtn}
                    >
                      <Icon name="trash" size={16} color="danger" />
                      <Text variant="smallStrong" color="danger">
                        Remove photo
                      </Text>
                    </Tappable>
                  </Card>
                ) : null}

                {group.items.map((item) => {
                  const macros = computeEditableItemMacros(item);
                  const validationError = getEditableAiItemValidationError(item);
                  const showWarningBadge = Boolean(item.atwaterWarning) || item.confidence === "low";
                  const expanded = isEditableAiItemExpanded(item, expandedItemIds);
                  const displayGrams = parseEditableGrams(item.gramsText);
                  const displayName = item.name.trim() || "Unnamed item";
                  const collapseLocked = expanded && Boolean(validationError);
                  const itemGroupKey = item.batchPhotoId ?? "";
                  const itemGlycemic = (() => {
                    if (!expanded || !showGlycemicIndex) return null;
                    const availableCarbs = computeAvailableCarbs(macros.carbs, macros.fiber, "custom");
                    const resolved = resolveMealItemGi(
                      {
                        name: item.name,
                        totalGrams: displayGrams,
                        carbs: macros.carbs,
                        ...(macros.fiber !== undefined ? { fiber: macros.fiber } : {}),
                        ...(item.per100g.sugars !== undefined && displayGrams > 0
                          ? { sugars: (item.per100g.sugars * displayGrams) / 100 }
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
                    <SwipeToDeleteRow
                      key={item.id}
                      disabled={expanded}
                      cornerRadius={radius.lg}
                      itemLabel={displayName}
                      onDelete={() => handleDeleteReviewItem(item.id)}
                    >
                      <Card style={[st.itemCard, validationError ? st.itemCardWarning : null]}>
                        <View style={[st.itemTopRow, !item.selected ? st.itemCardUnselected : null]}>
                          <Tappable
                            label={item.selected ? `Uncheck ${displayName}` : `Check ${displayName}`}
                            hitSlop={8}
                            onPress={() => {
                              const nextItem = toggleEditableAiItemSelected(item, groupAppliedScale);
                              transformReviewItem(item.id, (cur) =>
                                toggleEditableAiItemSelected(cur, groupAppliedScale),
                              );
                              setExpandedItemIds((prev) => reconcileExpandedAiItemIdsOnSelectToggle(nextItem, prev));
                            }}
                          >
                            <Icon
                              name={item.selected ? "checkCircle" : "circleOutline"}
                              size={24}
                              color={item.selected ? "primary" : "textMuted"}
                            />
                          </Tappable>
                          <View style={st.itemSummaryCol}>
                            <View style={st.itemTitleRow}>
                              <Text variant="smallStrong" numberOfLines={1} style={{ flex: 1 }}>
                                {displayName}
                              </Text>
                              <Text variant="smallStrong" color="primary" tabular>
                                {formatGrams(displayGrams)} g · {formatKcal(macros.kcal)} kcal
                              </Text>
                            </View>
                            <Text variant="caption" color="textMuted" tabular>
                              P {formatGrams(macros.protein)}g · F {formatGrams(macros.fat)}g · C{" "}
                              {formatGrams(macros.carbs)}g
                              {(macros.fiber ?? 0) > 0 ? ` · Fi ${formatGrams(macros.fiber ?? 0)}g` : ""}
                              {showAlcohol && (macros.alcohol ?? 0) > 0
                                ? ` · Alc ${roundMacro(macros.alcohol ?? 0)}g`
                                : ""}
                            </Text>
                            {showWarningBadge ? (
                              <View style={st.itemBadgeRow}>
                                <Badge label={item.atwaterWarning ? "Check macros" : "Low confidence"} tone="warning" />
                              </View>
                            ) : null}
                          </View>
                          <Tappable
                            label={expanded ? `Done editing ${displayName}` : `Edit ${displayName}`}
                            expanded={expanded}
                            hitSlop={8}
                            disabled={collapseLocked}
                            onPress={() => handleToggleItemExpanded(item.id, expanded)}
                            style={[
                              st.itemEditToggle,
                              expanded ? st.itemEditToggleExpanded : null,
                              collapseLocked ? st.chipDisabled : null,
                            ]}
                          >
                            <Text variant="caption" color={expanded ? "primary" : "textMuted"}>
                              {expanded ? "Done" : "Edit"}
                            </Text>
                            <Icon
                              name={expanded ? "chevronUp" : "chevronDown"}
                              size={14}
                              color={expanded ? "primary" : "textMuted"}
                            />
                          </Tappable>
                        </View>

                        {expanded ? (
                          <View style={st.itemDrawer}>
                            <Text variant="caption" color="textSubtle" tabular>
                              Per 100g: {formatKcal(item.per100g.kcal)} kcal · P {formatGrams(item.per100g.protein)}g ·
                              F {formatGrams(item.per100g.fat)}g · C {formatGrams(item.per100g.carbs)}g
                              {(item.per100g.fiber ?? 0) > 0 ? ` · Fi ${formatGrams(item.per100g.fiber ?? 0)}g` : ""}
                              {showAlcohol && (item.per100g.alcohol ?? 0) > 0
                                ? ` · Alc ${roundMacro(item.per100g.alcohol ?? 0)}g`
                                : ""}
                            </Text>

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
                                onChangeText={(next) => {
                                  transformReviewItem(item.id, (cur) =>
                                    updateEditableItemGramsWithBaseline(cur, next, groupAppliedScale),
                                  );
                                  setGroupScales((prev) =>
                                    prev[itemGroupKey] === null ? prev : { ...prev, [itemGroupKey]: null },
                                  );
                                }}
                                keyboardType="decimal-pad"
                                suffix="g"
                                style={{ flex: 1 }}
                              />
                            </View>

                            {validationError ? (
                              <Text variant="caption" color="warning">
                                {validationError}
                              </Text>
                            ) : null}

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
                          </View>
                        ) : null}
                      </Card>
                    </SwipeToDeleteRow>
                  );
                })}
              </View>
            );
          })}

          <Card style={st.compactCard}>
            <Text variant="caption" color="textMuted" style={st.sectionHeaderLabel}>
              + ADD HIDDEN CALORIES TO THIS MEAL
            </Text>
            <View style={st.chipRow}>
              {HIDDEN_CALORIE_PRESETS.map((preset) => (
                <Tappable
                  key={preset.key}
                  label={`Add ${preset.name}`}
                  onPress={() => handleAddHiddenCalorie(preset.key)}
                  style={st.hiddenCalorieChip}
                >
                  <Text variant="smallStrong" color="text">
                    {formatHiddenCalorieChipLabel(preset, hiddenCalorieTargetScale)}
                  </Text>
                </Tappable>
              ))}
              <Tappable
                label="Stage items to Meal Plate and search more foods"
                disabled={!canSubmitReview}
                onPress={() => handleConfirm("stage")}
                style={[st.hiddenCalorieChip, st.hiddenCalorieSearchChip, !canSubmitReview ? st.chipDisabled : null]}
              >
                <Icon name="search" size={14} color="primary" />
                <Text variant="smallStrong" color="primary">
                  + Search
                </Text>
              </Tappable>
            </View>
          </Card>
        </ScrollView>
      ) : showPreviewView ? (
        <ScrollView contentContainerStyle={st.scrollContent} keyboardShouldPersistTaps="handled">
          {appendReviewSnapshot ? (
            <Button
              title="Back to Review"
              icon="chevronLeft"
              variant="outline"
              size="sm"
              disabled={capturing}
              onPress={handleCancelAppendPhoto}
            />
          ) : null}
          {batchPhotos.map((photo, index) => {
            const isDictationTarget = dictationPhotoId === photo.id;
            const isPhotoListening = noteDictation.isListening && isDictationTarget;
            return (
              <Card key={photo.id} style={st.previewCard}>
                <View style={st.previewCardHeader}>
                  <Text variant="smallStrong" color="textMuted" tabular>
                    {appendReviewSnapshot
                      ? `Photo ${existingPhotoCount + index + 1} of ${totalPhotoCount}`
                      : batchPhotos.length === 1
                        ? "Photo ready"
                        : `Photo ${index + 1} of ${batchPhotos.length}`}
                  </Text>
                  <Button
                    title="Remove"
                    icon="trash"
                    variant="ghost"
                    size="sm"
                    disabled={capturing}
                    onPress={() => handleRemoveBatchPhoto(photo.id)}
                  />
                </View>

                <View style={batchPhotos.length === 1 ? st.previewBoxSingle : st.previewBoxMulti}>
                  <Image
                    source={{ uri: toJpegDataUri(photo.imageBase64) }}
                    style={st.previewImage}
                    resizeMode="contain"
                  />
                </View>

                <View style={{ gap: space.xs }}>
                  <TextField
                    label="Optional context note"
                    value={photo.note}
                    onChangeText={(next) => {
                      if (isDictationTarget) {
                        noteDictation.handleUserEdit();
                      }
                      setBatchPhotos((prev) => updateBatchPhotoNote(prev, photo.id, next, AI_PHOTO_MAX_NOTE_LENGTH));
                    }}
                    placeholder="e.g. cooked in olive oil, no sugar"
                    clearable
                    returnKeyType="done"
                    listening={isPhotoListening}
                    trailingAccessory={
                      noteDictation.supported ? (
                        <DictationButton
                          isListening={isPhotoListening}
                          idleLabel={`Dictate context note for photo ${index + 1}`}
                          onPress={() => handleTogglePhotoDictation(photo.id)}
                          disabled={capturing}
                        />
                      ) : undefined
                    }
                  />
                  {isDictationTarget ? (
                    <DictationStatusLine
                      isListening={noteDictation.isListening}
                      listeningLabel="Listening… tap stop when done"
                      error={noteDictation.error}
                    />
                  ) : null}
                </View>
              </Card>
            );
          })}

          {capturing ? (
            <Card style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm }}>
              <ActivityIndicator size="small" color={c.primary} />
              <Text variant="smallStrong" color="textMuted">
                Processing photo...
              </Text>
            </Card>
          ) : null}

          {batchNotice ? (
            <Card style={st.warningCard}>
              <Text variant="small" color="warning">
                {batchNotice}
              </Text>
            </Card>
          ) : null}

          {sessionExpiredInSheet ? (
            <Card style={st.warningCard}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
                <Badge label="Session Expired" tone="warning" />
              </View>
              <Text variant="small" color="warning">
                Your session expired. Sign in to analyze — your photos and notes are kept intact.
              </Text>
            </Card>
          ) : viewState.kind === "retry" ? (
            <Card style={{ gap: space.sm }}>
              <Badge label={viewState.isEmpty ? "No Food Detected" : "Try Again"} tone="warning" />
              <Text variant="small" color="textBody">
                {viewState.message}
              </Text>
            </Card>
          ) : null}

          <View style={st.footerRow}>
            <Button
              title="+ Snap"
              icon="camera"
              variant="outline"
              style={{ flex: 1 }}
              disabled={capturing || batchFull}
              onPress={() => {
                stopDictation();
                setBatchNotice(null);
                setViewState({ kind: "camera" });
              }}
            />
            <Button
              title="+ Gallery"
              icon="image"
              variant="outline"
              style={{ flex: 1 }}
              disabled={capturing || creditsRemaining === 0 || batchFull}
              onPress={() => void handlePickFromGallery()}
            />
          </View>

          {!enoughCreditsForBatch && creditsRemaining !== null ? (
            <Card style={st.warningCard}>
              <Text variant="small" color="warning">
                Need {previewPhotoCount} credits ({creditsRemaining} remaining) — remove{" "}
                {previewPhotoCount - creditsRemaining} {previewPhotoCount - creditsRemaining === 1 ? "photo" : "photos"}{" "}
                or request more credits.
              </Text>
            </Card>
          ) : null}

          {sessionExpiredInSheet ? (
            previewSignInOpen ? (
              <Card style={{ gap: space.sm }}>{renderInSheetSignIn("sm")}</Card>
            ) : (
              <Button
                title="Sign in to analyze"
                icon="cloud"
                fullWidth
                disabled={capturing || !isOnline}
                onPress={() => {
                  setSignInError(null);
                  setPreviewSignInOpen(true);
                }}
              />
            )
          ) : (
            <Button
              title={previewPhotoCount === 1 ? "Ask AI (1 credit)" : `Ask AI (${previewPhotoCount} credits)`}
              icon="sparkle"
              fullWidth
              disabled={capturing || creditsRemaining === 0 || !enoughCreditsForBatch}
              onPress={handleAskAi}
            />
          )}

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
          {appendReviewSnapshot ? (
            <Button
              title="Back to Review"
              icon="chevronLeft"
              variant="outline"
              size="sm"
              disabled={capturing}
              onPress={handleCancelAppendPhoto}
            />
          ) : null}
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
                  disabled={capturing || creditsRemaining === 0 || batchFull}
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
              {totalPhotoCount > 0 ? (
                <View style={st.cameraCountBadge}>
                  <Text variant="caption" color="onPrimary" tabular>
                    {totalPhotoCount} / {MAX_AI_BATCH_PHOTOS}
                  </Text>
                </View>
              ) : null}
              <View style={st.guideHint}>
                <Text variant="caption" color="onPrimary">
                  Center your plate in good lighting
                </Text>
              </View>
              {processingOverlay}
            </View>
          )}

          {batchNotice ? (
            <Card style={st.warningCard}>
              <Text variant="small" color="warning">
                {batchNotice}
              </Text>
            </Card>
          ) : null}

          {batchPhotos.length > 0 ? (
            <View style={st.cameraTray}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={st.cameraTrayScroll}
                contentContainerStyle={st.cameraTrayRow}
              >
                {batchPhotos.map((photo, index) => (
                  <View key={photo.id} style={st.cameraThumbWrap}>
                    <Tappable
                      label={`Review photo ${index + 1}`}
                      disabled={capturing}
                      onPress={() => {
                        setViewState({ kind: "preview" });
                      }}
                    >
                      <Image
                        source={{ uri: toJpegDataUri(photo.imageBase64) }}
                        style={st.cameraThumb}
                        resizeMode="cover"
                      />
                    </Tappable>
                    <Tappable
                      label={`Remove photo ${index + 1}`}
                      disabled={capturing}
                      onPress={() => handleRemoveBatchPhoto(photo.id)}
                      style={st.thumbRemoveBtn}
                    >
                      <Icon name="close" size={12} color="onPrimary" />
                    </Tappable>
                  </View>
                ))}
              </ScrollView>
              <Button
                title={`Describe (${batchPhotos.length})`}
                icon="chevronRight"
                size="sm"
                disabled={capturing}
                onPress={() => {
                  setViewState({ kind: "preview" });
                }}
              />
            </View>
          ) : null}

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
                  disabled={capturing || creditsRemaining === 0 || batchFull}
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
                  disabled={capturing || creditsRemaining === 0 || batchFull}
                  onPress={() => void handlePickFromGallery()}
                />
                <Button
                  title={
                    batchFull
                      ? `${MAX_AI_BATCH_PHOTOS} / ${MAX_AI_BATCH_PHOTOS} Max`
                      : capturing
                        ? "Processing..."
                        : "Snap Photo"
                  }
                  icon="camera"
                  style={{ flex: 1 }}
                  disabled={capturing || creditsRemaining === 0 || batchFull}
                  onPress={() => void handleCapture()}
                />
              </View>
              <Text variant="caption" color="textMuted" align="center">
                {batchFull
                  ? "Batch full — tap Describe to add notes and ask AI."
                  : "Snap multiple plates or pick from gallery, then add optional notes."}
              </Text>
            </View>
          ) : null}
        </View>
      )}
      {showReviewPhotoLightbox && viewState.kind === "review" ? (
        <FoodPhotoLightbox
          inline
          photos={reviewGalleryPhotos}
          initialIndex={reviewLightboxIndex}
          title={viewState.mealTitle}
          onClose={() => setReviewLightboxIndex(null)}
        />
      ) : null}
    </Sheet>
  );
}
