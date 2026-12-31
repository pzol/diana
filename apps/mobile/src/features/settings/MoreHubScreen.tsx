import { Fragment, useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Keyboard, Platform, ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Constants from "expo-constants";
import { router, useFocusEffect } from "expo-router";
import {
  AI_DEFAULT_INITIAL_FREE_CREDITS,
  formatDashboardLayoutSubtitle,
  formatHour,
  formatKcal,
} from "@diana/contracts";
import {
  searchSettings,
  shouldRevealSettingsSearch,
  type SettingsSearchItem,
} from "@/features/settings/settingsSearchIndex";
import { formatOnlineFoodSources } from "@/features/shared/mealFormHelpers";
import { openWhatsNewTour } from "@/features/whatsNew/whatsNewStore";
import { fetchAndCacheAiCredits, getCachedAiCredits, subscribeAiCreditsCache } from "@/lib/aiFoodClient";
import { getAuthDisplayLabel, useAuthSession } from "@/lib/auth/authStore";
import { useNetworkState } from "@/lib/networkState";
import { usePrivacyPrefs } from "@/lib/privacyClient";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import { hasConfiguredSyncToken, useSyncStatus } from "@/lib/sync/syncClient";
import { resolveSyncDisplayState } from "@/lib/sync/syncStatusCore";
import { computeWeightTrend } from "@/lib/weightSync";
import { useFoodLog } from "@/store/foodLogStore";
import { friendsActions, useFriendsStore } from "@/store/friendsStore";
import { useRemindersStore } from "@/store/remindersStore";
import {
  Badge,
  Button,
  Card,
  DEFAULT_COLOR_THEME,
  Heading,
  Icon,
  Screen,
  Tappable,
  Text,
  TextField,
  getColorTheme,
  radius,
  space,
  themedStyles,
  useAppearance,
  type BadgeTone,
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
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  headerSearchBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  searchBarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  searchField: {
    flex: 1,
  },
  cancelBtn: {
    paddingHorizontal: space.xs,
    paddingVertical: space.sm,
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
  rowHighlighted: {
    backgroundColor: c.primarySoft,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  iconBoxHighlighted: {
    backgroundColor: c.surface,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  rowTitle: {
    flexShrink: 1,
  },
  divider: {
    height: 1,
    backgroundColor: c.border,
    marginLeft: space.lg + 36 + space.md,
  },
  emptyCard: {
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.xl,
    paddingHorizontal: space.lg,
  },
  emptyText: {
    textAlign: "center",
  },
  syncBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  syncBannerWarning: {
    backgroundColor: c.warningBg,
    borderColor: c.warning,
  },
  syncBannerText: {
    flex: 1,
    gap: 2,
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
  badge,
  badgeTone = "primary",
  highlighted,
  onPress,
}: {
  icon: IconName;
  title: string;
  subtitle: string;
  badge?: string;
  badgeTone?: BadgeTone;
  highlighted?: boolean;
  onPress: () => void;
}) {
  const st = useSt();

  return (
    <Tappable
      label={`${title}. ${subtitle}`}
      onPress={onPress}
      style={[st.row, highlighted ? st.rowHighlighted : null]}
    >
      <View style={[st.iconBox, highlighted ? st.iconBoxHighlighted : null]}>
        <Icon name={icon} size={20} color="primary" />
      </View>
      <View style={st.rowText}>
        <View style={st.rowTitleRow}>
          <Text variant="bodyStrong" numberOfLines={1} style={st.rowTitle}>
            {title}
          </Text>
          {badge ? <Badge label={badge} tone={badgeTone} /> : null}
        </View>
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
  const { isOnline } = useNetworkState();
  const friendsState = useFriendsStore();
  const authOwnerId = auth.user?.ownerId ?? null;
  const cachedAiCredits = useSyncExternalStore(
    subscribeAiCreditsCache,
    () => (authOwnerId ? getCachedAiCredits(authOwnerId) : null),
    () => (authOwnerId ? getCachedAiCredits(authOwnerId) : null),
  );
  const versionLabel = resolveAppVersionLabel();
  const weightTrend = useMemo(() => computeWeightTrend(state.weightEntries), [state.weightEntries]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [atScrollTop, setAtScrollTop] = useState(true);
  const isDraggingRef = useRef(false);

  const trimmedQuery = searchQuery.trim();
  const searchMatches = useMemo(() => searchSettings(trimmedQuery), [trimmedQuery]);
  const showSearchResults = searchOpen && trimmedQuery.length > 0;

  const handleScrollBeginDrag = useCallback(() => {
    isDraggingRef.current = true;
  }, []);

  const handleScrollEndDrag = useCallback(() => {
    isDraggingRef.current = false;
  }, []);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offsetY = event.nativeEvent.contentOffset.y;
      setAtScrollTop(offsetY <= 0);
      if (shouldRevealSettingsSearch({ offsetY, isDragging: isDraggingRef.current, alreadyOpen: searchOpen })) {
        setSearchOpen(true);
      }
    },
    [searchOpen],
  );

  const pullDownGesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(Platform.OS !== "ios" && !searchOpen && atScrollTop)
      .activeOffsetY(12)
      .failOffsetX([-20, 20])
      .runOnJS(true)
      .onUpdate((event) => {
        if (shouldRevealSettingsSearch({ pullDeltaY: event.translationY, alreadyOpen: searchOpen })) {
          setSearchOpen(true);
        }
      });
    return Gesture.Simultaneous(pan, Gesture.Native());
  }, [atScrollTop, searchOpen]);

  const handleSearchCancel = useCallback(() => {
    Keyboard.dismiss();
    setSearchQuery("");
    setSearchOpen(false);
  }, []);

  const handleOpenSearchItem = useCallback((item: SettingsSearchItem) => {
    Keyboard.dismiss();
    if (item.action === "open-whats-new") {
      openWhatsNewTour();
      return;
    }
    if (item.route) {
      router.push(item.route);
    }
  }, []);

  const handleSearchSubmit = useCallback(() => {
    const topMatch = searchMatches[0];
    if (topMatch) {
      handleOpenSearchItem(topMatch);
    } else {
      Keyboard.dismiss();
    }
  }, [handleOpenSearchItem, searchMatches]);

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
      void friendsActions.refreshFriends().catch(() => {
        // Non-fatal: fallback subtitle remains visible until next focus or user opens Friends.
      });
    }, [authOwnerId, auth.sessionToken]),
  );

  const aiCreditsSubtitle = (() => {
    if (authOwnerId && auth.sessionToken) {
      if (cachedAiCredits !== null && cachedAiCredits.balance !== null) {
        const unit = cachedAiCredits.balance === 1 ? "credit" : "credits";
        return `${cachedAiCredits.balance} ${unit} remaining`;
      }
      return "View balance & 7-day usage";
    }
    return `Sign in for ${AI_DEFAULT_INITIAL_FREE_CREDITS} free credits`;
  })();

  const friendsBadge =
    auth.sessionToken && friendsState.incomingInvites.length > 0
      ? `${friendsState.incomingInvites.length} ${friendsState.incomingInvites.length === 1 ? "invite" : "invites"}`
      : undefined;

  const friendsSubtitle = (() => {
    if (!auth.sessionToken?.trim()) {
      return "Sign in to add friends";
    }
    const friendCount = friendsState.friends.length;
    const pendingCount = friendsState.incomingInvites.length;
    const parts: string[] = [];
    if (friendCount > 0) {
      parts.push(`${friendCount} ${friendCount === 1 ? "friend" : "friends"}`);
    }
    if (pendingCount > 0) {
      parts.push(`${pendingCount} pending ${pendingCount === 1 ? "invite" : "invites"}`);
    }
    return parts.length > 0 ? parts.join(" · ") : "Add friends & share food logs";
  })();

  const syncDisplay = useMemo(
    () =>
      resolveSyncDisplayState({
        authLoading: auth.loading,
        hasSessionToken: Boolean(auth.sessionToken?.trim()) || hasConfiguredSyncToken(),
        accountLabel: auth.user ? getAuthDisplayLabel(auth.user) : null,
        isOnline,
        syncStatus,
      }),
    [auth.loading, auth.sessionToken, auth.user, isOnline, syncStatus],
  );
  const syncSubtitle = syncDisplay.moreSubtitle;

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
        <View style={st.headerRight}>
          {!searchOpen ? (
            <Tappable label="Search settings" onPress={() => setSearchOpen(true)} style={st.headerSearchBtn}>
              <Icon name="search" size={18} color="textMuted" />
            </Tappable>
          ) : null}
          <Badge label={versionLabel} tone="neutral" />
        </View>
      </View>

      {searchOpen ? (
        <View style={st.searchBarRow}>
          <TextField
            style={st.searchField}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search settings…"
            leadingIcon="search"
            clearable
            autoFocus
            returnKeyType="search"
            onSubmitEditing={handleSearchSubmit}
            accessibilityLabel="Search settings"
          />
          <Tappable label="Cancel settings search" onPress={handleSearchCancel} style={st.cancelBtn}>
            <Text variant="label" color="primaryText">
              Cancel
            </Text>
          </Tappable>
        </View>
      ) : null}

      <GestureDetector gesture={pullDownGesture}>
        <ScrollView
          contentContainerStyle={st.content}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={16}
          onScrollBeginDrag={handleScrollBeginDrag}
          onScrollEndDrag={handleScrollEndDrag}
          onScroll={handleScroll}
        >
          {showSearchResults ? (
            searchMatches.length === 0 ? (
              <Card style={st.emptyCard}>
                <Text variant="body" color="textMuted" style={st.emptyText}>
                  {`No settings matching "${trimmedQuery}"`}
                </Text>
                <Button title="Clear search" variant="secondary" size="sm" onPress={() => setSearchQuery("")} />
              </Card>
            ) : (
              <View style={st.section}>
                <Text variant="caption" color="textMuted" style={st.sectionLabel}>
                  {`MATCHING SETTINGS · ${searchMatches.length}`}
                </Text>
                <Card style={st.groupCard}>
                  {searchMatches.map((item, index) => (
                    <Fragment key={item.id}>
                      {index > 0 ? <View style={st.divider} /> : null}
                      <HubRow
                        icon={item.icon}
                        title={item.title}
                        subtitle={`${item.section} · ${item.description}`}
                        badge={index === 0 ? "↵ Enter" : undefined}
                        highlighted={index === 0}
                        onPress={() => handleOpenSearchItem(item)}
                      />
                    </Fragment>
                  ))}
                </Card>
              </View>
            )
          ) : (
            <>
              {syncDisplay.banner?.showSignInCta ? (
                <Card style={[st.syncBanner, syncDisplay.banner.tone === "warning" ? st.syncBannerWarning : null]}>
                  <View style={st.syncBannerText}>
                    <Text
                      variant="smallStrong"
                      color={syncDisplay.banner.tone === "warning" ? "warning" : "text"}
                      numberOfLines={1}
                    >
                      {syncDisplay.banner.title}
                    </Text>
                    {syncDisplay.banner.detail ? (
                      <Text variant="caption" color="textMuted" numberOfLines={2}>
                        {syncDisplay.banner.detail}
                      </Text>
                    ) : null}
                  </View>
                  <Button
                    title="Sign In"
                    size="sm"
                    variant={syncDisplay.banner.tone === "warning" ? "primary" : "secondary"}
                    onPress={() => router.push("/settings/sync")}
                  />
                </Card>
              ) : null}

              <View style={st.section}>
                <Text variant="caption" color="textMuted" style={st.sectionLabel}>
                  ACCOUNT & SYNC
                </Text>
                <Card style={st.groupCard}>
                  <HubRow
                    icon="cloud"
                    title="Account & Server Sync"
                    subtitle={syncSubtitle}
                    badge={syncDisplay.moreBadge?.label}
                    badgeTone={syncDisplay.moreBadge?.tone}
                    onPress={() => router.push("/settings/sync")}
                  />
                  <View style={st.divider} />
                  <HubRow
                    icon="users"
                    title="Friends"
                    subtitle={friendsSubtitle}
                    badge={friendsBadge}
                    onPress={() => router.push("/settings/friends")}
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
                    title="Optional Trackers"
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

              <View style={st.section}>
                <Text variant="caption" color="textMuted" style={st.sectionLabel}>
                  HELP & SETUP
                </Text>
                <Card style={st.groupCard}>
                  <HubRow
                    icon="sparkle"
                    title="Guided Setup"
                    subtitle="Set up logging, daily target & optional integrations"
                    onPress={() => router.push("/onboarding?replay=1")}
                  />
                  <View style={st.divider} />
                  <HubRow
                    icon="sparkle"
                    title="What's New Tour"
                    subtitle="Replay the guided tour of recent features"
                    onPress={() => openWhatsNewTour()}
                  />
                </Card>
              </View>
            </>
          )}
        </ScrollView>
      </GestureDetector>
    </Screen>
  );
}
