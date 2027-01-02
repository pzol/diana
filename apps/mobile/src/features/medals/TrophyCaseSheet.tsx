import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  SEASONAL_MEDAL_COUNT,
  SEASONAL_MEDAL_IDS,
  SEASON_GOLD_SEAL_THRESHOLD,
  SEASON_PERFECT_SWEEP_THRESHOLD,
  computeAlcoholFreeStreak,
  computeNextBonusCoachItems,
  formatSeasonLabel,
  getLeagueForXp,
  getMedalDefinition,
  getMedalTier,
  getPrestigeStars,
  getSeasonKey,
  getSeasonPatina,
  getSeasonalMedalDisplay,
  getTargetsForDate,
  type MealMedalAward,
  type MedalId,
  type MedalTier,
  type NextBonusCoachItem,
  type SeasonKey,
} from "@diana/contracts";
import { useActivityStore } from "@/store/activityStore";
import { dayMacros } from "@/store/foodLogEngine";
import { useFoodLog } from "@/store/foodLogStore";
import { mealMedalsUiActions, useMealMedalsUi } from "@/store/mealMedalsUiStore";
import {
  Badge,
  Card,
  Heading,
  Icon,
  Sheet,
  Tappable,
  Text,
  radius,
  space,
  themedStyles,
  useColors,
  type IconName,
} from "@/ui";
import { MedalArtwork } from "./MedalArtwork";
import { formatTierLabel, formatXpLabel } from "./medalDisplayHelpers";

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    paddingBottom: space.xxxl,
    gap: space.md,
  },
  leagueCard: {
    gap: space.md,
  },
  leagueHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  leagueInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  progressWrap: {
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
  coachCard: {
    gap: space.sm,
  },
  coachRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.xs,
  },
  coachRowBorder: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: space.sm,
  },
  coachIconWrap: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  coachInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  coachMiniTrack: {
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: c.border,
    overflow: "hidden",
    marginTop: 2,
  },
  founderCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  seasonBar: {
    flexDirection: "row",
    gap: space.xs,
    paddingVertical: 2,
  },
  seasonChip: {
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  seasonChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  seasonHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    flexWrap: "wrap",
  },
  hintCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginHorizontal: -4,
  },
  gridCellWrap: {
    width: "25%",
    padding: 4,
  },
  gridTile: {
    alignItems: "center",
    justifyContent: "flex-start",
    paddingVertical: space.sm,
    paddingHorizontal: 4,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    gap: 4,
    minHeight: 112,
  },
  gridTileSelected: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  gridTileLocked: {
    backgroundColor: c.surfaceMuted,
  },
  tileMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    flexWrap: "wrap",
  },
  starterCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
}));

function tierForLeagueIndex(index: number): MedalTier {
  if (index >= 12) return "prismatic";
  if (index >= 7) return "gold";
  if (index >= 3) return "silver";
  return "bronze";
}

function coachIconForKind(kind: NextBonusCoachItem["kind"]): IconName {
  switch (kind) {
    case "fiber":
      return "sparkle";
    case "activity":
      return "fire";
    case "alcohol":
      return "checkCircle";
    case "clean-meal":
      return "bolt";
    case "season-discovery":
      return "calendar";
  }
}

export function TrophyCaseSheet() {
  const { trophyCaseOpen } = useMealMedalsUi();
  if (!trophyCaseOpen) return null;
  return <TrophyCaseSheetContent />;
}

