// Regeln für den App-Code, die ESLint nicht prüft (Ergänzung zu eslint.config.mjs; in beiden Apps gleich):
// jede Datei beginnt mit einem Kommentar zu Zweck und Aufbau, Helfer gibt es nur einmal.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(import.meta.dirname, "..", "web");
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? (e.name === "vendor" ? [] : files(join(dir, e.name))) : e.name.endsWith(".js") && e.name !== "config.js" ? [join(dir, e.name)] : []);
const src = Object.fromEntries(files(WEB).map((f) => [relative(WEB, f), readFileSync(f, "utf8")]));

describe("Code-Regeln", () => {
  it("jede Datei beginnt mit einem Kommentar (Zweck, was sie erwartet)", () => {
    expect(Object.keys(src).filter((f) => !/^\s*(\/\/|\/\*)/.test(src[f]))).toEqual([]);
  });
  it("Datum, Namen und Rückfragen nur über die gemeinsamen Helfer", () => {
    const own = Object.keys(src).filter((f) => f !== "format.js" && /(function|const) (today|isoDate|normName|fmtDate|fmtUntil)\b/.test(src[f]));
    expect(own).toEqual([]);
  });
});
