import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import {
  formatGrams,
  formatHour,
  formatKcal,
  parseDateKey,
  shiftDateKey,
  type DateKey,
  type SavedMeal,
} from "@diana/contracts";
import { SwipeToDeleteRow } from "@/features/timeline/SwipeToDeleteRow";
import { extractFrequentMeals, weekStripDayKcalMap, type FrequentMealBundle } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  IconButton,
  Screen,
  Tappable,
  Text,
  themedStyles,
  radius,
  space,
} from "@/ui";
import { EditMealSheet, type EditMealDraft } from "./EditMealSheet";

const useSt = themedStyles((c) => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xs,
    gap: space.sm,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: 96,
    gap: space.md,
  },
  quickCard: {
    gap: space.md,
  },
  quickBtnRow: {
    flexDirection: "row",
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
    backgroundColor: c.successBg,
    borderWidth: 1,
    borderColor: c.success,
  },
  weekStrip: {
    flexDirection: "row",
    gap: space.xs,
  },
  weekCell: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 6,
    paddingHorizontal: 2,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    gap: 2,
  },
  weekCellPlanned: {
    borderStyle: "dashed",
    borderColor: c.warning,
    backgroundColor: c.warningBg,
  },
  weekCellEaten: {
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: space.xs,
  },
  mealCard: {
    gap: space.sm,
  },
  mealTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  mealTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
  },
  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  perMealActions: {
    flexDirection: "row",
    gap: space.xs,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  pillBtn: {
    flex: 1,
    minHeight: 36,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  undoBar: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    bottom: space.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.borderStrong,
  },
}));

type UndoMealAction =
  { kind: "saved"; meal: SavedMeal; label: string } | { kind: "hidden"; signature: string; label: string };

