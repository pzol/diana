import { useMemo, useState } from "react";
import { Switch, View } from "react-native";
import {
  ACTIVITY_LEVEL_META,
  balanceCustomOffsets,
  buildDayBudgetSchedule,
  calibrateActivityLevel,
  computeDefaultFiberTarget,
  computeGoalPlan,
  DailyTargetsSchema,
  daysBetweenDateKeys,
  formatKcal,
  getWeeklyTargetBreakdown,
  GOAL_PRIORITY_META,
  goalDirectionLabel,
  isValidCalendarDateKey,
  kcalFromMacros,
  MIN_SAFE_SHIFTED_KCAL,
  resolveFiberTarget,
  resolveGoalPlanMacroMode,
  resolveGoalPlanStartDateKey,
  shiftDateKey,
  WEEKLY_CHECK_IN_WEEKDAYS,
  ZERO_WEEKDAY_OFFSETS,
  type ActivityCalibrationResult,
  type ActivityLevel,
  type DailyTargets,
  type DateKey,
  type DayBudgetMode,
  type DayBudgetSchedule,
  type GoalMacroMode,
  type GoalPlan,
  type GoalPriority,
  type MacroPercents,
  type WeekdayIndex,
  type WeekdayOffsetsKcal,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { SettingsSubscreen } from "@/features/settings/SettingsSubscreen";
import { computeWeightTrend } from "@/lib/weightSync";
import { useActivityStore } from "@/store/activityStore";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { useWeeklyCheckInStore, weeklyCheckInStoreActions } from "@/store/weeklyCheckInStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  Tappable,
  Text,
  TextField,
  radius,
  space,
  themedStyles,
  useColors,
} from "@/ui";

const HORIZON_PRESETS = [
  { label: "+4 wks", days: 28 },
  { label: "+8 wks", days: 56 },
  { label: "+12 wks", days: 84 },
  { label: "+16 wks", days: 112 },
  { label: "+6 mo", days: 180 },
] as const;

const ACTIVITY_LEVELS: readonly ActivityLevel[] = ["sedentary", "light", "moderate", "active"];

const MACRO_MODES: readonly { id: GoalMacroMode; label: string }[] = [
  { id: "preset", label: "Presets" },
  { id: "percent", label: "By %" },
  { id: "custom", label: "Custom (g)" },
];

const PRIORITIES: readonly GoalPriority[] = ["high-protein", "balanced", "low-carb", "high-carb"];

const BUDGET_MODES: readonly { id: DayBudgetMode; label: string }[] = [
  { id: "even", label: "Even" },
  { id: "higher-weekends", label: "Higher Weekends" },
  { id: "custom", label: "Custom" },
];

const DEFAULT_PERCENTS: MacroPercents = { protein: 35, fat: 25, carbs: 40 };

function parseDecimal(raw: string): number | null {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseIntStrict(raw: string): number | null {
  const cleaned = raw.trim();
  if (!/^\d+$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isInteger(num) ? num : null;
}

function goalPlanSignature(plan: GoalPlan | undefined): string {
  if (!plan) return "none";
  return JSON.stringify([
    plan.updatedAt,
    plan.currentWeightKg,
    plan.targetWeightKg,
    plan.targetDate,
    plan.priority,
    plan.activityLevel,
    plan.macroMode ?? "preset",
    plan.macroPercents ?? null,
    plan.plannedTargets,
  ]);
}

const useSt = themedStyles((c) => ({
  card: {
    gap: space.md,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  fieldRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  fieldHalf: {
    flex: 1,
  },
  fieldThird: {
    flex: 1,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
  chipActive: {
    backgroundColor: c.primarySoft,
    borderColor: c.primary,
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
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xs,
  },
  activitySegmentBtn: {
    paddingVertical: 6,
    gap: 1,
  },
  segmentHint: {
    fontSize: 10,
    lineHeight: 13,
  },
  segmentBtnActive: {
    backgroundColor: c.surface,
  },
  divider: {
    height: 1,
    backgroundColor: c.border,
  },
  priorityGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  priorityTile: {
    width: "48%",
    flexGrow: 1,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    gap: 2,
  },
  priorityTileActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  previewBox: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    gap: space.sm,
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  warningBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.warningBg,
  },
  errorText: {
    marginTop: -space.xs,
  },
  syncShortcut: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
  },
  weekPreviewBars: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 4,
    paddingTop: space.xs,
  },
  weekBarCol: {
    flex: 1,
    alignItems: "center",
    gap: 4,
    paddingVertical: 4,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: "transparent",
  },
  weekBarColSelected: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  weekBarTrack: {
    width: "80%",
    height: 44,
    borderRadius: radius.xs,
    backgroundColor: c.surfaceMuted,
    justifyContent: "flex-end",
    overflow: "hidden",
  },
  weekBarFill: {
    width: "100%",
    borderRadius: radius.xs,
  },
  customDayControls: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
  },
  customStepGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
}));

