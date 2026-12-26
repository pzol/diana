import { useEffect, useState, type ReactNode } from "react";
import { Dimensions, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IconButton } from "./Button";
import { Heading, Text } from "./Text";
import { themedStyles } from "./theme";
import { layout, radius, space } from "./tokens";

function readWebVisualViewport(): { height: number; offsetTop: number } | null {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  const vv = window.visualViewport;
  if (!vv || vv.height <= 0) return null;
  return { height: Math.round(vv.height), offsetTop: Math.round(vv.offsetTop) };
}

/**
 * Keeps full-screen web/PWA modal sheets pinned to the active visual viewport
 * so opening the soft keyboard on iOS Safari / Android Chrome resizes the sheet
 * instead of panning the header and top search results off the top of the screen.
 */
function useWebVisualViewport(enabled: boolean): { height: number; offsetTop: number } | null {
  const [vp, setVp] = useState<{ height: number; offsetTop: number } | null>(() =>
    enabled ? readWebVisualViewport() : null,
  );

  useEffect(() => {
    if (!enabled || Platform.OS !== "web" || typeof window === "undefined") return;
    const vv = window.visualViewport;
    if (!vv) return;

    const sync = () => {
      const next = readWebVisualViewport();
      if (!next) return;
      setVp((prev) => (prev && prev.height === next.height && prev.offsetTop === next.offsetTop ? prev : next));
    };

    const raf = window.requestAnimationFrame(sync);
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    window.addEventListener("resize", sync);
    return () => {
      window.cancelAnimationFrame(raf);
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
    };
  }, [enabled]);

  return enabled && Platform.OS === "web" ? vp : null;
}

/**
 * Tracks the active iOS keyboard height directly from UIKit keyboard notifications.
 * Inside a React Native <Modal>, KeyboardAvoidingView frequently under-pads when
 * autoFocus fires during the modal slide-in animation or under pageSheet presentation.
 */
function useIosKeyboardHeight(enabled: boolean): number {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    if (!enabled || Platform.OS !== "ios") return;

    const computeOverlap = (screenY: number, fallbackHeight: number) => {
      const winH = Dimensions.get("window").height;
      if (winH > 0 && screenY > 0) {
        return Math.max(0, Math.round(winH - screenY));
      }
      return Math.max(0, Math.round(fallbackHeight));
    };

    const onShow = Keyboard.addListener("keyboardWillShow", (e) => {
      setHeight(computeOverlap(e.endCoordinates.screenY, e.endCoordinates.height));
    });
    const onChange = Keyboard.addListener("keyboardWillChangeFrame", (e) => {
      setHeight(computeOverlap(e.endCoordinates.screenY, e.endCoordinates.height));
    });
    const onHide = Keyboard.addListener("keyboardWillHide", () => {
      setHeight(0);
    });

    return () => {
      onShow.remove();
      onChange.remove();
      onHide.remove();
    };
  }, [enabled]);

  return enabled && Platform.OS === "ios" ? height : 0;
}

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
    minHeight: 0,
    overflow: "hidden",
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
  const webVp = useWebVisualViewport(visible && variant === "full");
  const iosKeyboardHeight = useIosKeyboardHeight(visible && variant === "full");

  if (!visible) return null;

  if (variant === "full") {
    const isIos = Platform.OS === "ios";
    const fullContent = (
      <View
        testID={footer ? "diana-full-sheet-footered" : "diana-full-sheet"}
        style={[st.fullContainer, { paddingTop: insets.top }]}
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
        <View style={{ flex: 1, minHeight: 0 }}>{children}</View>
        {footer ? (
          <View
            testID="diana-sheet-footer"
            style={[
              st.footer,
              { paddingBottom: isIos && iosKeyboardHeight > 0 ? space.sm : Math.max(insets.bottom, space.md) },
            ]}
          >
            {footer}
          </View>
        ) : null}
      </View>
    );

    return (
      <Modal
        visible
        animationType="slide"
        presentationStyle={isIos ? "fullScreen" : "pageSheet"}
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={onClose}
      >
        <View style={[st.fullRoot, isIos && iosKeyboardHeight > 0 ? { paddingBottom: iosKeyboardHeight } : null]}>
          {isIos ? (
            fullContent
          ) : (
            <KeyboardAvoidingView
              style={
                webVp
                  ? {
                      position: "absolute",
                      top: webVp.offsetTop,
                      left: 0,
                      right: 0,
                      height: webVp.height,
                      overflow: "hidden",
                    }
                  : st.fullRoot
              }
              behavior="padding"
            >
              {fullContent}
            </KeyboardAvoidingView>
          )}
        </View>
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
