import { Fragment, useCallback, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Alert,
  Image,
  Linking,
  ScrollView,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { router, useFocusEffect } from "expo-router";
import {
  SHARE_MAX_ITEMS,
  aggregateMealNutriScoreInput,
  clampHour,
  computeAvailableCarbs,
  computeDailyGlycemicSummary,
  computeMealGlycemicSummary,
  computeMealNutriScore,
  formatAmountLabel,
  formatBowelTime,
  formatGrams,
  formatHour,
  formatKcal,
  getBristolCategory,
  getMedalDefinition,
  getSeasonPatina,
  getSeasonalMedalDisplay,
  getTargetsForDate,
  parseDateKey,
  roundMacro,
  shiftDateKey,
  sumMacros,
  type BowelEntry,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type FoodEntryLocation,
  type FoodPhoto,
  type FriendMember,
  type Hour,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { toJpegDataUri } from "@/features/entry/aiPhotoPrepCore";
import { BowelLogSheet, type BowelLogSheetSaveInput } from "@/features/bowel/BowelLogSheet";
import { bristolBucketColors, bristolCategoryLabel } from "@/features/bowel/bowelColors";
import { MedalArtwork } from "@/features/medals/MedalArtwork";
import { findMealMedalAwardForSlot } from "@/features/medals/medalDisplayHelpers";
import { EditMealSheet, type EditMealDraft } from "@/features/plan/EditMealSheet";
import { type HealthTabKey } from "@/features/shared/CompactHealthTabs";
import { confirmDestructiveAction } from "@/features/shared/confirmDestructiveAction";
import { FoodPhotoLightbox } from "@/features/shared/FoodPhotoLightbox";
import { toGlycemicMealItems } from "@/features/shared/glycemicHelpers";
import { GlycemicPill } from "@/features/shared/GlycemicPill";
import { evaluateMealHealthForItems, hasActiveHealthPreferences } from "@/features/shared/healthHelpers";
import {
  MealInsightsSheet,
  type DailyGlycemicMealRow,
  type MealInsightsData,
} from "@/features/shared/MealInsightsSheet";
import { NutriScoreBadge } from "@/features/shared/NutriScoreBadge";
import { ShareMealSheet } from "@/features/share/ShareMealSheet";
import { shouldOpenShareMealSheet } from "@/features/share/shareMealSheetHelpers";
import { useTimedUndo } from "@/features/shared/useTimedUndo";
import { useAuthSession } from "@/lib/auth/authStore";
import { getFoodConceptImageForFood } from "@/lib/foodConceptAssets";
import { shareMealBundle } from "@/lib/mealShare";
import { openAddFoodModal } from "@/store/addFoodModalStore";
import { friendLogCacheKey, friendsActions, getViewableFriends, useFriendsStore } from "@/store/friendsStore";
import {
  bowelEntriesForDate,
  buildMealBundleFromEntries,
  dayCaloriesAndPlannedMaps,
  eatenMacros,
  entriesForDate,
  extractFrequentMeals,
  getInferredMealCopySuggestions,
  getRepeatDayOptions,
  type FrequentMealBundle,
  groupEntriesByHour,
  type InferredMealCopySuggestion,
  plannedMacros,
  type PreviousDayMealOption,
  type RepeatDayOption,
} from "@/store/foodLogEngine";
import { foodLogActions, getFoodLogStateSnapshot, useFoodLog } from "@/store/foodLogStore";
import { mealMedalsUiActions } from "@/store/mealMedalsUiStore";
import {
  Badge,
  Button,
  Heading,
  Icon,
  IconButton,
  Screen,
  Sheet,
  Tappable,
  Text,
  layout,
  themedStyles,
  radius,
  space,
  useColors,
  type IconName,
} from "@/ui";
import { useModalHandoff } from "@/ui/useModalHandoff";
import { CopyMoveSheet, type CopyMoveMode } from "./CopyMoveSheet";
import { CopyPreviousDayMealSheet, InferredMealCopyPrompt } from "./CopyPreviousDayMealSheet";
import { buildDayActionItems, canSwitchFromFriendLog, type DayActionItem } from "./dayActionsHelpers";
import { DayScrollbar } from "./DayScrollbar";
import { EntryEditSheet } from "./EntryEditSheet";
import { computeEntryNutriScore } from "./entryNutriScoreHelpers";
import { FriendCopySheet, type FriendCopyRequest } from "./FriendCopySheet";
import { FriendLogView } from "./FriendLogView";
import { formatFriendCopyToast, formatFriendLogLabel } from "./friendCopyHelpers";
import { FrequentMealsCard } from "./FrequentMealsCard";
import { buildHourActionItems, type HourActionItem } from "./hourActionsHelpers";
import { buildGoogleMapsLocationUrl, resolveHourLocationDisplay } from "./locationDisplayHelpers";
import { MacroGapSheet } from "./MacroGapSheet";
import { MacroSummaryCard } from "./MacroSummaryCard";
import { buildDeleteMealConfirmation, formatDeleteUndoLabel, prepareDeleteSnapshot } from "./mealDeleteHelpers";
import {
  clampShareTitle,
  groupHourEntriesByMealLabel,
  groupHourPhotosByMealGroup,
  resolveSelectionShareTitle,
} from "./mealGroupHelpers";
import { PlacePickerModal } from "./PlacePickerModal";
import { RepeatDayCard } from "./RepeatDayCard";
import { areAllDayEntriesSelected, getSelectedDayIds, toggleSelectAllDayEntries } from "./selectionHelpers";
import { SwipeToDeleteRow } from "./SwipeToDeleteRow";

type UndoBanner =
  | { kind: "delete"; entries: FoodEntry[]; photos: FoodPhoto[]; hour?: Hour }
  | { kind: "copy-day"; label: string; createdIds: string[] }
  | { kind: "copy-friend"; label: string; createdIds: string[]; targetDate: DateKey };

type BowelSheetState = { mode: "create"; hour: Hour; minute: number } | { mode: "edit"; entry: BowelEntry };

type CopyMoveRequest =
  | { kind: "entries"; mode: CopyMoveMode; entryIds: string[]; defaultHour: Hour | "keep"; label: string }
  | { kind: "hour"; mode: CopyMoveMode; sourceDate: DateKey; sourceHour: Hour; label: string }
  | { kind: "day"; mode: "copy"; sourceDate: DateKey; label: string };

const useSt = themedStyles((c) => ({
  pickerSheetBody: {
    padding: space.lg,
    gap: space.sm,
  },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  pickerRowActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  dayActionRow: {
    justifyContent: "flex-start",
    gap: space.md,
  },
  dayActionIconWrap: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  dayActionIconWrapDanger: {
    backgroundColor: c.dangerBg,
  },
  undoActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    gap: space.sm,
  },
  headerDateCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  headerDateRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  headerDateHeading: {
    flexShrink: 1,
  },
  todayChip: {
    minHeight: 26,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  bowelPillList: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  bowelPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 30,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  bowelDot: {
    width: 8,
    height: 8,
    borderRadius: radius.pill,
  },
  bowelFlagDot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: c.danger,
  },
  timelineWrap: {
    flex: 1,
    position: "relative",
  },
  inlineSummaryWrap: {
    paddingBottom: space.xs,
  },
  dayFlagFooter: {
    paddingTop: space.md,
    gap: space.xs,
  },
  dayFlagRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  dayFlagChip: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 34,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  dayFlagChipPartial: {
    borderColor: c.warning,
    backgroundColor: c.warningBg,
  },
  dayFlagChipFasting: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  dayFlagHint: {
    paddingHorizontal: space.xs,
  },
  floatingSummaryWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    paddingHorizontal: space.lg,
    paddingTop: 2,
    paddingBottom: space.xs,
    backgroundColor: c.page,
  },
  timelineContent: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: 112,
    gap: space.xs,
  },
  hourBlock: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
  },
  hourRail: {
    width: 48,
    paddingTop: 10,
    alignItems: "flex-end",
  },
  hourNowBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.xs,
    backgroundColor: c.primarySoft,
  },
  hourBody: {
    flex: 1,
    borderLeftWidth: 2,
    borderLeftColor: c.border,
    paddingLeft: space.md,
    paddingBottom: space.sm,
    gap: space.xs,
  },
  hourBodyActive: {
    borderLeftColor: c.primary,
  },
  emptyHourSlot: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: c.border,
    overflow: "hidden",
  },
  emptyHourTopRow: {
    minHeight: 38,
    paddingHorizontal: space.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  hourPopulatedHeader: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: c.page,
    paddingTop: 6,
    paddingBottom: 2,
    gap: space.xs,
  },
  hourTools: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  hourLocationPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: space.xs,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    maxWidth: 180,
    flexShrink: 1,
  },
  hourLocationPillTappable: {
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  hourMedalPin: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: space.xs,
    paddingVertical: 2,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  hourLocationText: {
    flexShrink: 1,
  },
  entryLocationRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  entryLocationFooter: {
    flexDirection: "row",
    alignItems: "center",
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  entryLocationPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: space.xs,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    maxWidth: "100%",
    flexShrink: 1,
  },
  entryLocationPillTappable: {
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  entryLocationText: {
    flexShrink: 1,
  },
  mealGroupPhotoThumbImage: {
    width: "100%",
    height: "100%",
  },
  mealGroupHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingTop: 2,
    minWidth: 0,
  },
  mealGroupHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    minWidth: 0,
  },
  mealGroupHeaderTappable: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: layout.touch,
    paddingVertical: 4,
    paddingLeft: 2,
    paddingRight: space.xs,
    borderRadius: radius.sm,
    minWidth: 0,
  },
  mealGroupHeaderSpaced: {
    marginTop: space.xs,
  },
  mealGroupPhotoThumb: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
    flexShrink: 0,
  },
  mealGroupPhotoTitle: {
    flex: 1,
    minWidth: 0,
  },
  mealGroupZoomCue: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
    paddingHorizontal: 5,
    paddingVertical: 3,
    borderRadius: radius.xs,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
  mealGroupTitle: {
    flexShrink: 1,
    minWidth: 0,
  },
  mealGroupLabelPill: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    flexShrink: 1,
    minWidth: 0,
  },
  miniIconBtn: {
    minWidth: 32,
    minHeight: 32,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  entryCard: {
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.xs,
  },
  entryCardMainRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  entryCardSelected: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  entryCardPlanned: {
    borderStyle: "dashed",
    borderColor: c.warning,
    backgroundColor: c.surface,
  },
  confirmHourBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: space.sm,
    minHeight: layout.touch,
    borderRadius: radius.pill,
    backgroundColor: c.successBg,
    borderWidth: 1,
    borderColor: c.success,
  },
  confirmItemBtn: {
    minWidth: layout.touch,
    minHeight: layout.touch,
    borderRadius: radius.pill,
    backgroundColor: c.successBg,
    borderWidth: 1,
    borderColor: c.success,
    alignItems: "center",
    justifyContent: "center",
  },
  entryInfo: {
    flex: 1,
    gap: 2,
  },
  entryThumb: {
    width: 38,
    height: 38,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceMuted,
    flexShrink: 0,
  },
  entryKcalCol: {
    alignItems: "flex-end",
    gap: 2,
  },
  macroMiniRow: {
    flexDirection: "row",
    gap: 6,
  },
  selectionBar: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    bottom: space.md,
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.primary,
    borderRadius: radius.lg,
    padding: space.sm,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  selectionLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    flexShrink: 1,
  },
  selectAllBtn: {
    minWidth: layout.touch,
    paddingHorizontal: space.sm,
  },
  selectionCount: {
    flexShrink: 1,
  },
  selectionActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    marginLeft: "auto",
  },
  expandRow: {
    alignItems: "center",
    paddingVertical: space.xs,
  },
  undoBar: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    bottom: space.md,
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.borderStrong,
    borderRadius: radius.lg,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
}));

