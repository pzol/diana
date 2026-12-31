import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState, Platform, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider as NavigationTheme,
  router,
  usePathname,
  type Theme,
} from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  handleAnalyticsAppStateChange,
  handleAnalyticsWebVisibilityChange,
  initAnalytics,
  setAnalyticsLoggedIn,
  setAnalyticsScreen,
  track,
} from "@/features/analytics";
import { AddFoodSheet } from "@/features/entry/AddFoodSheet";
import { QuickAddMenuHost } from "@/features/entry/QuickAddMenuHost";
import { InAppNotificationBanner } from "@/features/notifications/InAppNotificationBanner";
import {
  AppErrorBoundary,
  handleTelemetryAppStateChange,
  handleTelemetryWebVisibilityChange,
  initTelemetry,
  installGlobalErrorHandlers,
  startScreenNavigation,
} from "@/features/telemetry";
import { WhatsNewModal } from "@/features/whatsNew/WhatsNewModal";
import {
  completePendingAccountWipeIfNeeded,
  getAuthSessionSnapshot,
  hydrateAuthSession,
  useAuthSession,
} from "@/lib/auth/authStore";
import { hydrateCuratedFoodsCache, refreshCuratedFoodsCache } from "@/lib/curatedFoodsCache";
import {
  formatMissingHealthPermissionsPromptBody,
  getMissingHealthPermissionLabels,
  getUnpromptedMissingPermissions,
  mergeDismissedPermissionLabels,
  parseDismissedPermissionLabels,
} from "@/lib/healthConnectState";
import {
  getHealthConnectStatus,
  maybeAutoSyncHealthConnectWeights,
  requestAndSyncHealthConnect,
} from "@/lib/healthConnectSync";
import { subscribeReminderTap } from "@/lib/localReminders";
import { preloadLocalSqliteFoods } from "@/lib/localSqliteFoods";
import { getIsOnline, initNetworkMonitor, subscribeReconnect, useNetworkState } from "@/lib/networkState";
import {
  evaluateFirstRunGate,
  ONBOARDING_STORAGE_KEY,
  parseOnboardingRecord,
  serializeOnboardingRecord,
  shouldSuppressWhatsNew,
} from "@/lib/onboardingState";
import { hydratePrivacyPrefs } from "@/lib/privacyClient";
import { reconcileRemindersNow, scheduleReminderReconciliation } from "@/lib/reminderReconciler";
import { subscribeRemotePushNotifications, syncPushTokenRegistration } from "@/lib/remotePush";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import {
  handleSyncAppStateChange,
  handleSyncOnline,
  handleSyncWebVisibilityChange,
  initMobileSync,
  maybeInitialBackfill,
  pullSyncIfNewer,
} from "@/lib/sync/syncClient";
import { DEFAULT_HEALTH_CONNECT_SYNC_DAYS } from "@/lib/weightSync";
import { useAddFoodModal } from "@/store/addFoodModalStore";
import {
  applyPulledSyncRecords,
  getFoodLogStateSnapshot,
  hydrateFoodLog,
  registerFoodLogReminderReconciler,
  resetDatesToToday,
  syncFoodLogWidget,
} from "@/store/foodLogStore";
import { friendsActions } from "@/store/friendsStore";
import {
  getVisibleBannerNotifications,
  notificationsActions,
  useNotificationsStore,
  useShoppingTabActive,
} from "@/store/notificationsStore";
import { remindersStoreActions } from "@/store/remindersStore";
import { sharedShoppingActions } from "@/store/sharedShoppingStore";
import {
  ConnectivityBanner,
  ThemeProvider,
  useAppFonts,
  useAppearance,
  useColors,
  useScheme,
  type Palette,
  type Scheme,
} from "@/ui";

const HEALTH_PERMISSIONS_PROMPT_DISMISSED_KEY = "diana.healthPermissionsPromptDismissed.v1";

SplashScreen.preventAutoHideAsync().catch(() => {});

export const unstable_settings = { anchor: "(tabs)" };

function navigationTheme(scheme: Scheme, c: Palette): Theme {
  const base = scheme === "dark" ? DarkTheme : DefaultTheme;
  return {
    ...base,
    dark: scheme === "dark",
    colors: {
      ...base.colors,
      primary: c.primary,
      background: c.page,
      card: c.surface,
      text: c.text,
      border: c.border,
      notification: c.primary,
    },
  };
}

