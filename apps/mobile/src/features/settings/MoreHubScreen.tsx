import { useCallback, useMemo, useSyncExternalStore } from "react";
import { Platform, ScrollView, View } from "react-native";
import Constants from "expo-constants";
import { router, useFocusEffect } from "expo-router";
import {
  AI_DEFAULT_INITIAL_FREE_CREDITS,
  formatDashboardLayoutSubtitle,
  formatHour,
  formatKcal,
} from "@diana/contracts";
import { formatOnlineFoodSources } from "@/features/shared/mealFormHelpers";
import { fetchAndCacheAiCredits, getCachedAiCredits, subscribeAiCreditsCache } from "@/lib/aiFoodClient";
import { getAuthDisplayLabel, useAuthSession } from "@/lib/auth/authStore";
import { usePrivacyPrefs } from "@/lib/privacyClient";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import { useSyncStatus } from "@/lib/sync/syncClient";
import { computeWeightTrend } from "@/lib/weightSync";
import { useFoodLog } from "@/store/foodLogStore";
import { useRemindersStore } from "@/store/remindersStore";
import {
  Badge,
  Card,
  DEFAULT_COLOR_THEME,
  Heading,
  Icon,
  Screen,
  Tappable,
  Text,
  getColorTheme,
  radius,
  space,
  themedStyles,
  useAppearance,
  type IconName,
} from "@/ui";

const useSt = themedStyles((c) => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xxxl,
    gap: space.lg,
  },
  section: {
    gap: space.xs,
  },
  sectionLabel: {
    paddingHorizontal: space.xs,
  },
  groupCard: {
    padding: 0,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  divider: {
    height: 1,
    backgroundColor: c.border,
    marginLeft: space.lg + 36 + space.md,
  },
}));

function resolveAppVersionLabel(): string {
  const version = Constants.expoConfig?.version ?? "1.0.0";
  const extraBuild = (Constants.expoConfig?.extra as { build?: unknown } | undefined)?.build;
  const buildNum =
    typeof extraBuild === "number" || typeof extraBuild === "string"
      ? String(extraBuild)
      : Constants.expoConfig?.android?.versionCode
        ? String(Constants.expoConfig.android.versionCode)
        : (Constants.expoConfig?.ios?.buildNumber ?? "1");
  return `v${version} · Build ${buildNum}`;
}

function HubRow({
  icon,
  title,
  subtitle,
  onPress,
}: {
  icon: IconName;
  title: string;
  subtitle: string;
  onPress: () => void;
}) {
  const st = useSt();

  return (
    <Tappable label={`${title}. ${subtitle}`} onPress={onPress} style={st.row}>
      <View style={st.iconBox}>
        <Icon name={icon} size={20} color="primary" />
      </View>
      <View style={st.rowText}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {title}
        </Text>
        <Text variant="small" color="textMuted" numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <Icon name="chevronRight" size={20} color="textSubtle" />
    </Tappable>
  );
}

