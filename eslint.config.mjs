// Prüfung des App-Codes (web/, reines JavaScript ohne Typprüfung) – findet, was die Syntaxprüfung nicht sieht:
// unbekannte Namen (Tippfehler, fehlender Import → Absturz erst beim Klick), unbenutzte Variablen, doppelte Schlüssel.
// In beiden Apps gleich (scripts/shared.mjs); läuft mit `npm run lint` und in der CI.
import globals from "globals";

export default [
  { ignores: ["web/vendor/**", "web/config.js", "node_modules/**"] },
  {
    files: ["web/**/*.js"],
    languageOptions: { ecmaVersion: 2023, sourceType: "module", globals: { ...globals.browser } },
    rules: {
      "no-undef": "error",
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none", varsIgnorePattern: "^_" }],
      "no-dupe-keys": "error",
      "no-unreachable": "error",
      "no-self-assign": "error",
      "no-dupe-else-if": "error",
      "no-duplicate-case": "error",
    },
  },
  { files: ["web/sw.js", "web/**/sw*.js"], languageOptions: { globals: { ...globals.serviceworker } } },
  { files: ["scripts/**/*.mjs"], languageOptions: { ecmaVersion: 2023, sourceType: "module", globals: { ...globals.node } },
    rules: { "no-undef": "error", "no-unused-vars": ["error", { args: "none" }] } },
];
