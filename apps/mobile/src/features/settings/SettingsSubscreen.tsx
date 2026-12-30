import type { ComponentProps, ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import { Heading, IconButton, Screen, space, themedStyles } from "@/ui";

const useSt = themedStyles((c) => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  title: {
    flex: 1,
  },
  content: {
    padding: space.lg,
    paddingBottom: space.xxxl,
    gap: space.lg,
  },
}));

export function SettingsSubscreen({
  title,
  right,
  fallbackHref = "/more",
  scrollEnabled = true,
  refreshControl,
  children,
}: {
  title: string;
  right?: ReactNode;
  fallbackHref?: "/" | "/more";
  scrollEnabled?: boolean;
  refreshControl?: ComponentProps<typeof ScrollView>["refreshControl"];
  children: ReactNode;
}) {
  const st = useSt();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.navigate(fallbackHref);
    }
  };

  return (
    <Screen>
      <View style={st.header}>
        <IconButton icon="chevronLeft" label="Back" onPress={handleBack} />
        <Heading level={2} numberOfLines={1} style={st.title}>
          {title}
        </Heading>
        {right ?? null}
      </View>
      <ScrollView
        scrollEnabled={scrollEnabled}
        refreshControl={refreshControl}
        contentContainerStyle={st.content}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </Screen>
  );
}
