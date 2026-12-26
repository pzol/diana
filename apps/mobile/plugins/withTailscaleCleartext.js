const fs = require("node:fs");
const path = require("node:path");
const { withAndroidManifest, withDangerousMod, withInfoPlist } = require("@expo/config-plugins");

const NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">100.93.140.117</domain>
    <domain includeSubdomains="true">mini2</domain>
    <domain includeSubdomains="true">localhost</domain>
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">10.0.2.2</domain>
  </domain-config>
</network-security-config>
`;

const DEBUG_NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="true" />
</network-security-config>
`;

/**
 * Expo config plugin that permits cleartext HTTP to Diana's Tailscale sync host (mini2)
 * and local development loopback addresses on both Android and iOS, while keeping
 * HTTPS-only enforcement for public internet hosts.
 */
function withTailscaleCleartext(config) {
  config = withDangerousMod(config, [
    "android",
    async (mod) => {
      const mainXmlDir = path.join(mod.modRequest.platformProjectRoot, "app", "src", "main", "res", "xml");
      fs.mkdirSync(mainXmlDir, { recursive: true });
      fs.writeFileSync(path.join(mainXmlDir, "network_security_config.xml"), NETWORK_SECURITY_CONFIG_XML, "utf8");

      const debugXmlDir = path.join(mod.modRequest.platformProjectRoot, "app", "src", "debug", "res", "xml");
      fs.mkdirSync(debugXmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(debugXmlDir, "network_security_config.xml"),
        DEBUG_NETWORK_SECURITY_CONFIG_XML,
        "utf8",
      );
      return mod;
    },
  ]);

  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    const application = Array.isArray(manifest?.application) ? manifest.application[0] : null;
    if (application) {
      application.$ = application.$ || {};
      application.$["android:networkSecurityConfig"] = "@xml/network_security_config";
    }
    return mod;
  });

  return withInfoPlist(config, (mod) => {
    const existingAts =
      mod.modResults.NSAppTransportSecurity && typeof mod.modResults.NSAppTransportSecurity === "object"
        ? mod.modResults.NSAppTransportSecurity
        : {};
    const existingDomains =
      existingAts.NSExceptionDomains && typeof existingAts.NSExceptionDomains === "object"
        ? existingAts.NSExceptionDomains
        : {};

    mod.modResults.NSAppTransportSecurity = {
      ...existingAts,
      NSAllowsLocalNetworking: true,
      NSExceptionDomains: {
        ...existingDomains,
        "100.93.140.117": {
          NSExceptionAllowsInsecureHTTPLoads: true,
        },
        mini2: {
          NSIncludesSubdomains: true,
          NSExceptionAllowsInsecureHTTPLoads: true,
        },
      },
    };
    return mod;
  });
}

module.exports = withTailscaleCleartext;
