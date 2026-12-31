export interface WhatsNewPayload {
  build: number;
  items: string[];
}

export const WHATS_NEW_STORAGE_KEY = "diana.whatsNew.lastSeenBuild.v1";

/**
 * Strips basic inline markdown (bold, inline code, links) for clean mobile copy.
 */
export function cleanChangelogLine(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses the top `## Build <N>` section from CHANGELOG.md and returns its bullet items.
 */
export function parseLatestChangelog(markdown: string, maxItems = 8): WhatsNewPayload | null {
  const lines = markdown.split(/\r?\n/);
  let build: number | null = null;
  const items: string[] = [];

  for (const line of lines) {
    const headingMatch = /^##\s+Build\s+(\d+)\b/i.exec(line.trim());
    if (headingMatch) {
      if (build !== null) {
        break;
      }
      const parsed = Number(headingMatch[1]);
      if (Number.isInteger(parsed) && parsed > 0) {
        build = parsed;
      }
      continue;
    }

    if (build !== null) {
      const bulletMatch = /^\s*[-*]\s+(.+)$/.exec(line);
      if (bulletMatch?.[1]) {
        const cleaned = cleanChangelogLine(bulletMatch[1]);
        if (cleaned.length > 0 && items.length < maxItems) {
          items.push(cleaned);
        }
      }
    }
  }

  if (build === null || items.length === 0) {
    return null;
  }

  return { build, items };
}

/**
 * Shows the What's New popup whenever the user opens a build they haven't dismissed yet.
 */
export function shouldShowWhatsNew(
  currentBuild: number,
  lastSeenBuild: number | null,
  items: readonly string[],
): boolean {
  if (!Number.isInteger(currentBuild) || currentBuild <= 0) return false;
  if (items.length === 0) return false;
  if (lastSeenBuild === null) return true;
  return currentBuild > lastSeenBuild;
}

export function parseStoredBuildNumber(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw.trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

const TECH_OR_DIAGNOSTICS_PATTERNS: readonly RegExp[] = [
  /(?:^|[\s(/])\/diagnostics\b/i,
  /\bapi\/diagnostics\b/i,
  /\bdiagnostics\s+dashboard\b/i,
  /\binternal\s+diagnostics\b/i,
  /\bbehind\s+the\s+scenes\b/i,
  /\bno\s+visible\s+change\b/i,
  /\bautomatic\s+checks\b/i,
  /\btypecheck(?:ing)?\b/i,
  /\beslint\b/i,
  /\blint\s+(?:rule|runner|check|error|warning)s?\b/i,
  /\bprettier\b/i,
  /\brefactor(?:ed|ing|s)?\b/i,
  /\bapi\s+version\s+negotiation\b/i,
  /\bbackwards?[- ]compatible\s+(?:api|sync|schema|contract|payload)s?\b/i,
  /\btest\s+(?:suite|runner|harness)s?\b/i,
  /\bdeveloper\s+tooling\b/i,
  /\bci\s+(?:pipeline|workflow|check)s?\b/i,
  /\bdependency\s+security\b/i,
  /\binternal\s+(?:tooling|refactor|cleanup|script)s?\b/i,
];

/**
 * Returns true when a changelog item describes a pure technical improvement,
 * internal tooling/refactor/CI change, or internal `/diagnostics` dashboard work
 * that should never appear in user-facing What's New tours.
 */
export function isTechOrDiagnosticsChangelogItem(line: string): boolean {
  const normalized = line.trim();
  if (normalized.length === 0) return true;
  return TECH_OR_DIAGNOSTICS_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Filters a list of changelog bullets down to genuine user-facing mobile items.
 */
export function filterUserFacingChangelogItems(items: readonly string[]): string[] {
  return items.map((item) => item.trim()).filter((item) => item.length > 0 && !isTechOrDiagnosticsChangelogItem(item));
}
