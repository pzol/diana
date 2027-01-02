import { normalizePolish } from "@diana/contracts";
import type { IconName } from "@/ui";

export type SettingsRoute =
  | "/settings/sync"
  | "/settings/friends"
  | "/settings/ai-credits"
  | "/settings/weight"
  | "/settings/appearance"
  | "/settings/dashboard"
  | "/settings/preferences"
  | "/settings/health-profiles"
  | "/settings/reminders"
  | "/settings/privacy"
  | "/settings/food-database"
  | "/settings/data"
  | "/onboarding?replay=1";

export type SettingsSearchAction = "open-whats-new";

export type SettingsSearchItem = {
  readonly id: string;
  readonly title: string;
  readonly section: string;
  readonly description: string;
  readonly route?: SettingsRoute;
  readonly action?: SettingsSearchAction;
  readonly icon: IconName;
  readonly keywords: readonly string[];
};

export const SETTINGS_PULL_SEARCH_THRESHOLD = 36;

export const SETTINGS_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  // 1. Account & Server Sync
  {
    id: "sync-account",
    title: "Account & Server Sync",
    section: "Account & Server Sync",
    description: "Google Sign-In, Sign in with Apple, Sync Now & Restore from Server",
    route: "/settings/sync",
    icon: "cloud",
    keywords: [
      "account",
      "sync",
      "cloud",
      "server",
      "google",
      "apple",
      "sign in",
      "signin",
      "login",
      "logout",
      "sign out",
      "restore",
      "backup",
      "sync now",
    ],
  },
  {
    id: "sync-delete-account",
    title: "Delete Account",
    section: "Account & Server Sync",
    description: "Permanently erase your account and cloud-synced data",
    route: "/settings/sync",
    icon: "cloud",
    keywords: ["delete", "account", "remove", "erase", "close account", "gdpr", "permanently"],
  },

  // 2. Friends
  {
    id: "friends-manage",
    title: "Friends",
    section: "Friends",
    description: "Invite friends, accept requests & manage who can see your food log",
    route: "/settings/friends",
    icon: "users",
    keywords: ["friends", "friend", "invite", "invites", "share", "food log", "copy meals", "partner", "couple"],
  },
  {
    id: "friends-share-food-log",
    title: "Share Food Log with Friends",
    section: "Friends",
    description: "Control per-friend read-only access to your daily food log",
    route: "/settings/friends",
    icon: "users",
    keywords: [
      "friends",
      "friend",
      "invite",
      "share",
      "food log",
      "copy meals",
      "partner",
      "couple",
      "read-only",
      "permission",
    ],
  },

  // 3. AI Credits
  {
    id: "ai-food-credits",
    title: "AI Food Credits",
    section: "AI Credits",
    description: "View remaining AI meal scanning credits and balance",
    route: "/settings/ai-credits",
    icon: "sparkle",
    keywords: ["ai", "credits", "balance", "free credits", "photo", "camera", "scan", "tokens", "quota"],
  },
  {
    id: "ai-last-7-days-usage",
    title: "Last 7 Days Usage",
    section: "AI Credits",
    description: "Daily breakdown of AI credit usage over the past week",
    route: "/settings/ai-credits",
    icon: "sparkle",
    keywords: ["ai", "usage", "7 days", "weekly", "history", "credits", "chart", "activity"],
  },

  // 3. Weight & Health Connect
  {
    id: "weight-health-connect",
    title: "Weight & Health Connect",
    section: "Weight & Health Connect",
    description: "Health Connect / Apple Health body sync, auto-sync & manual weigh-ins",
    route: "/settings/weight",
    icon: "scale",
    keywords: [
      "weight",
      "scale",
      "weigh-in",
      "weigh in",
      "health connect",
      "apple health",
      "healthkit",
      "auto-sync",
      "body",
      "kg",
      "trend",
    ],
  },

  // 4. Appearance & Display
  {
    id: "appearance-mode",
    title: "Appearance",
    section: "Appearance & Display",
    description: "Choose System, Light, or Dark mode",
    route: "/settings/appearance",
    icon: "sun",
    keywords: ["appearance", "display", "theme", "mode", "system", "light", "dark", "dark mode", "night"],
  },
  {
    id: "appearance-color-theme",
    title: "Color theme",
    section: "Appearance & Display",
    description:
      "6 curated palettes: Emerald, Indigo & Blaze, Koiai & Ake, Wreath & Wood, Fir & Bonfire, Obsidian & Koi",
    route: "/settings/appearance",
    icon: "sun",
    keywords: [
      "color",
      "colour",
      "theme",
      "palette",
      "accent",
      "emerald",
      "indigo",
      "blaze",
      "koiai",
      "ake",
      "wreath",
      "wood",
      "fir",
      "bonfire",
      "obsidian",
      "koi",
    ],
  },
  {
    id: "appearance-all-24-hours",
    title: "Show all 24 timeline hours",
    section: "Appearance & Display",
    description: "Show 00:00–23:00 on the food timeline instead of 06:00–23:00",
    route: "/settings/appearance",
    icon: "sun",
    keywords: ["24", "24h", "hours", "timeline", "midnight", "schedule", "night", "display"],
  },
  {
    id: "appearance-live-activity",
    title: "Lock Screen Live Activity",
    section: "Appearance & Display",
    description: "Show live daily calories and macros on the Lock Screen",
    route: "/settings/appearance",
    icon: "sun",
    keywords: ["live activity", "lock screen", "dynamic island", "widget", "notification", "ios", "android"],
  },

  // 5. Dashboard
  {
    id: "dashboard-cards-layout",
    title: "Dashboard cards & order",
    section: "Dashboard",
    description: "Show, hide, and drag-to-reorder cards on your Dashboard",
    route: "/settings/dashboard",
    icon: "dashboard",
    keywords: [
      "dashboard",
      "cards",
      "layout",
      "reorder",
      "drag",
      "hide",
      "show",
      "toggle",
      "customize",
      "customise",
      "order",
      "reset",
    ],
  },

  // 6. Optional Trackers
  {
    id: "prefs-show-alcohol",
    title: "Show alcohol",
    section: "Optional Trackers",
    description: "Display alcohol grams and standard drinks in logs and summaries",
    route: "/settings/preferences",
    icon: "settings",
    keywords: ["alcohol", "drinks", "ethanol", "beer", "wine", "spirits", "sober"],
  },
  {
    id: "prefs-standard-drink-size",
    title: "Standard drink size",
    section: "Optional Trackers",
    description: "Set pure alcohol grams per standard drink (10 g, 14 g, or 8 g)",
    route: "/settings/preferences",
    icon: "settings",
    keywords: ["standard drink", "alcohol", "grams", "10g", "14g", "8g", "10 g", "14 g", "8 g", "unit"],
  },
  {
    id: "prefs-alcohol-streak-start",
    title: "Alcohol streak start date",
    section: "Optional Trackers",
    description: "Set the starting date for your alcohol-free streak",
    route: "/settings/preferences",
    icon: "settings",
    keywords: ["alcohol", "streak", "start date", "sober", "sobriety", "dry", "days"],
  },
  {
    id: "prefs-bowel-tracking",
    title: "Enable bowel tracking",
    section: "Optional Trackers",
    description: "Track Bristol Stool Scale entries and gut trends",
    route: "/settings/preferences",
    icon: "settings",
    keywords: ["bowel", "bristol", "stool", "scale", "gut", "digestion", "poop", "ibs", "health"],
  },
  {
    id: "prefs-meal-medals",
    title: "Meal Medals & Celebrations",
    section: "Optional Trackers",
    description: "Show surprise meal medal toasts, seasonal album progress, and Collector XP",
    route: "/settings/preferences",
    icon: "settings",
    keywords: ["medals", "trophies", "xp", "leagues", "celebrations", "gamification", "vault", "seasons"],
  },

  // 6. Health & Allergies
  {
    id: "health-profiles",
    title: "Health Profiles",
    section: "Health & Allergies",
    description: "Show meal guidance for Heart, Diabetes, Gout, Kidney and more",
    route: "/settings/health-profiles",
    icon: "checkCircle",
    keywords: [
      "health",
      "profiles",
      "heart",
      "diabetes",
      "gout",
      "kidney",
      "cholesterol",
      "sodium",
      "purine",
      "medical",
      "conditions",
    ],
  },
  {
    id: "health-allergies",
    title: "Allergies & Sensitivities",
    section: "Health & Allergies",
    description: "Flag Gluten, Dairy, Nuts, Peanuts, Eggs, Soy, Fish, Shellfish and more",
    route: "/settings/health-profiles",
    icon: "checkCircle",
    keywords: [
      "allergies",
      "allergen",
      "sensitivities",
      "intolerance",
      "gluten",
      "dairy",
      "lactose",
      "nuts",
      "peanuts",
      "eggs",
      "soy",
      "fish",
      "shellfish",
      "celiac",
    ],
  },

  // 7. Reminders & Notifications
  {
    id: "reminders-permission",
    title: "Notification Permission",
    section: "Reminders & Notifications",
    description: "Grant OS notification access and send a test reminder",
    route: "/settings/reminders",
    icon: "bell",
    keywords: ["notification", "permission", "allow", "push", "alerts", "test reminder", "send test"],
  },
  {
    id: "reminders-exact-timing",
    title: "Exact Timing (Android)",
    section: "Reminders & Notifications",
    description: "Allow exact alarm scheduling on Android for on-time reminders",
    route: "/settings/reminders",
    icon: "bell",
    keywords: ["exact", "timing", "alarm", "android", "schedule", "battery", "reminders"],
  },
  {
    id: "reminders-all",
    title: "All Reminders",
    section: "Reminders & Notifications",
    description: "Master toggle for all smart reminders and notifications",
    route: "/settings/reminders",
    icon: "bell",
    keywords: ["reminders", "notifications", "enable", "disable", "mute", "toggle", "all"],
  },
  {
    id: "reminders-quiet-hours",
    title: "Quiet Hours",
    section: "Reminders & Notifications",
    description: "Silence reminders during your overnight do-not-disturb window",
    route: "/settings/reminders",
    icon: "bell",
    keywords: ["quiet", "hours", "dnd", "do not disturb", "sleep", "night", "silent", "mute"],
  },
  {
    id: "reminders-weekly-checkin",
    title: "Weekly Check-In",
    section: "Reminders & Notifications",
    description: "Reminder to complete your weekly macro and expenditure check-in",
    route: "/settings/reminders",
    icon: "bell",
    keywords: ["weekly", "check-in", "checkin", "coaching", "targets", "macros", "reminder"],
  },
  {
    id: "reminders-weekly-recap",
    title: "Weekly Review Recap",
    section: "Reminders & Notifications",
    description: "Notification for your weekly nutrition review and summary",
    route: "/settings/reminders",
    icon: "bell",
    keywords: ["weekly", "review", "recap", "summary", "report", "reminder"],
  },
  {
    id: "reminders-meal-nudge",
    title: "Usual-Hour Meal Nudge",
    section: "Reminders & Notifications",
    description: "Gentle reminder around the hours you usually log meals",
    route: "/settings/reminders",
    icon: "bell",
    keywords: ["meal", "nudge", "usual", "hour", "logging", "food", "reminder"],
  },
  {
    id: "reminders-evening-closeout",
    title: "Evening Close-Out",
    section: "Reminders & Notifications",
    description: "Evening reminder to finish logging your day",
    route: "/settings/reminders",
    icon: "bell",
    keywords: ["evening", "close-out", "closeout", "end of day", "night", "finish", "reminder"],
  },
  {
    id: "reminders-morning-weighin",
    title: "Morning Weigh-In",
    section: "Reminders & Notifications",
    description: "Morning reminder to step on the scale and log weight",
    route: "/settings/reminders",
    icon: "bell",
    keywords: ["morning", "weigh-in", "weighin", "weight", "scale", "reminder"],
  },
  {
    id: "reminders-comeback-nudges",
    title: "Comeback nudges",
    section: "Reminders & Notifications",
    description: "Zero-guilt Fibonacci reminders (1d, 3d, 5d, 8d, 13d) after >24h without a food log",
    route: "/settings/reminders",
    icon: "bell",
    keywords: ["inactivity", "comeback", "fibonacci", "reminders", "nudges", "pause"],
  },
  {
    id: "reminders-upcoming",
    title: "Upcoming Scheduled",
    section: "Reminders & Notifications",
    description: "Inspect upcoming scheduled notifications and send a test reminder",
    route: "/settings/reminders",
    icon: "bell",
    keywords: ["upcoming", "scheduled", "queue", "next", "test", "send test reminder", "notifications"],
  },

  // 8. Privacy & Diagnostics
  {
    id: "privacy-system-permissions",
    title: "System Permissions",
    section: "Privacy & Diagnostics",
    description:
      "Audit and re-request Camera, Photos, Microphone, Location, Notifications, Exact Alarms & Health access",
    route: "/settings/privacy",
    icon: "settings",
    keywords: [
      "permissions",
      "system permissions",
      "camera",
      "photos",
      "photo library",
      "microphone",
      "speech",
      "location",
      "gps",
      "notifications",
      "exact alarms",
      "health connect",
      "apple health",
      "privacy",
      "diagnostics",
    ],
  },
  {
    id: "privacy-usage-analytics",
    title: "Usage Analytics",
    section: "Privacy & Diagnostics",
    description: "Control anonymous product usage analytics",
    route: "/settings/privacy",
    icon: "settings",
    keywords: ["privacy", "analytics", "telemetry", "tracking", "usage", "diagnostics", "opt out"],
  },
  {
    id: "privacy-error-reporting",
    title: "Error & Crash Reporting",
    section: "Privacy & Diagnostics",
    description: "Control automatic crash and diagnostic error reports",
    route: "/settings/privacy",
    icon: "settings",
    keywords: ["privacy", "error", "crash", "reporting", "diagnostics", "bugs", "sentry", "logs"],
  },
  {
    id: "privacy-store-ai-photos",
    title: "Store AI Food Photos",
    section: "Privacy & Diagnostics",
    description: "Save downscaled meal photos with AI-logged entries and sync them across devices",
    route: "/settings/privacy",
    icon: "settings",
    keywords: ["privacy", "ai", "food", "photos", "meal", "camera", "store", "save", "sync", "images"],
  },
  {
    id: "privacy-log-food-location",
    title: "Log Food Location",
    section: "Privacy & Diagnostics",
    description: "Tag today's eaten foods with nearby restaurants or places using foreground location",
    route: "/settings/privacy",
    icon: "settings",
    keywords: ["privacy", "location", "gps", "places", "google places", "restaurant", "cafe", "map", "tag", "food log"],
  },
  {
    id: "privacy-delete-ai-photos",
    title: "Delete Saved AI Food Photos",
    section: "Privacy & Diagnostics",
    description: "Remove all saved AI meal photos from this device and synced devices",
    route: "/settings/privacy",
    icon: "settings",
    keywords: ["privacy", "delete", "remove", "clear", "ai", "food", "photos", "storage", "images"],
  },

  // 9. Food Database
  {
    id: "fooddb-polish-sqlite",
    title: "On-Device Polish SQLite Database",
    section: "Food Database",
    description: "Offline Polish food catalog and Update Food Database action",
    route: "/settings/food-database",
    icon: "search",
    keywords: [
      "food database",
      "sqlite",
      "polish",
      "polska",
      "offline",
      "on-device",
      "update",
      "update food database",
      "catalog",
      "staples",
    ],
  },
  {
    id: "fooddb-off-pl",
    title: "Open Food Facts Poland",
    section: "Food Database",
    description: "Online Polish product search and barcode lookup",
    route: "/settings/food-database",
    icon: "search",
    keywords: ["open food facts", "off", "off pl", "poland", "polish", "online", "barcode", "products"],
  },
  {
    id: "fooddb-off-us",
    title: "Open Food Facts US",
    section: "Food Database",
    description: "Online US packaged food search via Open Food Facts",
    route: "/settings/food-database",
    icon: "search",
    keywords: ["open food facts", "off", "off us", "us", "usa", "united states", "online", "barcode"],
  },
  {
    id: "fooddb-fatsecret",
    title: "FatSecret",
    section: "Food Database",
    description: "Online FatSecret food and nutrition database search",
    route: "/settings/food-database",
    icon: "search",
    keywords: ["fatsecret", "fat secret", "online", "food database", "search", "nutrition"],
  },
  {
    id: "fooddb-nutriscore",
    title: "Meal Nutri-Score",
    section: "Food Database",
    description: "Choose Satiety / Macro-NRF or Nutri-Score 2023 EU meal scoring",
    route: "/settings/food-database",
    icon: "search",
    keywords: ["nutri-score", "nutriscore", "satiety", "macro-nrf", "nrf", "eu", "2023", "score", "grade"],
  },
  {
    id: "fooddb-glycemic-index",
    title: "Show Glycemic Index (GI / GL)",
    section: "Food Database",
    description: "Display Glycemic Index (GI) and Glycemic Load (GL) badges",
    route: "/settings/food-database",
    icon: "search",
    keywords: ["glycemic", "index", "load", "gi", "gl", "blood sugar", "glucose", "carbs"],
  },

  // 10. Import, Export & Data
  {
    id: "data-export-csv",
    title: "Export CSV",
    section: "Import, Export & Data",
    description: "Export your food log entries to a CSV backup file",
    route: "/settings/data",
    icon: "swapVertical",
    keywords: ["export", "csv", "backup", "download", "spreadsheet", "data", "food log"],
  },
  {
    id: "data-import-csv",
    title: "Import CSV",
    section: "Import, Export & Data",
    description: "Import food logs from MacroFactor CSV exports",
    route: "/settings/data",
    icon: "swapVertical",
    keywords: ["import", "csv", "macrofactor", "migrate", "upload", "restore", "data"],
  },
  {
    id: "data-recipes-csv",
    title: "Recipes CSV",
    section: "Import, Export & Data",
    description: "Export or import your saved custom recipes as CSV",
    route: "/settings/data",
    icon: "swapVertical",
    keywords: ["recipes", "csv", "export", "import", "custom", "meals", "backup"],
  },
  {
    id: "data-export-bowel-csv",
    title: "Export bowel log CSV",
    section: "Import, Export & Data",
    description: "Download your Bristol Stool Scale history as a CSV file",
    route: "/settings/data",
    icon: "swapVertical",
    keywords: ["bowel", "export", "csv", "bristol", "stool", "backup", "doctor", "download"],
  },
  {
    id: "data-clear-all-logs",
    title: "Clear All Logs",
    section: "Import, Export & Data",
    description: "Erase all local food logs and reset local data on this device",
    route: "/settings/data",
    icon: "swapVertical",
    keywords: ["clear", "logs", "local data", "delete", "reset", "wipe", "erase", "storage"],
  },

  // 11. Help & Setup
  {
    id: "help-guided-setup",
    title: "Guided Setup",
    section: "Help & Setup",
    description: "Set up logging, daily target & optional integrations",
    route: "/onboarding?replay=1",
    icon: "sparkle",
    keywords: ["onboarding", "guided", "setup", "welcome", "tour", "first run", "get started"],
  },
  {
    id: "help-whats-new-tour",
    title: "What's New Tour",
    section: "Help & Setup",
    description: "Replay the guided tour of recent features",
    action: "open-whats-new",
    icon: "sparkle",
    keywords: ["whats new", "what's new", "release", "tour", "changelog", "updates"],
  },
];

