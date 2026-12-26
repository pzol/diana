const fs = require("node:fs");
const path = require("node:path");
const { withDangerousMod, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require("@expo/config-plugins");

const APP_GROUP_ID = "group.app.diana.calories";
const WIDGET_TARGET_NAME = "DianaWidgetExtension";
const WIDGET_ENTITLEMENTS_FILE = `${WIDGET_TARGET_NAME}.entitlements`;
const WIDGET_FILES = ["DianaWidget.swift", "DianaLiveActivityAttributes.swift", "Info.plist", WIDGET_ENTITLEMENTS_FILE];
const WIDGET_SOURCE_FILES = ["DianaWidget.swift", "DianaLiveActivityAttributes.swift"];

function widgetInfoPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key>
  <string>Diana</string>
  <key>CFBundleExecutable</key>
  <string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key>
  <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key>
  <string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key>
  <string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key>
  <string>$(CURRENT_PROJECT_VERSION)</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.widgetkit-extension</string>
  </dict>
</dict>
</plist>
`;
}

function widgetEntitlementsPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.application-groups</key>
  <array>
    <string>${APP_GROUP_ID}</string>
  </array>
</dict>
</plist>
`;
}

/**
 * Expo config plugin for Diana's native Home Screen Widget:
 * - Android: Provided via the autolinked local Expo module (`modules/diana-widget`), which merges
 *   `DianaWidgetProvider`, layouts, drawables, and `diana_widget_info.xml` into the Android app.
 * - iOS:
 *   1. Adds App Group (`group.app.diana.calories`) entitlement to the main app target.
 *   2. Copies `DianaWidget.swift`, `Info.plist`, and `DianaWidgetExtension.entitlements` into
 *      `ios/DianaWidgetExtension/`.
 *   3. Idempotently adds the `DianaWidgetExtension` (`app.diana.calories.widget`) WidgetKit target
 *      to the generated Xcode project.
 */
