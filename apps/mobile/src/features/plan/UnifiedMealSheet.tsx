import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, BackHandler, Keyboard, Platform, ScrollView, View } from "react-native";
import {
  formatGrams,
  formatHour,
  formatKcal,
  getWeekDateKeys,
  parseDateKey,
  resolveWeekDayMeals,
  roundKcal,
  roundMacro,
  searchFoodsLocally,
  WEEKDAY_SHORT_LABELS,
  weekdayIndexFromDateKey,
  type DateKey,
  type FoodItem,
  type Hour,
  type NutriScoreSystem,
  type ResolvedWeekDayMeal,
  type WeekdayIndex,
  type WeekPlan,
  type WeekPlanMealSnapshot,
} from "@diana/contracts";
import { NutriScoreBadge } from "@/features/shared/NutriScoreBadge";
import {
  Badge,
  Button,
  Card,
  Icon,
  IconButton,
  Sheet,
  Tappable,
  Text,
  TextField,
  layout,
  radius,
  space,
  themedStyles,
} from "@/ui";
import {
  computeMealSnapshotNutriScore,
  foodItemToWeekPlanMealSnapshot,
  formatMealItemsPreview,
  matchesMealPickerQuery,
  pluralizeSlotLabel,
  type UnifiedMealSavePayload,
} from "./weekPlanUiHelpers";

export type { UnifiedMealSavePayload };

export type UnifiedMealScope = "only-day" | "matching-days" | "choose-days";

export type MealPickerOptionKind = "saved-meal" | "frequent-meal" | "recipe" | "starter";

export type MealPickerOption = {
  meal: WeekPlanMealSnapshot;
  kind?: MealPickerOptionKind;
  badgeLabel?: string;
};

export type UnifiedMealSheetProps = {
  visible: boolean;
  onClose: () => void;
  plan: WeekPlan;
  date: DateKey;
  slotId: string;
  slotLabel: string;
  slotHour: Hour;
  /** Null when tapping an empty slot ("+ Pick dinner"). */
  currentMeal: WeekPlanMealSnapshot | null;
  currentScaleFactor: number;
  /** Day's current planned total kcal (for live delta display). */
  dayTotalKcal: number;
  /** Dates in this week that are past or have eaten entries for this slot (locked). */
  lockedDates: readonly DateKey[];
  /** Candidate meals, recipes, and foods for swapping / picking. */
  mealOptions: readonly MealPickerOption[];
  singleFoods: readonly FoodItem[];
  nutriScoreSystem?: NutriScoreSystem;
  onSave: (payload: UnifiedMealSavePayload) => void;
  onSkip: (params: { slotId: string; targetDates: DateKey[] }) => void;
};

const MIN_SCALE_FACTOR = 0.5;
const MAX_SCALE_FACTOR = 2.0;
const SCALE_STEP = 0.1;
const MIN_MEAL_HOUR = 6;
const MAX_MEAL_HOUR = 22;

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const WEEKDAY_SINGLE_LETTERS = ["M", "T", "W", "T", "F", "S", "S"] as const;

function clampRawScaleFactor(value: number): number {
  const safe = Number.isFinite(value) && value > 0 ? value : 1;
  return Math.max(MIN_SCALE_FACTOR, Math.min(MAX_SCALE_FACTOR, safe));
}

function clampScaleFactor(value: number): number {
  const safe = Number.isFinite(value) && value > 0 ? value : 1;
  const rounded = Math.round(safe * 10) / 10;
  return Math.max(MIN_SCALE_FACTOR, Math.min(MAX_SCALE_FACTOR, rounded));
}

function formatScaleFactor(value: number): string {
  const roundedHundredths = Math.round(value * 100) / 100;
  const roundedTenths = Math.round(roundedHundredths * 10) / 10;
  if (Math.abs(roundedHundredths - roundedTenths) < 0.001) {
    return `${roundedTenths.toFixed(1)}×`;
  }
  return `${roundedHundredths.toFixed(2).replace(/0$/, "")}×`;
}

function formatDateSubtitle(dateKey: DateKey, hour: Hour): string {
  const d = parseDateKey(dateKey);
  const weekday = WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(dateKey)];
  const month = SHORT_MONTHS[d.getMonth()] ?? "";
  return `${weekday} ${d.getDate()} ${month} · ${formatHour(hour)}`;
}

