import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import type { MealMedalAward } from "@diana/contracts";
import {
  closeMedalReveal,
  closeTrophyCase,
  dismissMedalToast,
  getMealMedalsUiSnapshot,
  mealMedalsUiActions,
  openMedalReveal,
  openTrophyCase,
  resetMealMedalsUi,
  showLeaguePromotionToast,
  showMedalToast,
  subscribeMealMedalsUi,
} from "./mealMedalsUiStore";

function sampleAward(overrides: Partial<MealMedalAward> = {}): MealMedalAward {
  return {
    id: "medal:2027-01-02:13:protein-anchor",
    medalId: "protein-anchor",
    seasonKey: "2027-Q1",
    date: "2027-01-02",
    hour: 13,
    slotKey: "2027-01-02:13",
    rarity: "common",
    tier: "bronze",
    previousTier: null,
    seasonCount: 1,
    lifetimeCount: 1,
    prestigeStars: 0,
    isNewSeasonDiscovery: true,
    xpAwarded: 30,
    xpBreakdown: [
      { reason: "medal-common", label: "Meal Medal", xp: 10 },
      { reason: "new-discovery", label: "New Q1 '27 discovery", xp: 20 },
    ],
    mealKcal: 650,
    mealLabel: "Chicken + Rice",
    nutriScoreGrade: "A",
    reasonDetail: "46g protein at 13:00",
    awardedAt: "2027-01-02T13:00:00.000Z",
    seenAt: null,
    ...overrides,
  };
}

describe("mealMedalsUiStore", () => {
  beforeEach(() => {
    resetMealMedalsUi();
  });

  it("starts with empty transient UI state", () => {
    assert.deepEqual(getMealMedalsUiSnapshot(), {
      pendingToastAward: null,
      pendingPromotionToast: null,
      activeRevealAwardId: null,
      trophyCaseOpen: false,
      pendingLeaguePromotion: null,
    });
  });

  it("shows and dismisses medal toast with optional league promotion", () => {
    let notifications = 0;
    const unsubscribe = subscribeMealMedalsUi(() => {
      notifications += 1;
    });

    const award = sampleAward();
    showMedalToast(award, "Sous Chef", 3020);
    assert.equal(notifications, 1);
    assert.equal(getMealMedalsUiSnapshot().pendingToastAward?.id, award.id);
    assert.deepEqual(getMealMedalsUiSnapshot().pendingLeaguePromotion, {
      leagueName: "Sous Chef",
      xp: 3020,
    });

    dismissMedalToast();
    assert.equal(notifications, 2);
    assert.equal(getMealMedalsUiSnapshot().pendingToastAward, null);
    assert.equal(getMealMedalsUiSnapshot().pendingLeaguePromotion, null);

    // Dismissing again is a no-op
    dismissMedalToast();
    assert.equal(notifications, 2);
    unsubscribe();
  });

  it("preserves pendingLeaguePromotion when transitioning from toast to reveal and clears on close", () => {
    const award = sampleAward();
    mealMedalsUiActions.showMedalToast(award, "Home Regular");
    assert.deepEqual(getMealMedalsUiSnapshot().pendingLeaguePromotion, {
      leagueName: "Home Regular",
      xp: 30,
    });

    openMedalReveal(award.id);
    assert.equal(getMealMedalsUiSnapshot().pendingToastAward, null);
    assert.equal(getMealMedalsUiSnapshot().activeRevealAwardId, award.id);
    assert.deepEqual(getMealMedalsUiSnapshot().pendingLeaguePromotion, {
      leagueName: "Home Regular",
      xp: 30,
    });

    closeMedalReveal();
    assert.equal(getMealMedalsUiSnapshot().activeRevealAwardId, null);
    assert.equal(getMealMedalsUiSnapshot().pendingLeaguePromotion, null);
  });

  it("opens, closes, and resets trophy case state", () => {
    openTrophyCase();
    assert.equal(getMealMedalsUiSnapshot().trophyCaseOpen, true);

    closeTrophyCase();
    assert.equal(getMealMedalsUiSnapshot().trophyCaseOpen, false);

    showMedalToast(sampleAward(), "Line Cook", 1550);
    openTrophyCase();
    resetMealMedalsUi();
    assert.deepEqual(getMealMedalsUiSnapshot(), {
      pendingToastAward: null,
      pendingPromotionToast: null,
      activeRevealAwardId: null,
      trophyCaseOpen: false,
      pendingLeaguePromotion: null,
    });
  });

  it("shows promotion-only toast via showLeaguePromotionToast, dismisses cleanly, and clears when opening Trophy Case", () => {
    showLeaguePromotionToast("   ", 500);
    assert.equal(getMealMedalsUiSnapshot().pendingPromotionToast, null);

    showLeaguePromotionToast("Home Regular", 520.9);
    assert.deepEqual(getMealMedalsUiSnapshot().pendingPromotionToast, {
      leagueName: "Home Regular",
      totalXp: 520,
    });

    dismissMedalToast();
    assert.equal(getMealMedalsUiSnapshot().pendingPromotionToast, null);

    mealMedalsUiActions.showLeaguePromotionToast("Line Cook", 1510);
    assert.deepEqual(getMealMedalsUiSnapshot().pendingPromotionToast, {
      leagueName: "Line Cook",
      totalXp: 1510,
    });

    openTrophyCase();
    assert.equal(getMealMedalsUiSnapshot().trophyCaseOpen, true);
    assert.equal(getMealMedalsUiSnapshot().pendingPromotionToast, null);
  });
});
