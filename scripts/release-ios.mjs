#!/usr/bin/env node
/**
 * Repeatable iOS Release archive, signing, and TestFlight upload script for Diana.
 *
 * Uses:
 *   - ~/.appstoreconnect/signing/diana-dist.{pem,key} (ephemeral keychain, cleaned up on exit)
 *   - ~/.appstoreconnect/private_keys/AuthKey_<KEY_ID>.p8
 *   - ~/.appstoreconnect/issuer_id (or ASC_ISSUER_ID env var)
 *
 * Usage:
 *   npm run ios:testflight              # archive + export + upload to TestFlight
 *   npm run ios:testflight -- --no-upload
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const IOS_DIR = join(ROOT, "apps/mobile/ios");
const ASC_DIR = join(homedir(), ".appstoreconnect");
const TEAM_ID = "ZR4B96XRJP";
const EXPORT_PLIST = "/tmp/DianaExportOptions.plist";

const noUpload = process.argv.includes("--no-upload");

function readBuildNumber() {
  const parsed = JSON.parse(readFileSync(join(ROOT, "build.json"), "utf8"));
  if (!Number.isInteger(parsed?.number)) throw new Error("Invalid build.json");
  return parsed.number;
}

function detectApiKeyId() {
  if (process.env.ASC_KEY_ID) return process.env.ASC_KEY_ID.trim();
  const keysDir = join(ASC_DIR, "private_keys");
  if (existsSync(keysDir)) {
    const match = readdirSync(keysDir).find((f) => /^AuthKey_([A-Z0-9]+)\.p8$/.test(f));
    if (match) return match.replace(/^AuthKey_/, "").replace(/\.p8$/, "");
  }
  throw new Error("No AuthKey_*.p8 found in ~/.appstoreconnect/private_keys (or set ASC_KEY_ID).");
}

function detectIssuerId() {
  if (process.env.ASC_ISSUER_ID) return process.env.ASC_ISSUER_ID.trim();
  const issuerFile = join(ASC_DIR, "issuer_id");
  if (existsSync(issuerFile)) {
    const val = readFileSync(issuerFile, "utf8").trim();
    if (val) return val;
  }
  throw new Error("Missing ~/.appstoreconnect/issuer_id (or ASC_ISSUER_ID env var).");
}

function run(label, cmd, args, cwd = ROOT) {
  const t0 = Date.now();
  console.log(`\n==> ${label}`);
  const res = spawnSync(cmd, args, { cwd, stdio: "inherit" });
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  if (res.status !== 0) {
    console.error(`FAILED (${elapsed}s): ${label} (exit ${res.status ?? 1})`);
    process.exit(res.status ?? 1);
  }
  console.log(`DONE (${elapsed}s): ${label}`);
}

const buildNumber = readBuildNumber();
const archivePath = `/tmp/Diana-build${buildNumber}.xcarchive`;
const exportPath = `/tmp/Diana-build${buildNumber}-ipa`;
const derivedDataPath = "/tmp/diana-ios-release-dd";
const tmpKc = `/tmp/diana-sign-${buildNumber}.keychain-db`;
const tmpP12 = `/tmp/diana-sign-${buildNumber}.p12`;
const kcPass = `diana-${buildNumber}-${process.pid}`;

writeFileSync(
  EXPORT_PLIST,
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>app-store-connect</string>
  <key>teamID</key>
  <string>${TEAM_ID}</string>
  <key>signingStyle</key>
  <string>manual</string>
  <key>signingCertificate</key>
  <string>Apple Distribution</string>
  <key>provisioningProfiles</key>
  <dict>
    <key>app.diana.calories</key>
    <string>Diana App Store</string>
    <key>app.diana.calories.widget</key>
    <string>Diana Widget App Store</string>
  </dict>
  <key>uploadSymbols</key>
  <true/>
</dict>
</plist>
`,
);

run(`Archive Diana iOS Release (Build ${buildNumber})`, "xcodebuild", [
  "-workspace",
  join(IOS_DIR, "Diana.xcworkspace"),
  "-scheme",
  "Diana",
  "-configuration",
  "Release",
  "-destination",
  "generic/platform=iOS",
  "-archivePath",
  archivePath,
  "-derivedDataPath",
  derivedDataPath,
  "CODE_SIGNING_ALLOWED=NO",
  "CODE_SIGNING_REQUIRED=NO",
  "archive",
]);

const loginKc = join(homedir(), "Library/Keychains/login.keychain-db");
const distKey = join(ASC_DIR, "signing/diana-dist.key");
const distPem = join(ASC_DIR, "signing/diana-dist.pem");

try {
  rmSync(tmpKc, { force: true });
  rmSync(tmpP12, { force: true });
  execFileSync(
    "openssl",
    ["pkcs12", "-legacy", "-export", "-inkey", distKey, "-in", distPem, "-out", tmpP12, "-passout", `pass:${kcPass}`],
    { stdio: "inherit" },
  );
  execFileSync("security", ["create-keychain", "-p", kcPass, tmpKc]);
  execFileSync("security", ["unlock-keychain", "-p", kcPass, tmpKc]);
  execFileSync("security", [
    "import",
    tmpP12,
    "-k",
    tmpKc,
    "-P",
    kcPass,
    "-T",
    "/usr/bin/codesign",
    "-T",
    "/usr/bin/security",
    "-T",
    "/usr/bin/xcodebuild",
  ]);
  execFileSync(
    "security",
    ["set-key-partition-list", "-S", "apple-tool:,apple:,codesign:", "-s", "-k", kcPass, tmpKc],
    { stdio: "ignore" },
  );
  execFileSync("security", ["list-keychains", "-d", "user", "-s", tmpKc, loginKc]);
  rmSync(tmpP12, { force: true });

  run(`Export signed IPA (Build ${buildNumber})`, "xcodebuild", [
    "-exportArchive",
    "-archivePath",
    archivePath,
    "-exportPath",
    exportPath,
    "-exportOptionsPlist",
    EXPORT_PLIST,
  ]);
} finally {
  try {
    execFileSync("security", ["list-keychains", "-d", "user", "-s", loginKc]);
  } catch {
    // Ignore cleanup errors.
  }
  rmSync(tmpKc, { force: true });
  rmSync(tmpP12, { force: true });
}

const ipaPath = join(exportPath, "Diana.ipa");
if (!existsSync(ipaPath)) {
  throw new Error(`Expected IPA not found at ${ipaPath}`);
}

if (!noUpload) {
  const keyId = detectApiKeyId();
  const issuerId = detectIssuerId();
  run(`Upload Build ${buildNumber} to TestFlight`, "xcrun", [
    "altool",
    "--upload-package",
    ipaPath,
    "--type",
    "ios",
    "--api-key",
    keyId,
    "--api-issuer",
    issuerId,
  ]);
}

console.log(`\niOS Build ${buildNumber} complete: ${ipaPath}`);
