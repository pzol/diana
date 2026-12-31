import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatSyncLastSyncedSummary, isAuthExpiredStatus, resolveSyncDisplayState } from "./syncStatusCore";

const baseStatus = {
  flushing: false,
  pulling: false,
  lastStatus: null as number | null,
  lastError: null as string | null,
  queueSize: 0,
  lastSyncAt: null as string | null,
};

describe("resolveSyncDisplayState", () => {
  it("reports checking while auth is loading and no token is loaded yet", () => {
    const res = resolveSyncDisplayState({
      authLoading: true,
      hasSessionToken: false,
      accountLabel: null,
      isOnline: true,
      syncStatus: baseStatus,
    });
    assert.equal(res.kind, "loading");
    assert.equal(res.moreSubtitle, "Checking account…");
    assert.equal(res.banner, null);
  });

  it("reports Local only when signed out even if offline or queue has local records", () => {
    const res = resolveSyncDisplayState({
      authLoading: false,
      hasSessionToken: false,
      accountLabel: null,
      isOnline: false,
      syncStatus: { ...baseStatus, queueSize: 12, lastError: "HTTP 401", lastStatus: 401 },
    });
    assert.equal(res.kind, "signed_out");
    assert.equal(res.moreSubtitle, "Local only · Sign in to back up");
    assert.deepEqual(res.moreBadge, { label: "Local only", tone: "neutral" });
    assert.deepEqual(res.statusBadge, { label: "Local only", tone: "neutral" });
    assert.equal(res.banner?.showSignInCta, true);
    assert.match(res.banner?.detail ?? "", /12 local changes/);
  });

  it("reports Session expired with warning badge on 401 or 403 while signed in", () => {
    for (const code of [401, 403]) {
      const res = resolveSyncDisplayState({
        authLoading: false,
        hasSessionToken: true,
        accountLabel: "tester@diana.app",
        isOnline: true,
        syncStatus: { ...baseStatus, queueSize: 3, lastStatus: code, lastError: `HTTP ${code}` },
      });
      assert.equal(res.kind, "session_expired");
      assert.equal(res.moreSubtitle, "Session expired · Sign in");
      assert.deepEqual(res.moreBadge, { label: "Session expired", tone: "warning" });
      assert.deepEqual(res.statusBadge, { label: "Session expired", tone: "warning" });
      assert.equal(res.banner?.tone, "warning");
      assert.equal(res.banner?.showSignInCta, true);
    }
  });

  it("reports Offline · N queued only when signed in and connectivity is actually offline", () => {
    const withQueue = resolveSyncDisplayState({
      authLoading: false,
      hasSessionToken: true,
      accountLabel: "tester@diana.app",
      isOnline: false,
      syncStatus: { ...baseStatus, queueSize: 5 },
    });
    assert.equal(withQueue.kind, "offline");
    assert.equal(withQueue.moreSubtitle, "Offline · 5 queued");
    assert.deepEqual(withQueue.statusBadge, { label: "Offline", tone: "warning" });

    const emptyQueue = resolveSyncDisplayState({
      authLoading: false,
      hasSessionToken: true,
      accountLabel: "tester@diana.app",
      isOnline: false,
      syncStatus: { ...baseStatus, queueSize: 0 },
    });
    assert.equal(emptyQueue.kind, "offline");
    assert.equal(emptyQueue.moreSubtitle, "Offline");
  });

  it("reports Sync error · Retry for non-auth server/network failures", () => {
    const res = resolveSyncDisplayState({
      authLoading: false,
      hasSessionToken: true,
      accountLabel: "tester@diana.app",
      isOnline: true,
      syncStatus: { ...baseStatus, lastStatus: 503, lastError: "HTTP 503", queueSize: 2 },
    });
    assert.equal(res.kind, "error");
    assert.equal(res.moreSubtitle, "Sync error · Retry");
    assert.deepEqual(res.moreBadge, { label: "Sync error", tone: "danger" });
    assert.equal(res.banner?.tone, "danger");
    assert.equal(res.banner?.detail, "HTTP 503");
  });

  it("keeps session_expired visible even if background flushing is true", () => {
    const res = resolveSyncDisplayState({
      authLoading: false,
      hasSessionToken: true,
      accountLabel: "tester@diana.app",
      isOnline: true,
      syncStatus: { ...baseStatus, flushing: true, lastStatus: 401, lastError: "HTTP 401" },
    });
    assert.equal(res.kind, "session_expired");
    assert.equal(res.banner?.showSignInCta, true);
  });

  it("reports Syncing… while flushing, pulling, or busyAction is running online", () => {
    const res = resolveSyncDisplayState({
      authLoading: false,
      hasSessionToken: true,
      accountLabel: "tester@diana.app",
      isOnline: true,
      syncStatus: { ...baseStatus, flushing: true, lastStatus: 500, lastError: "HTTP 500" },
    });
    assert.equal(res.kind, "syncing");
    assert.equal(res.moreSubtitle, "Syncing… · tester@diana.app");
    assert.deepEqual(res.statusBadge, { label: "Syncing…", tone: "primary" });
  });

  it("reports pending and synced states cleanly", () => {
    const pending = resolveSyncDisplayState({
      authLoading: false,
      hasSessionToken: true,
      accountLabel: "tester@diana.app",
      isOnline: true,
      syncStatus: { ...baseStatus, queueSize: 4, lastSyncAt: "2026-12-31T07:09:00.000Z" },
    });
    assert.equal(pending.kind, "pending");
    assert.equal(pending.moreSubtitle, "4 pending · tester@diana.app");
    assert.deepEqual(pending.statusBadge, { label: "4 pending", tone: "warning" });

    const synced = resolveSyncDisplayState({
      authLoading: false,
      hasSessionToken: true,
      accountLabel: "tester@diana.app",
      isOnline: true,
      syncStatus: { ...baseStatus, lastSyncAt: "2026-12-31T07:09:00.000Z" },
    });
    assert.equal(synced.kind, "synced");
    assert.equal(synced.moreSubtitle, "Synced · tester@diana.app");
    assert.deepEqual(synced.statusBadge, { label: "Up to date", tone: "success" });
    assert.equal(synced.banner, null);
  });

  it("identifies 401 and 403 as auth expired statuses", () => {
    assert.equal(isAuthExpiredStatus(401), true);
    assert.equal(isAuthExpiredStatus(403), true);
    assert.equal(isAuthExpiredStatus(500), false);
    assert.equal(isAuthExpiredStatus(200), false);
    assert.equal(isAuthExpiredStatus(null), false);
  });
});

describe("formatSyncLastSyncedSummary", () => {
  it("formats unsynced, earlier-synced, same-day, and past-day timestamps with pending count", () => {
    const now = new Date(2026, 11, 31, 10, 0, 0);
    assert.equal(formatSyncLastSyncedSummary(null, 0, now), "Not synced yet · 0 pending");
    assert.equal(formatSyncLastSyncedSummary(null, 2, now, 42), "Synced earlier · 2 pending");

    const sameDay = new Date(2026, 11, 31, 7, 9, 0).toISOString();
    assert.equal(formatSyncLastSyncedSummary(sameDay, 0, now), "Today, 07:09 · 0 pending");

    const earlierDay = new Date(2026, 11, 29, 18, 45, 0).toISOString();
    assert.match(formatSyncLastSyncedSummary(earlierDay, 3, now), /29 Dec, 18:45 · 3 pending/);
  });
});
