import { useMemo, useState } from "react";
import { ScrollView, Switch, View } from "react-native";
import { router } from "expo-router";
import {
  ACTIVITY_LEVEL_META,
  computeGoalPlan,
  DateKeySchema,
  daysBetweenDateKeys,
  formatKcal,
  GOAL_PRIORITY_META,
  goalDirectionLabel,
  kcalFromMacros,
  POLISH_FOOD_STAPLES,
  shiftDateKey,
  toDateKey,
  type ActivityLevel,
  type DailyTargets,
  type DateKey,
  type GoalPlan,
  type GoalPriority,
} from "@diana/contracts";
import { resolveApiBaseUrl } from "@/lib/foodSearch";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  Screen,
  Tappable,
  Text,
  TextField,
  themedStyles,
  useAppearance,
  useColors,
  setAppearance,
  radius,
  space,
  type AppearancePref,
} from "@/ui";

const useSt = themedStyles((c) => ({
  header: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xxxl,
    gap: space.lg,
  },
  sectionCard: {
    gap: space.md,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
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
    minHeight: 38,
    borderRadius: radius.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  segmentBtnActive: {
    backgroundColor: c.surface,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chip: {
    paddingHorizontal: space.sm,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  chipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  priorityGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  priorityTile: {
    flexBasis: "48%",
    flexGrow: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    gap: 2,
  },
  priorityTileActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  previewBox: {
    borderRadius: radius.md,
    padding: space.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.sm,
  },
  warningBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.warningBg,
  },
}));

const GOAL_PRIORITIES: readonly GoalPriority[] = ["high-protein", "balanced", "low-carb", "high-carb"];
const ACTIVITY_LEVELS: readonly ActivityLevel[] = ["sedentary", "light", "moderate", "active"];
const HORIZON_PRESETS = [
  { label: "+4 wks", days: 28 },
  { label: "+8 wks", days: 56 },
  { label: "+12 wks", days: 84 },
  { label: "+16 wks", days: 112 },
  { label: "+6 mo", days: 180 },
] as const;

function GoalPlannerCard({ goalPlan, onApply }: { goalPlan?: GoalPlan; onApply: (plan: GoalPlan) => void }) {
  const st = useSt();
  const todayKey = toDateKey(new Date());
  const defaultTargetDate = shiftDateKey(todayKey, 84);

  const [currentWeightText, setCurrentWeightText] = useState(goalPlan ? String(goalPlan.currentWeightKg) : "80");
  const [targetWeightText, setTargetWeightText] = useState(goalPlan ? String(goalPlan.targetWeightKg) : "75");
  const [targetDateText, setTargetDateText] = useState<string>(goalPlan?.targetDate ?? defaultTargetDate);
  const [priority, setPriority] = useState<GoalPriority>(goalPlan?.priority ?? "high-protein");
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>(goalPlan?.activityLevel ?? "moderate");
  const [appliedNotice, setAppliedNotice] = useState(false);

  const parsedCurrent = Number(currentWeightText.replace(",", "."));
  const parsedTarget = Number(targetWeightText.replace(",", "."));
  const dateValid = DateKeySchema.safeParse(targetDateText.trim()).success;
  const inputsValid =
    Number.isFinite(parsedCurrent) &&
    parsedCurrent >= 30 &&
    parsedCurrent <= 300 &&
    Number.isFinite(parsedTarget) &&
    parsedTarget >= 30 &&
    parsedTarget <= 300 &&
    dateValid;

  const previewPlan = useMemo(() => {
    if (!inputsValid) return null;
    return computeGoalPlan({
      currentWeightKg: parsedCurrent,
      targetWeightKg: parsedTarget,
      targetDate: targetDateText.trim() as DateKey,
      todayKey,
      priority,
      activityLevel,
    });
  }, [inputsValid, parsedCurrent, parsedTarget, targetDateText, todayKey, priority, activityLevel]);

  const daysUntilTarget = previewPlan ? daysBetweenDateKeys(todayKey, previewPlan.targetDate) : 0;

  const handleApply = () => {
    if (!previewPlan) return;
    onApply(previewPlan);
    setAppliedNotice(true);
    setTimeout(() => setAppliedNotice(false), 2000);
  };

  return (
    <Card style={st.sectionCard}>
      <View style={st.rowBetween}>
        <View style={{ flex: 1 }}>
          <Heading level={3}>Weight & Calorie Goal Planner</Heading>
          <Text variant="small" color="textMuted">
            Set current & target weight, target date, and macro priority to plan your daily calories.
          </Text>
        </View>
        {appliedNotice ? <Badge label="Applied" tone="success" /> : null}
      </View>

      <View style={{ flexDirection: "row", gap: space.sm }}>
        <TextField
          label="Current Weight"
          value={currentWeightText}
          onChangeText={setCurrentWeightText}
          keyboardType="decimal-pad"
          placeholder="80"
          suffix="kg"
          style={{ flex: 1 }}
        />
        <TextField
          label="Target Weight"
          value={targetWeightText}
          onChangeText={setTargetWeightText}
          keyboardType="decimal-pad"
          placeholder="75"
          suffix="kg"
          style={{ flex: 1 }}
        />
      </View>

      <View style={{ gap: space.xs }}>
        <TextField
          label="Target Date (YYYY-MM-DD)"
          value={targetDateText}
          onChangeText={setTargetDateText}
          placeholder={defaultTargetDate}
        />
        {!dateValid ? (
          <Text variant="caption" color="danger">
            Use YYYY-MM-DD format (e.g. 2027-03-20)
          </Text>
        ) : null}
        <View style={st.chipWrap}>
          {HORIZON_PRESETS.map((preset) => {
            const presetDate = shiftDateKey(todayKey, preset.days);
            const active = targetDateText.trim() === presetDate;
            return (
              <Tappable
                key={preset.label}
                label={`Set target date to ${preset.label}`}
                selected={active}
                onPress={() => setTargetDateText(presetDate)}
                style={[st.chip, active ? st.chipActive : null]}
              >
                <Text variant="caption" color={active ? "primary" : "textBody"}>
                  {preset.label}
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      <View style={{ gap: space.xs }}>
        <Text variant="label">Macro Priority</Text>
        <View style={st.priorityGrid}>
          {GOAL_PRIORITIES.map((id) => {
            const meta = GOAL_PRIORITY_META[id];
            const active = priority === id;
            return (
              <Tappable
                key={id}
                label={`Macro priority ${meta.label}`}
                selected={active}
                onPress={() => setPriority(id)}
                style={[st.priorityTile, active ? st.priorityTileActive : null]}
              >
                <Text variant="smallStrong" color={active ? "primary" : "text"}>
                  {meta.label}
                </Text>
                <Text variant="caption" color="textMuted" numberOfLines={2}>
                  {meta.description}
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      <View style={{ gap: space.xs }}>
        <Text variant="label">Activity Level</Text>
        <View style={st.segmented}>
          {ACTIVITY_LEVELS.map((lvl) => {
            const active = activityLevel === lvl;
            return (
              <Tappable
                key={lvl}
                label={`Activity level ${ACTIVITY_LEVEL_META[lvl].label}`}
                selected={active}
                onPress={() => setActivityLevel(lvl)}
                style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
              >
                <Text variant="caption" color={active ? "primary" : "textMuted"}>
                  {ACTIVITY_LEVEL_META[lvl].label}
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      {previewPlan ? (
        <View style={st.previewBox}>
          <View style={st.rowBetween}>
            <View style={{ gap: 2 }}>
              <Text variant="caption" color="textMuted">
                PLANNED DAILY CALORIE GOAL
              </Text>
              <Text variant="metric" color="primary" tabular>
                {formatKcal(previewPlan.plannedTargets.kcal)} kcal / day
              </Text>
            </View>
            <Badge
              label={goalDirectionLabel(previewPlan)}
              tone={previewPlan.dailyDeltaKcal < 0 ? "primary" : previewPlan.dailyDeltaKcal > 0 ? "success" : "neutral"}
            />
          </View>

          <Text variant="small" color="textMuted" tabular>
            {previewPlan.dailyDeltaKcal >= 0 ? "+" : ""}
            {formatKcal(previewPlan.dailyDeltaKcal)} kcal/day vs ~{formatKcal(previewPlan.estimatedMaintenanceKcal)}{" "}
            maint. · {previewPlan.weeklyRateKg >= 0 ? "+" : ""}
            {previewPlan.weeklyRateKg.toFixed(2)} kg/wk
            {daysUntilTarget > 0 ? ` · ${daysUntilTarget} days` : ""}
          </Text>

          <View style={st.chipWrap}>
            <Badge label={`Protein ${previewPlan.plannedTargets.protein}g`} tone="protein" />
            <Badge label={`Fat ${previewPlan.plannedTargets.fat}g`} tone="fat" />
            <Badge label={`Carbs ${previewPlan.plannedTargets.carbs}g`} tone="carbs" />
          </View>

          {previewPlan.safetyNote ? (
            <View style={st.warningBox}>
              <Text variant="caption" color="warning">
                {previewPlan.safetyNote}
              </Text>
            </View>
          ) : null}

          <Button title="Plan & Apply Daily Calorie Goal" icon="check" fullWidth onPress={handleApply} />
        </View>
      ) : (
        <Text variant="small" color="danger">
          Enter valid weights (30–300 kg) and target date (YYYY-MM-DD) to compute your plan.
        </Text>
      )}
    </Card>
  );
}

function TargetsCard({ targets, onSave }: { targets: DailyTargets; onSave: (next: DailyTargets) => void }) {
  const st = useSt();
  const [kcalText, setKcalText] = useState(String(targets.kcal));
  const [proteinText, setProteinText] = useState(String(targets.protein));
  const [fatText, setFatText] = useState(String(targets.fat));
  const [carbsText, setCarbsText] = useState(String(targets.carbs));
  const [savedNotice, setSavedNotice] = useState(false);

  const estimatedFromMacros = kcalFromMacros(Number(proteinText) || 0, Number(fatText) || 0, Number(carbsText) || 0);

  const handleSaveTargets = () => {
    const kcal = Math.max(500, Math.min(10000, Math.round(Number(kcalText) || targets.kcal)));
    const protein = Math.max(0, Math.min(600, Math.round(Number(proteinText) || 0)));
    const fat = Math.max(0, Math.min(400, Math.round(Number(fatText) || 0)));
    const carbs = Math.max(0, Math.min(1200, Math.round(Number(carbsText) || 0)));
    onSave({ kcal, protein, fat, carbs });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  return (
    <Card style={st.sectionCard}>
      <View style={st.rowBetween}>
        <Heading level={3}>Daily Macro Targets</Heading>
        {savedNotice ? <Badge label="Saved" tone="success" /> : null}
      </View>

      <TextField
        label="Daily Calories (kcal)"
        value={kcalText}
        onChangeText={setKcalText}
        keyboardType="numeric"
        suffix="kcal"
      />

      <View style={{ flexDirection: "row", gap: space.sm }}>
        <TextField
          label="Protein (g)"
          value={proteinText}
          onChangeText={setProteinText}
          keyboardType="numeric"
          style={{ flex: 1 }}
        />
        <TextField
          label="Fat (g)"
          value={fatText}
          onChangeText={setFatText}
          keyboardType="numeric"
          style={{ flex: 1 }}
        />
        <TextField
          label="Carbs (g)"
          value={carbsText}
          onChangeText={setCarbsText}
          keyboardType="numeric"
          style={{ flex: 1 }}
        />
      </View>

      <View style={st.rowBetween}>
        <Tappable
          label="Sync calories from protein, fat and carbs"
          onPress={() => setKcalText(String(estimatedFromMacros))}
        >
          <Text variant="smallStrong" color="primary" tabular>
            Macros = {formatKcal(estimatedFromMacros)} kcal (sync)
          </Text>
        </Tappable>
        <Button title="Save Targets" icon="check" size="sm" onPress={handleSaveTargets} />
      </View>
    </Card>
  );
}

export function SettingsScreen() {
  const st = useSt();
  const c = useColors();
  const { state } = useFoodLog();
  const { pref } = useAppearance();
  const targetsKey = `${state.targets.kcal}-${state.targets.protein}-${state.targets.fat}-${state.targets.carbs}`;

  return (
    <Screen>
      <View style={st.header}>
        <Heading level={1}>More & Settings</Heading>
      </View>

      <ScrollView contentContainerStyle={st.content}>
        <Card style={st.sectionCard}>
          <View style={st.rowBetween}>
            <View style={{ flex: 1 }}>
              <Heading level={3}>Day-by-Day Calorie Calendar</Heading>
              <Text variant="small" color="textMuted">
                Monthly calorie overview, target adherence, and copy-day workflow.
              </Text>
            </View>
            <Button
              title="Open"
              icon="calendar"
              variant="secondary"
              size="sm"
              onPress={() => router.push("/calendar")}
            />
          </View>
        </Card>

        <GoalPlannerCard
          key={state.goalPlan?.updatedAt ?? "new-goal"}
          goalPlan={state.goalPlan}
          onApply={(plan) => foodLogActions.applyGoalPlan(plan)}
        />

        <TargetsCard key={targetsKey} targets={state.targets} onSave={(next) => foodLogActions.updateTargets(next)} />

        <Card style={st.sectionCard}>
          <Heading level={3}>Appearance</Heading>
          <View style={st.segmented}>
            {(
              [
                { id: "system", label: "System", icon: "phone" },
                { id: "light", label: "Light", icon: "sun" },
                { id: "dark", label: "Dark", icon: "moon" },
              ] as const satisfies readonly { id: AppearancePref; label: string; icon: "phone" | "sun" | "moon" }[]
            ).map((opt) => {
              const active = pref === opt.id;
              return (
                <Tappable
                  key={opt.id}
                  label={`Switch appearance to ${opt.label}`}
                  selected={active}
                  onPress={() => void setAppearance(opt.id)}
                  style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
                >
                  <Icon name={opt.icon} size={16} color={active ? "primary" : "textMuted"} />
                  <Text variant="smallStrong" color={active ? "primary" : "textMuted"}>
                    {opt.label}
                  </Text>
                </Tappable>
              );
            })}
          </View>

          <View style={st.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong">Show all 24 timeline hours</Text>
              <Text variant="small" color="textMuted">
                When off, timeline focuses on 06:00–23:00 (hours with entries always show).
              </Text>
            </View>
            <Switch
              value={state.showAllHours}
              onValueChange={(value) => foodLogActions.updateTimelinePrefs({ showAllHours: value })}
              trackColor={{ false: c.borderStrong, true: c.primary }}
            />
          </View>
        </Card>

        <Card style={st.sectionCard}>
          <View style={st.rowBetween}>
            <Heading level={3}>Polish Food Database</Heading>
            <Badge label={`${POLISH_FOOD_STAPLES.length} PL staples`} tone="primary" />
          </View>

          <View style={st.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong">Open Food Facts Poland (online)</Text>
              <Text variant="small" color="textMuted">
                Searches pl.openfoodfacts.org for Polish supermarket products & EAN barcodes.
              </Text>
            </View>
            <Switch
              value={state.onlineFoodDbEnabled}
              onValueChange={(value) => foodLogActions.updateTimelinePrefs({ onlineFoodDbEnabled: value })}
              trackColor={{ false: c.borderStrong, true: c.primary }}
            />
          </View>

          <Text variant="caption" color="textSubtle">
            BFF API: {resolveApiBaseUrl()} · Custom foods: {state.customFoods.length} · Recents: {state.recents.length}
          </Text>
        </Card>

        <Card style={st.sectionCard}>
          <Heading level={3}>Data</Heading>
          <View style={{ flexDirection: "row", gap: space.sm }}>
            <Button
              title="Seed Sample PL Days"
              variant="outline"
              size="sm"
              style={{ flex: 1 }}
              onPress={() => foodLogActions.seedSampleDays()}
            />
            <Button
              title="Clear All Logs"
              variant="danger"
              size="sm"
              style={{ flex: 1 }}
              onPress={() => foodLogActions.clearAllLogs()}
            />
          </View>
        </Card>
      </ScrollView>
    </Screen>
  );
}
