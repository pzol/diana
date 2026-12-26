const { withGradleProperties } = require("@expo/config-plugins");

const DEFAULT_JVM_ARGS = "-Xmx4096m -XX:MaxMetaspaceSize=1024m";
const DEFAULT_ANDROID_ABIS = "armeabi-v7a,arm64-v8a,x86,x86_64";

function upsertProperty(properties, key, value) {
  const existing = properties.find((item) => item.type === "property" && item.key === key);
  if (existing) {
    existing.value = String(value);
  } else {
    properties.push({
      type: "property",
      key,
      value: String(value),
    });
  }
}

function resolveAndroidAbis(env = process.env) {
  const raw = (env.DIANA_ANDROID_ABIS ?? env.DIANA_ANDROID_ARCHS ?? "").trim();
  return raw.length > 0 ? raw : DEFAULT_ANDROID_ABIS;
}

/**
 * Expo config plugin that tunes Android Gradle properties for faster local & CI builds:
 * - Enables Gradle build cache and parallel project execution.
 * - Raises JVM heap to 4 GB / Metaspace to 1 GB to avoid GC pauses during Kotlin/R8 builds.
 * - Sets `reactNativeArchitectures` from `DIANA_ANDROID_ABIS` (or `DIANA_ANDROID_ARCHS`) when provided
 *   (e.g. `arm64-v8a`), and explicitly resets it to Expo's 4-ABI default when unset so overrides never stick.
 */
function withFastAndroidBuild(config) {
  return withGradleProperties(config, (mod) => {
    upsertProperty(mod.modResults, "org.gradle.caching", "true");
    upsertProperty(mod.modResults, "org.gradle.parallel", "true");
    upsertProperty(mod.modResults, "org.gradle.jvmargs", DEFAULT_JVM_ARGS);
    upsertProperty(mod.modResults, "reactNativeArchitectures", resolveAndroidAbis());

    return mod;
  });
}

withFastAndroidBuild.upsertProperty = upsertProperty;
withFastAndroidBuild.resolveAndroidAbis = resolveAndroidAbis;
withFastAndroidBuild.DEFAULT_ANDROID_ABIS = DEFAULT_ANDROID_ABIS;
withFastAndroidBuild.DEFAULT_JVM_ARGS = DEFAULT_JVM_ARGS;

module.exports = withFastAndroidBuild;
