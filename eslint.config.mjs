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
      // Fehlerquellen: lose Vergleiche, versehentlich überschriebene Namen und Parameter, leere Blöcke
      eqeqeq: ["error", "smart"],
      "no-shadow": "error",
      "no-param-reassign": "error",
      "no-empty": ["error", { allowEmptyCatch: false }],
      "no-fallthrough": "error",
      "no-constant-condition": "error",
      "no-unused-expressions": ["error", { allowShortCircuit: true, allowTernary: true }],
      "no-loop-func": "error",
      // einheitlicher, knapper Stil
      "prefer-const": "error",
      "no-var": "error",
      "object-shorthand": "error",
      "prefer-template": "error",
      "no-else-return": "error",
      "no-lonely-if": "error",
      "no-unneeded-ternary": "error",
      "no-useless-return": "error",
      "no-useless-escape": "error",
      "dot-notation": "error",
      // Rückfragen nur über ask() (übersetzt), keine Ausgaben in der Konsole
      "no-restricted-globals": ["error", { name: "confirm", message: "ask() aus web/lib.js verwenden" },
        { name: "alert", message: "Msg/toast verwenden" }, { name: "prompt", message: "eigenes Eingabefeld verwenden" }],
      "no-console": "error",
      // Kalendertag immer über today()/isoDate() (deutsche Zeit), nie aus toISOString() (UTC)
      "no-restricted-syntax": ["error", { selector: "CallExpression[callee.property.name='slice'][callee.object.callee.property.name='toISOString'][arguments.0.value=0][arguments.1.value=10]",
        message: "today()/isoDate() aus web/format.js verwenden (deutsche Zeit statt UTC)" }],
    },
  },
  { files: ["web/sw.js", "web/**/sw*.js"], languageOptions: { globals: { ...globals.serviceworker } } },
  { files: ["scripts/**/*.mjs"], languageOptions: { ecmaVersion: 2023, sourceType: "module", globals: { ...globals.node } },
    rules: { "no-undef": "error", "no-unused-vars": ["error", { args: "none" }] } },
];
