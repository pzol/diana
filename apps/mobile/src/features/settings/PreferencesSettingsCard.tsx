import { useMemo, useState } from "react";
import { Switch, View } from "react-native";
import { findFirstAlcoholDate, type StandardDrinkGrams } from "@diana/contracts";
import { formatSettingsStreakStartValue } from "@/features/dashboard/alcoholStreakStartHelpers";
import { AlcoholStreakStartSheet } from "@/features/dashboard/AlcoholStreakStartSheet";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Card, Heading, Icon, Tappable, Text, radius, space, themedStyles, useColors } from "@/ui";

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
  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  dateRowLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flex: 1,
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
  const { state, todayDate: todayKey } = useFoodLog();
  const [streakStartSheetOpen, setStreakStartSheetOpen] = useState(false);

  const firstAlcoholDate = useMemo(() => findFirstAlcoholDate(state.entries, todayKey), [state.entries, todayKey]);
  const streakStartValue = formatSettingsStreakStartValue(state.alcoholTrackingStartDate, firstAlcoholDate, todayKey);

  return (
    <>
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

        <View style={st.divider} />

        <View style={[st.drinkBlock, !state.showAlcohol ? st.drinkBlockDimmed : null]}>
          <Text variant="bodyStrong">Alcohol streak start date</Text>
          <Text variant="small" color="textMuted">
            Starts from your first recorded drink unless you set a custom date.
          </Text>
          <Tappable
            label={`Change alcohol streak start date, currently ${streakStartValue}`}
            disabled={!state.showAlcohol}
            onPress={() => setStreakStartSheetOpen(true)}
            style={st.dateRow}
          >
            <View style={st.dateRowLeft}>
              <Icon name="calendar" size={16} color={state.alcoholTrackingStartDate ? "alcohol" : "textMuted"} />
              <Text
                variant="smallStrong"
                color={state.alcoholTrackingStartDate ? "alcohol" : "text"}
                numberOfLines={1}
                tabular
              >
                {streakStartValue}
              </Text>
            </View>
            <Icon name="chevronRight" size={18} color="textSubtle" />
          </Tappable>
        </View>

        <AlcoholStreakStartSheet
          visible={streakStartSheetOpen}
          todayKey={todayKey}
          customStartDate={state.alcoholTrackingStartDate}
          firstAlcoholDate={firstAlcoholDate}
          onSelectDate={foodLogActions.setAlcoholTrackingStartDate}
          onClose={() => setStreakStartSheetOpen(false)}
        />
      </Card>

      <Card style={st.sectionCard}>
        <Heading level={3}>Bowel tracking</Heading>

        <View style={st.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">Enable bowel tracking</Text>
            <Text variant="small" color="textMuted">
              Log Bristol Stool Scale entries on your Dashboard and Timeline. Turning this off hides the UI without
              deleting stored entries.
            </Text>
          </View>
          <Switch
            value={state.showBowelTracking}
            onValueChange={(value) => foodLogActions.setShowBowelTracking(value)}
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>
      </Card>

      <Card style={st.sectionCard}>
        <Heading level={3}>Meal Medals &amp; Celebrations</Heading>

        <View style={st.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">Show meal medals &amp; celebrations</Text>
            <Text variant="small" color="textMuted">
              Show surprise meal medal toasts, seasonal album progress, and Collector XP. Turning this off hides
              celebrations without deleting your Vault.
            </Text>
          </View>
          <Switch
            value={state.showMealMedals}
            onValueChange={(value) => foodLogActions.setShowMealMedals(value)}
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>
      </Card>
    </>
  );
}
