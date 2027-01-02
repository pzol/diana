import { useEffect, useMemo, useState } from "react";
import { Alert, Animated, Platform, ScrollView, View } from "react-native";
import * as Haptics from "expo-haptics";
import {
  SHARE_MAX_ITEMS,
  formatHour,
  formatKcal,
  formatSeasonLabel,
  getLeagueForXp,
  getMedalDefinition,
  getNextMedalTierThreshold,
  getSeasonPatina,
  getSeasonalMedalDisplay,
  type MealMedalAward,
} from "@diana/contracts";
import { ShareMealSheet } from "@/features/share/ShareMealSheet";
import { shouldOpenShareMealSheet } from "@/features/share/shareMealSheetHelpers";
import { clampShareTitle } from "@/features/timeline/mealGroupHelpers";
import { useAuthSession } from "@/lib/auth/authStore";
import { shareMealBundle } from "@/lib/mealShare";
import { buildMealBundleFromEntries, type FrequentMealBundle } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { friendsActions, useFriendsStore } from "@/store/friendsStore";
import { mealMedalsUiActions, useMealMedalsUi } from "@/store/mealMedalsUiStore";
import { Badge, Button, Card, Heading, Sheet, Text, radius, space, themedStyles, useColors } from "@/ui";
import { MedalArtwork } from "./MedalArtwork";
import { buildShareableEntriesForAward, formatTierLabel, formatXpLabel } from "./medalDisplayHelpers";

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
  },
  hero: {
    alignItems: "center",
    gap: space.sm,
    paddingTop: space.xs,
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: space.xs,
  },
  promotionCard: {
    backgroundColor: c.warningBg,
    borderColor: c.warning,
    gap: 2,
    alignItems: "center",
  },
  xpCard: {
    gap: space.sm,
  },
  xpHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  xpList: {
    gap: space.xs,
  },
  xpRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  progressCard: {
    gap: space.sm,
  },
  progressBlock: {
    gap: 6,
  },
  progressHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  progressTrack: {
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: c.border,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: radius.pill,
  },
  footer: {
    gap: space.sm,
  },
}));

export function MedalRevealSheet() {
  const { state } = useFoodLog();
  const { activeRevealAwardId, pendingLeaguePromotion } = useMealMedalsUi();

  const award = useMemo<MealMedalAward | null>(() => {
    if (!activeRevealAwardId) return null;
    return state.mealMedals.awards.find((a) => a.id === activeRevealAwardId) ?? null;
  }, [activeRevealAwardId, state.mealMedals.awards]);

  if (!award) return null;

  return (
    <MedalRevealSheetContent
      key={award.id}
      award={award}
      pendingLeagueName={pendingLeaguePromotion?.leagueName ?? null}
    />
  );
}

