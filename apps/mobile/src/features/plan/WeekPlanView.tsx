import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  computeWeekPlanApplyDiff,
  formatGrams,
  formatHour,
  formatKcal,
  getTargetsForDate,
  getWeekDateKeys,
  isEntryOwnedByPlanSlot,
  isSlotFulfilledByEatenEntry,
  parseDateKey,
  pruneStaleScaleOverrides,
  resolveWeekDayMeals,
  shiftDateKey,
  sumMacros,
  WEEKDAY_SHORT_LABELS,
  weekdayIndexFromDateKey,
  type DailyTargets,
  type DateKey,
  type FitToGoalScope,
  type FoodEntry,
  type FoodItem,
  type Hour,
  type NutriScoreSystem,
  type RecentFood,
  type Recipe,
  type WeekPlan,
  type WeekPlanApplyDiff,
  type WeekPlanDayOverride,
  type WeekPlanMealSnapshot,
} from "@diana/contracts";
import { NutriScoreBadge } from "@/features/shared/NutriScoreBadge";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import { foodLogActions } from "@/store/foodLogStore";
import { useWeekPlanStore, weekPlanActions, type WeekPlanUndoToken } from "@/store/weekPlanStore";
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
  radius,
  space,
} from "@/ui";
import { MealPickerList } from "./MealPickerList";
import {
  computeMealSnapshotNutriScore,
  formatMealItemsPreview,
  formatWeekRangeLabel,
  isExternalPlannedEntry,
  seedStarterBreakfastDraft,
  STARTER_BREAKFAST_MEALS,
} from "./weekPlanUiHelpers";

export type PendingSwapRequest = {
  dateKey: DateKey;
  slotId: string;
  id: number;
};

export type WeekPlanViewProps = {
  weekKey: DateKey;
  onChangeWeekKey: (weekKey: DateKey) => void;
  frequentBundles: readonly FrequentMealBundle[];
  recipes: readonly Recipe[];
  recents?: readonly RecentFood[];
  customFoods?: readonly FoodItem[];
  entries: readonly FoodEntry[];
  targets: DailyTargets;
  nutriScoreSystem: NutriScoreSystem;
  todayDateKey: DateKey;
  onPersistPlanChange: (nextPlan: WeekPlan, targetIsDraft: boolean) => void;
  pendingSwapRequest?: PendingSwapRequest | null;
  onClearPendingSwapRequest?: () => void;
  onOpenShoppingTab: () => void;
  onOpenStartSheet: () => void;
  onOpenRepeatSheet: (plan: WeekPlan, isDraft: boolean) => void;
  onOpenFitSheet: (plan: WeekPlan, scope: FitToGoalScope) => void;
};

type GroupedLogMeal = {
  key: string;
  hour: Hour;
  title: string;
  kcal: number;
  protein: number;
  entryIds: string[];
};

type SwapSnackbarState = {
  weekKey: DateKey;
  mutationVersion: number;
  slotId: string;
  dateKey: DateKey;
  dayShortLabel: string;
  meal: WeekPlanMealSnapshot;
  previousOverride: WeekPlanDayOverride | undefined;
  wasDraft: boolean;
};

type PostApplySnackbarState = {
  weekKey: DateKey;
  diff: WeekPlanApplyDiff;
};

const useSt = themedStyles((c) => ({
  root: {
    flex: 1,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: 184,
    gap: space.md,
  },
  weekHeaderCard: {
    gap: space.xs,
  },
  weekNavRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  weekTitleCenter: {
    flex: 1,
    alignItems: "center",
    gap: 2,
  },
  draftNoticeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  goalBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  dayStrip: {
    flexDirection: "row",
    gap: 4,
  },
  dayCell: {
    flex: 1,
    minHeight: 70,
    paddingVertical: 6,
    paddingHorizontal: 3,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  dayMiniTrack: {
    width: "84%",
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    overflow: "hidden",
  },
  dayMiniFill: {
    height: "100%",
    borderRadius: radius.pill,
  },
  dayMiniFillOk: {
    backgroundColor: c.success,
  },
  dayMiniFillUnder: {
    backgroundColor: c.primary,
  },
  dayMiniFillWarn: {
    backgroundColor: c.warning,
  },
  dayMiniFillOver: {
    backgroundColor: c.danger,
  },
  dayCellSelected: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  dayCellToday: {
    borderColor: c.primaryTint,
  },
  budgetCard: {
    gap: space.sm,
  },
  budgetTop: {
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
  progressFillDanger: {
    backgroundColor: c.danger,
  },
  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  mealCard: {
    gap: space.xs,
  },
  mealCardRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  mealLeft: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  mealMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
  },
  mealActionBar: {
    flexDirection: "row",
    gap: space.xs,
    paddingTop: space.sm,
    marginTop: 2,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  mealActionBtn: {
    flex: 1,
    minHeight: 34,
    paddingHorizontal: 6,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  emptySlotCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  skippedSlotCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  missedCard: {
    gap: space.sm,
    borderColor: c.warning,
    backgroundColor: c.warningBg,
  },
  missedActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  starterWrap: {
    gap: space.xs,
  },
  starterPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  stickyBar: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    bottom: space.md,
    padding: space.sm,
    borderRadius: radius.lg,
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.primary,
    gap: space.xs,
  },
  stickyActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  snackbar: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    bottom: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.borderStrong,
    gap: space.xs,
  },
  snackbarRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: space.xs,
  },
  pickerContent: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xxxl,
  },
}));

