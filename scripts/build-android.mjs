#!/usr/bin/env node
/**
 * Fast, repeatable Android release APK builder for Diana.
 *
 * Defaults to a single-ABI `arm64-v8a` build with Gradle build cache & parallel execution,
 * cutting local compile time and APK size (~3-4x smaller for Taildrop transfers).
 * Pass `--universal` for a full 4-ABI store/distribution APK.
 *
 * Automatically triggers `expo prebuild --platform android` when `android/gradlew` is missing
 * or when `versionCode` in `android/app/build.gradle` does not match `build.json`.
 *
 * Usage:
 *   npm run android:apk                         # arm64-v8a release APK
 *   npm run android:apk -- --send pzf8:         # build + Taildrop to device
 *   npm run android:apk -- --prebuild           # force expo prebuild first
 *   npm run android:apk:universal               # all 4 ABIs
 */
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");
const MOBILE_DIR = join(ROOT, "apps/mobile");
const ANDROID_DIR = join(MOBILE_DIR, "android");
const BUILDS_DIR = join(ROOT, "builds");
const IS_WIN = process.platform === "win32";
const JAVA_BIN = IS_WIN ? "bin/java.exe" : "bin/java";
const GRADLEW_BIN = IS_WIN ? "gradlew.bat" : "./gradlew";

function usage() {
  return "Usage: node scripts/build-android.mjs [--universal | --abi <abis>] [--prebuild] [--no-daemon] [--send <tailscale-peer>]";
}

