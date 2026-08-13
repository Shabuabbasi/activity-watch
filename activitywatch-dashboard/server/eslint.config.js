import js from "@eslint/js";
import globals from "globals";

// Plain JS (no TypeScript here), so this is just the recommended rule set
// plus Node globals — enough to catch real bugs (undefined vars, unreachable
// code, duplicate keys) without relitigating this codebase's existing style.
export default [
  { ignores: ["node_modules"] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: globals.node,
    },
    rules: {
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      // The codebase already has `eslint-disable-next-line no-console` comments
      // at every intentional log site (startup, seed output, best-effort audit
      // logging) written in anticipation of this rule; enabling it makes those
      // meaningful instead of dead comments, and flags any future stray
      // console.log left in by mistake.
      "no-console": "warn",
    },
  },
  {
    // Tests legitimately stub/restore console.error to silence expected
    // error-path logging while asserting on the response, not to log output.
    files: ["test/**/*.js"],
    rules: {
      "no-console": "off",
    },
  },
];
