import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_DAILY_SURPRISE_MEDALS,
  MEAL_MEDAL_CATALOG,
  MEDAL_LEAGUES,
  MEDAL_PITY_CURVE,
  MealMedalStateSchema,
  MealMedalSyncRecordSchema,
  RARE_MEDAL_IDS,
  SEASONAL_MEDAL_IDS,
  appendHabitXpToAward,
  computeLegacyFounderSeal,
  computeNextBonusCoachItems,
  computeWeeklyMedalSummary,
  createInitialMealMedalState,
  ensureLegacyFounderSeal,
  evaluateAlcoholStreakXp,
  evaluateDailyActivityXp,
  evaluateDailyFiberXp,
  evaluateMealMedalRoll,
  formatSeasonLabel,
  getLeagueForXp,
  getMedalTier,
  getNextMedalTierThreshold,
  getPrestigeStars,
  getSeasonKey,
  getSeasonPatina,
  getSeasonalMedalDisplay,
  mergeMealMedalStates,
  parseMealMedalStateDefensive,
  toRomanNumeral,
  type MealMedalState,
} from "./mealMedals";

function seqRandom(values: readonly number[]): () => number {
  let idx = 0;
  return () => {
    const val = values[idx] ?? values[values.length - 1] ?? 0.5;
    idx += 1;
    return val;
  };
}

describe("mealMedals catalog, seasons, tiers & leagues", () => {
  it("contains 1 Day-1 starter medal and 20 seasonal medals across 4 sets", () => {
    assert.equal(MEAL_MEDAL_CATALOG.length, 21);
    assert.equal(SEASONAL_MEDAL_IDS.length, 20);
    assert.equal(RARE_MEDAL_IDS.length, 3);

    const bySet = new Map<string, number>();
    for (const m of MEAL_MEDAL_CATALOG) {
      bySet.set(m.set, (bySet.get(m.set) ?? 0) + 1);
    }
    assert.equal(bySet.get("starter"), 1);
    assert.equal(bySet.get("macro-mastery"), 5);
    assert.equal(bySet.get("kitchen-craft"), 5);
    assert.equal(bySet.get("time-and-place"), 5);
    assert.equal(bySet.get("wildcards-rare"), 5);
  });

  it("maps dates to quarterly seasons, patinas, labels, and rotating seasonal-special display", () => {
    assert.equal(getSeasonKey("2027-01-15"), "2027-Q1");
    assert.equal(getSeasonKey("2027-05-01"), "2027-Q2");
    assert.equal(getSeasonKey("2027-08-20"), "2027-Q3");
    assert.equal(getSeasonKey("2027-11-30"), "2027-Q4");

    assert.equal(getSeasonPatina("2027-Q1").id, "frost");
    assert.equal(getSeasonPatina("2027-Q2").id, "verdant");
    assert.equal(getSeasonPatina("2027-Q3").id, "solar");
    assert.equal(getSeasonPatina("2027-Q4").id, "ember");
    assert.equal(formatSeasonLabel("2027-Q1"), "Q1 '27");

    assert.equal(getSeasonalMedalDisplay("seasonal-special", "2027-Q1").name, "Winter Warmth");
    assert.equal(getSeasonalMedalDisplay("seasonal-special", "2027-Q2").name, "Spring Greens");
    assert.equal(getSeasonalMedalDisplay("seasonal-special", "2027-Q3").name, "Summer Harvest");
    assert.equal(getSeasonalMedalDisplay("seasonal-special", "2027-Q4").name, "Autumn Spice");
    assert.equal(getSeasonalMedalDisplay("protein-anchor", "2027-Q1").name, "Protein Anchor");
  });

  it("computes material tiers, next thresholds, and lifetime prestige stars", () => {
    assert.equal(getMedalTier(0), null);
    assert.equal(getMedalTier(1), "bronze");
    assert.equal(getMedalTier(2), "bronze");
    assert.equal(getMedalTier(3), "silver");
    assert.equal(getMedalTier(6), "silver");
    assert.equal(getMedalTier(7), "gold");
    assert.equal(getMedalTier(11), "gold");
    assert.equal(getMedalTier(12), "prismatic");
    assert.equal(getMedalTier(30), "prismatic");

    assert.deepEqual(getNextMedalTierThreshold(2), { nextTier: "silver", targetCount: 3, remaining: 1 });
    assert.equal(getNextMedalTierThreshold(12), null);

    assert.equal(getPrestigeStars(0), 0);
    assert.equal(getPrestigeStars(24), 0);
    assert.equal(getPrestigeStars(25), 1);
    assert.equal(getPrestigeStars(50), 2);
  });

  it("maps XP to all 15 named leagues and endless Ascendant prestige ranks", () => {
    assert.equal(MEDAL_LEAGUES.length, 15);
    assert.equal(toRomanNumeral(1), "I");
    assert.equal(toRomanNumeral(4), "IV");
    assert.equal(toRomanNumeral(9), "IX");
    assert.equal(toRomanNumeral(14), "XIV");

    const taster = getLeagueForXp(0);
    assert.equal(taster.index, 1);
    assert.equal(taster.name, "Taster");
    assert.equal(taster.isHidden, false);
    assert.equal(taster.xpToNextLeague, 500);

    const exec = getLeagueForXp(13530);
    assert.equal(exec.index, 7);
    assert.equal(exec.name, "Executive Chef");
    assert.equal(exec.isHidden, true);
    assert.equal(exec.isPrestige, false);
    assert.equal(exec.xpIntoLeague, 30);
    assert.equal(exec.xpToNextLeague, 3470);

    const celestial = getLeagueForXp(42000);
    assert.equal(celestial.index, 15);
    assert.equal(celestial.name, "Celestial");
    assert.equal(celestial.nextLeagueMinXp, 45800);

    const asc1 = getLeagueForXp(45800);
    assert.equal(asc1.index, 16);
    assert.equal(asc1.name, "Ascendant I");
    assert.equal(asc1.isPrestige, true);
    assert.equal(asc1.prestigeRank, 1);
    assert.equal(asc1.nextLeagueMinXp, 49600);

    const asc4 = getLeagueForXp(45800 + 3 * 3800 + 100);
    assert.equal(asc4.index, 19);
    assert.equal(asc4.name, "Ascendant IV");
    assert.equal(asc4.prestigeRank, 4);
    assert.equal(asc4.xpIntoLeague, 100);
  });
});

