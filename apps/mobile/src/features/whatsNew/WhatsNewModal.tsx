import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, ScrollView, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import {
  parseStoredBuildNumber,
  shouldShowWhatsNew,
  WHATS_NEW_STORAGE_KEY,
  type WhatsNewPayload,
} from "@/lib/whatsNew";
import { useAddFoodModal } from "@/store/addFoodModalStore";
import { Badge, Button, Sheet, Text, themedStyles } from "@/ui";
import { space } from "@/ui/tokens";

function readWhatsNewFromConfig(): WhatsNewPayload | null {
  const extra = Constants.expoConfig?.extra as
    { build?: unknown; whatsNew?: { build?: unknown; items?: unknown } } | undefined;
  const raw = extra?.whatsNew;
  const build = Number(raw?.build ?? extra?.build);
  const items = Array.isArray(raw?.items)
    ? raw.items.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    : [];
  if (!Number.isInteger(build) || build <= 0 || items.length === 0) {
    return null;
  }
  return { build, items };
}

const useSt = themedStyles((c) => ({
  scroll: {
    maxHeight: 360,
  },
  list: {
    gap: space.md,
    paddingBottom: space.sm,
  },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: c.primary,
    marginTop: 7,
  },
  itemText: {
    flex: 1,
  },
}));

export function WhatsNewModal({ onSettled }: { onSettled?: () => void } = {}) {
  const st = useSt();
  const addFoodModal = useAddFoodModal();
  const [payload] = useState<WhatsNewPayload | null>(() => readWhatsNewFromConfig());
  const [visible, setVisible] = useState(false);
  const settledRef = useRef(false);
  const onSettledRef = useRef(onSettled);
  useEffect(() => {
    onSettledRef.current = onSettled;
  }, [onSettled]);
  const appVersion = Constants.expoConfig?.version ?? "1.0.0";

  const notifySettled = useCallback((delayMs = 0) => {
    if (settledRef.current) return;
    settledRef.current = true;
    if (delayMs > 0) {
      setTimeout(() => {
        onSettledRef.current?.();
      }, delayMs);
    } else {
      onSettledRef.current?.();
    }
  }, []);

  useEffect(() => {
    if (!payload) {
      notifySettled();
      return;
    }
    let cancelled = false;
    AsyncStorage.getItem(WHATS_NEW_STORAGE_KEY)
      .then((raw) => {
        if (cancelled) return;
        const lastSeen = parseStoredBuildNumber(raw);
        if (shouldShowWhatsNew(payload.build, lastSeen, payload.items)) {
          setVisible(true);
        } else {
          notifySettled();
        }
      })
      .catch(() => {
        // Ignore storage read failures so startup is never blocked.
        if (!cancelled) notifySettled();
      });
    return () => {
      cancelled = true;
    };
  }, [notifySettled, payload]);

  const handleDismiss = useCallback(() => {
    setVisible(false);
    if (payload) {
      AsyncStorage.setItem(WHATS_NEW_STORAGE_KEY, String(payload.build)).catch(() => {});
    }
    // Let iOS finish dismissing the native Modal before any startup Alert presents.
    notifySettled(Platform.OS === "ios" ? 350 : 0);
  }, [notifySettled, payload]);

  if (!payload || !visible || addFoodModal.visible) return null;

  return (
    <Sheet
      visible={visible}
      onClose={handleDismiss}
      title="What's New"
      subtitle={`Build ${payload.build}`}
      headerRight={<Badge label={`v${appVersion} (${payload.build})`} tone="primary" />}
      footer={<Button title="Got it" onPress={handleDismiss} />}
    >
      <ScrollView style={st.scroll} showsVerticalScrollIndicator={false}>
        <View style={st.list}>
          {payload.items.map((item, idx) => (
            <View key={idx} style={st.row}>
              <View style={st.dot} />
              <Text variant="body" color="text" style={st.itemText}>
                {item}
              </Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </Sheet>
  );
}
