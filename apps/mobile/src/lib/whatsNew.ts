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