function MedalRevealSheetContent({
  award,
  pendingLeagueName,
}: {
  award: MealMedalAward;
  pendingLeagueName: string | null;
}) {
  const st = useSt();
  const c = useColors();
  const { state } = useFoodLog();
  const authSession = useAuthSession();
  const friendsState = useFriendsStore();
  const isSignedIn = Boolean(authSession.sessionToken?.trim());

  const [sharingMeal, setSharingMeal] = useState(false);
  const [shareSheetBundle, setShareSheetBundle] = useState<FrequentMealBundle | null>(null);

  const [scaleAnim] = useState(() => new Animated.Value(0.62));
  const [rotateAnim] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 5.5,
        tension: 75,
        useNativeDriver: true,
      }),
      Animated.spring(rotateAnim, {
        toValue: 1,
        friction: 6,
        tension: 65,
        useNativeDriver: true,
      }),
    ]).start();

    if (Platform.OS !== "web") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    }
  }, [rotateAnim, scaleAnim]);

  const def = getMedalDefinition(award.medalId);
  const display = getSeasonalMedalDisplay(award.medalId, award.seasonKey);
  const patina = getSeasonPatina(award.seasonKey);
  const league = useMemo(() => getLeagueForXp(state.mealMedals.totalXp), [state.mealMedals.totalXp]);

  const currentSeasonCount = useMemo(() => {
    const album = state.mealMedals.seasonAlbums[award.seasonKey];
    return album?.medalCounts[award.medalId] ?? award.seasonCount;
  }, [award.medalId, award.seasonCount, award.seasonKey, state.mealMedals.seasonAlbums]);

  const nextTier = useMemo(
    () => (def.seasonal ? getNextMedalTierThreshold(currentSeasonCount) : null),
    [currentSeasonCount, def.seasonal],
  );

  const shareableEntries = useMemo(() => buildShareableEntriesForAward(state.entries, award), [award, state.entries]);

  const handleCollect = () => {
    if (award.seenAt === null) {
      foodLogActions.markMealMedalSeen(award.id);
    }
    mealMedalsUiActions.closeMedalReveal();
  };

  const handleShareMeal = async () => {
    if (shareableEntries.length === 0 || sharingMeal) return;
    if (shareableEntries.length > SHARE_MAX_ITEMS) {
      Alert.alert("Too many items to share", `You can share up to ${SHARE_MAX_ITEMS} items at a time.`);
      return;
    }
    const rawBundle = buildMealBundleFromEntries(shareableEntries, award.date, award.hour, state.savedMeals, {
      bundleId: `medal-share-${award.id}`,
      ...(award.mealLabel?.trim() ? { titleOverride: award.mealLabel.trim() } : {}),
    });
    const clampedTitle = clampShareTitle(rawBundle.title);
    const safeBundle =
      clampedTitle && clampedTitle !== rawBundle.title ? { ...rawBundle, title: clampedTitle } : rawBundle;

    if (shouldOpenShareMealSheet({ isSignedIn, friendsCount: friendsState.friends.length })) {
      void friendsActions.refreshFriends();
      setShareSheetBundle(safeBundle);
      return;
    }

    setSharingMeal(true);
    try {
      await shareMealBundle(safeBundle);
    } catch (err) {
      Alert.alert("Could not share meal", err instanceof Error ? err.message : "Please check your connection.");
    } finally {
      setSharingMeal(false);
    }
  };

  const spin = rotateAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ["-9deg", "0deg"],
  });

  const sheetTitle =
    award.medalId === "first-plate"
      ? "First Plate Medal"
      : award.previousTier
        ? "Surprise Medal Upgraded"
        : award.rarity === "rare"
          ? "Rare Surprise Medal"
          : "Surprise Meal Medal";

  const tierBadgeLabel =
    award.rarity === "rare"
      ? `✦ RARE · ${formatTierLabel(award.tier).toUpperCase()}`
      : award.medalId === "first-plate"
        ? "✦ STARTER"
        : `★ ${formatTierLabel(award.tier).toUpperCase()} · ×${award.seasonCount}`;

  const tierProgressRatio = nextTier ? Math.max(0, Math.min(1, currentSeasonCount / nextTier.targetCount)) : 1;

  return (
    <>
      <Sheet
        visible
        onClose={handleCollect}
        title={sheetTitle}
        subtitle={`${formatSeasonLabel(award.seasonKey)} · ${patina.label}`}
        variant="bottom"
        footer={
          <View style={st.footer}>
            <Button title="Collect Medal" variant="primary" fullWidth onPress={handleCollect} />
            {shareableEntries.length > 0 ? (
              <Button
                title="Share this meal"
                icon="share"
                variant="outline"
                fullWidth
                loading={sharingMeal}
                onPress={() => {
                  void handleShareMeal();
                }}
              />
            ) : null}
          </View>
        }
      >
        <ScrollView contentContainerStyle={st.content}>
          <View style={st.hero}>
            <Animated.View style={{ transform: [{ scale: scaleAnim }, { rotate: spin }] }}>
              <MedalArtwork
                shape={def.shape}
                tier={award.tier}
                patina={patina.id}
                icon={display.icon}
                isRare={award.rarity === "rare"}
                size={128}
              />
            </Animated.View>

            <View style={st.badgeRow}>
              <Badge label={tierBadgeLabel} tone={award.rarity === "rare" ? "warning" : "primary"} />
              {award.isNewSeasonDiscovery ? <Badge label="New Discovery" tone="success" /> : null}
              {award.previousTier ? (
                <Badge label={`Upgraded from ${formatTierLabel(award.previousTier)}`} tone="warning" />
              ) : null}
              {award.prestigeStars > 0 ? <Badge label={`★${award.prestigeStars} Prestige`} tone="primary" /> : null}
            </View>

            <Heading level={2} align="center">
              {display.name}
            </Heading>

            <Text variant="body" color="textMuted" align="center">
              {award.reasonDetail || display.description}
            </Text>

            <Text variant="caption" color="textSubtle" align="center" tabular>
              {award.mealLabel ? `${award.mealLabel} · ` : ""}
              {formatHour(award.hour)} · {award.date} · {formatKcal(award.mealKcal)} kcal
            </Text>
          </View>

          {pendingLeagueName ? (
            <Card style={st.promotionCard}>
              <Text variant="caption" color="warning">
                NEW HIDDEN LEAGUE UNLOCKED
              </Text>
              <Heading level={3} color="warning">
                {pendingLeagueName}
              </Heading>
            </Card>
          ) : null}

          <Card tone="muted" style={st.xpCard}>
            <View style={st.xpHeaderRow}>
              <Text variant="smallStrong" color="textMuted">
                COLLECTOR XP EARNED
              </Text>
              <Badge label={formatXpLabel(award.xpAwarded, { signed: true })} tone="primary" />
            </View>
            <View style={st.xpList}>
              {award.xpBreakdown.map((item, idx) => (
                <View key={`${item.reason}-${idx}`} style={st.xpRow}>
                  <Text variant="small" color="textBody" style={{ flex: 1 }}>
                    {item.label}
                  </Text>
                  <Text variant="smallStrong" color="primary" tabular>
                    {formatXpLabel(item.xp, { signed: true })}
                  </Text>
                </View>
              ))}
            </View>
          </Card>

          <Card style={st.progressCard}>
            {def.seasonal ? (
              <View style={st.progressBlock}>
                <View style={st.progressHeader}>
                  <Text variant="smallStrong">Seasonal Tier</Text>
                  <Text variant="caption" color="textMuted" tabular>
                    {nextTier
                      ? `${currentSeasonCount} / ${nextTier.targetCount} → ${formatTierLabel(nextTier.nextTier)}`
                      : "Prismatic Foil · Max Tier"}
                  </Text>
                </View>
                <View style={st.progressTrack}>
                  <View
                    style={[
                      st.progressFill,
                      {
                        width: `${Math.round(tierProgressRatio * 100)}%`,
                        backgroundColor: patina.accentHex,
                      },
                    ]}
                  />
                </View>
              </View>
            ) : null}

            <View style={st.progressBlock}>
              <View style={st.progressHeader}>
                <Text variant="smallStrong">{league.name} → ???</Text>
                <Text variant="caption" color="textMuted" tabular>
                  {formatXpLabel(league.xpIntoLeague)} / {formatXpLabel(league.nextLeagueMinXp - league.minXp)}
                </Text>
              </View>
              <View style={st.progressTrack}>
                <View
                  style={[
                    st.progressFill,
                    {
                      width: `${Math.round(league.progressRatio * 100)}%`,
                      backgroundColor: c.primary,
                    },
                  ]}
                />
              </View>
              <Text variant="caption" color="textSubtle" tabular>
                {formatXpLabel(league.xpToNextLeague)} to next hidden league · Lifetime{" "}
                {formatXpLabel(state.mealMedals.totalXp)}
              </Text>
            </View>
          </Card>
        </ScrollView>
      </Sheet>

      <ShareMealSheet
        visible={shareSheetBundle !== null}
        bundle={shareSheetBundle}
        friends={friendsState.friends}
        onClose={() => setShareSheetBundle(null)}
      />
    </>
  );
}
