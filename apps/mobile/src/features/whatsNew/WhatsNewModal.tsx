import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, ScrollView, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { router } from "expo-router";
import { clampHour, toDateKey } from "@diana/contracts";
import {
  parseStoredBuildNumber,
  shouldShowWhatsNew,
  WHATS_NEW_STORAGE_KEY,
  type WhatsNewPayload,
} from "@/lib/whatsNew";
import { openAddFoodModal, useAddFoodModal } from "@/store/addFoodModalStore";
import { Badge, Button, Card, Heading, Icon, Sheet, Tappable, Text, themedStyles } from "@/ui";
import { radius, space } from "@/ui/tokens";
import { resolveReleaseTour, type WhatsNewTourAction, type WhatsNewTourPayload } from "./releaseTours";
import { useWhatsNewReplayRequest } from "./whatsNewStore";

export function readCurrentBuildNumber(): number | null {
  const extra = Constants.expoConfig?.extra as { build?: unknown; whatsNew?: { build?: unknown } } | undefined;
  const build = Number(extra?.whatsNew?.build ?? extra?.build);
  return Number.isInteger(build) && build > 0 ? build : null;
}

function readWhatsNewFromConfig(): WhatsNewPayload | null {
  const build = readCurrentBuildNumber();
  if (build === null) return null;
  const extra = Constants.expoConfig?.extra as { whatsNew?: { items?: unknown } } | undefined;
  const raw = extra?.whatsNew;
  const items = Array.isArray(raw?.items)
    ? raw.items.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    : [];
  return { build, items };
}

function runTourAction(target: WhatsNewTourAction): void {
  switch (target) {
    case "food-log":
      router.navigate("/(tabs)/food-log");
      return;
    case "dashboard":
      router.navigate("/(tabs)");
      return;
    case "ai-snap": {
      const launchAiSnap = () => {
        const now = new Date();
        router.navigate("/(tabs)/food-log");
        openAddFoodModal(toDateKey(now), clampHour(now.getHours()), {
          initialOpenAiPhoto: true,
        });
      };
      if (Platform.OS === "ios") {
        setTimeout(launchAiSnap, 350);
      } else {
        launchAiSnap();
      }
      return;
    }
    case "goal-plan":
      router.push("/goal-plan");
      return;
    case "onboarding":
      router.push("/onboarding?replay=1");
      return;
  }
}

const useSt = themedStyles((c) => ({
  scroll: {
    maxHeight: 400,
  },
  body: {
    padding: space.lg,
    gap: space.md,
  },
  slideCard: {
    gap: space.md,
  },
  slideHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  iconBadge: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    alignItems: "center",
    justifyContent: "center",
  },
  actionRow: {
    paddingTop: space.xs,
    alignItems: "flex-start",
  },
  dotsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    paddingTop: space.xs,
  },
  dotButton: {
    paddingVertical: space.xs,
    paddingHorizontal: 2,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: c.borderStrong,
  },
  dotActive: {
    width: 22,
    backgroundColor: c.primary,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  footerBack: {
    flex: 1,
  },
  footerNext: {
    flex: 1.5,
  },
}));

