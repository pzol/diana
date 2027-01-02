import { useEffect, useState } from "react";
import { Animated, Platform, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getMedalDefinition, getSeasonPatina, getSeasonalMedalDisplay } from "@diana/contracts";
import { useFoodLog } from "@/store/foodLogStore";
import { mealMedalsUiActions, useMealMedalsUi } from "@/store/mealMedalsUiStore";
import { Badge, Button, IconButton, Text, layout, medalColors, radius, space, themedStyles } from "@/ui";
import { MedalArtwork } from "./MedalArtwork";
import { formatXpLabel } from "./medalDisplayHelpers";

const AUTO_DISMISS_MS = 7000;
const TAB_BAR_CLEARANCE = 74;

const useSt = themedStyles((c) => ({
  host: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    paddingHorizontal: space.md,
    zIndex: 50,
  },
  card: {
    width: "100%",
    ...(Platform.OS === "web" ? { maxWidth: layout.maxContent - space.xl } : {}),
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.sm,
    paddingLeft: space.sm,
    paddingRight: space.xs,
    borderRadius: radius.lg,
    backgroundColor: c.surfaceElevated,
    borderWidth: 1.5,
    borderColor: c.primaryTint,
    shadowColor: medalColors.shadowBlack,
    shadowOpacity: 0.16,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
}));

export function MedalToastBanner() {
  const st = useSt();
  const insets = useSafeAreaInsets();
  const { state } = useFoodLog();
  const { pendingToastAward, pendingPromotionToast, pendingLeaguePromotion } = useMealMedalsUi();
  const [slideAnim] = useState(() => new Animated.Value(0));

  const toastKey = pendingToastAward
    ? `award:${pendingToastAward.id}`
    : pendingPromotionToast
      ? `promo:${pendingPromotionToast.leagueName}:${pendingPromotionToast.totalXp}`
      : null;

  useEffect(() => {
    if (!state.showMealMedals || !toastKey) return;

    slideAnim.setValue(0);
    Animated.spring(slideAnim, {
      toValue: 1,
      friction: 7,
      tension: 80,
      useNativeDriver: true,
    }).start();

    if (Platform.OS !== "web") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }

    const timer = setTimeout(() => {
      mealMedalsUiActions.dismissMedalToast();
    }, AUTO_DISMISS_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [slideAnim, state.showMealMedals, toastKey]);

  if (!state.showMealMedals || (!pendingToastAward && !pendingPromotionToast)) {
    return null;
  }

  const translateY = slideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [28, 0],
  });

  if (!pendingToastAward && pendingPromotionToast) {
    return (
      <View
        pointerEvents="box-none"
        style={[st.host, { bottom: Math.max(insets.bottom, space.xs) + TAB_BAR_CLEARANCE }]}
      >
        <Animated.View
          style={[
            st.card,
            {
              opacity: slideAnim,
              transform: [{ translateY }],
            },
          ]}
        >
          <MedalArtwork shape="league-crest" tier="gold" patina="solar" icon="🏛" isRare size={42} />

          <View style={st.body}>
            <View style={st.topRow}>
              <Text variant="caption" color="primary">
                ✦ LEAGUE PROMOTION
              </Text>
              <Badge label={formatXpLabel(pendingPromotionToast.totalXp)} tone="warning" />
            </View>
            <Text variant="bodyStrong" numberOfLines={1}>
              Welcome to {pendingPromotionToast.leagueName}!
            </Text>
          </View>

          <View style={st.actions}>
            <Button
              title="Trophy Case"
              variant="primary"
              size="sm"
              onPress={() => mealMedalsUiActions.openTrophyCase()}
            />
            <IconButton
              icon="close"
              label="Dismiss promotion toast"
              size={16}
              onPress={() => mealMedalsUiActions.dismissMedalToast()}
            />
          </View>
        </Animated.View>
      </View>
    );
  }

  const award = pendingToastAward!;
  const def = getMedalDefinition(award.medalId);
  const display = getSeasonalMedalDisplay(award.medalId, award.seasonKey);
  const patina = getSeasonPatina(award.seasonKey);

  const kicker =
    award.medalId === "first-plate" ? "✦ FIRST PLATE" : award.rarity === "rare" ? "✦ RARE SURPRISE" : "✦ SURPRISE";

  const mealOrMedalTitle =
    award.medalId === "first-plate"
      ? "Starter medal unlocked!"
      : award.mealLabel?.trim()
        ? `${award.mealLabel.trim()} medal!`
        : `${display.name}!`;

  return (
    <View pointerEvents="box-none" style={[st.host, { bottom: Math.max(insets.bottom, space.xs) + TAB_BAR_CLEARANCE }]}>
      <Animated.View
        style={[
          st.card,
          {
            opacity: slideAnim,
            transform: [{ translateY }],
          },
        ]}
      >
        <MedalArtwork
          shape={def.shape}
          tier={award.tier}
          patina={patina.id}
          icon={display.icon}
          isRare={award.rarity === "rare"}
          size={42}
        />

        <View style={st.body}>
          <View style={st.topRow}>
            <Text variant="caption" color="primary">
              {kicker}
            </Text>
            <Badge label={formatXpLabel(award.xpAwarded, { signed: true })} tone="primary" />
            {pendingLeaguePromotion ? <Badge label="Level up!" tone="warning" /> : null}
          </View>
          <Text variant="bodyStrong" numberOfLines={1}>
            {mealOrMedalTitle}
          </Text>
        </View>

        <View style={st.actions}>
          <Button
            title="Unwrap"
            variant="primary"
            size="sm"
            onPress={() => mealMedalsUiActions.openMedalReveal(award.id)}
          />
          <IconButton
            icon="close"
            label="Dismiss medal toast"
            size={16}
            onPress={() => mealMedalsUiActions.dismissMedalToast()}
          />
        </View>
      </Animated.View>
    </View>
  );
}
