import { useMemo, useState } from "react";
import { Platform, ScrollView, Share, View } from "react-native";
import {
  captureShoppingStartSnapshot,
  formatGramsWithUnit,
  formatShoppingListShareText,
  getWeekDateKeys,
  getWeekStartDateKey,
  makeShoppingRangeKey,
  shiftDateKey,
  SHOPPING_AISLE_LABELS,
  SHOPPING_AISLE_ORDER,
  WEEKDAY_SHORT_LABELS,
  weekdayIndexFromDateKey,
  type DateKey,
  type FoodEntry,
  type ShoppingAisle,
  type ShoppingListRecord,
  type ShoppingListView as ShoppingListViewData,
  type ShoppingListViewItem,
  type ShoppingManualItem,
  type WeekPlan,
} from "@diana/contracts";
import { confirmDestructiveAction } from "@/features/shared/confirmDestructiveAction";
import { shoppingListActions } from "@/store/shoppingListStore";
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
  TextField,
  themedStyles,
  layout,
  radius,
  space,
} from "@/ui";

export type ShoppingListViewProps = {
  weekKey: DateKey;
  onChangeWeekKey: (weekKey: DateKey) => void;
  activePlan: WeekPlan | null;
  entries: readonly FoodEntry[];
  todayDateKey: DateKey;
  view: ShoppingListViewData;
  record: ShoppingListRecord | null;
  onOpenWeekTab: () => void;
};

type AisleMoveTarget = {
  name: string;
  currentAisle: ShoppingAisle;
  overrideKey: string;
};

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

async function deliverShoppingShareText(
  text: string,
  title: string,
): Promise<"shared" | "copied" | "cancelled" | "unavailable"> {
  if (Platform.OS === "web") {
    const nav = globalThis.navigator as
      | {
          share?: (data: { title?: string; text?: string }) => Promise<void>;
          clipboard?: { writeText?: (value: string) => Promise<void> };
        }
      | undefined;
    if (typeof nav?.share === "function") {
      try {
        await nav.share({ title, text });
        return "shared";
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return "cancelled";
        }
        // Fall through to clipboard when web share is unsupported or fails.
      }
    }
    if (typeof nav?.clipboard?.writeText === "function") {
      await nav.clipboard.writeText(text);
      return "copied";
    }
    return "unavailable";
  }

  await Share.share({ title, message: text });
  return "shared";
}