describe("evaluateMealMedalRoll engine", () => {
  it("guarantees Day-1 Starter medal (first-plate) even on a tiny single-item entry, and never repeats it", () => {
    const initial = createInitialMealMedalState();
    const res = evaluateMealMedalRoll({
      state: initial,
      date: "2027-01-02",
      hour: 9,
      kcal: 90,
      protein: 5,
      fat: 2,
      carbs: 12,
      distinctItemCount: 1,
      loggedAtIso: "2027-01-02T09:05:00.000Z",
      randomFn: () => 0.99,
    });

    assert.ok(res.award);
    assert.equal(res.award.medalId, "first-plate");
    assert.equal(res.award.rarity, "starter");
    assert.equal(res.xpGained, 30); // +10 medal + +20 discovery
    assert.equal(res.state.starterClaimed, true);
    assert.equal(res.state.totalXp, 30);

    // Re-rolling the same slot is blocked by anti-farm guard
    const dup = evaluateMealMedalRoll({
      state: res.state,
      date: "2027-01-02",
      hour: 9,
      kcal: 500,
      protein: 40,
      fat: 15,
      carbs: 50,
      distinctItemCount: 3,
      loggedAtIso: "2027-01-02T09:10:00.000Z",
      randomFn: () => 0,
    });
    assert.equal(dup.award, null);
    assert.equal(dup.xpGained, 0);
  });

  it("enforces whole-meal gate, pity curve (0% on 1st meal after win, 100% on 7th), and daily cap of 2", () => {
    assert.deepEqual(MEDAL_PITY_CURVE, [0, 0.08, 0.16, 0.25, 0.4, 0.65, 1.0]);
    assert.equal(MAX_DAILY_SURPRISE_MEDALS, 2);

    let state: MealMedalState = {
      ...createInitialMealMedalState(),
      starterClaimed: true,
      mealsSinceLastWin: 0,
    };

    // Sub-200 kcal single non-AI item is ineligible and does not consume slot
    const tiny = evaluateMealMedalRoll({
      state,
      date: "2027-01-03",
      hour: 10,
      kcal: 120,
      protein: 4,
      fat: 3,
      carbs: 18,
      distinctItemCount: 1,
      loggedAtIso: "2027-01-03T10:00:00.000Z",
      randomFn: () => 0,
    });
    assert.equal(tiny.award, null);
    assert.equal(tiny.state.rolledSlotKeys.length, 0);

    // 1st whole meal after win: pity = 0%, so even randomFn=0 misses and increments mealsSinceLastWin -> 1
    const miss1 = evaluateMealMedalRoll({
      state: tiny.state,
      date: "2027-01-03",
      hour: 10,
      kcal: 450,
      protein: 30,
      fat: 15,
      carbs: 45,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-03T10:15:00.000Z",
      randomFn: () => 0,
    });
    assert.equal(miss1.award, null);
    assert.equal(miss1.state.mealsSinceLastWin, 1);

    // Force 5 more misses until mealsSinceLastWin = 6 (7th meal -> 100% guaranteed win)
    state = miss1.state;
    for (let h = 11; h <= 15; h += 1) {
      const r = evaluateMealMedalRoll({
        state,
        date: "2027-01-03",
        hour: h as 11 | 12 | 13 | 14 | 15,
        kcal: 300,
        protein: 20,
        fat: 10,
        carbs: 30,
        distinctItemCount: 2,
        loggedAtIso: `2027-01-03T${h}:00:00.000Z`,
        randomFn: () => 0.99,
      });
      assert.equal(r.award, null);
      state = r.state;
    }
    assert.equal(state.mealsSinceLastWin, 6);

    // 7th meal with roll=0.9999 still wins (100% pity)
    const win1 = evaluateMealMedalRoll({
      state,
      date: "2027-01-03",
      hour: 16,
      kcal: 350,
      protein: 20,
      fat: 10,
      carbs: 40,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-03T16:00:00.000Z",
      randomFn: seqRandom([0.9999, 0.5, 0.1]),
    });
    assert.ok(win1.award);
    assert.equal(win1.state.mealsSinceLastWin, 0);
    assert.equal(win1.state.dailySurpriseCounts["2027-01-03"], 1);

    // Simulate 2nd win on same day, then 3rd eligible meal must be capped by MAX_DAILY_SURPRISE_MEDALS
    const stateReadyForWin2: MealMedalState = { ...win1.state, mealsSinceLastWin: 6 };
    const win2 = evaluateMealMedalRoll({
      state: stateReadyForWin2,
      date: "2027-01-03",
      hour: 19,
      kcal: 500,
      protein: 40,
      fat: 15,
      carbs: 50,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-03T19:00:00.000Z",
      randomFn: seqRandom([0.1, 0.5, 0.1]),
    });
    assert.ok(win2.award);
    assert.equal(win2.state.dailySurpriseCounts["2027-01-03"], 2);

    const capped = evaluateMealMedalRoll({
      state: { ...win2.state, mealsSinceLastWin: 6 },
      date: "2027-01-03",
      hour: 21,
      kcal: 500,
      protein: 40,
      fat: 15,
      carbs: 50,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-03T21:00:00.000Z",
      randomFn: () => 0,
    });
    assert.equal(capped.award, null);
  });

  it("awards rare medal on 6% roll, Clean Eating A/B bonus on 300+ kcal, tier-up XP, and league promotion", () => {
    const baseState: MealMedalState = {
      ...createInitialMealMedalState(),
      starterClaimed: true,
      totalXp: 13440,
      mealsSinceLastWin: 3, // 25% pity
      seasonAlbums: {
        "2027-Q1": {
          seasonKey: "2027-Q1",
          medalCounts: {
            "protein-anchor": 2, // next win -> 3x Silver (+50 XP)
            "seasonal-special": 1,
            "golden-fork": 1,
            "chefs-kiss": 1,
          },
          goldSealAwarded: false,
          perfectSweepAwarded: false,
        },
      },
      lifetimeCounts: {
        "protein-anchor": 2,
      },
    };

    const res = evaluateMealMedalRoll({
      state: baseState,
      date: "2027-01-05", // Tuesday
      hour: 16,
      kcal: 685,
      protein: 46,
      fat: 18,
      carbs: 82,
      distinctItemCount: 2,
      nutriScoreGrade: "A",
      loggedAtIso: "2027-01-05T16:00:00.000Z",
      // roll=0.1 (< 0.25 win), rareRoll=0.5 (>= 0.06 not rare), pick=0.0 (first contextual = protein-anchor)
      randomFn: seqRandom([0.1, 0.5, 0.0]),
    });

    assert.ok(res.award);
    assert.equal(res.award.medalId, "protein-anchor");
    assert.equal(res.award.previousTier, "bronze");
    assert.equal(res.award.tier, "silver");
    assert.equal(res.award.seasonCount, 3);
    // +10 common + +50 silver tier-up + +10 Nutri-Score A (300+ kcal) = 70 XP
    assert.equal(res.xpGained, 70);
    assert.equal(res.state.totalXp, 13510);
    assert.ok(res.leaguePromoted);
    assert.equal(res.leaguePromoted.name, "Executive Chef");

    // Rare drop check (rareRoll = 0.02 < 0.06)
    const rareRes = evaluateMealMedalRoll({
      state: { ...res.state, mealsSinceLastWin: 6 },
      date: "2027-01-06",
      hour: 16,
      kcal: 350,
      protein: 15,
      fat: 10,
      carbs: 40,
      distinctItemCount: 2,
      nutriScoreGrade: "B",
      loggedAtIso: "2027-01-06T16:00:00.000Z",
      randomFn: seqRandom([0.1, 0.02, 0.0]),
    });
    assert.ok(rareRes.award);
    assert.equal(rareRes.award.rarity, "rare");
    assert.ok(RARE_MEDAL_IDS.includes(rareRes.award.medalId));
    // +30 rare + +20 new discovery + +5 Nutri-Score B = 55 XP
    assert.equal(rareRes.xpGained, 55);
  });

  it("awards Season Gold Seal (18/20) and Perfect Sweep (20/20) milestones once", () => {
    const counts17: Record<string, number> = {};
    for (let i = 0; i < 17; i += 1) {
      counts17[SEASONAL_MEDAL_IDS[i]!] = 1;
    }
    const state17: MealMedalState = {
      ...createInitialMealMedalState(),
      starterClaimed: true,
      mealsSinceLastWin: 6,
      seasonAlbums: {
        "2027-Q1": {
          seasonKey: "2027-Q1",
          medalCounts: counts17,
          goldSealAwarded: false,
          perfectSweepAwarded: false,
        },
      },
    };

    // Rare roll picks first undiscovered rare (18th unique medal -> Gold Seal +100 XP)
    const res18 = evaluateMealMedalRoll({
      state: state17,
      date: "2027-01-10",
      hour: 12,
      kcal: 400,
      protein: 20,
      fat: 15,
      carbs: 40,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-10T12:00:00.000Z",
      randomFn: seqRandom([0.1, 0.01, 0.0]),
    });
    assert.ok(res18.award);
    assert.ok(res18.award.xpBreakdown.some((b) => b.reason === "season-gold-seal" && b.xp === 100));
    assert.equal(res18.state.seasonAlbums["2027-Q1"]?.goldSealAwarded, true);

    // 19th and 20th unique rares -> 20th triggers Perfect Sweep (+150 XP)
    const res19 = evaluateMealMedalRoll({
      state: { ...res18.state, mealsSinceLastWin: 6 },
      date: "2027-01-11",
      hour: 12,
      kcal: 400,
      protein: 20,
      fat: 15,
      carbs: 40,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-11T12:00:00.000Z",
      randomFn: seqRandom([0.1, 0.01, 0.0]),
    });
    assert.equal(res19.state.seasonAlbums["2027-Q1"]?.perfectSweepAwarded, false);

    const res20 = evaluateMealMedalRoll({
      state: { ...res19.state, mealsSinceLastWin: 6 },
      date: "2027-01-12",
      hour: 12,
      kcal: 400,
      protein: 20,
      fat: 15,
      carbs: 40,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-12T12:00:00.000Z",
      randomFn: seqRandom([0.1, 0.01, 0.0]),
    });
    assert.ok(res20.award);
    assert.ok(res20.award.xpBreakdown.some((b) => b.reason === "season-perfect-sweep" && b.xp === 150));
    assert.equal(res20.state.seasonAlbums["2027-Q1"]?.perfectSweepAwarded, true);
  });
});

