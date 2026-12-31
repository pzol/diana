import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Platform, ScrollView, Switch, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ACTIVITY_LEVEL_META,
  ALLERGEN_IDS,
  ALLERGEN_META,
  clampHour,
  formatGrams,
  formatKcal,
  GOAL_PRIORITY_META,
  HEALTH_GUIDANCE_DISCLAIMER,
  HEALTH_PROFILE_IDS,
  HEALTH_PROFILE_META,
  toDateKey,
  type ActivityLevel,
  type GoalPriority,
  type Hour,
} from "@diana/contracts";
import { AuthSignInButtons } from "@/features/shared/AuthSignInButtons";
import { probeSystemPermissions, requestSystemPermission } from "@/features/settings/systemPermissions";
import type { SystemPermissionId } from "@/features/settings/systemPermissionsCore";
import { readCurrentBuildNumber } from "@/features/whatsNew/WhatsNewModal";
import { getAuthDisplayLabel, useAuthSession } from "@/lib/auth/authStore";
import { requestAndSyncHealthConnect } from "@/lib/healthConnectSync";
import { DEFAULT_HEALTH_CONNECT_SYNC_DAYS } from "@/lib/weightSync";
import { requestNotificationPermission } from "@/lib/localReminders";
import { getIsOnline } from "@/lib/networkState";
import { ONBOARDING_STORAGE_KEY, serializeOnboardingRecord, type OnboardingOutcome } from "@/lib/onboardingState";
import {
  activateGrantedPermission,
  getLaunchPromptConfigs,
  recordPromptedPermissionIds,
  shouldStampPermissionsForOnboardingOutcome,
  type LaunchPromptPermissionConfig,
} from "@/lib/permissionOnboarding";
import { reconcileRemindersNow } from "@/lib/reminderReconciler";
import { getSyncStatusSnapshot, pullSyncIfNewer } from "@/lib/sync/syncClient";
import { WHATS_NEW_STORAGE_KEY } from "@/lib/whatsNew";
import { openAddFoodModal } from "@/store/addFoodModalStore";
import { dayMacros } from "@/store/foodLogEngine";
import { applyPulledSyncRecords, foodLogActions, getFoodLogStateSnapshot, useFoodLog } from "@/store/foodLogStore";
import { remindersStoreActions, useRemindersStore } from "@/store/remindersStore";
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
  radius,
  space,
  themedStyles,
  useColors,
} from "@/ui";
import {
  applyGoalDirectionToDraft,
  buildOnboardingGoalDraft,
  computeOnboardingTargetPreview,
  MAX_ONBOARDING_WEIGHT_KG,
  MIN_ONBOARDING_WEIGHT_KG,
  ONBOARDING_HORIZON_PRESETS,
  parseOnboardingDecimal,
  validateOnboardingWeights,
  type OnboardingGoalDirection,
  type OnboardingGoalDraft,
} from "./onboardingHelpers";

const STEP_COUNT = 4;
const ACTIVITY_LEVELS: readonly ActivityLevel[] = ["sedentary", "light", "moderate", "active"];
const PRIORITIES: readonly GoalPriority[] = ["high-protein", "balanced", "low-carb", "high-carb"];
const DIRECTIONS: readonly { id: OnboardingGoalDirection; label: string }[] = [
  { id: "lose", label: "Lose" },
  { id: "maintain", label: "Maintain" },
  { id: "gain", label: "Gain" },
];

function formatWeightInput(kg: number): string {
  return Number.isInteger(kg) ? String(kg) : kg.toFixed(1);
}

const useSt = themedStyles((c) => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    minHeight: 48,
  },
  headerSide: {
    minWidth: 72,
    flexDirection: "row",
    alignItems: "center",
  },
  headerSideRight: {
    justifyContent: "flex-end",
  },
  headerAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingVertical: space.xs,
    paddingHorizontal: space.xs,
    minHeight: 36,
  },
  dotsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: c.borderStrong,
  },
  dotCompleted: {
    backgroundColor: c.primaryTint,
  },
  dotActive: {
    width: 22,
    backgroundColor: c.primary,
  },
  scrollContent: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xl,
    gap: space.md,
  },
  heroBlock: {
    gap: space.sm,
  },
  cardStack: {
    gap: space.md,
  },
  rhythmRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.md,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  rhythmText: {
    flex: 1,
    gap: 2,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  rowCenter: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  loggedCard: {
    backgroundColor: c.successBg,
    borderColor: c.success,
    gap: space.xs,
  },
  progressTrack: {
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: radius.pill,
    backgroundColor: c.primary,
  },
  progressFillOver: {
    backgroundColor: c.warning,
  },
  macroPillsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  macroPill: {
    flexGrow: 1,
    minWidth: "46%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.sm,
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
    paddingHorizontal: space.xs,
  },
  segmentBtnActive: {
    backgroundColor: c.surface,
  },
  fieldRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  fieldHalf: {
    flex: 1,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
  chipActive: {
    backgroundColor: c.primarySoft,
    borderColor: c.primary,
  },
  activityChip: {
    flexDirection: "column",
    alignItems: "center",
    flexGrow: 1,
    minWidth: "22%",
    paddingVertical: 6,
    paddingHorizontal: space.xs,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: 1,
  },
  activityChipActive: {
    backgroundColor: c.primarySoft,
    borderColor: c.primary,
  },
  priorityGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  priorityChip: {
    width: "48%",
    flexGrow: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    gap: 2,
  },
  priorityChipActive: {
    backgroundColor: c.primarySoft,
    borderColor: c.primary,
  },
  safetyNoteBox: {
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  disclaimerBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  disclaimerBody: {
    flex: 1,
    gap: 2,
  },
  profileRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  profileRowFirst: {
    paddingTop: 0,
    borderTopWidth: 0,
  },
  profileInfo: {
    flex: 1,
    gap: 2,
  },
  allergenChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  allergenChipActive: {
    borderColor: c.danger,
    backgroundColor: c.dangerBg,
  },
  divider: {
    height: 1,
    backgroundColor: c.border,
  },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: c.page,
    gap: space.sm,
  },
}));