function withDianaWidget(config) {
  // 1. Add App Group entitlement to main iOS app target.
  config = withEntitlementsPlist(config, (mod) => {
    const existing = Array.isArray(mod.modResults["com.apple.security.application-groups"])
      ? mod.modResults["com.apple.security.application-groups"]
      : [];
    if (!existing.includes(APP_GROUP_ID)) {
      mod.modResults["com.apple.security.application-groups"] = [...existing, APP_GROUP_ID];
    }
    return mod;
  });

  // 1b. Enable iOS Live Activities in the main app Info.plist.
  config = withInfoPlist(config, (mod) => {
    mod.modResults.NSSupportsLiveActivities = true;
    return mod;
  });

  // 2. Copy SwiftUI widget & Live Activity sources + Info.plist + entitlements into ios/DianaWidgetExtension/.
  config = withDangerousMod(config, [
    "ios",
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot;
      const iosRoot = mod.modRequest.platformProjectRoot;
      const widgetDir = path.join(iosRoot, WIDGET_TARGET_NAME);
      fs.mkdirSync(widgetDir, { recursive: true });

      const widgetSrc = path.join(projectRoot, "modules", "diana-widget", "ios-widget", "DianaWidget.swift");
      const liveActivityAttrsSrc = path.join(
        projectRoot,
        "modules",
        "diana-widget",
        "ios",
        "DianaLiveActivityAttributes.swift",
      );
      fs.copyFileSync(widgetSrc, path.join(widgetDir, "DianaWidget.swift"));
      fs.copyFileSync(liveActivityAttrsSrc, path.join(widgetDir, "DianaLiveActivityAttributes.swift"));
      fs.writeFileSync(path.join(widgetDir, "Info.plist"), widgetInfoPlist(), "utf8");
      fs.writeFileSync(path.join(widgetDir, WIDGET_ENTITLEMENTS_FILE), widgetEntitlementsPlist(), "utf8");

      return mod;
    },
  ]);

  // 3. Idempotently add or update the WidgetKit app extension target in the Xcode project.
  config = withXcodeProject(config, (mod) => {
    const xcodeProject = mod.modResults;
    const appBundleId = mod.ios?.bundleIdentifier || "app.diana.calories";
    const widgetBundleId = `${appBundleId}.widget`;
    const marketingVersion = mod.version || "1.0.0";
    const buildVersion = mod.ios?.buildNumber || "1";

    const mainTarget = xcodeProject.getFirstTarget();
    let developmentTeam;
    let mainDeploymentTarget;
    if (mainTarget) {
      const mainConfigListUuid = mainTarget.firstTarget.buildConfigurationList;
      const configLists = xcodeProject.pbxXCConfigurationList();
      const buildConfigs = xcodeProject.pbxXCBuildConfigurationSection();
      const list = configLists[mainConfigListUuid];
      if (list && Array.isArray(list.buildConfigurations)) {
        for (const entry of list.buildConfigurations) {
          const cfg = buildConfigs[entry.value];
          if (!developmentTeam && cfg?.buildSettings?.DEVELOPMENT_TEAM) {
            developmentTeam = cfg.buildSettings.DEVELOPMENT_TEAM;
          }
          if (!mainDeploymentTarget && cfg?.buildSettings?.IPHONEOS_DEPLOYMENT_TARGET) {
            mainDeploymentTarget = String(cfg.buildSettings.IPHONEOS_DEPLOYMENT_TARGET).replace(/^"|"$/g, "");
          }
        }
      }
    }
    const widgetDeploymentTarget =
      mainDeploymentTarget && Number.parseFloat(mainDeploymentTarget) >= 16.4 ? mainDeploymentTarget : "16.4";

    const nativeTargets = xcodeProject.pbxNativeTargetSection();
    const existing = Object.values(nativeTargets).find(
      (t) =>
        t && typeof t === "object" && typeof t.name === "string" && t.name.replace(/^"|"$/g, "") === WIDGET_TARGET_NAME,
    );

    let targetConfigListUuid;
    if (existing) {
      targetConfigListUuid = existing.buildConfigurationList;
      // Ensure DianaLiveActivityAttributes.swift is attached to an existing extension target on incremental prebuild.
      const existingUuid = Object.keys(nativeTargets).find((key) => nativeTargets[key] === existing);
      const widgetGroupKey = xcodeProject.findPBXGroupKey({ name: WIDGET_TARGET_NAME });
      const widgetGroup = widgetGroupKey ? xcodeProject.getPBXGroupByKey(widgetGroupKey) : null;
      const hasAttrsFile = Array.isArray(widgetGroup?.children)
        ? widgetGroup.children.some(
            (child) =>
              child &&
              typeof child.comment === "string" &&
              child.comment.replace(/^"|"$/g, "") === "DianaLiveActivityAttributes.swift",
          )
        : false;
      if (!hasAttrsFile && existingUuid && widgetGroupKey) {
        xcodeProject.addSourceFile("DianaLiveActivityAttributes.swift", { target: existingUuid }, widgetGroupKey);
      }
    } else {
      const target = xcodeProject.addTarget(WIDGET_TARGET_NAME, "app_extension", WIDGET_TARGET_NAME, widgetBundleId);

      const widgetGroup = xcodeProject.addPbxGroup(WIDGET_FILES, WIDGET_TARGET_NAME, WIDGET_TARGET_NAME);
      const rootProject = xcodeProject.getFirstProject().firstProject;
      xcodeProject.addToPbxGroup(widgetGroup.uuid, rootProject.mainGroup);

      xcodeProject.addBuildPhase(WIDGET_SOURCE_FILES, "PBXSourcesBuildPhase", "Sources", target.uuid);
      xcodeProject.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
      xcodeProject.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
      targetConfigListUuid = target.pbxNativeTarget.buildConfigurationList;
    }

    const configLists = xcodeProject.pbxXCConfigurationList();
    const buildConfigs = xcodeProject.pbxXCBuildConfigurationSection();
    const targetConfigList = targetConfigListUuid ? configLists[targetConfigListUuid] : null;
    if (targetConfigList && Array.isArray(targetConfigList.buildConfigurations)) {
      for (const entry of targetConfigList.buildConfigurations) {
        const cfg = buildConfigs[entry.value];
        if (!cfg || !cfg.buildSettings) continue;
        cfg.buildSettings.INFOPLIST_FILE = `"${WIDGET_TARGET_NAME}/Info.plist"`;
        cfg.buildSettings.CODE_SIGN_ENTITLEMENTS = `"${WIDGET_TARGET_NAME}/${WIDGET_ENTITLEMENTS_FILE}"`;
        cfg.buildSettings.PRODUCT_BUNDLE_IDENTIFIER = `"${widgetBundleId}"`;
        cfg.buildSettings.IPHONEOS_DEPLOYMENT_TARGET = widgetDeploymentTarget;
        cfg.buildSettings.SWIFT_VERSION = "5.0";
        cfg.buildSettings.TARGETED_DEVICE_FAMILY = '"1,2"';
        cfg.buildSettings.APPLICATION_EXTENSION_API_ONLY = "YES";
        cfg.buildSettings.CLANG_ENABLE_MODULES = "YES";
        cfg.buildSettings.GENERATE_INFOPLIST_FILE = "NO";
        cfg.buildSettings.MARKETING_VERSION = `"${marketingVersion}"`;
        cfg.buildSettings.CURRENT_PROJECT_VERSION = `"${buildVersion}"`;
        cfg.buildSettings.CODE_SIGN_STYLE = "Automatic";
        if (developmentTeam) {
          cfg.buildSettings.DEVELOPMENT_TEAM = developmentTeam;
        }
      }
    }

    return mod;
  });

  return config;
}

module.exports = withDianaWidget;