function TrophyCaseSheetContent() {
  const st = useSt();
  const c = useColors();
  const { state, todayDate: todayKey } = useFoodLog();
  const activity = useActivityStore();
  const { mealMedals } = state;

  const currentSeasonKey = useMemo(() => getSeasonKey(todayKey), [todayKey]);

  const seasonKeys = useMemo<SeasonKey[]>(() => {
    const keys = new Set<SeasonKey>([currentSeasonKey]);
    for (const key of Object.keys(mealMedals.seasonAlbums)) {
      keys.add(key);
    }
    return Array.from(keys).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  }, [currentSeasonKey, mealMedals.seasonAlbums]);

  const [selectedSeasonKey, setSelectedSeasonKey] = useState<SeasonKey>(currentSeasonKey);
  const [lockedHintMedalId, setLockedHintMedalId] = useState<MedalId | null>(null);

  const activeSeasonKey = seasonKeys.includes(selectedSeasonKey) ? selectedSeasonKey : currentSeasonKey;
  const activePatina = useMemo(() => getSeasonPatina(activeSeasonKey), [activeSeasonKey]);
  const activeAlbum = mealMedals.seasonAlbums[activeSeasonKey];

  const league = useMemo(() => getLeagueForXp(mealMedals.totalXp), [mealMedals.totalXp]);
  const leagueTier = tierForLeagueIndex(league.index);

  const coachItems = useMemo(() => {
    const todayTotals = dayMacros({ entries: state.entries }, todayKey);
    const todayTargets = getTargetsForDate(todayKey, state.targets);
    const todayActivity = activity.entries.find((entry) => entry.date === todayKey);
    const alcoholStreak = state.showAlcohol
      ? computeAlcoholFreeStreak(state.entries, state.dayFlags, todayKey, state.alcoholTrackingStartDate)
      : null;

    return computeNextBonusCoachItems({
      state: mealMedals,
      todayDate: todayKey,
      todayFiberGrams: todayTotals.fiber ?? 0,
      fiberGoalGrams: todayTargets.fiber ?? null,
      todaySteps: todayActivity?.steps ?? null,
      todayActiveKcal: todayActivity?.activeKcal ?? null,
      showAlcohol: state.showAlcohol,
      alcoholCurrentStreak: alcoholStreak?.currentStreak ?? 0,
      alcoholCurrentStreakStart: alcoholStreak?.currentStreakStart ?? null,
    });
  }, [
    activity.entries,
    mealMedals,
    state.alcoholTrackingStartDate,
    state.dayFlags,
    state.entries,
    state.showAlcohol,
    state.targets,
    todayKey,
  ]);

  const latestAwardBySeasonAndMedal = useMemo(() => {
    const map = new Map<string, MealMedalAward>();
    for (const award of mealMedals.awards) {
      const seasonMedalKey = `${award.seasonKey}:${award.medalId}`;
      const existing = map.get(seasonMedalKey);
      if (!existing || award.awardedAt > existing.awardedAt) {
        map.set(seasonMedalKey, award);
      }
      const anyKey = `*:${award.medalId}`;
      const existingAny = map.get(anyKey);
      if (!existingAny || award.awardedAt > existingAny.awardedAt) {
        map.set(anyKey, award);
      }
    }
    return map;
  }, [mealMedals.awards]);

  const firstPlateAward = latestAwardBySeasonAndMedal.get("*:first-plate") ?? null;

  const activeDiscoveredCount = useMemo(() => {
    if (!activeAlbum) return 0;
    return SEASONAL_MEDAL_IDS.filter((id) => (activeAlbum.medalCounts[id] ?? 0) > 0).length;
  }, [activeAlbum]);

  const lockedHintDisplay = lockedHintMedalId ? getSeasonalMedalDisplay(lockedHintMedalId, activeSeasonKey) : null;

  const openRevealAfterClose = (awardId: string) => {
    mealMedalsUiActions.closeTrophyCase();
    setTimeout(() => {
      mealMedalsUiActions.openMedalReveal(awardId);
    }, 250);
  };

  const handlePressGridMedal = (medalId: MedalId, ownedCount: number) => {
    if (ownedCount > 0) {
      setLockedHintMedalId(null);
      const award =
        latestAwardBySeasonAndMedal.get(`${activeSeasonKey}:${medalId}`) ??
        latestAwardBySeasonAndMedal.get(`*:${medalId}`);
      if (award) {
        openRevealAfterClose(award.id);
      }
      return;
    }
    setLockedHintMedalId((prev) => (prev === medalId ? null : medalId));
  };

  return (
    <Sheet
      visible
      onClose={() => mealMedalsUiActions.closeTrophyCase()}
      title="Meal Medals"
      subtitle={formatXpLabel(mealMedals.totalXp)}
      variant="full"
    >
      <ScrollView contentContainerStyle={st.content}>
        {/* League Header */}
        <Card style={st.leagueCard}>
          <View style={st.leagueHeaderRow}>
            <MedalArtwork
              shape="league-crest"
              tier={leagueTier}
              patina={getSeasonPatina(currentSeasonKey).id}
              icon={league.isPrestige ? "★" : "🏛"}
              isRare={league.isPrestige}
              size={64}
            />
            <View style={st.leagueInfo}>
              <Text variant="caption" color="textMuted">
                CURRENT LEAGUE
              </Text>
              <Heading level={2}>{league.name}</Heading>
              <Text variant="smallStrong" color="primary" tabular>
                {formatXpLabel(mealMedals.totalXp)} lifetime
              </Text>
            </View>
          </View>

          <View style={st.progressWrap}>
            <View style={st.progressHeader}>
              <Text variant="smallStrong">Next League: ???</Text>
              <Text variant="caption" color="textMuted" tabular>
                {formatXpLabel(league.xpToNextLeague)} to go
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
              {formatXpLabel(league.xpIntoLeague)} / {formatXpLabel(league.nextLeagueMinXp - league.minXp)} in current
              league
            </Text>
          </View>
        </Card>

        {/* Fastest Ways to Earn XP Coach */}
        {coachItems.length > 0 ? (
          <Card style={st.coachCard}>
            <Text variant="smallStrong" color="textMuted">
              FASTEST WAYS TO EARN XP
            </Text>
            {coachItems.map((item, idx) => (
              <View key={item.id} style={[st.coachRow, idx > 0 ? st.coachRowBorder : null]}>
                <View style={st.coachIconWrap}>
                  <Icon name={coachIconForKind(item.kind)} size={16} color="primary" />
                </View>
                <View style={st.coachInfo}>
                  <Text variant="smallStrong" numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text variant="caption" color="textMuted" numberOfLines={1}>
                    {item.subtitle}
                  </Text>
                  <View style={st.coachMiniTrack}>
                    <View
                      style={[
                        st.progressFill,
                        {
                          width: `${Math.round(Math.max(0, Math.min(1, item.progressRatio)) * 100)}%`,
                          backgroundColor: c.primary,
                        },
                      ]}
                    />
                  </View>
                </View>
                <Badge label={formatXpLabel(item.xpReward, { signed: true })} tone="primary" />
              </View>
            ))}
          </Card>
        ) : null}

        {/* Legacy Founder Seal */}
        {mealMedals.legacyFounderSeal ? (
          <Card style={st.founderCard}>
            <MedalArtwork
              shape="league-crest"
              tier={mealMedals.legacyFounderSeal.historicalLoggedDays >= 365 ? "prismatic" : "gold"}
              patina="solar"
              icon="✦"
              isRare
              size={52}
            />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text variant="caption" color="primary">
                LEGACY FOUNDER SEAL
              </Text>
              <Text variant="bodyStrong">{mealMedals.legacyFounderSeal.tierLabel}</Text>
              <Text variant="small" color="textMuted" tabular>
                {mealMedals.legacyFounderSeal.historicalLoggedDays.toLocaleString("en-US")} historical days logged
              </Text>
            </View>
          </Card>
        ) : null}

        {/* First Plate Starter Medal */}
        {firstPlateAward ? (
          <Tappable label="View First Plate starter medal" onPress={() => openRevealAfterClose(firstPlateAward.id)}>
            <Card style={st.starterCard}>
              <MedalArtwork
                shape="coin"
                tier="bronze"
                patina={getSeasonPatina(firstPlateAward.seasonKey).id}
                icon="🍽️"
                size={46}
              />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text variant="caption" color="textMuted">
                  STARTER MEDAL
                </Text>
                <Text variant="bodyStrong">First Plate</Text>
                <Text variant="caption" color="textSubtle">
                  Unlocked on {firstPlateAward.date} · Tap to view
                </Text>
              </View>
              <Icon name="chevronRight" size={18} color="textMuted" />
            </Card>
          </Tappable>
        ) : null}

        {/* Season Switcher & Vault */}
        <View style={{ gap: space.sm }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.seasonBar}>
            {seasonKeys.map((key) => {
              const album = mealMedals.seasonAlbums[key];
              const count = album ? SEASONAL_MEDAL_IDS.filter((id) => (album.medalCounts[id] ?? 0) > 0).length : 0;
              const isSelected = key === activeSeasonKey;
              const isPerfect = count >= SEASON_PERFECT_SWEEP_THRESHOLD || album?.perfectSweepAwarded;
              const isGoldSeal = count >= SEASON_GOLD_SEAL_THRESHOLD || album?.goldSealAwarded;
              return (
                <Tappable
                  key={key}
                  label={`${formatSeasonLabel(key)}, ${count} of ${SEASONAL_MEDAL_COUNT} medals`}
                  selected={isSelected}
                  onPress={() => {
                    setSelectedSeasonKey(key);
                    setLockedHintMedalId(null);
                  }}
                  style={[st.seasonChip, isSelected ? st.seasonChipActive : null]}
                >
                  <Text variant="smallStrong" color={isSelected ? "primary" : "text"} tabular>
                    {formatSeasonLabel(key)} · {count}/{SEASONAL_MEDAL_COUNT}
                  </Text>
                  {isPerfect ? (
                    <Text variant="caption" color="warning">
                      ★
                    </Text>
                  ) : isGoldSeal ? (
                    <Text variant="caption" color="primary">
                      ✦
                    </Text>
                  ) : null}
                </Tappable>
              );
            })}
          </ScrollView>

          <View style={st.seasonHeaderRow}>
            <View style={{ gap: 2 }}>
              <Heading level={3}>
                {formatSeasonLabel(activeSeasonKey)} · {activePatina.label}
              </Heading>
              <Text variant="caption" color="textMuted" tabular>
                {activeDiscoveredCount} of {SEASONAL_MEDAL_COUNT} seasonal medals discovered
              </Text>
            </View>
            {activeDiscoveredCount >= SEASON_PERFECT_SWEEP_THRESHOLD || activeAlbum?.perfectSweepAwarded ? (
              <Badge label="20/20 ★ Perfect Sweep" tone="warning" />
            ) : activeDiscoveredCount >= SEASON_GOLD_SEAL_THRESHOLD || activeAlbum?.goldSealAwarded ? (
              <Badge label="18/20 Gold Seal" tone="primary" />
            ) : null}
          </View>

          {lockedHintMedalId && lockedHintDisplay ? (
            <Card tone="muted" style={st.hintCard}>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text variant="caption" color="textMuted">
                  UNDISCOVERED MEDAL HINT
                </Text>
                <Text variant="smallStrong">{lockedHintDisplay.hint}</Text>
              </View>
              <Tappable label="Dismiss hint" onPress={() => setLockedHintMedalId(null)} hitSlop={8}>
                <Icon name="close" size={16} color="textMuted" />
              </Tappable>
            </Card>
          ) : null}

          {/* 20-Slot Season Grid (4 columns) */}
          <View style={st.grid}>
            {SEASONAL_MEDAL_IDS.map((medalId) => {
              const def = getMedalDefinition(medalId);
              const display = getSeasonalMedalDisplay(medalId, activeSeasonKey);
              const seasonCount = activeAlbum?.medalCounts[medalId] ?? 0;
              const lifetimeCount = mealMedals.lifetimeCounts[medalId] ?? 0;
              const prestigeStars = getPrestigeStars(lifetimeCount);
              const tier = getMedalTier(seasonCount);
              const owned = seasonCount > 0 && tier !== null;
              const isSelectedLocked = !owned && lockedHintMedalId === medalId;

              return (
                <View key={medalId} style={st.gridCellWrap}>
                  <Tappable
                    label={
                      owned
                        ? `${display.name}, ${formatTierLabel(tier)}, ${seasonCount} collected`
                        : `Undiscovered medal. Tap for hint.`
                    }
                    onPress={() => handlePressGridMedal(medalId, seasonCount)}
                    style={[
                      st.gridTile,
                      !owned ? st.gridTileLocked : null,
                      isSelectedLocked ? st.gridTileSelected : null,
                    ]}
                  >
                    <MedalArtwork
                      shape={def.shape}
                      tier={tier}
                      patina={activePatina.id}
                      locked={!owned}
                      icon={display.icon}
                      isRare={def.rarity === "rare"}
                      size={48}
                    />
                    <Text variant="caption" color={owned ? "text" : "textSubtle"} align="center" numberOfLines={2}>
                      {owned ? display.name : "???"}
                    </Text>
                    <View style={st.tileMetaRow}>
                      {owned ? (
                        <Text variant="caption" color="textMuted" tabular>
                          ×{seasonCount}
                        </Text>
                      ) : null}
                      {prestigeStars > 0 ? (
                        <Text variant="caption" color="warning" tabular>
                          ★{prestigeStars}
                        </Text>
                      ) : null}
                    </View>
                  </Tappable>
                </View>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </Sheet>
  );
}