function LocationPill({
  location,
  mapsUrl,
  onOpenMaps,
  variant,
}: {
  location: FoodEntryLocation;
  mapsUrl: string | null;
  onOpenMaps: (location: FoodEntryLocation) => void;
  variant: "hour" | "entry";
}) {
  const st = useSt();
  const mutedColor = variant === "hour" ? "textMuted" : "textSubtle";
  const pillStyle = variant === "hour" ? st.hourLocationPill : st.entryLocationPill;
  const tappableStyle = variant === "hour" ? st.hourLocationPillTappable : st.entryLocationPillTappable;
  const textStyle = variant === "hour" ? st.hourLocationText : st.entryLocationText;
  const content = (
    <>
      <Icon name="location" size={12} color={mapsUrl ? "primary" : mutedColor} />
      <Text
        variant="caption"
        color={mapsUrl ? "primary" : mutedColor}
        numberOfLines={1}
        ellipsizeMode="tail"
        style={textStyle}
      >
        {location.name}
      </Text>
      {mapsUrl ? <Icon name="externalLink" size={11} color="primary" /> : null}
    </>
  );

  if (mapsUrl) {
    return (
      <Tappable
        label={`Open ${location.name} in Google Maps`}
        onPress={() => onOpenMaps(location)}
        style={[pillStyle, tappableStyle]}
      >
        {content}
      </Tappable>
    );
  }
  return <View style={pillStyle}>{content}</View>;
}