export function GuidedOnboardingScreen({ mode }: { mode: "first-run" | "replay" }) {
  const st = useSt();
  const c = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { state } = useFoodLog();
  const auth = useAuthSession();
  const reminders = useRemindersStore();

  const today = useMemo(() => toDateKey(new Date()), []);
  const currentHour: Hour = useMemo(() => clampHour(new Date().getHours()), []);

  const latestWeightKg = useMemo(() => {
    if (state.weightEntries.length === 0) return undefined;
    const sorted = [...state.weightEntries].sort((a, b) => b.date.localeCompare(a.date));
    return sorted[0]?.weightKg;
  }, [state.weightEntries]);

  const [step, setStep] = useState(0);

  // Step 1 — Returning user sign-in state
  const [restoring, setRestoring] = useState(false);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [authStatus, setAuthStatus] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string>("");
  const handledRestoreOwnerRef = useRef<string | null>(auth.user?.ownerId ?? null);

  // Step 3 — Goal draft state (derived from restored/hydrated plan until user edits)
  const baseGoalDraft = useMemo(
    () => buildOnboardingGoalDraft(state.goalPlan, latestWeightKg),
    [latestWeightKg, state.goalPlan],
  );
  const [editedGoalState, setEditedGoalState] = useState<{
    draft: OnboardingGoalDraft;
    currentInput: string;
    targetInput: string;
  } | null>(null);
  const [weightEdited, setWeightEdited] = useState(false);

  const goalEdited = editedGoalState !== null;
  const goalDraft = editedGoalState?.draft ?? baseGoalDraft;
  const currentWeightInput = editedGoalState?.currentInput ?? formatWeightInput(baseGoalDraft.currentWeightKg);
  const targetWeightInput = editedGoalState?.targetInput ?? formatWeightInput(baseGoalDraft.targetWeightKg);

  // Step 4 — Optional setup state
  const [healthBusy, setHealthBusy] = useState(false);
  const [healthSynced, setHealthSynced] = useState(() => state.healthConnectEnabled);
  const [healthFeedback, setHealthFeedback] = useState<string | null>(null);

  const [reminderBusy, setReminderBusy] = useState(false);
  const [remindersEnabledLocal, setRemindersEnabledLocal] = useState(() => reminders.preferences.enabled);
  const [reminderFeedback, setReminderFeedback] = useState<string | null>(null);

  const launchPromptConfigs = useMemo(() => getLaunchPromptConfigs(), []);
  const launchPromptIds = useMemo(() => launchPromptConfigs.map((cfg) => cfg.id), [launchPromptConfigs]);

  const [permissionBusyId, setPermissionBusyId] = useState<SystemPermissionId | null>(null);
  const [permissionGrantedMap, setPermissionGrantedMap] = useState<Partial<Record<SystemPermissionId, boolean>>>({});
  const [permissionFeedbackMap, setPermissionFeedbackMap] = useState<Partial<Record<SystemPermissionId, string>>>({});

  const [healthProfilesExpanded, setHealthProfilesExpanded] = useState(false);

  const todayMacros = useMemo(() => dayMacros({ entries: state.entries }, today), [state.entries, today]);
  const weightValidation = useMemo(
    () => validateOnboardingWeights(goalDraft.direction, currentWeightInput, targetWeightInput),
    [currentWeightInput, goalDraft.direction, targetWeightInput],
  );
  const preview = useMemo(
    () => computeOnboardingTargetPreview(goalDraft, today, state.goalPlan, goalEdited),
    [goalDraft, goalEdited, state.goalPlan, today],
  );

  // Stamp What's New on first-run entry so interrupted onboarding doesn't show a changelog next launch.
  useEffect(() => {
    if (mode !== "first-run") return;
    const build = readCurrentBuildNumber();
    if (build !== null) {
      void AsyncStorage.setItem(WHATS_NEW_STORAGE_KEY, String(build)).catch(() => {});
    }
  }, [mode]);

  // Handle Android hardware Back cleanly across steps.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (step > 0) {
        setStep((prev) => Math.max(0, prev - 1));
        return true;
      }
      return mode === "first-run";
    });
    return () => {
      sub.remove();
    };
  }, [mode, step]);

  const stampFirstRunStorage = useCallback(
    async (outcome: OnboardingOutcome) => {
      if (mode !== "first-run") return;
      const writes: Promise<unknown>[] = [
        AsyncStorage.setItem(ONBOARDING_STORAGE_KEY, serializeOnboardingRecord(outcome)).catch(() => {}),
      ];
      if (shouldStampPermissionsForOnboardingOutcome(outcome) && launchPromptIds.length > 0) {
        writes.push(recordPromptedPermissionIds(AsyncStorage, launchPromptIds));
      }
      const build = readCurrentBuildNumber();
      if (build !== null) {
        writes.push(AsyncStorage.setItem(WHATS_NEW_STORAGE_KEY, String(build)).catch(() => {}));
      }
      await Promise.all(writes);
    },
    [launchPromptIds, mode],
  );

  const handleSkip = useCallback(async () => {
    if (mode === "replay") {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace("/(tabs)/more");
      }
      return;
    }
    await stampFirstRunStorage("skipped");
    router.replace("/(tabs)");
  }, [mode, router, stampFirstRunStorage]);

  const handleFinish = useCallback(
    async (destination: "dashboard" | "food-log") => {
      await stampFirstRunStorage("completed");
      const targetRoute = destination === "food-log" ? "/(tabs)/food-log" : "/(tabs)";
      if (mode === "replay") {
        router.dismissTo(targetRoute);
        return;
      }
      router.replace(targetRoute);
    },
    [mode, router, stampFirstRunStorage],
  );

  const runRestorePull = useCallback(
    async (isCancelled: () => boolean = () => false) => {
      setAuthError("");
      setRestoreFailed(false);
      setRestoring(true);
      setAuthStatus("Restoring your synced history...");
      try {
        await pullSyncIfNewer(applyPulledSyncRecords, { force: true, forceFullPull: true });
        if (isCancelled()) return;

        const syncSnap = getSyncStatusSnapshot();
        const pullFailed =
          !getIsOnline() || (syncSnap.lastStatus !== null && syncSnap.lastStatus >= 400) || Boolean(syncSnap.lastError);
        const snap = getFoodLogStateSnapshot();
        const hasRestoredData = snap.entries.length > 0 || snap.weightEntries.length > 0 || Boolean(snap.goalPlan);

        if (pullFailed && !hasRestoredData) {
          setRestoreFailed(true);
          setAuthStatus(null);
          setAuthError(
            "Signed in, but we couldn't reach cloud sync to restore your history. Check your connection and retry.",
          );
          return;
        }

        if (mode === "first-run" && hasRestoredData) {
          await stampFirstRunStorage("restored");
          if (!isCancelled()) {
            router.replace("/(tabs)");
          }
          return;
        }
        setAuthStatus(
          hasRestoredData
            ? "Signed in and synced! Continue below to review your setup."
            : "Signed in! No previous entries found — let's set up your log.",
        );
      } catch {
        if (!isCancelled()) {
          setRestoreFailed(true);
          setAuthStatus(null);
          setAuthError("Signed in, but restoring your history failed. Check your connection and retry.");
        }
      } finally {
        if (!isCancelled()) {
          setRestoring(false);
        }
      }
    },
    [mode, router, stampFirstRunStorage],
  );

  // Trigger returning-user cloud restore reliably when auth.user transitions to signed-in
  // (authStore sets auth.user before awaiting pull, which previously unmounted AuthSignInButtons).
  useEffect(() => {
    const ownerId = auth.user?.ownerId?.trim() ?? "";
    if (!ownerId || handledRestoreOwnerRef.current === ownerId) return;
    handledRestoreOwnerRef.current = ownerId;

    let cancelled = false;
    void runRestorePull(() => cancelled);

    return () => {
      cancelled = true;
    };
  }, [auth.user?.ownerId, runRestorePull]);

  const updateEditedGoal = useCallback(
    (
      updater: (prev: { draft: OnboardingGoalDraft; currentInput: string; targetInput: string }) => {
        draft: OnboardingGoalDraft;
        currentInput: string;
        targetInput: string;
      },
    ) => {
      setEditedGoalState((prev) =>
        updater(
          prev ?? {
            draft: baseGoalDraft,
            currentInput: formatWeightInput(baseGoalDraft.currentWeightKg),
            targetInput: formatWeightInput(baseGoalDraft.targetWeightKg),
          },
        ),
      );
    },
    [baseGoalDraft],
  );

  const handleDirectionChange = useCallback(
    (direction: OnboardingGoalDirection) => {
      updateEditedGoal((prev) => {
        const next = applyGoalDirectionToDraft(prev.draft, direction);
        return {
          draft: next,
          currentInput: formatWeightInput(next.currentWeightKg),
          targetInput: formatWeightInput(next.targetWeightKg),
        };
      });
    },
    [updateEditedGoal],
  );

  const handleCurrentWeightChange = useCallback(
    (text: string) => {
      setWeightEdited(true);
      const parsed = parseOnboardingDecimal(text);
      updateEditedGoal((prev) => ({
        ...prev,
        currentInput: text,
        draft:
          parsed !== null && parsed >= MIN_ONBOARDING_WEIGHT_KG && parsed <= MAX_ONBOARDING_WEIGHT_KG
            ? {
                ...prev.draft,
                currentWeightKg: parsed,
                targetWeightKg: prev.draft.direction === "maintain" ? parsed : prev.draft.targetWeightKg,
              }
            : prev.draft,
      }));
    },
    [updateEditedGoal],
  );

  const handleTargetWeightChange = useCallback(
    (text: string) => {
      const parsed = parseOnboardingDecimal(text);
      updateEditedGoal((prev) => ({
        ...prev,
        targetInput: text,
        draft:
          parsed !== null && parsed >= MIN_ONBOARDING_WEIGHT_KG && parsed <= MAX_ONBOARDING_WEIGHT_KG
            ? { ...prev.draft, targetWeightKg: parsed }
            : prev.draft,
      }));
    },
    [updateEditedGoal],
  );

  const handleSaveTargetAndContinue = useCallback(() => {
    if (!weightValidation.valid) return;
    if (goalEdited || !state.goalPlan) {
      foodLogActions.applyGoalPlan(preview.plan);
    }
    const hasTodayWeight = state.weightEntries.some((entry) => entry.date === today);
    if (weightEdited && weightValidation.currentWeightKg !== null && (mode === "first-run" || !hasTodayWeight)) {
      foodLogActions.logManualWeight({ date: today, weightKg: weightValidation.currentWeightKg });
    }
    setStep(3);
  }, [goalEdited, mode, preview.plan, state.goalPlan, state.weightEntries, today, weightEdited, weightValidation]);

  const handleConnectHealth = useCallback(async () => {
    setHealthBusy(true);
    setHealthFeedback(null);
    const platformName = Platform.OS === "ios" ? "Apple Health" : "Health Connect";
    try {
      const { permissions, syncResult } = await requestAndSyncHealthConnect(DEFAULT_HEALTH_CONNECT_SYNC_DAYS);
      if (syncResult?.status === "error") {
        setHealthFeedback(`Could not sync with ${platformName} right now. You can retry anytime in Settings.`);
      } else if (permissions.read && syncResult?.status !== "no-permission" && syncResult?.status !== "unavailable") {
        setHealthSynced(true);
        setHealthFeedback(`Synced with ${platformName}.`);
      } else if (syncResult?.status === "unavailable") {
        setHealthFeedback(
          Platform.OS === "ios"
            ? "Apple Health is unavailable on this device."
            : "Health Connect is not installed or unavailable on this device.",
        );
      } else {
        setHealthFeedback("Permission not granted — you can enable it anytime in Settings.");
      }
    } catch {
      setHealthFeedback("Could not connect right now. You can retry anytime in Settings.");
    } finally {
      setHealthBusy(false);
    }
  }, []);

  const handleEnableReminders = useCallback(async () => {
    setReminderBusy(true);
    setReminderFeedback(null);
    try {
      const permission = await requestNotificationPermission();
      if (permission === "granted") {
        await remindersStoreActions.updatePreferences((prev) => ({
          ...prev,
          enabled: true,
        }));
        await reconcileRemindersNow(getFoodLogStateSnapshot());
        setRemindersEnabledLocal(true);
        setReminderFeedback("Gentle meal & evening reminders enabled.");
      } else {
        setReminderFeedback("Notifications permission wasn't granted. You can enable them later in Settings.");
      }
    } catch {
      setReminderFeedback("Could not enable reminders right now. You can retry in Settings.");
    } finally {
      setReminderBusy(false);
    }
  }, []);

  const handleEnableLaunchPermission = useCallback(async (config: LaunchPromptPermissionConfig) => {
    setPermissionBusyId(config.id);
    setPermissionFeedbackMap((prev) => {
      const next = { ...prev };
      delete next[config.id];
      return next;
    });
    try {
      const status = await requestSystemPermission(config.id);
      const granted = status === "granted";
      setPermissionGrantedMap((prev) => ({ ...prev, [config.id]: granted }));
      if (granted) {
        activateGrantedPermission(config.id, {
          enableLogFoodLocation: () => foodLogActions.setLogFoodLocation(true),
        });
        setPermissionFeedbackMap((prev) => ({
          ...prev,
          [config.id]: `${config.title} enabled.`,
        }));
      } else {
        setPermissionFeedbackMap((prev) => ({
          ...prev,
          [config.id]: "Permission wasn't granted. You can enable it anytime in Settings.",
        }));
      }
    } catch {
      setPermissionFeedbackMap((prev) => ({
        ...prev,
        [config.id]: "Could not request permission right now. You can retry anytime in Settings.",
      }));
    } finally {
      setPermissionBusyId(null);
    }
  }, []);

  const isNative = Platform.OS !== "web";

  useEffect(() => {
    if (!isNative || step !== 3 || launchPromptIds.length === 0) return;
    let cancelled = false;
    void (async () => {
      try {
        const probed = await probeSystemPermissions(launchPromptIds);
        if (cancelled) return;
        const nextMap: Partial<Record<SystemPermissionId, boolean>> = {};
        for (const item of probed) {
          nextMap[item.id] = item.status === "granted";
        }
        setPermissionGrantedMap(nextMap);
      } catch {
        // Non-fatal: keep default ungranted state.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isNative, launchPromptIds, step]);

  const kcalRatio =
    preview.plan.plannedTargets.kcal > 0 ? Math.min(1, todayMacros.kcal / preview.plan.plannedTargets.kcal) : 0;
  const kcalRemaining = preview.plan.plannedTargets.kcal - todayMacros.kcal;

  const { enabledProfiles, enabledAllergens } = state.healthPreferences;
  const healthSummaryLabel =
    enabledProfiles.length > 0 || enabledAllergens.length > 0
      ? `${enabledProfiles.length} profile${enabledProfiles.length === 1 ? "" : "s"} · ${enabledAllergens.length} allergen${enabledAllergens.length === 1 ? "" : "s"} active`
      : "All off by default · 5 profiles, 10 allergens";

  const healthPlatformLabel = Platform.OS === "ios" ? "Apple Health" : "Health Connect";
  const isHealthActive = healthSynced || state.healthConnectEnabled;
  const isRemindersActive = remindersEnabledLocal || reminders.preferences.enabled;

  return (
    <Screen>
      {/* Top Header Bar */}
      <View style={st.header}>
        <View style={st.headerSide}>
          {step > 0 ? (
            <Tappable label="Back" onPress={() => setStep((s) => Math.max(0, s - 1))} style={st.headerAction}>
              <Icon name="chevronLeft" size={20} color="text" />
              <Text variant="bodyStrong" color="text">
                Back
              </Text>
            </Tappable>
          ) : null}
        </View>

        <View style={st.dotsRow} accessible accessibilityLabel={`Step ${step + 1} of ${STEP_COUNT}`}>
          {Array.from({ length: STEP_COUNT }, (_, idx) => (
            <View key={idx} style={[st.dot, idx < step ? st.dotCompleted : null, idx === step ? st.dotActive : null]} />
          ))}
        </View>

        <View style={[st.headerSide, st.headerSideRight]}>
          {step < STEP_COUNT - 1 ? (
            <Tappable
              label={mode === "replay" ? "Close" : "Skip onboarding"}
              onPress={() => void handleSkip()}
              style={st.headerAction}
            >
              <Text variant="bodyStrong" color="textMuted">
                {mode === "replay" ? "Close" : "Skip"}
              </Text>
            </Tappable>
          ) : null}
        </View>
      </View>

      {/* Main Step Content */}
      <ScrollView
        contentContainerStyle={st.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {step === 0 ? (
          <>
            <View style={st.heroBlock}>
              <Badge label="Local-first · Offline-ready" tone="primary" />
              <Heading level={1}>Log in seconds. See your progress.</Heading>
              <Text variant="body" color="textMuted">
                Diana tracks calories and macros right on your device — fast, private, and ready offline with no account
                required.
              </Text>
            </View>

            <Card style={st.cardStack}>
              <Text variant="smallStrong" color="textMuted">
                HOW DIANA FITS YOUR DAY
              </Text>

              <View style={st.rhythmRow}>
                <View style={st.iconCircle}>
                  <Icon name="camera" size={18} color="primary" />
                </View>
                <View style={st.rhythmText}>
                  <Text variant="bodyStrong">1. Log food every meal</Text>
                  <Text variant="small" color="textMuted">
                    3–5× / day · Snap a plate with AI or 1-tap Fast Log.
                  </Text>
                </View>
              </View>

              <View style={st.rhythmRow}>
                <View style={st.iconCircle}>
                  <Icon name="dashboard" size={18} color="primary" />
                </View>
                <View style={st.rhythmText}>
                  <Text variant="bodyStrong">2. See Dashboard daily</Text>
                  <Text variant="small" color="textMuted">
                    1× / day · Watch calories, protein, carbs, fat &amp; fiber live.
                  </Text>
                </View>
              </View>

              <View style={st.rhythmRow}>
                <View style={st.iconCircle}>
                  <Icon name="settings" size={18} color="primary" />
                </View>
                <View style={st.rhythmText}>
                  <Text variant="bodyStrong">3. Set once &amp; forget</Text>
                  <Text variant="small" color="textMuted">
                    Optional · Health sync, gentle reminders &amp; dietary profiles.
                  </Text>
                </View>
              </View>
            </Card>

            <Card style={st.cardStack}>
              <View style={st.rowBetween}>
                <Heading level={3}>Already use Diana?</Heading>
                {auth.user ? <Badge label="Signed in" tone="success" /> : <Badge label="Optional" tone="neutral" />}
              </View>

              {auth.user ? (
                <View style={{ gap: space.xs }}>
                  <Text variant="bodyStrong">{getAuthDisplayLabel(auth.user)}</Text>
                  <Text variant="small" color="textMuted">
                    {authStatus ?? "Your account is connected. Continue below to review your setup."}
                  </Text>
                </View>
              ) : (
                <>
                  <Text variant="small" color="textMuted">
                    Sign in to restore your synced food log, weight history, and targets right away.
                  </Text>
                  <AuthSignInButtons disabled={restoring} onSuccess={() => {}} onError={setAuthError} />
                </>
              )}

              {restoring && authStatus ? (
                <Text variant="small" color="primary">
                  {authStatus}
                </Text>
              ) : null}

              {authError ? (
                <View style={{ gap: space.xs }}>
                  <Text variant="small" color="danger">
                    {authError}
                  </Text>
                  {restoreFailed && auth.user ? (
                    <Button
                      title="Retry Restore"
                      variant="secondary"
                      size="sm"
                      disabled={restoring}
                      onPress={() => void runRestorePull()}
                    />
                  ) : null}
                </View>
              ) : null}
            </Card>
          </>
        ) : null}

        {step === 1 ? (
          <>
            <View style={st.heroBlock}>
              <Badge label="3–5× / Day · Core Habit" tone="primary" />
              <Heading level={1}>Log food in seconds</Heading>
              <Text variant="body" color="textMuted">
                Try logging your last meal now to see it appear live on your Dashboard, or continue straight ahead.
              </Text>
            </View>

            {todayMacros.kcal > 0 ? (
              <Card style={st.loggedCard}>
                <View style={st.rowBetween}>
                  <View style={st.rowCenter}>
                    <Icon name="checkCircle" size={18} color="success" />
                    <Text variant="bodyStrong" color="success">
                      Logged today
                    </Text>
                  </View>
                  <Text variant="h3" color="success" tabular>
                    {formatKcal(todayMacros.kcal)} kcal
                  </Text>
                </View>
                <Text variant="small" color="textBody" tabular>
                  P {formatGrams(todayMacros.protein)}g · F {formatGrams(todayMacros.fat)}g · C{" "}
                  {formatGrams(todayMacros.carbs)}g
                </Text>
              </Card>
            ) : null}

            <Card style={st.cardStack}>
              <View style={st.rowBetween}>
                <View style={st.rowCenter}>
                  <View style={st.iconCircle}>
                    <Icon name="camera" size={18} color="primary" />
                  </View>
                  <Heading level={3}>AI Snap</Heading>
                </View>
                <Badge label="Free starter credits" tone="success" />
              </View>
              <Text variant="body" color="textMuted">
                Snap a photo of any plate or meal for instant calorie and macro estimates — great for home-cooked dishes
                and restaurants.
              </Text>
              <Button
                title="Snap a Meal"
                icon="camera"
                variant="primary"
                fullWidth
                onPress={() => openAddFoodModal(today, currentHour, { initialOpenAiPhoto: true })}
              />
            </Card>

            <Card style={st.cardStack}>
              <View style={st.rowBetween}>
                <View style={st.rowCenter}>
                  <View style={st.iconCircle}>
                    <Icon name="bolt" size={18} color="primary" />
                  </View>
                  <Heading level={3}>Fast Log</Heading>
                </View>
                <Badge label="Offline ready" tone="neutral" />
              </View>
              <Text variant="body" color="textMuted">
                1-tap habitual &amp; recent meals, instant barcode scanning, and a fast Polish &amp; EU food search on
                your hourly timeline.
              </Text>
              <Button
                title="Fast Log"
                icon="search"
                variant="secondary"
                fullWidth
                onPress={() => openAddFoodModal(today, currentHour, { initialMode: "search" })}
              />
            </Card>
          </>
        ) : null}

        {step === 2 ? (
          <>
            <View style={st.heroBlock}>
              <Badge label="1× / Day · Your Dashboard" tone="primary" />
              <Heading level={1}>See your daily progress</Heading>
              <Text variant="body" color="textMuted">
                Adjust your goal below and watch your daily calorie and macro targets update live.
              </Text>
            </View>

            {/* Live Compact Today's Macros Card */}
            <Card style={st.cardStack}>
              <View style={st.rowBetween}>
                <Heading level={3}>Today&apos;s Macros</Heading>
                <Badge label={preview.weeklyPaceLabel} tone="primary" />
              </View>

              <View style={st.rowBetween}>
                <Text variant="h2" tabular>
                  {formatKcal(todayMacros.kcal)}{" "}
                  <Text variant="body" color="textMuted" tabular>
                    / {formatKcal(preview.plan.plannedTargets.kcal)} kcal
                  </Text>
                </Text>
                <Text variant="smallStrong" color={kcalRemaining >= 0 ? "primary" : "warning"} tabular>
                  {kcalRemaining >= 0
                    ? `${formatKcal(kcalRemaining)} left`
                    : `${formatKcal(Math.abs(kcalRemaining))} over`}
                </Text>
              </View>

              <View style={st.progressTrack}>
                <View
                  style={[
                    st.progressFill,
                    kcalRemaining < 0 ? st.progressFillOver : null,
                    { width: `${Math.round(kcalRatio * 100)}%` },
                  ]}
                />
              </View>

              <View style={st.macroPillsRow}>
                <View style={[st.macroPill, { backgroundColor: c.proteinSoft }]}>
                  <Text variant="caption" color="protein">
                    Protein
                  </Text>
                  <Text variant="smallStrong" color="protein" tabular>
                    {formatGrams(todayMacros.protein)}/{preview.plan.plannedTargets.protein}g
                  </Text>
                </View>

                <View style={[st.macroPill, { backgroundColor: c.fatSoft }]}>
                  <Text variant="caption" color="fat">
                    Fat
                  </Text>
                  <Text variant="smallStrong" color="fat" tabular>
                    {formatGrams(todayMacros.fat)}/{preview.plan.plannedTargets.fat}g
                  </Text>
                </View>

                <View style={[st.macroPill, { backgroundColor: c.carbsSoft }]}>
                  <Text variant="caption" color="carbs">
                    Carbs
                  </Text>
                  <Text variant="smallStrong" color="carbs" tabular>
                    {formatGrams(todayMacros.carbs)}/{preview.plan.plannedTargets.carbs}g
                  </Text>
                </View>

                <View style={[st.macroPill, { backgroundColor: c.fiberSoft }]}>
                  <Text variant="caption" color="fiber">
                    Fiber
                  </Text>
                  <Text variant="smallStrong" color="fiber" tabular>
                    {formatGrams(todayMacros.fiber ?? 0)}/{preview.fiberTarget}g
                  </Text>
                </View>
              </View>

              {preview.plan.safetyNote ? (
                <View style={st.safetyNoteBox}>
                  <Text variant="small" color="warning">
                    {preview.plan.safetyNote}
                  </Text>
                </View>
              ) : null}
            </Card>

            {/* Inline Personalize Your Target Card */}
            <Card style={st.cardStack}>
              <Heading level={3}>Personalize your target</Heading>

              {/* Goal Direction */}
              <View style={st.segmented}>
                {DIRECTIONS.map((dir) => {
                  const active = goalDraft.direction === dir.id;
                  return (
                    <Tappable
                      key={dir.id}
                      label={`Goal: ${dir.label}`}
                      selected={active}
                      onPress={() => handleDirectionChange(dir.id)}
                      style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
                    >
                      <Text variant="smallStrong" color={active ? "primary" : "textMuted"}>
                        {dir.label}
                      </Text>
                    </Tappable>
                  );
                })}
              </View>

              {/* Current & Target Weight */}
              <View style={st.fieldRow}>
                <TextField
                  label="Current weight"
                  value={currentWeightInput}
                  onChangeText={handleCurrentWeightChange}
                  keyboardType="decimal-pad"
                  suffix="kg"
                  style={st.fieldHalf}
                />
                {goalDraft.direction !== "maintain" ? (
                  <TextField
                    label="Target weight"
                    value={targetWeightInput}
                    onChangeText={handleTargetWeightChange}
                    keyboardType="decimal-pad"
                    suffix="kg"
                    style={st.fieldHalf}
                  />
                ) : null}
              </View>

              {weightValidation.currentError ? (
                <Text variant="small" color="danger">
                  {weightValidation.currentError}
                </Text>
              ) : null}
              {weightValidation.targetError ? (
                <Text variant="small" color="danger">
                  {weightValidation.targetError}
                </Text>
              ) : null}

              {/* Timeframe Presets */}
              {goalDraft.direction !== "maintain" ? (
                <View style={{ gap: space.xs }}>
                  <Text variant="smallStrong" color="textMuted">
                    Timeframe
                  </Text>
                  <View style={st.chipRow}>
                    {ONBOARDING_HORIZON_PRESETS.map((preset) => {
                      const active = goalDraft.horizonDays === preset.days;
                      return (
                        <Tappable
                          key={preset.days}
                          label={`Timeframe ${preset.label}`}
                          selected={active}
                          onPress={() =>
                            updateEditedGoal((prev) => ({
                              ...prev,
                              draft: { ...prev.draft, horizonDays: preset.days, targetDate: undefined },
                            }))
                          }
                          style={[st.chip, active ? st.chipActive : null]}
                        >
                          <Text variant="smallStrong" color={active ? "primary" : "textMuted"}>
                            {preset.label}
                          </Text>
                        </Tappable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {/* Activity Level */}
              <View style={{ gap: space.xs }}>
                <Text variant="smallStrong" color="textMuted">
                  Daily activity
                </Text>
                <View style={st.chipRow}>
                  {ACTIVITY_LEVELS.map((level) => {
                    const active = goalDraft.activityLevel === level;
                    const meta = ACTIVITY_LEVEL_META[level];
                    return (
                      <Tappable
                        key={level}
                        label={`Activity ${meta.label}, ${meta.stepsHint}`}
                        selected={active}
                        onPress={() =>
                          updateEditedGoal((prev) => ({
                            ...prev,
                            draft: { ...prev.draft, activityLevel: level },
                          }))
                        }
                        style={[st.activityChip, active ? st.activityChipActive : null]}
                      >
                        <Text variant="smallStrong" color={active ? "primary" : "text"}>
                          {meta.label}
                        </Text>
                        <Text variant="caption" color={active ? "primary" : "textSubtle"}>
                          {meta.stepsShort}
                        </Text>
                      </Tappable>
                    );
                  })}
                </View>
              </View>

              {/* Macro Style */}
              <View style={{ gap: space.xs }}>
                <Text variant="smallStrong" color="textMuted">
                  Macro style
                </Text>
                <View style={st.priorityGrid}>
                  {PRIORITIES.map((priority) => {
                    const active = goalDraft.priority === priority;
                    const meta = GOAL_PRIORITY_META[priority];
                    return (
                      <Tappable
                        key={priority}
                        label={`Macro style ${meta.label}`}
                        selected={active}
                        onPress={() =>
                          updateEditedGoal((prev) => ({
                            ...prev,
                            draft: { ...prev.draft, priority },
                          }))
                        }
                        style={[st.priorityChip, active ? st.priorityChipActive : null]}
                      >
                        <Text variant="smallStrong" color={active ? "primary" : "text"}>
                          {meta.shortLabel}
                        </Text>
                      </Tappable>
                    );
                  })}
                </View>
              </View>
            </Card>
          </>
        ) : null}

        {step === 3 ? (
          <>
            <View style={st.heroBlock}>
              <Badge label="Set Once · Optional" tone="neutral" />
              <Heading level={1}>Automate &amp; personalize</Heading>
              <Text variant="body" color="textMuted">
                Optional helpers you can turn on once and forget — or adjust anytime in Settings.
              </Text>
            </View>

            {isNative ? (
              <Card style={st.cardStack}>
                <View style={st.rowBetween}>
                  <View style={[st.rowCenter, { flex: 1 }]}>
                    <View style={st.iconCircle}>
                      <Icon name="scale" size={18} color="primary" />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Heading level={3}>{healthPlatformLabel}</Heading>
                      <Text variant="small" color="textMuted">
                        Sync weight and daily steps automatically.
                      </Text>
                    </View>
                  </View>
                  {isHealthActive ? (
                    <Badge label="✓ Synced" tone="success" />
                  ) : (
                    <Button
                      title="Connect"
                      variant="secondary"
                      size="sm"
                      loading={healthBusy}
                      onPress={() => void handleConnectHealth()}
                    />
                  )}
                </View>
                {healthFeedback ? (
                  <Text variant="small" color={isHealthActive ? "success" : "textMuted"}>
                    {healthFeedback}
                  </Text>
                ) : null}
              </Card>
            ) : null}

            {isNative ? (
              <Card style={st.cardStack}>
                <View style={st.rowBetween}>
                  <View style={[st.rowCenter, { flex: 1 }]}>
                    <View style={st.iconCircle}>
                      <Icon name="bell" size={18} color="primary" />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Heading level={3}>Smart Reminders</Heading>
                      <Text variant="small" color="textMuted">
                        Gentle meal and evening close-out nudges.
                      </Text>
                    </View>
                  </View>
                  {isRemindersActive ? (
                    <Badge label="✓ Enabled" tone="success" />
                  ) : (
                    <Button
                      title="Enable"
                      variant="secondary"
                      size="sm"
                      loading={reminderBusy}
                      onPress={() => void handleEnableReminders()}
                    />
                  )}
                </View>
                {reminderFeedback ? (
                  <Text variant="small" color={isRemindersActive ? "success" : "textMuted"}>
                    {reminderFeedback}
                  </Text>
                ) : null}
              </Card>
            ) : null}

            {isNative
              ? launchPromptConfigs.map((config) => {
                  const isPermissionActive =
                    config.id === "location"
                      ? Boolean(permissionGrantedMap.location) && state.logFoodLocation
                      : Boolean(permissionGrantedMap[config.id]);
                  const feedback = permissionFeedbackMap[config.id];
                  return (
                    <Card key={config.id} style={st.cardStack}>
                      <View style={st.rowBetween}>
                        <View style={[st.rowCenter, { flex: 1 }]}>
                          <View style={st.iconCircle}>
                            <Icon name={config.icon} size={18} color="primary" />
                          </View>
                          <View style={{ flex: 1, gap: 2 }}>
                            <Heading level={3}>{config.title}</Heading>
                            <Text variant="small" color="textMuted">
                              {config.description}
                            </Text>
                          </View>
                        </View>
                        {isPermissionActive ? (
                          <Badge label="Granted" tone="success" />
                        ) : (
                          <Button
                            title="Enable"
                            variant="secondary"
                            size="sm"
                            loading={permissionBusyId === config.id}
                            disabled={permissionBusyId !== null && permissionBusyId !== config.id}
                            onPress={() => void handleEnableLaunchPermission(config)}
                          />
                        )}
                      </View>
                      <Text variant="caption" color="textSubtle">
                        {config.privacyNote}
                      </Text>
                      {feedback ? (
                        <Text variant="small" color={isPermissionActive ? "success" : "textMuted"}>
                          {feedback}
                        </Text>
                      ) : null}
                    </Card>
                  );
                })
              : null}

            {/* Expandable Health Profiles & Allergens */}
            <Card style={st.cardStack}>
              <Tappable
                label="Health Profiles and Allergens"
                expanded={healthProfilesExpanded}
                onPress={() => setHealthProfilesExpanded((v) => !v)}
                style={st.rowBetween}
              >
                <View style={[st.rowCenter, { flex: 1 }]}>
                  <View style={st.iconCircle}>
                    <Icon name="sparkle" size={18} color="primary" />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Heading level={3}>Health Profiles &amp; Allergens</Heading>
                    <Text variant="small" color="textMuted">
                      {healthSummaryLabel}
                    </Text>
                  </View>
                </View>
                <Icon name={healthProfilesExpanded ? "chevronUp" : "chevronDown"} size={20} color="textMuted" />
              </Tappable>

              {healthProfilesExpanded ? (
                <>
                  <View style={st.disclaimerBox}>
                    <Icon name="sparkle" size={16} color="warning" style={{ marginTop: 1 }} />
                    <View style={st.disclaimerBody}>
                      <Text variant="smallStrong" color="warning">
                        General dietary guidance — not medical advice
                      </Text>
                      <Text variant="caption" color="textBody">
                        {HEALTH_GUIDANCE_DISCLAIMER}
                      </Text>
                    </View>
                  </View>

                  <View style={{ gap: space.xs }}>
                    <Text variant="smallStrong" color="textMuted">
                      Health Profiles
                    </Text>
                    {HEALTH_PROFILE_IDS.map((profileId, index) => {
                      const meta = HEALTH_PROFILE_META[profileId];
                      const active = enabledProfiles.includes(profileId);
                      return (
                        <View key={profileId} style={[st.profileRow, index === 0 ? st.profileRowFirst : null]}>
                          <View style={st.profileInfo}>
                            <Text variant="bodyStrong">{meta.label}</Text>
                            <Text variant="caption" color="textMuted">
                              {meta.description}
                            </Text>
                          </View>
                          <Switch
                            value={active}
                            onValueChange={() => foodLogActions.toggleHealthProfile(profileId)}
                            trackColor={{ false: c.borderStrong, true: c.primary }}
                            accessibilityLabel={`Toggle ${meta.label}`}
                          />
                        </View>
                      );
                    })}
                  </View>

                  <View style={st.divider} />

                  <View style={{ gap: space.xs }}>
                    <Text variant="smallStrong" color="textMuted">
                      Allergens
                    </Text>
                    <View style={st.chipRow}>
                      {ALLERGEN_IDS.map((allergenId) => {
                        const meta = ALLERGEN_META[allergenId];
                        const active = enabledAllergens.includes(allergenId);
                        return (
                          <Tappable
                            key={allergenId}
                            role="checkbox"
                            label={`${meta.label}${active ? ", selected" : ""}`}
                            selected={active}
                            onPress={() => foodLogActions.toggleAllergen(allergenId)}
                            style={[st.allergenChip, active ? st.allergenChipActive : null]}
                          >
                            <Icon
                              name={active ? "checkCircle" : "circleOutline"}
                              size={15}
                              color={active ? "danger" : "textSubtle"}
                            />
                            <Text variant="smallStrong" color={active ? "danger" : "text"}>
                              {meta.label}
                            </Text>
                          </Tappable>
                        );
                      })}
                    </View>
                  </View>
                </>
              ) : null}
            </Card>
          </>
        ) : null}
      </ScrollView>

      {/* Sticky Footer CTAs */}
      <View style={[st.footer, { paddingBottom: Math.max(space.lg, insets.bottom + space.sm) }]}>
        {step === 0 ? <Button title="Get Started" fullWidth disabled={restoring} onPress={() => setStep(1)} /> : null}

        {step === 1 ? (
          <Button
            title={todayMacros.kcal > 0 ? "See It on Dashboard" : "Continue to Dashboard"}
            fullWidth
            onPress={() => setStep(2)}
          />
        ) : null}

        {step === 2 ? (
          <>
            <Button
              title={mode === "replay" && !goalEdited ? "Keep Current Target & Continue" : "Save Target & Continue"}
              fullWidth
              disabled={!weightValidation.valid}
              onPress={handleSaveTargetAndContinue}
            />
            <Button title="Continue without saving" variant="ghost" size="sm" fullWidth onPress={() => setStep(3)} />
          </>
        ) : null}

        {step === 3 ? (
          <>
            <Button title="Open Dashboard" fullWidth onPress={() => void handleFinish("dashboard")} />
            <Button
              title="Go to Food Log"
              variant="secondary"
              fullWidth
              onPress={() => void handleFinish("food-log")}
            />
          </>
        ) : null}
      </View>
    </Screen>
  );
}
