import { useState } from "react";
import { PermissionsAndroid, Platform, Switch, View } from "react-native";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import {
  Card,
  Heading,
  Icon,
  Tappable,
  Text,
  radius,
  setAppearance,
  space,
  themedStyles,
  useAppearance,
  useColors,
  type AppearancePref,
} from "@/ui";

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
  divider: {
    height: 1,
    backgroundColor: c.border,
  },
  warningBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.warningBg,
  },
}));

const APPEARANCE_OPTIONS = [
  { id: "system", label: "System", icon: "phone" },
  { id: "light", label: "Light", icon: "sun" },
  { id: "dark", label: "Dark", icon: "moon" },
] as const satisfies readonly { id: AppearancePref; label: string; icon: "phone" | "sun" | "moon" }[];

export function AppearanceSettingsCard() {
  const st = useSt();
  const c = useColors();
  const { state } = useFoodLog();
  const { pref } = useAppearance();
  const [liveActivityNotice, setLiveActivityNotice] = useState<string | null>(null);
  const [liveActivityBusy, setLiveActivityBusy] = useState(false);

  const handleToggleLiveActivity = async (nextValue: boolean) => {
    setLiveActivityBusy(true);
    setLiveActivityNotice(null);
    try {
      if (nextValue && Platform.OS === "android" && typeof Platform.Version === "number" && Platform.Version >= 33) {
        const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        if (res !== PermissionsAndroid.RESULTS.GRANTED) {
          setLiveActivityNotice("Notification permission is required to show the Lock Screen live card.");
          return;
        }
      }
      const ok = await foodLogActions.setLiveActivityEnabled(nextValue);
      if (nextValue && !ok) {
        setLiveActivityNotice(
          Platform.OS === "ios"
            ? "Enable Live Activities for Diana in iOS Settings (requires iOS 16.2+ on a physical or native build)."
            : "Could not start Lock Screen live card. Check that notifications are enabled for Diana.",
        );
      }
    } catch {
      setLiveActivityNotice("Could not update Lock Screen live activity. Check notification permissions in Settings.");
    } finally {
      setLiveActivityBusy(false);
    }
  };

  return (
    <Card style={st.sectionCard}>
      <Heading level={3}>Appearance</Heading>
      <View style={st.segmented}>
        {APPEARANCE_OPTIONS.map((opt) => {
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

      {Platform.OS !== "web" ? (
        <>
          <View style={st.divider} />
          <View style={st.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong">Lock Screen Live Activity</Text>
              <Text variant="small" color="textMuted">
                {Platform.OS === "ios"
                  ? "Show today's calories and P/F/C macros live on your Lock Screen."
                  : "Pin today's calories and P/F/C macros live on your Lock Screen and notification shade."}
              </Text>
            </View>
            <Switch
              value={state.liveActivityEnabled}
              disabled={liveActivityBusy}
              onValueChange={(value) => void handleToggleLiveActivity(value)}
              trackColor={{ false: c.borderStrong, true: c.primary }}
            />
          </View>
          {liveActivityNotice ? (
            <View style={st.warningBox}>
              <Text variant="caption" color="warning">
                {liveActivityNotice}
              </Text>
            </View>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}
