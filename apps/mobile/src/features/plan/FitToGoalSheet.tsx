import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  computeFitToGoalPlan,
  formatKcal,
  getDefaultLockedSlotsByDate,
  getWeekDateKeys,
  isEntryOwnedByPlanSlot,
  isSlotFulfilledByEatenEntry,
  resolveWeekDayMeals,
  WEEKDAY_SHORT_LABELS,
  weekdayIndexFromDateKey,
  type DailyTargets,
  type DateKey,
  type FitToGoalDayPreview,
  type FitToGoalMealPreview,
  type FitToGoalScope,
  type FoodEntry,
  type WeekPlan,
} from "@diana/contracts";
import { Badge, Button, Card, Sheet, Tappable, Text, themedStyles, radius, space } from "@/ui";

export type FitToGoalSheetProps = {
  visible: boolean;
  onClose: () => void;
  plan: WeekPlan;
  scope: FitToGoalScope;
  getTargetForDate: (dateKey: DateKey) => DailyTargets;
  eatenKcalByDate?: Readonly<Record<DateKey, number>>;
  manualPlannedKcalByDate?: Readonly<Record<DateKey, number>>;
  existingEntries?: readonly FoodEntry[];
  onApplyFittedPlan: (updatedPlan: WeekPlan) => void;
  onAddSnackForGap?: (dateKey: DateKey, gapKcal: number) => void;
  onSwapDinnerForGap?: (dateKey: DateKey) => void;
};

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xxxl,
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
    paddingHorizontal: space.sm,
  },
  segmentBtnActive: {
    backgroundColor: c.surface,
  },
  dayCard: {
    gap: space.sm,
  },
  dayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  mealRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  mealInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  mealMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
  },
  lockBtn: {
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  lockBtnLocked: {
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  gapCard: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
}));

function formatDayHeading(dateKey: DateKey): string {
  const weekday = WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(dateKey)];
  return `${weekday} · ${dateKey.slice(5)}`;
}

function formatMealDeltaLine(meal: FitToGoalMealPreview): string {
  if (meal.fulfilled) return "Already eaten";
  if (meal.locked) return "Locked · base portion";
  if (Math.abs(meal.scaleFactor - 1) < 0.005) return "Base portion (1.00×)";

  const factorLabel = `×${meal.scaleFactor.toFixed(2)}`;
  if (meal.isRecipe) {
    return `${factorLabel} · portion scale`;
  }
  if (meal.itemDeltas.length > 0) {
    const parts = meal.itemDeltas.slice(0, 2).map((d) => {
      const sign = d.deltaGrams >= 0 ? "+" : "";
      return `${d.name} ${sign}${Math.round(d.deltaGrams)} g`;
    });
    return `${factorLabel} · ${parts.join(", ")}`;
  }
  return factorLabel;
}

function dayStatusBadge(day: FitToGoalDayPreview): { label: string; tone: "success" | "warning" | "neutral" } {
  switch (day.status) {
    case "fitted":
      return { label: "Fitted ✓", tone: "success" };
    case "already-on-target":
      return { label: "On target ✓", tone: "success" };
    case "capped":
      return { label: "At 0.8–1.25× cap", tone: "warning" };
    case "incomplete":
      return { label: "Incomplete", tone: "neutral" };
  }
}

export function FitToGoalSheet(props: FitToGoalSheetProps) {
  if (!props.visible) return null;
  const anchor = props.scope.kind === "day" ? props.scope.dateKey : props.scope.fromDateKey;
  return <FitToGoalSheetContent key={`${props.plan.weekKey}:${props.scope.kind}:${anchor}`} {...props} />;
}