function normalizePathnameToScreenId(pathname: string | null | undefined): string {
  const raw = (pathname ?? "/").trim();
  if (!raw || raw === "/" || raw === "/index") return "dashboard";
  if (raw === "/food-log" || raw.startsWith("/food-log/")) return "timeline";
  if (raw === "/plan" || raw.startsWith("/plan/")) return "plan";
  if (raw === "/more" || raw.startsWith("/more/")) return "more";
  if (raw === "/calendar" || raw.startsWith("/calendar/")) return "calendar";
  if (raw === "/goal-plan" || raw.startsWith("/goal-plan/")) return "goal_plan";
  if (raw === "/onboarding" || raw.startsWith("/onboarding/")) return "onboarding";
  if (raw === "/add-food" || raw.startsWith("/add-food/")) return "add_food";
  if (raw.startsWith("/share/")) return "shared_meal";
  if (raw.startsWith("/friends/invite/")) return "friend_invite_accept";
  if (raw === "/settings/sync" || raw.startsWith("/settings/sync/")) return "settings_sync";
  if (raw === "/settings/friends" || raw.startsWith("/settings/friends/")) return "settings_friends";
  if (raw === "/settings/ai-credits" || raw.startsWith("/settings/ai-credits/")) return "settings_ai_credits";
  if (raw === "/settings/weight" || raw.startsWith("/settings/weight/")) return "settings_weight";
  if (raw === "/settings/appearance" || raw.startsWith("/settings/appearance/")) return "settings_appearance";
  if (raw === "/settings/dashboard" || raw.startsWith("/settings/dashboard/")) return "settings_dashboard";
  if (raw === "/settings/preferences" || raw.startsWith("/settings/preferences/")) return "settings_preferences";
  if (raw === "/settings/health-profiles" || raw.startsWith("/settings/health-profiles/")) {
    return "settings_health_profiles";
  }
  if (raw === "/settings/food-database" || raw.startsWith("/settings/food-database/")) return "settings_food_database";
  if (raw === "/settings/data" || raw.startsWith("/settings/data/")) return "settings_data";
  if (raw === "/settings/privacy" || raw.startsWith("/settings/privacy/")) return "settings_privacy";
  if (raw === "/settings/reminders" || raw.startsWith("/settings/reminders/")) return "settings_reminders";
  return "other";
}

function RouteTelemetryTracker() {
  const pathname = usePathname();
  const previousScreenRef = useRef<string | null>(null);

  useEffect(() => {
    const screenId = normalizePathnameToScreenId(pathname);
    const previousScreenId = previousScreenRef.current;
    if (previousScreenId === screenId) return;
    previousScreenRef.current = screenId;

    setAnalyticsScreen(screenId);
    track("screen_view", {
      screen_id: screenId,
      ...(previousScreenId ? { previous_screen_id: previousScreenId } : {}),
    });

    const navSpan = startScreenNavigation(screenId);
    let completed = false;
    let rafId: number | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (completed) return;
      completed = true;
      navSpan.end();
    };

    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(finish);
    } else {
      timeoutId = setTimeout(finish, 0);
    }

    return () => {
      if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
      if (!completed) {
        completed = true;
        navSpan.end({ interrupted: true });
      }
    };
  }, [pathname]);

  return null;
}

