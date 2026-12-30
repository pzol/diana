import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  formatGrams,
  formatHour,
  formatKcal,
  setSlotMealDays,
  WEEKDAY_SHORT_LABELS,
  WEEKDAY_TINY_LABELS,
  type DateKey,
  type FoodItem,
  type NutriScoreSystem,
  type RecentFood,
  type Recipe,
  type WeekdayIndex,
  type WeekPlan,
  type WeekPlanMealSnapshot,
  type WeekPlanRepeatRule,
  type WeekPlanSlot,
} from "@diana/contracts";
import { NutriScoreBadge } from "@/features/shared/NutriScoreBadge";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import { Badge, Button, Card, Icon, IconButton, Sheet, Tappable, Text, themedStyles, radius, space } from "@/ui";
import { MealPickerList } from "./MealPickerList";
import {
  applyRepeatSlotUpdatePreservingExceptions,
  clearSlotExceptions,
  computeMealSnapshotNutriScore,
  findNextFreeSnackHour,
  formatExceptionDaysLabel,
  formatMealItemsPreview,
  formatWeekdayRangeLabel,
} from "./weekPlanUiHelpers";

export type RepeatMealsSheetProps = {
  visible: boolean;
  onClose: () => void;
  onBack?: () => void;
  plan: WeekPlan;
  isDraft: boolean;
  nutriScoreSystem: NutriScoreSystem;
  frequentBundles: readonly FrequentMealBundle[];
  recipes: readonly Recipe[];
  recents?: readonly RecentFood[];
  customFoods?: readonly FoodItem[];
  onSavePlan: (nextPlan: WeekPlan) => void;
};

type ActivePicker = {
  slotId: string;
  /** Existing rule ID to replace, or `"__new__"` to add a new rule to the slot. */
  ruleId: string;
};

const ALL_DAYS: readonly WeekdayIndex[] = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS: readonly WeekdayIndex[] = [0, 1, 2, 3, 4];
const WEEKEND: readonly WeekdayIndex[] = [5, 6];

const DAY_PRESETS: readonly { label: string; days: readonly WeekdayIndex[] }[] = [
  { label: "Every day", days: ALL_DAYS },
  { label: "Mon–Fri", days: WEEKDAYS },
  { label: "Sat–Sun", days: WEEKEND },
];

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xxxl,
  },
  slotCard: {
    gap: space.sm,
  },
  slotHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  ruleBlock: {
    gap: space.sm,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  ruleHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  ruleInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  ruleActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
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
  daysRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 4,
  },
  dayPill: {
    flex: 1,
    minHeight: 38,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  dayPillActive: {
    borderColor: c.primary,
    backgroundColor: c.primary,
  },
  presetsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
  },
  presetChip: {
    paddingHorizontal: space.sm,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  presetChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  exceptionBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  pickerBox: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.primaryTint,
    backgroundColor: c.page,
  },
  pickerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
}));

