import { Switch, View } from "react-native";
import type { StandardDrinkGrams } from "@diana/contracts";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Card, Heading, Tappable, Text, radius, space, themedStyles, useColors } from "@/ui";

const useSt = themedStyles((c) => ({
  sectionCard: {
    gap: space.md,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  divider: {
    height: 1,
    backgroundColor: c.border,
  },
  drinkBlock: {
    gap: space.xs,
  },
  drinkBlockDimmed: {
    opacity: 0.45,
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
    minHeight: 46,
    borderRadius: radius.sm,
    paddingHorizontal: space.xs,
    paddingVertical: space.xs,
    alignItems: "center",
    justifyContent: "center",
    gap: 1,
  },
  segmentBtnActive: {
    backgroundColor: c.surface,
  },
}));

const STANDARD_DRINK_OPTIONS = [
  { grams: 10, label: "10 g", region: "EU / PL / WHO" },
  { grams: 14, label: "14 g", region: "US Standard" },
  { grams: 8, label: "8 g", region: "UK Unit" },
] as const satisfies readonly { grams: StandardDrinkGrams; label: string; region: string }[];

export function PreferencesSettingsCard() {
  const st = useSt();
  const c = useColors();
  const { state } = useFoodLog();

  return (
    <Card style={st.sectionCard}>
      <Heading level={3}>Alcohol</Heading>

      <View style={st.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">Show alcohol</Text>
          <Text variant="small" color="textMuted">
            Display alcohol grams, standard drinks, and the Dashboard Alcohol graph. Stored data and 7 kcal/g calorie
            checks stay active when turned off.
          </Text>
        </View>
        <Switch
          value={state.showAlcohol}
          onValueChange={(value) => foodLogActions.setShowAlcohol(value)}
          trackColor={{ false: c.borderStrong, true: c.alcohol }}
        />
      </View>

      <View style={st.divider} />

      <View style={[st.drinkBlock, !state.showAlcohol ? st.drinkBlockDimmed : null]}>
        <Text variant="bodyStrong">Standard drink size</Text>
        <Text variant="small" color="textMuted">
          Pure alcohol per standard drink used across Food Log totals and Dashboard analytics.
        </Text>
        <View style={st.segmented}>
          {STANDARD_DRINK_OPTIONS.map((opt) => {
            const active = state.standardDrinkGrams === opt.grams;
            return (
              <Tappable
                key={opt.grams}
                label={`Set standard drink size to ${opt.label} (${opt.region})`}
                selected={active}
                disabled={!state.showAlcohol}
                onPress={() => foodLogActions.setStandardDrinkGrams(opt.grams)}
                style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
              >
                <Text variant="smallStrong" color={active ? "alcohol" : "textMuted"} tabular>
                  {opt.label}
                </Text>
                <Text variant="caption" color={active ? "alcohol" : "textSubtle"} numberOfLines={1}>
                  {opt.region}
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>
    </Card>
  );
}
