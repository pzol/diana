import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform, Switch, View } from "react-native";
import {
  formatHour,
  inferUsualMealHours,
  type Hour,
  type MealNudgeMode,
  type ReminderPreferences,
  type Weekday,
} from "@diana/contracts";
import {
  getExactAlarmPermissionStatus,
  getNotificationPermissionStatus,
  getScheduledManagedReminders,
  isAndroidExactAlarmGated,
  openNotificationSystemSettings,
  requestExactAlarmPermission,
  requestNotificationPermission,
  sendTestLocalReminder,
  subscribeRemindersReconciled,
  type ExactAlarmPermissionStatus,
  type NotificationPermissionStatus,
} from "@/lib/localReminders";
import {
  formatScheduledReminderTime,
  selectUpcomingScheduledReminders,
  type UpcomingScheduledReminders,
} from "@/lib/localRemindersCore";
import { reconcileRemindersNow } from "@/lib/reminderReconciler";
import { useFoodLog } from "@/store/foodLogStore";
import { remindersStoreActions, useRemindersStore } from "@/store/remindersStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  Tappable,
  Text,
  radius,
  space,
  themedStyles,
  useColors,
  type BadgeTone,
} from "@/ui";

const useSt = themedStyles((c) => ({
  stack: {
    gap: space.md,
  },
  card: {
    gap: space.md,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  divider: {
    height: 1,
    backgroundColor: c.border,
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
  },
  stepperBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperValue: {
    minWidth: 54,
    textAlign: "center",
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
  },
  segmentBtnActive: {
    backgroundColor: c.surface,
  },
  weekdayRow: {
    flexDirection: "row",
    gap: 6,
    flexWrap: "wrap",
  },
  weekdayPill: {
    minWidth: 40,
    height: 34,
    paddingHorizontal: space.xs,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  weekdayPillActive: {
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primary,
  },
  infoBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.surfaceMuted,
  },
  section: {
    gap: space.xs,
  },
  upcomingList: {
    gap: space.xs,
  },
  upcomingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
    paddingVertical: 2,
  },
  upcomingTitle: {
    flex: 1,
  },
}));

const WEEKDAYS: readonly { value: Weekday; label: string }[] = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 0, label: "Sun" },
];

const MEAL_MODES: readonly { value: MealNudgeMode; label: string }[] = [
  { value: "auto", label: "Auto (inferred)" },
  { value: "manual", label: "Manual hours" },
];

function wrapHour(hour: number, delta: number): Hour {
  return (((hour + delta) % 24) + 24) % 24;
}

function formatTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function permissionBadge(status: NotificationPermissionStatus): { label: string; tone: BadgeTone } {
  switch (status) {
    case "granted":
      return { label: "Enabled", tone: "success" };
    case "undetermined":
      return { label: "Not Enabled", tone: "warning" };
    case "denied":
      return { label: "Denied", tone: "danger" };
    case "unavailable":
      return { label: Platform.OS === "web" ? "Mobile Only" : "Unavailable", tone: "neutral" };
  }
}

function HourStepper({
  label,
  hour,
  minute = 0,
  onStep,
}: {
  label: string;
  hour: Hour;
  minute?: number;
  onStep: (nextHour: Hour) => void;
}) {
  const st = useSt();
  const formatted = formatTime(hour, minute);

  return (
    <View style={st.rowBetween}>
      <Text variant="smallStrong">{label}</Text>
      <View style={st.stepper}>
        <Tappable label={`Decrease ${label} hour`} onPress={() => onStep(wrapHour(hour, -1))} style={st.stepperBtn}>
          <Icon name="minus" size={16} color="text" />
        </Tappable>
        <Text variant="smallStrong" tabular style={st.stepperValue}>
          {formatted}
        </Text>
        <Tappable label={`Increase ${label} hour`} onPress={() => onStep(wrapHour(hour, 1))} style={st.stepperBtn}>
          <Icon name="plus" size={16} color="text" />
        </Tappable>
      </View>
    </View>
  );
}

