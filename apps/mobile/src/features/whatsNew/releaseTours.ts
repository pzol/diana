import type { IconName } from "@/ui/Icon";
import { filterUserFacingChangelogItems, type WhatsNewPayload } from "../../lib/whatsNew";

export type WhatsNewTourAction = "food-log" | "dashboard" | "ai-snap" | "goal-plan" | "onboarding";

export interface WhatsNewTourSlide {
  id: string;
  badge: string;
  title: string;
  body: string;
  icon: IconName;
  action?: {
    label: string;
    target: WhatsNewTourAction;
  };
}

export interface WhatsNewTourPayload {
  build: number;
  slides: readonly WhatsNewTourSlide[];
}

/**
 * Curated, user-facing release tours keyed by build number.
 * Never include pure technical improvements, refactors, or `/diagnostics` changes.
 */
export const RELEASE_TOURS: Readonly<Record<number, readonly WhatsNewTourSlide[]>> = {
  72: [
    {
      id: "build-72-nutriscore-badges",
      badge: "Food Log",
      title: "Nutri-Score on Every Entry",
      body: "See each food's Nutri-Score badge right on your Food Log and Entry Edit sheet, updating live as you adjust portions.",
      icon: "sparkle",
      action: {
        label: "Open Food Log",
        target: "food-log",
      },
    },
    {
      id: "build-72-meal-sharing",
      badge: "Sharing",
      title: "Share Any Meal & Browse Galleries",
      body: "Share labeled meals directly from your timeline and swipe smoothly through multi-photo meal galleries.",
      icon: "share",
      action: {
        label: "Try in Food Log",
        target: "food-log",
      },
    },
    {
      id: "build-72-weekly-focus",
      badge: "Dashboard",
      title: "Interactive Weekly Nutri-Score Focus",
      body: "Track Mon–Sun Nutri-Score grades at a glance and tap any day for a meal-by-meal spotlight on your Dashboard.",
      icon: "dashboard",
      action: {
        label: "View Dashboard",
        target: "dashboard",
      },
    },
  ],
  74: [
    {
      id: "build-74-home-widgets",
      badge: "Widgets",
      title: "New Activity & Three-Donut Widgets",
      body: "Add the new Diana Daily Summary widget for Activity steps, Calories, and Macros in three donuts, or pick Diana Calories & Steps with an inner steps ring.",
      icon: "dashboard",
      action: {
        label: "Open Dashboard",
        target: "dashboard",
      },
    },
    {
      id: "build-74-guided-setup",
      badge: "New",
      title: "Faster Setup for Daily Logging",
      body: "Revisit your daily calorie target, macro style, Apple Health / Health Connect sync, and smart reminders anytime in Guided Setup.",
      icon: "bolt",
      action: {
        label: "Open Guided Setup",
        target: "onboarding",
      },
    },
    {
      id: "build-74-ai-snap",
      badge: "Log Food",
      title: "Snap or Fast-Log in Seconds",
      body: "Jump straight into AI Snap for instant plate macros or use Fast Log for 1-tap recents, barcode scans, and offline food search.",
      icon: "camera",
      action: {
        label: "Try AI Snap",
        target: "ai-snap",
      },
    },
    {
      id: "build-74-release-tours",
      badge: "What's New",
      title: "Guided Release Tours",
      body: "Every new release now highlights user-facing improvements step by step with direct shortcuts — replayable anytime from More & Settings.",
      icon: "sparkle",
      action: {
        label: "Open Dashboard",
        target: "dashboard",
      },
    },
  ],
  75: [
    {
      id: "build-75-food-location",
      badge: "Food Log",
      title: "Tag Meals with Places & Maps",
      body: "Automatically tag today's meals with the restaurant, cafe, or shop name, toggle or pick places right inside Add Food, change or remove locations for a whole hour, and tap any venue pill to open Google Maps.",
      icon: "location",
      action: {
        label: "Open Food Log",
        target: "food-log",
      },
    },
    {
      id: "build-75-activity-today",
      badge: "Dashboard",
      title: "Today's Activity Hero & Log",
      body: "See Today's steps and active burn front and center on your Dashboard, and tap the card for 7D, 30D, and 90D averages plus a scrollable daily log.",
      icon: "dashboard",
      action: {
        label: "View Dashboard",
        target: "dashboard",
      },
    },
  ],
  76: [
    {
      id: "build-76-manual-body-fat",
      badge: "Body Tracking",
      title: "Log Body Fat % with Weight",
      body: "Optionally enter your body fat % whenever you log weight manually — from Quick Add or Weight & Health Connect settings — and track your trend on the Dashboard.",
      icon: "dashboard",
      action: {
        label: "View Dashboard",
        target: "dashboard",
      },
    },
  ],
};

function extractSlideTitle(body: string, build: number): string {
  const colonIdx = body.indexOf(":");
  if (colonIdx >= 3 && colonIdx <= 48) {
    const candidate = body.slice(0, colonIdx).trim();
    if (candidate.length >= 3 && !/\d$/.test(candidate)) {
      return candidate;
    }
  }
  return `New in Build ${build}`;
}

export function getLatestAvailableReleaseTour(maxBuild?: number): WhatsNewTourPayload | null {
  const hasMaxBuild = maxBuild !== undefined && Number.isInteger(maxBuild) && maxBuild > 0;
  const builds = Object.keys(RELEASE_TOURS)
    .map((key) => Number(key))
    .filter((build) => {
      if (!Number.isInteger(build) || build <= 0) return false;
      if (hasMaxBuild && build > maxBuild) return false;
      const slides = RELEASE_TOURS[build];
      return Array.isArray(slides) && slides.length > 0;
    })
    .sort((a, b) => b - a);

  const latestBuild = builds[0];
  if (latestBuild === undefined) {
    return null;
  }

  const slides = RELEASE_TOURS[latestBuild];
  if (!slides || slides.length === 0) {
    return null;
  }

  return { build: latestBuild, slides };
}

export function resolveReleaseTour(
  payload: WhatsNewPayload | null,
  opts?: { allowLatestFallback?: boolean },
): WhatsNewTourPayload | null {
  if (payload) {
    const curated = RELEASE_TOURS[payload.build];
    if (curated && curated.length > 0) {
      return { build: payload.build, slides: curated };
    }

    const userFacingItems = filterUserFacingChangelogItems(payload.items);
    if (userFacingItems.length > 0) {
      const slides: WhatsNewTourSlide[] = userFacingItems.map((item, idx) => ({
        id: `build-${payload.build}-item-${idx + 1}`,
        badge: `Build ${payload.build}`,
        title: extractSlideTitle(item, payload.build),
        body: item,
        icon: "sparkle",
      }));
      return { build: payload.build, slides };
    }
  }

  if (opts?.allowLatestFallback) {
    return getLatestAvailableReleaseTour(payload?.build);
  }

  return null;
}