export function PlanScreen() {
  const st = useSt();
  const { state, todayDate: todayKey } = useFoodLog();
  const { entries, savedMeals, hiddenMealSignatures } = state;
  const tomorrowKey = shiftDateKey(todayKey, 1);

  const weekDates = useMemo<DateKey[]>(
    () => Array.from({ length: 7 }, (_, i) => shiftDateKey(todayKey, i)),
    [todayKey],
  );

  const weekKcal = useMemo(() => weekStripDayKcalMap(entries, weekDates), [entries, weekDates]);
  const frequentMeals = useMemo(
    () => extractFrequentMeals({ entries, savedMeals, hiddenMealSignatures }, 15),
    [entries, savedMeals, hiddenMealSignatures],
  );
  const [notice, setNotice] = useState<{ text: string; openDate: DateKey } | null>(null);
  const [editDraft, setEditDraft] = useState<EditMealDraft | null>(null);
  const [undoAction, setUndoAction] = useState<UndoMealAction | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const scheduleUndo = (action: UndoMealAction) => {
    setUndoAction(action);
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => {
      setUndoAction(null);
    }, 4500);
  };

  const handleRemoveOrHideBundle = (bundle: FrequentMealBundle) => {
    if (bundle.saved && bundle.savedMealId) {
      const existing = state.savedMeals.find((m) => m.id === bundle.savedMealId);
      foodLogActions.deleteSavedMeal(bundle.savedMealId);
      if (existing) {
        scheduleUndo({ kind: "saved", meal: existing, label: `Deleted "${bundle.title}"` });
      }
    } else {
      foodLogActions.hideFrequentMeal(bundle.signature);
      scheduleUndo({ kind: "hidden", signature: bundle.signature, label: `Hidden "${bundle.title}"` });
    }
  };

  const handlePlanRoutine = (label: string, dates: readonly DateKey[], openDate: DateKey) => {
    const count = foodLogActions.planRoutineForDates({ dates, bundles: frequentMeals });
    if (count === 0) {
      setNotice({ text: `${label} already has meals in those hours.`, openDate });
    } else {
      setNotice({
        text: `Planned ${count} ${count === 1 ? "meal" : "meals"} for ${label}. Tap ✓ in Food Log once eaten.`,
        openDate,
      });
    }
  };

  const handlePlanSingle = (
    bundle: FrequentMealBundle,
    label: string,
    dates: readonly DateKey[],
    openDate: DateKey,
  ) => {
    const count = foodLogActions.planMealBundleForDates({
      dates,
      bundle,
      skipOccupiedHour: dates.length > 1,
    });
    if (count === 0) {
      setNotice({ text: `${bundle.title} slot is already filled across ${label}.`, openDate });
    } else {
      setNotice({
        text:
          dates.length === 1
            ? `Planned ${bundle.title} (${formatKcal(bundle.totals.kcal)} kcal) for ${label} · ${formatHour(bundle.typicalHour)}.`
            : `Planned ${bundle.title} onto ${count} ${count === 1 ? "day" : "days"} this week.`,
        openDate,
      });
    }
  };

  const openDayInLog = (date: DateKey) => {
    foodLogActions.setSelectedDate(date);
    router.navigate("/food-log");
  };

  return (
    <Screen>
      <View style={st.header}>
        <View style={{ flex: 1 }}>
          <Heading level={1}>Plan</Heading>
          <Text variant="small" color="textMuted">
            Plan frequent meals ahead, then 1-tap ✓ to confirm eaten
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
          <Button
            title="New Meal"
            icon="plus"
            variant="secondary"
            size="sm"
            onPress={() => setEditDraft({ kind: "new" })}
          />
          <IconButton
            icon="calendar"
            label="Open full calorie calendar"
            variant="surface"
            onPress={() => router.push("/calendar")}
          />
        </View>
      </View>

      <ScrollView contentContainerStyle={st.content}>
        <Card style={st.quickCard}>
          <View>
            <Heading level={3}>Quick Plan Routine</Heading>
            <Text variant="caption" color="textMuted">
              Auto-fills empty meal slots with your top frequent Breakfast, Lunch & Dinner
            </Text>
          </View>

          <View style={st.quickBtnRow}>
            <Button
              title="Plan Today"
              variant="secondary"
              size="sm"
              style={{ flex: 1 }}
              disabled={frequentMeals.length === 0}
              onPress={() => handlePlanRoutine("Today", [todayKey], todayKey)}
            />
            <Button
              title="Plan Tomorrow"
              variant="primary"
              size="sm"
              style={{ flex: 1 }}
              disabled={frequentMeals.length === 0}
              onPress={() => handlePlanRoutine("Tomorrow", [tomorrowKey], tomorrowKey)}
            />
          </View>

          <Button
            title="Plan Whole Week (Next 7 Days)"
            icon="plan"
            variant="outline"
            fullWidth
            disabled={frequentMeals.length === 0}
            onPress={() => handlePlanRoutine("the whole week", weekDates, tomorrowKey)}
          />

          {/* 7-day upcoming status strip */}
          <View style={st.weekStrip}>
            {weekDates.map((dateKey, idx) => {
              const { eatenKcal: eaten, plannedKcal: planned } = weekKcal.get(dateKey) ?? {
                eatenKcal: 0,
                plannedKcal: 0,
              };
              const d = parseDateKey(dateKey);
              const label = idx === 0 ? "Tod" : d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 3);
              return (
                <Tappable
                  key={dateKey}
                  label={`Open ${dateKey} in food log`}
                  onPress={() => openDayInLog(dateKey)}
                  style={[st.weekCell, planned > 0 ? st.weekCellPlanned : eaten > 0 ? st.weekCellEaten : null]}
                >
                  <Text variant="caption" color="textMuted">
                    {label}
                  </Text>
                  <Text variant="smallStrong" tabular>
                    {d.getDate()}
                  </Text>
                  <Text
                    variant="caption"
                    color={planned > 0 ? "warning" : eaten > 0 ? "primary" : "textSubtle"}
                    numberOfLines={1}
                    tabular
                  >
                    {planned > 0 ? `+${formatKcal(planned)}` : eaten > 0 ? formatKcal(eaten) : "—"}
                  </Text>
                </Tappable>
              );
            })}
          </View>
        </Card>

        {notice ? (
          <View style={st.banner}>
            <Text variant="smallStrong" color="success" style={{ flex: 1 }}>
              {notice.text}
            </Text>
            <Button title="Open Log" variant="secondary" size="sm" onPress={() => openDayInLog(notice.openDate)} />
          </View>
        ) : null}

        <View style={st.sectionHeader}>
          <Heading level={3}>Frequent Meals ({frequentMeals.length})</Heading>
          <Text variant="caption" color="textMuted">
            Swipe left to delete / hide
          </Text>
        </View>

        {frequentMeals.length === 0 ? (
          <Card tone="muted" style={{ gap: space.xs }}>
            <Text variant="bodyStrong">No frequent meal bundles yet</Text>
            <Text variant="small" color="textMuted">
              Log meals on the Food Log tab (or load sample days in More) to unlock 1-tap meal planning here.
            </Text>
          </Card>
        ) : (
          frequentMeals.map((bundle) => {
            const ingredients = bundle.items.map((item) => item.name).join(" · ");
            return (
              <SwipeToDeleteRow
                key={bundle.id}
                itemLabel={bundle.title}
                actionLabel={bundle.saved ? "Delete" : "Hide"}
                actionIcon={bundle.saved ? "trash" : "eyeOff"}
                tone={bundle.saved ? "danger" : "warning"}
                cornerRadius={radius.lg}
                onDelete={() => handleRemoveOrHideBundle(bundle)}
              >
                <Card style={st.mealCard}>
                  <View style={st.mealTop}>
                    <View style={{ flex: 1, gap: 4 }}>
                      <View style={st.mealTitleRow}>
                        <Heading level={3}>
                          {bundle.title} · {formatHour(bundle.typicalHour)}
                        </Heading>
                        {bundle.saved ? <Badge label="Saved" tone="success" /> : null}
                        {bundle.timesLogged > 0 ? (
                          <Badge
                            label={`${bundle.timesLogged}× used`}
                            tone={bundle.timesLogged >= 3 ? "primary" : "neutral"}
                          />
                        ) : null}
                      </View>
                      <Text variant="small" color="textMuted">
                        {ingredients}
                      </Text>
                    </View>
                    <View style={{ alignItems: "flex-end", gap: 4 }}>
                      <Text variant="h3" color="primary" tabular>
                        {formatKcal(bundle.totals.kcal)} kcal
                      </Text>
                      <Button
                        title={bundle.saved ? "Edit" : "Save / Edit"}
                        icon="pencil"
                        variant="outline"
                        size="sm"
                        onPress={() => setEditDraft({ kind: "bundle", bundle })}
                      />
                    </View>
                  </View>

                  <View style={st.macroRow}>
                    <Badge label={`P ${formatGrams(bundle.totals.protein)}g`} tone="protein" />
                    <Badge label={`F ${formatGrams(bundle.totals.fat)}g`} tone="fat" />
                    <Badge label={`C ${formatGrams(bundle.totals.carbs)}g`} tone="carbs" />
                    <Badge
                      label={`${bundle.items.length} ${bundle.items.length === 1 ? "item" : "items"}`}
                      tone="neutral"
                    />
                  </View>

                  <View style={st.perMealActions}>
                    <Tappable
                      label={`Plan ${bundle.title} for today`}
                      onPress={() => handlePlanSingle(bundle, "Today", [todayKey], todayKey)}
                      style={st.pillBtn}
                    >
                      <Icon name="plus" size={14} color="primary" />
                      <Text variant="caption" color="primary">
                        Today
                      </Text>
                    </Tappable>
                    <Tappable
                      label={`Plan ${bundle.title} for tomorrow`}
                      onPress={() => handlePlanSingle(bundle, "Tomorrow", [tomorrowKey], tomorrowKey)}
                      style={st.pillBtn}
                    >
                      <Icon name="plus" size={14} color="primary" />
                      <Text variant="caption" color="primary">
                        Tomorrow
                      </Text>
                    </Tappable>
                    <Tappable
                      label={`Plan ${bundle.title} for whole week`}
                      onPress={() => handlePlanSingle(bundle, "the whole week", weekDates, tomorrowKey)}
                      style={st.pillBtn}
                    >
                      <Icon name="plan" size={14} color="primary" />
                      <Text variant="caption" color="primary">
                        Whole Week
                      </Text>
                    </Tappable>
                  </View>
                </Card>
              </SwipeToDeleteRow>
            );
          })
        )}
      </ScrollView>

      {undoAction ? (
        <View style={st.undoBar}>
          <Text variant="smallStrong" numberOfLines={1} style={{ flex: 1 }}>
            {undoAction.label}
          </Text>
          <Button
            title="Undo"
            variant="secondary"
            size="sm"
            onPress={() => {
              if (undoTimerRef.current) {
                clearTimeout(undoTimerRef.current);
                undoTimerRef.current = null;
              }
              if (undoAction.kind === "saved") {
                foodLogActions.saveMeal(undoAction.meal);
              } else {
                foodLogActions.unhideFrequentMeal(undoAction.signature);
              }
              setUndoAction(null);
            }}
          />
        </View>
      ) : null}

      <EditMealSheet
        draft={editDraft}
        recents={state.recents}
        customFoods={state.customFoods}
        onlineFoodDbEnabled={state.onlineFoodDbEnabled}
        onClose={() => setEditDraft(null)}
        onSave={(meal) => {
          foodLogActions.saveMeal(meal);
          setNotice({ text: `Saved meal "${meal.title}" (${formatHour(meal.typicalHour)}).`, openDate: tomorrowKey });
        }}
        onDelete={(mealId) => {
          foodLogActions.deleteSavedMeal(mealId);
          setNotice({ text: "Deleted saved meal.", openDate: todayKey });
        }}
      />
    </Screen>
  );
}
