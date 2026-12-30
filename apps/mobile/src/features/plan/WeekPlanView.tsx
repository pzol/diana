import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  buildCompleteStarterWeekPlan,
  computeWeekPlanApplyDiff,
  formatGrams,
  formatHour,
  formatKcal,
  formatWeekPlanDisplayTitle,
  getDefaultStarterWeekKey,
  getTargetsForDate,
  getWeekDateKeys,
  getWeekStartDateKey,
  isEntryOwnedByPlanSlot,
  isSlotFulfilledByEatenEntry,
  parseDateKey,
  POLISH_FOOD_STAPLES,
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
  type GoalPlan,
  type Hour,
  type NutriScoreSystem,
  type OmittedReusableSwap,
  type RecentFood,
  type Recipe,
  type WeekPlan,
  type WeekPlanDayOverride,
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
  TextField,
  themedStyles,
  layout,
  radius,
  space,
} from "@/ui";
import { PostCommitScreen, type PostCommitFirstMeal } from "./PostCommitScreen";
import { UnifiedMealSheet, type MealPickerOption, type UnifiedMealSavePayload } from "./UnifiedMealSheet";
import {
  applyUnifiedMealSaveToPlan,
  bundleToWeekPlanMealSnapshot,
  computeFitToGoalEligibility,
  computeMealSnapshotNutriScore,
  findNextFreeSnackHour,
  formatConciseWeekRange,
  formatKcalNbsp,
  formatMealItemsPreview,
  isExternalPlannedEntry,
  recipeToWeekPlanMealSnapshot,
  sortMealPickerBundlesByHour,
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
  goalPlan?: GoalPlan | null;
  nutriScoreSystem: NutriScoreSystem;
  todayDateKey: DateKey;
  isBrandNewUser: boolean;
  omittedSwaps?: readonly OmittedReusableSwap[];
  onDismissOmittedSwap?: (swap: OmittedReusableSwap) => void;
  onIncludeOmittedSwap?: (swap: OmittedReusableSwap) => void;
  onClearOmittedSwaps?: (weekKey: DateKey) => void;
  onPlanCommitted?: (weekKey: DateKey) => void;
  onPersistPlanChange: (nextPlan: WeekPlan, targetIsDraft: boolean) => void;
  pendingSwapRequest?: PendingSwapRequest | null;
  onClearPendingSwapRequest?: () => void;
  onOpenMyPlans: () => void;
  onOpenNewPlan: () => void;
  onRepeatNextWeek: (plan: WeekPlan) => void;
  onRenamePlan: (weekKey: DateKey, nextTitle: string) => void;
  onRequestDeletePlan: (weekKey: DateKey) => void;
  onOpenFitSheet: (plan: WeekPlan, scope: FitToGoalScope) => void;
  onOpenFoodLogForDate: (date: DateKey) => void;
};

type GroupedLogMeal = {
  key: string;
  hour: Hour;
  title: string;
  kcal: number;
  protein: number;
  entryIds: string[];
};

type SkipSnackbarState = {
  weekKey: DateKey;
  mutationVersion: number;
  slotId: string;
  slotLabel: string;
  targetDates: DateKey[];
  previousOverrides: Record<DateKey, WeekPlanDayOverride | undefined>;
  wasDraft: boolean;
};

type PostCommitSnackbarState = {
  weekKey: DateKey;
  addedMealsCount: number;
  viewDate: DateKey;
};

type PostCommitModalState = {
  weekKey: DateKey;
  addedMealsCount: number;
  firstMeal: PostCommitFirstMeal | null;
};

