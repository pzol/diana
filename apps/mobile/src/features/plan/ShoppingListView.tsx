import { useEffect, useMemo, useRef, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import {
  buildShoppingItemKey,
  captureShoppingStartSnapshot,
  enumerateShoppingDateRange,
  formatGramsWithUnit,
  formatShoppingListShareText,
  getWeekDateKeys,
  getWeekStartDateKey,
  isFoldableManualItem,
  makeShoppingRangeKey,
  shiftDateKey,
  SHOPPING_AISLE_LABELS,
  WEEKDAY_SHORT_LABELS,
  weekdayIndexFromDateKey,
  type DateKey,
  type FoodEntry,
  type FoodItem,
  type InviteShoppingMemberResponse,
  type Recipe,
  type SavedMeal,
  type SharedShoppingMutation,
  type ShoppingAddedMeal,
  type ShoppingAisle,
  type ShoppingHiddenItem,
  type ShoppingListRecord,
  type ShoppingListView as ShoppingListViewData,
  type ShoppingListViewItem,
  type ShoppingManualItem,
  type ShoppingMealGroup,
  type ShoppingMealGroupItem,
} from "@diana/contracts";
import { confirmDestructiveAction } from "@/features/shared/confirmDestructiveAction";
import { useTimedUndo } from "@/features/shared/useTimedUndo";
import { useAuthSession } from "@/lib/auth/authStore";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import { deliverShareText } from "@/lib/shareText";
import { SharedShoppingApiError } from "@/lib/sharedShoppingClient";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import { friendsActions, useFriendsStore } from "@/store/friendsStore";
import { notificationsActions } from "@/store/notificationsStore";
import { consumeShoppingAddItemRequest, useQuickAddMenu } from "@/store/quickAddMenuStore";
import {
  deriveSharedSyncStatus,
  sharedShoppingActions,
  summarizePartnerActivity,
  useSharedShoppingPolling,
  useSharedShoppingStore,
  type SharedShoppingAuthContext,
} from "@/store/sharedShoppingStore";
import { shoppingListActions, useShoppingListStore } from "@/store/shoppingListStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  IconButton,
  Sheet,
  Tappable,
  Text,
  themedStyles,
  layout,
  radius,
  space,
  useColors,
} from "@/ui";
import { ShoppingAddItemSheet } from "./ShoppingAddItemSheet";
import { ShoppingAddMealSheet } from "./ShoppingAddMealSheet";
import { ShoppingItemActionSheet, type ShoppingItemActionTarget } from "./ShoppingItemActionSheet";
import { ShoppingShareSheet } from "./ShoppingShareSheet";
import { formatShoppingShareStatusSummary } from "./ShoppingShareSheetHelpers";
import { ShoppingSwipeRow } from "./ShoppingSwipeRow";
import { captureDeletedListItemUndoSnapshot, getStandaloneAddedListItems } from "./shoppingSwipeHelpers";
import {
  buildShoppingListViewFromSnapshot,
  buildSnapshotFromShoppingListView,
  computeSnapshotToBuyCount,
  serializeSnapshotForPublishDiff,
  sortAisleItemsWithAntiJump,
  sortManualItemsWithAntiJump,
} from "./shoppingSheetHelpers";

export type ShoppingListViewProps = {
  weekKey: DateKey;
  onChangeWeekKey: (weekKey: DateKey) => void;
  entries: readonly FoodEntry[];
  todayDateKey: DateKey;
  view: ShoppingListViewData;
  record: ShoppingListRecord | null;
  recipes: readonly Recipe[];
  savedMeals: readonly SavedMeal[];
  frequentMeals: readonly FrequentMealBundle[];
  recentFoods: readonly FoodItem[];
  customFoods: readonly FoodItem[];
  curatedStaples: readonly FoodItem[];
  foodCategoriesById?: Readonly<Record<string, string>>;
  onlineSourcesEnabled: boolean;
  isShoppingTabActive: boolean;
};

type UndoToastState = {
  label: string;
  onUndo: () => Promise<void> | void;
};

function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

