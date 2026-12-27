import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDailyUsageSummary, computeUsageBarWidthPct, formatUsageDayLabel } from "./aiCreditsFormatters";

describe("aiCreditsFormatters", () => {
  it("formats concise weekday/day/month labels", () => {
    assert.equal(formatUsageDayLabel("2026-12-21"), "Mon 21 Dec");
    assert.equal(formatUsageDayLabel("2026-01-01"), "Thu 1 Jan");
  });

  it("computes bar width percentages accurately including zero-usage edge cases", () => {
    assert.equal(computeUsageBarWidthPct(0, 0), 0);
    assert.equal(computeUsageBarWidthPct(0, 5), 0);
    assert.equal(computeUsageBarWidthPct(3, 3), 100);
    assert.equal(computeUsageBarWidthPct(1, 3), 33);
    assert.equal(computeUsageBarWidthPct(2, 3), 67);
  });

  it("computes totals, labels, and normalized bar widths for mixed usage", () => {
    const summary = buildDailyUsageSummary(
      [
        { date: "2026-12-21", creditsUsed: 2 },
        { date: "2026-12-22", creditsUsed: 0 },
        { date: "2026-12-23", creditsUsed: 3 },
        { date: "2026-12-24", creditsUsed: 1 },
        { date: "2026-12-25", creditsUsed: 0 },
        { date: "2026-12-26", creditsUsed: 2 },
        { date: "2026-12-27", creditsUsed: 1 },
      ],
      "2026-12-27",
    );

    assert.equal(summary.totalUsedLast7d, 9);
    assert.deepEqual(
      summary.rows.map((r) => ({ label: r.label, creditsUsed: r.creditsUsed, barWidthPct: r.barWidthPct })),
      [
        { label: "Mon 21 Dec", creditsUsed: 2, barWidthPct: 67 },
        { label: "Tue 22 Dec", creditsUsed: 0, barWidthPct: 0 },
        { label: "Wed 23 Dec", creditsUsed: 3, barWidthPct: 100 },
        { label: "Thu 24 Dec", creditsUsed: 1, barWidthPct: 33 },
        { label: "Fri 25 Dec", creditsUsed: 0, barWidthPct: 0 },
        { label: "Sat 26 Dec", creditsUsed: 2, barWidthPct: 67 },
        { label: "Today", creditsUsed: 1, barWidthPct: 33 },
      ],
    );
  });

  it("does not label yesterday as Today when cached data is stale past midnight", () => {
    const summary = buildDailyUsageSummary(
      [
        { date: "2026-12-20", creditsUsed: 0 },
        { date: "2026-12-21", creditsUsed: 0 },
        { date: "2026-12-22", creditsUsed: 0 },
        { date: "2026-12-23", creditsUsed: 0 },
        { date: "2026-12-24", creditsUsed: 0 },
        { date: "2026-12-25", creditsUsed: 0 },
        { date: "2026-12-26", creditsUsed: 2 },
      ],
      "2026-12-27",
    );

    assert.equal(summary.rows[6]?.isToday, false);
    assert.equal(summary.rows[6]?.label, "Sat 26 Dec");
    assert.equal(summary.rows.filter((r) => r.isToday).length, 0);
  });

  it("labels only the matching day as Today even when the window ends tomorrow", () => {
    const summary = buildDailyUsageSummary(
      [
        { date: "2026-12-22", creditsUsed: 0 },
        { date: "2026-12-23", creditsUsed: 0 },
        { date: "2026-12-24", creditsUsed: 0 },
        { date: "2026-12-25", creditsUsed: 0 },
        { date: "2026-12-26", creditsUsed: 0 },
        { date: "2026-12-27", creditsUsed: 1 },
        { date: "2026-12-28", creditsUsed: 0 },
      ],
      "2026-12-27",
    );

    assert.equal(summary.rows[5]?.isToday, true);
    assert.equal(summary.rows[5]?.label, "Today");
    assert.equal(summary.rows[6]?.isToday, false);
    assert.equal(summary.rows[6]?.label, "Mon 28 Dec");
    assert.equal(summary.rows.filter((r) => r.isToday).length, 1);
  });
});