function formatMatchingDatesLabel(dates: readonly DateKey[]): string {
  const indices = Array.from(new Set(dates.map((d) => weekdayIndexFromDateKey(d)))).sort(
    (a, b) => a - b,
  ) as WeekdayIndex[];
  const count = indices.length;
  if (count === 0) return "No days";
  if (count === 7) return "Every day (7d)";
  const first = indices[0];
  const last = indices[count - 1];
  if (first !== undefined && last !== undefined && count >= 2) {
    let contiguous = true;
    for (let i = 1; i < count; i += 1) {
      const prev = indices[i - 1];
      const curr = indices[i];
      if (prev === undefined || curr === undefined || curr !== prev + 1) {
        contiguous = false;
        break;
      }
    }
    if (contiguous) {
      return `${WEEKDAY_SHORT_LABELS[first]}–${WEEKDAY_SHORT_LABELS[last]} (${count}d)`;
    }
  }
  return `${indices.map((idx) => WEEKDAY_SHORT_LABELS[idx]).join(", ")} (${count}d)`;
}

function formatScopeShortLabel(targetDates: readonly DateKey[]): string {
  if (targetDates.length === 0) return "selected days";
  if (targetDates.length === 1) {
    const only = targetDates[0];
    return only ? WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(only)] : "day";
  }
  return `${targetDates.length} days`;
}

function badgeMetaForOption(option: MealPickerOption): { label: string; tone: "primary" | "warning" | "success" } {
  const kind = option.kind ?? (option.meal.sourceKind === "logged-meal" ? "frequent-meal" : option.meal.sourceKind);
  switch (kind) {
    case "saved-meal":
      return { label: option.badgeLabel ?? "Saved", tone: "primary" };
    case "frequent-meal":
      return { label: option.badgeLabel ?? "Frequent", tone: "primary" };
    case "recipe":
      return { label: option.badgeLabel ?? "Recipe", tone: "warning" };
    case "starter":
      return { label: option.badgeLabel ?? "Starter", tone: "success" };
  }
}

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.lg,
    paddingBottom: space.xxxl,
  },
  section: {
    gap: space.sm,
  },
  timeStepperCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  stepperControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  stepperBtn: {
    minWidth: layout.touch,
    minHeight: layout.touch,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperBtnDisabled: {
    opacity: 0.4,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  scopeChip: {
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  scopeChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  dayGrid: {
    flexDirection: "row",
    gap: 6,
  },
  dayBtn: {
    flex: 1,
    minHeight: layout.touch,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  dayBtnActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  dayBtnLocked: {
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    opacity: 0.6,
  },
  warningBox: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    gap: 2,
  },
  portionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  portionReadout: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  pendingBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  searchHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
    backgroundColor: c.surface,
  },
  searchListContent: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xxxl,
  },
  pickerRow: {
    minHeight: layout.touch,
    gap: 6,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  pickerRowSelected: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  pickerRowTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  pickerTitleGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  foodActionRow: {
    flexDirection: "row",
    gap: space.sm,
    paddingTop: space.xs,
  },
  foodActionBtn: {
    flex: 1,
    minHeight: layout.touch,
  },
  footer: {
    gap: space.lg,
  },
  skipBtn: {
    minHeight: layout.touch,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.danger,
    backgroundColor: c.dangerBg,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  skipBtnDisabled: {
    opacity: 0.4,
  },
}));

export function UnifiedMealSheet(props: UnifiedMealSheetProps) {
  if (!props.visible) return null;
  const resetKey = `${props.plan.weekKey}:${props.date}:${props.slotId}:${props.currentMeal?.id ?? "empty"}:${props.slotHour}:${props.currentScaleFactor}`;
  return <UnifiedMealSheetContent key={resetKey} {...props} />;
}

