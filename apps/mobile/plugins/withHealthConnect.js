const {
  withAndroidManifest,
  withEntitlementsPlist,
  withGradleProperties,
  withInfoPlist,
} = require("@expo/config-plugins");

const MIN_HEALTH_CONNECT_SDK = 26;

const HEALTH_PERMISSIONS = [
  "android.permission.health.READ_WEIGHT",
  "android.permission.health.WRITE_WEIGHT",
  "android.permission.health.READ_BODY_FAT",
  "android.permission.health.READ_LEAN_BODY_MASS",
  "android.permission.health.READ_STEPS",
  "android.permission.health.READ_ACTIVE_CALORIES_BURNED",
];
const HEALTH_CONNECT_PACKAGE = "com.google.android.apps.healthdata";
const VIEW_USAGE_ACTION = "android.intent.action.VIEW_PERMISSION_USAGE";
const HEALTH_PERMISSIONS_CATEGORY = "android.intent.category.HEALTH_PERMISSIONS";
const VIEW_USAGE_ALIAS_NAME = "ViewPermissionUsageActivity";
const RATIONALE_ACTIVITY_TARGET = "app.diana.calories.healthconnect.PermissionsRationaleActivity";
const START_VIEW_USAGE_PERMISSION = "android.permission.START_VIEW_PERMISSION_USAGE";

function ensureUsesPermissions(manifest) {
  if (!Array.isArray(manifest["uses-permission"])) {
    manifest["uses-permission"] = [];
  }
  const existing = new Set(manifest["uses-permission"].map((entry) => entry?.$?.["android:name"]).filter(Boolean));
  for (const permission of HEALTH_PERMISSIONS) {
    if (!existing.has(permission)) {
      manifest["uses-permission"].push({
        $: { "android:name": permission },
      });
    }
  }
}

function ensureHealthConnectQuery(manifest) {
  if (!Array.isArray(manifest.queries)) {
    manifest.queries = [];
  }
  const hasPackage = manifest.queries.some((query) =>
    Array.isArray(query?.package)
      ? query.package.some((pkg) => pkg?.$?.["android:name"] === HEALTH_CONNECT_PACKAGE)
      : false,
  );
  if (hasPackage) return;

  if (manifest.queries.length === 0) {
    manifest.queries.push({
      package: [{ $: { "android:name": HEALTH_CONNECT_PACKAGE } }],
    });
    return;
  }

  const firstQuery = manifest.queries[0];
  if (!Array.isArray(firstQuery.package)) {
    firstQuery.package = [];
  }
  firstQuery.package.push({ $: { "android:name": HEALTH_CONNECT_PACKAGE } });
}

function ensureViewPermissionUsageAlias(application) {
  if (!Array.isArray(application["activity-alias"])) {
    application["activity-alias"] = [];
  }

  const existing = application["activity-alias"].find((alias) => alias?.$?.["android:name"] === VIEW_USAGE_ALIAS_NAME);

  if (existing) {
    existing.$["android:targetActivity"] = RATIONALE_ACTIVITY_TARGET;
    return;
  }

  application["activity-alias"].push({
    $: {
      "android:name": VIEW_USAGE_ALIAS_NAME,
      "android:exported": "true",
      "android:targetActivity": RATIONALE_ACTIVITY_TARGET,
      "android:permission": START_VIEW_USAGE_PERMISSION,
    },
    "intent-filter": [
      {
        action: [{ $: { "android:name": VIEW_USAGE_ACTION } }],
        category: [{ $: { "android:name": HEALTH_PERMISSIONS_CATEGORY } }],
      },
    ],
  });
}

/**
 * Expo config plugin for Android Health Connect and iOS Apple HealthKit sync:
 * - Sets iOS HealthKit usage descriptions and com.apple.developer.healthkit entitlement.
 * - Raises android.minSdkVersion to at least 26 (required by connect-client:1.1.0).
 * - Adds Android Health Connect permissions for weight (read/write), body fat, lean body mass,
 *   steps, and active calories burned.
 * - Adds <queries> entry for com.google.android.apps.healthdata.
 * - Adds Android 14+ ViewPermissionUsageActivity activity-alias targeting PermissionsRationaleActivity
 *   (standard launchMode, never aborting the active Health Connect permission sheet).
 */
function withHealthConnect(config) {
  config = withInfoPlist(config, (mod) => {
    mod.modResults.NSHealthShareUsageDescription =
      "Allow Diana to read your body weight, body fat percentage, lean body mass, daily steps, and active calories from Apple Health to track your trends and calibrate your activity level.";
    if (!mod.modResults.NSHealthUpdateUsageDescription) {
      mod.modResults.NSHealthUpdateUsageDescription =
        "Allow Diana to save manual weigh-ins logged in the app to Apple Health.";
    }
    return mod;
  });

  config = withEntitlementsPlist(config, (mod) => {
    mod.modResults["com.apple.developer.healthkit"] = true;
    return mod;
  });

  config = withGradleProperties(config, (mod) => {
    const existing = mod.modResults.find((item) => item.type === "property" && item.key === "android.minSdkVersion");
    if (existing) {
      const current = Number.parseInt(String(existing.value), 10);
      if (!Number.isFinite(current) || current < MIN_HEALTH_CONNECT_SDK) {
        existing.value = String(MIN_HEALTH_CONNECT_SDK);
      }
    } else {
      mod.modResults.push({
        type: "property",
        key: "android.minSdkVersion",
        value: String(MIN_HEALTH_CONNECT_SDK),
      });
    }
    return mod;
  });

  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    if (!manifest) return mod;

    ensureUsesPermissions(manifest);
    ensureHealthConnectQuery(manifest);

    const application = Array.isArray(manifest.application) ? manifest.application[0] : null;
    if (application) {
      ensureViewPermissionUsageAlias(application);
    }

    return mod;
  });
}

module.exports = withHealthConnect;
