/* global __dirname */
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: [
      "dist/**",
      "android/**",
      "ios/**",
      "public/**",
      ".expo/**",
      "web-build/**",
      "_expo/**",
      "modules/*/android/build/**",
      "modules/*/ios/build/**",
    ],
  },
  {
    // Avoid recursive fs.readdirSync() up to `/` via eslint-module-utils/resolve.js,
    // which crashes with EPERM inside sandboxed macOS agent runs and adds I/O overhead.
    // TypeScript enforces path casing natively.
    rules: {
      "import/no-unresolved": ["error", { caseSensitive: false }],
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: __dirname },
    },
    rules: {
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/ban-ts-comment": ["error", { "ts-expect-error": "allow-with-description" }],
    },
  },
  {
    files: ["**/*.test.{ts,tsx}", "**/__tests__/**"],
    rules: { "@typescript-eslint/no-floating-promises": "off" },
  },
]);