function UnifiedMealSheetContent({
  onClose,
  plan,
  date,
  slotId,
  slotLabel,
  slotHour,
  currentMeal,
  currentScaleFactor,
  dayTotalKcal,
  lockedDates,
  mealOptions,
  singleFoods,
  nutriScoreSystem = "off",
  onSave,
  onSkip,
}: UnifiedMealSheetProps) {
  const st = useSt();
  const initialScaleFactor = clampRawScaleFactor(currentScaleFactor);

  const weekDates = useMemo(() => getWeekDateKeys(plan.weekKey), [plan.weekKey]);
  const lockedSet = useMemo(() => new Set<DateKey>(lockedDates), [lockedDates]);

  const resolvedByDate = useMemo(() => {
    const map = new Map<DateKey, ResolvedWeekDayMeal>();
    for (const d of weekDates) {
      const slotMeal = resolveWeekDayMeals(plan, d).find((m) => m.slotId === slotId);
      if (slotMeal) map.set(d, slotMeal);
    }
    return map;
  }, [plan, slotId, weekDates]);

  const matchingDates = useMemo(() => {
    if (!currentMeal) return [];
    const out: DateKey[] = [];
    for (const d of weekDates) {
      if (lockedSet.has(d)) continue;
      const resolved = resolvedByDate.get(d);
      if (d === date || (resolved?.status === "planned" && resolved.meal?.id === currentMeal.id)) {
        out.push(d);
      }
    }
    return out;
  }, [currentMeal, weekDates, lockedSet, resolvedByDate, date]);

  const matchingDateSet = useMemo(() => new Set<DateKey>(matchingDates), [matchingDates]);

  const emptyDates = useMemo(() => {
    const out: DateKey[] = [];
    for (const d of weekDates) {
      if (lockedSet.has(d)) continue;
      const resolved = resolvedByDate.get(d);
      if (d === date || !resolved || resolved.status === "empty") {
        out.push(d);
      }
    }
    return out;
  }, [weekDates, lockedSet, resolvedByDate, date]);

  const [scope, setScope] = useState<UnifiedMealScope>(() => (currentMeal === null ? "matching-days" : "only-day"));
  const [chosenDates, setChosenDates] = useState<DateKey[]>(() => {
    if (currentMeal === null) return emptyDates.length > 0 ? emptyDates : lockedSet.has(date) ? [] : [date];
    return lockedSet.has(date) ? [] : [date];
  });
  const [scaleFactor, setScaleFactor] = useState<number>(initialScaleFactor);
  const [hour, setHour] = useState<Hour>(slotHour);
  const [showTimeEditor, setShowTimeEditor] = useState(false);

  const [pendingMeal, setPendingMeal] = useState<WeekPlanMealSnapshot | null>(null);
  const [mode, setMode] = useState<"replace" | "add-alongside">("replace");

  const [searchMode, setSearchMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedFoodId, setExpandedFoodId] = useState<string | null>(null);

  const selectedMeal = pendingMeal ?? currentMeal;

  const targetDates = useMemo((): DateKey[] => {
    switch (scope) {
      case "only-day":
        return lockedSet.has(date) ? [] : [date];
      case "matching-days":
        return currentMeal === null ? emptyDates : matchingDates;
      case "choose-days":
        return chosenDates.filter((d) => !lockedSet.has(d));
    }
  }, [scope, lockedSet, date, currentMeal, emptyDates, matchingDates, chosenDates]);

  const hasPortionChange = currentMeal !== null && Math.abs(scaleFactor - initialScaleFactor) >= 0.001;
  const hasHourChange = hour !== slotHour;
  const hasMealChange = pendingMeal !== null;
  const hasDaysCopyChange =
    currentMeal !== null && scope === "choose-days" && targetDates.some((d) => !matchingDateSet.has(d));
  const isDirty = hasPortionChange || hasHourChange || hasMealChange || hasDaysCopyChange;

  const canSave = isDirty && targetDates.length > 0 && selectedMeal !== null;

  const handleRequestClose = useCallback(() => {
    if (!isDirty) {
      onClose();
      return;
    }
    if (Platform.OS === "web") {
      if (typeof window !== "undefined" && typeof window.confirm === "function") {
        if (window.confirm("Discard changes?")) {
          onClose();
        }
      } else {
        onClose();
      }
      return;
    }
    Alert.alert("Discard changes?", "Your unsaved meal changes will be lost.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: onClose },
    ]);
  }, [isDirty, onClose]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (searchMode) {
        setSearchMode(false);
        setExpandedFoodId(null);
        Keyboard.dismiss();
        return true;
      }
      handleRequestClose();
      return true;
    });
    return () => sub.remove();
  }, [searchMode, handleRequestClose]);

  const handleSelectScope = (nextScope: UnifiedMealScope) => {
    if (nextScope === "choose-days" && scope !== "choose-days") {
      const seed = targetDates.length > 0 ? targetDates : lockedSet.has(date) ? [] : [date];
      setChosenDates(seed);
    }
    setScope(nextScope);
  };

  const toggleChosenDate = (d: DateKey) => {
    if (lockedSet.has(d)) return;
    setChosenDates((prev) => {
      if (prev.includes(d)) {
        return prev.filter((item) => item !== d);
      }
      return weekDates.filter((wd) => wd === d || prev.includes(wd));
    });
  };

  const conflictWarnings = useMemo(() => {
    if (scope !== "choose-days" || mode === "add-alongside") return [];
    const warnings: string[] = [];
    for (const d of chosenDates) {
      if (lockedSet.has(d)) continue;
      const resolved = resolvedByDate.get(d);
      if (resolved?.status !== "planned" || !resolved.meal) continue;
      if (currentMeal !== null && resolved.meal.id === currentMeal.id) continue;
      const dayShort = WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(d)];
      warnings.push(`${dayShort}: replaces ${resolved.meal.title}`);
    }
    return warnings;
  }, [scope, mode, chosenDates, lockedSet, resolvedByDate, currentMeal]);

  const selectedKcal = selectedMeal ? roundKcal(selectedMeal.baseKcal * scaleFactor) : 0;
  const originalKcal = currentMeal ? roundKcal(currentMeal.baseKcal * initialScaleFactor) : 0;
  const deltaKcal = mode === "add-alongside" ? selectedKcal : selectedKcal - originalKcal;
  const nextDayTotalKcal = Math.max(0, roundKcal(dayTotalKcal + deltaKcal));

  const deltaLabel =
    deltaKcal > 0 ? ` (+${formatKcal(deltaKcal)})` : deltaKcal < 0 ? ` (−${formatKcal(Math.abs(deltaKcal))})` : "";

  const filteredMealOptions = useMemo(
    () => mealOptions.filter((opt) => matchesMealPickerQuery(opt.meal, searchQuery)),
    [mealOptions, searchQuery],
  );

  const filteredSingleFoods = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return singleFoods.slice(0, 8);
    return searchFoodsLocally(singleFoods, trimmed, 15);
  }, [singleFoods, searchQuery]);

  const handlePickMealOption = (meal: WeekPlanMealSnapshot) => {
    setPendingMeal(meal);
    setMode("replace");
    setScaleFactor(1.0);
    setSearchMode(false);
    setExpandedFoodId(null);
    Keyboard.dismiss();
  };

  const handlePickSingleFood = (food: FoodItem, pickMode: "replace" | "add-alongside") => {
    const snapshot = foodItemToWeekPlanMealSnapshot(food);
    setPendingMeal(snapshot);
    setMode(pickMode);
    setScaleFactor(1.0);
    setSearchMode(false);
    setExpandedFoodId(null);
    Keyboard.dismiss();
  };

  const handleSavePress = () => {
    if (!canSave || !selectedMeal) return;
    const allSevenDays = targetDates.length === 7 && weekDates.every((d) => targetDates.includes(d));
    onSave({
      slotId,
      targetDates,
      meal: selectedMeal,
      scaleFactor,
      hour,
      mode,
      ...(scope === "matching-days" || allSevenDays ? { isAllMatchingDays: true } : {}),
      ...(hasHourChange && !hasPortionChange && !hasMealChange && !hasDaysCopyChange ? { timeOnlyChange: true } : {}),
    });
    onClose();
  };

  const handleSkipPress = () => {
    if (targetDates.length === 0) return;
    onSkip({ slotId, targetDates });
    onClose();
  };

  const dayShort = WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(date)];
  const scopeShortLabel = formatScopeShortLabel(targetDates);
  const slotLower = slotLabel.toLowerCase();
  const slotPlural = pluralizeSlotLabel(slotLabel);
  const sheetTitle = currentMeal ? currentMeal.title : `Pick ${slotLower}`;
  const sheetSubtitle = formatDateSubtitle(date, hour);

  const saveButtonTitle = (() => {
    if (!isDirty || !selectedMeal) return "Save";
    const kcalText = `${formatKcal(selectedKcal)} kcal`;
    if (mode === "add-alongside") return `Add alongside for ${scopeShortLabel} (${kcalText})`;
    if (currentMeal === null) return `Add to ${scopeShortLabel} (${kcalText})`;
    if (pendingMeal !== null) return `Swap for ${scopeShortLabel} (${kcalText})`;
    return `Save for ${scopeShortLabel} (${kcalText})`;
  })();

  const hasAnyLockedDay = weekDates.some((d) => lockedSet.has(d));

  const renderMealOptionRow = (option: MealPickerOption, index: number) => {
    const { meal } = option;
    const nutriScore = computeMealSnapshotNutriScore(meal.items, nutriScoreSystem);
    const preview = formatMealItemsPreview(meal.items);
    const badge = badgeMetaForOption(option);
    return (
      <Tappable
        key={`${meal.id}-${index}`}
        label={`Select ${meal.title}`}
        onPress={() => handlePickMealOption(meal)}
        style={st.pickerRow}
      >
        <View style={st.pickerRowTop}>
          <View style={st.pickerTitleGroup}>
            {nutriScore ? (
              <NutriScoreBadge grade={nutriScore.grade} isEstimated={nutriScore.isEstimated} size="sm" />
            ) : null}
            <Text variant="smallStrong" numberOfLines={2} style={{ flexShrink: 1 }}>
              {meal.title}
            </Text>
          </View>
          <Text variant="smallStrong" color="primary" tabular>
            {formatKcal(meal.baseKcal)} kcal
          </Text>
        </View>
        {preview ? (
          <Text variant="caption" color="textMuted" numberOfLines={1}>
            {preview}
          </Text>
        ) : null}
        <View style={st.macroRow}>
          <Badge label={`P ${formatGrams(meal.baseProtein)}g`} tone="protein" />
          <Badge label={`F ${formatGrams(meal.baseFat)}g`} tone="fat" />
          <Badge label={`C ${formatGrams(meal.baseCarbs)}g`} tone="carbs" />
          <Badge label={badge.label} tone={badge.tone} />
        </View>
      </Tappable>
    );
  };

  return (
    <Sheet
      visible
      variant="full"
      onClose={handleRequestClose}
      onBack={
        searchMode
          ? () => {
              setSearchMode(false);
              setExpandedFoodId(null);
              Keyboard.dismiss();
            }
          : undefined
      }
      title={searchMode ? (currentMeal ? `Swap ${slotLower}` : `Pick ${slotLower}`) : sheetTitle}
      subtitle={sheetSubtitle}
      headerRight={
        !searchMode ? (
          <IconButton
            icon="dots"
            label="Change meal time"
            variant={showTimeEditor ? "surface" : "ghost"}
            onPress={() => setShowTimeEditor((prev) => !prev)}
          />
        ) : undefined
      }
      footer={
        searchMode ? undefined : (
          <View style={st.footer}>
            {currentMeal !== null ? (
              <Tappable
                label={`Skip on ${scopeShortLabel}`}
                disabled={targetDates.length === 0}
                onPress={handleSkipPress}
                style={[st.skipBtn, targetDates.length === 0 ? st.skipBtnDisabled : null]}
              >
                <Text variant="label" color="danger">
                  Skip on {scopeShortLabel}
                </Text>
              </Tappable>
            ) : null}
            <Button title={saveButtonTitle} fullWidth disabled={!canSave} onPress={handleSavePress} />
          </View>
        )
      }
    >
      {searchMode ? (
        <View style={{ flex: 1, minHeight: 0 }}>
          <View style={st.searchHeaderRow}>
            <TextField
              value={searchQuery}
              onChangeText={(text) => {
                setSearchQuery(text);
                setExpandedFoodId(null);
              }}
              placeholder="Search meals, recipes, or foods…"
              leadingIcon="search"
              clearable
              autoFocus
              returnKeyType="search"
              style={{ flex: 1 }}
            />
            <Button
              title="Done"
              variant="ghost"
              size="sm"
              onPress={() => {
                setSearchMode(false);
                setExpandedFoodId(null);
                Keyboard.dismiss();
              }}
              style={{ minHeight: layout.touch }}
            />
          </View>

          <ScrollView contentContainerStyle={st.searchListContent} keyboardShouldPersistTaps="handled">
            {filteredMealOptions.length > 0 ? (
              <View style={st.section}>
                <Text variant="caption" color="textMuted">
                  {searchQuery.trim() === "" && currentMeal === null
                    ? `USUAL ${slotPlural.toUpperCase()}`
                    : "MEALS & RECIPES"}
                </Text>
                {filteredMealOptions.map((opt, idx) => renderMealOptionRow(opt, idx))}
              </View>
            ) : null}

            {filteredSingleFoods.length > 0 ? (
              <View style={st.section}>
                <Text variant="caption" color="textMuted">
                  SINGLE FOODS
                </Text>
                {filteredSingleFoods.map((food) => {
                  const snapshot = foodItemToWeekPlanMealSnapshot(food);
                  const firstItem = snapshot.items[0];
                  const expanded = currentMeal !== null && expandedFoodId === food.id;
                  return (
                    <View key={food.id} style={[st.pickerRow, expanded ? st.pickerRowSelected : null]}>
                      <Tappable
                        label={`Select ${food.name}`}
                        onPress={() => {
                          if (currentMeal === null) {
                            handlePickSingleFood(food, "replace");
                          } else {
                            setExpandedFoodId((prev) => (prev === food.id ? null : food.id));
                          }
                        }}
                        style={{ gap: 4 }}
                      >
                        <View style={st.pickerRowTop}>
                          <Text variant="smallStrong" numberOfLines={2} style={{ flex: 1 }}>
                            {food.name}
                          </Text>
                          <Text variant="smallStrong" color="primary" tabular>
                            {formatKcal(snapshot.baseKcal)} kcal
                          </Text>
                        </View>
                        <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                          {food.brand ? `${food.brand} · ` : ""}
                          {firstItem
                            ? `${firstItem.amount} × ${firstItem.servingLabel} (${formatGrams(firstItem.totalGrams)}g)`
                            : ""}
                        </Text>
                      </Tappable>
                      {expanded ? (
                        <View style={st.foodActionRow}>
                          <Button
                            title={`Replace ${slotLower}`}
                            variant="primary"
                            size="sm"
                            onPress={() => handlePickSingleFood(food, "replace")}
                            style={st.foodActionBtn}
                          />
                          <Button
                            title="Add alongside"
                            variant="secondary"
                            size="sm"
                            onPress={() => handlePickSingleFood(food, "add-alongside")}
                            style={st.foodActionBtn}
                          />
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}

            {filteredMealOptions.length === 0 && filteredSingleFoods.length === 0 ? (
              <Text variant="small" color="textMuted">
                No meals, recipes, or foods match &ldquo;{searchQuery.trim()}&rdquo;.
              </Text>
            ) : null}
          </ScrollView>
        </View>
      ) : (
        <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
          {showTimeEditor ? (
            <View style={st.timeStepperCard}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="smallStrong">Change meal time</Text>
                <Text variant="caption" color="textMuted" tabular>
                  {formatHour(hour)}
                  {hasHourChange ? ` (was ${formatHour(slotHour)})` : ""}
                </Text>
                <Text variant="caption" color="textSubtle">
                  {`Applies to all days for ${slotLower} this week`}
                </Text>
              </View>
              <View style={st.stepperControls}>
                <Tappable
                  label="Move meal 1 hour earlier"
                  disabled={hour <= MIN_MEAL_HOUR}
                  onPress={() => setHour((prev) => Math.max(MIN_MEAL_HOUR, prev - 1) as Hour)}
                  style={[st.stepperBtn, hour <= MIN_MEAL_HOUR ? st.stepperBtnDisabled : null]}
                >
                  <Icon name="minus" size={18} color="text" />
                </Tappable>
                <Text variant="bodyStrong" tabular style={{ minWidth: 52, textAlign: "center" }}>
                  {formatHour(hour)}
                </Text>
                <Tappable
                  label="Move meal 1 hour later"
                  disabled={hour >= MAX_MEAL_HOUR}
                  onPress={() => setHour((prev) => Math.min(MAX_MEAL_HOUR, prev + 1) as Hour)}
                  style={[st.stepperBtn, hour >= MAX_MEAL_HOUR ? st.stepperBtnDisabled : null]}
                >
                  <Icon name="plus" size={18} color="text" />
                </Tappable>
              </View>
            </View>
          ) : null}

          {/* Section 1 — Apply changes to (Scope) */}
          <View style={st.section}>
            <Text variant="smallStrong" color="textMuted">
              APPLY CHANGES TO
            </Text>
            <View style={st.chipRow}>
              {currentMeal === null ? (
                <>
                  <Tappable
                    label={`All empty ${slotPlural} (${emptyDates.length})`}
                    selected={scope === "matching-days"}
                    onPress={() => handleSelectScope("matching-days")}
                    style={[st.scopeChip, scope === "matching-days" ? st.scopeChipActive : null]}
                  >
                    <Text variant="smallStrong" color={scope === "matching-days" ? "primary" : "textBody"}>
                      All empty {slotPlural} ({emptyDates.length})
                    </Text>
                  </Tappable>
                  <Tappable
                    label={`Only ${dayShort}`}
                    selected={scope === "only-day"}
                    onPress={() => handleSelectScope("only-day")}
                    style={[st.scopeChip, scope === "only-day" ? st.scopeChipActive : null]}
                  >
                    <Text variant="smallStrong" color={scope === "only-day" ? "primary" : "textBody"}>
                      Only {dayShort}
                    </Text>
                  </Tappable>
                  <Tappable
                    label="Choose days"
                    selected={scope === "choose-days"}
                    onPress={() => handleSelectScope("choose-days")}
                    style={[st.scopeChip, scope === "choose-days" ? st.scopeChipActive : null]}
                  >
                    <Text variant="smallStrong" color={scope === "choose-days" ? "primary" : "textBody"}>
                      Choose days
                    </Text>
                  </Tappable>
                </>
              ) : (
                <>
                  <Tappable
                    label={`Only ${dayShort}`}
                    selected={scope === "only-day"}
                    onPress={() => handleSelectScope("only-day")}
                    style={[st.scopeChip, scope === "only-day" ? st.scopeChipActive : null]}
                  >
                    <Text variant="smallStrong" color={scope === "only-day" ? "primary" : "textBody"}>
                      Only {dayShort}
                    </Text>
                  </Tappable>
                  {matchingDates.length > 1 ? (
                    <Tappable
                      label={formatMatchingDatesLabel(matchingDates)}
                      selected={scope === "matching-days"}
                      onPress={() => handleSelectScope("matching-days")}
                      style={[st.scopeChip, scope === "matching-days" ? st.scopeChipActive : null]}
                    >
                      <Text variant="smallStrong" color={scope === "matching-days" ? "primary" : "textBody"}>
                        {formatMatchingDatesLabel(matchingDates)}
                      </Text>
                    </Tappable>
                  ) : null}
                  <Tappable
                    label="Choose days"
                    selected={scope === "choose-days"}
                    onPress={() => handleSelectScope("choose-days")}
                    style={[st.scopeChip, scope === "choose-days" ? st.scopeChipActive : null]}
                  >
                    <Text variant="smallStrong" color={scope === "choose-days" ? "primary" : "textBody"}>
                      Choose days
                    </Text>
                  </Tappable>
                </>
              )}
            </View>

            {scope === "choose-days" ? (
              <View style={{ gap: space.xs }}>
                <View style={st.dayGrid}>
                  {weekDates.map((d, idx) => {
                    const locked = lockedSet.has(d);
                    const active = !locked && chosenDates.includes(d);
                    const letter = WEEKDAY_SINGLE_LETTERS[idx] ?? "";
                    const fullShort = WEEKDAY_SHORT_LABELS[idx as WeekdayIndex];
                    return (
                      <Tappable
                        key={d}
                        label={locked ? `${fullShort}, locked` : `${fullShort}${active ? ", selected" : ""}`}
                        disabled={locked}
                        selected={active}
                        onPress={() => toggleChosenDate(d)}
                        style={[st.dayBtn, locked ? st.dayBtnLocked : active ? st.dayBtnActive : null]}
                      >
                        <Text
                          variant="smallStrong"
                          color={locked ? "textSubtle" : active ? "primary" : "textBody"}
                          tabular
                        >
                          {letter}
                        </Text>
                        {locked ? <Icon name="check" size={12} color="textSubtle" /> : null}
                      </Tappable>
                    );
                  })}
                </View>
                {hasAnyLockedDay ? (
                  <Text variant="caption" color="textSubtle">
                    Changes apply from today onward
                  </Text>
                ) : null}
                {conflictWarnings.length > 0 ? (
                  <View style={st.warningBox}>
                    {conflictWarnings.map((warning) => (
                      <Text key={warning} variant="caption" color="warning">
                        {warning}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>

          {/* Section 2 — Portion − / + */}
          {selectedMeal ? (
            <Card style={{ gap: space.md }}>
              {pendingMeal ? (
                <View style={st.pendingBanner}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="caption" color="primary">
                      {mode === "add-alongside"
                        ? `ADDING ALONGSIDE ${currentMeal?.title ?? slotLabel}`
                        : currentMeal === null
                          ? "SELECTED MEAL"
                          : "PENDING SWAP"}
                    </Text>
                    <Text variant="smallStrong" numberOfLines={1}>
                      {pendingMeal.title}
                    </Text>
                  </View>
                  <Tappable
                    label="Clear pending meal selection"
                    onPress={() => {
                      setPendingMeal(null);
                      setMode("replace");
                      setScaleFactor(initialScaleFactor);
                    }}
                    style={{
                      minHeight: layout.touch,
                      minWidth: layout.touch,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text variant="caption" color="primary">
                      Undo
                    </Text>
                  </Tappable>
                </View>
              ) : null}

              <View style={st.portionRow}>
                <Tappable
                  label="Decrease portion"
                  disabled={scaleFactor <= MIN_SCALE_FACTOR}
                  onPress={() => setScaleFactor((prev) => clampScaleFactor(prev - SCALE_STEP))}
                  style={[st.stepperBtn, scaleFactor <= MIN_SCALE_FACTOR ? st.stepperBtnDisabled : null]}
                >
                  <Icon name="minus" size={20} color="text" />
                </Tappable>
                <View style={st.portionReadout}>
                  <Text variant="metric" tabular>
                    {formatScaleFactor(scaleFactor)}
                  </Text>
                  <Text variant="caption" color="textMuted">
                    Portion size
                  </Text>
                </View>
                <Tappable
                  label="Increase portion"
                  disabled={scaleFactor >= MAX_SCALE_FACTOR}
                  onPress={() => setScaleFactor((prev) => clampScaleFactor(prev + SCALE_STEP))}
                  style={[st.stepperBtn, scaleFactor >= MAX_SCALE_FACTOR ? st.stepperBtnDisabled : null]}
                >
                  <Icon name="plus" size={20} color="text" />
                </Tappable>
              </View>

              <Text variant="smallStrong" color="textBody" align="center" tabular>
                {formatScaleFactor(scaleFactor)} · {formatKcal(selectedKcal)} kcal{deltaLabel} · Day total{" "}
                {formatKcal(nextDayTotalKcal)} kcal
              </Text>

              <View style={[st.macroRow, { justifyContent: "center" }]}>
                <Badge label={`P ${formatGrams(roundMacro(selectedMeal.baseProtein * scaleFactor))}g`} tone="protein" />
                <Badge label={`F ${formatGrams(roundMacro(selectedMeal.baseFat * scaleFactor))}g`} tone="fat" />
                <Badge label={`C ${formatGrams(roundMacro(selectedMeal.baseCarbs * scaleFactor))}g`} tone="carbs" />
              </View>
            </Card>
          ) : null}

          {/* Section 3 — Swap for… / Pick a meal */}
          <View style={st.section}>
            <Text variant="smallStrong" color="textMuted">
              {currentMeal ? "SWAP FOR…" : "PICK A MEAL"}
            </Text>
            <TextField
              value={searchQuery}
              onChangeText={(text) => {
                setSearchQuery(text);
                if (!searchMode) setSearchMode(true);
              }}
              onFocus={() => setSearchMode(true)}
              placeholder="Search meals, recipes, or foods…"
              leadingIcon="search"
              clearable
              returnKeyType="search"
            />
            {currentMeal === null && pendingMeal === null && mealOptions.length > 0 ? (
              <View style={{ gap: space.xs }}>
                <Text variant="caption" color="textMuted">
                  USUAL {slotPlural.toUpperCase()}
                </Text>
                {mealOptions.slice(0, 5).map((opt, idx) => renderMealOptionRow(opt, idx))}
              </View>
            ) : null}
          </View>
        </ScrollView>
      )}
    </Sheet>
  );
}