function AppStack({ startupHydrated, startupSyncDone }: { startupHydrated: boolean; startupSyncDone: boolean }) {
  const palette = useColors();
  const scheme = useScheme();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const addFoodModal = useAddFoodModal();
  const addFoodModalVisibleRef = useRef(addFoodModal.visible);
  const auth = useAuthSession();
  const { bannerPhase } = useNetworkState();
  const notificationsState = useNotificationsStore();
  const shoppingTabActive = useShoppingTabActive();
  const navTheme = useMemo(() => navigationTheme(scheme, palette), [scheme, palette]);

  const [onboardingGateChecked, setOnboardingGateChecked] = useState(false);
  const [onboardingRedirectPending, setOnboardingRedirectPending] = useState(false);
  const onboardingGateStartedRef = useRef(false);
  const [whatsNewSettled, setWhatsNewSettled] = useState(false);
  const healthPermPromptCheckedRef = useRef(false);
  const handleWhatsNewSettled = useCallback(() => {
    setWhatsNewSettled(true);
  }, []);

  const isOnboardingRoute = pathname === "/onboarding" || pathname?.startsWith("/onboarding/") === true;

  if (isOnboardingRoute && onboardingRedirectPending) {
    setOnboardingRedirectPending(false);
  }

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    addFoodModalVisibleRef.current = addFoodModal.visible;
  }, [addFoodModal.visible]);

  useEffect(() => {
    if (!startupHydrated || onboardingGateStartedRef.current) return;
    onboardingGateStartedRef.current = true;

    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(ONBOARDING_STORAGE_KEY);
        const snap = getFoodLogStateSnapshot();
        const decision = evaluateFirstRunGate({
          storedRecord: parseOnboardingRecord(raw),
          entryCount: snap.entries.length,
          weightEntryCount: snap.weightEntries.length,
          hasGoalPlan: Boolean(snap.goalPlan),
          hasSignedInUser: Boolean(getAuthSessionSnapshot().user),
          pathname: pathnameRef.current,
        });
        if (decision === "stamp-existing") {
          void AsyncStorage.setItem(ONBOARDING_STORAGE_KEY, serializeOnboardingRecord("existing-user")).catch(() => {});
        } else if (decision === "onboarding" && !addFoodModalVisibleRef.current) {
          setOnboardingRedirectPending(true);
          router.replace("/onboarding");
        }
      } catch {
        // Non-fatal: never block startup if onboarding storage check fails.
      } finally {
        setOnboardingGateChecked(true);
      }
    })();
  }, [startupHydrated]);

  const whatsNewSuppressed = shouldSuppressWhatsNew({
    onboardingGateChecked,
    onboardingRedirectPending,
    pathname,
  });

  useEffect(() => {
    if (
      !startupSyncDone ||
      !onboardingGateChecked ||
      onboardingRedirectPending ||
      isOnboardingRoute ||
      !whatsNewSettled ||
      healthPermPromptCheckedRef.current
    ) {
      return;
    }
    if (Platform.OS !== "android" && Platform.OS !== "ios") return;
    healthPermPromptCheckedRef.current = true;

    void (async () => {
      try {
        const status = await getHealthConnectStatus();
        const isConnected = getFoodLogStateSnapshot().healthConnectEnabled || status.permissions.read;
        if (!isConnected) return;
        const isIos = Platform.OS === "ios";
        const missing = getMissingHealthPermissionLabels(status, isIos);
        if (missing.length === 0) return;

        const dismissed = parseDismissedPermissionLabels(
          await AsyncStorage.getItem(HEALTH_PERMISSIONS_PROMPT_DISMISSED_KEY),
        );
        const unprompted = getUnpromptedMissingPermissions(missing, dismissed);
        if (unprompted.length === 0) return;

        const markDismissed = () => {
          const nextDismissed = mergeDismissedPermissionLabels(dismissed, unprompted);
          void AsyncStorage.setItem(HEALTH_PERMISSIONS_PROMPT_DISMISSED_KEY, JSON.stringify(nextDismissed)).catch(
            () => {},
          );
        };

        const platformLabel = isIos ? "Apple Health" : "Health Connect";
        Alert.alert(
          `Add ${platformLabel} Permissions`,
          formatMissingHealthPermissionsPromptBody(unprompted, platformLabel),
          [
            {
              text: "Not Now",
              style: "cancel",
              onPress: markDismissed,
            },
            {
              text: "Add Permissions",
              onPress: () => {
                markDismissed();
                void requestAndSyncHealthConnect(DEFAULT_HEALTH_CONNECT_SYNC_DAYS).catch(() => {});
              },
            },
          ],
        );
      } catch {
        // Non-fatal: skip startup permission prompt if status or storage check fails.
      }
    })();
  }, [startupSyncDone, onboardingGateChecked, onboardingRedirectPending, isOnboardingRoute, whatsNewSettled]);

  const hasNotificationBanner =
    Boolean(auth.sessionToken?.trim()) &&
    getVisibleBannerNotifications(notificationsState, pathname, shoppingTabActive).length > 0;
  const topBannerVisible = bannerPhase !== "hidden" || hasNotificationBanner;
  const childInsets = useMemo(() => (topBannerVisible ? { ...insets, top: 0 } : insets), [topBannerVisible, insets]);

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(palette.page).catch(() => {});
  }, [palette.page]);

  return (
    <>
      <StatusBar
        style={bannerPhase !== "hidden" ? (scheme === "dark" ? "dark" : "light") : scheme === "dark" ? "light" : "dark"}
      />
      <NavigationTheme value={navTheme}>
        <RouteTelemetryTracker />
        <View style={{ flex: 1, backgroundColor: palette.page }}>
          <ConnectivityBanner />
          <InAppNotificationBanner />
          <SafeAreaInsetsContext.Provider value={childInsets}>
            <View style={{ flex: 1 }}>
              <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="onboarding" options={{ gestureEnabled: false }} />
                <Stack.Screen name="calendar" />
                <Stack.Screen name="goal-plan" />
                <Stack.Screen name="add-food" options={{ animation: "none" }} />
                <Stack.Screen name="share/[shareId]" />
                <Stack.Screen name="friends/invite/[token]" />
                <Stack.Screen name="settings/sync" />
                <Stack.Screen name="settings/friends" />
                <Stack.Screen name="settings/ai-credits" />
                <Stack.Screen name="settings/weight" />
                <Stack.Screen name="settings/appearance" />
                <Stack.Screen name="settings/dashboard" />
                <Stack.Screen name="settings/preferences" />
                <Stack.Screen name="settings/health-profiles" />
                <Stack.Screen name="settings/food-database" />
                <Stack.Screen name="settings/data" />
                <Stack.Screen name="settings/privacy" />
                <Stack.Screen name="settings/reminders" />
              </Stack>
            </View>
          </SafeAreaInsetsContext.Provider>
        </View>
      </NavigationTheme>
      <AddFoodSheet />
      <QuickAddMenuHost />
      <WhatsNewModal suppressed={whatsNewSuppressed} onSettled={handleWhatsNewSettled} />
    </>
  );
}

