import type { ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IconButton } from "./Button";
import { Heading, Text } from "./Text";
import { themedStyles } from "./theme";
import { layout, radius, space } from "./tokens";

const useSt = themedStyles((c) => ({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: c.overlay,
  },
  fullRoot: {
    flex: 1,
    backgroundColor: c.page,
  },
  dismissArea: {
    flex: 1,
  },
  container: {
    backgroundColor: c.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: c.border,
    maxHeight: "92%",
    width: "100%",
    ...(Platform.OS === "web" ? { maxWidth: layout.maxContent } : {}),
    alignSelf: "center",
    overflow: "hidden",
  },
  fullContainer: {
    flex: 1,
    backgroundColor: c.page,
    width: "100%",
    ...(Platform.OS === "web" ? { maxWidth: layout.maxContent } : {}),
    alignSelf: "center",
  },
  handleRow: {
    alignItems: "center",
    paddingTop: space.sm,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: c.borderStrong,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
    gap: space.sm,
  },
  headerText: {
    flex: 1,
  },
  body: {
    flexShrink: 1,
  },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: c.surface,
  },
}));

export function Sheet({
  visible,
  onClose,
  title,
  subtitle,
  variant = "bottom",
  headerRight,
  footer,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  variant?: "bottom" | "full";
  headerRight?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const st = useSt();
  const insets = useSafeAreaInsets();

  if (!visible) return null;

  if (variant === "full") {
    return (
      <Modal
        visible
        animationType="slide"
        presentationStyle="pageSheet"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={onClose}
      >
        <KeyboardAvoidingView style={st.fullRoot} behavior="padding">
          <View
            testID={footer ? "diana-full-sheet-footered" : "diana-full-sheet"}
            style={[st.fullContainer, { paddingTop: Platform.OS === "ios" ? space.sm : insets.top }]}
          >
            <View style={st.header}>
              <View style={st.headerText}>
                <Heading level={2} numberOfLines={1}>
                  {title}
                </Heading>
                {subtitle ? (
                  <Text variant="small" color="textMuted" numberOfLines={1}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
              {headerRight}
              <IconButton icon="close" label="Close" onPress={onClose} />
            </View>
            <View style={{ flex: 1 }}>{children}</View>
            {footer ? (
              <View
                testID="diana-sheet-footer"
                style={[st.footer, { paddingBottom: Math.max(insets.bottom, space.md) }]}
              >
                {footer}
              </View>
            ) : null}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  }

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView testID="diana-sheet-backdrop" style={st.backdrop} behavior="padding">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss sheet"
          style={st.dismissArea}
          onPress={onClose}
        />
        <View
          testID={footer ? "diana-bottom-sheet-footered" : "diana-bottom-sheet"}
          style={[st.container, { paddingBottom: footer ? 0 : Math.max(insets.bottom, space.lg) }]}
        >
          <View style={st.handleRow}>
            <View style={st.handle} />
          </View>
          <View style={st.header}>
            <View style={st.headerText}>
              <Heading level={2} numberOfLines={1}>
                {title}
              </Heading>
              {subtitle ? (
                <Text variant="small" color="textMuted" numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            {headerRight}
            <IconButton icon="close" label="Close" onPress={onClose} />
          </View>
          <View style={st.body}>{children}</View>
          {footer ? (
            <View testID="diana-sheet-footer" style={[st.footer, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
              {footer}
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