export function WhatsNewModal({
  suppressed = false,
  onSettled,
}: {
  suppressed?: boolean;
  onSettled?: () => void;
} = {}) {
  const st = useSt();
  const addFoodModal = useAddFoodModal();
  const replayRequestId = useWhatsNewReplayRequest();
  const [rawPayload] = useState<WhatsNewPayload | null>(() => readWhatsNewFromConfig());
  const [autoTour, setAutoTour] = useState<WhatsNewTourPayload | null>(null);
  const [autoVisible, setAutoVisible] = useState(false);
  const [dismissedReplayId, setDismissedReplayId] = useState(replayRequestId);
  const [slideState, setSlideState] = useState<{ sessionKey: string; index: number }>({
    sessionKey: "closed",
    index: 0,
  });

  const settledRef = useRef(false);
  const autoCheckedRef = useRef(false);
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
    if (suppressed || autoCheckedRef.current) return;

    const resolved = resolveReleaseTour(rawPayload);
    if (!resolved || resolved.slides.length === 0) {
      autoCheckedRef.current = true;
      notifySettled();
      return;
    }

    let cancelled = false;
    const slideKeys = resolved.slides.map((slide) => slide.id);

    AsyncStorage.getItem(WHATS_NEW_STORAGE_KEY)
      .then((raw) => {
        if (cancelled) return;
        autoCheckedRef.current = true;
        const lastSeen = parseStoredBuildNumber(raw);
        if (shouldShowWhatsNew(resolved.build, lastSeen, slideKeys)) {
          setAutoTour(resolved);
          setAutoVisible(true);
        } else {
          notifySettled();
        }
      })
      .catch(() => {
        // Ignore storage read failures so startup is never blocked.
        if (cancelled) return;
        autoCheckedRef.current = true;
        notifySettled();
      });

    return () => {
      cancelled = true;
    };
  }, [notifySettled, rawPayload, suppressed]);

  const replayRequested = replayRequestId > dismissedReplayId;
  const replayTour = useMemo(
    () => (replayRequested ? resolveReleaseTour(rawPayload, { allowLatestFallback: true }) : null),
    [rawPayload, replayRequested],
  );

  const isReplay = replayRequested && replayTour !== null && replayTour.slides.length > 0;
  const activeTour = isReplay ? replayTour : autoVisible && !suppressed ? autoTour : null;
  const visible = activeTour !== null;
  const sessionKey = isReplay
    ? `replay:${replayRequestId}`
    : autoVisible && !suppressed && autoTour
      ? `auto:${autoTour.build}`
      : "closed";

  const handleDismiss = useCallback(
    (opts?: { deferSettle?: boolean }) => {
      if (isReplay) {
        setDismissedReplayId(replayRequestId);
        return;
      }
      setAutoVisible(false);
      if (autoTour) {
        AsyncStorage.setItem(WHATS_NEW_STORAGE_KEY, String(autoTour.build)).catch(() => {});
      }
      if (!opts?.deferSettle) {
        // Let iOS finish dismissing the native Modal before any startup Alert presents.
        notifySettled(Platform.OS === "ios" ? 350 : 0);
      }
    },
    [autoTour, isReplay, notifySettled, replayRequestId],
  );

  const handleTryAction = useCallback(
    (target: WhatsNewTourAction) => {
      const opensModalOrRoute = target === "ai-snap" || target === "onboarding";
      handleDismiss({ deferSettle: opensModalOrRoute });
      runTourAction(target);
    },
    [handleDismiss],
  );

  if (!activeTour || !visible || addFoodModal.visible) return null;

  const totalSlides = activeTour.slides.length;
  const currentIndex = slideState.sessionKey === sessionKey ? slideState.index : 0;
  const safeIndex = Math.min(Math.max(currentIndex, 0), totalSlides - 1);
  const slide = activeTour.slides[safeIndex];
  if (!slide) return null;

  const isFirstSlide = safeIndex === 0;
  const isLastSlide = safeIndex === totalSlides - 1;
  const slideAction = slide.action;

  const goToSlide = (nextIndex: number) => {
    const clamped = Math.min(Math.max(nextIndex, 0), totalSlides - 1);
    setSlideState({ sessionKey, index: clamped });
  };

  const handleBack = () => {
    if (!isFirstSlide) {
      goToSlide(safeIndex - 1);
    }
  };

  const handleNext = () => {
    if (isLastSlide) {
      handleDismiss();
      return;
    }
    goToSlide(safeIndex + 1);
  };

  return (
    <Sheet
      visible={visible}
      onClose={handleDismiss}
      title="What's New"
      subtitle={`Build ${activeTour.build} · ${safeIndex + 1} of ${totalSlides}`}
      headerRight={<Badge label={`v${appVersion} (${activeTour.build})`} tone="primary" />}
      footer={
        <View style={st.footerRow}>
          <Button title="Back" variant="outline" disabled={isFirstSlide} onPress={handleBack} style={st.footerBack} />
          <Button title={isLastSlide ? "Done" : "Next"} variant="primary" onPress={handleNext} style={st.footerNext} />
        </View>
      }
    >
      <ScrollView style={st.scroll} showsVerticalScrollIndicator={false}>
        <View style={st.body}>
          <Card tone="default" style={st.slideCard}>
            <View style={st.slideHeader}>
              <View style={st.iconBadge}>
                <Icon name={slide.icon} size={24} color="primary" />
              </View>
              <Badge label={slide.badge} tone="primary" />
            </View>
            <Heading level={3}>{slide.title}</Heading>
            <Text variant="body" color="textBody">
              {slide.body}
            </Text>
            {slideAction ? (
              <View style={st.actionRow}>
                <Button
                  title={slideAction.label}
                  variant="secondary"
                  size="sm"
                  icon="chevronRight"
                  onPress={() => handleTryAction(slideAction.target)}
                />
              </View>
            ) : null}
          </Card>

          {totalSlides > 1 ? (
            <View style={st.dotsRow}>
              {activeTour.slides.map((item, idx) => {
                const active = idx === safeIndex;
                return (
                  <Tappable
                    key={item.id}
                    label={`Go to slide ${idx + 1} of ${totalSlides}`}
                    selected={active}
                    hitSlop={8}
                    onPress={() => goToSlide(idx)}
                    style={st.dotButton}
                  >
                    <View style={[st.dot, active ? st.dotActive : null]} />
                  </Tappable>
                );
              })}
            </View>
          ) : null}
        </View>
      </ScrollView>
    </Sheet>
  );
}
