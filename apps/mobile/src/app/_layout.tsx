import { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme, type Theme } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { AddFoodHost } from "@/features/entry/AddFoodHost";
import { maybeAutoSyncHealthConnectWeights } from "@/lib/healthConnectSync";
import { preloadLocalSqliteFoods } from "@/lib/localSqliteFoods";
import { hydrateFoodLog, resetDatesToToday, syncFoodLogWidget } from "@/store/foodLogStore";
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
          <Stack.Screen name="add-food" options={{ animation: "none" }} />
        </Stack>
      </NavigationTheme>
      <AddFoodHost />
    </>
  );
}

export default function RootLayout() {
  const fontsReady = useAppFonts();
  const { loading: appearanceLoading } = useAppearance();

  useEffect(() => {
    resetDatesToToday();
    void hydrateFoodLog().then(() => maybeAutoSyncHealthConnectWeights());
    preloadLocalSqliteFoods();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        resetDatesToToday();
        syncFoodLogWidget();
        void maybeAutoSyncHealthConnectWeights();
      }
    });
    return () => {
      sub.remove();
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