export function RemindersSettingsCard() {
  const st = useSt();
  const c = useColors();
  const { state, todayDate } = useFoodLog();
  const { preferences } = useRemindersStore();
  const [permission, setPermission] = useState<NotificationPermissionStatus>(
    Platform.OS === "web" ? "unavailable" : "undetermined",
  );
  const [exactAlarmPermission, setExactAlarmPermission] = useState<ExactAlarmPermissionStatus>("granted");
  const [exactAlarmBusy, setExactAlarmBusy] = useState(false);
  const [exactAlarmFeedback, setExactAlarmFeedback] = useState<string | null>(null);
  const [upcoming, setUpcoming] = useState<UpcomingScheduledReminders>({ items: [], totalCount: 0 });
  const [busy, setBusy] = useState(false);
  const [testingNotification, setTestingNotification] = useState(false);
  const [testFeedback, setTestFeedback] = useState<string | null>(null);

  const stateRef = useRef(state);
  const mountedRef = useRef(true);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshUpcoming = useCallback(async () => {
    if (Platform.OS === "web") return;
    const scheduled = await getScheduledManagedReminders();
    if (!mountedRef.current) return;
    setUpcoming(selectUpcomingScheduledReminders(scheduled, Date.now(), 5));
  }, []);

  useEffect(() => {
    const refreshStatus = async () => {
      const [nextPerm, nextExactAlarm] = await Promise.all([
        getNotificationPermissionStatus(),
        getExactAlarmPermissionStatus(),
      ]);
      if (!mountedRef.current) return;
      setPermission(nextPerm);
      setExactAlarmPermission(nextExactAlarm);
      if (nextExactAlarm === "granted") {
        setExactAlarmFeedback(null);
      }
      await refreshUpcoming();
    };
    void refreshStatus();
    if (Platform.OS === "web") {
      return;
    }
    const unsubReconciled = subscribeRemindersReconciled(() => {
      void refreshUpcoming();
    });
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void refreshStatus();
      }
    });
    return () => {
      unsubReconciled();
      sub.remove();
    };
  }, [refreshUpcoming]);

  const inferredHours = useMemo(() => inferUsualMealHours(state.entries, todayDate), [state.entries, todayDate]);

  const commitPreferences = useCallback(
    async (updater: (prev: ReminderPreferences) => ReminderPreferences) => {
      await remindersStoreActions.updatePreferences(updater);
      await reconcileRemindersNow(state);
      await refreshUpcoming();
    },
    [refreshUpcoming, state],
  );

  const handleRequestExactAlarm = async () => {
    setExactAlarmBusy(true);
    setExactAlarmFeedback(null);
    try {
      const result = await requestExactAlarmPermission();
      if (mountedRef.current) {
        setExactAlarmPermission(result.status);
        if (!result.ok) {
          setExactAlarmFeedback(
            "Could not open Alarms & reminders settings. Update the app or enable it in Android App Info.",
          );
        }
      }
      await reconcileRemindersNow(stateRef.current);
      await refreshUpcoming();
    } finally {
      if (mountedRef.current) {
        setExactAlarmBusy(false);
      }
    }
  };

  const handleEnablePermission = async () => {
    setBusy(true);
    try {
      const next = await requestNotificationPermission();
      setPermission(next);
      if (next === "granted") {
        await commitPreferences((prev) => ({ ...prev, enabled: true }));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMaster = async (nextEnabled: boolean) => {
    if (nextEnabled && Platform.OS !== "web" && permission === "undetermined") {
      setBusy(true);
      try {
        const nextPerm = await requestNotificationPermission();
        setPermission(nextPerm);
      } finally {
        setBusy(false);
      }
    }
    await commitPreferences((prev) => ({ ...prev, enabled: nextEnabled }));
  };

  const handleSendTestNotification = async () => {
    setTestingNotification(true);
    setTestFeedback(null);
    try {
      const result = await sendTestLocalReminder();
      const nextPerm = await getNotificationPermissionStatus();
      setPermission(nextPerm);
      if (result.ok) {
        setTestFeedback("Test notification scheduled — it should arrive in ~2 seconds.");
      } else if (result.reason === "denied") {
        setTestFeedback("Notifications are disabled in system settings.");
      } else if (result.reason === "unavailable") {
        setTestFeedback("Test notifications are only available on iOS and Android devices.");
      } else {
        setTestFeedback("Could not schedule test notification. Please try again.");
      }
    } finally {
      setTestingNotification(false);
    }
  };

  const manualHour1: Hour = preferences.mealNudge.manualHours[0] ?? 12;
  const manualHour2: Hour = preferences.mealNudge.manualHours[1] ?? 19;
  const badge = permissionBadge(permission);
  const showAndroidExactTiming = isAndroidExactAlarmGated() && permission === "granted";
  const upcomingNow = new Date();

  return (
    <View style={st.stack}>
      <Card style={st.card}>
        <View style={st.rowBetween}>
          <Heading level={3}>Notification Permission</Heading>
          <Badge label={badge.label} tone={badge.tone} />
        </View>

        {Platform.OS === "web" ? (
          <View style={st.infoBox}>
            <Text variant="small" color="textMuted">
              Local reminders schedule on iOS and Android devices. Your preferences are saved locally.
            </Text>
          </View>
        ) : permission === "undetermined" ? (
          <Button
            title="Enable Notifications"
            icon="bell"
            loading={busy}
            onPress={() => void handleEnablePermission()}
          />
        ) : permission === "denied" ? (
          <Button
            title="Open System Settings"
            variant="secondary"
            icon="settings"
            onPress={() => void openNotificationSystemSettings()}
          />
        ) : (
          <Button
            title="Send Test Notification"
            variant="secondary"
            icon="bell"
            loading={testingNotification}
            onPress={() => void handleSendTestNotification()}
          />
        )}

        {testFeedback ? (
          <Text variant="small" color="textMuted">
            {testFeedback}
          </Text>
        ) : null}

        {showAndroidExactTiming ? (
          <>
            <View style={st.divider} />
            <View style={st.section}>
              <View style={st.rowBetween}>
                <Text variant="bodyStrong">Exact Timing (Android)</Text>
                <Badge
                  label={exactAlarmPermission === "granted" ? "On" : "Delayed"}
                  tone={exactAlarmPermission === "granted" ? "success" : "warning"}
                />
              </View>
              <Text variant="small" color="textMuted">
                {exactAlarmPermission === "granted"
                  ? "Exact alarms are enabled for more reliable delivery when idle."
                  : "Android may delay reminders when the phone is idle. Allow Alarms & reminders for more reliable delivery."}
              </Text>
            </View>
            {exactAlarmPermission === "denied" ? (
              <Button
                title="Allow Exact Timing"
                variant="secondary"
                icon="timeline"
                loading={exactAlarmBusy}
                onPress={() => void handleRequestExactAlarm()}
              />
            ) : null}
            {exactAlarmFeedback ? (
              <Text variant="small" color="textMuted">
                {exactAlarmFeedback}
              </Text>
            ) : null}
          </>
        ) : null}

        <View style={st.divider} />

        <View style={st.rowBetween}>
          <View style={st.rowText}>
            <Text variant="bodyStrong">All Reminders</Text>
            <Text variant="small" color="textMuted">
              Master switch for all smart local reminders on this device.
            </Text>
          </View>
          <Switch
            value={preferences.enabled}
            disabled={busy}
            onValueChange={(value) => void handleToggleMaster(value)}
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>
      </Card>

      <Card style={st.card}>
        <View style={st.rowText}>
          <Heading level={3}>Quiet Hours</Heading>
          <Text variant="small" color="textMuted">
            No reminder is ever scheduled inside your quiet hours window.
          </Text>
        </View>
        <HourStepper
          label="Quiet starts"
          hour={preferences.quietHours.startHour}
          minute={preferences.quietHours.startMinute}
          onStep={(startHour) =>
            void commitPreferences((prev) => ({
              ...prev,
              quietHours: { ...prev.quietHours, startHour },
            }))
          }
        />
        <HourStepper
          label="Quiet ends"
          hour={preferences.quietHours.endHour}
          minute={preferences.quietHours.endMinute}
          onStep={(endHour) =>
            void commitPreferences((prev) => ({
              ...prev,
              quietHours: { ...prev.quietHours, endHour },
            }))
          }
        />
      </Card>

      <Card style={st.card}>
        <View style={st.rowBetween}>
          <View style={st.rowText}>
            <Heading level={3}>Weekly Check-In</Heading>
            <Text variant="small" color="textMuted">
              Notifies you when your weekly target check-in is ready; skipped once completed.
            </Text>
          </View>
          <Switch
            value={preferences.weeklyCheckIn.enabled}
            onValueChange={(enabled) =>
              void commitPreferences((prev) => ({
                ...prev,
                weeklyCheckIn: { ...prev.weeklyCheckIn, enabled },
              }))
            }
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>

        {preferences.weeklyCheckIn.enabled ? (
          <>
            <View style={st.weekdayRow}>
              {WEEKDAYS.map((day) => {
                const active = preferences.weeklyCheckIn.weekday === day.value;
                return (
                  <Tappable
                    key={day.value}
                    label={`Set weekly check-in day to ${day.label}`}
                    selected={active}
                    onPress={() =>
                      void commitPreferences((prev) => ({
                        ...prev,
                        weeklyCheckIn: { ...prev.weeklyCheckIn, weekday: day.value },
                      }))
                    }
                    style={[st.weekdayPill, active ? st.weekdayPillActive : null]}
                  >
                    <Text variant="caption" color={active ? "primary" : "textMuted"}>
                      {day.label}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
            <HourStepper
              label="Check-in time"
              hour={preferences.weeklyCheckIn.hour}
              minute={preferences.weeklyCheckIn.minute}
              onStep={(hour) =>
                void commitPreferences((prev) => ({
                  ...prev,
                  weeklyCheckIn: { ...prev.weeklyCheckIn, hour },
                }))
              }
            />
          </>
        ) : null}
      </Card>

      <Card style={st.card}>
        <View style={st.rowBetween}>
          <View style={st.rowText}>
            <Heading level={3}>Weekly Review Recap</Heading>
            <Text variant="small" color="textMuted">
              Notifies you when your weekly recap, stamps, and next week&apos;s focus are ready; skipped once claimed.
            </Text>
          </View>
          <Switch
            value={preferences.weeklyReview.enabled}
            onValueChange={(enabled) =>
              void commitPreferences((prev) => ({
                ...prev,
                weeklyReview: { ...prev.weeklyReview, enabled },
              }))
            }
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>

        {preferences.weeklyReview.enabled ? (
          <>
            <View style={st.weekdayRow}>
              {WEEKDAYS.map((day) => {
                const active = preferences.weeklyReview.weekday === day.value;
                return (
                  <Tappable
                    key={day.value}
                    label={`Set weekly review day to ${day.label}`}
                    selected={active}
                    onPress={() =>
                      void commitPreferences((prev) => ({
                        ...prev,
                        weeklyReview: { ...prev.weeklyReview, weekday: day.value },
                      }))
                    }
                    style={[st.weekdayPill, active ? st.weekdayPillActive : null]}
                  >
                    <Text variant="caption" color={active ? "primary" : "textMuted"}>
                      {day.label}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
            <HourStepper
              label="Recap time"
              hour={preferences.weeklyReview.hour}
              minute={preferences.weeklyReview.minute}
              onStep={(hour) =>
                void commitPreferences((prev) => ({
                  ...prev,
                  weeklyReview: { ...prev.weeklyReview, hour },
                }))
              }
            />
          </>
        ) : null}
      </Card>

      <Card style={st.card}>
        <View style={st.rowBetween}>
          <View style={st.rowText}>
            <Heading level={3}>Usual-Hour Meal Nudge</Heading>
            <Text variant="small" color="textMuted">
              Quiet nudge 30 min after your usual meal hours if nothing is logged in that window.
            </Text>
          </View>
          <Switch
            value={preferences.mealNudge.enabled}
            onValueChange={(enabled) =>
              void commitPreferences((prev) => ({
                ...prev,
                mealNudge: { ...prev.mealNudge, enabled },
              }))
            }
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>

        {preferences.mealNudge.enabled ? (
          <>
            <View style={st.segmented}>
              {MEAL_MODES.map((opt) => {
                const active = preferences.mealNudge.mode === opt.value;
                return (
                  <Tappable
                    key={opt.value}
                    label={`Meal nudge mode ${opt.label}`}
                    selected={active}
                    onPress={() =>
                      void commitPreferences((prev) => ({
                        ...prev,
                        mealNudge: { ...prev.mealNudge, mode: opt.value },
                      }))
                    }
                    style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
                  >
                    <Text variant="smallStrong" color={active ? "primary" : "textMuted"}>
                      {opt.label}
                    </Text>
                  </Tappable>
                );
              })}
            </View>

            {preferences.mealNudge.mode === "auto" ? (
              <View style={st.infoBox}>
                <Text variant="small" color="textMuted">
                  {inferredHours.length > 0
                    ? `Inferred usual meal hours (last 14d): ${inferredHours.map((h) => formatHour(h)).join(", ")}`
                    : "Log at least 4 days in the last 14 days so Diana can infer your usual meal hours."}
                </Text>
              </View>
            ) : (
              <>
                <HourStepper
                  label="First meal hour"
                  hour={manualHour1}
                  onStep={(next) =>
                    void commitPreferences((prev) => ({
                      ...prev,
                      mealNudge: {
                        ...prev.mealNudge,
                        manualHours: [next, manualHour2],
                      },
                    }))
                  }
                />
                <HourStepper
                  label="Second meal hour"
                  hour={manualHour2}
                  onStep={(next) =>
                    void commitPreferences((prev) => ({
                      ...prev,
                      mealNudge: {
                        ...prev.mealNudge,
                        manualHours: [manualHour1, next],
                      },
                    }))
                  }
                />
              </>
            )}
          </>
        ) : null}
      </Card>

      <Card style={st.card}>
        <View style={st.rowBetween}>
          <View style={st.rowText}>
            <Heading level={3}>Evening Close-Out</Heading>
            <Text variant="small" color="textMuted">
              Fires only when today looks half-logged (&lt;65% of target) and is not marked Partially Logged or Fasting.
            </Text>
          </View>
          <Switch
            value={preferences.eveningCloseOut.enabled}
            onValueChange={(enabled) =>
              void commitPreferences((prev) => ({
                ...prev,
                eveningCloseOut: { ...prev.eveningCloseOut, enabled },
              }))
            }
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>
        {preferences.eveningCloseOut.enabled ? (
          <HourStepper
            label="Close-out time"
            hour={preferences.eveningCloseOut.hour}
            minute={preferences.eveningCloseOut.minute}
            onStep={(hour) =>
              void commitPreferences((prev) => ({
                ...prev,
                eveningCloseOut: { ...prev.eveningCloseOut, hour },
              }))
            }
          />
        ) : null}
      </Card>

      <Card style={st.card}>
        <View style={st.rowBetween}>
          <View style={st.rowText}>
            <Heading level={3}>Morning Weigh-In</Heading>
            <Text variant="small" color="textMuted">
              Fires only if no weigh-in is recorded for today (manual or synced from health data).
            </Text>
          </View>
          <Switch
            value={preferences.morningWeighIn.enabled}
            onValueChange={(enabled) =>
              void commitPreferences((prev) => ({
                ...prev,
                morningWeighIn: { ...prev.morningWeighIn, enabled },
              }))
            }
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>
        {preferences.morningWeighIn.enabled ? (
          <HourStepper
            label="Weigh-in time"
            hour={preferences.morningWeighIn.hour}
            minute={preferences.morningWeighIn.minute}
            onStep={(hour) =>
              void commitPreferences((prev) => ({
                ...prev,
                morningWeighIn: { ...prev.morningWeighIn, hour },
              }))
            }
          />
        ) : null}
      </Card>

      <Card style={st.card}>
        <View style={st.rowBetween}>
          <View style={st.rowText}>
            <Heading level={3}>Comeback nudges (1d · 3d · 5d · 8d · 13d)</Heading>
            <Text variant="small" color="textMuted">
              Zero-guilt Fibonacci reminders after &gt;24h without a food log. Respects Quiet Hours and Fasting days,
              and auto-pauses after 13 days until you return.
            </Text>
          </View>
          <Switch
            value={preferences.inactivityComeback.enabled}
            onValueChange={(enabled) =>
              void commitPreferences((prev) => ({
                ...prev,
                inactivityComeback: { ...prev.inactivityComeback, enabled },
              }))
            }
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>
      </Card>

      {Platform.OS !== "web" ? (
        <Card style={st.card}>
          <View style={st.rowBetween}>
            <Heading level={3}>Upcoming Scheduled</Heading>
            {upcoming.totalCount > 0 ? <Badge label={`${upcoming.totalCount} queued`} tone="neutral" /> : null}
          </View>
          {upcoming.items.length === 0 ? (
            <View style={st.infoBox}>
              <Text variant="small" color="textMuted">
                No reminders currently scheduled on this device.
              </Text>
            </View>
          ) : (
            <View style={st.upcomingList}>
              {upcoming.items.map((item) => (
                <View key={item.identifier} style={st.upcomingRow}>
                  <Text variant="small" style={st.upcomingTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text variant="smallStrong" color="textMuted" tabular>
                    {formatScheduledReminderTime(item.triggerAtIso, upcomingNow)}
                  </Text>
                </View>
              ))}
              {upcoming.totalCount > upcoming.items.length ? (
                <Text variant="caption" color="textMuted">
                  +{upcoming.totalCount - upcoming.items.length} more queued over the next 7 days
                </Text>
              ) : null}
            </View>
          )}
        </Card>
      ) : null}
    </View>
  );
}
