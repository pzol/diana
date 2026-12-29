import { useMemo, useState } from "react";
import { Switch, View } from "react-native";
import { findFirstAlcoholDate, type StandardDrinkGrams } from "@diana/contracts";
import { exportBowelLogCsv } from "@/features/bowel/exportBowelCsv";
import { formatSettingsStreakStartValue } from "@/features/dashboard/alcoholStreakStartHelpers";
import { AlcoholStreakStartSheet } from "@/features/dashboard/AlcoholStreakStartSheet";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Button, Card, Heading, Icon, Tappable, Text, radius, space, themedStyles, useColors } from "@/ui";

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
  noticeBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderWidth: 1,
  },
  noticeSuccess: {
    backgroundColor: c.primarySoft,
    borderColor: c.primary,
  },
  noticeError: {
    backgroundColor: c.dangerBg,
    borderColor: c.danger,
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
  const [exportingBowelCsv, setExportingBowelCsv] = useState(false);
  const [bowelExportNotice, setBowelExportNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const firstAlcoholDate = useMemo(() => findFirstAlcoholDate(state.entries, todayKey), [state.entries, todayKey]);
  const streakStartValue = formatSettingsStreakStartValue(state.alcoholTrackingStartDate, firstAlcoholDate, todayKey);

  const handleExportBowelCsv = async () => {
    if (exportingBowelCsv) return;
    setExportingBowelCsv(true);
    setBowelExportNotice(null);
    try {
      const outcome = await exportBowelLogCsv(state.bowelEntries, todayKey);
      if (outcome.ok) {
        setBowelExportNotice({ tone: "success", text: outcome.message });
      } else if (!outcome.cancelled) {
        setBowelExportNotice({ tone: "error", text: outcome.message });
      }
    } finally {
      setExportingBowelCsv(false);
    }
  };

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
            onValueChange={(value) => {
              setBowelExportNotice(null);
              foodLogActions.setShowBowelTracking(value);
            }}
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>

        {state.showBowelTracking ? (
          <>
            <View style={st.divider} />
            <View style={{ gap: space.xs }}>
              <Button
                title="Export bowel log (CSV)"
                icon="download"
                variant="outline"
                size="sm"
                loading={exportingBowelCsv}
                disabled={exportingBowelCsv || state.bowelEntries.length === 0}
                fullWidth
                onPress={() => void handleExportBowelCsv()}
              />
              {state.bowelEntries.length === 0 ? (
                <Text variant="caption" color="textSubtle">
                  Log at least one bowel entry to export a CSV report.
                </Text>
              ) : null}
              {bowelExportNotice ? (
                <View style={[st.noticeBox, bowelExportNotice.tone === "success" ? st.noticeSuccess : st.noticeError]}>
                  <Text variant="caption" color={bowelExportNotice.tone === "success" ? "primary" : "danger"}>
                    {bowelExportNotice.text}
                  </Text>
                </View>
              ) : null}
            </View>
          </>
        ) : null}
      </Card>
    </>
  );
}
