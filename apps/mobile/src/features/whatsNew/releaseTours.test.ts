import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isTechOrDiagnosticsChangelogItem } from "../../lib/whatsNew";
import { getLatestAvailableReleaseTour, RELEASE_TOURS, resolveReleaseTour } from "./releaseTours";

describe("releaseTours", () => {
  it("contains only user-facing curated slides with non-empty copy and unique IDs", () => {
    const buildKeys = Object.keys(RELEASE_TOURS).map(Number);
    assert.ok(buildKeys.length > 0);

    for (const build of buildKeys) {
      const slides = RELEASE_TOURS[build];
      assert.ok(slides && slides.length > 0, `Build ${build} must have slides`);
      const ids = new Set<string>();
      for (const slide of slides) {
        assert.ok(slide.id.length > 0);
        assert.ok(!ids.has(slide.id), `Duplicate slide id ${slide.id}`);
        ids.add(slide.id);
        assert.ok(slide.badge.trim().length > 0);
        assert.ok(slide.title.trim().length > 0);
        assert.ok(slide.body.trim().length > 0);
        assert.equal(isTechOrDiagnosticsChangelogItem(slide.title), false);
        assert.equal(isTechOrDiagnosticsChangelogItem(slide.body), false);
      }
    }
  });

  it("returns curated slides when payload build exists in RELEASE_TOURS", () => {
    const tour = resolveReleaseTour({
      build: 72,
      items: ["Ignored raw bullet because curated tour exists."],
    });
    assert.ok(tour !== null);
    assert.equal(tour.build, 72);
    assert.equal(tour.slides, RELEASE_TOURS[72]);
  });

  it("falls back to filtered user-facing changelog bullets for uncurated builds", () => {
    const tour = resolveReleaseTour({
      build: 99,
      items: [
        "Added a Top 10 User Session Patterns section to the internal /diagnostics dashboard (and /api/diagnostics/summary).",
        "Added 1-tap meal copy on the Food Log timeline.",
        "Quick Goals: Update your daily macro targets in two taps.",
      ],
    });

    assert.ok(tour !== null);
    assert.equal(tour.build, 99);
    assert.equal(tour.slides.length, 2);
    assert.equal(tour.slides[0]?.title, "New in Build 99");
    assert.equal(tour.slides[0]?.body, "Added 1-tap meal copy on the Food Log timeline.");
    assert.equal(tour.slides[0]?.icon, "sparkle");
    assert.equal(tour.slides[1]?.title, "Quick Goals");
    assert.equal(tour.slides[1]?.body, "Quick Goals: Update your daily macro targets in two taps.");
  });

  it("returns null for tech-only or diagnostics-only builds when allowLatestFallback is false", () => {
    const build73DiagnosticsOnly = {
      build: 73,
      items: [
        "Added a Top 10 User Session Patterns section to the internal /diagnostics dashboard (and /api/diagnostics/summary) showing the most common multi-step user journeys.",
      ],
    };

    assert.equal(resolveReleaseTour(build73DiagnosticsOnly), null);
    assert.equal(resolveReleaseTour(build73DiagnosticsOnly, { allowLatestFallback: false }), null);
    assert.equal(resolveReleaseTour(null), null);
  });

  it("returns the latest curated tour not exceeding current build when allowLatestFallback is true (Settings replay)", () => {
    const latest = getLatestAvailableReleaseTour();
    assert.ok(latest !== null);

    const fromTechOnlyBuild73 = resolveReleaseTour(
      {
        build: 73,
        items: ["Added automatic checks behind the scenes (no visible change in the app)."],
      },
      { allowLatestFallback: true },
    );
    assert.ok(fromTechOnlyBuild73 !== null);
    assert.equal(fromTechOnlyBuild73.build, 72);

    const fromNullPayload = resolveReleaseTour(null, { allowLatestFallback: true });
    assert.deepEqual(fromNullPayload, latest);
  });
});