function GoalPlanForm({
  existingPlan,
  currentTargets,
  todayKey,
  latestWeightKg,
  latestWeightSource,
  activityCalibration,
  applied,
  onDirty,
  onApply,
}: {
  existingPlan: GoalPlan | undefined;
  currentTargets: DailyTargets;
  todayKey: DateKey;
  latestWeightKg: number | null;
  latestWeightSource: string;
  activityCalibration: ActivityCalibrationResult | null;
  applied: boolean;
  onDirty: () => void;
  onApply: (plan: GoalPlan) => void;
}) {
  const st = useSt();
  const c = useColors();

  const initialCurrentKg = existingPlan?.currentWeightKg ?? latestWeightKg ?? 80;
  const initialTargetKg = existingPlan?.targetWeightKg ?? Math.max(40, Math.round((initialCurrentKg - 5) * 10) / 10);
  const initialDate = existingPlan?.targetDate ?? shiftDateKey(todayKey, 84);
  const initialPercents = existingPlan?.macroPercents ?? DEFAULT_PERCENTS;
  const initialSchedule = existingPlan?.plannedTargets.dayBudgetSchedule ?? currentTargets.dayBudgetSchedule;

  const [currentWeightInput, setCurrentWeightInput] = useState(() => initialCurrentKg.toFixed(1));
  const [targetWeightInput, setTargetWeightInput] = useState(() => initialTargetKg.toFixed(1));
  const [targetDateInput, setTargetDateInput] = useState(() => initialDate);
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>(() => existingPlan?.activityLevel ?? "moderate");
  const [macroMode, setMacroMode] = useState<GoalMacroMode>(() =>
    existingPlan ? resolveGoalPlanMacroMode(existingPlan, currentTargets) : "preset",
  );
  const [priority, setPriority] = useState<GoalPriority>(() => existingPlan?.priority ?? "high-protein");
  const [budgetMode, setBudgetMode] = useState<DayBudgetMode>(() => initialSchedule?.mode ?? "even");
  const [customOffsets, setCustomOffsets] = useState<WeekdayOffsetsKcal>(() =>
    initialSchedule?.dayOffsetsKcal
      ? ([...initialSchedule.dayOffsetsKcal] as WeekdayOffsetsKcal)
      : ([...ZERO_WEEKDAY_OFFSETS] as WeekdayOffsetsKcal),
  );
  const [selectedWeekday, setSelectedWeekday] = useState<WeekdayIndex>(5);

  const [proteinPctInput, setProteinPctInput] = useState(() => String(initialPercents.protein));
  const [fatPctInput, setFatPctInput] = useState(() => String(initialPercents.fat));
  const [carbsPctInput, setCarbsPctInput] = useState(() => String(initialPercents.carbs));

  const [customKcalInput, setCustomKcalInput] = useState(() => String(currentTargets.kcal));
  const [customProteinInput, setCustomProteinInput] = useState(() => String(currentTargets.protein));
  const [customFatInput, setCustomFatInput] = useState(() => String(currentTargets.fat));
  const [customCarbsInput, setCustomCarbsInput] = useState(() => String(currentTargets.carbs));

  const initialFiber = existingPlan?.plannedTargets.fiber ?? currentTargets.fiber;
  const [fiberInput, setFiberInput] = useState(() => (initialFiber !== undefined ? String(initialFiber) : ""));

  const currentWeightKg = parseDecimal(currentWeightInput);
  const targetWeightKg = parseDecimal(targetWeightInput);
  const weightsValid =
    currentWeightKg !== null &&
    currentWeightKg >= 30 &&
    currentWeightKg <= 300 &&
    targetWeightKg !== null &&
    targetWeightKg >= 30 &&
    targetWeightKg <= 300;

  const trimmedDate = targetDateInput.trim();
  const dateValid = isValidCalendarDateKey(trimmedDate);

  const parsedP = parseIntStrict(proteinPctInput);
  const parsedF = parseIntStrict(fatPctInput);
  const parsedC = parseIntStrict(carbsPctInput);
  const pctSum = (parsedP ?? 0) + (parsedF ?? 0) + (parsedC ?? 0);
  const pctValid =
    parsedP !== null &&
    parsedF !== null &&
    parsedC !== null &&
    parsedP >= 0 &&
    parsedP <= 100 &&
    parsedF >= 0 &&
    parsedF <= 100 &&
    parsedC >= 0 &&
    parsedC <= 100 &&
    pctSum === 100;

  const parsedCustomKcal = parseIntStrict(customKcalInput);
  const parsedCustomP = parseIntStrict(customProteinInput);
  const parsedCustomF = parseIntStrict(customFatInput);
  const parsedCustomC = parseIntStrict(customCarbsInput);
  const customMacroKcal = kcalFromMacros(parsedCustomP ?? 0, parsedCustomF ?? 0, parsedCustomC ?? 0);
  const parsedCustomTargets =
    parsedCustomKcal !== null && parsedCustomP !== null && parsedCustomF !== null && parsedCustomC !== null
      ? DailyTargetsSchema.safeParse({
          kcal: parsedCustomKcal,
          protein: parsedCustomP,
          fat: parsedCustomF,
          carbs: parsedCustomC,
        })
      : null;
  const customTargets = parsedCustomTargets?.success ? parsedCustomTargets.data : null;
  const customValid = customTargets !== null;

  const trimmedFiber = fiberInput.trim();
  const parsedFiber = trimmedFiber === "" ? null : parseIntStrict(trimmedFiber);
  const fiberValid = trimmedFiber === "" || (parsedFiber !== null && parsedFiber >= 0 && parsedFiber <= 200);
  const customFiberOverride = trimmedFiber !== "" && fiberValid && parsedFiber !== null ? parsedFiber : undefined;

  let previewPlan: GoalPlan | null = null;
  if (weightsValid && dateValid && fiberValid && currentWeightKg !== null && targetWeightKg !== null) {
    const resolvedStartDate: DateKey =
      existingPlan && Math.abs(currentWeightKg - existingPlan.currentWeightKg) < 0.05
        ? resolveGoalPlanStartDateKey(existingPlan, todayKey)
        : todayKey;

    if (macroMode === "percent") {
      if (pctValid && parsedP !== null && parsedF !== null && parsedC !== null) {
        previewPlan = computeGoalPlan({
          currentWeightKg,
          targetWeightKg,
          startDate: resolvedStartDate,
          targetDate: trimmedDate,
          todayKey,
          priority,
          activityLevel,
          macroMode: "percent",
          macroPercents: { protein: parsedP, fat: parsedF, carbs: parsedC },
          ...(customFiberOverride !== undefined ? { customFiber: customFiberOverride } : {}),
        });
      }
    } else if (macroMode === "custom") {
      if (customTargets) {
        previewPlan = computeGoalPlan({
          currentWeightKg,
          targetWeightKg,
          startDate: resolvedStartDate,
          targetDate: trimmedDate,
          todayKey,
          priority,
          activityLevel,
          macroMode: "custom",
          customTargets,
          ...(customFiberOverride !== undefined ? { customFiber: customFiberOverride } : {}),
        });
      }
    } else {
      previewPlan = computeGoalPlan({
        currentWeightKg,
        targetWeightKg,
        startDate: resolvedStartDate,
        targetDate: trimmedDate,
        todayKey,
        priority,
        activityLevel,
        macroMode: "preset",
        ...(customFiberOverride !== undefined ? { customFiber: customFiberOverride } : {}),
      });
    }
  }

  const autoDefaultFiber = computeDefaultFiberTarget(
    previewPlan?.plannedTargets.kcal ??
      (macroMode === "custom" ? (parsedCustomKcal ?? currentTargets.kcal) : currentTargets.kcal),
  );

  const baseTargetsForDistribution = previewPlan?.plannedTargets ?? currentTargets;
  const activeSchedule: DayBudgetSchedule = buildDayBudgetSchedule(
    budgetMode,
    baseTargetsForDistribution,
    budgetMode === "custom" ? customOffsets : undefined,
  );
  if (previewPlan) {
    previewPlan = {
      ...previewPlan,
      plannedTargets: {
        ...previewPlan.plannedTargets,
        dayBudgetSchedule: activeSchedule,
      },
    };
  }
  const weeklyBreakdown = getWeeklyTargetBreakdown(baseTargetsForDistribution, activeSchedule);
  const lowestShiftedDay = weeklyBreakdown.days.reduce(
    (min, d) => (d.targets.kcal < min.targets.kcal ? d : min),
    weeklyBreakdown.days[0]!,
  );
  const lowShiftedDayWarning =
    lowestShiftedDay.targets.kcal < MIN_SAFE_SHIFTED_KCAL
      ? `${lowestShiftedDay.shortLabel} drops to ${formatKcal(lowestShiftedDay.targets.kcal)} kcal (below ${formatKcal(MIN_SAFE_SHIFTED_KCAL)} kcal/day).`
      : null;
  const maxWeekBarKcal = Math.max(1, ...weeklyBreakdown.days.map((d) => d.targets.kcal));
  const selectedDayPreview = weeklyBreakdown.days[selectedWeekday]!;

  const adjustSelectedDayOffset = (deltaKcal: number) => {
    const nextRaw = [...weeklyBreakdown.days.map((d) => d.offsetKcal)];
    nextRaw[selectedWeekday] = (nextRaw[selectedWeekday] ?? 0) + deltaKcal;
    const balanced = balanceCustomOffsets(baseTargetsForDistribution.kcal, nextRaw, selectedWeekday);
    setBudgetMode("custom");
    setCustomOffsets(balanced);
    onDirty();
  };

  let previewMacroPercents: MacroPercents | null = null;
  if (previewPlan) {
    const { protein, fat, carbs } = previewPlan.plannedTargets;
    const totalKcal = Math.max(1, kcalFromMacros(protein, fat, carbs));
    previewMacroPercents = {
      protein: Math.round(((protein * 4) / totalKcal) * 100),
      fat: Math.round(((fat * 9) / totalKcal) * 100),
      carbs: Math.round(((carbs * 4) / totalKcal) * 100),
    };
  }

  const previewDaysLeft = previewPlan ? daysBetweenDateKeys(todayKey, previewPlan.targetDate) : 0;

  return (
    <Card style={st.card}>
      <View style={st.fieldRow}>
        <TextField
          label="Current Weight"
          value={currentWeightInput}
          onChangeText={(text) => {
            setCurrentWeightInput(text);
            onDirty();
          }}
          keyboardType="decimal-pad"
          suffix="kg"
          placeholder="80.0"
          style={st.fieldHalf}
        />
        <TextField
          label="Target Weight"
          value={targetWeightInput}
          onChangeText={(text) => {
            setTargetWeightInput(text);
            onDirty();
          }}
          keyboardType="decimal-pad"
          suffix="kg"
          placeholder="75.0"
          style={st.fieldHalf}
        />
      </View>

      {!weightsValid ? (
        <Text variant="caption" color="danger" style={st.errorText}>
          Enter current and target weight between 30 and 300 kg.
        </Text>
      ) : null}

      {latestWeightKg !== null ? (
        <View style={st.chipRow}>
          <Tappable
            label={`Use latest weight ${latestWeightKg.toFixed(1)} kg from ${latestWeightSource}`}
            onPress={() => {
              setCurrentWeightInput(latestWeightKg.toFixed(1));
              onDirty();
            }}
            style={st.chip}
          >
            <Icon name="scale" size={14} color="primary" />
            <Text variant="caption" color="primary">
              Use {latestWeightKg.toFixed(1)} kg ({latestWeightSource})
            </Text>
          </Tappable>
        </View>
      ) : null}

      <TextField
        label="Target Date (YYYY-MM-DD)"
        value={targetDateInput}
        onChangeText={(text) => {
          setTargetDateInput(text);
          onDirty();
        }}
        placeholder={shiftDateKey(todayKey, 84)}
      />

      {!dateValid ? (
        <Text variant="caption" color="danger" style={st.errorText}>
          Enter a valid calendar date in YYYY-MM-DD format.
        </Text>
      ) : null}

      <View style={st.chipRow}>
        {HORIZON_PRESETS.map((preset) => {
          const presetDate = shiftDateKey(todayKey, preset.days);
          const active = trimmedDate === presetDate;
          return (
            <Tappable
              key={preset.label}
              label={`Set target date to ${preset.label}`}
              selected={active}
              onPress={() => {
                setTargetDateInput(presetDate);
                onDirty();
              }}
              style={[st.chip, active ? st.chipActive : null]}
            >
              <Text variant="caption" color={active ? "primary" : "textMuted"}>
                {preset.label}
              </Text>
            </Tappable>
          );
        })}
      </View>

      <View style={{ gap: space.xs }}>
        <View style={st.rowBetween}>
          <Text variant="smallStrong" color="textMuted">
            Activity Level
          </Text>
          <Text variant="caption" color="textMuted" tabular>
            {ACTIVITY_LEVEL_META[activityLevel].stepsHint}
          </Text>
        </View>
        <View style={st.segmented}>
          {ACTIVITY_LEVELS.map((level) => {
            const meta = ACTIVITY_LEVEL_META[level];
            const active = activityLevel === level;
            return (
              <Tappable
                key={level}
                label={`Activity level ${meta.label}, ${meta.stepsHint}`}
                selected={active}
                onPress={() => {
                  setActivityLevel(level);
                  onDirty();
                }}
                style={[st.segmentBtn, st.activitySegmentBtn, active ? st.segmentBtnActive : null]}
              >
                <Text variant="caption" color={active ? "primary" : "textMuted"} numberOfLines={1}>
                  {meta.label}
                </Text>
                <Text
                  variant="caption"
                  color={active ? "primary" : "textSubtle"}
                  tabular
                  numberOfLines={1}
                  style={st.segmentHint}
                >
                  {meta.stepsShort}
                </Text>
              </Tappable>
            );
          })}
        </View>
        {activityCalibration
          ? (() => {
              const metricParts: string[] = [];
              if (activityCalibration.steps) {
                metricParts.push(`${formatKcal(activityCalibration.steps.average)} steps`);
              }
              if (activityCalibration.activeKcal) {
                metricParts.push(`${formatKcal(activityCalibration.activeKcal.average)} kcal/d`);
              }
              const metricText = metricParts.join(" · ");
              const sourceLabel = activityCalibration.source === "apple-health" ? "Apple Health" : "Health Connect";
              const suggestedLabel = ACTIVITY_LEVEL_META[activityCalibration.suggestedLevel].label;
              const matches = activityLevel === activityCalibration.suggestedLevel;
              const chipLabel = matches
                ? `Matches ${suggestedLabel} · ${metricText} (${sourceLabel})`
                : `Use ${suggestedLabel} · ${metricText} (${sourceLabel})`;
              return (
                <View style={st.chipRow}>
                  <Tappable
                    label={chipLabel}
                    selected={matches}
                    onPress={() => {
                      if (!matches) {
                        setActivityLevel(activityCalibration.suggestedLevel);
                        onDirty();
                      }
                    }}
                    style={[st.chip, matches ? st.chipActive : null]}
                  >
                    <Icon name={matches ? "check" : "bolt"} size={14} color="primary" />
                    <Text variant="caption" color="primary" tabular>
                      {chipLabel}
                    </Text>
                  </Tappable>
                </View>
              );
            })()
          : null}
      </View>

      <View style={st.divider} />

      <View style={{ gap: space.sm }}>
        <Heading level={3}>Macro Targets</Heading>
        <View style={st.segmented}>
          {MACRO_MODES.map((mode) => {
            const active = macroMode === mode.id;
            return (
              <Tappable
                key={mode.id}
                label={`Macro target mode ${mode.label}`}
                selected={active}
                onPress={() => {
                  setMacroMode(mode.id);
                  onDirty();
                }}
                style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
              >
                <Text variant="smallStrong" color={active ? "primary" : "textMuted"}>
                  {mode.label}
                </Text>
              </Tappable>
            );
          })}
        </View>

        {macroMode === "preset" ? (
          <View style={st.priorityGrid}>
            {PRIORITIES.map((item) => {
              const meta = GOAL_PRIORITY_META[item];
              const active = priority === item;
              return (
                <Tappable
                  key={item}
                  label={`Select ${meta.label} macro preset`}
                  selected={active}
                  onPress={() => {
                    setPriority(item);
                    onDirty();
                  }}
                  style={[st.priorityTile, active ? st.priorityTileActive : null]}
                >
                  <Text variant="smallStrong" color={active ? "primary" : "text"}>
                    {meta.label}
                  </Text>
                  <Text variant="caption" color="textMuted">
                    {meta.description}
                  </Text>
                </Tappable>
              );
            })}
          </View>
        ) : null}

        {macroMode === "percent" ? (
          <View style={{ gap: space.sm }}>
            <View style={st.fieldRow}>
              <TextField
                label="Protein %"
                value={proteinPctInput}
                onChangeText={(text) => {
                  setProteinPctInput(text);
                  onDirty();
                }}
                keyboardType="number-pad"
                suffix="%"
                style={st.fieldThird}
              />
              <TextField
                label="Fat %"
                value={fatPctInput}
                onChangeText={(text) => {
                  setFatPctInput(text);
                  onDirty();
                }}
                keyboardType="number-pad"
                suffix="%"
                style={st.fieldThird}
              />
              <TextField
                label="Carbs %"
                value={carbsPctInput}
                onChangeText={(text) => {
                  setCarbsPctInput(text);
                  onDirty();
                }}
                keyboardType="number-pad"
                suffix="%"
                style={st.fieldThird}
              />
            </View>
            <View style={st.rowBetween}>
              <Badge label={`Total: ${pctSum}%`} tone={pctValid ? "success" : "danger"} />
              {!pctValid ? (
                <Text variant="caption" color="danger">
                  Percentages must be whole numbers totaling 100%.
                </Text>
              ) : null}
            </View>
          </View>
        ) : null}

        {macroMode === "custom" ? (
          <View style={{ gap: space.sm }}>
            <TextField
              label="Daily Calories"
              value={customKcalInput}
              onChangeText={(text) => {
                setCustomKcalInput(text);
                onDirty();
              }}
              keyboardType="number-pad"
              suffix="kcal"
            />
            <View style={st.fieldRow}>
              <TextField
                label="Protein"
                value={customProteinInput}
                onChangeText={(text) => {
                  setCustomProteinInput(text);
                  onDirty();
                }}
                keyboardType="number-pad"
                suffix="g"
                style={st.fieldThird}
              />
              <TextField
                label="Fat"
                value={customFatInput}
                onChangeText={(text) => {
                  setCustomFatInput(text);
                  onDirty();
                }}
                keyboardType="number-pad"
                suffix="g"
                style={st.fieldThird}
              />
              <TextField
                label="Carbs"
                value={customCarbsInput}
                onChangeText={(text) => {
                  setCustomCarbsInput(text);
                  onDirty();
                }}
                keyboardType="number-pad"
                suffix="g"
                style={st.fieldThird}
              />
            </View>
            <Tappable
              label={`Sync daily calories to ${formatKcal(customMacroKcal)} kcal from macros`}
              onPress={() => {
                setCustomKcalInput(String(customMacroKcal));
                onDirty();
              }}
              style={st.syncShortcut}
            >
              <Icon name="refresh" size={14} color="primary" />
              <Text variant="caption" color="primary" tabular>
                Macros = {formatKcal(customMacroKcal)} kcal (sync)
              </Text>
            </Tappable>
            {!customValid ? (
              <Text variant="caption" color="danger">
                Enter calories (500–10 000) and valid gram targets.
              </Text>
            ) : null}
          </View>
        ) : null}

        <View style={{ gap: space.xs }}>
          <TextField
            label="Fiber Target"
            value={fiberInput}
            onChangeText={(text) => {
              setFiberInput(text);
              onDirty();
            }}
            keyboardType="number-pad"
            suffix="g"
            placeholder={`${autoDefaultFiber} (auto)`}
          />
          <View style={st.rowBetween}>
            <Text variant="caption" color="textMuted" tabular>
              Default: {autoDefaultFiber}g (14g / 1,000 kcal)
            </Text>
            {trimmedFiber !== "" ? (
              <Tappable
                label={`Reset fiber target to auto default ${autoDefaultFiber} grams`}
                onPress={() => {
                  setFiberInput("");
                  onDirty();
                }}
                style={st.chip}
              >
                <Text variant="caption" color="primary">
                  Use auto ({autoDefaultFiber}g)
                </Text>
              </Tappable>
            ) : null}
          </View>
          {!fiberValid ? (
            <Text variant="caption" color="danger">
              Enter a whole number between 0 and 200 g, or leave blank for auto default.
            </Text>
          ) : null}
        </View>
      </View>

      <View style={st.divider} />

      <View style={{ gap: space.sm }}>
        <View style={st.rowBetween}>
          <Heading level={3}>Weekly Distribution</Heading>
          <Badge label={`${formatKcal(weeklyBreakdown.weeklyKcalTotal)} kcal / wk`} tone="primary" />
        </View>

        <View style={st.segmented}>
          {BUDGET_MODES.map((m) => {
            const active = budgetMode === m.id;
            return (
              <Tappable
                key={m.id}
                label={`Weekly calorie distribution ${m.label}`}
                selected={active}
                onPress={() => {
                  setBudgetMode(m.id);
                  if (m.id === "custom" && customOffsets.every((v) => v === 0)) {
                    const seed = buildDayBudgetSchedule("higher-weekends", baseTargetsForDistribution);
                    if (seed.dayOffsetsKcal) setCustomOffsets(seed.dayOffsetsKcal);
                  }
                  onDirty();
                }}
                style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
              >
                <Text variant="caption" color={active ? "primary" : "textMuted"} numberOfLines={1}>
                  {m.label}
                </Text>
              </Tappable>
            );
          })}
        </View>

        <View style={st.weekPreviewBars}>
          {weeklyBreakdown.days.map((day) => {
            const heightPct = Math.max(24, Math.round((day.targets.kcal / maxWeekBarKcal) * 100));
            const isSelected = budgetMode === "custom" && day.weekdayIndex === selectedWeekday;
            const barColor = day.offsetKcal > 0 ? c.primary : day.offsetKcal < 0 ? c.carbs : c.borderStrong;
            return (
              <Tappable
                key={day.shortLabel}
                label={`${day.shortLabel}: ${formatKcal(day.targets.kcal)} kcal`}
                selected={isSelected}
                disabled={budgetMode !== "custom"}
                onPress={() => setSelectedWeekday(day.weekdayIndex)}
                style={[st.weekBarCol, isSelected ? st.weekBarColSelected : null]}
              >
                <View style={st.weekBarTrack}>
                  <View style={[st.weekBarFill, { height: `${heightPct}%`, backgroundColor: barColor }]} />
                </View>
                <Text variant="caption" color={isSelected ? "primary" : "textMuted"}>
                  {day.tinyLabel}
                </Text>
                <Text variant="caption" color={day.offsetKcal !== 0 ? "text" : "textSubtle"} numberOfLines={1} tabular>
                  {formatKcal(day.targets.kcal)}
                </Text>
              </Tappable>
            );
          })}
        </View>

        {budgetMode === "custom" ? (
          <View style={st.customDayControls}>
            <View>
              <Text variant="smallStrong" tabular>
                {selectedDayPreview.shortLabel}: {formatKcal(selectedDayPreview.targets.kcal)} kcal
              </Text>
              <Text variant="caption" color="textMuted" tabular>
                P {selectedDayPreview.targets.protein}g · F {selectedDayPreview.targets.fat}g · C{" "}
                {selectedDayPreview.targets.carbs}g
              </Text>
            </View>
            <View style={st.customStepGroup}>
              <Button title="−100" variant="outline" size="sm" onPress={() => adjustSelectedDayOffset(-100)} />
              <Button title="+100" variant="outline" size="sm" onPress={() => adjustSelectedDayOffset(100)} />
            </View>
          </View>
        ) : (
          <Text variant="caption" color="textMuted" tabular>
            {budgetMode === "higher-weekends"
              ? `Mon–Thu −9% · Fri–Sun +12% · Protein anchored at ${baseTargetsForDistribution.protein}g/day`
              : `Same target every day · Weekly budget locked at ${formatKcal(weeklyBreakdown.weeklyKcalTotal)} kcal`}
          </Text>
        )}
        {lowShiftedDayWarning ? (
          <View style={st.warningBox}>
            <Text variant="caption" color="warning">
              {lowShiftedDayWarning}
            </Text>
          </View>
        ) : null}
      </View>

      {previewPlan && previewMacroPercents ? (
        <View style={st.previewBox}>
          <View style={st.rowBetween}>
            <Text variant="caption" color="textMuted">
              PLANNED DAILY GOAL
            </Text>
            <Badge
              label={goalDirectionLabel(previewPlan)}
              tone={
                previewPlan.dailyDeltaKcal < -50 ? "primary" : previewPlan.dailyDeltaKcal > 50 ? "success" : "neutral"
              }
            />
          </View>

          <Text variant="metric" color="primary" tabular>
            {formatKcal(previewPlan.plannedTargets.kcal)} kcal / day
          </Text>

          <Text variant="small" color="textMuted" tabular>
            {previewPlan.dailyDeltaKcal >= 0 ? "+" : ""}
            {formatKcal(previewPlan.dailyDeltaKcal)} vs ~{formatKcal(previewPlan.estimatedMaintenanceKcal)} maint. ·{" "}
            {previewPlan.weeklyRateKg >= 0 ? "+" : ""}
            {previewPlan.weeklyRateKg.toFixed(2)} kg/wk ·{" "}
            {previewDaysLeft > 0 ? `${previewDaysLeft}d left` : "Target date passed"}
          </Text>

          <View style={st.badgeRow}>
            <Badge
              label={`Protein ${previewPlan.plannedTargets.protein}g (${previewMacroPercents.protein}%)`}
              tone="protein"
            />
            <Badge label={`Fat ${previewPlan.plannedTargets.fat}g (${previewMacroPercents.fat}%)`} tone="fat" />
            <Badge label={`Carbs ${previewPlan.plannedTargets.carbs}g (${previewMacroPercents.carbs}%)`} tone="carbs" />
            <Badge label={`Fiber ${resolveFiberTarget(previewPlan.plannedTargets)}g`} tone="fiber" />
          </View>

          {previewPlan.safetyNote ? (
            <View style={st.warningBox}>
              <Text variant="caption" color="warning">
                {previewPlan.safetyNote}
              </Text>
            </View>
          ) : null}

          <Button
            title={applied ? "Applied Daily Goal" : "Apply Goal & Macro Targets"}
            icon="check"
            variant="primary"
            fullWidth
            onPress={() => onApply(previewPlan)}
          />
        </View>
      ) : (
        <Button
          title="Apply Goal & Macro Targets"
          icon="check"
          variant="primary"
          fullWidth
          disabled
          onPress={() => {}}
        />
      )}
    </Card>
  );
}