function containsAtWordStart(text: string, needle: string): boolean {
  let pos = text.indexOf(needle);
  while (pos !== -1) {
    if (pos === 0 || text.charAt(pos - 1) === " ") return true;
    pos = text.indexOf(needle, pos + 1);
  }
  return false;
}

function scoreItem(item: SettingsSearchItem, normalizedQuery: string, tokens: readonly string[]): number | null {
  const normTitle = normalizePolish(item.title);
  const normSection = normalizePolish(item.section);
  const normDesc = normalizePolish(item.description);
  const normKeywords = item.keywords.map(normalizePolish);

  const haystack = `${normTitle} ${normSection} ${normDesc} ${normKeywords.join(" ")}`;
  for (const token of tokens) {
    if (!haystack.includes(token)) {
      return null;
    }
  }

  if (normTitle === normalizedQuery) return 1;
  if (normTitle.startsWith(normalizedQuery)) return 2;
  if (containsAtWordStart(normTitle, normalizedQuery)) return 3;
  if (normTitle.includes(normalizedQuery)) return 4;
  if (tokens.every((token) => normTitle.includes(token))) return 5;
  if (normSection.startsWith(normalizedQuery) || normKeywords.some((keyword) => keyword.startsWith(normalizedQuery))) {
    return 6;
  }
  return 7;
}

export function searchSettings(
  query: string,
  items: readonly SettingsSearchItem[] = SETTINGS_SEARCH_ITEMS,
): readonly SettingsSearchItem[] {
  const normalizedQuery = normalizePolish(query);
  if (!normalizedQuery) return [];

  const tokens = normalizedQuery.split(" ");
  const ranked: { readonly item: SettingsSearchItem; readonly rank: number; readonly index: number }[] = [];

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!item) continue;
    const rank = scoreItem(item, normalizedQuery, tokens);
    if (rank !== null) {
      ranked.push({ item, rank, index });
    }
  }

  ranked.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return ranked.map((entry) => entry.item);
}

export function shouldRevealSettingsSearch(input: {
  offsetY?: number;
  isDragging?: boolean;
  pullDeltaY?: number;
  alreadyOpen: boolean;
}): boolean {
  if (input.alreadyOpen) return false;
  if (input.offsetY !== undefined && input.isDragging === true && input.offsetY <= -SETTINGS_PULL_SEARCH_THRESHOLD) {
    return true;
  }
  if (input.pullDeltaY !== undefined && input.pullDeltaY >= SETTINGS_PULL_SEARCH_THRESHOLD) {
    return true;
  }
  return false;
}
