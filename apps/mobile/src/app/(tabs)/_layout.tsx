import { Platform, View } from "react-native";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { Tabs, type BottomTabBarProps } from "expo-router/js-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MealMedalsHost } from "@/features/medals/MealMedalsHost";
import { openAddFoodModal } from "@/store/addFoodModalStore";
import { getTabBadgeCounts, useNotificationsStore } from "@/store/notificationsStore";
import { openQuickAddMenu } from "@/store/quickAddMenuStore";
import {
  Icon,
  Tappable,
  Text,
  fontFamily,
  fontScaleCap,
  layout,
  radius,
  space,
  themedStyles,
  type IconName,
} from "@/ui";

const useSt = themedStyles((c) => ({
  outer: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: c.surface,
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    width: "100%",
    ...(Platform.OS === "web" ? { maxWidth: layout.maxContent } : {}),
    alignSelf: "center",
    paddingHorizontal: space.xs,
    paddingTop: space.xs,
    minHeight: 62,
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    minHeight: 48,
    paddingVertical: 4,
  },
  iconWrap: {
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    top: -4,
    right: -10,
    minWidth: 16,
    height: 16,
    borderRadius: radius.pill,
    paddingHorizontal: 4,
    backgroundColor: c.primary,
    borderWidth: 1.5,
    borderColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    fontFamily: fontFamily.bold,
    fontSize: 10,
    lineHeight: 12,
  },
  addSlot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 2,
  },
  addButton: {
    width: 52,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: c.primary,
    alignItems: "center",
    justifyContent: "center",
    elevation: 3,
  },
}));

function DianaTabBar({ state }: BottomTabBarProps) {
  const st = useSt();
  const insets = useSafeAreaInsets();
  const notificationsState = useNotificationsStore();
  const { moreCount, planCount } = getTabBadgeCounts(notificationsState);
  const activeRoute = state.routes[state.index]?.name ?? "index";

  const renderTab = (
    name: "index" | "food-log" | "plan" | "more",
    href: "/" | "/food-log" | "/plan" | "/more",
    label: string,
    icon: IconName,
    badgeCount = 0,
  ) => {
    const focused = activeRoute === name;
    const badgeLabel = badgeCount > 9 ? "9+" : String(badgeCount);
    return (
      <Tappable
        key={name}
        label={badgeCount > 0 ? `${label}, ${badgeCount} pending` : label}
        selected={focused}
        onPress={() => {
          if (!focused) router.navigate(href);
        }}
        style={st.tabItem}
      >
        <View style={st.iconWrap}>
          <Icon name={icon} size={23} color={focused ? "primary" : "textMuted"} />
          {badgeCount > 0 ? (
            <View style={st.badge}>
              <Text color="onPrimary" style={st.badgeText} maxFontSizeMultiplier={1} numberOfLines={1}>
                {badgeLabel}
              </Text>
            </View>
          ) : null}
        </View>
        <Text
          variant="tab"
          color={focused ? "primary" : "textMuted"}
          maxFontSizeMultiplier={fontScaleCap.control}
          numberOfLines={1}
        >
          {label}
        </Text>
      </Tappable>
    );
  };

  return (
    <View nativeID="diana-tab-bar" style={[st.outer, { paddingBottom: Math.max(insets.bottom, space.xs) }]}>
      <View style={st.bar}>
        {renderTab("index", "/", "Dashboard", "dashboard")}
        {renderTab("food-log", "/food-log", "Food Log", "timeline")}

        <View style={st.addSlot}>
          <Tappable
            label="Add food"
            hint="Hold to open menu for all addable items"
            onPress={() => openAddFoodModal()}
            onLongPress={() => {
              if (Platform.OS !== "web") {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              }
              openQuickAddMenu();
            }}
            style={st.addButton}
          >
            <Icon name="plus" size={28} color="onPrimary" />
          </Tappable>
        </View>

        {renderTab("plan", "/plan", "Prep", "plan", planCount)}
        {renderTab("more", "/more", "More", "dots", moreCount)}
      </View>
    </View>
  );
}

const renderTabBar = (props: BottomTabBarProps) => <DianaTabBar {...props} />;

export default function TabsLayout() {
  return (
    <>
      <Tabs tabBar={renderTabBar} screenOptions={{ headerShown: false }}>
        <Tabs.Screen name="index" options={{ title: "Dashboard" }} />
        <Tabs.Screen name="food-log" options={{ title: "Food Log" }} />
        <Tabs.Screen name="plan" options={{ title: "Prep" }} />
        <Tabs.Screen name="more" options={{ title: "More" }} />
      </Tabs>
      <MealMedalsHost />
    </>
  );
}