function groupPlannedEntries(entries: readonly FoodEntry[]): GroupedLogMeal[] {
  const byKey = new Map<string, FoodEntry[]>();
  for (const entry of entries) {
    const key = entry.mealId ?? `hour:${entry.hour}`;
    const existing = byKey.get(key);
    if (existing) existing.push(entry);
    else byKey.set(key, [entry]);
  }
  const result: GroupedLogMeal[] = [];
  for (const [key, list] of byKey.entries()) {
    const first = list[0];
    if (!first) continue;
    const totals = sumMacros(list);
    const title =
      list.find((e) => e.mealLabel && e.mealLabel.trim().length > 0)?.mealLabel?.trim() ??
      list
        .map((e) => e.name)
        .slice(0, 2)
        .join(" + ");
    result.push({
      key,
      hour: first.hour,
      title,
      kcal: totals.kcal,
      protein: totals.protein,
      entryIds: list.map((e) => e.id),
    });
  }
  return result.sort((a, b) => a.hour - b.hour);
}

export function WeekPlanView({
  weekKey,
  onChangeWeekKey,
  frequentBundles,
  recipes,
  recents = [],
  customFoods = [],
  entries,
  targets,
  nutriScoreSystem,
  todayDateKey,
  onPersistPlanChange,
  pendingSwapRequest,
  onClearPendingSwapRequest,
  onOpenShoppingTab,
  onOpenStartSheet,
  onOpenRepeatSheet,
  onOpenFitSheet,
}: WeekPlanViewProps) {
  const st = useSt();
  const { plans, drafts, lastApplyUndo, mutationVersion } = useWeekPlanStore();

  const weekDates = useMemo(() => getWeekDateKeys(weekKey), [weekKey]);
  const [rawSelectedDate, setRawSelectedDate] = useState<DateKey>(todayDateKey);
  const requestedSwapDate =
    pendingSwapRequest && weekDates.includes(pendingSwapRequest.dateKey) ? pendingSwapRequest.dateKey : null;
  const selectedDate: DateKey =
    requestedSwapDate ??
    (weekDates.includes(rawSelectedDate)
      ? rawSelectedDate
      : weekDates.includes(todayDateKey)
        ? todayDateKey
        : weekDates[0]);
  const isPastSelectedDay = selectedDate < todayDateKey;

  const [expandedSlotId, setExpandedSlotId] = useState<string | null>(null);
  const [swapTargetSlotId, setSwapTargetSlotId] = useState<string | null>(null);
  const [swapQuery, setSwapQuery] = useState("");
  const [swapSnackbar, setSwapSnackbar] = useState<SwapSnackbarState | null>(null);
  const [postApplySnackbar, setPostApplySnackbar] = useState<PostApplySnackbarState | null>(null);

  const effectiveSwapTargetSlotId = swapTargetSlotId ?? pendingSwapRequest?.slotId ?? null;

  const activeDraft = drafts[weekKey] ?? null;
  const livePlan = plans[weekKey] ?? null;
  const activePlan = activeDraft ?? livePlan;
  const isDraft = activeDraft !== null;

  const avgTargetKcal = useMemo(() => {
    const sum = weekDates.reduce((acc, d) => acc + getTargetsForDate(d, targets).kcal, 0);
    return Math.round(sum / 7);
  }, [weekDates, targets]);

  const selectedTarget = useMemo(() => getTargetsForDate(selectedDate, targets), [selectedDate, targets]);

  const entriesByDate = useMemo(() => {
    const map = new Map<DateKey, FoodEntry[]>();
    const weekSet = new Set<DateKey>(weekDates);
    for (const entry of entries) {
      if (!weekSet.has(entry.date)) continue;
      const list = map.get(entry.date);
      if (list) list.push(entry);
      else map.set(entry.date, [entry]);
    }
    return map;
  }, [entries, weekDates]);

  const daySummaries = useMemo(() => {
    return weekDates.map((dateKey) => {
      const target = getTargetsForDate(dateKey, targets);
      const isPastDay = dateKey < todayDateKey;
      const dayEntries = entriesByDate.get(dateKey) ?? [];
      const eatenEntries = dayEntries.filter((e) => e.status !== "planned");
      const externalPlannedEntries = dayEntries.filter((e) => isExternalPlannedEntry(e, activePlan));

      const resolved = activePlan ? resolveWeekDayMeals(activePlan, dateKey) : [];
      const hasEmptySlot = resolved.some((r) => r.status === "empty");

      const totals = isPastDay
        ? sumMacros(eatenEntries)
        : sumMacros([
            ...(activePlan
              ? resolved.flatMap((r) => {
                  if (r.status !== "planned" || !r.totals) return [];
                  if (isSlotFulfilledByEatenEntry(dayEntries, activePlan.weekKey, r.slotId, dateKey)) {
                    return dayEntries.filter(
                      (e) => e.status === "planned" && isEntryOwnedByPlanSlot(e, activePlan.weekKey, r.slotId),
                    );
                  }
                  return [r.totals];
                })
              : []),
            ...eatenEntries,
            ...externalPlannedEntries,
          ]);

      let indicator: "ok" | "incomplete" | "over" | "under";
      if (!isPastDay && hasEmptySlot) {
        indicator = "incomplete";
      } else if (target.kcal > 0 && totals.kcal > target.kcal * 1.05) {
        indicator = "over";
      } else if (target.kcal > 0 && totals.kcal >= target.kcal * 0.95) {
        indicator = "ok";
      } else {
        indicator = "under";
      }

      return {
        dateKey,
        dayNumber: parseDateKey(dateKey).getDate(),
        weekdayShort: WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(dateKey)],
        target,
        totals,
        resolved,
        hasEmptySlot,
        indicator,
      };
    });
  }, [weekDates, targets, todayDateKey, entriesByDate, activePlan]);

  const selectedDaySummary = useMemo(
    () => daySummaries.find((d) => d.dateKey === selectedDate) ?? daySummaries[0]!,
    [daySummaries, selectedDate],
  );

  const selectedDayEntries = useMemo(() => entriesByDate.get(selectedDate) ?? [], [entriesByDate, selectedDate]);

  const missedPastPlannedGroups = useMemo(() => {
    if (selectedDate >= todayDateKey) return [];
    const missed = selectedDayEntries.filter((e) => e.status === "planned");
    return groupPlannedEntries(missed);
  }, [selectedDate, todayDateKey, selectedDayEntries]);

  const manualPlannedGroups = useMemo(() => {
    if (selectedDate < todayDateKey) return [];
    const manual = selectedDayEntries.filter((e) => isExternalPlannedEntry(e, activePlan));
    return groupPlannedEntries(manual);
  }, [selectedDate, todayDateKey, selectedDayEntries, activePlan]);

  const draftDiff = useMemo(
    () => (activeDraft ? computeWeekPlanApplyDiff(activeDraft, entries, todayDateKey) : null),
    [activeDraft, entries, todayDateKey],
  );

  const handleSeedStarterBreakfast = (meal: WeekPlanMealSnapshot) => {
    const draft = seedStarterBreakfastDraft(weekKey, meal);
    setSwapSnackbar(null);
    onPersistPlanChange(draft, true);
  };

  const handleSwapMealForDay = (slotId: string, meal: WeekPlanMealSnapshot) => {
    if (!activePlan || isPastSelectedDay) return;
    const previousOverride = activePlan.slots.find((slot) => slot.id === slotId)?.overrides[selectedDate];
    const nextPlan: WeekPlan = {
      ...activePlan,
      updatedAt: new Date().toISOString(),
      slots: activePlan.slots.map((slot) =>
        slot.id === slotId
          ? {
              ...slot,
              overrides: {
                ...slot.overrides,
                [selectedDate]: {
                  kind: "replace",
                  meal,
                  handEdited: true,
                },
              },
            }
          : slot,
      ),
    };
    onPersistPlanChange(nextPlan, isDraft);
    const nextMutationVersion = weekPlanActions.getSnapshot().mutationVersion;
    setRawSelectedDate(selectedDate);
    setSwapTargetSlotId(null);
    onClearPendingSwapRequest?.();
    setSwapQuery("");
    setExpandedSlotId(null);
    setPostApplySnackbar(null);
    setSwapSnackbar({
      weekKey,
      mutationVersion: nextMutationVersion,
      slotId,
      dateKey: selectedDate,
      dayShortLabel: WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(selectedDate)],
      meal,
      previousOverride,
      wasDraft: isDraft,
    });
  };

  const handleApplySwapToAllDays = () => {
    if (!swapSnackbar) return;
    const snap = weekPlanActions.getSnapshot();
    const targetPlan =
      (swapSnackbar.wasDraft ? snap.drafts[swapSnackbar.weekKey] : snap.plans[swapSnackbar.weekKey]) ??
      (activePlan?.weekKey === swapSnackbar.weekKey ? activePlan : null);
    if (!targetPlan) {
      setSwapSnackbar(null);
      return;
    }

    const { slotId, meal } = swapSnackbar;
    const nextPlan: WeekPlan = {
      ...targetPlan,
      updatedAt: new Date().toISOString(),
      slots: targetPlan.slots.map((slot) => {
        if (slot.id !== slotId) return slot;
        const nextOverrides = { ...slot.overrides };
        delete nextOverrides[swapSnackbar.dateKey];
        return pruneStaleScaleOverrides({
          ...slot,
          rules: [
            {
              id: `rule:${slot.id}:${meal.id}`,
              meal,
              days: [0, 1, 2, 3, 4, 5, 6],
            },
          ],
          overrides: nextOverrides,
        });
      }),
    };
    setSwapSnackbar(null);
    onPersistPlanChange(nextPlan, swapSnackbar.wasDraft);
  };

  const handleUndoSwap = () => {
    if (!swapSnackbar) return;
    const snap = weekPlanActions.getSnapshot();
    const currentPlan =
      (swapSnackbar.wasDraft ? snap.drafts[swapSnackbar.weekKey] : snap.plans[swapSnackbar.weekKey]) ??
      (activePlan?.weekKey === swapSnackbar.weekKey ? activePlan : null);
    const { slotId, dateKey, previousOverride, wasDraft } = swapSnackbar;
    setSwapSnackbar(null);
    if (!currentPlan) return;

    const nextPlan: WeekPlan = {
      ...currentPlan,
      updatedAt: new Date().toISOString(),
      slots: currentPlan.slots.map((slot) => {
        if (slot.id !== slotId) return slot;
        const nextOverrides = { ...slot.overrides };
        if (previousOverride === undefined) {
          delete nextOverrides[dateKey];
        } else {
          nextOverrides[dateKey] = previousOverride;
        }
        return {
          ...slot,
          overrides: nextOverrides,
        };
      }),
    };
    onPersistPlanChange(nextPlan, wasDraft);
  };

  const handleSkipSlot = (slotId: string) => {
    if (!activePlan || isPastSelectedDay) return;
    const nextPlan: WeekPlan = {
      ...activePlan,
      updatedAt: new Date().toISOString(),
      slots: activePlan.slots.map((slot) =>
        slot.id === slotId
          ? {
              ...slot,
              overrides: {
                ...slot.overrides,
                [selectedDate]: { kind: "skip" },
              },
            }
          : slot,
      ),
    };
    setSwapSnackbar(null);
    onPersistPlanChange(nextPlan, isDraft);
    setExpandedSlotId(null);
  };

  const handleRestoreSkippedSlot = (slotId: string) => {
    if (!activePlan || isPastSelectedDay) return;
    const nextPlan: WeekPlan = {
      ...activePlan,
      updatedAt: new Date().toISOString(),
      slots: activePlan.slots.map((slot) => {
        if (slot.id !== slotId) return slot;
        const nextOverrides = { ...slot.overrides };
        delete nextOverrides[selectedDate];
        return {
          ...slot,
          overrides: nextOverrides,
        };
      }),
    };
    setSwapSnackbar(null);
    onPersistPlanChange(nextPlan, isDraft);
  };

  const handleDiscardDraft = () => {
    weekPlanActions.clearUndo();
    setSwapSnackbar(null);
    void weekPlanActions.discardDraft(weekKey);
  };

  const handleApplyDraftToFoodLog = () => {
    if (!activeDraft) return;
    const applied = foodLogActions.applyWeekPlan(activeDraft, todayDateKey);
    const undoToken: WeekPlanUndoToken = {
      weekKey,
      appliedAt: new Date().toISOString(),
      addedEntryIds: applied.addedEntryIds,
      removedEntries: applied.removedEntries,
      previousPlan: livePlan,
    };
    void weekPlanActions.commitPlan(activeDraft, undoToken);
    setSwapSnackbar(null);
    setPostApplySnackbar({
      weekKey,
      diff: applied.diff,
    });
  };

  const handleUndoPostApply = () => {
    const token = weekPlanActions.consumeUndo();
    if (token) {
      foodLogActions.undoWeekPlan({
        addedEntryIds: token.addedEntryIds,
        removedEntries: token.removedEntries,
      });
      if (token.previousPlan) {
        void weekPlanActions.updateLivePlan(token.previousPlan);
      } else {
        void weekPlanActions.removeLivePlan(token.weekKey);
      }
    }
    setPostApplySnackbar(null);
  };

  const showGoalAdjustBanner =
    !isDraft &&
    activePlan !== null &&
    selectedDate >= todayDateKey &&
    activePlan.fittedTargetKcal !== undefined &&
    Math.abs(avgTargetKcal - activePlan.fittedTargetKcal) > 25;

  const visibleSwapSnackbar =
    swapSnackbar !== null && swapSnackbar.weekKey === weekKey && swapSnackbar.mutationVersion === mutationVersion
      ? swapSnackbar
      : null;

  const progressRatio =
    selectedTarget.kcal > 0 ? Math.min(1, Math.max(0, selectedDaySummary.totals.kcal / selectedTarget.kcal)) : 0;
  const progressTone =
    selectedDaySummary.indicator === "over" ? "danger" : selectedDaySummary.indicator === "ok" ? "success" : "primary";

  const remainingKcalForEmpty = Math.max(0, Math.round(selectedTarget.kcal - selectedDaySummary.totals.kcal));
  const swapTargetSlot = activePlan?.slots.find((s) => s.id === effectiveSwapTargetSlotId) ?? null;

  return (
    <View style={st.root}>
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        {/* Header & Week Switcher */}
        <Card style={st.weekHeaderCard}>
          <View style={st.weekNavRow}>
            <IconButton
              icon="chevronLeft"
              label="Previous week"
              variant="surface"
              onPress={() => {
                setExpandedSlotId(null);
                setSwapSnackbar(null);
                onChangeWeekKey(shiftDateKey(weekKey, -7));
              }}
            />
            <View style={st.weekTitleCenter}>
              <Text variant="h3" numberOfLines={1}>
                {formatWeekRangeLabel(weekKey)}
              </Text>
              <Text variant="caption" color="textMuted" tabular>
                Avg {formatKcal(avgTargetKcal)} kcal/day
              </Text>
            </View>
            <IconButton
              icon="chevronRight"
              label="Next week"
              variant="surface"
              onPress={() => {
                setExpandedSlotId(null);
                setSwapSnackbar(null);
                onChangeWeekKey(shiftDateKey(weekKey, 7));
              }}
            />
          </View>

          {isDraft ? (
            <View style={st.draftNoticeRow}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, flex: 1 }}>
                <Badge label="Draft" tone="warning" />
                <Text variant="caption" color="textMuted" numberOfLines={1} style={{ flex: 1 }}>
                  {livePlan ? "Changes not yet in Food Log" : "Preview before adding to Food Log"}
                </Text>
              </View>
              <Button title="Discard" variant="ghost" size="sm" onPress={handleDiscardDraft} />
            </View>
          ) : null}
        </Card>

        {!activePlan ? (
          /* Empty State */
          <Card tone="muted" style={{ gap: space.md }}>
            {frequentBundles.length === 0 && recipes.length === 0 ? (
              <>
                <View style={{ gap: 4 }}>
                  <Heading level={3}>Start with one breakfast to repeat</Heading>
                  <Text variant="small" color="textMuted">
                    Pick a quick starter below to seed all 7 mornings, or build your full week.
                  </Text>
                </View>
                <View style={st.starterWrap}>
                  {STARTER_BREAKFAST_MEALS.map((meal) => (
                    <Tappable
                      key={meal.id}
                      label={`Start week with ${meal.title}`}
                      onPress={() => handleSeedStarterBreakfast(meal)}
                      style={st.starterPill}
                    >
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text variant="smallStrong" color="primary" numberOfLines={2}>
                          {meal.title}
                        </Text>
                        <Text variant="caption" color="textMuted" tabular>
                          {formatKcal(meal.baseKcal)} kcal · P {formatGrams(meal.baseProtein)}g
                        </Text>
                      </View>
                      <Icon name="plus" size={18} color="primary" />
                    </Tappable>
                  ))}
                </View>
                <Button title="Plan my week" icon="sparkle" fullWidth onPress={onOpenStartSheet} />
              </>
            ) : (
              <>
                <View style={{ gap: 4 }}>
                  <Heading level={3}>No meals planned for this week</Heading>
                  <Text variant="small" color="textMuted">
                    Repeat your last plan, copy last week&apos;s log, or seed from your most frequent meals.
                  </Text>
                </View>
                <Button title="Plan my week" icon="sparkle" fullWidth onPress={onOpenStartSheet} />
              </>
            )}
          </Card>
        ) : (
          <>
            {/* Goal Plan change / drift prompt */}
            {showGoalAdjustBanner ? (
              <View style={st.goalBanner}>
                <Text variant="smallStrong" color="warning" style={{ flex: 1 }}>
                  Goal is now {formatKcal(avgTargetKcal)} kcal. Adjust remaining days?
                </Text>
                <Button
                  title="Fit"
                  variant="secondary"
                  size="sm"
                  onPress={() => onOpenFitSheet(activePlan, { kind: "remaining-week", fromDateKey: selectedDate })}
                />
              </View>
            ) : null}

            {/* 7-day Strip */}
            <View style={st.dayStrip}>
              {daySummaries.map((day) => {
                const isSelected = day.dateKey === selectedDate;
                const isToday = day.dateKey === todayDateKey;
                const fillPct =
                  day.target.kcal > 0 ? Math.min(100, Math.round((day.totals.kcal / day.target.kcal) * 100)) : 0;
                const fillStyle =
                  day.indicator === "ok"
                    ? st.dayMiniFillOk
                    : day.indicator === "incomplete"
                      ? st.dayMiniFillWarn
                      : day.indicator === "over"
                        ? st.dayMiniFillOver
                        : st.dayMiniFillUnder;
                const shortKcal =
                  day.totals.kcal >= 1000
                    ? `${(day.totals.kcal / 1000).toFixed(1)}k`
                    : day.totals.kcal > 0
                      ? `${Math.round(day.totals.kcal)}`
                      : "—";
                const kcalColor =
                  day.indicator === "over"
                    ? "danger"
                    : day.indicator === "incomplete"
                      ? "warning"
                      : isSelected
                        ? "primary"
                        : "textMuted";

                return (
                  <Tappable
                    key={day.dateKey}
                    label={`${day.weekdayShort} ${day.dayNumber}, ${formatKcal(day.totals.kcal)} of ${formatKcal(day.target.kcal)} kcal`}
                    selected={isSelected}
                    onPress={() => {
                      setRawSelectedDate(day.dateKey);
                      onClearPendingSwapRequest?.();
                      setExpandedSlotId(null);
                    }}
                    style={[
                      st.dayCell,
                      isToday && !isSelected ? st.dayCellToday : null,
                      isSelected ? st.dayCellSelected : null,
                    ]}
                  >
                    <Text variant="caption" color={isSelected ? "primary" : "textMuted"}>
                      {day.weekdayShort}
                    </Text>
                    <Text variant="smallStrong" color={isSelected ? "primary" : "text"} tabular>
                      {day.dayNumber}
                    </Text>
                    <View style={st.dayMiniTrack}>
                      <View style={[st.dayMiniFill, fillStyle, { width: `${fillPct}%` }]} />
                    </View>
                    <Text variant="caption" color={kcalColor} tabular>
                      {shortKcal}
                    </Text>
                  </Tappable>
                );
              })}
            </View>

            {/* Daily Budget Card */}
            <Card style={st.budgetCard}>
              <View style={st.budgetTop}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text variant="caption" color="textMuted">
                    {selectedDaySummary.weekdayShort} {selectedDaySummary.dayNumber}
                    {selectedDate === todayDateKey ? " · Today" : ""}
                  </Text>
                  <Text variant="h3" tabular>
                    {formatKcal(selectedDaySummary.totals.kcal)} / {formatKcal(selectedTarget.kcal)} kcal
                  </Text>
                </View>

                {isPastSelectedDay ? (
                  <Badge label="Past day" tone="neutral" />
                ) : selectedDaySummary.hasEmptySlot ? (
                  <Badge label="Incomplete" tone="warning" />
                ) : (
                  <Button
                    title="Fit to goal"
                    icon="scale"
                    variant="secondary"
                    size="sm"
                    onPress={() => onOpenFitSheet(activePlan, { kind: "day", dateKey: selectedDate })}
                  />
                )}
              </View>

              <View style={st.progressTrack}>
                <View
                  style={[
                    st.progressFill,
                    progressTone === "danger"
                      ? st.progressFillDanger
                      : progressTone === "success"
                        ? st.progressFillSuccess
                        : st.progressFillPrimary,
                    { width: `${Math.round(progressRatio * 100)}%` },
                  ]}
                />
              </View>

              <View style={st.macroRow}>
                <Badge label={`P ${formatGrams(selectedDaySummary.totals.protein)}g`} tone="protein" />
                <Badge label={`F ${formatGrams(selectedDaySummary.totals.fat)}g`} tone="fat" />
                <Badge label={`C ${formatGrams(selectedDaySummary.totals.carbs)}g`} tone="carbs" />
              </View>
            </Card>

            {/* Compact 375 px Meal Cards */}
            {selectedDaySummary.resolved.map((resolved) => {
              if (resolved.status === "empty") {
                return (
                  <View key={resolved.slotId} style={st.emptySlotCard}>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text variant="smallStrong" color="textMuted">
                        {formatHour(resolved.hour)} · {resolved.label} not planned
                      </Text>
                      <Text variant="caption" color="textSubtle" tabular>
                        {formatKcal(remainingKcalForEmpty)} kcal open
                      </Text>
                    </View>
                    {!isPastSelectedDay ? (
                      <Button
                        title={`+ Pick ${resolved.label.toLowerCase()}`}
                        variant="secondary"
                        size="sm"
                        onPress={() => onOpenRepeatSheet(activePlan, isDraft)}
                      />
                    ) : null}
                  </View>
                );
              }

              if (resolved.status === "skipped") {
                const rawSlot = activePlan.slots.find((slot) => slot.id === resolved.slotId);
                if (rawSlot?.overrides[selectedDate]?.kind !== "skip") {
                  return null;
                }
                return (
                  <View key={resolved.slotId} style={st.skippedSlotCard}>
                    <Text variant="small" color="textMuted">
                      {formatHour(resolved.hour)} · {resolved.label} skipped
                    </Text>
                    {!isPastSelectedDay ? (
                      <Button
                        title="Restore"
                        variant="ghost"
                        size="sm"
                        onPress={() => handleRestoreSkippedSlot(resolved.slotId)}
                      />
                    ) : null}
                  </View>
                );
              }

              if (!resolved.meal || !resolved.totals) return null;
              const isExpanded = !isPastSelectedDay && expandedSlotId === resolved.slotId;
              const nutriScore = resolved.items
                ? computeMealSnapshotNutriScore(resolved.items, nutriScoreSystem)
                : null;
              const itemsPreview = resolved.items ? formatMealItemsPreview(resolved.items) : "";

              return (
                <Card key={resolved.slotId} style={st.mealCard}>
                  <Tappable
                    label={`${resolved.meal.title}, ${formatKcal(resolved.totals.kcal)} kcal`}
                    disabled={isPastSelectedDay}
                    onPress={() => {
                      if (isPastSelectedDay) return;
                      setExpandedSlotId((prev) => (prev === resolved.slotId ? null : resolved.slotId));
                    }}
                  >
                    <View style={st.mealCardRow}>
                      <View style={st.mealLeft}>
                        <View style={st.mealMetaRow}>
                          <Badge label={formatHour(resolved.hour)} tone="neutral" />
                          {nutriScore ? (
                            <NutriScoreBadge grade={nutriScore.grade} isEstimated={nutriScore.isEstimated} size="sm" />
                          ) : null}
                          {resolved.isException ? (
                            <Badge label={`Only ${selectedDaySummary.weekdayShort}`} tone="warning" />
                          ) : null}
                        </View>
                        <Text variant="bodyStrong">{resolved.meal.title}</Text>
                        {itemsPreview ? (
                          <Text variant="small" color="textMuted" numberOfLines={2}>
                            {itemsPreview}
                          </Text>
                        ) : null}
                        <View style={st.mealMetaRow}>
                          <Badge label={`P ${formatGrams(resolved.totals.protein)}g`} tone="protein" />
                          <Badge label={`F ${formatGrams(resolved.totals.fat)}g`} tone="fat" />
                          <Badge label={`C ${formatGrams(resolved.totals.carbs)}g`} tone="carbs" />
                        </View>
                      </View>
                      <Text variant="h3" color="primary" tabular>
                        {formatKcal(resolved.totals.kcal)} kcal
                      </Text>
                    </View>
                  </Tappable>

                  {isExpanded ? (
                    <View style={st.mealActionBar}>
                      <Tappable
                        label={`Swap ${resolved.label}`}
                        onPress={() => {
                          setSwapTargetSlotId(resolved.slotId);
                          setSwapQuery("");
                        }}
                        style={st.mealActionBtn}
                      >
                        <Text variant="caption" color="primary">
                          Swap
                        </Text>
                      </Tappable>
                      <Tappable
                        label={`Adjust portion for ${resolved.label}`}
                        onPress={() => {
                          setExpandedSlotId(null);
                          onOpenFitSheet(activePlan, { kind: "day", dateKey: selectedDate });
                        }}
                        style={st.mealActionBtn}
                      >
                        <Text variant="caption" color="text">
                          Portion
                        </Text>
                      </Tappable>
                      <Tappable
                        label={`Edit repeat schedule for ${resolved.label}`}
                        onPress={() => {
                          setExpandedSlotId(null);
                          onOpenRepeatSheet(activePlan, isDraft);
                        }}
                        style={st.mealActionBtn}
                      >
                        <Text variant="caption" color="text">
                          Repeat
                        </Text>
                      </Tappable>
                      <Tappable
                        label={`Skip ${resolved.label} on ${selectedDaySummary.weekdayShort}`}
                        onPress={() => handleSkipSlot(resolved.slotId)}
                        style={st.mealActionBtn}
                      >
                        <Text variant="caption" color="danger">
                          Skip
                        </Text>
                      </Tappable>
                    </View>
                  ) : null}
                </Card>
              );
            })}

            {/* Manually Planned Entries (preserved alongside WeekPlan) */}
            {manualPlannedGroups.map((group) => (
              <Card key={`manual-${group.key}`} style={st.mealCard}>
                <View style={st.mealCardRow}>
                  <View style={st.mealLeft}>
                    <View style={st.mealMetaRow}>
                      <Badge label={formatHour(group.hour)} tone="neutral" />
                      <Badge label={`P ${formatGrams(group.protein)}g`} tone="protein" />
                      <Badge label="Manual" tone="primary" />
                    </View>
                    <Text variant="bodyStrong">{group.title}</Text>
                  </View>
                  <Text variant="h3" color="primary" tabular>
                    {formatKcal(group.kcal)} kcal
                  </Text>
                </View>
              </Card>
            ))}

            {/* Missed Past Planned Meals */}
            {missedPastPlannedGroups.map((group) => (
              <Card key={`missed-${group.key}`} style={st.missedCard}>
                <View style={st.mealCardRow}>
                  <View style={st.mealLeft}>
                    <View style={st.mealMetaRow}>
                      <Badge label={formatHour(group.hour)} tone="neutral" />
                      <Badge label="Not logged" tone="warning" />
                    </View>
                    <Text variant="bodyStrong">{group.title}</Text>
                  </View>
                  <Text variant="h3" color="warning" tabular>
                    {formatKcal(group.kcal)} kcal
                  </Text>
                </View>
                <View style={st.missedActions}>
                  <Button
                    title="Ate it"
                    icon="check"
                    variant="primary"
                    size="sm"
                    onPress={() => foodLogActions.confirmEntriesEaten(group.entryIds)}
                  />
                  <Button
                    title="Skip"
                    variant="outline"
                    size="sm"
                    onPress={() => foodLogActions.deleteEntries(group.entryIds)}
                  />
                  <Button
                    title="Move to today"
                    icon="move"
                    variant="secondary"
                    size="sm"
                    onPress={() => foodLogActions.moveEntries(group.entryIds, todayDateKey, "keep")}
                  />
                </View>
              </Card>
            ))}
          </>
        )}
      </ScrollView>

      {/* Draft Sticky Bar */}
      {isDraft && draftDiff && activePlan ? (
        <View style={st.stickyBar}>
          <Text variant="caption" color="textMuted" tabular>
            Draft · Adds {draftDiff.adds} · Replaces {draftDiff.replaces} · Keeps {draftDiff.keepsLogged} logged
          </Text>
          <View style={st.stickyActions}>
            <Button
              title="Back"
              icon="chevronLeft"
              variant="secondary"
              size="sm"
              onPress={() => onOpenRepeatSheet(activePlan, true)}
            />
            <Button title="Discard" variant="outline" size="sm" onPress={handleDiscardDraft} />
            <Button
              title="Add to Food Log"
              icon="check"
              variant="primary"
              size="sm"
              style={{ flex: 1 }}
              onPress={handleApplyDraftToFoodLog}
            />
          </View>
        </View>
      ) : postApplySnackbar && postApplySnackbar.weekKey === weekKey ? (
        /* Post-Apply Snackbar */
        <View style={st.snackbar}>
          <Text variant="smallStrong" color="success" tabular>
            ✓ Added {postApplySnackbar.diff.adds} · Replaced {postApplySnackbar.diff.replaces} · Kept{" "}
            {postApplySnackbar.diff.keepsLogged}
          </Text>
          <View style={st.snackbarRow}>
            {lastApplyUndo && lastApplyUndo.weekKey === weekKey ? (
              <Button title="Undo" variant="outline" size="sm" onPress={handleUndoPostApply} />
            ) : null}
            <Button title="View shopping" variant="secondary" size="sm" onPress={onOpenShoppingTab} />
            <IconButton icon="close" label="Dismiss" size={16} onPress={() => setPostApplySnackbar(null)} />
          </View>
        </View>
      ) : visibleSwapSnackbar ? (
        /* Single-day Swap Snackbar */
        <View style={st.snackbar}>
          <View style={st.snackbarRow}>
            <Text variant="smallStrong" style={{ flex: 1 }}>
              Changed {visibleSwapSnackbar.dayShortLabel}
            </Text>
            <Button title="Apply to all" variant="secondary" size="sm" onPress={handleApplySwapToAllDays} />
            <Button title="Undo" variant="outline" size="sm" onPress={handleUndoSwap} />
            <IconButton icon="close" label="Dismiss" size={16} onPress={() => setSwapSnackbar(null)} />
          </View>
        </View>
      ) : null}

      {/* Quick Swap Picker Sheet */}
      <Sheet
        visible={swapTargetSlot !== null}
        variant="bottom"
        onClose={() => {
          setRawSelectedDate(selectedDate);
          setSwapTargetSlotId(null);
          onClearPendingSwapRequest?.();
          setSwapQuery("");
        }}
        title={swapTargetSlot ? `Swap ${swapTargetSlot.label}` : "Swap meal"}
        subtitle={`Applies to ${selectedDaySummary.weekdayShort} only`}
      >
        <ScrollView contentContainerStyle={st.pickerContent} keyboardShouldPersistTaps="handled">
          {swapTargetSlot ? (
            <MealPickerList
              frequentBundles={frequentBundles}
              recipes={recipes}
              recents={recents}
              customFoods={customFoods}
              nutriScoreSystem={nutriScoreSystem}
              targetHour={swapTargetSlot.hour}
              query={swapQuery}
              onChangeQuery={setSwapQuery}
              onSelectMeal={(meal) => handleSwapMealForDay(swapTargetSlot.id, meal)}
              maxPerSection={10}
              actionLabelPrefix="Swap to"
            />
          ) : null}
        </ScrollView>
      </Sheet>
    </View>
  );
}
