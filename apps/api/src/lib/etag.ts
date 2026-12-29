export function normalizeEtagValue(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith("W/") || trimmed.startsWith("w/") ? trimmed.slice(2).trim() : trimmed;
}

export function matchesIfNoneMatch(ifNoneMatch: string | null, currentEtag: string): boolean {
  if (!ifNoneMatch) return false;
  const target = normalizeEtagValue(currentEtag);
  for (const part of ifNoneMatch.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed === "*") return true;
    if (normalizeEtagValue(trimmed) === target) return true;
  }
  return false;
}
