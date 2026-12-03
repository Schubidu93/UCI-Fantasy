// Aufstellungs-Vorschlag „beste Form“ (web/views/best-lineup.js, beide Apps)
import { describe, expect, it } from "vitest";
// @ts-expect-error – reines JavaScript der App
import { bestLineup, formScore } from "../web/views/best-lineup.js";

type A = { id: string; g: string };
const ok = (slot: string, a: A) => slot.startsWith("WC") || slot === a.g;

describe("Aufstellungs-Vorschlag", () => {
  it("füllt erst die Disziplin-Positionen, dann Wildcards mit den Besten", () => {
    const people = [{ id: "a", g: "800" }, { id: "b", g: "800" }, { id: "c", g: "1500" }, { id: "d", g: "800" }];
    const score = formScore({ a: 10, b: 9, c: 1 }, { d: 500 });
    expect(bestLineup(["800", "1500", "WC1"], people, score, ok)).toEqual({ 800: "a", 1500: "c", WC1: "b" });
  });
  it("ohne Punkte der letzten 30 Tage zählen die letzten 12 Monate", () => {
    const people = [{ id: "a", g: "800" }, { id: "b", g: "800" }];
    expect(bestLineup(["800"], people, formScore({}, { a: 5, b: 50 }), ok)).toEqual({ 800: "b" });
  });
  it("lässt Positionen ohne passenden Athleten leer", () => {
    expect(bestLineup(["800", "Sprung"], [{ id: "a", g: "800" }], formScore({}, {}), ok)).toEqual({ 800: "a" });
  });
});