const useSt = themedStyles((c) => ({
  root: {
    flex: 1,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: 120,
    gap: space.md,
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
  progressCard: {
    gap: space.sm,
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
    gap: space.xs,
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
  batchCard: {
    gap: space.sm,
  },
  batchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  batchRowFirst: {
    paddingTop: 0,
    borderTopWidth: 0,
  },
  batchInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  batchPill: {
    minHeight: 34,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  batchPillActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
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
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: layout.touch + 8,
    paddingLeft: space.md,
    paddingRight: space.xs,
    paddingVertical: space.sm,
    gap: space.xs,
  },
  itemRowBorder: {
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  itemRowNeedMore: {
    backgroundColor: c.warningBg,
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
  aisleOptionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  aisleOptionRowActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
}));

export function ShoppingListView({
  weekKey,
  onChangeWeekKey,
  activePlan,
  entries,
  todayDateKey,
  view,
  record,
  onOpenWeekTab,
}: ShoppingListViewProps) {
  const st = useSt();

  const weekDates = useMemo(() => getWeekDateKeys(weekKey), [weekKey]);
  const currentWeekKey = useMemo(() => getWeekStartDateKey(todayDateKey), [todayDateKey]);
  const isCurrentWeek = weekKey === currentWeekKey;

  const activeRangeKey = makeShoppingRangeKey(view.rangeStart, view.rangeEnd);
  const activeTrip =
    record?.tripsByRange && Object.hasOwn(record.tripsByRange, activeRangeKey)
      ? record.tripsByRange[activeRangeKey]
      : undefined;
  const isTripStarted = Boolean(
    activeTrip?.listStartedAt ?? (record?.tripsByRange === undefined ? record?.listStartedAt : undefined),
  );

  const [rangeSheetOpen, setRangeSheetOpen] = useState(false);
  const [draftStart, setDraftStart] = useState<DateKey>(view.rangeStart);
  const [draftEnd, setDraftEnd] = useState<DateKey>(view.rangeEnd);

  const [aisleMoveTarget, setAisleMoveTarget] = useState<AisleMoveTarget | null>(null);

  const [manualSheetOpen, setManualSheetOpen] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualQty, setManualQty] = useState("");
  const [manualAisle, setManualAisle] = useState<ShoppingAisle>("other");

  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const rangeLabel = `${formatShortDate(view.rangeStart)} – ${formatShortDate(view.rangeEnd)}`;
  const rangeTag = formatRangeTag({
    rangeStart: view.rangeStart,
    rangeEnd: view.rangeEnd,
    weekDates,
    todayDateKey,
    isCurrentWeek,
    isFutureWeek: view.isFutureWeek,
  });

  const canResetChecks = view.summary.acquiredCount > 0 || isTripStarted || Boolean(record?.listStartedAt);
  const isEmpty = view.summary.totalItems === 0 && view.noLongerNeeded.length === 0;

  const buildTripStartContext = () => {
    const snapshot = captureShoppingStartSnapshot({
      plan: activePlan,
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

  const openRangeSheet = () => {
    setDraftStart(view.rangeStart);
    setDraftEnd(view.rangeEnd);
    setRangeSheetOpen(true);
  };

  const applyRangePreset = (start: DateKey, end: DateKey) => {
    void shoppingListActions.setDateRange(weekKey, start, end, { plan: activePlan, entries });
    setRangeSheetOpen(false);
  };

  const handleTogglePlanItem = (item: ShoppingListViewItem) => {
    if (item.status === "acquired") {
      void shoppingListActions.unacquireItem(weekKey, item.key, {
        rangeStart: view.rangeStart,
        rangeEnd: view.rangeEnd,
      });
      return;
    }
    const targetGrams =
      Math.round((item.requiredGrams + (item.droppedEatenGrams ?? 0) + (item.uncoveredEatenGrams ?? 0)) * 100) / 100;
    const targetCount =
      item.countablePieces !== undefined
        ? Math.round((item.countablePieces + (item.droppedEatenCount ?? 0) + (item.uncoveredEatenCount ?? 0)) * 100) /
          100
        : undefined;
    void shoppingListActions.setItemAcquired(
      weekKey,
      item.key,
      {
        grams: targetGrams,
        ...(targetCount !== undefined ? { count: targetCount } : {}),
        name: item.name,
        aisle: item.aisle,
      },
      buildTripStartContext(),
    );
  };

  const handleResetChecks = () => {
    confirmDestructiveAction({
      title: "Reset checks?",
      message: "Clear all checked items for this week? Manual items and aisle moves stay saved.",
      confirmLabel: "Reset",
      onConfirm: () => {
        void shoppingListActions.resetWeekList(weekKey);
        setNotice("Shopping checks reset.");
      },
    });
  };

  const handleAddManualItem = () => {
    const trimmedName = manualName.trim();
    if (!trimmedName) return;
    const trimmedQty = manualQty.trim();
    void shoppingListActions.addManualItem(weekKey, {
      name: trimmedName,
      ...(trimmedQty ? { quantityLabel: trimmedQty } : {}),
      aisle: manualAisle,
    });
    setManualName("");
    setManualQty("");
    setManualAisle("other");
    setManualSheetOpen(false);
  };

  const handleShare = async (includeChecked: boolean) => {
    setShareSheetOpen(false);
    const title = `Shopping List (${rangeLabel})`;
    const text = formatShoppingListShareText(view, { includeChecked, title });
    try {
      const outcome = await deliverShoppingShareText(text, title);
      if (outcome === "copied") {
        setNotice("Copied shopping list to clipboard.");
      } else if (outcome === "unavailable") {
        setNotice("Sharing is not available in this browser.");
      }
    } catch {
      setNotice("Could not share shopping list.");
    }
  };

  const renderPlanItemRow = (item: ShoppingListViewItem, index: number) => {
    const isAcquired = item.status === "acquired";
    const isNeedMore = item.status === "need-more";
    const overrideKey = item.foodId ?? item.key;

    return (
      <View
        key={item.key}
        style={[st.itemRow, index > 0 ? st.itemRowBorder : null, isNeedMore ? st.itemRowNeedMore : null]}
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
                  {item.statusNote ??
                    `Bought ${formatGramsWithUnit(item.acquiredGrams)} · Need +${formatGramsWithUnit(item.deltaGrams ?? 0)} more`}
                </Text>
              ) : isAcquired && item.spareGrams !== undefined && item.spareGrams > 0 ? (
                <Text variant="caption" color="textMuted">
                  {item.statusNote ?? `${formatGramsWithUnit(item.spareGrams)} spare`}
                </Text>
              ) : (
                <Text variant="caption" color="textMuted">
                  {item.mealCount} {item.mealCount === 1 ? "meal" : "meals"}
                  {isAcquired && item.statusNote ? ` · ${item.statusNote}` : ""}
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
          label={`Move ${item.name} to another aisle`}
          size={18}
          color="textMuted"
          onPress={() =>
            setAisleMoveTarget({
              name: item.name,
              currentAisle: item.aisle,
              overrideKey,
            })
          }
        />
      </View>
    );
  };

  const renderManualItemRow = (manual: ShoppingManualItem, hasTopBorder: boolean) => (
    <View key={manual.id} style={[st.itemRow, hasTopBorder ? st.itemRowBorder : null]}>
      <Tappable
        label={`${manual.checked ? "Uncheck" : "Check off"} ${manual.name}`}
        selected={manual.checked}
        onPress={() => {
          void shoppingListActions.toggleManualItem(
            weekKey,
            manual.id,
            !manual.checked ? buildTripStartContext() : { rangeStart: view.rangeStart, rangeEnd: view.rangeEnd },
          );
        }}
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
            <Badge label="Manual" tone="neutral" />
          </View>
        </View>
        {manual.quantityLabel ? (
          <View style={st.itemRightCol}>
            <Text variant="smallStrong" color={manual.checked ? "textMuted" : "text"}>
              {manual.quantityLabel}
            </Text>
          </View>
        ) : null}
      </Tappable>
      <IconButton
        icon="trash"
        label={`Remove ${manual.name}`}
        size={18}
        color="danger"
        onPress={() => {
          void shoppingListActions.removeManualItem(weekKey, manual.id);
        }}
      />
    </View>
  );

  return (
    <View style={st.root}>
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        <Card style={st.headerCard}>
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
        </Card>

        {notice ? (
          <View style={st.noticeBanner}>
            <Text variant="smallStrong" color="success" style={{ flex: 1 }}>
              {notice}
            </Text>
            <IconButton icon="close" label="Dismiss notice" size={18} color="success" onPress={() => setNotice(null)} />
          </View>
        ) : null}

        {view.summary.needMoreCount > 0 ? (
          <View style={st.deltaBanner}>
            <Icon name="bolt" size={18} color="warning" />
            <Text variant="smallStrong" color="warning" style={{ flex: 1 }}>
              Plan updated · {view.summary.needMoreCount}{" "}
              {view.summary.needMoreCount === 1 ? "item needs" : "items need"} more
            </Text>
          </View>
        ) : null}

        {!isEmpty ? (
          <Card style={st.progressCard}>
            <View style={st.progressTop}>
              <Text variant="smallStrong" color="text" tabular>
                {view.summary.acquiredCount} / {view.summary.totalItems} in cart · {view.summary.progressPct}%
              </Text>
              {view.summary.totalItems === 0 ? (
                <Badge label="No active items" tone="neutral" />
              ) : view.summary.toBuyCount > 0 ? (
                <Badge label={`${view.summary.toBuyCount} to buy`} tone="primary" />
              ) : (
                <Badge label="All in cart" tone="success" />
              )}
            </View>
            <View style={st.progressTrack}>
              <View
                style={[
                  st.progressFill,
                  view.summary.progressPct >= 100 ? st.progressFillSuccess : st.progressFillPrimary,
                  { width: `${Math.min(100, Math.max(0, view.summary.progressPct))}%` },
                ]}
              />
            </View>
            <View style={st.actionRow}>
              <Button
                title="Add item"
                icon="plus"
                variant="secondary"
                size="sm"
                onPress={() => setManualSheetOpen(true)}
              />
              <Button title="Share" icon="share" variant="outline" size="sm" onPress={() => setShareSheetOpen(true)} />
              {canResetChecks ? (
                <Button title="Reset checks" icon="refresh" variant="ghost" size="sm" onPress={handleResetChecks} />
              ) : null}
            </View>
          </Card>
        ) : null}

        {view.recipeBatches.length > 0 ? (
          <Card style={st.batchCard}>
            <Text variant="smallStrong" color="textMuted">
              RECIPE BATCH ROUNDING
            </Text>
            {view.recipeBatches.map((batch, idx) => {
              const batchUnit = batch.fullBatchesCount === 1 ? "batch" : "batches";
              const pillLabel = batch.isRoundedUp
                ? `✓ ${batch.fullBatchesCount} full ${batchUnit} (${batch.fullBatchServings})`
                : `Round up to ${batch.fullBatchesCount} ${batchUnit} (${batch.fullBatchServings})?`;
              return (
                <View key={batch.recipeKey} style={[st.batchRow, idx === 0 ? st.batchRowFirst : null]}>
                  <View style={st.batchInfo}>
                    <Text variant="smallStrong" color="text">
                      {batch.title}
                    </Text>
                    <Text variant="caption" color="textMuted" tabular>
                      {batch.plannedServings} of {batch.recipeServingsTotal} servings
                    </Text>
                  </View>
                  <Tappable
                    label={`${batch.isRoundedUp ? "Undo batch rounding for" : "Round up"} ${batch.title}`}
                    selected={batch.isRoundedUp}
                    onPress={() => {
                      void shoppingListActions.toggleRecipeBatchRoundUp(weekKey, batch.recipeKey);
                    }}
                    style={[st.batchPill, batch.isRoundedUp ? st.batchPillActive : null]}
                  >
                    <Text variant="caption" color={batch.isRoundedUp ? "primary" : "text"}>
                      {pillLabel}
                    </Text>
                  </Tappable>
                </View>
              );
            })}
          </Card>
        ) : null}

        {isEmpty ? (
          <Card tone="muted" style={st.emptyCard}>
            <Heading level={3}>Nothing to buy yet</Heading>
            <Text variant="small" color="textMuted">
              Plan meals for {rangeLabel} in the Week tab to build your aisle-grouped shopping list automatically, or
              add manual household items below.
            </Text>
            <View style={st.emptyActions}>
              <Button title="Go to Week" icon="plan" variant="primary" size="sm" onPress={onOpenWeekTab} />
              <Button
                title="Add manual item"
                icon="plus"
                variant="secondary"
                size="sm"
                onPress={() => setManualSheetOpen(true)}
              />
            </View>
          </Card>
        ) : null}

        {view.aisleGroups.map((group) => (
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
              {group.manualItems.map((manual, idx) => renderManualItemRow(manual, group.items.length > 0 || idx > 0))}
            </Card>
          </View>
        ))}

        {view.noLongerNeeded.length > 0 ? (
          <View style={st.aisleSection}>
            <View style={st.aisleHeader}>
              <Text variant="smallStrong" color="textMuted">
                NO LONGER NEEDED
              </Text>
              <Badge
                label={`${view.noLongerNeeded.length} ${view.noLongerNeeded.length === 1 ? "item" : "items"}`}
                tone="neutral"
              />
            </View>
            <Card style={st.aisleCard}>
              {view.noLongerNeeded.map((item, idx) => (
                <View key={item.key} style={[st.noLongerRow, idx > 0 ? st.itemRowBorder : null]}>
                  <View style={st.itemTextCol}>
                    <Text variant="bodyStrong" color="textMuted" style={st.strikeText}>
                      {item.name}
                    </Text>
                    <Text variant="caption" color="textMuted">
                      {item.statusNote ?? "Removed from plan"}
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
                        void shoppingListActions.unacquireItem(weekKey, item.key, {
                          rangeStart: view.rangeStart,
                          rangeEnd: view.rangeEnd,
                        });
                      }}
                    />
                  </View>
                </View>
              ))}
            </Card>
          </View>
        ) : null}
      </ScrollView>

      {/* Date Range Sheet */}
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

      {/* Move to Aisle Sheet */}
      <Sheet
        visible={aisleMoveTarget !== null}
        onClose={() => setAisleMoveTarget(null)}
        title="Move to aisle"
        subtitle={aisleMoveTarget ? `${aisleMoveTarget.name} · remembered for future weeks` : undefined}
      >
        <ScrollView contentContainerStyle={st.sheetBody}>
          {SHOPPING_AISLE_ORDER.map((aisle) => {
            const active = aisleMoveTarget?.currentAisle === aisle;
            return (
              <Tappable
                key={aisle}
                label={`Move to ${SHOPPING_AISLE_LABELS[aisle]}`}
                selected={active}
                onPress={() => {
                  if (aisleMoveTarget) {
                    void shoppingListActions.setAisleOverride(aisleMoveTarget.overrideKey, aisle);
                  }
                  setAisleMoveTarget(null);
                }}
                style={[st.aisleOptionRow, active ? st.aisleOptionRowActive : null]}
              >
                <Text variant="bodyStrong" color={active ? "primary" : "text"}>
                  {SHOPPING_AISLE_LABELS[aisle]}
                </Text>
                {active ? <Icon name="check" size={18} color="primary" /> : null}
              </Tappable>
            );
          })}
        </ScrollView>
      </Sheet>

      {/* Manual Item Composer Sheet */}
      <Sheet
        visible={manualSheetOpen}
        onClose={() => setManualSheetOpen(false)}
        title="Add manual item"
        subtitle="Household extras stay untouched by meal plan edits"
        footer={
          <Button
            title="Add to list"
            icon="plus"
            variant="primary"
            fullWidth
            disabled={!manualName.trim()}
            onPress={handleAddManualItem}
          />
        }
      >
        <ScrollView contentContainerStyle={st.sheetBody} keyboardShouldPersistTaps="handled">
          <TextField
            label="Item name"
            value={manualName}
            onChangeText={setManualName}
            placeholder="e.g. paper towels, olive oil"
            autoFocus
            returnKeyType="next"
          />
          <TextField
            label="Quantity (optional)"
            value={manualQty}
            onChangeText={setManualQty}
            placeholder="e.g. 1 bottle, 2 packs"
            returnKeyType="done"
            onSubmitEditing={handleAddManualItem}
          />
          <View style={st.sheetSection}>
            <Text variant="smallStrong" color="textMuted">
              AISLE
            </Text>
            <View style={st.chipWrap}>
              {SHOPPING_AISLE_ORDER.map((aisle) => {
                const active = manualAisle === aisle;
                return (
                  <Tappable
                    key={aisle}
                    label={`Select aisle ${SHOPPING_AISLE_LABELS[aisle]}`}
                    selected={active}
                    onPress={() => setManualAisle(aisle)}
                    style={[st.chip, active ? st.chipActive : null]}
                  >
                    <Text variant="caption" color={active ? "primary" : "text"}>
                      {SHOPPING_AISLE_LABELS[aisle]}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
          </View>
        </ScrollView>
      </Sheet>

      {/* Share Sheet */}
      <Sheet
        visible={shareSheetOpen}
        onClose={() => setShareSheetOpen(false)}
        title="Share shopping list"
        subtitle={rangeLabel}
      >
        <View style={st.sheetBody}>
          <Button
            title={`Share remaining items (${view.summary.toBuyCount})`}
            icon="share"
            variant="primary"
            fullWidth
            onPress={() => {
              void handleShare(false);
            }}
          />
          <Button
            title={`Share full list (${view.summary.totalItems})`}
            icon="copy"
            variant="outline"
            fullWidth
            onPress={() => {
              void handleShare(true);
            }}
          />
        </View>
      </Sheet>
    </View>
  );
}