export function parseArgs(argv) {
  const opts = {
    universal: false,
    abi: null,
    prebuild: false,
    noDaemon: false,
    sendPeer: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--universal") {
      opts.universal = true;
    } else if (arg === "--prebuild") {
      opts.prebuild = true;
    } else if (arg === "--no-daemon") {
      opts.noDaemon = true;
    } else if (arg === "--abi") {
      const val = argv[i + 1];
      if (!val || val.startsWith("-")) {
        throw new Error(`Missing value for --abi.\n${usage()}`);
      }
      opts.abi = val;
      i += 1;
    } else if (arg === "--send") {
      const val = argv[i + 1];
      if (!val || val.startsWith("-")) {
        throw new Error(`Missing value for --send.\n${usage()}`);
      }
      opts.sendPeer = val;
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}\n${usage()}`);
    }
  }
  if (opts.universal && opts.abi) {
    throw new Error(`Cannot combine --universal and --abi.\n${usage()}`);
  }
  return {
    ...opts,
    abi: opts.abi ?? "arm64-v8a",
  };
}

export function parseGradleVersionCode(buildGradleText) {
  const match = /^\s*versionCode\s+(\d+)\b/m.exec(buildGradleText);
  if (!match?.[1]) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function shouldRunPrebuild({ forcePrebuild, gradlewExists, gradleVersionCode, expectedBuildNumber }) {
  if (forcePrebuild) {
    return { run: true, reason: "--prebuild requested" };
  }
  if (!gradlewExists) {
    return { run: true, reason: "android/gradlew not found" };
  }
  if (gradleVersionCode !== expectedBuildNumber) {
    return {
      run: true,
      reason: `versionCode mismatch (android/app/build.gradle has ${gradleVersionCode ?? "unknown"}, build.json has ${expectedBuildNumber})`,
    };
  }
  return { run: false, reason: "android project up to date" };
}

function detectJavaHome() {
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, JAVA_BIN))) {
    return process.env.JAVA_HOME;
  }
  const candidates = [
    "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
    "/usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
    "/Applications/Android Studio.app/Contents/jbr/Contents/Home",
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, JAVA_BIN))) return dir;
  }
  if (!IS_WIN) {
    try {
      const detected = execFileSync("/usr/libexec/java_home", ["-v", "17"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (detected && existsSync(join(detected, JAVA_BIN))) return detected;
    } catch {
      // Fall through to error message below.
    }
  }
  throw new Error("Unable to locate JDK 17. Install openjdk@17 (brew install openjdk@17) or set JAVA_HOME.");
}

function detectAndroidHome() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    join(homedir(), "Library/Android/sdk"),
    join(homedir(), "Android/Sdk"),
    join(homedir(), "AppData/Local/Android/Sdk"),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (existsSync(dir)) return dir;
  }
  throw new Error("Unable to locate Android SDK. Set ANDROID_HOME or install Android Studio SDK.");
}

function readBuildNumber() {
  try {
    const parsed = JSON.parse(readFileSync(join(ROOT, "build.json"), "utf8"));
    return Number.isInteger(parsed?.number) ? parsed.number : 1;
  } catch {
    return 1;
  }
}

function readGradleVersionCode() {
  const buildGradlePath = join(ANDROID_DIR, "app/build.gradle");
  if (!existsSync(buildGradlePath)) return null;
  try {
    return parseGradleVersionCode(readFileSync(buildGradlePath, "utf8"));
  } catch {
    return null;
  }
}

function runStep(label, command, args, cwd, env) {
  const t0 = Date.now();
  console.log(`\n==> ${label}`);
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit", shell: IS_WIN });
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  if (result.error) {
    console.error(`FAILED (${elapsed}s): ${label} — ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`FAILED (${elapsed}s): ${label} (exit ${result.status ?? 1})`);
    process.exit(result.status ?? 1);
  }
  console.log(`DONE (${elapsed}s): ${label}`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(usage());
    process.exit(0);
  }

  const abis = opts.universal ? "armeabi-v7a,arm64-v8a,x86,x86_64" : opts.abi;
  const javaHome = detectJavaHome();
  const androidHome = detectAndroidHome();
  const buildNumber = readBuildNumber();

  const env = {
    ...process.env,
    JAVA_HOME: javaHome,
    ANDROID_HOME: androidHome,
    ANDROID_SDK_ROOT: androidHome,
    PATH: [join(javaHome, "bin"), join(androidHome, "platform-tools"), process.env.PATH ?? ""]
      .filter(Boolean)
      .join(delimiter),
  };

  const totalStart = Date.now();
  const googleServicesPath = join(MOBILE_DIR, "google-services.json");
  if (!existsSync(googleServicesPath)) {
    console.warn(
      `\nWARNING: ${googleServicesPath} not found. Building Android APK without Firebase Cloud Messaging (remote push notifications will not work on Android).`,
    );
  }

  const gradlewPath = join(ANDROID_DIR, IS_WIN ? "gradlew.bat" : "gradlew");
  const prebuildDecision = shouldRunPrebuild({
    forcePrebuild: opts.prebuild,
    gradlewExists: existsSync(gradlewPath),
    gradleVersionCode: readGradleVersionCode(),
    expectedBuildNumber: buildNumber,
  });

  if (prebuildDecision.run) {
    runStep(
      `Expo Android prebuild (${prebuildDecision.reason})`,
      "npx",
      ["expo", "prebuild", "--platform", "android"],
      MOBILE_DIR,
      env,
    );
  }

  const gradleArgs = [
    "assembleRelease",
    "--build-cache",
    "--parallel",
    `-PreactNativeArchitectures=${abis}`,
    ...(opts.noDaemon ? ["--no-daemon"] : []),
  ];

  runStep(`Gradle assembleRelease (${abis})`, GRADLEW_BIN, gradleArgs, ANDROID_DIR, env);

  const apkSource = join(ANDROID_DIR, "app/build/outputs/apk/release/app-release.apk");
  if (!existsSync(apkSource)) {
    console.error(`Expected APK not found at ${apkSource}`);
    process.exit(1);
  }

  mkdirSync(BUILDS_DIR, { recursive: true });
  const tag = opts.universal ? "universal" : abis.replace(/[^a-z0-9_-]+/gi, "-");
  const apkDest = join(BUILDS_DIR, `diana-build-${buildNumber}-${tag}.apk`);
  copyFileSync(apkSource, apkDest);

  const sizeMb = (statSync(apkDest).size / (1024 * 1024)).toFixed(1);
  console.log(`\nAPK ready: ${apkDest} (${sizeMb} MB)`);

  if (opts.sendPeer) {
    runStep(`Taildrop APK to ${opts.sendPeer}`, "tailscale", ["file", "cp", apkDest, opts.sendPeer], ROOT, env);
  }

  const totalElapsed = ((Date.now() - totalStart) / 1000).toFixed(1);
  console.log(`Total elapsed: ${totalElapsed}s`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
