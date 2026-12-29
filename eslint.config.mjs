import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["web/pkg/**", "web/vendor/**", "target/**", "playwright-report/**", "test-results/**"] },
  js.configs.recommended,
  { rules: { eqeqeq: "error", "no-var": "error", "prefer-const": "error", "no-eval": "error", "no-implied-eval": "error" } },
  { files: ["web/**/*.js"], languageOptions: { globals: globals.browser } },
  { files: ["scripts/**", "tests/unit/**", "validation/**", "*.config.*"], languageOptions: { globals: globals.node } },
  { files: ["tests/browser/**"], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
];
