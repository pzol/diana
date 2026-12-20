import { Platform, View } from "react-native";
import { router } from "expo-router";
import { Tabs, type BottomTabBarProps } from "expo-router/js-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { openAddFoodModal } from "@/store/addFoodModalStore";
import { Icon, Tappable, Text, fontScaleCap, layout, radius, space, themedStyles, type IconName } from "@/ui";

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
  const activeRoute = state.routes[state.index]?.name ?? "index";

  const renderTab = (
    name: "index" | "food-log" | "plan" | "more",
    href: "/" | "/food-log" | "/plan" | "/more",
    label: string,
    icon: IconName,
  ) => {
    const focused = activeRoute === name;
    return (
      <Tappable
        key={name}
        label={label}
        selected={focused}
        onPress={() => {
          if (!focused) router.navigate(href);
        }}
        style={st.tabItem}
      >
        <Icon name={icon} size={23} color={focused ? "primary" : "textMuted"} />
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
          <Tappable label="Add food" onPress={() => openAddFoodModal()} style={st.addButton}>
            <Icon name="plus" size={28} color="onPrimary" />
          </Tappable>
        </View>

        {renderTab("plan", "/plan", "Plan", "plan")}
        {renderTab("more", "/more", "More", "dots")}
      </View>
    </View>
  );
}

const renderTabBar = (props: BottomTabBarProps) => <DianaTabBar {...props} />;

export default function TabsLayout() {
  return (
    <Tabs tabBar={renderTabBar} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: "Dashboard" }} />
      <Tabs.Screen name="food-log" options={{ title: "Food Log" }} />
      <Tabs.Screen name="plan" options={{ title: "Plan" }} />
      <Tabs.Screen name="more" options={{ title: "More" }} />
    </Tabs>
  );
}