describe("5-pillar habit XP evaluators, Founder Seal, Coach, Weekly Summary & Merge", () => {
  it("awards High-Fiber Day XP once per date when crossing max(25g, fiberGoalGrams)", () => {
    const initial = createInitialMealMedalState();
    const below = evaluateDailyFiberXp(initial, {
      date: "2027-01-02",
      totalFiberGrams: 24,
      fiberGoalGrams: 20, // floor is 25g
      nowIso: "2027-01-02T12:00:00.000Z",
    });
    assert.equal(below.xpGained, 0);

    const hit = evaluateDailyFiberXp(below.state, {
      date: "2027-01-02",
      totalFiberGrams: 26,
      fiberGoalGrams: 20,
      nowIso: "2027-01-02T18:00:00.000Z",
    });
    assert.equal(hit.xpGained, 10);
    assert.equal(hit.state.totalXp, 10);

    // Idempotent on same date
    const repeat = evaluateDailyFiberXp(hit.state, {
      date: "2027-01-02",
      totalFiberGrams: 35,
      fiberGoalGrams: 20,
      nowIso: "2027-01-02T20:00:00.000Z",
    });
    assert.equal(repeat.xpGained, 0);
  });

  it("delta-upgrades Daily Activity XP across active -> high -> epic tiers", () => {
    const initial = createInitialMealMedalState();
    const active = evaluateDailyActivityXp(initial, {
      date: "2027-01-02",
      steps: 8600,
      activeKcal: 300,
      nowIso: "2027-01-02T12:00:00.000Z",
    });
    assert.equal(active.tier, "active");
    assert.equal(active.xpGained, 10);

    const high = evaluateDailyActivityXp(active.state, {
      date: "2027-01-02",
      steps: 12400,
      activeKcal: 500,
      nowIso: "2027-01-02T18:00:00.000Z",
    });
    assert.equal(high.tier, "high");
    assert.equal(high.xpGained, 10); // delta from 10 -> 20
    assert.equal(high.state.totalXp, 20);

    const epic = evaluateDailyActivityXp(high.state, {
      date: "2027-01-02",
      steps: 15000,
      activeKcal: 1050, // kcal triggers epic
      nowIso: "2027-01-02T21:00:00.000Z",
    });
    assert.equal(epic.tier, "epic");
    assert.equal(epic.xpGained, 15); // delta from 20 -> 35
    assert.equal(epic.state.totalXp, 35);

    const noop = evaluateDailyActivityXp(epic.state, {
      date: "2027-01-02",
      steps: 20000,
      activeKcal: 1200,
      nowIso: "2027-01-02T22:00:00.000Z",
    });
    assert.equal(noop.xpGained, 0);
  });

  it("evaluates Alcohol-Free Streak milestones only when showAlcohol=true, caps quarterly resets, and pays PB once per run", () => {
    const initial = createInitialMealMedalState();

    // Disabled when showAlcohol is false
    const disabled = evaluateAlcoholStreakXp(initial, {
      date: "2027-01-10",
      currentStreak: 14,
      previousLongestStreak: 7,
      seasonKey: "2027-Q1",
      showAlcohol: false,
      nowIso: "2027-01-10T10:00:00.000Z",
    });
    assert.equal(disabled.xpGained, 0);

    // Day 8 with previousLongestStreak = 7 -> 3d (+15) + 7d (+30) + PB (+50) = 95 XP
    const d8 = evaluateAlcoholStreakXp(initial, {
      date: "2027-01-10",
      currentStreak: 8,
      previousLongestStreak: 7,
      seasonKey: "2027-Q1",
      showAlcohol: true,
      nowIso: "2027-01-10T10:00:00.000Z",
    });
    assert.equal(d8.xpGained, 95);

    // Day 9 in same run -> PB must NOT pay again!
    const d9 = evaluateAlcoholStreakXp(d8.state, {
      date: "2027-01-11",
      currentStreak: 9,
      previousLongestStreak: 7,
      seasonKey: "2027-Q1",
      showAlcohol: true,
      nowIso: "2027-01-11T10:00:00.000Z",
    });
    assert.equal(d9.xpGained, 0);

    // Streak breaks (0) then restarts in SAME quarter -> 3d/7d cannot be re-farmed in 2027-Q1
    const reset = evaluateAlcoholStreakXp(d9.state, {
      date: "2027-01-12",
      currentStreak: 0,
      previousLongestStreak: 9,
      seasonKey: "2027-Q1",
      showAlcohol: true,
      nowIso: "2027-01-12T10:00:00.000Z",
    });
    const restart = evaluateAlcoholStreakXp(reset.state, {
      date: "2027-01-20",
      currentStreak: 7,
      previousLongestStreak: 9,
      seasonKey: "2027-Q1",
      showAlcohol: true,
      nowIso: "2027-01-20T10:00:00.000Z",
    });
    assert.equal(restart.xpGained, 0);

    // Post-year milestone (455d = 365 + 90)
    const longRun = evaluateAlcoholStreakXp(createInitialMealMedalState(), {
      date: "2027-01-20",
      currentStreak: 455,
      previousLongestStreak: 455,
      seasonKey: "2027-Q1",
      showAlcohol: true,
      nowIso: "2027-01-20T10:00:00.000Z",
    });
    assert.ok(longRun.breakdown.some((b) => b.label.includes("365-day") && b.xp === 600));
    assert.ok(longRun.breakdown.some((b) => b.label.includes("455-day") && b.xp === 250));
  });

  it("computes Legacy Founder Seal, Next Bonus Coach items, Weekly Summary, and commutative multi-device merge", () => {
    assert.equal(computeLegacyFounderSeal(0, "2027-01-02T00:00:00.000Z"), null);
    const seal = computeLegacyFounderSeal(1300, "2027-01-02T00:00:00.000Z");
    assert.equal(seal?.tierLabel, "Millennium Founder");
    assert.equal(seal?.historicalLoggedDays, 1300);

    const withSeal = ensureLegacyFounderSeal(createInitialMealMedalState(), 1300, "2027-01-02T00:00:00.000Z");
    assert.equal(withSeal.legacyFounderSeal?.historicalLoggedDays, 1300);

    const coach = computeNextBonusCoachItems({
      state: withSeal,
      todayDate: "2027-01-02",
      todayFiberGrams: 17,
      fiberGoalGrams: 25,
      todaySteps: 5900,
      todayActiveKcal: 250,
      showAlcohol: true,
      alcoholCurrentStreak: 4,
    });
    assert.ok(coach.some((c) => c.kind === "fiber" && c.xpReward === 10));
    assert.ok(coach.some((c) => c.kind === "activity" && c.xpReward === 10));
    assert.ok(coach.some((c) => c.kind === "alcohol" && c.xpReward === 30));
    assert.ok(coach.some((c) => c.kind === "clean-meal"));
    assert.ok(coach.some((c) => c.kind === "season-discovery"));

    // Multi-device merge preserves disjoint offline awards, is commutative & idempotent, and validates with schema
    const deviceA = evaluateMealMedalRoll({
      state: createInitialMealMedalState(),
      date: "2027-01-02",
      hour: 9,
      kcal: 400,
      protein: 25,
      fat: 12,
      carbs: 45,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-02T09:00:00.000Z",
    }).state;

    const deviceB = evaluateMealMedalRoll({
      state: { ...createInitialMealMedalState(), starterClaimed: true, mealsSinceLastWin: 6 },
      date: "2027-01-02",
      hour: 13,
      kcal: 550,
      protein: 40,
      fat: 15,
      carbs: 50,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-02T13:00:00.000Z",
      randomFn: seqRandom([0.1, 0.5, 0.0]),
    }).state;

    const mergedAB = mergeMealMedalStates(deviceA, deviceB);
    const mergedBA = mergeMealMedalStates(deviceB, deviceA);
    assert.equal(mergedAB.awards.length, 2);
    assert.equal(mergedAB.totalXp, mergedBA.totalXp);
    assert.equal(mergedAB.totalXp, deviceA.totalXp + deviceB.totalXp);
    assert.equal(mergeMealMedalStates(mergedAB, deviceB).totalXp, mergedAB.totalXp);

    assert.equal(MealMedalStateSchema.safeParse(mergedAB).success, true);
    assert.equal(MealMedalSyncRecordSchema.safeParse(mergedAB).success, true);

    const weekly = computeWeeklyMedalSummary(mergedAB, "2026-12-28", "2027-01-03");
    assert.equal(weekly.medalsWon, 2);
    assert.equal(weekly.unseenCount, 2);
    assert.equal(weekly.xpEarned, mergedAB.totalXp);
    assert.equal(weekly.latestAward?.hour, 13);
  });
});