export function MoreHubScreen() {
  const st = useSt();
  const { state } = useFoodLog();
  const { preferences: reminderPrefs } = useRemindersStore();
  const { pref, colorTheme } = useAppearance();
  const privacy = usePrivacyPrefs();
  const syncStatus = useSyncStatus();
  const auth = useAuthSession();
  const authOwnerId = auth.user?.ownerId ?? null;
  const cachedAiCredits = useSyncExternalStore(
    subscribeAiCreditsCache,
    () => (authOwnerId ? getCachedAiCredits(authOwnerId) : null),
    () => (authOwnerId ? getCachedAiCredits(authOwnerId) : null),
  );
  const versionLabel = resolveAppVersionLabel();
  const weightTrend = useMemo(() => computeWeightTrend(state.weightEntries), [state.weightEntries]);

  useFocusEffect(
    useCallback(() => {
      if (!authOwnerId || !auth.sessionToken) return;
      void fetchAndCacheAiCredits({
        ownerId: authOwnerId,
        sessionToken: auth.sessionToken,
        baseUrl: getSyncApiUrl(),
      }).catch(() => {
        // Non-fatal: fallback subtitle remains visible until next focus or user opens AI Credits.
      });
    }, [authOwnerId, auth.sessionToken]),
  );

  const aiCreditsSubtitle = (() => {
    if (authOwnerId && auth.sessionToken) {
      if (cachedAiCredits !== null) {
        const unit = cachedAiCredits.balance === 1 ? "credit" : "credits";
        return `${cachedAiCredits.balance} ${unit} remaining`;
      }
      return "View balance & 7-day usage";
    }
    return `Sign in for ${AI_DEFAULT_INITIAL_FREE_CREDITS} free credits`;
  })();

  const syncSubtitle = (() => {
    const accountLabel = auth.user ? getAuthDisplayLabel(auth.user) : null;
    if (syncStatus.flushing || syncStatus.pulling) {
      return accountLabel ? `Syncing… · ${accountLabel}` : "Syncing…";
    }
    if (syncStatus.lastError) {
      return syncStatus.queueSize > 0 ? `Offline · ${syncStatus.queueSize} queued` : "Sync error";
    }
    if (syncStatus.queueSize > 0) {
      return accountLabel
        ? `${syncStatus.queueSize} queued · ${accountLabel}`
        : `${syncStatus.queueSize} queued · Not signed in`;
    }
    if (accountLabel) {
      return syncStatus.lastSyncAt ? `Synced · ${accountLabel}` : `Signed in · ${accountLabel}`;
    }
    return auth.loading ? "Checking account…" : "Not signed in";
  })();

  const weightSubtitle = (() => {
    const latestKg = weightTrend.latestTrendKg ?? weightTrend.latestScaleKg;
    const healthLabel = Platform.OS === "ios" ? "Apple Health" : "Health Connect";
    if (latestKg != null) {
      return state.healthConnectEnabled
        ? `${latestKg.toFixed(1)} kg · ${healthLabel} on`
        : `${latestKg.toFixed(1)} kg · Manual weigh-ins`;
    }
    return state.healthConnectEnabled ? `${healthLabel} on · No weigh-ins yet` : `Log weigh-ins & ${healthLabel}`;
  })();

  const appearanceSubtitle = (() => {
    const modeLabel = pref === "system" ? "System" : pref === "light" ? "Light" : "Dark";
    const colorThemePart = colorTheme !== DEFAULT_COLOR_THEME ? ` · ${getColorTheme(colorTheme).label}` : "";
    const hoursLabel = state.showAllHours ? "All 24h" : "06:00–23:00";
    const liveActivityPart =
      Platform.OS !== "web" ? (state.liveActivityEnabled ? " · Live Activity on" : " · Live Activity off") : "";
    return `${modeLabel}${colorThemePart} · ${hoursLabel}${liveActivityPart}`;
  })();

  const preferencesSubtitle = state.showBowelTracking
    ? state.showAlcohol
      ? `Alcohol on · ${state.standardDrinkGrams} g · Bowel on`
      : "Alcohol off · Bowel on"
    : state.showAlcohol
      ? `Alcohol display on · ${state.standardDrinkGrams} g standard drink`
      : "Alcohol display off";

  const healthProfilesSubtitle = (() => {
    const profileCount = state.healthPreferences.enabledProfiles.length;
    const allergenCount = state.healthPreferences.enabledAllergens.length;
    if (profileCount === 0 && allergenCount === 0) return "Off";
    const parts: string[] = [];
    if (profileCount > 0) parts.push(`${profileCount} ${profileCount === 1 ? "profile" : "profiles"}`);
    if (allergenCount > 0) parts.push(`${allergenCount} ${allergenCount === 1 ? "allergy" : "allergies"}`);
    return parts.join(" · ");
  })();

  const foodDbSubtitle = (() => {
    const activeSources = formatOnlineFoodSources(state);
    const onlinePart = activeSources ? `${activeSources} on` : "Offline only";
    const customPart = state.customFoods.length > 0 ? ` · ${state.customFoods.length} custom` : "";
    return `On-device PL catalog · ${onlinePart}${customPart}`;
  })();

  const dataSubtitle = `MacroFactor CSV · ${formatKcal(state.entries.length)} logged ${
    state.entries.length === 1 ? "entry" : "entries"
  }`;

  const remindersSubtitle = (() => {
    if (!reminderPrefs.enabled) return "Off";
    const activeCount = [
      reminderPrefs.weeklyCheckIn.enabled,
      reminderPrefs.mealNudge.enabled,
      reminderPrefs.eveningCloseOut.enabled,
      reminderPrefs.morningWeighIn.enabled,
    ].filter(Boolean).length;
    const quietLabel = `${formatHour(reminderPrefs.quietHours.startHour)}–${formatHour(reminderPrefs.quietHours.endHour)}`;
    return `${activeCount} active · Quiet ${quietLabel}`;
  })();

  const privacySubtitle = (() => {
    if (privacy.loading) return "Loading…";
    if (privacy.analyticsEnabled && privacy.errorReportingEnabled) return "Analytics on · Errors on";
    if (privacy.analyticsEnabled) return "Analytics on · Errors off";
    if (privacy.errorReportingEnabled) return "Analytics off · Errors on";
    return "Both off";
  })();

  return (
    <Screen>
      <View style={st.header}>
        <Heading level={1}>More & Settings</Heading>
        <Badge label={versionLabel} tone="neutral" />
      </View>

      <ScrollView contentContainerStyle={st.content}>
        <View style={st.section}>
          <Text variant="caption" color="textMuted" style={st.sectionLabel}>
            ACCOUNT & SYNC
          </Text>
          <Card style={st.groupCard}>
            <HubRow
              icon="cloud"
              title="Account & Server Sync"
              subtitle={syncSubtitle}
              onPress={() => router.push("/settings/sync")}
            />
            <View style={st.divider} />
            <HubRow
              icon="sparkle"
              title="AI Credits"
              subtitle={aiCreditsSubtitle}
              onPress={() => router.push("/settings/ai-credits")}
            />
            <View style={st.divider} />
            <HubRow
              icon="scale"
              title="Weight & Health Connect"
              subtitle={weightSubtitle}
              onPress={() => router.push("/settings/weight")}
            />
          </Card>
        </View>

        <View style={st.section}>
          <Text variant="caption" color="textMuted" style={st.sectionLabel}>
            PREFERENCES
          </Text>
          <Card style={st.groupCard}>
            <HubRow
              icon="sun"
              title="Appearance & Display"
              subtitle={appearanceSubtitle}
              onPress={() => router.push("/settings/appearance")}
            />
            <View style={st.divider} />
            <HubRow
              icon="dashboard"
              title="Dashboard"
              subtitle={formatDashboardLayoutSubtitle(state.dashboardLayout)}
              onPress={() => router.push("/settings/dashboard")}
            />
            <View style={st.divider} />
            <HubRow
              icon="settings"
              title="Preferences"
              subtitle={preferencesSubtitle}
              onPress={() => router.push("/settings/preferences")}
            />
            <View style={st.divider} />
            <HubRow
              icon="checkCircle"
              title="Health & Allergies"
              subtitle={healthProfilesSubtitle}
              onPress={() => router.push("/settings/health-profiles")}
            />
            <View style={st.divider} />
            <HubRow
              icon="bell"
              title="Reminders & Notifications"
              subtitle={remindersSubtitle}
              onPress={() => router.push("/settings/reminders")}
            />
            <View style={st.divider} />
            <HubRow
              icon="settings"
              title="Privacy & Diagnostics"
              subtitle={privacySubtitle}
              onPress={() => router.push("/settings/privacy")}
            />
          </Card>
        </View>

        <View style={st.section}>
          <Text variant="caption" color="textMuted" style={st.sectionLabel}>
            FOOD & DATA
          </Text>
          <Card style={st.groupCard}>
            <HubRow
              icon="search"
              title="Food Database"
              subtitle={foodDbSubtitle}
              onPress={() => router.push("/settings/food-database")}
            />
            <View style={st.divider} />
            <HubRow
              icon="swapVertical"
              title="Import, Export & Data"
              subtitle={dataSubtitle}
              onPress={() => router.push("/settings/data")}
            />
          </Card>
        </View>
      </ScrollView>
    </Screen>
  );
}
