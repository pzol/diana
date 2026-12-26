import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const plugin = require("../../plugins/withFastAndroidBuild.js") as {
  upsertProperty: (props: { type: string; key: string; value: string }[], key: string, value: string) => void;
  resolveAndroidAbis: (env?: Record<string, string | undefined>) => string;
  DEFAULT_ANDROID_ABIS: string;
};

test("resolveAndroidAbis defaults to universal 4-ABI and honors DIANA_ANDROID_ABIS / DIANA_ANDROID_ARCHS", () => {
  assert.equal(plugin.resolveAndroidAbis({}), plugin.DEFAULT_ANDROID_ABIS);
  assert.equal(plugin.resolveAndroidAbis({ DIANA_ANDROID_ABIS: "   " }), plugin.DEFAULT_ANDROID_ABIS);
  assert.equal(plugin.resolveAndroidAbis({ DIANA_ANDROID_ABIS: "arm64-v8a" }), "arm64-v8a");
  assert.equal(plugin.resolveAndroidAbis({ DIANA_ANDROID_ARCHS: "armeabi-v7a,arm64-v8a" }), "armeabi-v7a,arm64-v8a");
});

test("upsertProperty updates existing keys in place and appends missing keys", () => {
  const props = [
    { type: "property", key: "reactNativeArchitectures", value: "armeabi-v7a,arm64-v8a,x86,x86_64" },
    { type: "property", key: "org.gradle.parallel", value: "true" },
  ];

  plugin.upsertProperty(props, "reactNativeArchitectures", "arm64-v8a");
  plugin.upsertProperty(props, "org.gradle.caching", "true");

  assert.equal(props.length, 3);
  assert.equal(props[0]?.value, "arm64-v8a");
  assert.equal(props[2]?.key, "org.gradle.caching");
  assert.equal(props[2]?.value, "true");
});