function formatHeaderDate(key: DateKey, todayKey: DateKey): string {
  if (key === todayKey) return "Today";
  if (key === shiftDateKey(todayKey, -1)) return "Yesterday";
  if (key === shiftDateKey(todayKey, 1)) return "Tomorrow";
  return parseDateKey(key).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

export function TimelineScreen() {
  const st = useSt();
  const c = useColors();
  const authSession = useAuthSession();
  const friendsState = useFriendsStore();
  const isSignedIn = Boolean(authSession.sessionToken?.trim());
  const { state, selectedDate, todayDate: todayKey } = useFoodLog();
  const isFutureDay = selectedDate > todayKey;
  const { entries, savedMeals, hiddenMealSignatures } = state;

  const viewableFriends = useMemo(() => getViewableFriends(friendsState), [friendsState]);
  const [selectedFriendOwnerId, setSelectedFriendOwnerId] = useState<string | null>(null);
  const [lastSelectedFriend, setLastSelectedFriend] = useState<FriendMember | null>(null);
  const [friendDate, setFriendDate] = useState<DateKey>(todayKey);
  const [logPickerOpen, setLogPickerOpen] = useState(false);
  const [friendCopyReq, setFriendCopyReq] = useState<FriendCopyRequest | null>(null);

  const selectedFriend = useMemo<FriendMember | null>(() => {
    if (!isSignedIn || !selectedFriendOwnerId) return null;
    const live = friendsState.friends.find((f) => f.friendOwnerId === selectedFriendOwnerId);
    if (live) return live;
    if (lastSelectedFriend && lastSelectedFriend.friendOwnerId === selectedFriendOwnerId) {
      return { ...lastSelectedFriend, canViewTheirLog: false };
    }
    return null;
  }, [isSignedIn, friendsState.friends, selectedFriendOwnerId, lastSelectedFriend]);

  const selectedFriendId = selectedFriend?.friendOwnerId ?? null;
  const selectedFriendCanView = selectedFriend?.canViewTheirLog ?? false;

  useFocusEffect(
    useCallback(() => {
      if (isSignedIn) {
        void friendsActions.refreshFriends();
      }
    }, [isSignedIn]),
  );

  useFocusEffect(
    useCallback(() => {
      if (isSignedIn && selectedFriendId && selectedFriendCanView) {
        void friendsActions.fetchFriendFoodLog(selectedFriendId, friendDate);
      }
    }, [isSignedIn, selectedFriendId, selectedFriendCanView, friendDate]),
  );

  useFocusEffect(
    useCallback(
      () => () => {
        setSelectedFriendOwnerId(null);
        setLastSelectedFriend(null);
      },
      [],
    ),
  );

  const activeFriendLogEntry = selectedFriend
    ? friendsState.friendLogsByKey[friendLogCacheKey(selectedFriend.friendOwnerId, friendDate)]
    : undefined;
  const isViewingFriend = selectedFriend !== null;
  const showLogSwitcher = viewableFriends.length > 0 || isViewingFriend;
  const selectedDayTargets = useMemo(
    () => getTargetsForDate(selectedDate, state.targets),
    [selectedDate, state.targets],
  );
  const currentHour = clampHour(new Date().getHours());

  const [editingEntry, setEditingEntry] = useState<FoodEntry | null>(null);
  const [lightboxGallery, setLightboxGallery] = useState<{ photos: FoodPhoto[]; title?: string } | null>(null);
  const [bowelSheet, setBowelSheet] = useState<BowelSheetState | null>(null);
  const [mealDraft, setMealDraft] = useState<EditMealDraft | null>(null);
  const [sharingKey, setSharingKey] = useState<string | null>(null);
  const [shareMealBundleDraft, setShareMealBundleDraft] = useState<FrequentMealBundle | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [dayActionsOpen, setDayActionsOpen] = useState(false);
  const [hourActionsHour, setHourActionsHour] = useState<Hour | null>(null);
  const [hourLocationPicker, setHourLocationPicker] = useState<{
    hour: Hour;
    entryIds: string[];
    currentLocation?: FoodEntryLocation;
  } | null>(null);
  const [prevDayPickerHour, setPrevDayPickerHour] = useState<Hour | null>(null);
  const [prevSelectedDate, setPrevSelectedDate] = useState(selectedDate);
  if (selectedDate !== prevSelectedDate) {
    setPrevSelectedDate(selectedDate);
    if (selectedFriendOwnerId !== null) setSelectedFriendOwnerId(null);
    if (lastSelectedFriend !== null) setLastSelectedFriend(null);
    if (selectionMode) setSelectionMode(false);
    if (selectedIds.size > 0) setSelectedIds(new Set());
    if (dayActionsOpen) setDayActionsOpen(false);
    if (hourActionsHour !== null) setHourActionsHour(null);
    if (hourLocationPicker !== null) setHourLocationPicker(null);
    if (prevDayPickerHour !== null) setPrevDayPickerHour(null);
    if (bowelSheet !== null) setBowelSheet(null);
  }
  const [copyMoveReq, setCopyMoveReq] = useState<CopyMoveRequest | null>(null);
  const [macroGapOpen, setMacroGapOpen] = useState(false);
  const [mealInsightsSheet, setMealInsightsSheet] = useState<MealInsightsData | null>(null);
  const [showEarlyHours, setShowEarlyHours] = useState(false);
  const [showFloatingSummary, setShowFloatingSummary] = useState(false);
  const { undoItem: undoBanner, scheduleUndo: showUndoBanner, clearUndo } = useTimedUndo<UndoBanner>();
  const scheduleModalHandoff = useModalHandoff();
  const timelineScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const summaryHeightRef = useRef(120);

  const handleTimelineScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y;
    const threshold = Math.max(80, summaryHeightRef.current - 12);
    if (!showFloatingSummary && y >= threshold) {
      setShowFloatingSummary(true);
    } else if (showFloatingSummary && y < threshold - 16) {
      setShowFloatingSummary(false);
    }
  };

  const switchToDate = (date: DateKey) => {
    exitSelection();
    setShowFloatingSummary(false);
    timelineScrollRef.current?.scrollTo({ y: 0, animated: false });
    foodLogActions.setSelectedDate(date);
  };

  const deleteEntriesWithUndo = (
    entriesToDelete: readonly FoodEntry[],
    hour?: Hour,
    options?: { skipTrack?: boolean },
  ) => {
    if (entriesToDelete.length === 0) return;
    const snap = getFoodLogStateSnapshot();
    const { entries: liveEntries, photos } = prepareDeleteSnapshot(
      snap.entries,
      snap.foodPhotos,
      entriesToDelete.map((e) => e.id),
    );
    if (liveEntries.length === 0) return;
    foodLogActions.deleteEntries(liveEntries.map((e) => e.id));
    if (!options?.skipTrack) {
      track("food_entry_delete", { count: Math.min(100, liveEntries.length) });
    }
    showUndoBanner({ kind: "delete", entries: liveEntries, photos, hour });
  };

  const handleDeleteHour = (hour: Hour, items: readonly FoodEntry[], totalKcal: number, mealLabel?: string) => {
    if (items.length === 0) return;
    if (items.length === 1) {
      deleteEntriesWithUndo(items, hour);
      return;
    }
    confirmDestructiveAction({
      ...buildDeleteMealConfirmation({ hour, items, totalKcal, mealLabel }),
      onConfirm: () => deleteEntriesWithUndo(items, hour),
    });
  };

  const handleRepeatDay = (option: RepeatDayOption) => {
    // Guard against rapid double-taps before the empty-day card unmounts.
    if (entriesForDate(getFoodLogStateSnapshot(), selectedDate).length > 0) return;
    const createdIds = foodLogActions.copyDay(option.sourceDate, selectedDate);
    if (createdIds.length === 0) return;
    showUndoBanner({
      kind: "copy-day",
      label: `Copied ${createdIds.length} ${createdIds.length === 1 ? "item" : "items"} from ${option.shortSourceLabel}`,
      createdIds,
    });
  };

  const handleCopyInferredMeal = (suggestion: InferredMealCopySuggestion, meal: PreviousDayMealOption) => {
    // Guard against rapid double-taps before the empty-hour prompt unmounts.
    if (entriesForDate(getFoodLogStateSnapshot(), selectedDate).some((e) => e.hour === suggestion.targetHour)) {
      return;
    }
    const createdIds = foodLogActions.copyEntries(meal.entryIds, selectedDate, suggestion.targetHour);
    if (createdIds.length === 0) return;
    track("food_entry_add", {
      source: "repeat_day",
      item_count: Math.min(100, createdIds.length),
    });
    showUndoBanner({
      kind: "copy-day",
      label: `Copied ${createdIds.length} ${createdIds.length === 1 ? "item" : "items"} from ${suggestion.shortSourceLabel}`,
      createdIds,
    });
  };

  const { eaten: caloriesByDate, planned: plannedCaloriesByDate } = useMemo(
    () => dayCaloriesAndPlannedMaps(entries),
    [entries],
  );
  const dayEntries = useMemo(() => entriesForDate({ entries }, selectedDate), [entries, selectedDate]);
  const totals = useMemo(() => eatenMacros(dayEntries), [dayEntries]);
  const plannedTotals = useMemo(() => plannedMacros(dayEntries), [dayEntries]);
  const dayNutriScore = useMemo(() => {
    if (state.nutriScoreSystem === "off") return null;
    const eaten = dayEntries.filter((entry) => entry.status !== "planned");
    if (eaten.length === 0) return null;
    return computeMealNutriScore(aggregateMealNutriScoreInput(eaten), state.nutriScoreSystem);
  }, [dayEntries, state.nutriScoreSystem]);
  const byHour = useMemo(() => groupEntriesByHour(dayEntries), [dayEntries]);
  const foodPhotosById = useMemo(() => {
    const map = new Map<string, FoodPhoto>();
    for (const photo of state.foodPhotos) {
      map.set(photo.id, photo);
    }
    return map;
  }, [state.foodPhotos]);
  const bowelByHour = useMemo(() => {
    const map = new Map<Hour, BowelEntry[]>();
    if (!state.showBowelTracking) return map;
    const dayBowelEntries = bowelEntriesForDate(state, selectedDate);
    for (const entry of dayBowelEntries) {
      const list = map.get(entry.hour);
      if (list) list.push(entry);
      else map.set(entry.hour, [entry]);
    }
    return map;
  }, [state, selectedDate]);
  const dayGlycemic = useMemo(() => {
    if (!state.showGlycemicIndex) return null;
    const eaten = dayEntries.filter((entry) => entry.status !== "planned");
    if (eaten.length === 0) return null;
    const mealItems = toGlycemicMealItems(eaten, state.recents, state.customFoods);
    return computeDailyGlycemicSummary(mealItems);
  }, [dayEntries, state.showGlycemicIndex, state.recents, state.customFoods]);
  const openDayInsights =
    dayNutriScore || dayGlycemic
      ? () => {
          const meals: DailyGlycemicMealRow[] = [];
          if (dayGlycemic) {
            for (const [hour, hourEntries] of byHour.entries()) {
              const eatenInHour = hourEntries.filter((entry) => entry.status !== "planned");
              if (eatenInHour.length === 0) continue;
              const summary = computeMealGlycemicSummary(
                toGlycemicMealItems(eatenInHour, state.recents, state.customFoods),
              );
              const availableCarbs =
                summary?.totalAvailableCarbs ??
                Math.round(
                  eatenInHour.reduce(
                    (sum, entry) => sum + computeAvailableCarbs(entry.carbs, entry.fiber, entry.source),
                    0,
                  ) * 10,
                ) / 10;
              const label = eatenInHour.find((e) => e.mealLabel)?.mealLabel;
              meals.push({
                key: `${selectedDate}-${hour}`,
                title: label ? `${label} · ${formatHour(hour)}` : `${formatHour(hour)} meal`,
                hour,
                availableCarbs,
                summary,
              });
            }
          }
          setMealInsightsSheet({
            mode: "daily",
            title: `${formatHeaderDate(selectedDate, todayKey)} · Day Summary`,
            macros: {
              kcal: totals.kcal,
              protein: totals.protein,
              fat: totals.fat,
              carbs: totals.carbs,
              ...(totals.fiber !== undefined ? { fiber: totals.fiber } : {}),
            },
            nutriScore: dayNutriScore,
            glycemic: dayGlycemic,
            meals,
          });
        }
      : undefined;
  const frequentMeals = useMemo(
    () => extractFrequentMeals({ entries, savedMeals, hiddenMealSignatures }, 5),
    [entries, savedMeals, hiddenMealSignatures],
  );
  const repeatDayOptions = useMemo(
    () => getRepeatDayOptions({ entries }, selectedDate, todayKey),
    [entries, selectedDate, todayKey],
  );

  const visibleHours = useMemo<Hour[]>(() => {
    const start = state.showAllHours || showEarlyHours ? 0 : state.timelineStartHour;
    const end = state.showAllHours ? 23 : state.timelineEndHour;
    const set = new Set<Hour>();
    for (let h = start; h <= end; h += 1) set.add(h as Hour);
    // Always display any hour that has logged foods or bowel entries so nothing is ever hidden.
    for (const h of byHour.keys()) set.add(h);
    for (const h of bowelByHour.keys()) set.add(h);
    return Array.from(set).sort((a, b) => a - b);
  }, [state.showAllHours, state.timelineStartHour, state.timelineEndHour, showEarlyHours, byHour, bowelByHour]);

  const dayEntryIds = useMemo(() => {
    const ids: string[] = [];
    for (const entries of byHour.values()) {
      for (const entry of entries) ids.push(entry.id);
    }
    return ids;
  }, [byHour]);

  const selectedDayIds = useMemo(() => getSelectedDayIds(dayEntryIds, selectedIds), [dayEntryIds, selectedIds]);
  const allSelected = useMemo(() => areAllDayEntriesSelected(dayEntryIds, selectedIds), [dayEntryIds, selectedIds]);

  const hasEntriesToday = byHour.size > 0;
  const activeDayFlag: DayLogFlag | null = state.dayFlags[selectedDate] ?? null;
  const inferredMealCopyByHour = useMemo(
    () =>
      getInferredMealCopySuggestions({ entries }, selectedDate, todayKey, {
        isFastingDay: activeDayFlag === "fasting",
      }),
    [entries, selectedDate, todayKey, activeDayFlag],
  );

  const toggleDayFlag = (flag: DayLogFlag) => {
    foodLogActions.setDayFlag(selectedDate, activeDayFlag === flag ? null : flag);
  };

  const openNewBowelSheet = () => {
    if (selectedDate === todayKey) {
      const now = new Date();
      setBowelSheet({ mode: "create", hour: clampHour(now.getHours()), minute: now.getMinutes() });
    } else {
      setBowelSheet({ mode: "create", hour: 12 as Hour, minute: 0 });
    }
  };

  const handleSaveBowel = (input: BowelLogSheetSaveInput, editingId?: string) => {
    if (editingId) {
      foodLogActions.updateBowelEntry(editingId, {
        date: input.date,
        hour: input.hour,
        minute: input.minute,
        bristolType: input.bristolType,
        volume: input.volume,
        urgency: input.urgency,
        symptoms: input.symptoms,
        blood: input.blood,
        mucus: input.mucus,
        note: input.note,
      });
    } else {
      foodLogActions.logBowelEntry(input);
    }
  };

  const handleShareBundle = async (bundle: FrequentMealBundle, shareKey: string) => {
    if (bundle.items.length > SHARE_MAX_ITEMS) {
      Alert.alert("Too many items to share", `You can share up to ${SHARE_MAX_ITEMS} items at a time.`);
      return;
    }
    const clampedTitle = clampShareTitle(bundle.title);
    const safeBundle = clampedTitle && clampedTitle !== bundle.title ? { ...bundle, title: clampedTitle } : bundle;
    if (shouldOpenShareMealSheet({ isSignedIn, friendsCount: friendsState.friends.length })) {
      void friendsActions.refreshFriends();
      setShareMealBundleDraft(safeBundle);
      return;
    }
    if (sharingKey !== null) return;
    setSharingKey(shareKey);
    try {
      await shareMealBundle(safeBundle);
    } catch (err) {
      Alert.alert("Could not share meal", err instanceof Error ? err.message : "Please check your connection.");
    } finally {
      setSharingKey(null);
    }
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds((prev) => toggleSelectAllDayEntries(dayEntryIds, prev));
  };

  const exitSelection = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  };

  const handleCopyMoveConfirm = (mode: CopyMoveMode, targetDate: DateKey, targetHour: Hour | "keep") => {
    if (!copyMoveReq) return;
    if (copyMoveReq.kind === "entries") {
      if (mode === "move") {
        foodLogActions.moveEntries(copyMoveReq.entryIds, targetDate, targetHour);
      } else {
        foodLogActions.copyEntries(copyMoveReq.entryIds, targetDate, targetHour);
      }
      exitSelection();
      return;
    }
    if (copyMoveReq.kind === "hour") {
      const resolvedHour = targetHour === "keep" ? copyMoveReq.sourceHour : targetHour;
      if (mode === "move") {
        foodLogActions.moveHour(copyMoveReq.sourceDate, copyMoveReq.sourceHour, targetDate, resolvedHour);
      } else {
        foodLogActions.copyHour(copyMoveReq.sourceDate, copyMoveReq.sourceHour, targetDate, resolvedHour);
      }
      return;
    }
    if (copyMoveReq.kind === "day") {
      foodLogActions.copyDay(copyMoveReq.sourceDate, targetDate);
    }
  };

  const selectFriendLog = (friendOwnerId: string | null) => {
    if (friendOwnerId === selectedFriendOwnerId) return;
    exitSelection();
    setHourActionsHour(null);
    setShowFloatingSummary(false);
    setSelectedFriendOwnerId(friendOwnerId);
    if (friendOwnerId !== null) {
      setFriendDate(todayKey);
      const match = friendsState.friends.find((f) => f.friendOwnerId === friendOwnerId) ?? null;
      setLastSelectedFriend(match);
    } else {
      setLastSelectedFriend(null);
    }
  };

  const computeHourMetrics = useCallback(
    (hour: Hour, items: FoodEntry[]) => {
      const hourTotals = sumMacros(items);
      const hourNutriScore =
        state.nutriScoreSystem !== "off"
          ? computeMealNutriScore(aggregateMealNutriScoreInput(items), state.nutriScoreSystem)
          : null;
      const hasHealthProfilesActive = hasActiveHealthPreferences(state.healthPreferences);
      const computedHourGlycemic =
        state.showGlycemicIndex || hasHealthProfilesActive
          ? computeMealGlycemicSummary(toGlycemicMealItems(items, state.recents, state.customFoods))
          : null;
      const hourGlycemic = state.showGlycemicIndex ? computedHourGlycemic : null;
      const hourHealthSummary = hasHealthProfilesActive
        ? evaluateMealHealthForItems({
            items,
            preferences: state.healthPreferences,
            mealGlycemic: computedHourGlycemic,
            recents: state.recents,
            customFoods: state.customFoods,
          })
        : null;
      const hourMealLabel = items.find((e) => e.mealLabel)?.mealLabel;
      const hourScoreTitle = hourMealLabel ? `${hourMealLabel} · ${formatHour(hour)}` : `${formatHour(hour)} meal`;
      return {
        hourTotals,
        hourNutriScore,
        hourGlycemic,
        hourHealthSummary,
        hourMealLabel,
        hourScoreTitle,
      };
    },
    [state.nutriScoreSystem, state.healthPreferences, state.showGlycemicIndex, state.recents, state.customFoods],
  );

  const openMealInsightsForHour = (metrics: ReturnType<typeof computeHourMetrics>, initialTab: HealthTabKey) =>
    setMealInsightsSheet({
      mode: "meal",
      title: metrics.hourScoreTitle,
      macros: {
        kcal: metrics.hourTotals.kcal,
        protein: metrics.hourTotals.protein,
        fat: metrics.hourTotals.fat,
        carbs: metrics.hourTotals.carbs,
        ...(metrics.hourTotals.fiber !== undefined ? { fiber: metrics.hourTotals.fiber } : {}),
      },
      nutriScore: metrics.hourNutriScore,
      glycemic: metrics.hourGlycemic,
      healthSummary: metrics.hourHealthSummary,
      initialTab,
    });

  const hourActionsItems = useMemo(
    () => (hourActionsHour !== null ? (byHour.get(hourActionsHour) ?? []) : []),
    [byHour, hourActionsHour],
  );
  if (hourActionsHour !== null && hourActionsItems.length === 0) {
    setHourActionsHour(null);
  }

  const hourActionsData = useMemo(() => {
    if (hourActionsHour === null || hourActionsItems.length === 0) return null;
    const bundle = buildMealBundleFromEntries(hourActionsItems, selectedDate, hourActionsHour, state.savedMeals);
    const metrics = computeHourMetrics(hourActionsHour, hourActionsItems);
    const hasInsights = Boolean(metrics.hourNutriScore || metrics.hourGlycemic || metrics.hourHealthSummary);
    const insightsTab: "primary" | "health" = metrics.hourNutriScore || metrics.hourGlycemic ? "primary" : "health";
    const locationDisplay = resolveHourLocationDisplay(hourActionsItems);
    const hasAnyLocation = hourActionsItems.some((e) => Boolean(e.location));
    const sharedLocation = locationDisplay.headerLocation;
    const actions = buildHourActionItems({
      hour: hourActionsHour,
      itemCount: hourActionsItems.length,
      isSavedMeal: bundle.saved,
      hasInsights,
      insightsTab,
      hasAnyLocation,
      sharedLocationName: sharedLocation?.name ?? null,
    });
    return { hour: hourActionsHour, items: hourActionsItems, bundle, metrics, actions, sharedLocation };
  }, [hourActionsHour, hourActionsItems, selectedDate, state.savedMeals, computeHourMetrics]);

  const openLocationInGoogleMaps = (location: FoodEntryLocation) => {
    const url = buildGoogleMapsLocationUrl(location);
    if (!url) return;
    void Linking.openURL(url).catch(() => {});
  };

  const handleHourAction = (item: HourActionItem) => {
    if (!hourActionsData) return;
    const { hour, items, bundle, metrics, sharedLocation } = hourActionsData;
    setHourActionsHour(null);
    switch (item.id) {
      case "remove-location":
        foodLogActions.setEntriesLocation(
          items.map((e) => e.id),
          undefined,
        );
        return;
      case "share":
        scheduleModalHandoff(() => void handleShareBundle(bundle, `hour:${hour}`));
        return;
      case "save-meal":
        scheduleModalHandoff(() => setMealDraft({ kind: "bundle", bundle }));
        return;
      case "copy-move":
        scheduleModalHandoff(() =>
          setCopyMoveReq({
            kind: "hour",
            mode: "copy",
            sourceDate: selectedDate,
            sourceHour: hour,
            label: `${formatHour(hour)} (${items.length} ${items.length === 1 ? "item" : "items"})`,
          }),
        );
        return;
      case "insights":
        scheduleModalHandoff(() => openMealInsightsForHour(metrics, item.initialTab));
        return;
      case "change-location":
        scheduleModalHandoff(() =>
          setHourLocationPicker({
            hour,
            entryIds: items.map((e) => e.id),
            ...(sharedLocation ? { currentLocation: sharedLocation } : {}),
          }),
        );
        return;
      case "delete":
        scheduleModalHandoff(() => handleDeleteHour(hour, items, metrics.hourTotals.kcal, metrics.hourMealLabel));
        return;
    }
  };

  const dayActionItems = useMemo(
    () =>
      buildDayActionItems({
        hasEntriesToday,
        selectedDate,
        showBowelTracking: state.showBowelTracking,
        viewableFriends,
      }),
    [hasEntriesToday, selectedDate, state.showBowelTracking, viewableFriends],
  );

  const handleDayAction = (item: DayActionItem) => {
    setDayActionsOpen(false);
    switch (item.id) {
      case "macro-gap":
        setMacroGapOpen(true);
        return;
      case "select":
        setSelectionMode(true);
        return;
      case "copy-day":
        setCopyMoveReq({
          kind: "day",
          mode: "copy",
          sourceDate: selectedDate,
          label: `all items from ${selectedDate}`,
        });
        return;
      case "bowel":
        openNewBowelSheet();
        return;
      case "switch-log":
        if (item.mode === "direct") {
          selectFriendLog(item.friendOwnerId);
        } else {
          setLogPickerOpen(true);
        }
        return;
    }
  };

  const handleFriendCopyConfirm = (copiedEntries: FoodEntry[], targetDate: DateKey, targetHour?: Hour) => {
    const createdIds = foodLogActions.addCopiedEntries(copiedEntries);
    if (createdIds.length === 0) return;
    showUndoBanner({
      kind: "copy-friend",
      label: formatFriendCopyToast({
        count: createdIds.length,
        targetDate,
        todayDate: todayKey,
        targetHour,
      }),
      createdIds,
      targetDate,
    });
  };

  return (
    <Screen>
      {selectedFriend ? (
        <FriendLogView
          friend={selectedFriend}
          date={friendDate}
          todayDate={todayKey}
          logEntry={activeFriendLogEntry}
          onOpenLogPicker={
            canSwitchFromFriendLog(viewableFriends, selectedFriend.friendOwnerId)
              ? () => setLogPickerOpen(true)
              : undefined
          }
          onChangeDate={setFriendDate}
          onBackToMyLog={() => selectFriendLog(null)}
          onCopyRequest={setFriendCopyReq}
        />
      ) : (
        <>
          <View style={st.header}>
            <View style={st.headerDateCol}>
              <View style={st.headerDateRow}>
                <Heading level={2} numberOfLines={1} style={st.headerDateHeading}>
                  {formatHeaderDate(selectedDate, todayKey)}
                </Heading>
                {selectedDate !== todayKey ? (
                  <Tappable
                    label="Jump to today"
                    onPress={() => switchToDate(todayKey)}
                    hitSlop={8}
                    style={st.todayChip}
                  >
                    <Text variant="caption" color="primary">
                      Today
                    </Text>
                  </Tappable>
                ) : null}
              </View>
              <Text variant="caption" color="textMuted" tabular>
                {selectedDate}
              </Text>
            </View>

            <View style={st.headerActions}>
              {selectionMode ? (
                <Button title="Done" variant="primary" size="sm" onPress={exitSelection} />
              ) : (
                <>
                  <IconButton
                    icon="calendar"
                    label="Open full calorie calendar"
                    variant="surface"
                    size={18}
                    onPress={() => router.push("/calendar")}
                  />
                  <IconButton
                    icon="dots"
                    label="Day actions"
                    variant="surface"
                    size={18}
                    onPress={() => setDayActionsOpen(true)}
                  />
                </>
              )}
            </View>
          </View>

          <DayScrollbar
            selectedDate={selectedDate}
            todayDate={todayKey}
            caloriesByDate={caloriesByDate}
            plannedCaloriesByDate={plannedCaloriesByDate}
            targets={state.targets}
            onSelectDate={switchToDate}
          />

          <View style={st.timelineWrap}>
            <ScrollView
              ref={timelineScrollRef}
              contentContainerStyle={st.timelineContent}
              onScroll={handleTimelineScroll}
              scrollEventThrottle={16}
            >
              <View
                style={st.inlineSummaryWrap}
                onLayout={(e) => {
                  summaryHeightRef.current = e.nativeEvent.layout.height;
                }}
              >
                <MacroSummaryCard
                  totals={totals}
                  planned={plannedTotals}
                  targets={selectedDayTargets}
                  nutriScore={dayNutriScore}
                  onNutriScorePress={openDayInsights}
                  dailyGlycemic={dayGlycemic}
                  onPressDailyGlycemic={openDayInsights}
                />
              </View>
              {!hasEntriesToday && activeDayFlag !== "fasting" && repeatDayOptions.length > 0 ? (
                <RepeatDayCard options={repeatDayOptions} onRepeat={handleRepeatDay} />
              ) : null}
              {!hasEntriesToday && activeDayFlag !== "fasting" && frequentMeals.length > 0 ? (
                <FrequentMealsCard
                  bundles={frequentMeals}
                  onPlanBundle={(bundle) => foodLogActions.planMealBundle({ date: selectedDate, bundle })}
                  onPlanAll={() => {
                    const usedSlots = new Set<string>();
                    for (const bundle of frequentMeals) {
                      if (usedSlots.has(bundle.title)) continue;
                      usedSlots.add(bundle.title);
                      foodLogActions.planMealBundle({ date: selectedDate, bundle });
                    }
                  }}
                />
              ) : null}
              {!state.showAllHours && !showEarlyHours && state.timelineStartHour > 0 ? (
                <View style={st.expandRow}>
                  <Button
                    title={`Show 00:00 – ${formatHour((state.timelineStartHour - 1) as Hour)}`}
                    variant="ghost"
                    size="sm"
                    onPress={() => setShowEarlyHours(true)}
                  />
                </View>
              ) : null}

              {visibleHours.map((hour) => {
                const items = byHour.get(hour) ?? [];
                const bowelItems = bowelByHour.get(hour) ?? [];
                const hourMetrics = items.length > 0 ? computeHourMetrics(hour, items) : null;
                const hourTotals = hourMetrics?.hourTotals ?? null;
                const hourNutriScore = hourMetrics?.hourNutriScore ?? null;
                const hourGlycemic = hourMetrics?.hourGlycemic ?? null;
                const hourMealLabel = hourMetrics?.hourMealLabel;
                const hourScoreTitle = hourMetrics?.hourScoreTitle ?? `${formatHour(hour)} meal`;
                const openHourInsights = (initialTab: HealthTabKey) => {
                  if (hourMetrics) openMealInsightsForHour(hourMetrics, initialTab);
                };
                const plannedInHour = items.filter((e) => e.status === "planned");
                const hourPhotos: FoodPhoto[] = [];
                if (items.length > 0 && foodPhotosById.size > 0) {
                  const seenPhotoIds = new Set<string>();
                  for (const entry of items) {
                    if (!entry.photoId || seenPhotoIds.has(entry.photoId)) continue;
                    const photo = foodPhotosById.get(entry.photoId);
                    if (photo) {
                      seenPhotoIds.add(entry.photoId);
                      hourPhotos.push(photo);
                    }
                  }
                }
                const hourGroups = items.length > 0 ? groupHourEntriesByMealLabel(items) : [];
                const photosByGroupKey = groupHourPhotosByMealGroup(hourGroups, hourPhotos);
                const hourLocationDisplay = resolveHourLocationDisplay(items);
                const hourMedalAward =
                  state.showMealMedals && items.length > 0
                    ? findMealMedalAwardForSlot(state.mealMedals.awards, selectedDate, hour)
                    : null;
                const hourMedalDef = hourMedalAward ? getMedalDefinition(hourMedalAward.medalId) : null;
                const hourMedalDisplay = hourMedalAward
                  ? getSeasonalMedalDisplay(hourMedalAward.medalId, hourMedalAward.seasonKey)
                  : null;
                const hourMedalPatina = hourMedalAward ? getSeasonPatina(hourMedalAward.seasonKey) : null;
                const isCurrentHour = selectedDate === todayKey && hour === currentHour;
                const inferredCopySuggestion =
                  !selectionMode && items.length === 0 ? inferredMealCopyByHour.get(hour) : undefined;

                return (
                  <View key={hour} style={st.hourBlock}>
                    <View style={st.hourRail}>
                      <View style={isCurrentHour ? st.hourNowBadge : null}>
                        <Text variant="smallStrong" color={isCurrentHour ? "primary" : "textMuted"} tabular>
                          {formatHour(hour)}
                        </Text>
                      </View>
                    </View>

                    <View
                      style={[
                        st.hourBody,
                        items.length > 0 || bowelItems.length > 0 || isCurrentHour ? st.hourBodyActive : null,
                      ]}
                    >
                      {items.length === 0 ? (
                        <View style={st.emptyHourSlot}>
                          <Tappable
                            label={`Add food at ${formatHour(hour)}`}
                            onPress={() => openAddFoodModal(selectedDate, hour)}
                            style={st.emptyHourTopRow}
                          >
                            <Text variant="small" color="textSubtle">
                              Tap to log at {formatHour(hour)}
                            </Text>
                            <Icon name="plus" size={16} color="textSubtle" />
                          </Tappable>
                          {inferredCopySuggestion ? (
                            <InferredMealCopyPrompt
                              suggestion={inferredCopySuggestion}
                              onCopyMeal={handleCopyInferredMeal}
                              onOpenPicker={(suggestion) => setPrevDayPickerHour(suggestion.targetHour)}
                            />
                          ) : null}
                        </View>
                      ) : (
                        <>
                          <SwipeToDeleteRow
                            key={`${selectedDate}-${hour}`}
                            itemLabel={hourScoreTitle}
                            cornerRadius={radius.sm}
                            disabled={selectionMode}
                            dismissOnDelete={items.length <= 1}
                            onDelete={() => handleDeleteHour(hour, items, hourTotals?.kcal ?? 0, hourMealLabel)}
                          >
                            <View style={st.hourPopulatedHeader}>
                              <View
                                style={{
                                  flexDirection: "row",
                                  alignItems: "center",
                                  gap: space.xs,
                                  flexWrap: "wrap",
                                  flexGrow: 1,
                                  flexShrink: 1,
                                }}
                              >
                                <Badge
                                  label={`${formatKcal(hourTotals?.kcal ?? 0)} kcal`}
                                  tone={plannedInHour.length === items.length ? "warning" : "primary"}
                                />
                                {hourMedalAward && hourMedalDef && hourMedalDisplay && hourMedalPatina ? (
                                  <Tappable
                                    label={`View ${hourMedalDisplay.name} medal`}
                                    disabled={selectionMode}
                                    onPress={() => mealMedalsUiActions.openMedalReveal(hourMedalAward.id)}
                                    style={st.hourMedalPin}
                                  >
                                    <MedalArtwork
                                      shape={hourMedalDef.shape}
                                      tier={hourMedalAward.tier}
                                      patina={hourMedalPatina.id}
                                      icon={hourMedalDisplay.icon}
                                      isRare={hourMedalAward.rarity === "rare"}
                                      size={18}
                                    />
                                    <Text variant="caption" color="primary" numberOfLines={1}>
                                      {hourMedalDisplay.name}
                                    </Text>
                                  </Tappable>
                                ) : null}
                                {hourLocationDisplay.headerLocation ? (
                                  <LocationPill
                                    location={hourLocationDisplay.headerLocation}
                                    mapsUrl={
                                      !selectionMode
                                        ? buildGoogleMapsLocationUrl(hourLocationDisplay.headerLocation)
                                        : null
                                    }
                                    onOpenMaps={openLocationInGoogleMaps}
                                    variant="hour"
                                  />
                                ) : null}
                                {hourNutriScore ? (
                                  <NutriScoreBadge
                                    grade={hourNutriScore.grade}
                                    isEstimated={hourNutriScore.isEstimated}
                                    size="sm"
                                    onPress={selectionMode ? undefined : () => openHourInsights("primary")}
                                  />
                                ) : null}
                                {hourGlycemic ? (
                                  <GlycemicPill
                                    kind="gl"
                                    value={hourGlycemic.mealGL}
                                    band={hourGlycemic.glBand}
                                    isEstimated={hourGlycemic.isEstimated}
                                    size="sm"
                                    onPress={selectionMode ? undefined : () => openHourInsights("primary")}
                                  />
                                ) : null}
                                <Text variant="caption" color="textMuted" tabular>
                                  P {formatGrams(hourTotals?.protein ?? 0)} · F {formatGrams(hourTotals?.fat ?? 0)} · C{" "}
                                  {formatGrams(hourTotals?.carbs ?? 0)}
                                  {(hourTotals?.fiber ?? 0) > 0 ? ` · Fi ${formatGrams(hourTotals?.fiber ?? 0)}g` : ""}
                                  {state.showAlcohol && (hourTotals?.alcohol ?? 0) > 0
                                    ? ` · Alc ${roundMacro(hourTotals?.alcohol ?? 0)}g`
                                    : ""}
                                </Text>
                              </View>

                              {!selectionMode ? (
                                <View style={st.hourTools}>
                                  {plannedInHour.length > 0 && !isFutureDay ? (
                                    <Tappable
                                      label={`Mark ${plannedInHour.length} planned items eaten at ${formatHour(hour)}`}
                                      onPress={() => foodLogActions.confirmHourEaten(selectedDate, hour)}
                                      style={st.confirmHourBtn}
                                    >
                                      <Icon name="check" size={15} color="success" />
                                      <Text variant="caption" color="success">
                                        Eaten
                                      </Text>
                                    </Tappable>
                                  ) : null}
                                  <Tappable
                                    label={`More actions for ${formatHour(hour)}`}
                                    onPress={() => setHourActionsHour(hour)}
                                    style={st.miniIconBtn}
                                  >
                                    <Icon name="dots" size={16} color="textMuted" />
                                  </Tappable>
                                  <Tappable
                                    label={`Add food to ${formatHour(hour)}`}
                                    onPress={() => openAddFoodModal(selectedDate, hour)}
                                    style={st.miniIconBtn}
                                  >
                                    <Icon name="plus" size={16} color="primary" />
                                  </Tappable>
                                </View>
                              ) : null}
                            </View>
                          </SwipeToDeleteRow>

                          {hourGroups.map((group, groupIndex) => {
                            const groupPhotos = photosByGroupKey[group.key] ?? [];
                            const headerPhoto = groupPhotos[0];
                            const handleShareGroup = () => {
                              if (!group.mealLabel) return;
                              const groupBundle = buildMealBundleFromEntries(
                                group.entries,
                                selectedDate,
                                hour,
                                state.savedMeals,
                                {
                                  bundleId: `group-${selectedDate}-${hour}-${group.key}`,
                                  titleOverride: group.mealLabel,
                                },
                              );
                              void handleShareBundle(groupBundle, `group:${hour}:${group.key}`);
                            };
                            const groupShareButton =
                              group.mealLabel && !selectionMode ? (
                                <Tappable
                                  label={`Share ${group.mealLabel}`}
                                  disabled={sharingKey !== null}
                                  onPress={handleShareGroup}
                                  style={st.miniIconBtn}
                                >
                                  <Icon name="share" size={16} color="textMuted" />
                                </Tappable>
                              ) : null;
                            return (
                              <Fragment key={group.key}>
                                {group.mealLabel ? (
                                  headerPhoto ? (
                                    <View
                                      style={[st.mealGroupHeaderRow, groupIndex > 0 ? st.mealGroupHeaderSpaced : null]}
                                    >
                                      <Tappable
                                        label={
                                          selectionMode
                                            ? group.mealLabel
                                            : groupPhotos.length > 1
                                              ? `View ${groupPhotos.length} meal photos for ${group.mealLabel}`
                                              : `View meal photo for ${group.mealLabel}`
                                        }
                                        hint={
                                          selectionMode
                                            ? undefined
                                            : groupPhotos.length > 1
                                              ? "Opens swipeable meal photo gallery"
                                              : "Opens full-size meal photo"
                                        }
                                        disabled={selectionMode}
                                        onPress={() =>
                                          setLightboxGallery({ photos: groupPhotos, title: group.mealLabel })
                                        }
                                        style={st.mealGroupHeaderTappable}
                                      >
                                        <View style={st.mealGroupPhotoThumb}>
                                          <Image
                                            source={{ uri: toJpegDataUri(headerPhoto.imageBase64) }}
                                            style={st.mealGroupPhotoThumbImage}
                                            resizeMode="cover"
                                          />
                                        </View>
                                        <Text
                                          variant="smallStrong"
                                          color="text"
                                          numberOfLines={1}
                                          ellipsizeMode="tail"
                                          style={st.mealGroupPhotoTitle}
                                        >
                                          {group.mealLabel}
                                        </Text>
                                        {!selectionMode ? (
                                          <View style={st.mealGroupZoomCue}>
                                            <Icon name="image" size={14} color="textMuted" />
                                            {groupPhotos.length > 1 ? (
                                              <Text variant="caption" color="textMuted" tabular>
                                                {groupPhotos.length}
                                              </Text>
                                            ) : null}
                                            <Icon name="chevronRight" size={14} color="textMuted" />
                                          </View>
                                        ) : null}
                                      </Tappable>
                                      {groupShareButton}
                                    </View>
                                  ) : (
                                    <View
                                      style={[st.mealGroupHeader, groupIndex > 0 ? st.mealGroupHeaderSpaced : null]}
                                    >
                                      <View style={st.mealGroupLabelPill}>
                                        <Text
                                          variant="caption"
                                          color="textMuted"
                                          numberOfLines={1}
                                          ellipsizeMode="tail"
                                          style={st.mealGroupTitle}
                                        >
                                          {group.mealLabel}
                                        </Text>
                                      </View>
                                      {groupShareButton}
                                    </View>
                                  )
                                ) : null}
                                {group.entries.map((entry) => {
                                  const isChecked = selectedIds.has(entry.id);
                                  const isPlanned = entry.status === "planned";
                                  const entryNutriScore = computeEntryNutriScore(
                                    entry,
                                    state.nutriScoreSystem,
                                    state.recents,
                                    state.customFoods,
                                  );
                                  return (
                                    <SwipeToDeleteRow
                                      key={entry.id}
                                      itemLabel={entry.name}
                                      disabled={selectionMode}
                                      onDelete={() => deleteEntriesWithUndo([entry])}
                                    >
                                      <View
                                        style={[
                                          st.entryCard,
                                          isPlanned ? st.entryCardPlanned : null,
                                          isChecked ? st.entryCardSelected : null,
                                        ]}
                                      >
                                        <View style={st.entryCardMainRow}>
                                          <Tappable
                                            label={`${entry.name}, ${entry.kcal} calories${entryNutriScore ? `, Nutri-Score ${entryNutriScore.grade}${entryNutriScore.isEstimated ? " (estimated)" : ""}` : ""}${isPlanned ? ", planned" : ""}`}
                                            selected={isChecked}
                                            onPress={() => {
                                              if (selectionMode) toggleSelectId(entry.id);
                                              else setEditingEntry(entry);
                                            }}
                                            onLongPress={() => {
                                              setSelectionMode(true);
                                              setSelectedIds((prev) => new Set(prev).add(entry.id));
                                            }}
                                            style={{
                                              flex: 1,
                                              flexDirection: "row",
                                              alignItems: "center",
                                              gap: space.sm,
                                            }}
                                          >
                                            {selectionMode ? (
                                              <Icon
                                                name={isChecked ? "checkCircle" : "circleOutline"}
                                                size={20}
                                                color={isChecked ? "primary" : "textSubtle"}
                                              />
                                            ) : null}
                                            {entry.source !== "quick-add"
                                              ? (() => {
                                                  const thumb = getFoodConceptImageForFood({
                                                    id: entry.foodId,
                                                    name: entry.name,
                                                  });
                                                  return thumb ? (
                                                    <Image source={thumb} resizeMode="cover" style={st.entryThumb} />
                                                  ) : null;
                                                })()
                                              : null}
                                            <View style={st.entryInfo}>
                                              <View
                                                style={{
                                                  flexDirection: "row",
                                                  alignItems: "center",
                                                  gap: space.xs,
                                                  flexWrap: "wrap",
                                                }}
                                              >
                                                <Text
                                                  variant="bodyStrong"
                                                  color={isPlanned ? "textMuted" : "text"}
                                                  numberOfLines={1}
                                                  style={{ flexShrink: 1 }}
                                                >
                                                  {entry.name}
                                                </Text>
                                                {entryNutriScore ? (
                                                  <NutriScoreBadge
                                                    grade={entryNutriScore.grade}
                                                    isEstimated={entryNutriScore.isEstimated}
                                                    size="sm"
                                                    accessibilityLabel={`Food Nutri-Score ${entryNutriScore.grade}${entryNutriScore.isEstimated ? " (estimated)" : ""}`}
                                                  />
                                                ) : null}
                                                {isPlanned ? <Badge label="Planned" tone="warning" /> : null}
                                              </View>
                                              <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                                                {entry.brand ? `${entry.brand} · ` : ""}
                                                {entry.source === "quick-add"
                                                  ? "Quick Add"
                                                  : formatAmountLabel(
                                                      entry.amount,
                                                      entry.servingLabel,
                                                      entry.totalGrams,
                                                    )}
                                              </Text>
                                              {hourLocationDisplay.showPerEntryLocation &&
                                              entry.location &&
                                              (selectionMode || buildGoogleMapsLocationUrl(entry.location) === null) ? (
                                                <View style={st.entryLocationRow}>
                                                  <Icon name="location" size={12} color="textSubtle" />
                                                  <Text
                                                    variant="caption"
                                                    color="textSubtle"
                                                    numberOfLines={1}
                                                    ellipsizeMode="tail"
                                                    style={st.entryLocationText}
                                                  >
                                                    {entry.location.name}
                                                  </Text>
                                                </View>
                                              ) : null}
                                            </View>
                                            <View style={st.entryKcalCol}>
                                              <Text
                                                variant="bodyStrong"
                                                color={isPlanned ? "textMuted" : "text"}
                                                tabular
                                              >
                                                {formatKcal(entry.kcal)} kcal
                                              </Text>
                                              <View style={st.macroMiniRow}>
                                                <Text variant="caption" color="protein" tabular>
                                                  P{formatGrams(entry.protein)}
                                                </Text>
                                                <Text variant="caption" color="fat" tabular>
                                                  F{formatGrams(entry.fat)}
                                                </Text>
                                                <Text variant="caption" color="carbs" tabular>
                                                  C{formatGrams(entry.carbs)}
                                                </Text>
                                                {entry.fiber !== undefined && entry.fiber > 0 ? (
                                                  <Text variant="caption" color="fiber" tabular>
                                                    Fi{formatGrams(entry.fiber)}
                                                  </Text>
                                                ) : null}
                                                {state.showAlcohol &&
                                                entry.alcohol !== undefined &&
                                                entry.alcohol > 0 ? (
                                                  <Text variant="caption" color="alcohol" tabular>
                                                    Alc {roundMacro(entry.alcohol)}g
                                                  </Text>
                                                ) : null}
                                              </View>
                                            </View>
                                          </Tappable>
                                          {isPlanned && !isFutureDay && !selectionMode ? (
                                            <Tappable
                                              label={`Mark ${entry.name} eaten`}
                                              onPress={() => foodLogActions.confirmEntriesEaten([entry.id])}
                                              style={st.confirmItemBtn}
                                            >
                                              <Icon name="check" size={18} color="success" />
                                            </Tappable>
                                          ) : null}
                                        </View>
                                        {hourLocationDisplay.showPerEntryLocation && entry.location && !selectionMode
                                          ? (() => {
                                              const mapsUrl = buildGoogleMapsLocationUrl(entry.location);
                                              if (!mapsUrl) return null;
                                              return (
                                                <View style={st.entryLocationFooter}>
                                                  <LocationPill
                                                    location={entry.location}
                                                    mapsUrl={mapsUrl}
                                                    onOpenMaps={openLocationInGoogleMaps}
                                                    variant="entry"
                                                  />
                                                </View>
                                              );
                                            })()
                                          : null}
                                      </View>
                                    </SwipeToDeleteRow>
                                  );
                                })}
                              </Fragment>
                            );
                          })}
                        </>
                      )}
                      {state.showBowelTracking && bowelItems.length > 0 ? (
                        <View style={st.bowelPillList}>
                          {bowelItems.map((bEntry) => {
                            const category = getBristolCategory(bEntry.bristolType);
                            const bucket = bristolBucketColors(c, category);
                            const timeStr = formatBowelTime(bEntry.hour, bEntry.minute);
                            const hasFlag = Boolean(bEntry.blood || bEntry.mucus);
                            const flagLabel =
                              bEntry.blood && bEntry.mucus ? "Blood and mucus" : bEntry.blood ? "Blood" : "Mucus";
                            return (
                              <Tappable
                                key={bEntry.id}
                                label={`Bristol ${bEntry.bristolType}, ${bristolCategoryLabel(category)}, ${timeStr}${hasFlag ? `, ${flagLabel}` : ""}. Tap to edit or delete`}
                                onPress={() => setBowelSheet({ mode: "edit", entry: bEntry })}
                                style={[st.bowelPill, { backgroundColor: bucket.bg, borderColor: bucket.fg }]}
                              >
                                <View style={[st.bowelDot, { backgroundColor: bucket.fg }]} />
                                <Text variant="caption" color="text" tabular>
                                  Bristol {bEntry.bristolType} · {bristolCategoryLabel(category)} · {timeStr}
                                </Text>
                                {hasFlag ? <View style={st.bowelFlagDot} /> : null}
                              </Tappable>
                            );
                          })}
                        </View>
                      ) : null}
                    </View>
                  </View>
                );
              })}

              <View style={st.dayFlagFooter}>
                <View style={st.dayFlagRow}>
                  <Tappable
                    label={
                      activeDayFlag === "partial"
                        ? "Remove Partially Logged flag"
                        : "Mark day as Partially Logged (excluded from Dynamic TDEE)"
                    }
                    selected={activeDayFlag === "partial"}
                    onPress={() => toggleDayFlag("partial")}
                    style={[st.dayFlagChip, activeDayFlag === "partial" ? st.dayFlagChipPartial : null]}
                  >
                    <Icon name="eyeOff" size={14} color={activeDayFlag === "partial" ? "warning" : "textMuted"} />
                    <Text variant="caption" color={activeDayFlag === "partial" ? "warning" : "textMuted"}>
                      Partially Logged
                    </Text>
                  </Tappable>
                  <Tappable
                    label={
                      activeDayFlag === "fasting"
                        ? "Remove Fasting Day flag"
                        : "Mark day as Fasting Day (counted in Dynamic TDEE & calorie EMA)"
                    }
                    selected={activeDayFlag === "fasting"}
                    onPress={() => toggleDayFlag("fasting")}
                    style={[st.dayFlagChip, activeDayFlag === "fasting" ? st.dayFlagChipFasting : null]}
                  >
                    <Icon name="moon" size={14} color={activeDayFlag === "fasting" ? "primary" : "textMuted"} />
                    <Text variant="caption" color={activeDayFlag === "fasting" ? "primary" : "textMuted"}>
                      Fasting Day
                    </Text>
                  </Tappable>
                </View>
                {activeDayFlag ? (
                  <Text
                    variant="caption"
                    color={activeDayFlag === "partial" ? "warning" : "primary"}
                    style={st.dayFlagHint}
                  >
                    {activeDayFlag === "partial"
                      ? "Marked incomplete — excluded from Dynamic TDEE, EMA, and compliance averages."
                      : "Confirmed fasting day — counted in Dynamic TDEE & calorie EMA (excluded from macro target compliance)."}
                  </Text>
                ) : null}
              </View>
            </ScrollView>
            {showFloatingSummary ? (
              <View style={st.floatingSummaryWrap}>
                <MacroSummaryCard
                  totals={totals}
                  planned={plannedTotals}
                  targets={selectedDayTargets}
                  nutriScore={dayNutriScore}
                  onNutriScorePress={openDayInsights}
                  compact
                  onPress={() => timelineScrollRef.current?.scrollTo({ y: 0, animated: true })}
                />
              </View>
            ) : null}
          </View>

          {selectionMode ? (
            <View style={st.selectionBar}>
              <View style={st.selectionLeft}>
                <Button
                  title={allSelected ? "None" : "All"}
                  accessibilityLabel={allSelected ? "Select none" : "Select all"}
                  size="sm"
                  variant="outline"
                  disabled={dayEntryIds.length === 0}
                  onPress={toggleSelectAll}
                  style={st.selectAllBtn}
                />
                <Text variant="smallStrong" color="primary" numberOfLines={1} style={st.selectionCount} tabular>
                  {selectedDayIds.length} selected
                </Text>
              </View>
              <View style={st.selectionActions}>
                <Button
                  title="Move"
                  icon="move"
                  size="sm"
                  variant="secondary"
                  disabled={selectedDayIds.length === 0}
                  onPress={() =>
                    setCopyMoveReq({
                      kind: "entries",
                      mode: "move",
                      entryIds: selectedDayIds,
                      defaultHour: currentHour,
                      label: `${selectedDayIds.length} selected`,
                    })
                  }
                />
                <Button
                  title="Copy"
                  icon="copy"
                  size="sm"
                  variant="secondary"
                  disabled={selectedDayIds.length === 0}
                  onPress={() =>
                    setCopyMoveReq({
                      kind: "entries",
                      mode: "copy",
                      entryIds: selectedDayIds,
                      defaultHour: currentHour,
                      label: `${selectedDayIds.length} selected`,
                    })
                  }
                />
                <IconButton
                  icon="share"
                  label="Share selected"
                  disabled={selectedDayIds.length === 0 || sharingKey !== null}
                  onPress={() => {
                    const selectedEntries = dayEntries.filter((e) => selectedIds.has(e.id));
                    if (selectedEntries.length === 0) return;
                    if (selectedEntries.length > SHARE_MAX_ITEMS) {
                      Alert.alert("Too many items to share", `You can share up to ${SHARE_MAX_ITEMS} items at a time.`);
                      return;
                    }
                    const firstHour = selectedEntries[0]!.hour;
                    const title = resolveSelectionShareTitle(selectedEntries, firstHour);
                    const selectionBundle = buildMealBundleFromEntries(
                      selectedEntries,
                      selectedDate,
                      firstHour,
                      state.savedMeals,
                      {
                        bundleId: `selection-${selectedDate}-${selectedEntries.map((e) => e.id).join(",")}`,
                        titleOverride: title,
                      },
                    );
                    exitSelection();
                    void handleShareBundle(selectionBundle, "selection");
                  }}
                />
                <IconButton
                  icon="trash"
                  label="Delete selected"
                  color="danger"
                  disabled={selectedDayIds.length === 0}
                  onPress={() => {
                    foodLogActions.deleteEntries(selectedDayIds);
                    track("food_entry_delete", { count: Math.min(100, selectedDayIds.length) });
                    exitSelection();
                  }}
                />
              </View>
            </View>
          ) : null}
        </>
      )}

      {!selectionMode && undoBanner ? (
        <View style={st.undoBar}>
          <Text variant="smallStrong" numberOfLines={2} style={{ flex: 1 }}>
            {undoBanner.kind === "delete"
              ? formatDeleteUndoLabel(undoBanner.entries, undoBanner.hour)
              : undoBanner.label}
          </Text>
          <View style={st.undoActions}>
            {undoBanner.kind === "copy-friend" ? (
              <Button
                title="View"
                variant="primary"
                size="sm"
                onPress={() => {
                  const destDate = undoBanner.targetDate;
                  clearUndo();
                  setSelectedFriendOwnerId(null);
                  setLastSelectedFriend(null);
                  switchToDate(destDate);
                }}
              />
            ) : null}
            <Button
              title="Undo"
              variant="secondary"
              size="sm"
              onPress={() => {
                if (undoBanner.kind === "delete") {
                  foodLogActions.restoreEntries(undoBanner.entries, undoBanner.photos);
                } else {
                  foodLogActions.deleteEntries(undoBanner.createdIds);
                }
                clearUndo();
              }}
            />
          </View>
        </View>
      ) : null}

      {(() => {
        const renderActionRow = (opts: {
          key: string;
          icon: IconName;
          title: string;
          subtitle: string;
          danger?: boolean;
          disabled?: boolean;
          onPress: () => void;
        }) => (
          <Tappable
            key={opts.key}
            label={`${opts.title}. ${opts.subtitle}`}
            disabled={opts.disabled}
            onPress={opts.onPress}
            style={[st.pickerRow, st.dayActionRow]}
          >
            <View style={[st.dayActionIconWrap, opts.danger ? st.dayActionIconWrapDanger : null]}>
              <Icon name={opts.icon} size={18} color={opts.danger ? "danger" : "primary"} />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text variant="bodyStrong" color={opts.danger ? "danger" : "text"} numberOfLines={1}>
                {opts.title}
              </Text>
              <Text variant="caption" color="textMuted" numberOfLines={1}>
                {opts.subtitle}
              </Text>
            </View>
            <Icon name="chevronRight" size={18} color="textSubtle" />
          </Tappable>
        );

        return (
          <>
            <Sheet
              visible={dayActionsOpen && !isViewingFriend && !selectionMode}
              onClose={() => setDayActionsOpen(false)}
              title="Day actions"
            >
              <ScrollView contentContainerStyle={st.pickerSheetBody}>
                {dayActionItems.map((item) =>
                  renderActionRow({
                    key: item.id,
                    icon: item.icon,
                    title: item.title,
                    subtitle: item.subtitle,
                    onPress: () => handleDayAction(item),
                  }),
                )}
              </ScrollView>
            </Sheet>

            <Sheet
              visible={hourActionsHour !== null && hourActionsItems.length > 0 && !isViewingFriend && !selectionMode}
              onClose={() => setHourActionsHour(null)}
              title={hourActionsHour !== null ? `${formatHour(hourActionsHour)} actions` : "Meal actions"}
            >
              <ScrollView contentContainerStyle={st.pickerSheetBody}>
                {(hourActionsData?.actions ?? []).map((item) =>
                  renderActionRow({
                    key: item.id,
                    icon: item.icon,
                    title: item.title,
                    subtitle: item.subtitle,
                    danger: item.tone === "danger",
                    disabled: item.id === "share" && sharingKey !== null,
                    onPress: () => handleHourAction(item),
                  }),
                )}
              </ScrollView>
            </Sheet>

            <Sheet
              visible={hourLocationPicker !== null && !isViewingFriend && !selectionMode}
              variant="bottom"
              onClose={() => setHourLocationPicker(null)}
              title={hourLocationPicker ? `${formatHour(hourLocationPicker.hour)} location` : "Choose place"}
              subtitle={
                hourLocationPicker
                  ? `${selectedDate} · ${hourLocationPicker.entryIds.length} ${hourLocationPicker.entryIds.length === 1 ? "item" : "items"}`
                  : undefined
              }
            >
              {hourLocationPicker ? (
                <PlacePickerModal
                  currentLocation={hourLocationPicker.currentLocation}
                  allowDeviceLocation={state.logFoodLocation}
                  onSelect={(nextLocation) => {
                    foodLogActions.setEntriesLocation(hourLocationPicker.entryIds, nextLocation);
                  }}
                  onClose={() => setHourLocationPicker(null)}
                />
              ) : null}
            </Sheet>
          </>
        );
      })()}

      <Sheet
        visible={logPickerOpen && showLogSwitcher}
        onClose={() => setLogPickerOpen(false)}
        title="Food logs"
        subtitle="Choose which log to view"
      >
        <ScrollView contentContainerStyle={st.pickerSheetBody}>
          <Tappable
            label="Select My log"
            selected={!isViewingFriend}
            onPress={() => {
              selectFriendLog(null);
              setLogPickerOpen(false);
            }}
            style={[st.pickerRow, !isViewingFriend ? st.pickerRowActive : null]}
          >
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text variant="bodyStrong" color={!isViewingFriend ? "primary" : "text"}>
                My log
              </Text>
              <Text variant="caption" color="textMuted">
                Your personal food log
              </Text>
            </View>
            {!isViewingFriend ? <Icon name="check" size={18} color="primary" /> : null}
          </Tappable>

          {viewableFriends.map((friend) => {
            const active = selectedFriendOwnerId === friend.friendOwnerId;
            return (
              <Tappable
                key={friend.friendOwnerId}
                label={`Select ${formatFriendLogLabel(friend)}`}
                selected={active}
                onPress={() => {
                  selectFriendLog(friend.friendOwnerId);
                  setLogPickerOpen(false);
                }}
                style={[st.pickerRow, active ? st.pickerRowActive : null]}
              >
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text variant="bodyStrong" color={active ? "primary" : "text"}>
                    {formatFriendLogLabel(friend)}
                  </Text>
                  <Text variant="caption" color="textMuted">
                    {friend.friendEmailMasked} · Read-only
                  </Text>
                </View>
                {active ? <Icon name="check" size={18} color="primary" /> : null}
              </Tappable>
            );
          })}
        </ScrollView>
      </Sheet>

      <FriendCopySheet
        request={isViewingFriend ? friendCopyReq : null}
        onClose={() => setFriendCopyReq(null)}
        onConfirm={handleFriendCopyConfirm}
      />

      <EntryEditSheet
        entry={editingEntry}
        recents={state.recents}
        customFoods={state.customFoods}
        showGlycemicIndex={state.showGlycemicIndex}
        onClose={() => setEditingEntry(null)}
        onSave={(entryId, patch) => foodLogActions.updateEntry(entryId, patch)}
        onScaleMeal={(entryIds, multiplier) => foodLogActions.scaleMealEntries(entryIds, multiplier)}
        onCopy={(entry) =>
          setCopyMoveReq({
            kind: "entries",
            mode: "copy",
            entryIds: [entry.id],
            defaultHour: entry.hour,
            label: entry.name,
          })
        }
        onDelete={(entryId) => {
          const target = getFoodLogStateSnapshot().entries.find((e) => e.id === entryId);
          if (target) deleteEntriesWithUndo([target], undefined, { skipTrack: true });
          else foodLogActions.deleteEntries([entryId]);
        }}
      />

      <EditMealSheet
        draft={mealDraft}
        entries={state.entries}
        recents={state.recents}
        customFoods={state.customFoods}
        onlineFoodDbEnabled={state.onlineFoodDbEnabled}
        usOnlineFoodDbEnabled={state.usOnlineFoodDbEnabled}
        fatSecretOnlineFoodDbEnabled={state.fatSecretOnlineFoodDbEnabled}
        showGlycemicIndex={state.showGlycemicIndex}
        onClose={() => setMealDraft(null)}
        onSave={(meal) => foodLogActions.saveMeal(meal)}
        onDelete={(mealId) => foodLogActions.deleteSavedMeal(mealId)}
      />

      <CopyMoveSheet
        visible={copyMoveReq !== null}
        initialMode={copyMoveReq?.mode ?? "copy"}
        allowModeSwitch={copyMoveReq?.kind !== "day"}
        allowKeepHour={
          copyMoveReq?.kind === "day" || (copyMoveReq?.kind === "entries" && copyMoveReq.entryIds.length > 1)
        }
        subjectLabel={copyMoveReq?.label ?? "items"}
        itemCount={
          copyMoveReq?.kind === "entries"
            ? copyMoveReq.entryIds.length
            : copyMoveReq?.kind === "hour"
              ? (byHour.get(copyMoveReq.sourceHour) ?? []).length
              : copyMoveReq?.kind === "day"
                ? dayEntries.length
                : 1
        }
        defaultDate={selectedDate}
        defaultHour={
          copyMoveReq?.kind === "day"
            ? "keep"
            : copyMoveReq?.kind === "hour"
              ? copyMoveReq.sourceHour
              : (copyMoveReq?.defaultHour ?? currentHour)
        }
        onClose={() => setCopyMoveReq(null)}
        onConfirm={handleCopyMoveConfirm}
      />

      <CopyPreviousDayMealSheet
        suggestion={prevDayPickerHour !== null ? (inferredMealCopyByHour.get(prevDayPickerHour) ?? null) : null}
        onClose={() => setPrevDayPickerHour(null)}
        onSelectMeal={handleCopyInferredMeal}
      />

      <MacroGapSheet visible={macroGapOpen} date={selectedDate} onClose={() => setMacroGapOpen(false)} />

      <MealInsightsSheet
        visible={mealInsightsSheet !== null}
        data={mealInsightsSheet}
        onClose={() => setMealInsightsSheet(null)}
      />

      {lightboxGallery ? (
        <FoodPhotoLightbox
          photos={lightboxGallery.photos}
          title={lightboxGallery.title}
          onClose={() => setLightboxGallery(null)}
        />
      ) : null}

      <ShareMealSheet
        visible={shareMealBundleDraft !== null}
        bundle={shareMealBundleDraft}
        friends={friendsState.friends}
        onClose={() => setShareMealBundleDraft(null)}
      />

      {state.showBowelTracking ? (
        <BowelLogSheet
          visible={bowelSheet !== null}
          date={selectedDate}
          initialHour={bowelSheet?.mode === "create" ? bowelSheet.hour : undefined}
          initialMinute={bowelSheet?.mode === "create" ? bowelSheet.minute : undefined}
          editingEntry={bowelSheet?.mode === "edit" ? bowelSheet.entry : null}
          onClose={() => setBowelSheet(null)}
          onSave={handleSaveBowel}
          onDelete={(id) => foodLogActions.deleteBowelEntry(id)}
        />
      ) : null}
    </Screen>
  );
}
