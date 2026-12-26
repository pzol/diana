const { withGradleProperties } = require("@expo/config-plugins");

const DEFAULT_ANDROID_ARCHS = "arm64-v8a";
const DEFAULT_GRADLE_JVMARGS = "-Xmx4096m -XX:MaxMetaspaceSize=1024m";

/**
 * Pure helper to upsert a Gradle property in Expo's gradle.properties modResults array.
 * Exported for unit testing.
 */
function upsertGradleProperty(properties, key, value) {
  const existing = properties.find((item) => item.type === "property" && item.key === key);
  if (existing) {
    existing.value = value;
  } else {
    properties.push({ type: "property", key, value });
  }
  return properties;
}

/**
 * Resolves the target Android ABIs from DIANA_ANDROID_ARCHS (default: arm64-v8a).
 * Pass DIANA_ANDROID_ARCHS=armeabi-v7a,arm64-v8a for multi-ABI store releases.
 */
function resolveAndroidArchs(env = process.env) {
  const raw = typeof env.DIANA_ANDROID_ARCHS === "string" ? env.DIANA_ANDROID_ARCHS.trim() : "";
  return raw.length > 0 ? raw : DEFAULT_ANDROID_ARCHS;
}

/**
 * Expo config plugin to optimize Android Gradle build CPU, RAM, and APK size:
 * - Enables Gradle local build cache (`org.gradle.caching=true`).
 * - Raises Gradle JVM heap (`-Xmx4096m -XX:MaxMetaspaceSize=1024m`) to avoid GC thrashing under R8 + parallel builds.
 * - Restricts `reactNativeArchitectures` to `arm64-v8a` by default (overridable via `DIANA_ANDROID_ARCHS`),
 *   avoiding 4x native C++/NDK compilation and cutting local APK size by ~66%.
 */
function withAndroidBuildPerf(config) {
  return withGradleProperties(config, (mod) => {
    upsertGradleProperty(mod.modResults, "org.gradle.caching", "true");
    upsertGradleProperty(mod.modResults, "org.gradle.jvmargs", DEFAULT_GRADLE_JVMARGS);
    upsertGradleProperty(mod.modResults, "reactNativeArchitectures", resolveAndroidArchs());
    return mod;
  });
}

withAndroidBuildPerf.upsertGradleProperty = upsertGradleProperty;
withAndroidBuildPerf.resolveAndroidArchs = resolveAndroidArchs;
withAndroidBuildPerf.DEFAULT_ANDROID_ARCHS = DEFAULT_ANDROID_ARCHS;
withAndroidBuildPerf.DEFAULT_GRADLE_JVMARGS = DEFAULT_GRADLE_JVMARGS;

module.exports = withAndroidBuildPerf;
