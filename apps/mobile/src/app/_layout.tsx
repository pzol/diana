import { useEffect, useMemo } from "react";
import { AppState, Platform } from "react-native";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme, type Theme } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { AddFoodSheet } from "@/features/entry/AddFoodSheet";
import { WhatsNewModal } from "@/features/whatsNew/WhatsNewModal";
import { completePendingAccountWipeIfNeeded, hydrateAuthSession } from "@/lib/auth/authStore";
import { maybeAutoSyncHealthConnectWeights } from "@/lib/healthConnectSync";
import { preloadLocalSqliteFoods } from "@/lib/localSqliteFoods";
import {
  handleSyncAppStateChange,
  handleSyncWebVisibilityChange,
  initMobileSync,
  maybeInitialBackfill,
  pullSyncIfNewer,
} from "@/lib/sync/syncClient";
import {
  applyPulledSyncRecords,
  getFoodLogStateSnapshot,
  hydrateFoodLog,
  resetDatesToToday,
  syncFoodLogWidget,
} from "@/store/foodLogStore";
import { ThemeProvider, useAppFonts, useAppearance, useColors, useScheme, type Palette, type Scheme } from "@/ui";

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

function AppStack() {
  const palette = useColors();
  const scheme = useScheme();
  const navTheme = useMemo(() => navigationTheme(scheme, palette), [scheme, palette]);

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(palette.page).catch(() => {});
  }, [palette.page]);

  return (
    <>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <NavigationTheme value={navTheme}>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="calendar" />
          <Stack.Screen name="goal-plan" />
          <Stack.Screen name="add-food" options={{ animation: "none" }} />
          <Stack.Screen name="share/[shareId]" />
          <Stack.Screen name="settings/sync" />
          <Stack.Screen name="settings/weight" />
          <Stack.Screen name="settings/appearance" />
          <Stack.Screen name="settings/food-database" />
          <Stack.Screen name="settings/data" />
        </Stack>
      </NavigationTheme>
      <AddFoodSheet />
      <WhatsNewModal />
    </>
  );
}

export default function RootLayout() {
  const fontsReady = useAppFonts();
  const { loading: appearanceLoading } = useAppearance();

  useEffect(() => {
    resetDatesToToday();
    void (async () => {
      try {
        await completePendingAccountWipeIfNeeded();
      } catch {
        // Leave pending wipe flag set and skip sync/backfill so deleted data is never re-uploaded.
        return;
      }
      await hydrateAuthSession();
      await initMobileSync();
      await hydrateFoodLog();
      const forceFullPull = getFoodLogStateSnapshot().entries.length === 0;
      await pullSyncIfNewer(applyPulledSyncRecords, {
        force: true,
        ...(forceFullPull ? { forceFullPull: true } : {}),
      });
      void maybeInitialBackfill(getFoodLogStateSnapshot);
      await maybeAutoSyncHealthConnectWeights();
    })();
    preloadLocalSqliteFoods();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active" || nextState === "background" || nextState === "inactive") {
        handleSyncAppStateChange(nextState);
      }
      if (nextState === "active") {
        resetDatesToToday();
        syncFoodLogWidget();
        void pullSyncIfNewer(applyPulledSyncRecords);
        void maybeAutoSyncHealthConnectWeights();
      }
    });
    let removeWebVisibility: (() => void) | undefined;
    if (Platform.OS === "web" && typeof document !== "undefined") {
      const onVisibilityChange = () => {
        handleSyncWebVisibilityChange(document.visibilityState === "hidden");
      };
      document.addEventListener("visibilitychange", onVisibilityChange);
      removeWebVisibility = () => {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      };
    }
    return () => {
      sub.remove();
      removeWebVisibility?.();
    };
  }, []);

  const ready = fontsReady && !appearanceLoading;

  useEffect(() => {
    if (ready) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [ready]);

  if (!ready) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider>
        <AppStack />
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
