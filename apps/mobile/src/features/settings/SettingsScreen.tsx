import { useState } from "react";
import { ScrollView, Switch, View } from "react-native";
import { router } from "expo-router";
import { formatKcal, kcalFromMacros, POLISH_FOOD_STAPLES, type DailyTargets } from "@diana/contracts";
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
}));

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