export default function RootLayout() {
  const fontsReady = useAppFonts();
  const { loading: appearanceLoading } = useAppearance();
  const authSession = useAuthSession();
  const { isOnline } = useNetworkState();
  const [startupHydrated, setStartupHydrated] = useState(false);
  const [startupSyncDone, setStartupSyncDone] = useState(false);

  useEffect(() => {
    setAnalyticsLoggedIn(Boolean(authSession.user));
  }, [authSession.user]);

  useEffect(() => {
    const token = authSession.sessionToken?.trim() ?? "";
    if (!token || !isOnline) return;

    if (AppState.currentState === "active") {
      void notificationsActions.refresh();
    }
    void syncPushTokenRegistration();

    const intervalId = setInterval(() => {
      if (AppState.currentState === "active" && getIsOnline()) {
        void notificationsActions.refresh();
      }
    }, 30_000);

    return () => {
      clearInterval(intervalId);
    };
  }, [authSession.sessionToken, isOnline]);

  useEffect(() => {
    const uninstallGlobalErrors = installGlobalErrorHandlers();
    const stopNetworkMonitor = initNetworkMonitor();
    registerFoodLogReminderReconciler(scheduleReminderReconciliation);
    void (async () => {
      await hydratePrivacyPrefs();
      await initAnalytics();
      await initTelemetry();
      track("app_open", { source: "icon" });
    })();

    resetDatesToToday();
    let startupHydrated = false;
    const stopReconnectListener = subscribeReconnect(() => {
      if (!startupHydrated) return;
      void handleSyncOnline(applyPulledSyncRecords);
      void refreshCuratedFoodsCache({ onlineEnabled: getFoodLogStateSnapshot().onlineFoodDbEnabled });
      void syncPushTokenRegistration();
    });
    void (async () => {
      try {
        try {
          await completePendingAccountWipeIfNeeded();
        } catch {
          // Leave pending wipe flag set and skip sync/backfill so deleted data is never re-uploaded.
          return;
        }
        await hydrateAuthSession();
        await initMobileSync();
        await Promise.all([hydrateFoodLog(), remindersStoreActions.hydrate(), hydrateCuratedFoodsCache()]);
        startupHydrated = true;
      } finally {
        setStartupHydrated(true);
      }
      void refreshCuratedFoodsCache({ onlineEnabled: getFoodLogStateSnapshot().onlineFoodDbEnabled });
      const forceFullPull = getFoodLogStateSnapshot().entries.length === 0;
      const healthSyncPromise = maybeAutoSyncHealthConnectWeights();
      await Promise.allSettled([
        pullSyncIfNewer(applyPulledSyncRecords, {
          force: true,
          ...(forceFullPull ? { forceFullPull: true } : {}),
        }),
        healthSyncPromise,
      ]);
      void maybeInitialBackfill(getFoodLogStateSnapshot);
      void reconcileRemindersNow(getFoodLogStateSnapshot());
      setStartupSyncDone(true);
    })();
    preloadLocalSqliteFoods();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active" || nextState === "background" || nextState === "inactive") {
        handleSyncAppStateChange(nextState);
        if (Platform.OS !== "web") {
          handleAnalyticsAppStateChange(nextState);
          handleTelemetryAppStateChange(nextState);
        }
      }
      if (nextState === "active") {
        resetDatesToToday();
        syncFoodLogWidget();
        if (startupHydrated) {
          void reconcileRemindersNow(getFoodLogStateSnapshot());
          void maybeAutoSyncHealthConnectWeights({ assumeActive: true });
          void syncPushTokenRegistration();
        }
        void pullSyncIfNewer(applyPulledSyncRecords);
        void refreshCuratedFoodsCache({ onlineEnabled: getFoodLogStateSnapshot().onlineFoodDbEnabled });
        void notificationsActions.refresh();
      }
    });
    let removeWebVisibility: (() => void) | undefined;
    if (Platform.OS === "web" && typeof document !== "undefined") {
      const onVisibilityChange = () => {
        const hidden = document.visibilityState === "hidden";
        handleSyncWebVisibilityChange(hidden);
        handleAnalyticsWebVisibilityChange(hidden);
        handleTelemetryWebVisibilityChange(hidden);
        if (!hidden) {
          void refreshCuratedFoodsCache({ onlineEnabled: getFoodLogStateSnapshot().onlineFoodDbEnabled });
          void notificationsActions.refresh();
        }
      };
      document.addEventListener("visibilitychange", onVisibilityChange);
      removeWebVisibility = () => {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      };
    }
    return () => {
      registerFoodLogReminderReconciler(null);
      sub.remove();
      removeWebVisibility?.();
      stopReconnectListener();
      stopNetworkMonitor();
      uninstallGlobalErrors();
    };
  }, []);

  const ready = fontsReady && !appearanceLoading;
  const authReady = !authSession.loading;

  useEffect(() => {
    if (!ready) return;
    return subscribeReminderTap((route) => {
      resetDatesToToday();
      if (route === "/?openWeeklyReview=1") {
        router.navigate({ pathname: "/", params: { openWeeklyReview: "1" } });
      } else {
        router.navigate(route);
      }
    });
  }, [ready]);

  useEffect(() => {
    if (!ready || !authReady) return;
    const refreshSharedShoppingIfSignedIn = () => {
      const session = getAuthSessionSnapshot();
      const token = session.sessionToken?.trim() ?? "";
      const ownerId = session.user?.ownerId?.trim() ?? "";
      if (!token || !ownerId) return;
      void sharedShoppingActions.refresh({
        apiUrl: getSyncApiUrl(),
        bearerToken: token,
        currentOwnerId: ownerId,
        ...(session.user?.name ? { currentUserName: session.user.name } : {}),
      });
    };

    return subscribeRemotePushNotifications({
      onForegroundReceive: (payload) => {
        void notificationsActions.refresh({ force: true });
        if (payload.kind === "friend_invite") {
          void friendsActions.refreshFriends();
        } else if (payload.kind === "shopping_list_invite") {
          refreshSharedShoppingIfSignedIn();
        }
      },
      onTap: (tap) => {
        resetDatesToToday();
        switch (tap.kind) {
          case "friend_invite":
            void friendsActions.refreshFriends();
            void notificationsActions.refresh({ force: true });
            router.push(tap.route);
            break;
          case "shopping_list_invite":
            refreshSharedShoppingIfSignedIn();
            void notificationsActions.refresh({ force: true });
            router.navigate({
              pathname: tap.route,
              params: {
                ...(tap.openShoppingTab ? { tab: "shopping" } : {}),
                ts: String(Date.now()),
              },
            });
            break;
          case "meal_share":
            if (tap.notificationId) {
              void notificationsActions.dismissOnServer(tap.notificationId);
            }
            void notificationsActions.refresh({ force: true });
            router.push(tap.route);
            break;
        }
      },
    });
  }, [ready, authReady]);

  useEffect(() => {
    if (ready) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [ready]);

  if (!ready) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider>
        <AppErrorBoundary>
          <AppStack startupHydrated={startupHydrated} startupSyncDone={startupSyncDone} />
        </AppErrorBoundary>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
