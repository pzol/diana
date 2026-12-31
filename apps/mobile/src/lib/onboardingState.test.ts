import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateFirstRunGate,
  isDeepLinkBypassPath,
  ONBOARDING_STORAGE_KEY,
  parseOnboardingRecord,
  serializeOnboardingRecord,
  shouldSuppressWhatsNew,
  type OnboardingCompletionRecord,
  type OnboardingOutcome,
} from "./onboardingState";

describe("onboardingState", () => {
  it("exports the expected storage key", () => {
    assert.equal(ONBOARDING_STORAGE_KEY, "diana.onboardingCompleted.v1");
  });

  it("serializes and parses all valid outcomes round-trip", () => {
    const outcomes: OnboardingOutcome[] = ["completed", "skipped", "restored", "existing-user"];
    const nowIso = "2026-12-31T10:00:00.000Z";

    for (const outcome of outcomes) {
      const serialized = serializeOnboardingRecord(outcome, nowIso);
      const parsed = parseOnboardingRecord(serialized);
      assert.deepEqual(parsed, {
        version: 1,
        completedAt: nowIso,
        outcome,
      });
    }
  });

  it("uses an ISO timestamp by default when serializing", () => {
    const serialized = serializeOnboardingRecord("completed");
    const parsed = parseOnboardingRecord(serialized);
    assert.ok(parsed !== null);
    assert.equal(parsed.version, 1);
    assert.equal(parsed.outcome, "completed");
    assert.ok(!Number.isNaN(Date.parse(parsed.completedAt)));
  });

  it("returns null for malformed or invalid stored records", () => {
    assert.equal(parseOnboardingRecord(null), null);
    assert.equal(parseOnboardingRecord(""), null);
    assert.equal(parseOnboardingRecord("   "), null);
    assert.equal(parseOnboardingRecord("{not json"), null);
    assert.equal(parseOnboardingRecord("null"), null);
    assert.equal(parseOnboardingRecord("42"), null);
    assert.equal(parseOnboardingRecord("[]"), null);
    assert.equal(
      parseOnboardingRecord(JSON.stringify({ version: 2, completedAt: "2026-12-31T00:00:00Z", outcome: "completed" })),
      null,
    );
    assert.equal(
      parseOnboardingRecord(
        JSON.stringify({ version: "1", completedAt: "2026-12-31T00:00:00Z", outcome: "completed" }),
      ),
      null,
    );
    assert.equal(parseOnboardingRecord(JSON.stringify({ version: 1, completedAt: "", outcome: "completed" })), null);
    assert.equal(
      parseOnboardingRecord(JSON.stringify({ version: 1, completedAt: "2026-12-31T00:00:00Z", outcome: "unknown" })),
      null,
    );
  });

  it("detects deep-link bypass paths accurately", () => {
    assert.equal(isDeepLinkBypassPath("/friends/invite/abc123"), true);
    assert.equal(isDeepLinkBypassPath("/friends/invite"), true);
    assert.equal(isDeepLinkBypassPath("/share/meal-42"), true);
    assert.equal(isDeepLinkBypassPath("/share"), true);
    assert.equal(isDeepLinkBypassPath("/onboarding"), true);
    assert.equal(isDeepLinkBypassPath("/onboarding?replay=1"), true);
    assert.equal(isDeepLinkBypassPath("/onboarding/step-2"), true);

    assert.equal(isDeepLinkBypassPath(null), false);
    assert.equal(isDeepLinkBypassPath(undefined), false);
    assert.equal(isDeepLinkBypassPath(""), false);
    assert.equal(isDeepLinkBypassPath("/"), false);
    assert.equal(isDeepLinkBypassPath("/(tabs)"), false);
    assert.equal(isDeepLinkBypassPath("/(tabs)/food-log"), false);
    assert.equal(isDeepLinkBypassPath("/friends"), false);
    assert.equal(isDeepLinkBypassPath("/settings/sync"), false);
    assert.equal(isDeepLinkBypassPath("/shared-something"), false);
  });

  it("returns none when a completion record is already stored", () => {
    const storedRecord: OnboardingCompletionRecord = {
      version: 1,
      completedAt: "2026-12-31T10:00:00.000Z",
      outcome: "completed",
    };

    assert.equal(
      evaluateFirstRunGate({
        storedRecord,
        entryCount: 0,
        weightEntryCount: 0,
        hasGoalPlan: false,
        hasSignedInUser: false,
        pathname: "/",
      }),
      "none",
    );
  });

  it("returns stamp-existing when any existing user data or sign-in is present", () => {
    const base = {
      storedRecord: null,
      entryCount: 0,
      weightEntryCount: 0,
      hasGoalPlan: false,
      hasSignedInUser: false,
      pathname: "/",
    };

    assert.equal(evaluateFirstRunGate({ ...base, entryCount: 1 }), "stamp-existing");
    assert.equal(evaluateFirstRunGate({ ...base, weightEntryCount: 1 }), "stamp-existing");
    assert.equal(evaluateFirstRunGate({ ...base, hasGoalPlan: true }), "stamp-existing");
    assert.equal(evaluateFirstRunGate({ ...base, hasSignedInUser: true }), "stamp-existing");
    assert.equal(evaluateFirstRunGate({ ...base, entryCount: 3, pathname: "/friends/invite/tok" }), "stamp-existing");
  });

  it("returns none without stamping for brand-new users arriving on deep-link bypass paths", () => {
    const base = {
      storedRecord: null,
      entryCount: 0,
      weightEntryCount: 0,
      hasGoalPlan: false,
      hasSignedInUser: false,
    };

    assert.equal(evaluateFirstRunGate({ ...base, pathname: "/friends/invite/tok123" }), "none");
    assert.equal(evaluateFirstRunGate({ ...base, pathname: "/share/meal-99" }), "none");
    assert.equal(evaluateFirstRunGate({ ...base, pathname: "/add-food" }), "none");
    assert.equal(evaluateFirstRunGate({ ...base, pathname: "/onboarding" }), "none");
  });

  it("suppresses What's New during gate check, redirect transition, onboarding, and deep links", () => {
    assert.equal(
      shouldSuppressWhatsNew({ onboardingGateChecked: false, onboardingRedirectPending: false, pathname: "/" }),
      true,
    );
    assert.equal(
      shouldSuppressWhatsNew({ onboardingGateChecked: true, onboardingRedirectPending: true, pathname: "/" }),
      true,
    );
    assert.equal(
      shouldSuppressWhatsNew({
        onboardingGateChecked: true,
        onboardingRedirectPending: false,
        pathname: "/onboarding",
      }),
      true,
    );
    assert.equal(
      shouldSuppressWhatsNew({
        onboardingGateChecked: true,
        onboardingRedirectPending: false,
        pathname: "/friends/invite/abc",
      }),
      true,
    );
    assert.equal(
      shouldSuppressWhatsNew({ onboardingGateChecked: true, onboardingRedirectPending: false, pathname: "/share/s1" }),
      true,
    );
    assert.equal(
      shouldSuppressWhatsNew({ onboardingGateChecked: true, onboardingRedirectPending: false, pathname: "/add-food" }),
      true,
    );
    assert.equal(
      shouldSuppressWhatsNew({ onboardingGateChecked: true, onboardingRedirectPending: false, pathname: "/" }),
      false,
    );
  });

  it("returns onboarding for brand-new users on normal launch paths", () => {
    const base = {
      storedRecord: null,
      entryCount: 0,
      weightEntryCount: 0,
      hasGoalPlan: false,
      hasSignedInUser: false,
    };

    assert.equal(evaluateFirstRunGate({ ...base, pathname: "/" }), "onboarding");
    assert.equal(evaluateFirstRunGate({ ...base, pathname: "/(tabs)" }), "onboarding");
    assert.equal(evaluateFirstRunGate({ ...base, pathname: null }), "onboarding");
    assert.equal(evaluateFirstRunGate(base), "onboarding");
  });
});
