import { NextResponse } from "next/server";
import { corsHeadersForRequest } from "./cors";

export interface RateLimitRule {
  maxRequests: number;
  windowMs: number;
}

export type RateLimitBucket =
  | "auth"
  | "sync"
  | "foods"
  | "foods-fatsecret"
  | "mcp"
  | "share"
  | "friends"
  | "notifications"
  | "push"
  | "analytics"
  | "diagnostics"
  | "ai"
  | "ai-label"
  | "ai-credits"
  | "ai-credits-request"
  | "leaderboard"
  | "places";

export const RATE_LIMIT_RULES: Record<RateLimitBucket, RateLimitRule> = {
  auth: { maxRequests: 20, windowMs: 60_000 },
  sync: { maxRequests: 600, windowMs: 60_000 },
  foods: { maxRequests: 60, windowMs: 60_000 },
  "foods-fatsecret": { maxRequests: 15, windowMs: 60_000 },
  mcp: { maxRequests: 60, windowMs: 60_000 },
  share: { maxRequests: 60, windowMs: 60_000 },
  friends: { maxRequests: 60, windowMs: 60_000 },
  notifications: { maxRequests: 120, windowMs: 60_000 },
  push: { maxRequests: 60, windowMs: 60_000 },
  analytics: { maxRequests: 60, windowMs: 60_000 },
  diagnostics: { maxRequests: 30, windowMs: 60_000 },
  ai: { maxRequests: 10, windowMs: 60_000 },
  "ai-label": { maxRequests: 10, windowMs: 60_000 },
  "ai-credits": { maxRequests: 60, windowMs: 60_000 },
  "ai-credits-request": { maxRequests: 10, windowMs: 60_000 },
  leaderboard: { maxRequests: 60, windowMs: 60_000 },
  places: { maxRequests: 60, windowMs: 60_000 },
};

interface CounterEntry {
  count: number;
  resetAtMs: number;
}

const MAX_TRACKED_KEYS = 5_000;
const counters = new Map<string, CounterEntry>();

export function resetRateLimiterForTests(): void {
  counters.clear();
}

export function extractClientIp(request: Request): string {
  const headers = request.headers;
  if (process.env.DIANA_TRUST_CF_HEADER === "true") {
    const cfIp = headers.get("cf-connecting-ip")?.trim();
    if (cfIp) return cfIp;
  }
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    // Use the rightmost entry appended by the trusted immediate proxy (e.g. Tailscale Funnel)
    // so clients cannot spoof arbitrary leftmost X-Forwarded-For or CF-Connecting-IP headers.
    const parts = xff
      .split(",")
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    const last = parts[parts.length - 1];
    if (last) return last;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "local";
}

function pruneExpired(nowMs: number): void {
  if (counters.size < MAX_TRACKED_KEYS) return;
  for (const [key, entry] of counters) {
    if (entry.resetAtMs <= nowMs) {
      counters.delete(key);
    }
  }
  // If still over cap after pruning expired entries, evict oldest entries.
  if (counters.size >= MAX_TRACKED_KEYS) {
    const excess = counters.size - Math.floor(MAX_TRACKED_KEYS / 2);
    let removed = 0;
    for (const key of counters.keys()) {
      counters.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

export type RateLimitCheckResult = { allowed: true } | { allowed: false; retryAfterSec: number };

export function checkRateLimitByKey(key: string, rule: RateLimitRule, opts?: { nowMs?: number }): RateLimitCheckResult {
  if (process.env.DIANA_DISABLE_RATE_LIMIT === "true") {
    return { allowed: true };
  }

  const nowMs = opts?.nowMs ?? Date.now();
  pruneExpired(nowMs);

  const existing = counters.get(key);
  if (!existing || existing.resetAtMs <= nowMs) {
    counters.set(key, { count: 1, resetAtMs: nowMs + rule.windowMs });
    return { allowed: true };
  }

  if (existing.count >= rule.maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true };
}

export function checkRateLimit(
  request: Request,
  bucket: RateLimitBucket,
  opts?: { rule?: RateLimitRule; nowMs?: number },
): RateLimitCheckResult {
  const rule = opts?.rule ?? RATE_LIMIT_RULES[bucket];
  const ip = extractClientIp(request);
  return checkRateLimitByKey(`${bucket}:${ip}`, rule, opts);
}

export function rateLimitedResponse(retryAfterSec: number, request?: Request): NextResponse {
  return NextResponse.json(
    { ok: false, error: "Too many requests. Please slow down and try again." },
    {
      status: 429,
      headers: {
        ...corsHeadersForRequest(request),
        "Retry-After": String(retryAfterSec),
      },
    },
  );
}