export function GoalPlanScreen() {
  const st = useSt();
  const c = useColors();
  const { state, todayDate: todayKey } = useFoodLog();
  const activity = useActivityStore();
  const weeklyCheckIn = useWeeklyCheckInStore();
  const existingPlan = state.goalPlan;
  const planSig = goalPlanSignature(existingPlan);
  const [appliedSig, setAppliedSig] = useState<string | null>(null);

  const weightTrend = useMemo(() => computeWeightTrend(state.weightEntries), [state.weightEntries]);
  const latestWeightKg = weightTrend.latestScaleKg;
  const latestWeightSource = weightTrend.latestEntry?.source === "health-connect" ? "Health Connect" : "Latest log";
  const activityCalibration = useMemo(
    () => calibrateActivityLevel(activity.entries, todayKey),
    [activity.entries, todayKey],
  );

  const applied = appliedSig !== null && appliedSig === planSig;

  const handleApply = (plan: GoalPlan) => {
    foodLogActions.applyGoalPlan(plan);
    const direction = plan.dailyDeltaKcal < -50 ? "lose" : plan.dailyDeltaKcal > 50 ? "gain" : "maintain";
    track("goal_plan_save", { direction });
    track("targets_update", {});
    setAppliedSig(goalPlanSignature(plan));
  };

  return (
    <SettingsSubscreen
      title="Goal Plan & Macros"
      fallbackHref="/"
      right={applied ? <Badge label="Applied" tone="success" /> : undefined}
    >
      <GoalPlanForm
        key={planSig}
        existingPlan={existingPlan}
        currentTargets={state.targets}
        todayKey={todayKey}
        latestWeightKg={latestWeightKg}
        latestWeightSource={latestWeightSource}
        activityCalibration={activityCalibration}
        applied={applied}
        onDirty={() => {
          if (appliedSig !== null) setAppliedSig(null);
        }}
        onApply={handleApply}
      />

      <Card style={st.card}>
        <View style={st.rowBetween}>
          <View style={{ flex: 1, gap: 2 }}>
            <Heading level={3}>Weekly Check-In</Heading>
            <Text variant="small" color="textMuted">
              Review Dynamic TDEE shifts once a week and update your daily calorie & macro targets.
            </Text>
          </View>
          <Switch
            accessibilityLabel="Enable Weekly Check-In"
            value={weeklyCheckIn.preferences.enabled}
            disabled={!weeklyCheckIn.hydrated}
            onValueChange={(enabled) => {
              void weeklyCheckInStoreActions.updatePreferences({ enabled });
            }}
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>

        {weeklyCheckIn.preferences.enabled ? (
          <View style={{ gap: space.xs }}>
            <Text variant="smallStrong" color="textMuted">
              Check-In Day
            </Text>
            <View style={st.segmented}>
              {WEEKLY_CHECK_IN_WEEKDAYS.map((day) => {
                const active = weeklyCheckIn.preferences.weekday === day.value;
                return (
                  <Tappable
                    key={day.value}
                    label={`Check-in day ${day.label}`}
                    selected={active}
                    disabled={!weeklyCheckIn.hydrated}
                    onPress={() => {
                      void weeklyCheckInStoreActions.updatePreferences({ weekday: day.value });
                    }}
                    style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
                  >
                    <Text variant="caption" color={active ? "primary" : "textMuted"} numberOfLines={1}>
                      {day.shortLabel}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
          </View>
        ) : null}
      </Card>
    </SettingsSubscreen>
  );
}