function FitToGoalSheetContent({
  onClose,
  plan,
  scope,
  getTargetForDate,
  eatenKcalByDate,
  manualPlannedKcalByDate,
  existingEntries,
  onApplyFittedPlan,
  onAddSnackForGap,
  onSwapDinnerForGap,
}: FitToGoalSheetProps) {
  const st = useSt();
  const anchorDateKey = scope.kind === "day" ? scope.dateKey : scope.fromDateKey;

  const getScopeDateKeys = (kind: FitToGoalScope["kind"]): DateKey[] =>
    kind === "day" ? [anchorDateKey] : getWeekDateKeys(plan.weekKey).filter((d) => d >= anchorDateKey);

  const [scopeKind, setScopeKind] = useState<FitToGoalScope["kind"]>(scope.kind);
  const [lockedSlotsByDate, setLockedSlotsByDate] = useState<Record<DateKey, Set<string>>>(() =>
    getDefaultLockedSlotsByDate(plan, getScopeDateKeys(scope.kind)),
  );

  const handleChangeScopeKind = (nextKind: FitToGoalScope["kind"]) => {
    setScopeKind(nextKind);
    setLockedSlotsByDate(getDefaultLockedSlotsByDate(plan, getScopeDateKeys(nextKind)));
  };

  const activeScope: FitToGoalScope = useMemo(
    () =>
      scopeKind === "day"
        ? { kind: "day", dateKey: anchorDateKey }
        : { kind: "remaining-week", fromDateKey: anchorDateKey },
    [scopeKind, anchorDateKey],
  );

  const result = useMemo(
    () =>
      computeFitToGoalPlan({
        plan,
        scope: activeScope,
        getTargetForDate,
        lockedSlotsByDate,
        eatenKcalByDate,
        manualPlannedKcalByDate,
        existingEntries,
      }),
    [plan, activeScope, getTargetForDate, lockedSlotsByDate, eatenKcalByDate, manualPlannedKcalByDate, existingEntries],
  );

  const hasApplicableChanges = useMemo(
    () => JSON.stringify(result.updatedPlan.slots) !== JSON.stringify(plan.slots),
    [result.updatedPlan.slots, plan.slots],
  );

  const currentKcalByDate = useMemo(() => {
    const dayMap = new Map<DateKey, { dayKcal: number; mealKcalBySlotId: Map<string, number> }>();
    for (const day of result.days) {
      const resolved = resolveWeekDayMeals(plan, day.dateKey);
      const mealKcalBySlotId = new Map<string, number>();
      let plannedKcal = 0;
      for (const item of resolved) {
        if (item.status !== "planned" || !item.totals) continue;
        mealKcalBySlotId.set(item.slotId, item.totals.kcal);
        const fulfilled =
          existingEntries !== undefined &&
          isSlotFulfilledByEatenEntry(existingEntries, plan.weekKey, item.slotId, day.dateKey);
        if (!fulfilled) {
          plannedKcal += item.totals.kcal;
        } else if (existingEntries !== undefined) {
          plannedKcal += existingEntries
            .filter(
              (e) =>
                e.date === day.dateKey &&
                e.status === "planned" &&
                isEntryOwnedByPlanSlot(e, plan.weekKey, item.slotId),
            )
            .reduce((sum, e) => sum + e.kcal, 0);
        }
      }
      const eatenKcal =
        eatenKcalByDate !== undefined
          ? (eatenKcalByDate[day.dateKey] ?? 0)
          : existingEntries !== undefined
            ? existingEntries
                .filter((e) => e.date === day.dateKey && e.status !== "planned")
                .reduce((sum, e) => sum + e.kcal, 0)
            : 0;
      const manualKcal = manualPlannedKcalByDate?.[day.dateKey] ?? 0;
      dayMap.set(day.dateKey, {
        dayKcal: Math.round(eatenKcal + manualKcal + plannedKcal),
        mealKcalBySlotId,
      });
    }
    return dayMap;
  }, [result.days, plan, eatenKcalByDate, manualPlannedKcalByDate, existingEntries]);

  const toggleSlotLock = (dateKey: DateKey, slotId: string) => {
    setLockedSlotsByDate((prev) => {
      const nextForDate = new Set(prev[dateKey] ?? []);
      if (nextForDate.has(slotId)) nextForDate.delete(slotId);
      else nextForDate.add(slotId);
      return {
        ...prev,
        [dateKey]: nextForDate,
      };
    });
  };

  const handleApply = () => {
    onApplyFittedPlan(result.updatedPlan);
    onClose();
  };

  return (
    <Sheet
      visible
      variant="full"
      onClose={onClose}
      onBack={onClose}
      title="Fit to goal"
      subtitle="Scales from base portions (0.8×–1.25×) · ceiling-biased"
      footer={
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <Button title="Back" icon="chevronLeft" variant="secondary" onPress={onClose} />
          <View style={{ flex: 1 }}>
            <Button
              title="Apply fitted portions"
              icon="check"
              fullWidth
              disabled={!hasApplicableChanges}
              onPress={handleApply}
            />
          </View>
        </View>
      }
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        <View style={st.segmented}>
          <Tappable
            label="Fit this day only"
            selected={scopeKind === "day"}
            onPress={() => handleChangeScopeKind("day")}
            style={[st.segmentBtn, scopeKind === "day" ? st.segmentBtnActive : null]}
          >
            <Text variant="smallStrong" color={scopeKind === "day" ? "primary" : "textMuted"}>
              This day
            </Text>
          </Tappable>
          <Tappable
            label="Fit remaining week"
            selected={scopeKind === "remaining-week"}
            onPress={() => handleChangeScopeKind("remaining-week")}
            style={[st.segmentBtn, scopeKind === "remaining-week" ? st.segmentBtnActive : null]}
          >
            <Text variant="smallStrong" color={scopeKind === "remaining-week" ? "primary" : "textMuted"}>
              Remaining week
            </Text>
          </Tappable>
        </View>

        {result.days.map((day) => {
          const badge = dayStatusBadge(day);
          const onTargetCheck = day.status === "fitted" || day.status === "already-on-target" ? " ✓" : "";
          const absGap = Math.round(Math.abs(day.gapKcal));
          const currentDayInfo = currentKcalByDate.get(day.dateKey);
          const currentDayKcal = currentDayInfo?.dayKcal ?? day.baseKcal;

          return (
            <Card key={day.dateKey} style={st.dayCard}>
              <View style={st.dayHeader}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text variant="smallStrong" color="textMuted">
                    {formatDayHeading(day.dateKey)}
                  </Text>
                  <Text variant="h3" tabular>
                    {formatKcal(currentDayKcal)} → {formatKcal(day.fittedKcal)} / {formatKcal(day.targetKcal)} kcal
                    {onTargetCheck}
                  </Text>
                </View>
                <Badge label={badge.label} tone={badge.tone} />
              </View>

              {day.status === "incomplete" ? (
                <Text variant="small" color="textMuted">
                  An empty meal slot paused scaling for this day. Fill or skip empty slots first.
                </Text>
              ) : null}

              {day.meals.map((meal) => {
                const currentMealKcal = currentDayInfo?.mealKcalBySlotId.get(meal.slotId) ?? meal.baseKcal;
                return (
                  <View key={`${day.dateKey}:${meal.slotId}`} style={st.mealRow}>
                    <View style={st.mealInfo}>
                      <Text variant="bodyStrong" numberOfLines={2}>
                        {meal.title}
                      </Text>
                      <View style={st.mealMetaRow}>
                        <Text variant="caption" color="textMuted" tabular>
                          {formatKcal(currentMealKcal)} → {formatKcal(meal.fittedKcal)} kcal
                        </Text>
                        {meal.sharedAcrossDays ? <Badge label="Shared lunch" tone="primary" /> : null}
                      </View>
                      <Text variant="caption" color="textSubtle">
                        {formatMealDeltaLine(meal)}
                      </Text>
                    </View>

                    {meal.fulfilled ? (
                      <Badge label="✓ Eaten" tone="success" />
                    ) : (
                      <Tappable
                        label={meal.locked ? `Unlock ${meal.title}` : `Lock ${meal.title}`}
                        selected={meal.locked}
                        onPress={() => toggleSlotLock(day.dateKey, meal.slotId)}
                        style={[st.lockBtn, meal.locked ? st.lockBtnLocked : null]}
                      >
                        <Text variant="caption" color={meal.locked ? "primary" : "textBody"}>
                          {meal.locked ? "🔒 Locked" : "🔓 Flex"}
                        </Text>
                      </Tappable>
                    )}
                  </View>
                );
              })}

              {day.status === "capped" ? (
                <View style={st.gapCard}>
                  <Text variant="smallStrong" color="warning">
                    {day.gapAction === "add-snack"
                      ? `Still ~${formatKcal(absGap)} kcal under target at max 1.25×`
                      : `Still ~${formatKcal(absGap)} kcal over target at min 0.8×`}
                  </Text>
                  {day.gapAction === "add-snack" ? (
                    onAddSnackForGap ? (
                      <Button
                        title={`+ Add a ~${formatKcal(absGap)} kcal snack`}
                        variant="secondary"
                        size="sm"
                        onPress={() => {
                          onAddSnackForGap(day.dateKey, absGap);
                          onClose();
                        }}
                      />
                    ) : (
                      <Text variant="caption" color="warning">
                        Add a ~{formatKcal(absGap)} kcal snack on this day to close the gap.
                      </Text>
                    )
                  ) : (
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: space.xs,
                      }}
                    >
                      <Text variant="caption" color="warning" style={{ flex: 1 }}>
                        Try swapping dinner for a lighter meal to stay under your ceiling.
                      </Text>
                      {onSwapDinnerForGap ? (
                        <Button
                          title="Swap dinner"
                          variant="secondary"
                          size="sm"
                          onPress={() => {
                            onSwapDinnerForGap(day.dateKey);
                            onClose();
                          }}
                        />
                      ) : (
                        <Badge label="Swap dinner" tone="warning" />
                      )}
                    </View>
                  )}
                </View>
              ) : null}
            </Card>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}