function sameDaySet(a: readonly WeekdayIndex[], b: readonly WeekdayIndex[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((d) => setA.has(d));
}

export function RepeatMealsSheet(props: RepeatMealsSheetProps) {
  if (!props.visible) return null;
  return <RepeatMealsSheetContent key={`${props.plan.weekKey}:${props.plan.updatedAt}`} {...props} />;
}

function RepeatMealsSheetContent({
  onClose,
  onBack,
  plan,
  isDraft,
  nutriScoreSystem,
  frequentBundles,
  recipes,
  recents = [],
  customFoods = [],
  onSavePlan,
}: RepeatMealsSheetProps) {
  const st = useSt();

  const [workingPlan, setWorkingPlan] = useState<WeekPlan>(() => plan);
  const [activePicker, setActivePicker] = useState<ActivePicker | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const [keptExceptionsBySlot, setKeptExceptionsBySlot] = useState<Record<string, DateKey[]>>({});

  const nextSnackHour = useMemo(() => findNextFreeSnackHour(workingPlan.slots), [workingPlan.slots]);

  const updateSlot = (slotId: string, updater: (slot: WeekPlanSlot) => WeekPlanSlot) => {
    const { nextPlan, keptExceptionDates } = applyRepeatSlotUpdatePreservingExceptions(workingPlan, slotId, updater);
    setWorkingPlan(nextPlan);
    if (!isDraft && keptExceptionDates.length > 0) {
      setKeptExceptionsBySlot((prev) => ({ ...prev, [slotId]: keptExceptionDates }));
    }
  };

  const handleToggleDay = (slotId: string, rule: WeekPlanRepeatRule, day: WeekdayIndex) => {
    const hasDay = rule.days.includes(day);
    const nextDays = hasDay ? rule.days.filter((d) => d !== day) : [...rule.days, day];
    updateSlot(slotId, (slot) => setSlotMealDays(slot, rule.id, nextDays));
  };

  const handleApplyPreset = (slotId: string, ruleId: string, days: readonly WeekdayIndex[]) => {
    updateSlot(slotId, (slot) => setSlotMealDays(slot, ruleId, days));
  };

  const handlePickMeal = (slotId: string, ruleId: string, meal: WeekPlanMealSnapshot) => {
    updateSlot(slotId, (slot) => {
      if (ruleId !== "__new__") {
        return {
          ...slot,
          rules: slot.rules.map((r) => (r.id === ruleId ? { ...r, meal } : r)),
        };
      }

      if (slot.rules.length >= 7) return slot;

      const newRuleId = `rule:${slot.id}:${meal.id}:${Date.now()}`;
      if (slot.rules.length === 0) {
        return {
          ...slot,
          rules: [{ id: newRuleId, meal, days: [...ALL_DAYS] }],
        };
      }

      // Additional meal in the slot: assign unassigned days, or Sat–Sun for a 2nd meal, or empty for user to pick.
      const usedDays = new Set<WeekdayIndex>(slot.rules.flatMap((r) => r.days));
      const freeDays = ALL_DAYS.filter((d) => !usedDays.has(d));
      const initialDays: readonly WeekdayIndex[] =
        freeDays.length > 0 ? freeDays : slot.rules.length === 1 ? WEEKEND : [];
      const withNewRule: WeekPlanSlot = {
        ...slot,
        rules: [...slot.rules, { id: newRuleId, meal, days: [] }],
      };
      return setSlotMealDays(withNewRule, newRuleId, initialDays);
    });

    setActivePicker(null);
    setPickerQuery("");
  };

  const handleRemoveRule = (slotId: string, ruleId: string) => {
    updateSlot(slotId, (slot) => ({
      ...slot,
      rules: slot.rules.filter((r) => r.id !== ruleId),
    }));
  };

  const handleAddSnackSlot = () => {
    if (nextSnackHour === null) return;
    const snackCount = workingPlan.slots.filter((s) => s.id.startsWith("snack")).length;
    const id = `snack-${snackCount + 1}-${nextSnackHour}`;
    const label = snackCount === 0 ? "Snack" : `Snack ${snackCount + 1}`;
    const newSlot: WeekPlanSlot = {
      id,
      label,
      hour: nextSnackHour,
      rules: [],
      overrides: {},
    };
    setWorkingPlan((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      slots: [...prev.slots, newSlot].sort((a, b) => a.hour - b.hour),
    }));
    setActivePicker({ slotId: id, ruleId: "__new__" });
    setPickerQuery("");
  };

  const handleRemoveSnackSlot = (slotId: string) => {
    setWorkingPlan((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      slots: prev.slots.filter((s) => s.id !== slotId),
    }));
    if (activePicker?.slotId === slotId) {
      setActivePicker(null);
    }
  };

  const handleApplyToExceptionsToo = (slotId: string) => {
    setWorkingPlan((prev) => clearSlotExceptions(prev, slotId));
    setKeptExceptionsBySlot((prev) => {
      const next = { ...prev };
      delete next[slotId];
      return next;
    });
  };

  const handleSave = () => {
    onSavePlan(workingPlan);
    onClose();
  };

  const isDefaultSlot = (slotId: string) => slotId === "breakfast" || slotId === "lunch" || slotId === "dinner";

  return (
    <Sheet
      visible
      variant="full"
      onClose={onClose}
      onBack={onBack}
      title="Repeating meals"
      subtitle="Tap days to assign · Add as many meals per slot as needed (up to 7)"
      footer={
        <View style={{ flexDirection: "row", gap: space.sm }}>
          {onBack ? <Button title="Back" icon="chevronLeft" variant="secondary" onPress={onBack} /> : null}
          <View style={{ flex: 1 }}>
            <Button title={isDraft ? "Preview week" : "Update week"} icon="check" fullWidth onPress={handleSave} />
          </View>
        </View>
      }
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        {workingPlan.slots.map((slot) => {
          const keptDates = keptExceptionsBySlot[slot.id] ?? [];
          const pickerOpenForSlot = activePicker?.slotId === slot.id;

          return (
            <Card key={slot.id} style={st.slotCard}>
              <View style={st.slotHeader}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, flex: 1 }}>
                  <Badge label={formatHour(slot.hour)} tone="neutral" />
                  <Text variant="h3" numberOfLines={1} style={{ flexShrink: 1 }}>
                    {slot.label}
                  </Text>
                </View>
                {!isDefaultSlot(slot.id) ? (
                  <IconButton
                    icon="trash"
                    label={`Remove ${slot.label} slot`}
                    size={18}
                    color="danger"
                    onPress={() => handleRemoveSnackSlot(slot.id)}
                  />
                ) : null}
              </View>

              {slot.rules.length === 0 ? (
                <View style={{ alignItems: "flex-start" }}>
                  <Button
                    title="+ Pick meal"
                    variant="secondary"
                    size="sm"
                    onPress={() => {
                      setActivePicker({ slotId: slot.id, ruleId: "__new__" });
                      setPickerQuery("");
                    }}
                  />
                </View>
              ) : (
                slot.rules.map((rule) => {
                  const nutriScore = computeMealSnapshotNutriScore(rule.meal.items, nutriScoreSystem);
                  const itemsPreview = formatMealItemsPreview(rule.meal.items);
                  return (
                    <View key={rule.id} style={st.ruleBlock}>
                      <View style={st.ruleHeader}>
                        <View style={st.ruleInfo}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            {nutriScore ? (
                              <NutriScoreBadge
                                grade={nutriScore.grade}
                                isEstimated={nutriScore.isEstimated}
                                size="sm"
                              />
                            ) : null}
                            <Text variant="bodyStrong" numberOfLines={2} style={{ flexShrink: 1 }}>
                              {rule.meal.title}
                            </Text>
                            <Text variant="smallStrong" color="primary" tabular>
                              {formatKcal(rule.meal.baseKcal)} kcal
                            </Text>
                          </View>
                          {itemsPreview ? (
                            <Text variant="small" color="textMuted" numberOfLines={2}>
                              {itemsPreview}
                            </Text>
                          ) : null}
                          <View
                            style={{
                              flexDirection: "row",
                              flexWrap: "wrap",
                              alignItems: "center",
                              gap: 5,
                              marginTop: 2,
                            }}
                          >
                            <Badge label={`P ${formatGrams(rule.meal.baseProtein)}g`} tone="protein" />
                            <Badge label={`F ${formatGrams(rule.meal.baseFat)}g`} tone="fat" />
                            <Badge label={`C ${formatGrams(rule.meal.baseCarbs)}g`} tone="carbs" />
                            <Badge label={formatWeekdayRangeLabel(rule.days)} tone="neutral" />
                          </View>
                        </View>
                        <View style={st.ruleActions}>
                          <Tappable
                            label={`Change ${rule.meal.title}`}
                            onPress={() => {
                              setActivePicker({ slotId: slot.id, ruleId: rule.id });
                              setPickerQuery("");
                            }}
                            style={st.changePill}
                          >
                            <Text variant="caption" color="primary">
                              Change
                            </Text>
                            <Icon name="chevronDown" size={14} color="primary" />
                          </Tappable>
                          <IconButton
                            icon="close"
                            label={`Remove ${rule.meal.title} from ${slot.label}`}
                            size={16}
                            color="textMuted"
                            onPress={() => handleRemoveRule(slot.id, rule.id)}
                          />
                        </View>
                      </View>

                      <View style={st.daysRow}>
                        {ALL_DAYS.map((day) => {
                          const active = rule.days.includes(day);
                          return (
                            <Tappable
                              key={day}
                              label={`Toggle ${WEEKDAY_SHORT_LABELS[day]} for ${rule.meal.title}`}
                              selected={active}
                              onPress={() => handleToggleDay(slot.id, rule, day)}
                              style={[st.dayPill, active ? st.dayPillActive : null]}
                            >
                              <Text variant="smallStrong" color={active ? "onPrimary" : "textBody"}>
                                {WEEKDAY_TINY_LABELS[day]}
                              </Text>
                            </Tappable>
                          );
                        })}
                      </View>

                      <View style={st.presetsRow}>
                        {DAY_PRESETS.map((preset) => {
                          const active = sameDaySet(rule.days, preset.days);
                          return (
                            <Tappable
                              key={preset.label}
                              label={`Set ${rule.meal.title} to ${preset.label}`}
                              selected={active}
                              onPress={() => handleApplyPreset(slot.id, rule.id, preset.days)}
                              style={[st.presetChip, active ? st.presetChipActive : null]}
                            >
                              <Text variant="caption" color={active ? "primary" : "textMuted"}>
                                {preset.label}
                              </Text>
                            </Tappable>
                          );
                        })}
                      </View>
                    </View>
                  );
                })
              )}

              {slot.rules.length >= 1 && slot.rules.length < 7 ? (
                <View style={{ alignItems: "flex-start", paddingTop: 2 }}>
                  <Button
                    title="+ Add another meal for other days"
                    variant="ghost"
                    size="sm"
                    onPress={() => {
                      setActivePicker({ slotId: slot.id, ruleId: "__new__" });
                      setPickerQuery("");
                    }}
                  />
                </View>
              ) : null}

              {keptDates.length > 0 ? (
                <View style={st.exceptionBanner}>
                  <Text variant="caption" color="warning" style={{ flex: 1 }}>
                    Kept {formatExceptionDaysLabel(keptDates)} {keptDates.length === 1 ? "exception" : "exceptions"}
                  </Text>
                  <Button
                    title={`Apply to ${formatExceptionDaysLabel(keptDates)} too`}
                    variant="secondary"
                    size="sm"
                    onPress={() => handleApplyToExceptionsToo(slot.id)}
                  />
                </View>
              ) : null}

              {pickerOpenForSlot && activePicker ? (
                <View style={st.pickerBox}>
                  <View style={st.pickerHeader}>
                    <Text variant="smallStrong" color="primary">
                      Pick a meal for {slot.label}
                    </Text>
                    <IconButton
                      icon="close"
                      label="Close meal picker"
                      size={16}
                      onPress={() => {
                        setActivePicker(null);
                        setPickerQuery("");
                      }}
                    />
                  </View>
                  <MealPickerList
                    frequentBundles={frequentBundles}
                    recipes={recipes}
                    recents={recents}
                    customFoods={customFoods}
                    nutriScoreSystem={nutriScoreSystem}
                    targetHour={slot.hour}
                    query={pickerQuery}
                    onChangeQuery={setPickerQuery}
                    onSelectMeal={(meal) => handlePickMeal(slot.id, activePicker.ruleId, meal)}
                    maxPerSection={8}
                    actionLabelPrefix="Select"
                  />
                </View>
              ) : null}
            </Card>
          );
        })}

        {nextSnackHour !== null ? (
          <Button
            title={`+ Add snack slot (${formatHour(nextSnackHour)})`}
            variant="outline"
            fullWidth
            onPress={handleAddSnackSlot}
          />
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