describe("Stage 3 review regression fixes", () => {
  it("Finding 1: truncates long mealLabel/reasonDetail and defensively parses state with a malformed award", () => {
    const longName = "A".repeat(220);
    const res = evaluateMealMedalRoll({
      state: createInitialMealMedalState(),
      date: "2027-01-02",
      hour: 9,
      kcal: 400,
      protein: 25,
      fat: 12,
      carbs: 45,
      distinctItemCount: 2,
      mealLabel: `  ${longName}  `,
      loggedAtIso: "2027-01-02T09:00:00.000Z",
    });
    assert.ok(res.award);
    assert.ok((res.award.mealLabel?.length ?? 0) <= 120);
    assert.ok(res.award.reasonDetail.length <= 160);
    assert.equal(MealMedalStateSchema.safeParse(res.state).success, true);

    // Malformed award in persisted JSON is dropped without wiping valid awards or XP
    const corrupted = {
      ...res.state,
      awards: [
        ...res.state.awards,
        {
          ...res.state.awards[0],
          id: "corrupted-award",
          mealLabel: "X".repeat(300), // exceeds MealMedalAwardSchema max(160)
        },
      ],
    };
    assert.equal(MealMedalStateSchema.safeParse(corrupted).success, false);
    const recovered = parseMealMedalStateDefensive(corrupted);
    assert.equal(recovered.awards.length, 1);
    assert.equal(recovered.awards[0]?.id, res.award.id);
    assert.equal(recovered.totalXp, res.state.totalXp);
    assert.equal(recovered.starterClaimed, true);
  });

  it("Finding 3: mergeMealMedalStates deterministically recalculates XP, season counts, and lifetime counts without double-counting", () => {
    // Disjoint habit XP across two devices: +10 fiber on A + +10 activity on B = 20 XP
    const fiberA = evaluateDailyFiberXp(createInitialMealMedalState(), {
      date: "2027-01-02",
      totalFiberGrams: 30,
      nowIso: "2027-01-02T12:00:00.000Z",
    }).state;
    const activityB = evaluateDailyActivityXp(createInitialMealMedalState(), {
      date: "2027-01-02",
      steps: 9000,
      activeKcal: 300,
      nowIso: "2027-01-02T13:00:00.000Z",
    }).state;

    const mergedHabitsAB = mergeMealMedalStates(fiberA, activityB);
    const mergedHabitsBA = mergeMealMedalStates(activityB, fiberA);
    assert.equal(mergedHabitsAB.totalXp, 20);
    assert.equal(mergedHabitsBA.totalXp, 20);

    // Two distinct wins of protein-anchor on different devices (both already discovered so +10 XP each)
    const baseDiscovered: MealMedalState = {
      ...createInitialMealMedalState(),
      starterClaimed: true,
      mealsSinceLastWin: 6,
      seasonAlbums: {
        "2027-Q1": {
          seasonKey: "2027-Q1",
          medalCounts: { "protein-anchor": 1, "seasonal-special": 1, "golden-fork": 1 },
          goldSealAwarded: false,
          perfectSweepAwarded: false,
        },
      },
    };
    const winA = evaluateMealMedalRoll({
      state: baseDiscovered,
      date: "2027-01-04",
      hour: 9,
      kcal: 450,
      protein: 40,
      fat: 10,
      carbs: 20,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-04T09:00:00.000Z",
      randomFn: seqRandom([0.1, 0.5, 0.0]),
    });
    const winB = evaluateMealMedalRoll({
      state: baseDiscovered,
      date: "2027-01-04",
      hour: 16,
      kcal: 450,
      protein: 42,
      fat: 10,
      carbs: 20,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-04T16:00:00.000Z",
      randomFn: seqRandom([0.1, 0.5, 0.0]),
    });
    assert.equal(winA.award?.medalId, "protein-anchor");
    assert.equal(winB.award?.medalId, "protein-anchor");

    // Attach same-save fiber bonus to winA's award and credit fiberBonusDates -> must NOT double-count on merge!
    const winAWithFiber = evaluateDailyFiberXp(winA.state, {
      date: "2027-01-04",
      totalFiberGrams: 28,
      nowIso: "2027-01-04T09:00:00.000Z",
    }).state;
    const winAWithPill = appendHabitXpToAward(winAWithFiber, winA.award!.id, [
      { reason: "daily-fiber", label: "High-Fiber Day", xp: 10 },
    ]);

    const mergedWins = mergeMealMedalStates(winAWithPill, winB.state);
    assert.equal(mergedWins.seasonAlbums["2027-Q1"]?.medalCounts["protein-anchor"], 2);
    assert.equal(mergedWins.lifetimeCounts["protein-anchor"], 2);
    // 10 (winA medal) + 10 (winB medal) + 10 (fiberBonusDates) = 30 XP (no double-count of daily-fiber pill!)
    assert.equal(mergedWins.totalXp, 30);
    assert.equal(mergeMealMedalStates(winB.state, winAWithPill).totalXp, 30);
  });

  it("Finding 4: alcohol run claims are keyed by streakStartDate and past drinking days never double-pay", () => {
    // 60-day run starting 2026-11-05 -> on 2027-01-03 (60d), pays 3d+7d+14d+30d + 60d + PB
    const d60 = evaluateAlcoholStreakXp(createInitialMealMedalState(), {
      date: "2027-01-03",
      currentStreak: 60,
      previousLongestStreak: 50,
      seasonKey: "2027-Q1",
      showAlcohol: true,
      streakStartDate: "2026-11-05",
      nowIso: "2027-01-03T12:00:00.000Z",
    });
    assert.ok(d60.xpGained > 0);
    assert.equal(d60.state.alcoholCurrentRunId, "run:2026-11-05");
    assert.ok(d60.state.alcoholRunClaims.includes("run:2026-11-05:60"));
    assert.ok(d60.state.alcoholRunClaims.includes("run:2026-11-05:pb"));

    // Logging food on a past drinking day (2026-11-04 < 2026-11-05, currentStreak=0) must NOT wipe runId
    const pastDrink = evaluateAlcoholStreakXp(d60.state, {
      date: "2026-11-04",
      currentStreak: 0,
      previousLongestStreak: 60,
      seasonKey: "2026-Q4",
      showAlcohol: true,
      nowIso: "2027-01-03T12:05:00.000Z",
    });
    assert.equal(pastDrink.state.alcoholCurrentRunId, "run:2026-11-05");

    // Re-evaluating today (61d, same streakStartDate) must NOT double-pay 60d or PB
    const d61 = evaluateAlcoholStreakXp(pastDrink.state, {
      date: "2027-01-04",
      currentStreak: 61,
      previousLongestStreak: 50,
      seasonKey: "2027-Q1",
      showAlcohol: true,
      streakStartDate: "2026-11-05",
      nowIso: "2027-01-04T12:00:00.000Z",
    });
    assert.equal(d61.xpGained, 0);

    // Two devices evaluating the same run independently merge idempotently with identical XP
    const otherDevice = evaluateAlcoholStreakXp(createInitialMealMedalState(), {
      date: "2027-01-03",
      currentStreak: 60,
      previousLongestStreak: 50,
      seasonKey: "2027-Q1",
      showAlcohol: true,
      streakStartDate: "2026-11-05",
      nowIso: "2027-01-03T13:00:00.000Z",
    });
    const merged = mergeMealMedalStates(d60.state, otherDevice.state);
    assert.equal(merged.totalXp, d60.state.totalXp);
  });

  it("Finding 5: prevents rolling the same hour slot twice via aiMealGroupId vs hour key", () => {
    const ready: MealMedalState = {
      ...createInitialMealMedalState(),
      starterClaimed: true,
      mealsSinceLastWin: 6,
    };

    // First roll with aiMealGroupId records both group key and hour key
    const batchRoll = evaluateMealMedalRoll({
      state: ready,
      date: "2027-01-05",
      hour: 12,
      aiMealGroupId: "grp-1",
      kcal: 500,
      protein: 35,
      fat: 15,
      carbs: 50,
      distinctItemCount: 3,
      loggedAtIso: "2027-01-05T12:00:00.000Z",
      randomFn: seqRandom([0.1, 0.5, 0.0]),
    });
    assert.ok(batchRoll.award);
    assert.ok(batchRoll.state.rolledSlotKeys.includes("2027-01-05:12"));
    assert.ok(batchRoll.state.rolledSlotKeys.includes("ai:grp-1"));

    // Second roll in same hour without aiMealGroupId is blocked
    const hourBypass = evaluateMealMedalRoll({
      state: { ...batchRoll.state, mealsSinceLastWin: 6 },
      date: "2027-01-05",
      hour: 12,
      kcal: 500,
      protein: 35,
      fat: 15,
      carbs: 50,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-05T12:15:00.000Z",
      randomFn: seqRandom([0.1, 0.5, 0.0]),
    });
    assert.equal(hourBypass.award, null);

    // Reverse: hour roll first blocks a subsequent aiMealGroupId roll in the same hour
    const hourFirst = evaluateMealMedalRoll({
      state: ready,
      date: "2027-01-06",
      hour: 19,
      kcal: 500,
      protein: 35,
      fat: 15,
      carbs: 50,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-06T19:00:00.000Z",
      randomFn: seqRandom([0.1, 0.5, 0.0]),
    });
    assert.ok(hourFirst.award);
    const groupBypass = evaluateMealMedalRoll({
      state: { ...hourFirst.state, mealsSinceLastWin: 6 },
      date: "2027-01-06",
      hour: 19,
      aiMealGroupId: "grp-2",
      kcal: 500,
      protein: 35,
      fat: 15,
      carbs: 50,
      distinctItemCount: 3,
      loggedAtIso: "2027-01-06T19:10:00.000Z",
      randomFn: seqRandom([0.1, 0.5, 0.0]),
    });
    assert.equal(groupBypass.award, null);
  });

  it("Findings 7 & 8: brand-new users never get Founder Seal later, and historical activity XP is gated by activatedAtDate", () => {
    const newUser = ensureLegacyFounderSeal(createInitialMealMedalState(), 0, "2027-01-10T08:00:00.000Z", "2027-01-10");
    assert.equal(newUser.founderSealChecked, true);
    assert.equal(newUser.activatedAtDate, "2027-01-10");
    assert.equal(newUser.legacyFounderSeal, null);

    // Later after logging 30 days, brand-new user still does NOT get a Founder Seal
    const later = ensureLegacyFounderSeal(newUser, 30, "2027-02-10T08:00:00.000Z", "2027-02-10");
    assert.equal(later.legacyFounderSeal, null);

    // Activity before activatedAtDate (2027-01-10) is skipped
    const historicalSteps = evaluateDailyActivityXp(newUser, {
      date: "2027-01-09",
      steps: 20000,
      activeKcal: 1200,
      nowIso: "2027-01-10T08:05:00.000Z",
    });
    assert.equal(historicalSteps.xpGained, 0);
    assert.equal(historicalSteps.state.totalXp, 0);

    // Activity on/after activatedAtDate awards XP normally
    const todaySteps = evaluateDailyActivityXp(historicalSteps.state, {
      date: "2027-01-10",
      steps: 12500,
      activeKcal: 500,
      nowIso: "2027-01-10T18:00:00.000Z",
    });
    assert.equal(todaySteps.xpGained, 20);
    assert.equal(todaySteps.tier, "high");
  });

  it("Finding 11 & Coach cleanup: Weekly summary includes fiber/activity XP without double-counting, and coach skips claimed alcohol milestones", () => {
    let state = evaluateMealMedalRoll({
      state: createInitialMealMedalState(),
      date: "2027-01-02",
      hour: 9,
      kcal: 400,
      protein: 25,
      fat: 12,
      carbs: 45,
      distinctItemCount: 2,
      loggedAtIso: "2027-01-02T09:00:00.000Z",
    }).state;
    const awardId = state.awards[0]!.id;

    state = evaluateDailyFiberXp(state, {
      date: "2027-01-02",
      totalFiberGrams: 30,
      nowIso: "2027-01-02T09:00:00.000Z",
    }).state;
    state = appendHabitXpToAward(state, awardId, [{ reason: "daily-fiber", label: "High-Fiber Day", xp: 10 }]);
    // Reveal card award now shows 40 XP (30 medal + 10 fiber), while state.totalXp stays 40
    assert.equal(state.awards[0]!.xpAwarded, 40);
    assert.equal(state.totalXp, 40);

    state = evaluateDailyActivityXp(state, {
      date: "2027-01-03",
      steps: 12500,
      activeKcal: 500,
      nowIso: "2027-01-03T18:00:00.000Z",
    }).state;
    // Out-of-week fiber bonus should NOT be counted in this week's summary
    state = evaluateDailyFiberXp(state, {
      date: "2027-01-04",
      totalFiberGrams: 30,
      nowIso: "2027-01-04T18:00:00.000Z",
    }).state;

    const weekly = computeWeeklyMedalSummary(state, "2026-12-28", "2027-01-03");
    assert.equal(weekly.medalsWon, 1);
    // 30 (medal) + 10 (fiber on Jan 2) + 20 (activity on Jan 3) = 60 XP (Jan 4 excluded, fiber not double-counted)
    assert.equal(weekly.xpEarned, 60);

    // Coach skips already-claimed quarterly alcohol milestones (3d, 7d) and suggests 14d
    const withClaims: MealMedalState = {
      ...state,
      alcoholQuarterlyClaims: ["2027-Q1:3", "2027-Q1:7"],
    };
    const coach = computeNextBonusCoachItems({
      state: withClaims,
      todayDate: "2027-01-10",
      todayFiberGrams: 10,
      showAlcohol: true,
      alcoholCurrentStreak: 2,
    });
    const alcoholItem = coach.find((c) => c.kind === "alcohol");
    assert.ok(alcoholItem);
    assert.equal(alcoholItem.id, "coach-alcohol-14");
    assert.equal(alcoholItem.xpReward, 50);
  });
});