function createManualItemId(): string {
  return `manual:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
}

function formatShortDate(dateKey: DateKey): string {
  const dayLabel = WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(dateKey)];
  const dayNum = Number(dateKey.slice(8, 10));
  return `${dayLabel} ${dayNum}`;
}

function formatRangeTag(params: {
  rangeStart: DateKey;
  rangeEnd: DateKey;
  weekDates: readonly DateKey[];
  todayDateKey: DateKey;
  isCurrentWeek: boolean;
  isFutureWeek: boolean;
}): string {
  const weekStart = params.weekDates[0];
  const weekEnd = params.weekDates[6];
  if (params.rangeStart === weekStart && params.rangeEnd === weekEnd) {
    return params.isFutureWeek ? "Future week" : "Full week";
  }
  if (params.isCurrentWeek && params.rangeStart === params.todayDateKey && params.rangeEnd === weekEnd) {
    return "Today–Sun";
  }
  return "Custom";
}

function formatHiddenSectionHeader(hiddenItems: readonly ShoppingHiddenItem[], currentOwnerId: string | null): string {
  const count = hiddenItems.length;
  const distinctNames = new Set<string>();
  let allByCurrentUser = true;
  for (const item of hiddenItems) {
    if (item.dismissedByOwnerId && currentOwnerId && item.dismissedByOwnerId !== currentOwnerId) {
      allByCurrentUser = false;
      distinctNames.add(item.dismissedByName?.trim() || "Partner");
    } else if (!item.dismissedByOwnerId && item.dismissedByName) {
      allByCurrentUser = false;
      distinctNames.add(item.dismissedByName.trim());
    }
  }
  if (allByCurrentUser) {
    return `HIDDEN BY YOU (${count})`;
  }
  if (distinctNames.size === 1) {
    const [onlyName] = Array.from(distinctNames);
    return `HIDDEN BY ${(onlyName ?? "PARTNER").toUpperCase()} (${count})`;
  }
  return `HIDDEN ITEMS (${count})`;
}

const useSt = themedStyles((c) => ({
  root: {
    flex: 1,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: 112,
    gap: space.md,
  },
  switcherRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  switcherPill: {
    flex: 1,
    minHeight: layout.touch,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  switcherPillActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: c.success,
  },
  syncStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
    paddingHorizontal: 2,
  },
  syncStatusLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  inviteCard: {
    gap: space.sm,
    borderColor: c.primary,
  },
  inviteActions: {
    flexDirection: "row",
    gap: space.sm,
  },
  headerCard: {
    gap: space.sm,
  },
  weekNavRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  rangePill: {
    flex: 1,
    minHeight: layout.touch,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  rangePillText: {
    flexShrink: 1,
    textAlign: "center",
  },
  segmented: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: radius.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.sm,
  },
  segmentBtnActive: {
    backgroundColor: c.surface,
  },
  progressTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  progressTrack: {
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: radius.pill,
  },
  progressFillPrimary: {
    backgroundColor: c.primary,
  },
  progressFillSuccess: {
    backgroundColor: c.success,
  },
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  actionRowLeft: {
    flexShrink: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  actionRowRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    marginLeft: "auto",
  },
  sharedStatusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
    maxWidth: "100%",
  },
  sharedStatusPillPending: {
    borderColor: c.warning,
    backgroundColor: c.warningBg,
  },
  sharedStatusText: {
    flexShrink: 1,
  },
  noticeBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.successBg,
    borderWidth: 1,
    borderColor: c.success,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.dangerBg,
    borderWidth: 1,
    borderColor: c.danger,
  },
  deltaBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  activityBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
  },
  addedMealsWrap: {
    gap: space.xs,
  },
  addedMealsChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  addedMealChip: {
    minHeight: 36,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "100%",
  },
  aisleSection: {
    gap: space.xs,
  },
  aisleHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: 2,
  },
  aisleCard: {
    padding: 0,
    overflow: "hidden",
  },
  mealCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  mealCardHeaderLeft: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  mealCardHeaderRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: layout.touch + 8,
    paddingLeft: space.md,
    paddingRight: space.xs,
    paddingVertical: space.sm,
    gap: space.xs,
    backgroundColor: c.surface,
  },
  itemRowBorder: {
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  itemRowNeedMore: {
    backgroundColor: c.warningBg,
  },
  itemRowRemotelyDimmed: {
    opacity: 0.55,
  },
  itemMainTap: {
    flex: 1,
    minWidth: 0,
    minHeight: layout.touch,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  itemTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  itemSubtitleRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  itemRightCol: {
    alignItems: "flex-end",
    justifyContent: "center",
    flexShrink: 0,
    paddingLeft: space.xs,
  },
  strikeText: {
    textDecorationLine: "line-through",
  },
  noLongerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: layout.touch + 8,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  noLongerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    flexShrink: 0,
  },
  emptyCard: {
    gap: space.sm,
  },
  emptyActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    paddingTop: space.xs,
  },
  undoBar: {
    marginHorizontal: space.lg,
    marginBottom: space.xs,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.borderStrong,
  },
  pinnedBottomBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: c.surface,
  },
  sheetBody: {
    padding: space.lg,
    gap: space.md,
  },
  sheetSection: {
    gap: space.xs,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chip: {
    minHeight: 36,
    paddingHorizontal: space.sm,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  chipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  dayPillRow: {
    flexDirection: "row",
    gap: 4,
  },
  dayPill: {
    flex: 1,
    minHeight: layout.touch,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    paddingVertical: 4,
  },
  dayPillActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: layout.touch + 8,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    gap: space.sm,
  },
  pickerRowActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  detailIngredientRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
    gap: space.sm,
  },
  detailIngredientRowFirst: {
    borderTopWidth: 0,
  },
}));

export function ShoppingListView({
  weekKey,
  onChangeWeekKey,
  entries,
  todayDateKey,
  view,
  record,
  recipes,
  savedMeals,
  frequentMeals,
  recentFoods,
  customFoods,
  curatedStaples,
  foodCategoriesById,
  onlineSourcesEnabled,
  isShoppingTabActive,
}: ShoppingListViewProps) {
  const st = useSt();
  const colors = useColors();
  const isFocused = useIsFocused();

  const auth = useAuthSession();
  const shoppingSnap = useShoppingListStore();
  const sharedSnap = useSharedShoppingStore();
  const friendsState = useFriendsStore();

  const currentOwnerId = auth.user?.ownerId ?? null;
  const currentUserName = auth.user?.name?.trim() || undefined;
  const isSignedIn = Boolean(auth.sessionToken && currentOwnerId);

  const authContext = useMemo<SharedShoppingAuthContext | null>(() => {
    if (!isSignedIn || !auth.sessionToken || !currentOwnerId) return null;
    return {
      apiUrl: getSyncApiUrl(),
      bearerToken: auth.sessionToken,
      currentOwnerId,
      ...(currentUserName ? { currentUserName } : {}),
    };
  }, [isSignedIn, auth.sessionToken, currentOwnerId, currentUserName]);

  const activeOwnedMembers = useMemo(
    () => sharedSnap.ownedMembers.filter((m) => m.status === "active"),
    [sharedSnap.ownedMembers],
  );
  const ownedShareSummary = useMemo(
    () => (isSignedIn ? formatShoppingShareStatusSummary(sharedSnap.ownedMembers) : null),
    [isSignedIn, sharedSnap.ownedMembers],
  );
  const hasActiveOwnedShares = activeOwnedMembers.length > 0;
  const hasActiveShare = hasActiveOwnedShares || sharedSnap.activeMemberships.length > 0;

  useSharedShoppingPolling({
    enabled: isShoppingTabActive && isFocused && isSignedIn,
    bearerToken: auth.sessionToken,
    currentOwnerId,
    ...(currentUserName ? { currentUserName } : {}),
    weekKey,
    intervalMs: hasActiveShare ? 8_000 : 60_000,
  });

  // Flush anti-jump remote check-offs when leaving/re-entering the Shopping tab or after 4s idle.
  useEffect(() => {
    if (!isShoppingTabActive || !isFocused) {
      sharedShoppingActions.flushRemotelyCheckedInPlace();
    }
    return () => {
      sharedShoppingActions.flushRemotelyCheckedInPlace();
    };
  }, [isShoppingTabActive, isFocused]);

  useEffect(() => {
    if (sharedSnap.remotelyCheckedKeysInPlace.length === 0) return;
    const timer = setTimeout(() => {
      sharedShoppingActions.flushRemotelyCheckedInPlace();
    }, 4_000);
    return () => clearTimeout(timer);
  }, [sharedSnap.remotelyCheckedKeysInPlace]);

  const memberEnvelopes = useMemo(
    () =>
      Object.values(sharedSnap.cachedListsByOwner).filter(
        (env) => env.role === "member" || (currentOwnerId !== null && env.ownerId !== currentOwnerId),
      ),
    [sharedSnap.cachedListsByOwner, currentOwnerId],
  );

  const selectedOwnerId = isSignedIn ? sharedSnap.selectedListOwnerId : null;
  const isCollaboratorView = Boolean(selectedOwnerId && selectedOwnerId !== currentOwnerId);
  const activeOwnerId = isCollaboratorView ? selectedOwnerId : currentOwnerId;
  const activeEnvelope = activeOwnerId ? sharedSnap.cachedListsByOwner[activeOwnerId] : undefined;
  const isAccessRemoved = Boolean(
    isCollaboratorView && selectedOwnerId && sharedSnap.accessRemovedOwnerIds.includes(selectedOwnerId),
  );
  const activeOwnerName = isCollaboratorView
    ? (activeEnvelope?.ownerName ?? activeEnvelope?.snapshot?.ownerName ?? "Partner")
    : currentUserName;

  const remotelyCheckedSet = useMemo(
    () => new Set(sharedSnap.remotelyCheckedKeysInPlace),
    [sharedSnap.remotelyCheckedKeysInPlace],
  );

  const activeView = useMemo<ShoppingListViewData>(() => {
    if (isCollaboratorView) {
      if (activeEnvelope?.snapshot) {
        return buildShoppingListViewFromSnapshot({
          snapshot: activeEnvelope.snapshot,
          todayDateKey,
          remotelyCheckedKeysInPlace: sharedSnap.remotelyCheckedKeysInPlace,
        });
      }
      const fallbackWeekDates = getWeekDateKeys(weekKey);
      return {
        weekKey,
        rangeStart: fallbackWeekDates[0],
        rangeEnd: fallbackWeekDates[6],
        isFutureWeek: weekKey > getWeekStartDateKey(todayDateKey),
        aisleGroups: [],
        mealGroups: [],
        addedMeals: [],
        hiddenItems: [],
        noLongerNeeded: [],
        recipeBatches: [],
        summary: {
          totalItems: 0,
          acquiredCount: 0,
          needMoreCount: 0,
          toBuyCount: 0,
          noLongerNeededCount: 0,
          progressPct: 0,
        },
      };
    }

    if (remotelyCheckedSet.size === 0) return view;
    return {
      ...view,
      aisleGroups: view.aisleGroups.map((group) => ({
        ...group,
        items: sortAisleItemsWithAntiJump(group.items, remotelyCheckedSet),
        manualItems: sortManualItemsWithAntiJump(group.manualItems, remotelyCheckedSet),
      })),
    };
  }, [
    isCollaboratorView,
    activeEnvelope,
    todayDateKey,
    sharedSnap.remotelyCheckedKeysInPlace,
    weekKey,
    remotelyCheckedSet,
    view,
  ]);

  const activeAisleOverrides = useMemo(
    () => (isCollaboratorView ? (activeEnvelope?.snapshot?.aisleOverrides ?? {}) : shoppingSnap.aisleOverridesByKey),
    [isCollaboratorView, activeEnvelope, shoppingSnap.aisleOverridesByKey],
  );

  const allActiveItems = useMemo(() => activeView.aisleGroups.flatMap((g) => g.items), [activeView.aisleGroups]);
  const allActiveItemsByKey = useMemo(() => {
    const map = new Map<string, ShoppingListViewItem>();
    for (const item of allActiveItems) {
      map.set(item.key, item);
    }
    return map;
  }, [allActiveItems]);

  const allManualItems = useMemo(() => activeView.aisleGroups.flatMap((g) => g.manualItems), [activeView.aisleGroups]);
  const standaloneAddedListItems = useMemo(
    () => sortAisleItemsWithAntiJump(getStandaloneAddedListItems(allActiveItems), remotelyCheckedSet),
    [allActiveItems, remotelyCheckedSet],
  );
  const extrasTotalCount = standaloneAddedListItems.length + allManualItems.length;
  const extrasBoughtCount = useMemo(
    () =>
      standaloneAddedListItems.filter((item) => item.status === "acquired").length +
      allManualItems.filter((manual) => manual.checked).length,
    [standaloneAddedListItems, allManualItems],
  );

  // Owner snapshot publishing & remote reconciliation
  const ownerSnapshot = useMemo(
    () =>
      buildSnapshotFromShoppingListView({
        view,
        record,
        aisleOverrides: shoppingSnap.aisleOverridesByKey,
        ...(currentUserName ? { ownerName: currentUserName } : {}),
      }),
    [view, record, shoppingSnap.aisleOverridesByKey, currentUserName],
  );
  const ownerSnapshotJson = useMemo(() => serializeSnapshotForPublishDiff(ownerSnapshot), [ownerSnapshot]);

  const lastAppliedOwnerRevRef = useRef<Record<DateKey, number>>({});
  const lastPublishedRevRef = useRef<Record<DateKey, number>>({});
  const lastPublishedJsonRef = useRef<Record<DateKey, string>>({});

  // Reconcile incoming server mutations into local owner store when server rev advances.
  useEffect(() => {
    if (!isSignedIn || isCollaboratorView || !hasActiveOwnedShares || !currentOwnerId) return;
    const ownerEnv = sharedSnap.cachedListsByOwner[currentOwnerId];
    if (!ownerEnv?.snapshot || ownerEnv.weekKey !== weekKey) return;
    const lastApplied = lastAppliedOwnerRevRef.current[weekKey] ?? 0;
    if (ownerEnv.rev <= lastApplied) return;
    if (ownerEnv.rev === lastPublishedRevRef.current[weekKey]) {
      lastAppliedOwnerRevRef.current[weekKey] = ownerEnv.rev;
      return;
    }

    lastAppliedOwnerRevRef.current[weekKey] = ownerEnv.rev;
    lastPublishedJsonRef.current[weekKey] = serializeSnapshotForPublishDiff(ownerEnv.snapshot);
    void shoppingListActions.applySharedSnapshotToLocal(weekKey, ownerEnv.snapshot);
  }, [isSignedIn, isCollaboratorView, hasActiveOwnedShares, currentOwnerId, sharedSnap.cachedListsByOwner, weekKey]);

  // Auto-publish owner snapshot whenever local plan/week/range/list changes while shared.
  useEffect(() => {
    if (
      !isShoppingTabActive ||
      !isFocused ||
      !isSignedIn ||
      isCollaboratorView ||
      !hasActiveOwnedShares ||
      !authContext
    )
      return;
    if (!currentOwnerId) return;
    if (ownerSnapshotJson === lastPublishedJsonRef.current[view.weekKey]) return;
    const ownerEnv = sharedSnap.cachedListsByOwner[currentOwnerId];
    if (
      ownerEnv?.snapshot &&
      ownerEnv.weekKey === view.weekKey &&
      serializeSnapshotForPublishDiff(ownerEnv.snapshot) === ownerSnapshotJson
    ) {
      lastPublishedJsonRef.current[view.weekKey] = ownerSnapshotJson;
      return;
    }

    const targetWeekKey = view.weekKey;
    const timer = setTimeout(() => {
      void sharedShoppingActions
        .publishSnapshot(authContext, {
          ownerId: currentOwnerId,
          weekKey: targetWeekKey,
          rangeStart: view.rangeStart,
          rangeEnd: view.rangeEnd,
          snapshot: ownerSnapshot,
        })
        .then((res) => {
          if (res) {
            const mergedJson = serializeSnapshotForPublishDiff(res.snapshot);
            lastPublishedRevRef.current[targetWeekKey] = res.rev;
            lastAppliedOwnerRevRef.current[targetWeekKey] = Math.max(
              lastAppliedOwnerRevRef.current[targetWeekKey] ?? 0,
              res.rev,
            );
            lastPublishedJsonRef.current[targetWeekKey] = mergedJson;
            if (mergedJson !== ownerSnapshotJson) {
              void shoppingListActions.applySharedSnapshotToLocal(targetWeekKey, res.snapshot);
            }
          }
        });
    }, 450);

    return () => clearTimeout(timer);
  }, [
    isShoppingTabActive,
    isFocused,
    isSignedIn,
    isCollaboratorView,
    hasActiveOwnedShares,
    authContext,
    currentOwnerId,
    ownerSnapshotJson,
    ownerSnapshot,
    view.weekKey,
    view.rangeStart,
    view.rangeEnd,
    sharedSnap.cachedListsByOwner,
  ]);

  const weekDates = useMemo(() => getWeekDateKeys(activeView.weekKey), [activeView.weekKey]);
  const currentWeekKey = useMemo(() => getWeekStartDateKey(todayDateKey), [todayDateKey]);
  const isCurrentWeek = activeView.weekKey === currentWeekKey;

  const activeRangeKey = makeShoppingRangeKey(view.rangeStart, view.rangeEnd);
  const activeTrip =
    record?.tripsByRange && Object.hasOwn(record.tripsByRange, activeRangeKey)
      ? record.tripsByRange[activeRangeKey]
      : undefined;
  const isTripStarted = Boolean(
    activeTrip?.listStartedAt ?? (record?.tripsByRange === undefined ? record?.listStartedAt : undefined),
  );

  const [refreshing, setRefreshing] = useState(false);
  const [rangeSheetOpen, setRangeSheetOpen] = useState(false);
  const [draftStart, setDraftStart] = useState<DateKey>(view.rangeStart);
  const [draftEnd, setDraftEnd] = useState<DateKey>(view.rangeEnd);

  const [listPickerOpen, setListPickerOpen] = useState(false);
  const [addItemSheetOpen, setAddItemSheetOpen] = useState(false);
  const [addMealSheetOpen, setAddMealSheetOpen] = useState(false);
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const quickAddMenu = useQuickAddMenu();

  const [handledShoppingRequestId, setHandledShoppingRequestId] = useState(0);
  if (
    isShoppingTabActive &&
    quickAddMenu.shoppingAddItemRequestId > 0 &&
    quickAddMenu.shoppingAddItemRequestId !== handledShoppingRequestId
  ) {
    setHandledShoppingRequestId(quickAddMenu.shoppingAddItemRequestId);
    if (!isAccessRemoved) {
      setAddItemSheetOpen(true);
    }
  }

  useEffect(() => {
    if (isShoppingTabActive && quickAddMenu.shoppingAddItemRequestId > 0) {
      consumeShoppingAddItemRequest(quickAddMenu.shoppingAddItemRequestId);
    }
  }, [isShoppingTabActive, quickAddMenu.shoppingAddItemRequestId]);

  useEffect(() => {
    if (!shareSheetOpen || !isSignedIn) return;
    void friendsActions.refreshFriends();
  }, [shareSheetOpen, isSignedIn]);
  const [actionTarget, setActionTarget] = useState<ShoppingItemActionTarget | null>(null);
  const [actionInitialMode, setActionInitialMode] = useState<"menu" | "confirm-remove">("menu");
  const [openSwipeRowKey, setOpenSwipeRowKey] = useState<string | null>(null);
  const [hiddenExpanded, setHiddenExpanded] = useState(false);
  const allRawManualItems = useMemo(
    () => (isCollaboratorView ? (activeEnvelope?.snapshot?.manualItems ?? []) : (record?.manualItems ?? [])),
    [isCollaboratorView, activeEnvelope?.snapshot?.manualItems, record?.manualItems],
  );
  const actionEditableManualItem = useMemo(() => {
    if (actionTarget?.kind !== "list-item") return undefined;
    return allRawManualItems.find(
      (m) =>
        isFoldableManualItem(m) &&
        buildShoppingItemKey({ ...(m.foodId !== undefined ? { foodId: m.foodId } : {}), name: m.name }) ===
          actionTarget.item.key,
    );
  }, [actionTarget, allRawManualItems]);
  const [detailAddedMeal, setDetailAddedMeal] = useState<ShoppingAddedMeal | null>(null);
  const [respondingInviteId, setRespondingInviteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const { undoItem: undoToast, scheduleUndo, clearUndo } = useTimedUndo<UndoToastState>();

  const rangeLabel = `${formatShortDate(activeView.rangeStart)} – ${formatShortDate(activeView.rangeEnd)}`;
  const rangeTag = formatRangeTag({
    rangeStart: activeView.rangeStart,
    rangeEnd: activeView.rangeEnd,
    weekDates,
    todayDateKey,
    isCurrentWeek,
    isFutureWeek: activeView.isFutureWeek,
  });

  const canResetChecks =
    !isCollaboratorView && (view.summary.acquiredCount > 0 || isTripStarted || Boolean(record?.listStartedAt));
  const isEmpty =
    activeView.summary.totalItems === 0 &&
    activeView.noLongerNeeded.length === 0 &&
    activeView.hiddenItems.length === 0;

  const showSharedControls = isSignedIn && (memberEnvelopes.length > 0 || hasActiveOwnedShares || isAccessRemoved);
  const totalSwitchableLists =
    1 +
    memberEnvelopes.length +
    (isAccessRemoved && !memberEnvelopes.some((e) => e.ownerId === selectedOwnerId) ? 1 : 0);

  const pendingForActiveOwner = useMemo(() => {
    if (!activeOwnerId) return 0;
    return sharedSnap.pendingQueue.filter((q) => q.ownerId === activeOwnerId).length;
  }, [sharedSnap.pendingQueue, activeOwnerId]);

  const syncStatus = useMemo(
    () =>
      deriveSharedSyncStatus({
        lastSyncedAt: sharedSnap.lastSyncedAt,
        pendingCount: pendingForActiveOwner,
        isOffline: sharedSnap.isOffline,
        isFlushing: sharedSnap.isFlushing,
        accessRemoved: isAccessRemoved,
        authRequired: sharedSnap.authRequired,
      }),
    [
      sharedSnap.lastSyncedAt,
      pendingForActiveOwner,
      sharedSnap.isOffline,
      sharedSnap.isFlushing,
      isAccessRemoved,
      sharedSnap.authRequired,
    ],
  );

  const partnerActivity = useMemo(() => {
    if (!isSignedIn || !currentOwnerId || !activeOwnerId || !activeEnvelope) return null;
    const seenAt = sharedSnap.lastSeenActivityAtByOwner[activeOwnerId] ?? null;
    return summarizePartnerActivity(activeEnvelope.recentActivity, currentOwnerId, seenAt);
  }, [isSignedIn, currentOwnerId, activeOwnerId, activeEnvelope, sharedSnap.lastSeenActivityAtByOwner]);

  const dispatchSharedMutation = (mutation: SharedShoppingMutation) => {
    if (!authContext || !activeOwnerId) return;
    if (!isCollaboratorView && !hasActiveOwnedShares) return;
    void sharedShoppingActions.enqueueAndMutate(authContext, {
      ownerId: activeOwnerId,
      weekKey: activeView.weekKey,
      rangeStart: activeView.rangeStart,
      rangeEnd: activeView.rangeEnd,
      mutation,
    });
  };

  const buildTripStartContext = () => {
    const snapshot = captureShoppingStartSnapshot({
      entries,
      rangeStart: view.rangeStart,
      rangeEnd: view.rangeEnd,
    });
    if (isTripStarted) {
      return {
        rangeStart: view.rangeStart,
        rangeEnd: view.rangeEnd,
        countedManualEntryIds: snapshot.countedManualEntryIds,
      };
    }
    return {
      rangeStart: view.rangeStart,
      rangeEnd: view.rangeEnd,
      ...snapshot,
    };
  };

  const handlePullRefresh = async () => {
    sharedShoppingActions.flushRemotelyCheckedInPlace();
    if (!authContext) return;
    setRefreshing(true);
    try {
      await sharedShoppingActions.refresh(authContext, { weekKey, force: true });
    } finally {
      setRefreshing(false);
    }
  };

  const openRangeSheet = () => {
    setDraftStart(view.rangeStart);
    setDraftEnd(view.rangeEnd);
    setRangeSheetOpen(true);
  };

  const applyRangePreset = (start: DateKey, end: DateKey) => {
    void shoppingListActions.setDateRange(weekKey, start, end, { entries });
    setRangeSheetOpen(false);
  };

  const handleTogglePlanItem = (item: ShoppingListViewItem) => {
    const nowIso = new Date().toISOString();
    if (item.status === "acquired") {
      if (!isCollaboratorView) {
        void shoppingListActions.unacquireItem(weekKey, item.key, {
          rangeStart: view.rangeStart,
          rangeEnd: view.rangeEnd,
        });
      }
      dispatchSharedMutation({
        type: "unacquire",
        itemKey: item.key,
        updatedAt: nowIso,
      });
      return;
    }

    const targetGrams = roundTwo(item.requiredGrams + (item.droppedEatenGrams ?? 0) + (item.uncoveredEatenGrams ?? 0));
    const targetCount =
      item.countablePieces !== undefined
        ? roundTwo(item.countablePieces + (item.droppedEatenCount ?? 0) + (item.uncoveredEatenCount ?? 0))
        : undefined;

    if (!isCollaboratorView) {
      void shoppingListActions.setItemAcquired(
        weekKey,
        item.key,
        {
          grams: targetGrams,
          ...(targetCount !== undefined ? { count: targetCount } : {}),
          name: item.name,
          aisle: item.aisle,
          ...(currentOwnerId ? { checkedByOwnerId: currentOwnerId } : {}),
          ...(currentUserName ? { checkedByName: currentUserName } : {}),
        },
        buildTripStartContext(),
      );
    }
    const coveredDates = enumerateShoppingDateRange(activeView.rangeStart, activeView.rangeEnd);
    dispatchSharedMutation({
      type: "set-acquired",
      itemKey: item.key,
      grams: targetGrams,
      ...(targetCount !== undefined ? { count: targetCount } : {}),
      name: item.name,
      aisle: item.aisle,
      coveredDates,
      updatedAt: nowIso,
    });
  };

  const handleToggleMealGroupItem = (group: ShoppingMealGroup, mealItem: ShoppingMealGroupItem) => {
    const fullItem = allActiveItemsByKey.get(mealItem.key);
    if (!fullItem) return;
    const nowIso = new Date().toISOString();
    const coveredDates = enumerateShoppingDateRange(activeView.rangeStart, activeView.rangeEnd);

    if (mealItem.checked) {
      const remaining = roundTwo(Math.max(0, fullItem.acquiredGrams - mealItem.grams));
      if (remaining <= 1) {
        if (!isCollaboratorView) {
          void shoppingListActions.unacquireItem(weekKey, fullItem.key, {
            rangeStart: view.rangeStart,
            rangeEnd: view.rangeEnd,
          });
        }
        dispatchSharedMutation({
          type: "unacquire",
          itemKey: fullItem.key,
          updatedAt: nowIso,
        });
      } else {
        const seedMealSources: Record<string, number> = {};
        for (const mg of activeView.mealGroups) {
          const match = mg.items.find((i) => i.key === fullItem.key);
          if (match) {
            seedMealSources[mg.id] = match.grams;
          }
        }
        if (!isCollaboratorView) {
          void shoppingListActions.setItemAcquired(
            weekKey,
            fullItem.key,
            {
              grams: remaining,
              name: fullItem.name,
              aisle: fullItem.aisle,
              mealSourceKey: group.id,
              seedMealSources,
              ...(currentOwnerId ? { checkedByOwnerId: currentOwnerId } : {}),
              ...(currentUserName ? { checkedByName: currentUserName } : {}),
            },
            buildTripStartContext(),
          );
        }
        dispatchSharedMutation({
          type: "set-acquired",
          itemKey: fullItem.key,
          grams: remaining,
          name: fullItem.name,
          aisle: fullItem.aisle,
          mealSourceKey: group.id,
          coveredDates,
          updatedAt: nowIso,
        });
      }
      return;
    }

    const baseAdded = roundTwo(fullItem.acquiredGrams + mealItem.grams);
    const reachesFull = baseAdded >= fullItem.requiredGrams - 1;
    const nextGrams = reachesFull
      ? roundTwo(fullItem.requiredGrams + (fullItem.droppedEatenGrams ?? 0) + (fullItem.uncoveredEatenGrams ?? 0))
      : baseAdded;

    if (!isCollaboratorView) {
      void shoppingListActions.setItemAcquired(
        weekKey,
        fullItem.key,
        {
          grams: nextGrams,
          name: fullItem.name,
          aisle: fullItem.aisle,
          mealSourceKey: group.id,
          ...(currentOwnerId ? { checkedByOwnerId: currentOwnerId } : {}),
          ...(currentUserName ? { checkedByName: currentUserName } : {}),
        },
        buildTripStartContext(),
      );
    }
    dispatchSharedMutation({
      type: "set-acquired",
      itemKey: fullItem.key,
      grams: nextGrams,
      name: fullItem.name,
      aisle: fullItem.aisle,
      mealSourceKey: group.id,
      coveredDates,
      updatedAt: nowIso,
    });
  };

  const handleToggleManualItem = (manual: ShoppingManualItem) => {
    const nextChecked = !manual.checked;
    const nowIso = new Date().toISOString();
    if (!isCollaboratorView) {
      void shoppingListActions.toggleManualItem(
        weekKey,
        manual.id,
        nextChecked ? buildTripStartContext() : { rangeStart: view.rangeStart, rangeEnd: view.rangeEnd },
        {
          ...(currentOwnerId ? { ownerId: currentOwnerId } : {}),
          ...(currentUserName ? { name: currentUserName } : {}),
        },
      );
    }
    dispatchSharedMutation({
      type: "toggle-manual-item",
      itemId: manual.id,
      checked: nextChecked,
      updatedAt: nowIso,
    });
  };

  const handleAddFoodItem = async (input: {
    foodId?: string;
    name: string;
    grams?: number;
    count?: number;
    unitLabel?: string;
    quantityLabel?: string;
    aisle: ShoppingAisle;
  }): Promise<string | null> => {
    const nowIso = new Date().toISOString();
    if (!isCollaboratorView) {
      const created = await shoppingListActions.addManualItem(weekKey, {
        ...input,
        ...(currentOwnerId ? { addedByOwnerId: currentOwnerId } : {}),
        ...(currentUserName ? { addedByName: currentUserName } : {}),
      });
      if (!created) return null;
      dispatchSharedMutation({
        type: "add-manual-item",
        item: created,
        updatedAt: nowIso,
      });
      return created.id;
    }

    const manualItem: ShoppingManualItem = {
      id: createManualItemId(),
      name: input.name.trim(),
      ...(input.quantityLabel ? { quantityLabel: input.quantityLabel } : {}),
      ...(input.foodId ? { foodId: input.foodId } : {}),
      ...(input.grams !== undefined ? { grams: input.grams } : {}),
      ...(input.count !== undefined ? { count: input.count } : {}),
      ...(input.unitLabel ? { unitLabel: input.unitLabel } : {}),
      aisle: input.aisle,
      checked: false,
      ...(currentOwnerId ? { addedByOwnerId: currentOwnerId } : {}),
      ...(currentUserName ? { addedByName: currentUserName } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    dispatchSharedMutation({
      type: "add-manual-item",
      item: manualItem,
      updatedAt: nowIso,
    });
    return manualItem.id;
  };

  const handleUndoAddItem = async (itemId: string) => {
    const nowIso = new Date().toISOString();
    if (!isCollaboratorView) {
      await shoppingListActions.removeManualItem(weekKey, itemId);
    }
    dispatchSharedMutation({
      type: "remove-manual-item",
      itemId,
      updatedAt: nowIso,
    });
  };

  const handleAddMeal = async (meal: Omit<ShoppingAddedMeal, "id" | "createdAt">) => {
    const nowIso = new Date().toISOString();
    if (!isCollaboratorView) {
      const created = await shoppingListActions.addMealToShoppingList(weekKey, {
        ...meal,
        ...(currentOwnerId ? { addedByOwnerId: currentOwnerId } : {}),
        ...(currentUserName ? { addedByName: currentUserName } : {}),
      });
      if (!created) return;
      dispatchSharedMutation({
        type: "add-meal",
        meal: created,
        updatedAt: nowIso,
      });
      setNotice(`Added ${created.title} (${created.ingredients.length} ingredients).`);
      return;
    }

    const created: ShoppingAddedMeal = {
      ...meal,
      id: `added-meal:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
      ...(currentOwnerId ? { addedByOwnerId: currentOwnerId } : {}),
      ...(currentUserName ? { addedByName: currentUserName } : {}),
      createdAt: nowIso,
    };
    dispatchSharedMutation({
      type: "add-meal",
      meal: created,
      updatedAt: nowIso,
    });
    setNotice(`Added ${created.title} to ${activeOwnerName}'s list.`);
  };

  const handleRemoveAddedMeal = (meal: ShoppingAddedMeal) => {
    const nowIso = new Date().toISOString();
    setDetailAddedMeal(null);
    if (!isCollaboratorView) {
      void shoppingListActions.removeAddedMeal(weekKey, meal.id);
    }
    dispatchSharedMutation({
      type: "remove-meal",
      mealId: meal.id,
      updatedAt: nowIso,
    });
    scheduleUndo({
      label: `Removed ${meal.title}`,
      onUndo: async () => {
        const undoIso = new Date().toISOString();
        if (!isCollaboratorView) {
          const restored = await shoppingListActions.addMealToShoppingList(weekKey, {
            sourceKind: meal.sourceKind,
            sourceId: meal.sourceId,
            title: meal.title,
            multiplierLabel: meal.multiplierLabel,
            ...(meal.servings !== undefined ? { servings: meal.servings } : {}),
            ...(meal.batches !== undefined ? { batches: meal.batches } : {}),
            ingredients: meal.ingredients,
            ...(meal.addedByOwnerId ? { addedByOwnerId: meal.addedByOwnerId } : {}),
            ...(meal.addedByName ? { addedByName: meal.addedByName } : {}),
          });
          if (restored) {
            dispatchSharedMutation({ type: "add-meal", meal: restored, updatedAt: undoIso });
          }
        } else {
          dispatchSharedMutation({
            type: "add-meal",
            meal: { ...meal, id: `added-meal:${Date.now()}:undo` },
            updatedAt: undoIso,
          });
        }
      },
    });
  };

  const handleDismissItem = (item: ShoppingListViewItem, reason: "already-have" | "removed") => {
    const nowIso = new Date().toISOString();
    const recordInput = {
      key: item.key,
      name: item.name,
      aisle: item.aisle,
      dismissedRequiredGrams: item.requiredGrams,
      reason,
      ...(currentOwnerId ? { dismissedByOwnerId: currentOwnerId } : {}),
      ...(currentUserName ? { dismissedByName: currentUserName } : {}),
    };
    if (!isCollaboratorView) {
      void shoppingListActions.dismissItem(weekKey, recordInput, {
        rangeStart: view.rangeStart,
        rangeEnd: view.rangeEnd,
      });
    }
    dispatchSharedMutation({
      type: "dismiss-item",
      record: { ...recordInput, dismissedAt: nowIso },
      updatedAt: nowIso,
    });
    scheduleUndo({
      label: reason === "already-have" ? `Marked "${item.name}" already have` : `Hid "${item.name}"`,
      onUndo: () => {
        handleRestoreHiddenItem(item.key);
      },
    });
  };

  const handleRestoreHiddenItem = (itemKey: string) => {
    const nowIso = new Date().toISOString();
    if (!isCollaboratorView) {
      void shoppingListActions.restoreDismissedItem(weekKey, itemKey, {
        rangeStart: view.rangeStart,
        rangeEnd: view.rangeEnd,
      });
    }
    dispatchSharedMutation({
      type: "restore-item",
      itemKey,
      updatedAt: nowIso,
    });
  };

  const handleEditManualQuantity = (item: ShoppingManualItem, patch: { grams?: number; quantityLabel?: string }) => {
    const nowIso = new Date().toISOString();
    let nextCount: number | undefined = item.count;
    if (patch.grams !== undefined && item.count !== undefined && item.count > 0) {
      if (item.grams !== undefined && item.grams > 0) {
        const scaled = Math.round(item.count * (patch.grams / item.grams) * 100) / 100;
        nextCount = scaled > 0 ? scaled : undefined;
      } else {
        nextCount = undefined;
      }
    }
    const resolvedPatch = {
      ...patch,
      ...(nextCount !== item.count ? { count: nextCount } : {}),
    };
    if (!isCollaboratorView) {
      void shoppingListActions.updateManualItemQuantity(weekKey, item.id, resolvedPatch);
    }
    dispatchSharedMutation({
      type: "update-manual-item",
      itemId: item.id,
      ...(resolvedPatch.grams !== undefined ? { grams: resolvedPatch.grams } : {}),
      ...(nextCount !== undefined ? { count: nextCount } : {}),
      ...(resolvedPatch.quantityLabel !== undefined ? { quantityLabel: resolvedPatch.quantityLabel } : {}),
      updatedAt: nowIso,
    });
  };

  const handleMoveToAisle = (target: ShoppingItemActionTarget, aisle: ShoppingAisle) => {
    const nowIso = new Date().toISOString();
    if (target.kind === "manual-item") {
      if (!isCollaboratorView) {
        void shoppingListActions.updateManualItemQuantity(weekKey, target.item.id, { aisle });
      }
      dispatchSharedMutation({
        type: "update-manual-item",
        itemId: target.item.id,
        aisle,
        updatedAt: nowIso,
      });
      return;
    }

    const overrideKey = target.item.foodId ?? target.item.key;
    if (!isCollaboratorView) {
      void shoppingListActions.setAisleOverride(overrideKey, aisle);
    }
    dispatchSharedMutation({
      type: "set-aisle-override",
      overrideKey,
      aisle,
      updatedAt: nowIso,
    });
  };

  const openActionSheet = (target: ShoppingItemActionTarget, initialMode: "menu" | "confirm-remove" = "menu") => {
    setOpenSwipeRowKey(null);
    setActionInitialMode(initialMode);
    setActionTarget(target);
  };

  const handleDeleteListItem = (item: ShoppingListViewItem) => {
    if (item.plannedGrams > 0) {
      handleDismissItem(item, "removed");
      return;
    }

    const rawAddedMeals = isCollaboratorView
      ? (activeEnvelope?.snapshot?.addedMeals ?? [])
      : (record?.addedMeals ?? []);
    const undoSnap = captureDeletedListItemUndoSnapshot({
      item,
      manualItems: allRawManualItems,
      addedMeals: rawAddedMeals,
    });

    handleRemoveOnlyAddedPortion(item);
    scheduleUndo({
      label: `Removed ${item.name}`,
      onUndo: async () => {
        const undoIso = new Date().toISOString();

        for (const { meal, hadOtherIngredients } of undoSnap.affectedMeals) {
          if (hadOtherIngredients) {
            if (!isCollaboratorView) {
              await shoppingListActions.removeAddedMeal(weekKey, meal.id);
            }
            dispatchSharedMutation({
              type: "remove-meal",
              mealId: meal.id,
              updatedAt: undoIso,
            });
          }
          if (!isCollaboratorView) {
            const restored = await shoppingListActions.addMealToShoppingList(weekKey, {
              sourceKind: meal.sourceKind,
              sourceId: meal.sourceId,
              title: meal.title,
              multiplierLabel: meal.multiplierLabel,
              ...(meal.servings !== undefined ? { servings: meal.servings } : {}),
              ...(meal.batches !== undefined ? { batches: meal.batches } : {}),
              ingredients: meal.ingredients,
              ...(meal.addedByOwnerId ? { addedByOwnerId: meal.addedByOwnerId } : {}),
              ...(meal.addedByName ? { addedByName: meal.addedByName } : {}),
            });
            if (restored) {
              dispatchSharedMutation({ type: "add-meal", meal: restored, updatedAt: undoIso });
            }
          } else {
            dispatchSharedMutation({
              type: "add-meal",
              meal: { ...meal, id: `added-meal:${Date.now()}:${Math.random().toString(36).slice(2, 6)}:undo` },
              updatedAt: undoIso,
            });
          }
        }

        for (const manual of undoSnap.removedManualItems) {
          await handleAddFoodItem({
            ...(manual.foodId ? { foodId: manual.foodId } : {}),
            name: manual.name,
            ...(manual.grams !== undefined ? { grams: manual.grams } : {}),
            ...(manual.count !== undefined ? { count: manual.count } : {}),
            ...(manual.unitLabel ? { unitLabel: manual.unitLabel } : {}),
            ...(manual.quantityLabel ? { quantityLabel: manual.quantityLabel } : {}),
            aisle: manual.aisle,
          });
        }

        if (undoSnap.acquired) {
          const coveredDates = enumerateShoppingDateRange(activeView.rangeStart, activeView.rangeEnd);
          if (!isCollaboratorView) {
            await shoppingListActions.setItemAcquired(
              weekKey,
              item.key,
              {
                grams: undoSnap.acquired.grams,
                ...(undoSnap.acquired.count !== undefined ? { count: undoSnap.acquired.count } : {}),
                name: item.name,
                aisle: item.aisle,
                ...(currentOwnerId ? { checkedByOwnerId: currentOwnerId } : {}),
                ...(currentUserName ? { checkedByName: currentUserName } : {}),
              },
              buildTripStartContext(),
            );
          }
          dispatchSharedMutation({
            type: "set-acquired",
            itemKey: item.key,
            grams: undoSnap.acquired.grams,
            ...(undoSnap.acquired.count !== undefined ? { count: undoSnap.acquired.count } : {}),
            name: item.name,
            aisle: item.aisle,
            coveredDates,
            updatedAt: undoIso,
          });
        }
      },
    });
  };

  const handleSwipeDeletePlanItem = (item: ShoppingListViewItem) => {
    if (item.plannedGrams > 0) {
      openActionSheet({ kind: "list-item", item }, "confirm-remove");
      return;
    }
    setOpenSwipeRowKey(null);
    handleDeleteListItem(item);
  };

  const handleRemoveManualItem = (item: ShoppingManualItem) => {
    const nowIso = new Date().toISOString();
    if (!isCollaboratorView) {
      void shoppingListActions.removeManualItem(weekKey, item.id);
    }
    dispatchSharedMutation({
      type: "remove-manual-item",
      itemId: item.id,
      updatedAt: nowIso,
    });
    scheduleUndo({
      label: `Removed ${item.name}`,
      onUndo: async () => {
        await handleAddFoodItem({
          ...(item.foodId ? { foodId: item.foodId } : {}),
          name: item.name,
          ...(item.grams !== undefined ? { grams: item.grams } : {}),
          ...(item.count !== undefined ? { count: item.count } : {}),
          ...(item.unitLabel ? { unitLabel: item.unitLabel } : {}),
          ...(item.quantityLabel ? { quantityLabel: item.quantityLabel } : {}),
          aisle: item.aisle,
        });
      },
    });
  };

  const handleRemoveOnlyAddedPortion = (item: ShoppingListViewItem) => {
    const nowIso = new Date().toISOString();
    if (!isCollaboratorView) {
      void shoppingListActions.removeAddedPortionOfItem(weekKey, item.key);
    }
    dispatchSharedMutation({
      type: "remove-added-portion",
      itemKey: item.key,
      updatedAt: nowIso,
    });
  };

  const handleResetChecks = () => {
    confirmDestructiveAction({
      title: "Reset checks?",
      message: hasActiveOwnedShares
        ? "This will reset check-offs for everyone on your shared list. Manual items and aisle moves stay saved."
        : "Clear all checked items for this week? Manual items and aisle moves stay saved.",
      confirmLabel: "Reset",
      onConfirm: () => {
        const nowIso = new Date().toISOString();
        void shoppingListActions.resetWeekList(weekKey);
        dispatchSharedMutation({ type: "reset-checks", updatedAt: nowIso });
        setNotice("Shopping checks reset.");
      },
    });
  };

  const handleLeaveSharedList = () => {
    if (!authContext || !activeEnvelope?.shareId) return;
    const shareId = activeEnvelope.shareId;
    const ownerId = activeEnvelope.ownerId;
    confirmDestructiveAction({
      title: `Leave ${activeOwnerName}'s list?`,
      message: `You will stop seeing ${activeOwnerName}'s live shopping list unless they invite you again.`,
      confirmLabel: "Leave",
      onConfirm: () => {
        setErrorNotice(null);
        void sharedShoppingActions
          .revokeMember(authContext, shareId, ownerId)
          .then(() => {
            setNotice(`Left ${activeOwnerName}'s shopping list.`);
          })
          .catch(() => {
            setErrorNotice("Could not leave shared list right now. Try again.");
          });
      },
    });
  };

  const handleShareText = async (includeChecked: boolean) => {
    setShareSheetOpen(false);
    const title = `Shopping List (${rangeLabel})`;
    const text = formatShoppingListShareText(activeView, { includeChecked, title });
    try {
      const outcome = await deliverShareText(text, title);
      if (outcome === "copied") {
        setNotice("Copied shopping list to clipboard.");
      } else if (outcome === "unavailable") {
        setNotice("Sharing is not available in this browser.");
      }
    } catch {
      setNotice("Could not share shopping list.");
    }
  };

  const publishAfterInvite = (res: InviteShoppingMemberResponse) => {
    if (!authContext || !currentOwnerId) return;
    if (res.status === "invited" || res.status === "already-shared") {
      // Publish the owner's current snapshot immediately so the invitee has items right upon accepting.
      void sharedShoppingActions.publishSnapshot(authContext, {
        ownerId: currentOwnerId,
        weekKey: view.weekKey,
        rangeStart: view.rangeStart,
        rangeEnd: view.rangeEnd,
        snapshot: ownerSnapshot,
      });
    }
  };

  const handleInviteByEmail = async (email: string) => {
    if (!authContext || !currentOwnerId) {
      throw new Error("Sign in required");
    }
    const res = await sharedShoppingActions.inviteMember(authContext, email);
    publishAfterInvite(res);
    return res;
  };

  const handleInviteFriend = async (friendOwnerId: string) => {
    if (!authContext || !currentOwnerId) {
      throw new Error("Sign in required");
    }
    try {
      const res = await sharedShoppingActions.inviteFriend(authContext, friendOwnerId);
      publishAfterInvite(res);
      return res;
    } catch (err) {
      if (err instanceof SharedShoppingApiError && (err.status === 403 || err.status === 404)) {
        void friendsActions.refreshFriends();
      }
      throw err;
    }
  };

  const handleRespondInvite = async (shareId: string, action: "accept" | "decline", ownerLabel: string) => {
    if (!authContext || respondingInviteId) return;
    setRespondingInviteId(shareId);
    try {
      await sharedShoppingActions.respondInvite(authContext, shareId, action);
      void notificationsActions.refresh({ force: true });
      setNotice(action === "accept" ? `Joined ${ownerLabel}'s shopping list.` : `Declined invite from ${ownerLabel}.`);
    } catch {
      setNotice("Could not update invite right now. Try again.");
    } finally {
      setRespondingInviteId(null);
    }
  };

  const renderPlanItemRow = (item: ShoppingListViewItem, index: number, scopePrefix: "aisle" | "meal" = "aisle") => {
    const isAcquired = item.status === "acquired";
    const isNeedMore = item.status === "need-more";
    const isRemotelyDimmed = remotelyCheckedSet.has(item.key);
    const rowKey = `${activeOwnerId ?? "local"}:${activeView.weekKey}:${scopePrefix}:plan:${item.key}`;

    const boughtBySuffix = item.checkedByName ? ` by ${item.checkedByName}` : "";

    return (
      <View key={item.key} style={index > 0 ? st.itemRowBorder : undefined}>
        <ShoppingSwipeRow
          itemLabel={item.name}
          isDone={isAcquired}
          disabled={isAccessRemoved}
          dismissOnDelete={item.plannedGrams <= 0}
          forceClosed={openSwipeRowKey !== rowKey}
          onOpen={() => setOpenSwipeRowKey(rowKey)}
          onToggleDone={() => handleTogglePlanItem(item)}
          onDelete={() => handleSwipeDeletePlanItem(item)}
        >
          <View
            style={[
              st.itemRow,
              isNeedMore ? st.itemRowNeedMore : null,
              isRemotelyDimmed ? st.itemRowRemotelyDimmed : null,
            ]}
          >
            <Tappable
              label={`${isAcquired ? "Uncheck" : "Check off"} ${item.name}`}
              selected={isAcquired}
              onPress={() => handleTogglePlanItem(item)}
              style={st.itemMainTap}
            >
              <Icon
                name={isAcquired ? "checkCircle" : "circleOutline"}
                size={22}
                color={isAcquired ? "success" : isNeedMore ? "warning" : "textMuted"}
              />
              <View style={st.itemTextCol}>
                <Text
                  variant="bodyStrong"
                  color={isAcquired ? "textMuted" : "text"}
                  style={isAcquired ? st.strikeText : undefined}
                >
                  {item.name}
                </Text>
                <View style={st.itemSubtitleRow}>
                  {isNeedMore ? (
                    <Text variant="caption" color="warning">
                      {`Bought ${formatGramsWithUnit(item.acquiredGrams)}${boughtBySuffix} · Need +${formatGramsWithUnit(item.deltaGrams ?? 0)} more`}
                    </Text>
                  ) : isAcquired ? (
                    <Text variant="caption" color="textMuted">
                      {item.checkedByName
                        ? `Checked off by ${item.checkedByName}`
                        : item.spareGrams !== undefined && item.spareGrams > 0
                          ? (item.statusNote ?? `${formatGramsWithUnit(item.spareGrams)} spare`)
                          : (item.statusNote ?? `${formatGramsWithUnit(item.acquiredGrams)} bought`)}
                    </Text>
                  ) : (
                    <Text variant="caption" color="textMuted">
                      {item.mealCount > 0
                        ? `${item.mealCount} ${item.mealCount === 1 ? "meal" : "meals"}`
                        : item.addedMealCount > 0
                          ? "Added meal"
                          : "Shopping item"}
                    </Text>
                  )}
                  {item.isCooked ? <Badge label="cooked" tone="neutral" /> : null}
                </View>
              </View>
              <View style={st.itemRightCol}>
                <Text variant="smallStrong" color={isNeedMore ? "warning" : isAcquired ? "textMuted" : "text"} tabular>
                  {isNeedMore && item.deltaGrams !== undefined
                    ? `+${formatGramsWithUnit(item.deltaGrams)}`
                    : item.requiredLabel}
                </Text>
              </View>
            </Tappable>
            <IconButton
              icon="dots"
              label={`Actions for ${item.name}`}
              size={18}
              color="textMuted"
              onPress={() => openActionSheet({ kind: "list-item", item }, "menu")}
            />
          </View>
        </ShoppingSwipeRow>
      </View>
    );
  };

  const renderManualItemRow = (manual: ShoppingManualItem, hasTopBorder: boolean, scopePrefix: "aisle" | "meal") => {
    const isRemotelyDimmed = remotelyCheckedSet.has(`manual:${manual.id}`);
    const rightQty = manual.quantityLabel ?? (manual.grams !== undefined ? formatGramsWithUnit(manual.grams) : null);
    const rowKey = `${activeOwnerId ?? "local"}:${activeView.weekKey}:${scopePrefix}:manual:${manual.id}`;

    return (
      <View key={manual.id} style={hasTopBorder ? st.itemRowBorder : undefined}>
        <ShoppingSwipeRow
          itemLabel={manual.name}
          isDone={manual.checked}
          disabled={isAccessRemoved}
          dismissOnDelete
          forceClosed={openSwipeRowKey !== rowKey}
          onOpen={() => setOpenSwipeRowKey(rowKey)}
          onToggleDone={() => handleToggleManualItem(manual)}
          onDelete={() => handleRemoveManualItem(manual)}
        >
          <View style={[st.itemRow, isRemotelyDimmed ? st.itemRowRemotelyDimmed : null]}>
            <Tappable
              label={`${manual.checked ? "Uncheck" : "Check off"} ${manual.name}`}
              selected={manual.checked}
              onPress={() => handleToggleManualItem(manual)}
              style={st.itemMainTap}
            >
              <Icon
                name={manual.checked ? "checkCircle" : "circleOutline"}
                size={22}
                color={manual.checked ? "success" : "textMuted"}
              />
              <View style={st.itemTextCol}>
                <Text
                  variant="bodyStrong"
                  color={manual.checked ? "textMuted" : "text"}
                  style={manual.checked ? st.strikeText : undefined}
                >
                  {manual.name}
                </Text>
                <View style={st.itemSubtitleRow}>
                  {manual.checked && manual.checkedByName ? (
                    <Text variant="caption" color="textMuted">
                      Checked off by {manual.checkedByName}
                    </Text>
                  ) : manual.addedByName ? (
                    <Text variant="caption" color="textMuted">
                      Added by {manual.addedByName}
                    </Text>
                  ) : manual.foodId ? (
                    <Text variant="caption" color="textMuted">
                      Added via search
                    </Text>
                  ) : (
                    <Badge label="Manual" tone="neutral" />
                  )}
                </View>
              </View>
              {rightQty ? (
                <View style={st.itemRightCol}>
                  <Text variant="smallStrong" color={manual.checked ? "textMuted" : "text"} tabular>
                    {rightQty}
                  </Text>
                </View>
              ) : null}
            </Tappable>
            <IconButton
              icon="dots"
              label={`Actions for ${manual.name}`}
              size={18}
              color="textMuted"
              onPress={() => openActionSheet({ kind: "manual-item", item: manual }, "menu")}
            />
          </View>
        </ShoppingSwipeRow>
      </View>
    );
  };

  const renderMealGroupCard = (group: ShoppingMealGroup) => {
    const addedMealObj =
      group.sourceKind === "added-meal" ? activeView.addedMeals.find((m) => m.id === group.sourceId) : undefined;

    return (
      <Card key={group.id} style={st.aisleCard}>
        <View style={st.mealCardHeader}>
          <View style={st.mealCardHeaderLeft}>
            <Text variant="bodyStrong" numberOfLines={2}>
              {group.title}
            </Text>
            <Text variant="caption" color="textMuted" numberOfLines={1}>
              {group.subtitle}
            </Text>
          </View>
          <View style={st.mealCardHeaderRight}>
            <Badge
              label={group.toBuyCount > 0 ? `${group.boughtCount}/${group.totalItems}` : "In cart"}
              tone={group.toBuyCount > 0 ? "primary" : "success"}
            />
            {addedMealObj ? (
              <IconButton
                icon="dots"
                label={`Manage added meal ${group.title}`}
                size={18}
                color="textMuted"
                onPress={() => setDetailAddedMeal(addedMealObj)}
              />
            ) : null}
          </View>
        </View>
        {group.items.map((ing, idx) => {
          const fullItem = allActiveItemsByKey.get(ing.key);
          const isRemotelyDimmed = remotelyCheckedSet.has(ing.key);
          const isPartial = !ing.checked && ing.partialAcquiredGrams !== undefined && ing.partialAcquiredGrams > 0;
          const rowKey = `${activeOwnerId ?? "local"}:${activeView.weekKey}:meal:${group.id}:${ing.key}`;

          return (
            <View key={rowKey} style={idx > 0 ? st.itemRowBorder : undefined}>
              <ShoppingSwipeRow
                itemLabel={ing.name}
                isDone={ing.checked}
                disabled={isAccessRemoved || !fullItem}
                dismissOnDelete={fullItem ? fullItem.plannedGrams <= 0 : false}
                forceClosed={openSwipeRowKey !== rowKey}
                onOpen={() => setOpenSwipeRowKey(rowKey)}
                onToggleDone={() => handleToggleMealGroupItem(group, ing)}
                onDelete={() => {
                  if (fullItem) {
                    handleSwipeDeletePlanItem(fullItem);
                  }
                }}
              >
                <View
                  style={[
                    st.itemRow,
                    isPartial ? st.itemRowNeedMore : null,
                    isRemotelyDimmed ? st.itemRowRemotelyDimmed : null,
                  ]}
                >
                  <Tappable
                    label={`${ing.checked ? "Uncheck" : "Check off"} ${ing.name} for ${group.title}`}
                    selected={ing.checked}
                    onPress={() => handleToggleMealGroupItem(group, ing)}
                    style={st.itemMainTap}
                  >
                    <Icon
                      name={ing.checked ? "checkCircle" : "circleOutline"}
                      size={22}
                      color={ing.checked ? "success" : isPartial ? "warning" : "textMuted"}
                    />
                    <View style={st.itemTextCol}>
                      <Text
                        variant="bodyStrong"
                        color={ing.checked ? "textMuted" : "text"}
                        style={ing.checked ? st.strikeText : undefined}
                      >
                        {ing.name}
                      </Text>
                      <View style={st.itemSubtitleRow}>
                        {ing.checked && ing.checkedByName ? (
                          <Text variant="caption" color="textMuted">
                            Checked off by {ing.checkedByName}
                          </Text>
                        ) : isPartial ? (
                          <Text variant="caption" color="warning">
                            Bought {formatGramsWithUnit(ing.partialAcquiredGrams ?? 0)} of{" "}
                            {formatGramsWithUnit(ing.grams)}
                          </Text>
                        ) : (
                          <Text variant="caption" color="textMuted">
                            {SHOPPING_AISLE_LABELS[ing.aisle]}
                          </Text>
                        )}
                        {ing.isCooked ? <Badge label="cooked" tone="neutral" /> : null}
                      </View>
                    </View>
                    <View style={st.itemRightCol}>
                      <Text
                        variant="smallStrong"
                        color={ing.checked ? "textMuted" : isPartial ? "warning" : "text"}
                        tabular
                      >
                        {ing.requiredLabel}
                      </Text>
                    </View>
                  </Tappable>
                  {fullItem ? (
                    <IconButton
                      icon="dots"
                      label={`Actions for ${ing.name}`}
                      size={18}
                      color="textMuted"
                      onPress={() => openActionSheet({ kind: "list-item", item: fullItem }, "menu")}
                    />
                  ) : null}
                </View>
              </ShoppingSwipeRow>
            </View>
          );
        })}
      </Card>
    );
  };

  const targetListLabel = isCollaboratorView ? `${activeOwnerName}'s list` : "My list";

  return (
    <View style={st.root}>
      <ScrollView
        contentContainerStyle={st.content}
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={() => setOpenSwipeRowKey(null)}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              void handlePullRefresh();
            }}
            tintColor={colors.primary}
          />
        }
      >
        {/* List Switcher & Live Sync Status */}
        {showSharedControls ? (
          <View style={{ gap: space.xs }}>
            {totalSwitchableLists === 2 && memberEnvelopes[0] ? (
              <View style={st.switcherRow}>
                <Tappable
                  label="Switch to My list"
                  selected={!isCollaboratorView}
                  onPress={() => {
                    void sharedShoppingActions.setSelectedListOwnerId(null);
                  }}
                  style={[st.switcherPill, !isCollaboratorView ? st.switcherPillActive : null]}
                >
                  {!isCollaboratorView && syncStatus.showGreenDot ? <View style={st.liveDot} /> : null}
                  <Text variant="smallStrong" color={!isCollaboratorView ? "primary" : "text"} numberOfLines={1}>
                    {hasActiveOwnedShares ? `My list · Shared (${activeOwnedMembers.length})` : "My list"}
                  </Text>
                </Tappable>
                <Tappable
                  label={`Switch to ${memberEnvelopes[0].ownerName ?? "Partner"}'s list`}
                  selected={isCollaboratorView}
                  onPress={() => {
                    void sharedShoppingActions.setSelectedListOwnerId(memberEnvelopes[0]!.ownerId);
                  }}
                  style={[st.switcherPill, isCollaboratorView ? st.switcherPillActive : null]}
                >
                  {isCollaboratorView && syncStatus.showGreenDot ? <View style={st.liveDot} /> : null}
                  <Text variant="smallStrong" color={isCollaboratorView ? "primary" : "text"} numberOfLines={1}>
                    {`${memberEnvelopes[0].ownerName ?? "Partner"}'s list`}
                  </Text>
                </Tappable>
              </View>
            ) : totalSwitchableLists >= 3 ? (
              <Tappable
                label="Choose shopping list"
                onPress={() => setListPickerOpen(true)}
                style={[st.switcherPill, st.switcherPillActive]}
              >
                {syncStatus.showGreenDot ? <View style={st.liveDot} /> : null}
                <Text variant="smallStrong" color="primary" numberOfLines={1}>
                  {isCollaboratorView
                    ? `${activeOwnerName}'s list`
                    : hasActiveOwnedShares
                      ? `My list · Shared (${activeOwnedMembers.length})`
                      : "My list"}
                </Text>
                <Icon name="chevronDown" size={16} color="primary" />
              </Tappable>
            ) : null}

            {isCollaboratorView || hasActiveOwnedShares ? (
              <View style={st.syncStatusRow}>
                <View style={st.syncStatusLeft}>
                  {syncStatus.showGreenDot ? (
                    <View style={st.liveDot} />
                  ) : syncStatus.kind === "offline" ? (
                    <Icon name="wifiOff" size={14} color="warning" />
                  ) : null}
                  <Text
                    variant="caption"
                    color={
                      syncStatus.kind === "live"
                        ? "success"
                        : syncStatus.kind === "offline" || syncStatus.kind === "access-removed"
                          ? "warning"
                          : "textMuted"
                    }
                    numberOfLines={1}
                  >
                    {syncStatus.label}
                  </Text>
                </View>
                {isAccessRemoved ? (
                  <Button
                    title="Back to My list"
                    variant="outline"
                    size="sm"
                    onPress={() => {
                      void sharedShoppingActions.setSelectedListOwnerId(null);
                    }}
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Pending Invites Banner */}
        {isSignedIn && sharedSnap.pendingInvites.length > 0
          ? sharedSnap.pendingInvites.map((invite) => {
              const ownerLabel = invite.ownerName ?? invite.ownerEmailMasked;
              const busy = respondingInviteId === invite.shareId;
              return (
                <Card key={invite.shareId} tone="brand" style={st.inviteCard}>
                  <Text variant="bodyStrong" color="text">
                    {ownerLabel} invited you to share their shopping list permanently
                  </Text>
                  <Text variant="caption" color="textMuted">
                    {invite.ownerEmailMasked}
                  </Text>
                  <View style={st.inviteActions}>
                    <Button
                      title="Accept"
                      size="sm"
                      loading={busy}
                      disabled={respondingInviteId !== null}
                      onPress={() => {
                        void handleRespondInvite(invite.shareId, "accept", ownerLabel);
                      }}
                      style={{ flex: 1 }}
                    />
                    <Button
                      title="Decline"
                      variant="outline"
                      size="sm"
                      disabled={respondingInviteId !== null}
                      onPress={() => {
                        void handleRespondInvite(invite.shareId, "decline", ownerLabel);
                      }}
                      style={{ flex: 1 }}
                    />
                  </View>
                </Card>
              );
            })
          : null}

        {/* Header Card: Date Range, Dual View Toggle, Progress, Share / Reset / Leave */}
        <Card style={st.headerCard}>
          {isCollaboratorView ? (
            <View style={st.rangePill}>
              <Icon name="calendar" size={16} color="primary" />
              <Text variant="smallStrong" color="text" numberOfLines={1} style={st.rangePillText}>
                {rangeLabel} · Locked to {activeOwnerName}
              </Text>
            </View>
          ) : (
            <View style={st.weekNavRow}>
              <IconButton
                icon="chevronLeft"
                label="Previous week"
                onPress={() => onChangeWeekKey(shiftDateKey(weekKey, -7))}
              />
              <Tappable
                label={`Change shopping date range (${rangeLabel}, ${rangeTag})`}
                onPress={openRangeSheet}
                style={st.rangePill}
              >
                <Icon name="calendar" size={16} color="primary" />
                <Text variant="smallStrong" color="text" numberOfLines={1} style={st.rangePillText}>
                  {rangeLabel} ({rangeTag})
                </Text>
                <Icon name="chevronDown" size={16} color="textMuted" />
              </Tappable>
              <IconButton
                icon="chevronRight"
                label="Next week"
                onPress={() => onChangeWeekKey(shiftDateKey(weekKey, 7))}
              />
            </View>
          )}

          {/* Dual View Toggle */}
          <View style={st.segmented}>
            <Tappable
              label="View by aisle"
              selected={shoppingSnap.viewMode === "aisle"}
              onPress={() => {
                setOpenSwipeRowKey(null);
                void shoppingListActions.setViewMode("aisle");
              }}
              style={[st.segmentBtn, shoppingSnap.viewMode === "aisle" ? st.segmentBtnActive : null]}
            >
              <Text variant="smallStrong" color={shoppingSnap.viewMode === "aisle" ? "primary" : "textMuted"}>
                By aisle
              </Text>
            </Tappable>
            <Tappable
              label="View by meal"
              selected={shoppingSnap.viewMode === "meal"}
              onPress={() => {
                setOpenSwipeRowKey(null);
                void shoppingListActions.setViewMode("meal");
              }}
              style={[st.segmentBtn, shoppingSnap.viewMode === "meal" ? st.segmentBtnActive : null]}
            >
              <Text variant="smallStrong" color={shoppingSnap.viewMode === "meal" ? "primary" : "textMuted"}>
                By meal
              </Text>
            </Tappable>
          </View>

          {!isEmpty ? (
            <>
              <View style={st.progressTop}>
                <Text variant="smallStrong" color="text" tabular>
                  {activeView.summary.acquiredCount} / {activeView.summary.totalItems} in cart ·{" "}
                  {activeView.summary.progressPct}%
                </Text>
                {activeView.summary.totalItems === 0 ? (
                  <Badge label="No active items" tone="neutral" />
                ) : activeView.summary.toBuyCount > 0 ? (
                  <Badge label={`${activeView.summary.toBuyCount} to buy`} tone="primary" />
                ) : (
                  <Badge label="All in cart" tone="success" />
                )}
              </View>
              <View style={st.progressTrack}>
                <View
                  style={[
                    st.progressFill,
                    activeView.summary.progressPct >= 100 ? st.progressFillSuccess : st.progressFillPrimary,
                    { width: `${Math.min(100, Math.max(0, activeView.summary.progressPct))}%` },
                  ]}
                />
              </View>
            </>
          ) : null}

          <View style={st.actionRow}>
            {!isCollaboratorView ? (
              <>
                {ownedShareSummary ? (
                  <View style={st.actionRowLeft}>
                    <Tappable
                      label={`${ownedShareSummary.label}. Manage sharing`}
                      onPress={() => setShareSheetOpen(true)}
                      style={[
                        st.sharedStatusPill,
                        ownedShareSummary.tone === "warning" ? st.sharedStatusPillPending : null,
                      ]}
                    >
                      <Icon name="users" size={14} color={ownedShareSummary.tone} />
                      <Text
                        variant="caption"
                        color={ownedShareSummary.tone}
                        numberOfLines={1}
                        style={st.sharedStatusText}
                      >
                        {ownedShareSummary.label}
                      </Text>
                    </Tappable>
                  </View>
                ) : null}
                <View style={st.actionRowRight}>
                  {canResetChecks ? (
                    <Button title="Reset checks" icon="refresh" variant="ghost" size="sm" onPress={handleResetChecks} />
                  ) : null}
                  <Button
                    title="Share"
                    icon="share"
                    variant="outline"
                    size="sm"
                    onPress={() => setShareSheetOpen(true)}
                  />
                </View>
              </>
            ) : (
              <>
                <View style={st.actionRowLeft}>
                  <View style={st.sharedStatusPill}>
                    <Icon name="users" size={14} color="primary" />
                    <Text variant="caption" color="primary" numberOfLines={1} style={st.sharedStatusText}>
                      Shared by {activeOwnerName ?? "Partner"}
                    </Text>
                  </View>
                </View>
                <View style={st.actionRowRight}>
                  {activeEnvelope?.shareId && !isAccessRemoved ? (
                    <Button title="Leave" variant="ghost" size="sm" onPress={handleLeaveSharedList} />
                  ) : null}
                  <Button
                    title="Export text"
                    icon="share"
                    variant="outline"
                    size="sm"
                    disabled={activeView.summary.totalItems === 0}
                    onPress={() => {
                      void handleShareText(false);
                    }}
                  />
                </View>
              </>
            )}
          </View>
        </Card>

        {notice ? (
          <View style={st.noticeBanner}>
            <Text variant="smallStrong" color="success" style={{ flex: 1 }}>
              {notice}
            </Text>
            <IconButton icon="close" label="Dismiss notice" size={18} color="success" onPress={() => setNotice(null)} />
          </View>
        ) : null}

        {errorNotice ? (
          <View style={st.errorBanner}>
            <Text variant="smallStrong" color="danger" style={{ flex: 1 }}>
              {errorNotice}
            </Text>
            <IconButton
              icon="close"
              label="Dismiss error"
              size={18}
              color="danger"
              onPress={() => setErrorNotice(null)}
            />
          </View>
        ) : null}

        {/* Partner Activity Banner */}
        {partnerActivity && activeOwnerId ? (
          <View style={st.activityBanner}>
            <Icon name="bolt" size={18} color="primary" />
            <Text variant="smallStrong" color="primary" style={{ flex: 1 }}>
              {partnerActivity.label}
            </Text>
            <Button
              title="View"
              variant="ghost"
              size="sm"
              onPress={() => {
                sharedShoppingActions.flushRemotelyCheckedInPlace();
                void sharedShoppingActions.markActivitySeen(activeOwnerId, partnerActivity.latestEventAt);
              }}
            />
          </View>
        ) : null}

        {activeView.summary.needMoreCount > 0 ? (
          <View style={st.deltaBanner}>
            <Icon name="bolt" size={18} color="warning" />
            <Text variant="smallStrong" color="warning" style={{ flex: 1 }}>
              List updated · {activeView.summary.needMoreCount}{" "}
              {activeView.summary.needMoreCount === 1 ? "item needs" : "items need"} more
            </Text>
          </View>
        ) : null}

        {/* Added Meals Chip Strip */}
        {activeView.addedMeals.length > 0 ? (
          <View style={st.addedMealsWrap}>
            <Text variant="caption" color="textMuted">
              ADDED MEALS
            </Text>
            <View style={st.addedMealsChips}>
              {activeView.addedMeals.map((meal) => (
                <Tappable
                  key={meal.id}
                  label={`Inspect added meal ${meal.title}`}
                  onPress={() => setDetailAddedMeal(meal)}
                  style={st.addedMealChip}
                >
                  <Text variant="caption" color="primary" numberOfLines={1} style={{ flexShrink: 1 }}>
                    {meal.title} ({meal.multiplierLabel})
                  </Text>
                  <Icon name="chevronDown" size={14} color="primary" />
                </Tappable>
              ))}
            </View>
          </View>
        ) : null}

        {/* Empty State */}
        {isEmpty ? (
          <Card tone="muted" style={st.emptyCard}>
            <Heading level={3}>{isAccessRemoved ? "Access removed" : "Nothing to buy yet"}</Heading>
            <Text variant="small" color="textMuted">
              {isAccessRemoved
                ? `You no longer have access to ${activeOwnerName}'s shared shopping list.`
                : isCollaboratorView
                  ? `${activeOwnerName} hasn't added any items for ${rangeLabel} yet. You can add items or meals below.`
                  : `No items for ${rangeLabel} yet. Add foods or meals below to start your shopping list.`}
            </Text>
            {isAccessRemoved ? (
              <View style={st.emptyActions}>
                <Button
                  title="Switch to My list"
                  variant="primary"
                  size="sm"
                  onPress={() => {
                    void sharedShoppingActions.setSelectedListOwnerId(null);
                  }}
                />
              </View>
            ) : null}
          </Card>
        ) : shoppingSnap.viewMode === "aisle" ? (
          /* BY AISLE VIEW */
          <>
            {activeView.aisleGroups.map((group) => (
              <View key={group.aisle} style={st.aisleSection}>
                <View style={st.aisleHeader}>
                  <Text variant="smallStrong" color="textMuted">
                    {SHOPPING_AISLE_LABELS[group.aisle].toUpperCase()}
                  </Text>
                  <Badge
                    label={group.toBuyCount > 0 ? `${group.toBuyCount} to buy` : "In cart"}
                    tone={group.toBuyCount > 0 ? "primary" : "success"}
                  />
                </View>
                <Card style={st.aisleCard}>
                  {group.items.map((item, idx) => renderPlanItemRow(item, idx))}
                  {group.manualItems.map((manual, idx) =>
                    renderManualItemRow(manual, group.items.length > 0 || idx > 0, "aisle"),
                  )}
                </Card>
              </View>
            ))}
          </>
        ) : (
          /* BY MEAL VIEW */
          <>
            {activeView.mealGroups.map((group) => renderMealGroupCard(group))}
            {extrasTotalCount > 0 ? (
              <Card style={st.aisleCard}>
                <View style={st.mealCardHeader}>
                  <View style={st.mealCardHeaderLeft}>
                    <Text variant="bodyStrong">Extras &amp; added items</Text>
                    <Text variant="caption" color="textMuted">
                      Items added via search or custom text
                    </Text>
                  </View>
                  <Badge
                    label={`${extrasBoughtCount}/${extrasTotalCount}`}
                    tone={extrasBoughtCount < extrasTotalCount ? "primary" : "success"}
                  />
                </View>
                {standaloneAddedListItems.map((item, idx) => renderPlanItemRow(item, idx, "meal"))}
                {allManualItems.map((manual, idx) =>
                  renderManualItemRow(manual, standaloneAddedListItems.length > 0 || idx > 0, "meal"),
                )}
              </Card>
            ) : null}
          </>
        )}

        {/* No Longer Needed Section */}
        {activeView.noLongerNeeded.length > 0 ? (
          <View style={st.aisleSection}>
            <View style={st.aisleHeader}>
              <Text variant="smallStrong" color="textMuted">
                NO LONGER NEEDED
              </Text>
              <Badge
                label={`${activeView.noLongerNeeded.length} ${activeView.noLongerNeeded.length === 1 ? "item" : "items"}`}
                tone="neutral"
              />
            </View>
            <Card style={st.aisleCard}>
              {activeView.noLongerNeeded.map((item, idx) => (
                <View key={item.key} style={[st.noLongerRow, idx > 0 ? st.itemRowBorder : null]}>
                  <View style={st.itemTextCol}>
                    <Text variant="bodyStrong" color="textMuted" style={st.strikeText}>
                      {item.name}
                    </Text>
                    <Text variant="caption" color="textMuted">
                      {item.statusNote ?? "No longer needed"}
                    </Text>
                  </View>
                  <View style={st.noLongerRight}>
                    <Text variant="smallStrong" color="textMuted" tabular>
                      0 g
                    </Text>
                    <Button
                      title="Dismiss"
                      variant="outline"
                      size="sm"
                      onPress={() => {
                        const nowIso = new Date().toISOString();
                        if (!isCollaboratorView) {
                          void shoppingListActions.unacquireItem(weekKey, item.key, {
                            rangeStart: view.rangeStart,
                            rangeEnd: view.rangeEnd,
                          });
                        }
                        dispatchSharedMutation({ type: "unacquire", itemKey: item.key, updatedAt: nowIso });
                      }}
                    />
                  </View>
                </View>
              ))}
            </Card>
          </View>
        ) : null}

        {/* Hidden Items Section (distinct from No Longer Needed, collapsed by default) */}
        {activeView.hiddenItems.length > 0 ? (
          <View style={st.aisleSection}>
            <Tappable
              label={`${hiddenExpanded ? "Collapse" : "Expand"} hidden shopping items`}
              onPress={() => setHiddenExpanded((prev) => !prev)}
              style={st.aisleHeader}
            >
              <Text variant="smallStrong" color="textMuted">
                {formatHiddenSectionHeader(activeView.hiddenItems, currentOwnerId)}
              </Text>
              <Icon name={hiddenExpanded ? "chevronUp" : "chevronDown"} size={18} color="textMuted" />
            </Tappable>
            {hiddenExpanded ? (
              <Card style={st.aisleCard}>
                {activeView.hiddenItems.map((hidden, idx) => (
                  <View key={hidden.key} style={[st.noLongerRow, idx > 0 ? st.itemRowBorder : null]}>
                    <View style={st.itemTextCol}>
                      <Text variant="bodyStrong" color="textMuted">
                        {hidden.name}
                      </Text>
                      <Text variant="caption" color="textMuted">
                        {hidden.reason === "already-have" ? "Already have it" : "Removed"}
                        {hidden.dismissedByName ? ` · ${hidden.dismissedByName}` : ""} · {hidden.requiredLabel}
                      </Text>
                    </View>
                    <Button
                      title="Restore"
                      variant="outline"
                      size="sm"
                      onPress={() => handleRestoreHiddenItem(hidden.key)}
                    />
                  </View>
                ))}
              </Card>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      {/* Undo Toast */}
      {undoToast ? (
        <View style={st.undoBar}>
          <Text variant="smallStrong" color="text" numberOfLines={1} style={{ flex: 1 }}>
            {undoToast.label}
          </Text>
          <Button
            title="Undo"
            variant="secondary"
            size="sm"
            onPress={() => {
              const fn = undoToast.onUndo;
              clearUndo();
              void fn();
            }}
          />
        </View>
      ) : null}

      {/* Pinned Bottom Action Bar */}
      {!isAccessRemoved ? (
        <View style={st.pinnedBottomBar}>
          <Button
            title="Add item"
            icon="plus"
            variant="secondary"
            size="sm"
            onPress={() => setAddItemSheetOpen(true)}
            style={{ flex: 1 }}
          />
          <Button
            title="Add meal"
            icon="plus"
            variant="primary"
            size="sm"
            onPress={() => setAddMealSheetOpen(true)}
            style={{ flex: 1 }}
          />
        </View>
      ) : null}

      {/* List Picker Sheet (3+ lists) */}
      <Sheet
        visible={listPickerOpen}
        onClose={() => setListPickerOpen(false)}
        title="Shopping lists"
        subtitle="Choose which list to view"
      >
        <ScrollView contentContainerStyle={st.sheetBody}>
          <Tappable
            label="Select My list"
            selected={!isCollaboratorView}
            onPress={() => {
              void sharedShoppingActions.setSelectedListOwnerId(null);
              setListPickerOpen(false);
            }}
            style={[st.pickerRow, !isCollaboratorView ? st.pickerRowActive : null]}
          >
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text variant="bodyStrong" color={!isCollaboratorView ? "primary" : "text"}>
                My list
              </Text>
              <Text variant="caption" color="textMuted">
                {hasActiveOwnedShares
                  ? `Shared with ${activeOwnedMembers.length} ${activeOwnedMembers.length === 1 ? "person" : "people"}`
                  : "Personal shopping list"}
              </Text>
            </View>
            <Badge label={`${view.summary.toBuyCount} to buy`} tone={!isCollaboratorView ? "primary" : "neutral"} />
          </Tappable>

          {memberEnvelopes.map((env) => {
            const active = isCollaboratorView && selectedOwnerId === env.ownerId;
            const ownerLabel = env.ownerName ?? env.snapshot?.ownerName ?? "Partner";
            const count = env.snapshot ? computeSnapshotToBuyCount(env.snapshot) : 0;
            return (
              <Tappable
                key={env.ownerId}
                label={`Select ${ownerLabel}'s list`}
                selected={active}
                onPress={() => {
                  void sharedShoppingActions.setSelectedListOwnerId(env.ownerId);
                  setListPickerOpen(false);
                }}
                style={[st.pickerRow, active ? st.pickerRowActive : null]}
              >
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text variant="bodyStrong" color={active ? "primary" : "text"}>
                    {ownerLabel}&apos;s list
                  </Text>
                  <Text variant="caption" color="textMuted">
                    {formatShortDate(env.rangeStart)} – {formatShortDate(env.rangeEnd)}
                  </Text>
                </View>
                <Badge label={`${count} to buy`} tone={active ? "primary" : "neutral"} />
              </Tappable>
            );
          })}
        </ScrollView>
      </Sheet>

      {/* Date Range Sheet (Owner only) */}
      <Sheet
        visible={rangeSheetOpen}
        onClose={() => setRangeSheetOpen(false)}
        title="Shopping date range"
        subtitle={rangeLabel}
        footer={
          <Button
            title={`Apply ${formatShortDate(draftStart)} – ${formatShortDate(draftEnd)}`}
            variant="primary"
            fullWidth
            onPress={() => applyRangePreset(draftStart, draftEnd)}
          />
        }
      >
        <View style={st.sheetBody}>
          <View style={st.sheetSection}>
            <Text variant="smallStrong" color="textMuted">
              QUICK PRESETS
            </Text>
            <View style={st.chipWrap}>
              <Tappable
                label="Full week Monday to Sunday"
                onPress={() => applyRangePreset(weekDates[0], weekDates[6])}
                style={[
                  st.chip,
                  view.rangeStart === weekDates[0] && view.rangeEnd === weekDates[6] ? st.chipActive : null,
                ]}
              >
                <Text variant="smallStrong" color="text">
                  Full week (Mon–Sun)
                </Text>
              </Tappable>
              {isCurrentWeek ? (
                <Tappable
                  label="Today through Sunday"
                  onPress={() => applyRangePreset(todayDateKey, weekDates[6])}
                  style={[
                    st.chip,
                    view.rangeStart === todayDateKey && view.rangeEnd === weekDates[6] ? st.chipActive : null,
                  ]}
                >
                  <Text variant="smallStrong" color="text">
                    Today → Sun
                  </Text>
                </Tappable>
              ) : null}
              <Tappable
                label="Monday to Wednesday"
                onPress={() => applyRangePreset(weekDates[0], weekDates[2])}
                style={[
                  st.chip,
                  view.rangeStart === weekDates[0] && view.rangeEnd === weekDates[2] ? st.chipActive : null,
                ]}
              >
                <Text variant="smallStrong" color="text">
                  Mon–Wed
                </Text>
              </Tappable>
              <Tappable
                label="Thursday to Sunday"
                onPress={() => applyRangePreset(weekDates[3], weekDates[6])}
                style={[
                  st.chip,
                  view.rangeStart === weekDates[3] && view.rangeEnd === weekDates[6] ? st.chipActive : null,
                ]}
              >
                <Text variant="smallStrong" color="text">
                  Thu–Sun
                </Text>
              </Tappable>
            </View>
          </View>

          <View style={st.sheetSection}>
            <Text variant="smallStrong" color="textMuted">
              START DAY
            </Text>
            <View style={st.dayPillRow}>
              {weekDates.map((d) => {
                const active = draftStart === d;
                return (
                  <Tappable
                    key={`start-${d}`}
                    label={`Start on ${formatShortDate(d)}`}
                    selected={active}
                    onPress={() => {
                      setDraftStart(d);
                      if (d > draftEnd) setDraftEnd(d);
                    }}
                    style={[st.dayPill, active ? st.dayPillActive : null]}
                  >
                    <Text variant="caption" color={active ? "primary" : "textMuted"}>
                      {WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(d)]}
                    </Text>
                    <Text variant="smallStrong" color={active ? "primary" : "text"} tabular>
                      {Number(d.slice(8, 10))}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
          </View>

          <View style={st.sheetSection}>
            <Text variant="smallStrong" color="textMuted">
              END DAY
            </Text>
            <View style={st.dayPillRow}>
              {weekDates.map((d) => {
                const active = draftEnd === d;
                return (
                  <Tappable
                    key={`end-${d}`}
                    label={`End on ${formatShortDate(d)}`}
                    selected={active}
                    onPress={() => {
                      setDraftEnd(d);
                      if (d < draftStart) setDraftStart(d);
                    }}
                    style={[st.dayPill, active ? st.dayPillActive : null]}
                  >
                    <Text variant="caption" color={active ? "primary" : "textMuted"}>
                      {WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(d)]}
                    </Text>
                    <Text variant="smallStrong" color={active ? "primary" : "text"} tabular>
                      {Number(d.slice(8, 10))}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
          </View>
        </View>
      </Sheet>

      {/* Added Meal Detail & Remove Sheet */}
      <Sheet
        visible={detailAddedMeal !== null}
        onClose={() => setDetailAddedMeal(null)}
        title={detailAddedMeal?.title ?? "Added meal"}
        subtitle={
          detailAddedMeal
            ? detailAddedMeal.addedByName
              ? `${detailAddedMeal.multiplierLabel} · Added by ${detailAddedMeal.addedByName}`
              : detailAddedMeal.multiplierLabel
            : undefined
        }
        footer={
          detailAddedMeal ? (
            <Button
              title="Remove meal from shopping list"
              icon="trash"
              variant="danger"
              fullWidth
              onPress={() => handleRemoveAddedMeal(detailAddedMeal)}
            />
          ) : undefined
        }
      >
        {detailAddedMeal ? (
          <ScrollView contentContainerStyle={st.sheetBody}>
            <Card>
              {detailAddedMeal.ingredients.map((ing, idx) => (
                <View
                  key={`${ing.foodId ?? ing.name}:${idx}`}
                  style={[st.detailIngredientRow, idx === 0 ? st.detailIngredientRowFirst : null]}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text variant="bodyStrong">{ing.name}</Text>
                    {ing.aisle ? (
                      <Text variant="caption" color="textMuted">
                        {SHOPPING_AISLE_LABELS[ing.aisle]}
                      </Text>
                    ) : null}
                  </View>
                  <Text variant="smallStrong" tabular>
                    {formatGramsWithUnit(ing.grams)}
                  </Text>
                </View>
              ))}
            </Card>
          </ScrollView>
        ) : null}
      </Sheet>

      {/* Slice 4 Sheets */}
      <ShoppingAddItemSheet
        visible={addItemSheetOpen}
        onClose={() => setAddItemSheetOpen(false)}
        targetListLabel={targetListLabel}
        existingItems={allActiveItems}
        aisleOverridesByKey={activeAisleOverrides}
        recentFoods={recentFoods}
        customFoods={customFoods}
        curatedStaples={curatedStaples}
        onlineSourcesEnabled={onlineSourcesEnabled}
        onAddFoodItem={handleAddFoodItem}
        onUndoAddItem={handleUndoAddItem}
      />

      <ShoppingAddMealSheet
        visible={addMealSheetOpen}
        onClose={() => setAddMealSheetOpen(false)}
        targetListLabel={targetListLabel}
        recipes={recipes}
        savedMeals={savedMeals}
        frequentMeals={frequentMeals}
        existingItems={allActiveItems}
        {...(foodCategoriesById ? { foodCategoriesById } : {})}
        aisleOverridesByKey={activeAisleOverrides}
        onAddMeal={handleAddMeal}
      />

      <ShoppingItemActionSheet
        visible={actionTarget !== null}
        target={actionTarget}
        initialMode={actionInitialMode}
        {...(actionEditableManualItem ? { editableManualItem: actionEditableManualItem } : {})}
        {...(isCollaboratorView && activeOwnerName ? { ownerDisplayName: activeOwnerName } : {})}
        rangeLabel={rangeLabel}
        onClose={() => {
          setActionTarget(null);
          setActionInitialMode("menu");
        }}
        onAlreadyHaveIt={(item) => handleDismissItem(item, "already-have")}
        onEditManualQuantity={handleEditManualQuantity}
        onMoveToAisle={handleMoveToAisle}
        onRemoveManualItem={handleRemoveManualItem}
        onRemoveOnlyAddedPortion={handleRemoveOnlyAddedPortion}
        onRemoveAllOfItem={handleDeleteListItem}
      />

      <ShoppingShareSheet
        visible={shareSheetOpen}
        onClose={() => setShareSheetOpen(false)}
        isSignedIn={isSignedIn}
        rangeLabel={rangeLabel}
        remainingCount={view.summary.toBuyCount}
        totalCount={view.summary.totalItems}
        members={sharedSnap.ownedMembers}
        friends={friendsState.friends}
        onInviteByEmail={handleInviteByEmail}
        onInviteFriend={handleInviteFriend}
        onRevokeMember={async (shareId) => {
          if (!authContext) return;
          await sharedShoppingActions.revokeMember(authContext, shareId);
        }}
        onExportText={handleShareText}
        onRequestSignIn={() => {
          setShareSheetOpen(false);
          router.push("/settings/sync");
        }}
      />
    </View>
  );
}
