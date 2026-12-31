/* global __dirname */
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

const DIRECT_FETCH = [
  "CallExpression[callee.name=/^fetch(Fn|Impl)?$/]",
  "CallExpression[callee.object.name=/^(globalThis|window|global)$/]:matches([callee.property.name='fetch'], [callee.property.value='fetch'])",
  "CallExpression[callee.property.name='fetchImpl']",
  "VariableDeclarator[id.name!=/^fetch(Fn|Impl)$/] > Identifier.init[name='fetch']",
  "VariableDeclarator[id.name!=/^fetch(Fn|Impl)$/] > LogicalExpression.init > Identifier.right[name='fetch']",
  "NewExpression[callee.name='XMLHttpRequest']",
  "Property[key.name=/^fetch(Fn|Impl)$/][value.name='fetch']",
].map((selector) => ({
  selector,
  message: "Call apps/api through dianaApiFetch (or requestJson / requestAuthedJson) so the API version is negotiated.",
}));

const HARD_CODED_STYLE = [
  "Literal[value=/^#[0-9a-fA-F]{3,8}$|#[0-9a-fA-F]{6}|rgba?[(]/]",
  "TemplateElement[value.raw=/^#[0-9a-fA-F]{3,8}$|#[0-9a-fA-F]{6}|rgba?[(]/]",
  ...[
    "Property:matches([key.name='fontFamily'], [key.value='fontFamily'])",
    "JSXAttribute[name.name='fontFamily']",
  ].flatMap((font) =>
    [`${font} >`, `${font} > JSXExpressionContainer >`].flatMap((parent) => [
      `${parent} Literal.value`,
      `${parent} Literal.expression`,
      `${parent} TemplateLiteral[expressions.length=0]`,
      `${parent} ConditionalExpression > Literal.consequent`,
      `${parent} ConditionalExpression > Literal.alternate`,
    ]),
  ),
].map((selector) => ({
  selector,
  message: "Use a color or font token from src/ui/tokens.ts instead of a hard-coded value.",
}));

const NON_ROUTE_FILE = {
  selector: "Program:not(:has(ExportDefaultDeclaration, ExportSpecifier[exported.name='default']))",
  message: "src/app holds only routes, which need a default export. Move other code to features, store, lib or ui.",
};

const RESTRICTED_IMPORTS = {
  paths: [
    { name: "expo-router", importNames: ["Tabs"], message: "Bottom tabs come from expo-router/js-tabs." },
    { name: "expo-router/tabs", message: "Bottom tabs come from expo-router/js-tabs." },
    { name: "expo/fetch", message: "Call apps/api through dianaApiFetch." },
  ],
  patterns: [{ group: ["@react-navigation/*"], message: "Use Expo Router for navigation." }],
};

const TEST_FILES = ["**/*.test.{ts,tsx}", "**/__tests__/**"];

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
    files: ["src/**/*.{ts,tsx}"],
    ignores: TEST_FILES,
    rules: {
      "no-restricted-syntax": ["error", ...DIRECT_FETCH, ...HARD_CODED_STYLE],
      "no-restricted-imports": ["error", RESTRICTED_IMPORTS],
    },
  },
  {
    files: ["src/lib/dianaApiFetch.ts"],
    rules: { "no-restricted-syntax": ["error", ...HARD_CODED_STYLE] },
  },
  {
    files: ["src/ui/tokens.ts"],
    rules: { "no-restricted-syntax": ["error", ...DIRECT_FETCH] },
  },
  {
    files: ["src/app/**/*.{ts,tsx}"],
    // Expo Router's native intent and API route files have named exports by design.
    ignores: [...TEST_FILES, "src/app/+native-intent.*", "src/app/**/*+api.ts"],
    rules: { "no-restricted-syntax": ["error", ...DIRECT_FETCH, ...HARD_CODED_STYLE, NON_ROUTE_FILE] },
  },
  {
    files: ["src/app/**/*.{ts,tsx}", "src/features/**/*.{ts,tsx}"],
    ignores: TEST_FILES,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          ...RESTRICTED_IMPORTS,
          paths: [
            ...RESTRICTED_IMPORTS.paths,
            { name: "react-native", importNames: ["Text", "Button"], message: "Use Text and Button from @/ui." },
          ],
        },
      ],
    },
  },
  {
    files: TEST_FILES,
    rules: { "@typescript-eslint/no-floating-promises": "off" },
  },
]);
