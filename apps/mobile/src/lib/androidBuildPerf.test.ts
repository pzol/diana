import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const plugin = require("../../plugins/withAndroidBuildPerf.js") as {
  upsertGradleProperty: (
    props: { type: string; key: string; value: string }[],
    key: string,
    value: string,
  ) => { type: string; key: string; value: string }[];
  resolveAndroidArchs: (env?: Record<string, string | undefined>) => string;
  DEFAULT_ANDROID_ARCHS: string;
};

test("resolveAndroidArchs defaults to arm64-v8a and honors DIANA_ANDROID_ARCHS", () => {
  assert.equal(plugin.resolveAndroidArchs({}), "arm64-v8a");
  assert.equal(plugin.resolveAndroidArchs({ DIANA_ANDROID_ARCHS: "   " }), "arm64-v8a");
  assert.equal(plugin.resolveAndroidArchs({ DIANA_ANDROID_ARCHS: "armeabi-v7a,arm64-v8a" }), "armeabi-v7a,arm64-v8a");
});

test("upsertGradleProperty updates existing keys in place and appends missing keys", () => {
  const props = [
    { type: "property", key: "reactNativeArchitectures", value: "armeabi-v7a,arm64-v8a,x86,x86_64" },
    { type: "property", key: "org.gradle.parallel", value: "true" },
  ];

  plugin.upsertGradleProperty(props, "reactNativeArchitectures", "arm64-v8a");
  plugin.upsertGradleProperty(props, "org.gradle.caching", "true");

  assert.equal(props.length, 3);
  assert.equal(props[0]?.value, "arm64-v8a");
  assert.equal(props[2]?.key, "org.gradle.caching");
  assert.equal(props[2]?.value, "true");
});