type ActiveMealSheetState = {
  slotId: string;
  slotLabel: string;
  slotHour: Hour;
  date: DateKey;
  isNewSnackSlot?: boolean;
};

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const useSt = themedStyles((c) => ({
  root: {
    flex: 1,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: 196,
    gap: space.md,
  },
  headerCard: {
    gap: space.xs,
  },
  headerTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  headerTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  headerRightRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  weekPillBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
  },
  weekPillPlain: {
    minHeight: layout.touch,
    paddingHorizontal: space.sm,
    justifyContent: "center",
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  banner: {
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
  nextWeekBanner: {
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
  omittedPillWrap: {
    gap: space.xs,
  },
  omittedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingLeft: space.md,
    paddingRight: space.xs,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  omittedPillTap: {
    flex: 1,
    minHeight: 34,
    justifyContent: "center",
  },
  dayStrip: {
    flexDirection: "row",
    gap: 4,
  },
  dayCell: {
    flex: 1,
    minHeight: 74,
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
  todayDot: {
    width: 5,
    height: 5,
    borderRadius: radius.pill,
    backgroundColor: c.primary,
  },
  todaySpacer: {
    height: 5,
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
  progressFillWarn: {
    backgroundColor: c.warning,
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
  mealRight: {
    alignItems: "flex-end",
    justifyContent: "space-between",
    alignSelf: "stretch",
    gap: space.sm,
  },
  changePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  mealMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
  },
  emptySlotCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    minHeight: layout.touch + 16,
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
  bottomStack: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    bottom: space.md,
    gap: space.sm,
  },
  stickyBar: {
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: c.surfaceElevated,
    borderWidth: 1,
    borderColor: c.primary,
    gap: space.sm,
  },
  stickyActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  snackbar: {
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
  menuContent: {
    padding: space.lg,
    gap: space.sm,
    paddingBottom: space.xl,
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: layout.touch + 4,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  menuDivider: {
    height: 1,
    backgroundColor: c.border,
    marginVertical: space.xs,
  },
  renameBox: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
  },
  renameActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: space.sm,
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

function formatDayLabelForPostCommit(dateKey: DateKey, todayDateKey: DateKey): string {
  if (dateKey === todayDateKey) return "Today";
  if (dateKey === shiftDateKey(todayDateKey, 1)) return "Tomorrow";
  const d = parseDateKey(dateKey);
  const wd = WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(dateKey)];
  const month = SHORT_MONTHS[d.getMonth()] ?? "";
  return `${wd} ${d.getDate()} ${month}`;
}

function findFirstUneatenPlannedMeal(
  plan: WeekPlan,
  entries: readonly FoodEntry[],
  todayDateKey: DateKey,
): PostCommitFirstMeal | null {
  const weekDates = getWeekDateKeys(plan.weekKey);
  for (const dateKey of weekDates) {
    if (dateKey < todayDateKey) continue;
    const dayEntries = entries.filter((e) => e.date === dateKey);
    const resolved = resolveWeekDayMeals(plan, dateKey);
    for (const slot of resolved) {
      if (slot.status !== "planned" || !slot.meal || !slot.totals) continue;
      if (isSlotFulfilledByEatenEntry(dayEntries, plan.weekKey, slot.slotId, dateKey)) continue;
      return {
        date: dateKey,
        dayLabel: formatDayLabelForPostCommit(dateKey, todayDateKey),
        timeLabel: formatHour(slot.hour),
        title: slot.meal.title,
        kcal: slot.totals.kcal,
      };
    }
  }
  return null;
}

function countPlannedMealsFromToday(plan: WeekPlan, todayDateKey: DateKey): number {
  let count = 0;
  for (const dateKey of getWeekDateKeys(plan.weekKey)) {
    if (dateKey < todayDateKey) continue;
    const resolved = resolveWeekDayMeals(plan, dateKey);
    for (const slot of resolved) {
      if (slot.status === "planned") count += 1;
    }
  }
  return count;
}

function checkSameMealsEveryActiveDay(plan: WeekPlan, todayDateKey: DateKey): boolean {
  const weekDates = getWeekDateKeys(plan.weekKey).filter((d) => d >= todayDateKey);
  if (weekDates.length < 2) return false;
  let referenceSig: string | null = null;
  for (const d of weekDates) {
    const resolved = resolveWeekDayMeals(plan, d);
    const planned = resolved.filter((r) => r.status === "planned" && r.meal);
    // Ignore today if earlier mealtimes were skipped because they already passed
    if (d === todayDateKey && planned.length < resolved.length) continue;
    const sig = planned.map((r) => `${r.slotId}:${r.meal?.id ?? ""}`).join("|");
    if (!sig) return false;
    if (referenceSig === null) referenceSig = sig;
    else if (sig !== referenceSig) return false;
  }
  return referenceSig !== null;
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
  goalPlan = null,
  nutriScoreSystem,
  todayDateKey,
  isBrandNewUser,
  omittedSwaps = [],
  onDismissOmittedSwap,
  onIncludeOmittedSwap,
  onClearOmittedSwaps,
  onPlanCommitted,
  onPersistPlanChange,
  pendingSwapRequest,
  onClearPendingSwapRequest,
  onOpenMyPlans,
  onOpenNewPlan,
  onRepeatNextWeek,
  onRenamePlan,
  onRequestDeletePlan,
  onOpenFitSheet,
  onOpenFoodLogForDate,
}: WeekPlanViewProps) {
  const st = useSt();
  const { plans, drafts, deletedPlans, lastApplyUndo, hasSeenPostCommitOnboarding, mutationVersion } =
    useWeekPlanStore();

  const [starterDismissed, setStarterDismissed] = useState(false);
  const [starterDismissedUndoVisible, setStarterDismissedUndoVisible] = useState(false);

  const activeDraft = drafts[weekKey] ?? null;
  const livePlan = plans[weekKey] ?? null;
  const storedPlan = activeDraft ?? livePlan;

  const totalPlansCount = Object.keys(plans).length + Object.keys(drafts).length + deletedPlans.length;
  const dailyTargetKcal = useMemo(() => getTargetsForDate(todayDateKey, targets).kcal, [todayDateKey, targets]);
  const starterWeekKey = useMemo(() => getDefaultStarterWeekKey(todayDateKey), [todayDateKey]);

  const starterPlan = useMemo(() => {
    if (!isBrandNewUser || storedPlan !== null || starterDismissed) return null;
    const currentHour = new Date().getHours() as Hour;
    return buildCompleteStarterWeekPlan({
      weekKey: starterWeekKey,
      todayDateKey,
      currentHour,
      targetKcal: dailyTargetKcal,
      nowIso: new Date().toISOString(),
    });
  }, [isBrandNewUser, storedPlan, starterDismissed, starterWeekKey, todayDateKey, dailyTargetKcal]);

  const isUntouchedStarter = starterPlan !== null && storedPlan === null;
  const displayPlan = storedPlan ?? starterPlan;
  const displayWeekKey = displayPlan ? displayPlan.weekKey : weekKey;
  const isDraft = activeDraft !== null;
  const isLive = !isDraft && livePlan !== null;

  const weekDates = useMemo(() => getWeekDateKeys(displayWeekKey), [displayWeekKey]);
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

  const [menuOpen, setMenuOpen] = useState(false);
  const [renamingInMenu, setRenamingInMenu] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [mealSheetState, setMealSheetState] = useState<ActiveMealSheetState | null>(null);
  const [skipSnackbar, setSkipSnackbar] = useState<SkipSnackbarState | null>(null);
  const [postCommitSnackbar, setPostCommitSnackbar] = useState<PostCommitSnackbarState | null>(null);
  const [postCommitModal, setPostCommitModal] = useState<PostCommitModalState | null>(null);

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
      const externalPlannedEntries = dayEntries.filter((e) => isExternalPlannedEntry(e, displayPlan));

      const resolved = displayPlan ? resolveWeekDayMeals(displayPlan, dateKey) : [];
      const hasEmptySlot = resolved.some((r) => r.status === "empty");

      const totals = isPastDay
        ? sumMacros(eatenEntries)
        : sumMacros([
            ...(displayPlan
              ? resolved.flatMap((r) => {
                  if (r.status !== "planned" || !r.totals) return [];
                  if (isSlotFulfilledByEatenEntry(dayEntries, displayPlan.weekKey, r.slotId, dateKey)) {
                    return dayEntries.filter(
                      (e) => e.status === "planned" && isEntryOwnedByPlanSlot(e, displayPlan.weekKey, r.slotId),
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
  }, [weekDates, targets, todayDateKey, entriesByDate, displayPlan]);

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
    const manual = selectedDayEntries.filter((e) => isExternalPlannedEntry(e, displayPlan));
    return groupPlannedEntries(manual);
  }, [selectedDate, todayDateKey, selectedDayEntries, displayPlan]);

  const draftDiff = useMemo(
    () => (activeDraft ? computeWeekPlanApplyDiff(activeDraft, entries, todayDateKey) : null),
    [activeDraft, entries, todayDateKey],
  );

  const starterPlannedCount = useMemo(
    () => (starterPlan ? countPlannedMealsFromToday(starterPlan, todayDateKey) : 0),
    [starterPlan, todayDateKey],
  );

  const sameMealsEveryDay = useMemo(
    () => (isUntouchedStarter && starterPlan ? checkSameMealsEveryActiveDay(starterPlan, todayDateKey) : false),
    [isUntouchedStarter, starterPlan, todayDateKey],
  );

  const fitEligibility = useMemo(() => {
    if (!displayPlan) return null;
    return computeFitToGoalEligibility({
      plan: displayPlan,
      entries,
      todayDateKey,
      selectedDate,
      dailyTargetKcal: selectedTarget.kcal,
      goalPlan,
    });
  }, [displayPlan, entries, todayDateKey, selectedDate, selectedTarget.kcal, goalPlan]);

  const isSelectedDayUnderOrIncomplete =
    fitEligibility !== null &&
    (fitEligibility.selectedDayStatus === "under" || fitEligibility.selectedDayStatus === "incomplete");

  // Max 1 banner at a time: Goal-fix banner takes priority over Fri–Sun next-week prompt
  const showGoalAdjustBanner =
    isLive &&
    displayPlan !== null &&
    selectedDate >= todayDateKey &&
    displayPlan.fittedTargetKcal !== undefined &&
    Math.abs(avgTargetKcal - displayPlan.fittedTargetKcal) > 25 &&
    Boolean(fitEligibility?.canReachGoal);

  const currentMonday = useMemo(() => getWeekStartDateKey(todayDateKey), [todayDateKey]);
  const nextMonday = useMemo(() => shiftDateKey(currentMonday, 7), [currentMonday]);
  const isFriToSun = weekdayIndexFromDateKey(todayDateKey) >= 4;
  const showNextWeekPromptBanner =
    !showGoalAdjustBanner &&
    !isUntouchedStarter &&
    displayPlan !== null &&
    isFriToSun &&
    displayWeekKey === currentMonday &&
    !plans[nextMonday] &&
    !drafts[nextMonday];

  // Resolve pending external swap request (e.g. from FitToGoalSheet)
  const effectiveMealSheetState = useMemo<ActiveMealSheetState | null>(() => {
    if (mealSheetState) return mealSheetState;
    if (!pendingSwapRequest || !displayPlan) return null;
    const existingSlot = displayPlan.slots.find((s) => s.id === pendingSwapRequest.slotId);
    if (existingSlot) {
      return {
        slotId: existingSlot.id,
        slotLabel: existingSlot.label,
        slotHour: existingSlot.hour,
        date: pendingSwapRequest.dateKey,
      };
    }
    if (pendingSwapRequest.slotId === "snack") {
      const freeHour = findNextFreeSnackHour(displayPlan.slots) ?? 16;
      return {
        slotId: `snack-${freeHour}`,
        slotLabel: "Snack",
        slotHour: freeHour,
        date: pendingSwapRequest.dateKey,
        isNewSnackSlot: true,
      };
    }
    return null;
  }, [mealSheetState, pendingSwapRequest, displayPlan]);

  const singleFoodsForPicker = useMemo<FoodItem[]>(() => {
    const out: FoodItem[] = [];
    const seen = new Set<string>();
    for (const r of recents) {
      if (!seen.has(r.food.id)) {
        seen.add(r.food.id);
        out.push(r.food);
      }
    }
    for (const f of customFoods) {
      if (!seen.has(f.id)) {
        seen.add(f.id);
        out.push(f);
      }
    }
    for (const staple of POLISH_FOOD_STAPLES) {
      if (!seen.has(staple.id)) {
        seen.add(staple.id);
        out.push(staple);
      }
    }
    return out;
  }, [recents, customFoods]);

  const mealOptionsForPicker = useMemo<MealPickerOption[]>(() => {
    const targetHour = effectiveMealSheetState?.slotHour;
    const out: MealPickerOption[] = [];
    const seen = new Set<string>();

    for (const bundle of sortMealPickerBundlesByHour(frequentBundles, targetHour)) {
      const snap = bundleToWeekPlanMealSnapshot(bundle);
      if (seen.has(snap.id)) continue;
      seen.add(snap.id);
      out.push({
        meal: snap,
        kind: bundle.saved ? "saved-meal" : "frequent-meal",
      });
    }

    for (const recipe of recipes) {
      const snap = recipeToWeekPlanMealSnapshot(recipe, 1);
      if (seen.has(snap.id)) continue;
      seen.add(snap.id);
      out.push({
        meal: snap,
        kind: "recipe",
      });
    }

    for (const starter of STARTER_BREAKFAST_MEALS) {
      if (seen.has(starter.id)) continue;
      seen.add(starter.id);
      out.push({
        meal: starter,
        kind: "starter",
      });
    }

    return out;
  }, [frequentBundles, recipes, effectiveMealSheetState?.slotHour]);

  const activeSheetContext = useMemo(() => {
    if (!effectiveMealSheetState || !displayPlan) return null;
    const { slotId, date } = effectiveMealSheetState;
    const resolved = resolveWeekDayMeals(displayPlan, date).find((m) => m.slotId === slotId);
    const currentMeal = resolved?.status === "planned" && resolved.meal ? resolved.meal : null;
    const currentScaleFactor = resolved?.scaleFactor ?? 1;

    const lockedDates: DateKey[] = [];
    for (const d of weekDates) {
      if (d < todayDateKey) {
        lockedDates.push(d);
        continue;
      }
      const dEntries = entriesByDate.get(d) ?? [];
      if (isSlotFulfilledByEatenEntry(dEntries, displayPlan.weekKey, slotId, d)) {
        lockedDates.push(d);
      }
    }

    const daySum = daySummaries.find((ds) => ds.dateKey === date);
    return {
      currentMeal,
      currentScaleFactor,
      lockedDates,
      dayTotalKcal: daySum?.totals.kcal ?? 0,
    };
  }, [effectiveMealSheetState, displayPlan, weekDates, todayDateKey, entriesByDate, daySummaries]);

  const handleOpenAddFoodSlot = () => {
    if (!displayPlan || isPastSelectedDay) return;
    const firstEmpty = selectedDaySummary.resolved.find((r) => r.status === "empty");
    if (firstEmpty) {
      setMealSheetState({
        slotId: firstEmpty.slotId,
        slotLabel: firstEmpty.label,
        slotHour: firstEmpty.hour,
        date: selectedDate,
      });
      return;
    }
    const freeHour = findNextFreeSnackHour(displayPlan.slots);
    if (freeHour === null) return;
    const existingSnacks = displayPlan.slots.filter((s) => s.id.startsWith("snack"));
    const snackIndex = existingSnacks.length + 1;
    setMealSheetState({
      slotId: `snack-${freeHour}`,
      slotLabel: existingSnacks.length === 0 ? "Snack" : `Snack ${snackIndex}`,
      slotHour: freeHour,
      date: selectedDate,
      isNewSnackSlot: true,
    });
  };

  const handleUnifiedMealSave = (payload: UnifiedMealSavePayload) => {
    if (!displayPlan) return;
    const targetIsDraft = isDraft || isUntouchedStarter;
    const nextPlan = applyUnifiedMealSaveToPlan(
      displayPlan,
      payload,
      targetIsDraft,
      effectiveMealSheetState?.isNewSnackSlot ? { label: effectiveMealSheetState.slotLabel } : undefined,
    );
    if (isUntouchedStarter && displayPlan.weekKey !== weekKey) {
      onChangeWeekKey(displayPlan.weekKey);
    }
    setSkipSnackbar(null);
    setPostCommitSnackbar(null);
    onPersistPlanChange(nextPlan, targetIsDraft);
    setMealSheetState(null);
    onClearPendingSwapRequest?.();
  };

  const handleUnifiedMealSkip = (params: { slotId: string; targetDates: DateKey[] }) => {
    if (!displayPlan || params.targetDates.length === 0) return;
    const targetIsDraft = isDraft || isUntouchedStarter;
    const targetSlot = displayPlan.slots.find((s) => s.id === params.slotId);
    if (!targetSlot) return;

    const previousOverrides: Record<DateKey, WeekPlanDayOverride | undefined> = {};
    for (const d of params.targetDates) {
      previousOverrides[d] = targetSlot.overrides[d];
    }

    const nextPlan: WeekPlan = {
      ...displayPlan,
      updatedAt: new Date().toISOString(),
      slots: displayPlan.slots.map((slot) => {
        if (slot.id !== params.slotId) return slot;
        const nextOverrides = { ...slot.overrides };
        for (const d of params.targetDates) {
          nextOverrides[d] = { kind: "skip" };
        }
        return {
          ...slot,
          overrides: nextOverrides,
        };
      }),
    };

    if (isUntouchedStarter && displayPlan.weekKey !== weekKey) {
      onChangeWeekKey(displayPlan.weekKey);
    }
    onPersistPlanChange(nextPlan, targetIsDraft);
    const nextVersion = weekPlanActions.getSnapshot().mutationVersion;
    setPostCommitSnackbar(null);
    setMealSheetState(null);
    onClearPendingSwapRequest?.();
    setSkipSnackbar({
      weekKey: displayPlan.weekKey,
      mutationVersion: nextVersion,
      slotId: params.slotId,
      slotLabel: targetSlot.label,
      targetDates: params.targetDates,
      previousOverrides,
      wasDraft: targetIsDraft,
    });
  };

  const handleUndoSkip = () => {
    if (!skipSnackbar) return;
    const snap = weekPlanActions.getSnapshot();
    const currentPlan =
      (skipSnackbar.wasDraft ? snap.drafts[skipSnackbar.weekKey] : snap.plans[skipSnackbar.weekKey]) ??
      (displayPlan?.weekKey === skipSnackbar.weekKey ? displayPlan : null);
    const { slotId, targetDates, previousOverrides, wasDraft } = skipSnackbar;
    setSkipSnackbar(null);
    if (!currentPlan) return;

    const nextPlan: WeekPlan = {
      ...currentPlan,
      updatedAt: new Date().toISOString(),
      slots: currentPlan.slots.map((slot) => {
        if (slot.id !== slotId) return slot;
        const nextOverrides = { ...slot.overrides };
        for (const d of targetDates) {
          const prev = previousOverrides[d];
          if (prev === undefined) delete nextOverrides[d];
          else nextOverrides[d] = prev;
        }
        return {
          ...slot,
          overrides: nextOverrides,
        };
      }),
    };
    onPersistPlanChange(nextPlan, wasDraft);
  };

  const handleRestoreSkippedSlot = (slotId: string) => {
    if (!displayPlan || isPastSelectedDay) return;
    const targetIsDraft = isDraft || isUntouchedStarter;
    const nextPlan: WeekPlan = {
      ...displayPlan,
      updatedAt: new Date().toISOString(),
      slots: displayPlan.slots.map((slot) => {
        if (slot.id !== slotId) return slot;
        const nextOverrides = { ...slot.overrides };
        delete nextOverrides[selectedDate];
        return {
          ...slot,
          overrides: nextOverrides,
        };
      }),
    };
    setSkipSnackbar(null);
    onPersistPlanChange(nextPlan, targetIsDraft);
  };

  const handleDiscardDraft = () => {
    weekPlanActions.clearUndo();
    setSkipSnackbar(null);
    onClearOmittedSwaps?.(displayWeekKey);
    void weekPlanActions.discardDraft(displayWeekKey);
  };

  const handleCommitPlanToFoodLog = (planToCommit: WeekPlan) => {
    const applied = foodLogActions.applyWeekPlan(planToCommit, todayDateKey);
    const undoToken: WeekPlanUndoToken = {
      weekKey: planToCommit.weekKey,
      appliedAt: new Date().toISOString(),
      addedEntryIds: applied.addedEntryIds,
      removedEntries: applied.removedEntries,
      appliedFingerprints: applied.appliedFingerprints,
      previousPlan: plans[planToCommit.weekKey] ?? null,
    };
    const isFirstCommit = !hasSeenPostCommitOnboarding;
    onClearOmittedSwaps?.(planToCommit.weekKey);
    void weekPlanActions.commitPlan(planToCommit, undoToken);
    onPlanCommitted?.(planToCommit.weekKey);
    if (planToCommit.weekKey !== weekKey) {
      onChangeWeekKey(planToCommit.weekKey);
    }

    const addedMealsCount =
      applied.diff.adds + applied.diff.replaces > 0
        ? applied.diff.adds + applied.diff.replaces
        : countPlannedMealsFromToday(planToCommit, todayDateKey);
    const firstMeal = findFirstUneatenPlannedMeal(planToCommit, entries, todayDateKey);

    setSkipSnackbar(null);
    if (isFirstCommit) {
      void weekPlanActions.markPostCommitOnboardingSeen();
      setPostCommitModal({
        weekKey: planToCommit.weekKey,
        addedMealsCount,
        firstMeal,
      });
    } else {
      setPostCommitSnackbar({
        weekKey: planToCommit.weekKey,
        addedMealsCount,
        viewDate: firstMeal?.date ?? todayDateKey,
      });
    }
  };

  const handleUndoPostCommit = () => {
    setPostCommitSnackbar(null);
    setPostCommitModal(null);
    void weekPlanActions.undoLastApply().then((token) => {
      if (!token) return;
      foodLogActions.undoWeekPlan({
        addedEntryIds: token.addedEntryIds,
        removedEntries: token.removedEntries,
        appliedFingerprints: token.appliedFingerprints,
      });
    });
  };

  const visibleSkipSnackbar =
    skipSnackbar !== null && skipSnackbar.weekKey === displayWeekKey && skipSnackbar.mutationVersion === mutationVersion
      ? skipSnackbar
      : null;

  const progressRatio =
    selectedTarget.kcal > 0 ? Math.min(1, Math.max(0, selectedDaySummary.totals.kcal / selectedTarget.kcal)) : 0;
  const progressTone =
    selectedDaySummary.indicator === "over" ? "danger" : selectedDaySummary.indicator === "ok" ? "success" : "warn";

  const remainingKcalForEmpty = Math.max(0, Math.round(selectedTarget.kcal - selectedDaySummary.totals.kcal));

  const headerStatusText = isUntouchedStarter
    ? "Nothing is logged yet. Tap a meal to change it."
    : isLive
      ? "✓ In Food Log"
      : isDraft
        ? "Not in Food Log yet"
        : "No plan for this week";

  const customPlanTitle = !isUntouchedStarter && displayPlan?.title?.trim() ? displayPlan.title.trim() : null;
  const conciseRange = formatConciseWeekRange(displayWeekKey);
  const showTappableDatePill = !isBrandNewUser || totalPlansCount > 0;

  return (
    <View style={st.root}>
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        {/* Consistent Header (R3) */}
        <Card style={st.headerCard}>
          <View style={st.headerTopRow}>
            <View style={st.headerTitleCol}>
              <Heading level={2}>Plan</Heading>
              {isUntouchedStarter ? (
                <Text variant="small" color="textMuted" numberOfLines={2}>
                  {`A starter week for your ${formatKcalNbsp(dailyTargetKcal)} kcal goal.`}
                </Text>
              ) : customPlanTitle ? (
                <Text variant="smallStrong" color="text" numberOfLines={1}>
                  {customPlanTitle}
                </Text>
              ) : null}
            </View>

            <View style={st.headerRightRow}>
              {showTappableDatePill ? (
                <Tappable label={`Open My plans, ${conciseRange}`} onPress={onOpenMyPlans} style={st.weekPillBtn}>
                  <Text variant="smallStrong" color="text" tabular>
                    {conciseRange}
                  </Text>
                  <Icon name="chevronDown" size={14} color="textMuted" />
                </Tappable>
              ) : (
                <View style={st.weekPillPlain}>
                  <Text variant="smallStrong" color="textMuted" tabular>
                    {conciseRange}
                  </Text>
                </View>
              )}

              <IconButton
                icon="dots"
                label="Plan options"
                variant="surface"
                onPress={() => {
                  setRenamingInMenu(false);
                  setRenameDraft(displayPlan ? formatWeekPlanDisplayTitle(displayPlan) : "");
                  setMenuOpen(true);
                }}
              />
            </View>
          </View>

          <View style={st.statusRow}>
            <Text variant="caption" color={isLive ? "success" : "textMuted"} numberOfLines={1} style={{ flex: 1 }}>
              {headerStatusText}
            </Text>
            {isDraft && livePlan ? (
              <Button title="Discard" variant="ghost" size="sm" onPress={handleDiscardDraft} />
            ) : null}
          </View>
        </Card>

        {!displayPlan ? (
          /* Empty Week State */
          <Card tone="muted" style={{ gap: space.md }}>
            <View style={{ gap: 4 }}>
              <Heading level={3}>No plan for {conciseRange}</Heading>
              <Text variant="small" color="textMuted">
                Start a new plan for this week or browse your existing plans.
              </Text>
            </View>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <Button title="+ New plan" variant="primary" style={{ flex: 1 }} onPress={onOpenNewPlan} />
              {totalPlansCount > 0 ? <Button title="My plans" variant="secondary" onPress={onOpenMyPlans} /> : null}
            </View>
          </Card>
        ) : (
          <>
            {/* Max 1 Banner at a time: Goal-fix takes priority over Fri–Sun next-week prompt */}
            {showGoalAdjustBanner ? (
              <View style={st.banner}>
                <Text variant="smallStrong" color="warning" style={{ flex: 1 }}>
                  Goal is now {formatKcalNbsp(avgTargetKcal)} kcal. Adjust remaining days?
                </Text>
                <Button
                  title="Adjust"
                  variant="secondary"
                  size="sm"
                  onPress={() => onOpenFitSheet(displayPlan, { kind: "remaining-week", fromDateKey: selectedDate })}
                />
              </View>
            ) : showNextWeekPromptBanner ? (
              <View style={st.nextWeekBanner}>
                <Text variant="smallStrong" color="primary" style={{ flex: 1 }}>
                  Next week is empty · Use this week again?
                </Text>
                <Button title="Use again" variant="secondary" size="sm" onPress={() => onRepeatNextWeek(displayPlan)} />
              </View>
            ) : null}

            {/* Clean Use Again omitted-swap 1-tap restore pills */}
            {isDraft && omittedSwaps.length > 0 ? (
              <View style={st.omittedPillWrap}>
                {omittedSwaps.map((swap) => {
                  const dayShort = WEEKDAY_SHORT_LABELS[swap.weekday];
                  return (
                    <View key={`${swap.slotId}:${swap.targetDate}:${swap.meal.id}`} style={st.omittedPill}>
                      <Tappable
                        label={`Include ${dayShort} ${swap.meal.title}`}
                        onPress={() => onIncludeOmittedSwap?.(swap)}
                        style={st.omittedPillTap}
                      >
                        <Text variant="caption" color="primary" numberOfLines={1}>
                          {`Left out ${dayShort} ${swap.meal.title} · Include?`}
                        </Text>
                      </Tappable>
                      <IconButton
                        icon="close"
                        label={`Dismiss ${swap.meal.title}`}
                        size={14}
                        onPress={() => onDismissOmittedSwap?.(swap)}
                      />
                    </View>
                  );
                })}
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
                    : day.indicator === "over"
                      ? st.dayMiniFillOver
                      : st.dayMiniFillWarn;
                const shortKcal =
                  day.totals.kcal >= 1000
                    ? `${(day.totals.kcal / 1000).toFixed(1)}k`
                    : day.totals.kcal > 0
                      ? `${Math.round(day.totals.kcal)}`
                      : "—";
                const kcalColor =
                  day.indicator === "over"
                    ? "danger"
                    : day.indicator === "under" || day.indicator === "incomplete"
                      ? "warning"
                      : isSelected
                        ? "primary"
                        : "textMuted";

                return (
                  <Tappable
                    key={day.dateKey}
                    label={`${day.weekdayShort} ${day.dayNumber}${isToday ? ", Today" : ""}, ${formatKcal(day.totals.kcal)} of ${formatKcal(day.target.kcal)} kcal`}
                    selected={isSelected}
                    onPress={() => {
                      setRawSelectedDate(day.dateKey);
                      onClearPendingSwapRequest?.();
                    }}
                    style={[
                      st.dayCell,
                      isToday && !isSelected ? st.dayCellToday : null,
                      isSelected ? st.dayCellSelected : null,
                    ]}
                  >
                    {isToday ? <View style={st.todayDot} /> : <View style={st.todaySpacer} />}
                    <Text variant="caption" color={isSelected || isToday ? "primary" : "textMuted"}>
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

            {/* Selected-Day Summary & Honest Goal Row */}
            <Card style={st.budgetCard}>
              <View style={st.budgetTop}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text variant="caption" color="textMuted">
                    {selectedDaySummary.weekdayShort} {selectedDaySummary.dayNumber}
                    {selectedDate === todayDateKey ? " · Today" : ""}
                  </Text>
                  <Text variant="h3" tabular>
                    {formatKcalNbsp(selectedDaySummary.totals.kcal)} / {formatKcalNbsp(selectedTarget.kcal)} kcal
                  </Text>
                </View>

                {isPastSelectedDay ? (
                  <Badge label="Past day" tone="neutral" />
                ) : fitEligibility?.canReachGoal ? (
                  <Button
                    title="Adjust portions"
                    icon="scale"
                    variant="secondary"
                    size="sm"
                    onPress={() => onOpenFitSheet(displayPlan, { kind: "day", dateKey: selectedDate })}
                  />
                ) : null}
              </View>

              <View style={st.progressTrack}>
                <View
                  style={[
                    st.progressFill,
                    progressTone === "danger"
                      ? st.progressFillDanger
                      : progressTone === "success"
                        ? st.progressFillSuccess
                        : st.progressFillWarn,
                    { width: `${Math.round(progressRatio * 100)}%` },
                  ]}
                />
              </View>

              <View style={st.macroRow}>
                <Badge label={`P ${formatGrams(selectedDaySummary.totals.protein)}g`} tone="protein" />
                <Badge label={`F ${formatGrams(selectedDaySummary.totals.fat)}g`} tone="fat" />
                <Badge label={`C ${formatGrams(selectedDaySummary.totals.carbs)}g`} tone="carbs" />
              </View>

              {!isPastSelectedDay &&
              isSelectedDayUnderOrIncomplete &&
              !fitEligibility?.canReachGoal &&
              (fitEligibility?.selectedDayGapKcal ?? 0) > 0 ? (
                <Text variant="small" color="warning" tabular>
                  {`${formatKcalNbsp(fitEligibility?.selectedDayGapKcal ?? 0)} kcal not planned yet`}
                </Text>
              ) : null}
            </Card>

            {sameMealsEveryDay ? (
              <Text variant="caption" color="textMuted">
                Same meals every day
              </Text>
            ) : null}

            {/* Meal Cards */}
            {selectedDaySummary.resolved.map((resolved) => {
              if (resolved.status === "empty") {
                return (
                  <Tappable
                    key={resolved.slotId}
                    label={`Pick ${resolved.label.toLowerCase()}`}
                    disabled={isPastSelectedDay}
                    onPress={() => {
                      if (isPastSelectedDay) return;
                      setMealSheetState({
                        slotId: resolved.slotId,
                        slotLabel: resolved.label,
                        slotHour: resolved.hour,
                        date: selectedDate,
                      });
                    }}
                    style={st.emptySlotCard}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text variant="smallStrong" color="textMuted">
                        {formatHour(resolved.hour)} · {resolved.label} not planned
                      </Text>
                      <Text variant="caption" color="textSubtle" tabular>
                        {formatKcalNbsp(remainingKcalForEmpty)} kcal open
                      </Text>
                    </View>
                    {!isPastSelectedDay ? (
                      <Badge label={`+ Pick ${resolved.label.toLowerCase()}`} tone="primary" />
                    ) : null}
                  </Tappable>
                );
              }

              if (resolved.status === "skipped") {
                const rawSlot = displayPlan.slots.find((slot) => slot.id === resolved.slotId);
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
              const nutriScore = resolved.items
                ? computeMealSnapshotNutriScore(resolved.items, nutriScoreSystem)
                : null;
              const itemsPreview = resolved.items ? formatMealItemsPreview(resolved.items) : "";
              const isEaten = isSlotFulfilledByEatenEntry(
                selectedDayEntries,
                displayPlan.weekKey,
                resolved.slotId,
                selectedDate,
              );
              const isLocked = isPastSelectedDay || isEaten;

              return (
                <Card key={resolved.slotId} style={st.mealCard}>
                  <Tappable
                    label={
                      isLocked
                        ? `${resolved.meal.title}, ${formatKcal(resolved.totals.kcal)} kcal`
                        : `Change ${resolved.meal.title}, ${formatKcal(resolved.totals.kcal)} kcal`
                    }
                    disabled={isLocked}
                    onPress={() => {
                      if (isLocked) return;
                      setMealSheetState({
                        slotId: resolved.slotId,
                        slotLabel: resolved.label,
                        slotHour: resolved.hour,
                        date: selectedDate,
                      });
                    }}
                  >
                    <View style={st.mealCardRow}>
                      <View style={st.mealLeft}>
                        <View style={st.mealMetaRow}>
                          <Badge label={formatHour(resolved.hour)} tone="neutral" />
                          {nutriScore ? (
                            <NutriScoreBadge grade={nutriScore.grade} isEstimated={nutriScore.isEstimated} size="sm" />
                          ) : null}
                          {isEaten ? <Badge label="✓ Eaten" tone="success" /> : null}
                          {resolved.isException && !isEaten ? (
                            <Badge label={`Only ${selectedDaySummary.weekdayShort}`} tone="warning" />
                          ) : null}
                        </View>
                        <Text variant="bodyStrong">{resolved.meal.title}</Text>
                        {itemsPreview ? (
                          <Text variant="small" color="textMuted" numberOfLines={1}>
                            {itemsPreview}
                          </Text>
                        ) : null}
                        <View style={st.mealMetaRow}>
                          <Badge label={`P ${formatGrams(resolved.totals.protein)}g`} tone="protein" />
                          <Badge label={`F ${formatGrams(resolved.totals.fat)}g`} tone="fat" />
                          <Badge label={`C ${formatGrams(resolved.totals.carbs)}g`} tone="carbs" />
                        </View>
                      </View>
                      <View style={st.mealRight}>
                        <Text variant="h3" color="primary" tabular>
                          {formatKcalNbsp(resolved.totals.kcal)} kcal
                        </Text>
                        {!isLocked ? (
                          <View style={st.changePill}>
                            <Text variant="caption" color="primary">
                              Change
                            </Text>
                            <Icon name="chevronDown" size={14} color="primary" />
                          </View>
                        ) : null}
                      </View>
                    </View>
                  </Tappable>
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
                    {formatKcalNbsp(group.kcal)} kcal
                  </Text>
                </View>
              </Card>
            ))}

            {/* Single "+ Add food" button below meals when under goal or incomplete and not past */}
            {!isPastSelectedDay && isSelectedDayUnderOrIncomplete && !fitEligibility?.canReachGoal ? (
              <Button title="+ Add food" variant="secondary" fullWidth onPress={handleOpenAddFoodSlot} />
            ) : null}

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
                    {formatKcalNbsp(group.kcal)} kcal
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

      {/* Bottom Sticky Stack: Skip Undo renders independently above draft/starter bar */}
      {visibleSkipSnackbar ||
      (isUntouchedStarter && starterPlan) ||
      (isDraft && draftDiff && activeDraft) ||
      starterDismissedUndoVisible ||
      (postCommitSnackbar && postCommitSnackbar.weekKey === displayWeekKey) ? (
        <View style={st.bottomStack}>
          {visibleSkipSnackbar ? (
            /* Skip Undo Snackbar (always visible, including on drafts) */
            <View style={st.snackbar}>
              <View style={st.snackbarRow}>
                <Text variant="smallStrong" style={{ flex: 1 }}>
                  {`Skipped ${visibleSkipSnackbar.slotLabel.toLowerCase()} on ${
                    visibleSkipSnackbar.targetDates.length === 1
                      ? WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(visibleSkipSnackbar.targetDates[0]!)]
                      : `${visibleSkipSnackbar.targetDates.length} days`
                  }`}
                </Text>
                <Button title="Undo" variant="outline" size="sm" onPress={handleUndoSkip} />
                <IconButton icon="close" label="Dismiss" size={16} onPress={() => setSkipSnackbar(null)} />
              </View>
            </View>
          ) : null}

          {isUntouchedStarter && starterPlan ? (
            /* Primary Sticky CTA: Untouched Brand-New Starter Week (R1) */
            <View style={st.stickyBar}>
              <Text variant="caption" color="textMuted" align="center" tabular>
                {`Adds ${starterPlannedCount} planned ${starterPlannedCount === 1 ? "meal" : "meals"}. You mark each one when you eat it.`}
              </Text>
              <Button
                title="Use this plan"
                variant="primary"
                fullWidth
                onPress={() => handleCommitPlanToFoodLog(starterPlan)}
              />
            </View>
          ) : isDraft && draftDiff && activeDraft ? (
            /* Draft Sticky Bar */
            <View style={st.stickyBar}>
              <Text variant="caption" color="textMuted" tabular>
                {`Adds ${draftDiff.adds} · Replaces ${draftDiff.replaces} · Keeps ${draftDiff.keepsLogged} logged`}
              </Text>
              <View style={st.stickyActions}>
                <Button title="Discard" variant="outline" size="sm" onPress={handleDiscardDraft} />
                <Button
                  title="Add to Food Log"
                  icon="check"
                  variant="primary"
                  size="sm"
                  style={{ flex: 1 }}
                  onPress={() => handleCommitPlanToFoodLog(activeDraft)}
                />
              </View>
            </View>
          ) : starterDismissedUndoVisible ? (
            <View style={st.snackbar}>
              <View style={st.snackbarRow}>
                <Text variant="smallStrong" style={{ flex: 1 }}>
                  Started with an empty week
                </Text>
                <Button
                  title="Undo"
                  variant="outline"
                  size="sm"
                  onPress={() => {
                    setStarterDismissed(false);
                    setStarterDismissedUndoVisible(false);
                  }}
                />
                <IconButton
                  icon="close"
                  label="Dismiss"
                  size={16}
                  onPress={() => setStarterDismissedUndoVisible(false)}
                />
              </View>
            </View>
          ) : postCommitSnackbar && postCommitSnackbar.weekKey === displayWeekKey ? (
            /* Subsequent-commit Snackbar */
            <View style={st.snackbar}>
              <View style={st.snackbarRow}>
                <Text variant="smallStrong" color="success" style={{ flex: 1 }} tabular>
                  {`✓ ${postCommitSnackbar.addedMealsCount} ${postCommitSnackbar.addedMealsCount === 1 ? "meal" : "meals"} added`}
                </Text>
                <Button
                  title="View"
                  variant="secondary"
                  size="sm"
                  onPress={() => {
                    const target = postCommitSnackbar.viewDate;
                    setPostCommitSnackbar(null);
                    onOpenFoodLogForDate(target);
                  }}
                />
                {lastApplyUndo && lastApplyUndo.weekKey === displayWeekKey ? (
                  <Button title="Undo" variant="outline" size="sm" onPress={handleUndoPostCommit} />
                ) : null}
                <IconButton icon="close" label="Dismiss" size={16} onPress={() => setPostCommitSnackbar(null)} />
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* ⋯ Header Action Menu Sheet */}
      <Sheet
        visible={menuOpen}
        variant="bottom"
        onClose={() => {
          setMenuOpen(false);
          setRenamingInMenu(false);
        }}
        title="Plan options"
        subtitle={conciseRange}
      >
        <View style={st.menuContent}>
          {isUntouchedStarter ? (
            <Tappable
              label="Start empty"
              onPress={() => {
                setMenuOpen(false);
                setStarterDismissed(true);
                setStarterDismissedUndoVisible(true);
              }}
              style={st.menuItem}
            >
              <Icon name="close" size={18} color="textMuted" />
              <Text variant="bodyStrong">Start empty</Text>
            </Tappable>
          ) : displayPlan ? (
            <>
              <Tappable
                label="Repeat next week"
                onPress={() => {
                  setMenuOpen(false);
                  onRepeatNextWeek(displayPlan);
                }}
                style={st.menuItem}
              >
                <Icon name="copy" size={18} color="primary" />
                <Text variant="bodyStrong">Repeat next week</Text>
              </Tappable>

              {renamingInMenu ? (
                <View style={st.renameBox}>
                  <TextField
                    value={renameDraft}
                    onChangeText={setRenameDraft}
                    placeholder="Plan name"
                    accessibilityLabel="Plan name"
                    autoFocus
                    clearable
                    returnKeyType="done"
                    onSubmitEditing={() => {
                      const trimmed = renameDraft.trim();
                      if (!trimmed) return;
                      onRenamePlan(displayWeekKey, trimmed);
                      setRenamingInMenu(false);
                      setMenuOpen(false);
                    }}
                  />
                  <View style={st.renameActions}>
                    <Button title="Cancel" variant="ghost" size="sm" onPress={() => setRenamingInMenu(false)} />
                    <Button
                      title="Save"
                      variant="primary"
                      size="sm"
                      disabled={renameDraft.trim().length === 0}
                      onPress={() => {
                        const trimmed = renameDraft.trim();
                        if (!trimmed) return;
                        onRenamePlan(displayWeekKey, trimmed);
                        setRenamingInMenu(false);
                        setMenuOpen(false);
                      }}
                    />
                  </View>
                </View>
              ) : (
                <Tappable
                  label="Rename plan"
                  onPress={() => {
                    setRenameDraft(formatWeekPlanDisplayTitle(displayPlan));
                    setRenamingInMenu(true);
                  }}
                  style={st.menuItem}
                >
                  <Icon name="pencil" size={18} color="text" />
                  <Text variant="bodyStrong">Rename</Text>
                </Tappable>
              )}

              <Tappable
                label="All plans"
                onPress={() => {
                  setMenuOpen(false);
                  onOpenMyPlans();
                }}
                style={st.menuItem}
              >
                <Icon name="plan" size={18} color="text" />
                <Text variant="bodyStrong">All plans</Text>
              </Tappable>

              <View style={st.menuDivider} />

              <Tappable
                label="Remove or delete plan"
                onPress={() => {
                  setMenuOpen(false);
                  onRequestDeletePlan(displayWeekKey);
                }}
                style={st.menuItem}
              >
                <Icon name="trash" size={18} color="danger" />
                <Text variant="bodyStrong" color="danger">
                  Remove or delete…
                </Text>
              </Tappable>
            </>
          ) : (
            <>
              <Tappable
                label="All plans"
                onPress={() => {
                  setMenuOpen(false);
                  onOpenMyPlans();
                }}
                style={st.menuItem}
              >
                <Icon name="plan" size={18} color="text" />
                <Text variant="bodyStrong">All plans</Text>
              </Tappable>
              <Tappable
                label="New plan"
                onPress={() => {
                  setMenuOpen(false);
                  onOpenNewPlan();
                }}
                style={st.menuItem}
              >
                <Icon name="plus" size={18} color="primary" />
                <Text variant="bodyStrong" color="primary">
                  + New plan
                </Text>
              </Tappable>
            </>
          )}
        </View>
      </Sheet>

      {/* Unified Meal Sheet (R4) */}
      {effectiveMealSheetState && displayPlan && activeSheetContext ? (
        <UnifiedMealSheet
          visible
          onClose={() => {
            setMealSheetState(null);
            onClearPendingSwapRequest?.();
          }}
          plan={displayPlan}
          date={effectiveMealSheetState.date}
          slotId={effectiveMealSheetState.slotId}
          slotLabel={effectiveMealSheetState.slotLabel}
          slotHour={effectiveMealSheetState.slotHour}
          currentMeal={activeSheetContext.currentMeal}
          currentScaleFactor={activeSheetContext.currentScaleFactor}
          dayTotalKcal={activeSheetContext.dayTotalKcal}
          lockedDates={activeSheetContext.lockedDates}
          mealOptions={mealOptionsForPicker}
          singleFoods={singleFoodsForPicker}
          nutriScoreSystem={nutriScoreSystem}
          onSave={handleUnifiedMealSave}
          onSkip={handleUnifiedMealSkip}
        />
      ) : null}

      {/* Post-Commit Onboarding Screen (first plan only, R5) */}
      <PostCommitScreen
        visible={postCommitModal !== null}
        addedMealsCount={postCommitModal?.addedMealsCount ?? 0}
        firstMeal={postCommitModal?.firstMeal ?? null}
        onOpenFoodLog={(targetDate) => {
          setPostCommitModal(null);
          onOpenFoodLogForDate(targetDate);
        }}
        onBackToPlan={() => setPostCommitModal(null)}
        onUndo={handleUndoPostCommit}
      />
    </View>
  );
}
