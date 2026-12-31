export const ONBOARDING_STORAGE_KEY = "diana.onboardingCompleted.v1";

export type OnboardingOutcome = "completed" | "skipped" | "restored" | "existing-user";

export interface OnboardingCompletionRecord {
  version: 1;
  completedAt: string;
  outcome: OnboardingOutcome;
}

export interface FirstRunGateInput {
  storedRecord: OnboardingCompletionRecord | null;
  entryCount: number;
  weightEntryCount: number;
  hasGoalPlan: boolean;
  hasSignedInUser: boolean;
  pathname?: string | null;
}

export type FirstRunGateDecision = "onboarding" | "stamp-existing" | "none";

const VALID_OUTCOMES: ReadonlySet<string> = new Set<OnboardingOutcome>([
  "completed",
  "skipped",
  "restored",
  "existing-user",
]);

export function parseOnboardingRecord(raw: string | null): OnboardingCompletionRecord | null {
  if (!raw || raw.trim().length === 0) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const candidate = parsed as Record<string, unknown>;
  if (candidate.version !== 1) {
    return null;
  }
  if (typeof candidate.completedAt !== "string" || candidate.completedAt.trim().length === 0) {
    return null;
  }
  if (typeof candidate.outcome !== "string" || !VALID_OUTCOMES.has(candidate.outcome)) {
    return null;
  }

  return {
    version: 1,
    completedAt: candidate.completedAt,
    outcome: candidate.outcome as OnboardingOutcome,
  };
}

export function serializeOnboardingRecord(outcome: OnboardingOutcome, nowIso = new Date().toISOString()): string {
  const record: OnboardingCompletionRecord = {
    version: 1,
    completedAt: nowIso,
    outcome,
  };
  return JSON.stringify(record);
}

export function isDeepLinkBypassPath(pathname: string | null | undefined): boolean {
  if (!pathname) {
    return false;
  }
  const stripped = pathname.trim().split(/[?#]/)[0] ?? "";
  if (stripped.length === 0) {
    return false;
  }
  const normalized = stripped.startsWith("/") ? stripped : `/${stripped}`;
  return (
    normalized === "/onboarding" ||
    normalized.startsWith("/onboarding/") ||
    normalized === "/add-food" ||
    normalized.startsWith("/add-food/") ||
    normalized === "/friends/invite" ||
    normalized.startsWith("/friends/invite/") ||
    normalized === "/share" ||
    normalized.startsWith("/share/")
  );
}

export interface WhatsNewSuppressionInput {
  onboardingGateChecked: boolean;
  onboardingRedirectPending: boolean;
  pathname?: string | null;
}

export function shouldSuppressWhatsNew(input: WhatsNewSuppressionInput): boolean {
  if (!input.onboardingGateChecked || input.onboardingRedirectPending) {
    return true;
  }
  return isDeepLinkBypassPath(input.pathname);
}

export function evaluateFirstRunGate(input: FirstRunGateInput): FirstRunGateDecision {
  if (input.storedRecord !== null) {
    return "none";
  }

  const hasExistingUserData =
    input.entryCount > 0 || input.weightEntryCount > 0 || input.hasGoalPlan || input.hasSignedInUser;

  if (hasExistingUserData) {
    return "stamp-existing";
  }

  if (isDeepLinkBypassPath(input.pathname)) {
    return "none";
  }

  return "onboarding";
}
